import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { CommandStore } from "../../helpers/command-store.js";
import type { CommandRule } from "../../helpers/commands.js";
import { DEFAULT_TRIGGER, isTriggerId, TRIGGER_IDS } from "../../helpers/events.js";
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

function showCommandWriteError(widget: Gtk.Widget): void {
  const window = widget.get_root();
  if (window instanceof Adw.PreferencesWindow) {
    window.add_toast(Adw.Toast.new(_("Could not save changes to your commands.")));
  }
}

export const CommandExpanderRow = GObject.registerClass(
  class CommandExpanderRow extends Adw.ExpanderRow {
    declare _settings: Gio.Settings;
    declare _signalIds: number[];
    declare _bindings: SettingsBinding[];
    declare _extraCleanup: (() => void)[];

    override _init(
      settings: Gio.Settings,
      rule: CommandRule,
      onRemove: () => void,
      drafts: Map<string, string>,
    ) {
      super._init({});
      this.use_markup = false;
      this.title = rule.name || _("Unnamed command");
      this.subtitle = triggerLabel(rule.event);

      this._settings = settings;
      this._signalIds = [];
      this._bindings = [];
      this._extraCleanup = [];

      const removeButton = new Gtk.Button({
        icon_name: "user-trash-symbolic",
        valign: Gtk.Align.CENTER,
        tooltip_text: _("Remove command"),
      });
      removeButton.add_css_class("flat");
      removeButton.connect("clicked", () => this._confirmRemove(onRemove));
      this.add_suffix(removeButton);

      const nameRow = new Adw.EntryRow({
        title: _("Name"),
        text: rule.name,
      });
      bindSetting(settings, "name", nameRow, "text", this._bindings);
      this.add_row(nameRow);

      const enabledRow = new Adw.SwitchRow({
        title: _("Enabled"),
        subtitle: _("Run this command when its trigger matches."),
      });
      bindSetting(settings, "enabled", enabledRow, "active", this._bindings);
      this.add_row(enabledRow);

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

      this._addCommandEditor(rule, drafts);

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
      for (const cleanup of this._extraCleanup) cleanup();
      this._extraCleanup.length = 0;
      for (const id of this._signalIds) this._settings.disconnect(id);
      this._signalIds.length = 0;
      unbindSettings(this._bindings);
    }

    private _addCommandEditor(rule: CommandRule, drafts: Map<string, string>): void {
      const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 6,
        margin_top: 6,
        margin_bottom: 6,
        margin_start: 12,
        margin_end: 12,
      });
      const label = new Gtk.Label({ label: _("Command"), xalign: 0 });
      const scrolled = new Gtk.ScrolledWindow({
        has_frame: true,
        min_content_height: 90,
        max_content_height: 180,
        hexpand: true,
      });
      const textView = new Gtk.TextView({
        wrap_mode: Gtk.WrapMode.WORD_CHAR,
        monospace: true,
        accepts_tab: false,
      });
      label.set_mnemonic_widget(textView);
      textView.buffer.text = drafts.get(rule.id) ?? rule.command;

      const actions = new Gtk.Box({ spacing: 6, halign: Gtk.Align.END });
      const discard = new Gtk.Button({ label: _("Discard") });
      const apply = new Gtk.Button({ label: _("Apply command") });
      apply.add_css_class("suggested-action");
      actions.append(discard);
      actions.append(apply);
      const update = () => {
        const text = textView.buffer.text;
        if (text !== this._settings.get_string("command")) drafts.set(rule.id, text);
        else drafts.delete(rule.id);
        actions.sensitive = drafts.has(rule.id);
      };
      const reload = () => {
        textView.buffer.text = this._settings.get_string("command");
        update();
      };
      discard.connect("clicked", reload);
      apply.connect("clicked", () => {
        if (!this._settings.set_string("command", textView.buffer.text))
          showCommandWriteError(this);
        update();
      });
      const changedId = textView.buffer.connect("changed", update);
      const settingsId = this._settings.connect("changed::command", () => {
        if (drafts.has(rule.id)) update();
        else reload();
      });
      update();
      this._signalIds.push(settingsId);
      this._extraCleanup.push(() => textView.buffer.disconnect(changedId));

      scrolled.set_child(textView);
      box.append(label);
      box.append(scrolled);
      box.append(actions);
      this.add_row(box);
    }

    private _confirmRemove(onRemove: () => void): void {
      const root = this.get_root();
      const parent = root instanceof Gtk.Window ? root : null;
      const dialog = Adw.MessageDialog.new(
        parent,
        _("Remove command?"),
        _("This custom command will be deleted. This cannot be undone."),
      );
      dialog.add_response("cancel", _("Cancel"));
      dialog.add_response("remove", _("Remove"));
      dialog.set_response_appearance("remove", Adw.ResponseAppearance.DESTRUCTIVE);
      dialog.set_default_response("cancel");
      dialog.set_close_response("cancel");
      dialog.connect("response", (_dialog: Adw.MessageDialog, response: string) => {
        if (response === "remove") onRemove();
        dialog.destroy();
      });
      dialog.present();
    }
  },
);

export const CommandsPreferencesPage = GObject.registerClass(
  class CommandsPreferencesPage extends Adw.PreferencesPage {
    declare _settings: Gio.Settings;
    declare _store: CommandStore;
    declare _signalIds: number[];
    declare _listBox: Gtk.ListBox | null;

    override _init(settings: Gio.Settings, extensionPath: string, drafts: Map<string, string>) {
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

      this.add(this._buildCommandsGroup(drafts));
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

    private _buildCommandsGroup(drafts: Map<string, string>): Adw.PreferencesGroup {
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
      addButton.connect("clicked", () => {
        if (this._store.add() === null) showCommandWriteError(this);
      });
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
        const ids = new Set(rules.map((rule) => rule.id));
        for (const id of drafts.keys()) {
          if (!ids.has(id)) drafts.delete(id);
        }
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
            new CommandExpanderRow(
              this._store.settingsFor(rule.id),
              rule,
              () => {
                if (!this._store.remove(rule.id)) showCommandWriteError(this);
              },
              drafts,
            ),
          );
        }
      };

      this._signalIds.push(this._settings.connect("changed::command-order", render));
      render();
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
          "Copy any example into a custom command above. Adapt paths, topics, and URLs before enabling them.",
        ),
      });

      for (const example of commandExamples()) {
        const subtitleParts = [`${example.trigger}: ${example.command}`];
        if (example.note) subtitleParts.push(example.note);
        group.add(createTextRow(example.title, subtitleParts.join("\n")));
      }
      return group;
    }
  },
);
