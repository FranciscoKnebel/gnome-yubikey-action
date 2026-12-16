import Clutter from "gi://Clutter";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import St from "gi://St";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

import { DEFAULT_BLINK_INTERVAL_MS } from "../constants.js";
import type { DetectorState } from "../helpers/events.js";
import { gettext as _ } from "../helpers/gettext.js";
import { formatReasons } from "./labels.js";

function isRealMenu(menu: PanelMenu.Button["menu"]): menu is PopupMenu.PopupMenu {
  return "addMenuItem" in menu;
}

export interface YubiKeyActionIndicatorOptions {
  readonly settings: Gio.Settings;
  readonly extensionPath: string;
  readonly openPreferences: () => void;
}

export const YubiKeyActionIndicator = GObject.registerClass(
  class YubiKeyActionIndicator extends PanelMenu.Button {
    declare _settings: Gio.Settings;
    declare _icon: St.Icon;
    declare _statusItem: PopupMenu.PopupMenuItem;
    declare _activityItem: PopupMenu.PopupMenuItem;
    declare _state: DetectorState;
    declare _blinkSourceId: number | null;
    declare _blinkOn: boolean;
    declare _settingsSignalIds: number[];

    // @ts-expect-error GJS registerClass allows custom _init signatures at runtime.
    _init(options: YubiKeyActionIndicatorOptions) {
      super._init(0.5, _("YubiKey Action"));

      this._settings = options.settings;
      this._state = { connected: false, activeReasons: new Set() };
      this._blinkSourceId = null;
      this._blinkOn = true;
      this._settingsSignalIds = [];

      const iconPath = GLib.build_filenamev([
        options.extensionPath,
        "icons",
        "yubikey-action-symbolic.svg",
      ]);
      this._icon = new St.Icon({
        gicon: Gio.icon_new_for_string(iconPath),
        icon_size: 16,
        style_class: "system-status-icon",
        y_align: Clutter.ActorAlign.CENTER,
      });
      this.add_child(this._icon);

      const menu = this.menu;
      if (!isRealMenu(menu)) throw new Error("YubiKey Action indicator requires a PopupMenu");

      this._statusItem = new PopupMenu.PopupMenuItem("", { reactive: false });
      this._activityItem = new PopupMenu.PopupMenuItem("", { reactive: false });
      menu.addMenuItem(this._statusItem);
      menu.addMenuItem(this._activityItem);
      menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

      const preferencesItem = new PopupMenu.PopupMenuItem(_("Preferences"));
      preferencesItem.connect("activate", () => options.openPreferences());
      menu.addMenuItem(preferencesItem);

      this._settingsSignalIds.push(
        this._settings.connect("changed::indicator-show-when-idle", () => this._render()),
        this._settings.connect("changed::indicator-blink-interval-ms", () => {
          if (this._blinkSourceId !== null) this._restartBlink();
        }),
      );

      this._render();
    }

    setState(state: DetectorState): void {
      this._state = state;
      this._render();
    }

    private _blinkInterval(): number {
      return Math.min(
        2000,
        Math.max(
          100,
          this._settings.get_int("indicator-blink-interval-ms") || DEFAULT_BLINK_INTERVAL_MS,
        ),
      );
    }

    private _applyOpacity(): void {
      this._icon.opacity = this._blinkOn ? 255 : 80;
    }

    private _stopBlink(): void {
      if (this._blinkSourceId !== null) {
        GLib.Source.remove(this._blinkSourceId);
        this._blinkSourceId = null;
      }
      this._blinkOn = true;
      this._applyOpacity();
    }

    private _restartBlink(): void {
      this._stopBlink();
      this._blinkSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._blinkInterval(), () => {
        this._blinkOn = !this._blinkOn;
        this._applyOpacity();
        return GLib.SOURCE_CONTINUE;
      });
    }

    private _render(): void {
      const connected = this._state.connected;
      const waiting = connected && this._state.activeReasons.size > 0;
      const showWhenIdle = this._settings.get_boolean("indicator-show-when-idle");

      this.visible = !connected || waiting || showWhenIdle;
      this._icon.remove_style_class_name("yubikey-action-waiting");
      this._icon.remove_style_class_name("yubikey-action-disconnected");

      if (!connected) {
        this._stopBlink();
        this._icon.add_style_class_name("yubikey-action-disconnected");
        this.accessible_name = _("YubiKey Action: detector unavailable");
        this._statusItem.label.text = _("Detector: unavailable");
        this._activityItem.label.text = _("Start yubikey-touch-detector to receive touch events");
        return;
      }

      if (waiting) {
        this._icon.add_style_class_name("yubikey-action-waiting");
        if (this._blinkSourceId === null) this._restartBlink();
        this.accessible_name = _("YubiKey Action: touch required");
        this._statusItem.label.text = _("Detector: connected");
        this._activityItem.label.text = `${_("Touch required:")} ${formatReasons(this._state.activeReasons)}`;
        return;
      }

      this._stopBlink();
      this.accessible_name = _("YubiKey Action: ready");
      this._statusItem.label.text = _("Detector: connected");
      this._activityItem.label.text = _("No touch request active");
    }

    override destroy(): void {
      this._stopBlink();
      for (const id of this._settingsSignalIds) this._settings.disconnect(id);
      this._settingsSignalIds.length = 0;
      super.destroy();
    }
  },
);
