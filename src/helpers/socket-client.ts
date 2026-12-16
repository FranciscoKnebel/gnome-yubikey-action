import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { RECONNECT_DELAY_MS } from "../constants.js";
import { EventParser, type TouchEventCode } from "./events.js";
import { describeError, logWarn } from "./log.js";

Gio._promisify(Gio.SocketClient.prototype, "connect_async", "connect_finish");
Gio._promisify(Gio.InputStream.prototype, "read_bytes_async", "read_bytes_finish");

export interface DetectorSocketClientOptions {
  readonly socketPath: string;
  readonly onEvent: (code: TouchEventCode) => void;
  readonly onConnectionChange: (connected: boolean) => void;
}

export class DetectorSocketClient {
  private readonly _socketPath: string;
  private readonly _onEvent: (code: TouchEventCode) => void;
  private readonly _onConnectionChange: (connected: boolean) => void;
  private readonly _parser = new EventParser();
  private _cancellable = new Gio.Cancellable();
  private _connection: Gio.SocketConnection | null = null;
  private _started = false;
  private _connected = false;
  private _retrySourceId: number | null = null;
  private _retryResolve: (() => void) | null = null;
  private _failureLogged = false;

  constructor(options: DetectorSocketClientOptions) {
    this._socketPath = options.socketPath;
    this._onEvent = options.onEvent;
    this._onConnectionChange = options.onConnectionChange;
  }

  start(): void {
    if (this._started) return;
    this._started = true;
    this._cancellable = new Gio.Cancellable();
    void this._connectLoop();
  }

  stop(): void {
    if (!this._started) return;
    this._started = false;
    this._cancellable.cancel();
    this._cancelRetryWait();
    this._closeConnection();
    this._connected = false;
    this._parser.reset();
  }

  private _cancelRetryWait(): void {
    if (this._retrySourceId !== null) {
      GLib.Source.remove(this._retrySourceId);
      this._retrySourceId = null;
    }
    const resolve = this._retryResolve;
    this._retryResolve = null;
    resolve?.();
  }

  private _setConnected(connected: boolean): void {
    if (this._connected === connected) return;
    this._connected = connected;
    if (connected) this._failureLogged = false;
    this._onConnectionChange(connected);
  }

  private _closeConnection(): void {
    const connection = this._connection;
    this._connection = null;
    if (!connection) return;
    try {
      connection.close(null);
    } catch {
      // The connection may already be closed after a read error or cancellation.
    }
  }

  private async _connectLoop(): Promise<void> {
    while (this._started) {
      const cancellable = this._cancellable;
      try {
        const address = new Gio.UnixSocketAddress({ path: this._socketPath });
        const connection = await new Gio.SocketClient().connect_async(address, cancellable);
        if (!this._started || cancellable.is_cancelled()) {
          connection.close(null);
          return;
        }

        this._connection = connection;
        this._parser.reset();
        this._setConnected(true);
        await this._readConnection(connection, cancellable);
        if (!this._started || cancellable.is_cancelled()) return;
        throw new Error("yubikey-touch-detector socket closed");
      } catch (error) {
        if (!this._started || cancellable.is_cancelled()) return;
        const wasConnected = this._connected;
        this._closeConnection();
        this._setConnected(false);
        if (wasConnected || !this._failureLogged) {
          this._failureLogged = true;
          logWarn(
            `yubikey-touch-detector unavailable at ${this._socketPath}: ${describeError(error)}`,
          );
        }
        await this._wait(RECONNECT_DELAY_MS);
      }
    }
  }

  private async _readConnection(
    connection: Gio.SocketConnection,
    cancellable: Gio.Cancellable,
  ): Promise<void> {
    const input = connection.get_input_stream();
    if (!input) throw new Error("detector socket has no input stream");

    while (this._started && !cancellable.is_cancelled()) {
      const bytes = await input.read_bytes_async(64, GLib.PRIORITY_DEFAULT, cancellable);
      if (!this._started || cancellable.is_cancelled()) return;
      const data = bytes.get_data();
      if (!data || data.length === 0) return;
      for (const code of this._parser.push(data)) this._onEvent(code);
    }
  }

  private _wait(milliseconds: number): Promise<void> {
    if (!this._started) return Promise.resolve();
    return new Promise((resolve) => {
      this._retryResolve = resolve;
      this._retrySourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
        this._retrySourceId = null;
        this._retryResolve = null;
        resolve();
        return GLib.SOURCE_REMOVE;
      });
    });
  }
}
