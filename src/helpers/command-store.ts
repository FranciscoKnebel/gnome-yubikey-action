import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { COMMAND_KEYS, COMMAND_SCHEMA_ID } from "../constants.js";
import {
  commandPath,
  isValidCommandId,
  uniqueValidCommandIds,
  type CommandRule,
} from "./commands.js";
import { DEFAULT_TRIGGER, isTriggerId } from "./events.js";

export type CommandChangeHandler = (id: string, key: string) => void;

type CommandValues = Omit<CommandRule, "id">;

function readValues(settings: Gio.Settings): CommandValues | null {
  const rawEvent = settings.get_string("event");
  const event = isTriggerId(rawEvent) ? rawEvent : DEFAULT_TRIGGER;
  return {
    name: settings.get_string("name"),
    enabled: settings.get_boolean("enabled"),
    event,
    command: settings.get_string("command"),
  };
}

function writeValues(settings: Gio.Settings, values: CommandValues): void {
  settings.set_string("name", values.name);
  settings.set_boolean("enabled", values.enabled);
  settings.set_string("event", values.event);
  settings.set_string("command", values.command);
}

/** Owns relocatable GSettings instances for custom command rules. */
export class CommandStore {
  private readonly _settings: Gio.Settings;
  private readonly _schema: Gio.SettingsSchema;
  private readonly _instances = new Map<string, Gio.Settings>();
  private readonly _signalIds = new Map<string, number[]>();
  private _handler: CommandChangeHandler | null = null;

  constructor(settings: Gio.Settings, extensionPath: string) {
    this._settings = settings;
    const source = Gio.SettingsSchemaSource.new_from_directory(
      GLib.build_filenamev([extensionPath, "schemas"]),
      Gio.SettingsSchemaSource.get_default(),
      false,
    );
    const schema = source.lookup(COMMAND_SCHEMA_ID, false);
    if (!schema) throw new Error(`Missing bundled schema: ${COMMAND_SCHEMA_ID}`);
    this._schema = schema;
  }

  normalizeOrder(): void {
    const values = this._settings.get_strv("command-order");
    const ids = uniqueValidCommandIds(values);
    if (ids.length !== values.length || ids.some((id, index) => id !== values[index])) {
      this._settings.set_strv("command-order", ids);
    }
  }

  list(): CommandRule[] {
    const rules: CommandRule[] = [];
    for (const id of uniqueValidCommandIds(this._settings.get_strv("command-order"))) {
      const rule = this.get(id);
      if (rule) rules.push(rule);
    }
    return rules;
  }

  get(id: string): CommandRule | null {
    const order = uniqueValidCommandIds(this._settings.get_strv("command-order"));
    if (!order.includes(id)) return null;
    const values = readValues(this._open(id));
    return values ? { id, ...values } : null;
  }

  settingsFor(id: string): Gio.Settings {
    return this._open(id);
  }

  add(): string {
    const existing = new Set(this._settings.get_strv("command-order"));
    let id = GLib.uuid_string_random();
    while (!isValidCommandId(id) || existing.has(id)) id = GLib.uuid_string_random();
    const defaults: CommandValues = {
      name: "",
      enabled: false,
      event: DEFAULT_TRIGGER,
      command: "",
    };
    writeValues(this._open(id), defaults);
    this._settings.set_strv("command-order", [...this._settings.get_strv("command-order"), id]);
    return id;
  }

  remove(id: string): void {
    if (isValidCommandId(id)) {
      this._settings.set_strv(
        "command-order",
        this._settings.get_strv("command-order").filter((value) => value !== id),
      );
    }
    this.unwatch(id);
    if (!isValidCommandId(id)) return;
    const instance = this._open(id);
    for (const key of COMMAND_KEYS) instance.reset(key);
    this._instances.delete(id);
  }

  onChange(handler: CommandChangeHandler | null): void {
    this._handler = handler;
  }

  watch(id: string): void {
    if (this._signalIds.has(id)) return;
    const settings = this._open(id);
    const ids = COMMAND_KEYS.map((key) =>
      settings.connect(`changed::${key}`, () => this._handler?.(id, key)),
    );
    this._signalIds.set(id, ids);
  }

  unwatch(id: string): void {
    const ids = this._signalIds.get(id);
    if (!ids) return;
    const settings = this._open(id);
    for (const signalId of ids) settings.disconnect(signalId);
    this._signalIds.delete(id);
  }

  destroy(): void {
    this._handler = null;
    for (const id of this._signalIds.keys()) this.unwatch(id);
    this._instances.clear();
  }

  release(id: string): void {
    this.unwatch(id);
    this._instances.delete(id);
  }

  private _open(id: string): Gio.Settings {
    let settings = this._instances.get(id);
    if (!settings) {
      settings = new Gio.Settings({
        settings_schema: this._schema,
        path: commandPath(id),
      });
      this._instances.set(id, settings);
    }
    return settings;
  }
}
