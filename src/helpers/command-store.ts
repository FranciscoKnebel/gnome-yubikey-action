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

function readRule(id: string, settings: Gio.Settings): CommandRule {
  const event = settings.get_string("event");
  return {
    id,
    name: settings.get_string("name"),
    enabled: settings.get_boolean("enabled"),
    event: isTriggerId(event) ? event : DEFAULT_TRIGGER,
    command: settings.get_string("command"),
  };
}

/** Owns relocatable GSettings instances for custom command rules. */
export class CommandStore {
  private readonly _settings: Gio.Settings;
  private readonly _schema: Gio.SettingsSchema;
  private readonly _instances = new Map<string, Gio.Settings>();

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
    const ids = uniqueValidCommandIds(this._settings.get_strv("command-order"));
    const active = new Set(ids);
    for (const id of this._instances.keys()) {
      if (!active.has(id)) this._instances.delete(id);
    }
    return ids.map((id) => readRule(id, this.settingsFor(id)));
  }

  add(): string | null {
    const order = uniqueValidCommandIds(this._settings.get_strv("command-order"));
    let id = GLib.uuid_string_random();
    while (order.includes(id)) id = GLib.uuid_string_random();
    const settings = this.settingsFor(id);
    // The legacy schema enables rules by default. Publish only a fully initialized rule.
    const initialized =
      settings.set_boolean("enabled", false) &&
      settings.set_string("name", "") &&
      settings.set_string("event", DEFAULT_TRIGGER) &&
      settings.set_string("command", "");
    if (initialized && this._settings.set_strv("command-order", [...order, id])) return id;
    this._clearRule(id);
    return null;
  }

  remove(id: string): boolean {
    if (!isValidCommandId(id)) return false;
    const order = this._settings.get_strv("command-order");
    const remaining = order.filter((value) => value !== id);
    if (!this._settings.set_strv("command-order", remaining)) return false;
    this._clearRule(id);
    return true;
  }

  private _clearRule(id: string): void {
    const instance = this.settingsFor(id);
    for (const key of COMMAND_KEYS) instance.reset(key);
    this._instances.delete(id);
  }

  destroy(): void {
    this._instances.clear();
  }

  settingsFor(id: string): Gio.Settings {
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
