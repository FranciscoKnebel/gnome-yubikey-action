import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { CommandStore } from "../../helpers/command-store.js";
import type { CommandRule } from "../../helpers/commands.js";
import { isTriggerId, TRIGGER_IDS, type TriggerId } from "../../helpers/events.js";
import { gettext as _ } from "../../helpers/gettext.js";
import { triggerLabel } from "../labels.js";
import { commandExamples } from "./examples.js";
import {
  bindEnumCombo,
  bindSetting,
  clearListBox,
  createTextRow,
  unbindSettings,
  type SettingsBinding,
} from "./shared.js";

const DEFAULT_TRIGGER: TriggerId = "u2f-start";

export const CommandExpanderRow = GObject.registerClass(
  class CommandExpanderRow extends Adw.ExpanderRow {
    declare _settings: Gio.Settings;
    declare _signalIds: number[];
    declare _bindings: SettingsBinding[];

    override _init(settings: Gio.Settings, rule: CommandRule, onRemove: () => void) {
      super._init({
        show_enable_switch: true,
      });
      this.use_markup = false;
      this.title = rule.name || _("Unnamed command");
      this.subtitle = triggerLabel(rule.event);

      this._settings = settings;
      this._signalIds = [];
      this._bindings = [];

      bindSetting(settings, "enabled", this, "enable-expansion", this._bindings);

      const removeButton = new Gtk.Button({
        icon_name: "user-trash-symbolic",
        valign: Gtk.Align.CENTER,
        tooltip_text: _("Remove command"),
      });
      removeButton.add_css_class("flat");
      removeButton.connect("clicked", onRemove);
      this.add_suffix(removeButton);

      const nameRow = new Adw.EntryRow({
        title: _("Name"),
        text: rule.name,
      });
      bindSetting(settings, "name", nameRow, "text", this._bindings);
      this.add_row(nameRow);

      const eventRow = new Adw.ComboRow({
        title: _("Trigger"),
        subtitle: _("Event that runs this command."),
      });
      bindEnumCombo(
        settings,
        "event",
        TRIGGER_IDS,
        TRIGGER_IDS.map((trigger) => triggerLabel(trigger)),
        isTriggerId,
        DEFAULT_TRIGGER,
        eventRow,
        this._signalIds,
      );
      this.add_row(eventRow);

      const commandRow = new Adw.EntryRow({
        title: _("Command"),
        text: rule.command,
      });
      bindSetting(settings, "command", commandRow, "text", this._bindings);
      this.add_row(commandRow);

      this._signalIds.push(
        settings.connect("changed::name", () => {
          this.title = settings.get_string("name") || _("Unnamed command");
        }),
        settings.connect("changed::event", () => {
          const event = settings.get_string("event");
          this.subtitle = triggerLabel(isTriggerId(event) ? event : DEFAULT_TRIGGER);
        }),
      );

      this.connect("destroy", () => this.cleanup());
    }

    cleanup(): void {
      for (const id of this._signalIds) this._settings.disconnect(id);
      this._signalIds.length = 0;
      unbindSettings(this._bindings);
    }
  },
);

export const CommandsPreferencesPage = GObject.registerClass(
  class CommandsPreferencesPage extends Adw.PreferencesPage {
    declare _settings: Gio.Settings;
    declare _store: CommandStore;
    declare _signalIds: number[];
    declare _listBox: Gtk.ListBox | null;

    override _init(settings: Gio.Settings, extensionPath: string) {
      super._init({
        title: _("Commands"),
        icon_name: "utilities-terminal-symbolic",
      });

      this._settings = settings;
      this._signalIds = [];
      this._listBox = null;
      this._store = new CommandStore(settings, extensionPath);
      this._store.normalizeOrder();
      this.connect("destroy", () => this.cleanup());

      this.add(this._buildCommandsGroup());
      this.add(this._buildEnvironmentGroup());
      this.add(this._buildExamplesGroup());
    }

    cleanup(): void {
      for (const id of this._signalIds) this._settings.disconnect(id);
      this._signalIds.length = 0;
      if (this._listBox) clearListBox(this._listBox);
      this._listBox = null;
      this._store.destroy();
    }

    private _buildCommandsGroup(): Adw.PreferencesGroup {
      const group = new Adw.PreferencesGroup({
        title: _("Custom commands"),
        description: _(
          "Run shell commands with /bin/sh -c from your home directory when yubikey-touch-detector reports touch requests or connection changes. Commands run with your user privileges; only add commands you trust. Empty commands are ignored.",
        ),
      });

      const addButton = new Gtk.Button({
        label: _("Add command"),
        valign: Gtk.Align.CENTER,
      });
      addButton.add_css_class("suggested-action");
      addButton.connect("clicked", () => this._store.add());
      group.set_header_suffix(addButton);

      const listBox = new Gtk.ListBox({
        selection_mode: Gtk.SelectionMode.NONE,
        show_separators: false,
        accessible_role: Gtk.AccessibleRole.LIST,
      });
      listBox.add_css_class("boxed-list");
      this._listBox = listBox;

      const render = () => {
        clearListBox(listBox);
        const rules = this._store.list();
        if (rules.length === 0) {
          listBox.append(
            new Adw.ActionRow({
              title: _("No custom commands yet"),
              subtitle: _(
                "Use Add command to create a rule. Each rule runs when its trigger matches a detector event.",
              ),
              activatable: false,
              sensitive: false,
            }),
          );
          return;
        }
        for (const rule of rules) {
          listBox.append(
            new CommandExpanderRow(this._store.settingsFor(rule.id), rule, () => {
              this._store.remove(rule.id);
            }),
          );
        }
      };

      render();
      this._signalIds.push(settingsOrderSignal(this._settings, render));
      group.add(listBox);
      return group;
    }

    private _buildEnvironmentGroup(): Adw.PreferencesGroup {
      const group = new Adw.PreferencesGroup({
        title: _("Environment variables"),
        description: _("Every custom command receives these variables in its environment."),
      });

      const rows: ReadonlyArray<readonly [string, string]> = [
        [
          "YUBIKEY_ACTION_EVENT",
          _(
            "Detector event code such as GPG_1, U2F_0, MAC_1, DETECTOR_CONNECTED, or DETECTOR_DISCONNECTED.",
          ),
        ],
        ["YUBIKEY_ACTION_REASON", _("Touch reason: gpg, u2f, mac, or detector.")],
        ["YUBIKEY_ACTION_STATE", _("Transition state: start, stop, connected, or disconnected.")],
        ["YUBIKEY_ACTION_TRIGGER", _("Matched trigger identifier such as u2f-start or any-stop.")],
      ];

      for (const [name, description] of rows) {
        group.add(createTextRow(name, description));
      }
      return group;
    }

    private _buildExamplesGroup(): Adw.PreferencesGroup {
      const group = new Adw.PreferencesGroup({
        title: _("Example commands"),
        description: _(
          "Copy any recipe into a custom command above. Adapt paths, topics, and URLs before enabling them.",
        ),
      });

      for (const example of commandExamples()) {
        group.add(createTextRow(example.title, `${example.trigger}: ${example.command}`));
      }
      return group;
    }
  },
);

function settingsOrderSignal(settings: Gio.Settings, render: () => void): number {
  return settings.connect("changed::command-order", render);
}
