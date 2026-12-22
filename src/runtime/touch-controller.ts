import type Gio from "gi://Gio";
import GLib from "gi://GLib";

import { CommandRunner } from "../helpers/command-runner.js";
import { CommandStore } from "../helpers/command-store.js";
import {
  dispatchForConnectionChange,
  parseTouchEventCode,
  type DetectorState,
  type TouchEventCode,
  type TouchReason,
} from "../helpers/events.js";
import { logError } from "../helpers/log.js";
import { isValidSocketPath, resolveDetectorSocketPath } from "../helpers/paths.js";
import { DetectorSocketClient } from "../helpers/socket-client.js";
import { SoundPlayer } from "../helpers/sound-player.js";
import { shouldPlaySound, type SoundSettings } from "../helpers/sound.js";

export interface TouchControllerOptions {
  readonly settings: Gio.Settings;
  readonly extensionPath: string;
  readonly onStateChange: (state: DetectorState) => void;
}

export class TouchController {
  private readonly _settings: Gio.Settings;
  private readonly _onStateChange: (state: DetectorState) => void;
  private readonly _soundPlayer: SoundPlayer;
  private readonly _commandStore: CommandStore;
  private readonly _commandRunner = new CommandRunner();
  private readonly _requests = new Map<TouchReason, symbol>();
  private readonly _socketPathChangedId: number;
  private _client: DetectorSocketClient | null = null;
  private _connected = false;
  private _destroyed = false;

  constructor(options: TouchControllerOptions) {
    this._settings = options.settings;
    this._onStateChange = options.onStateChange;
    this._commandStore = new CommandStore(this._settings, options.extensionPath);
    this._commandStore.normalizeOrder();
    this._soundPlayer = new SoundPlayer(this._settings);
    this._socketPathChangedId = this._settings.connect("changed::detector-socket-path", () =>
      this._restartClient(),
    );
  }

  start(): void {
    if (this._destroyed) return;
    this._startClient();
    this._notifyState();
  }

  destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;
    this._stopClient();
    this._settings.disconnect(this._socketPathChangedId);
    this._soundPlayer.destroy();
    this._commandRunner.destroy();
    this._commandStore.destroy();
  }

  private _socketPath(): string {
    return resolveDetectorSocketPath(
      this._settings.get_string("detector-socket-path"),
      GLib.get_user_runtime_dir(),
      GLib.get_home_dir(),
    );
  }

  private _startClient(): void {
    if (this._destroyed) return;
    this._stopClient();
    const socketPath = this._socketPath();
    if (!isValidSocketPath(socketPath)) {
      logError("yubikey-touch-detector requires an absolute socket path of at most 107 bytes");
      return;
    }
    this._client = new DetectorSocketClient({
      socketPath,
      onEvent: (code) => this._handleTouchEvent(code),
      onConnectionChange: (connected) => this._handleConnectionChange(connected),
    });
    this._client.start();
  }

  private _stopClient(): void {
    this._client?.stop();
    this._client = null;
    this._connected = false;
    this._requests.clear();
  }

  private _restartClient(): void {
    if (this._destroyed) return;
    const wasConnected = this._connected;
    this._stopClient();
    if (wasConnected) {
      this._handleConnectionChange(false);
    } else {
      this._notifyState();
    }
    this._startClient();
  }

  private _handleTouchEvent(code: TouchEventCode): void {
    if (this._destroyed) return;
    const event = parseTouchEventCode(code);
    if (!event) return;

    const request = event.state === "start" ? Symbol(event.reason) : null;
    if (request) this._requests.set(event.reason, request);
    else this._requests.delete(event.reason);
    this._notifyState();

    const canPlay = () =>
      this._requests.get(event.reason) === request && shouldPlaySound(event, this._soundSettings());
    if (canPlay()) {
      void this._soundPlayer.play(canPlay).catch((error: unknown) => {
        logError("failed to play sound", error);
      });
    }
    this._commandRunner.run(this._commandStore.list(), event);
  }

  private _handleConnectionChange(connected: boolean): void {
    if (this._destroyed) return;
    this._connected = connected;
    if (!connected) this._requests.clear();
    this._notifyState();
    this._commandRunner.run(this._commandStore.list(), dispatchForConnectionChange(connected));
  }

  private _notifyState(): void {
    this._onStateChange({
      connected: this._connected,
      activeReasons: new Set(this._requests.keys()),
    });
  }

  private _soundSettings(): SoundSettings {
    return {
      enabled: this._settings.get_boolean("sound-enabled"),
      onGpg: this._settings.get_boolean("sound-on-gpg"),
      onU2f: this._settings.get_boolean("sound-on-u2f"),
      onMac: this._settings.get_boolean("sound-on-mac"),
    };
  }
}
