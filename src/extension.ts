import type Gio from "gi://Gio";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";

import { EXTENSION_UUID } from "./constants.js";
import type { DetectorState } from "./helpers/events.js";
import { configureTranslations } from "./helpers/gettext.js";
import { logError } from "./helpers/log.js";
import { TouchController } from "./runtime/touch-controller.js";
import { YubiKeyActionIndicator } from "./ui/indicator.js";
import { NotificationTray } from "./ui/notification-tray.js";
import { TouchNotifications } from "./ui/notifications.js";

type IndicatorBox = "left" | "right";

const INITIAL_STATE: DetectorState = { connected: false, activeReasons: new Set() };

function resolveIndicatorBox(position: string): IndicatorBox {
  return position === "left" ? "left" : "right";
}

export default class YubiKeyActionExtension extends Extension {
  private _settings: Gio.Settings | null = null;
  private _controller: TouchController | null = null;
  private _notifications: TouchNotifications | null = null;
  private _tray: NotificationTray | null = null;
  private _indicator: InstanceType<typeof YubiKeyActionIndicator> | null = null;
  private _mountedPosition: IndicatorBox | null = null;
  private readonly _settingsSignalIds: number[] = [];
  private _state: DetectorState = INITIAL_STATE;
  private _enableGeneration = 0;
  private _languageGeneration = 0;

  override enable(): void {
    const settings = this.getSettings();
    this._settings = settings;
    const generation = ++this._enableGeneration;
    void this._initialize(generation, settings);
  }

  private async _initialize(generation: number, settings: Gio.Settings): Promise<void> {
    try {
      await configureTranslations(this.path, settings.get_string("language"));
    } catch (error) {
      logError("failed to load translations", error);
    }
    if (generation !== this._enableGeneration || this._settings !== settings) return;

    try {
      const tray = new NotificationTray(MessageTray, (source) => Main.messageTray.add(source));
      this._tray = tray;
      this._notifications = new TouchNotifications(settings, (content) => tray.show(content));
      this._controller = new TouchController({
        settings,
        extensionPath: this.path,
        onStateChange: (state) => this._handleStateChange(state),
      });
      this._controller.start();
      this._connectSettings(settings);
      this._mountIndicator();
    } catch (error) {
      this._cleanupRuntime(settings);
      logError("failed to initialize extension", error);
    }
  }

  private _connectSettings(settings: Gio.Settings): void {
    this._settingsSignalIds.push(
      settings.connect("changed::indicator-enabled", () => this._syncIndicator()),
      settings.connect("changed::indicator-position", () => this._syncIndicator()),
      settings.connect("changed::language", () => this._reloadLanguage(settings)),
    );
  }

  private _reloadLanguage(settings: Gio.Settings): void {
    const generation = ++this._languageGeneration;
    const enableGeneration = this._enableGeneration;
    const language = settings.get_string("language");
    void configureTranslations(this.path, language)
      .catch((error: unknown) => logError("failed to load translations", error))
      .then(() => {
        if (generation !== this._languageGeneration) return;
        if (enableGeneration !== this._enableGeneration || this._settings !== settings) return;
        if (settings.get_string("language") !== language) return;
        if (!this._indicator) return;
        this._unmountIndicator();
        this._syncIndicator();
      });
  }

  private _handleStateChange(state: DetectorState): void {
    this._notifications?.update(this._state, state);
    this._state = state;
    this._indicator?.setState(state);
  }

  private _syncIndicator(): void {
    const settings = this._settings;
    if (!settings) return;
    if (!settings.get_boolean("indicator-enabled")) {
      this._unmountIndicator();
      return;
    }
    const nextPosition = resolveIndicatorBox(settings.get_string("indicator-position"));
    if (this._indicator && this._mountedPosition === nextPosition) return;
    this._unmountIndicator();
    this._mountIndicator();
  }

  private _mountIndicator(): void {
    const settings = this._settings;
    if (!settings || this._indicator || !settings.get_boolean("indicator-enabled")) return;
    const position = resolveIndicatorBox(settings.get_string("indicator-position"));
    const indicator = new YubiKeyActionIndicator({
      settings,
      extensionPath: this.path,
      openPreferences: () => this.openPreferences(),
    });
    indicator.setState(this._state);
    this._indicator = indicator;
    this._mountedPosition = position;
    Main.panel.addToStatusArea(
      EXTENSION_UUID,
      // @ts-expect-error GJS registerClass casts the class to Button at runtime.
      indicator,
      0,
      position,
    );
  }

  private _unmountIndicator(): void {
    const indicator = this._indicator;
    this._indicator = null;
    this._mountedPosition = null;
    indicator?.destroy();
  }

  private _cleanupRuntime(settings: Gio.Settings): void {
    for (const id of this._settingsSignalIds) settings.disconnect(id);
    this._settingsSignalIds.length = 0;
    const controller = this._controller;
    this._controller = null;
    controller?.destroy();
    this._notifications?.destroy();
    this._notifications = null;
    this._tray?.destroy();
    this._tray = null;
    this._unmountIndicator();
    this._state = INITIAL_STATE;
  }

  override disable(): void {
    this._enableGeneration++;
    this._languageGeneration++;
    const settings = this._settings;
    this._settings = null;
    if (settings) this._cleanupRuntime(settings);
  }
}
