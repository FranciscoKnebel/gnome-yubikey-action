import Gio from "gi://Gio";

import { COMMAND_KEYS, COMMAND_SCHEMA_ID, SCHEMA_ID } from "../../dist/constants.js";
import { CommandStore } from "../../dist/helpers/command-store.js";
import { commandPath } from "../../dist/helpers/commands.js";

export function testCommandWrites(source, extensionPath) {
  const schema = source.lookup(SCHEMA_ID, false);
  const settings = Gio.Settings.new_full(schema, Gio.memory_settings_backend_new(), null);
  const ruleSchema = source.lookup(COMMAND_SCHEMA_ID, false);
  const readOnly = Gio.null_settings_backend_new();
  const locked = new CommandStore(settings, extensionPath);
  locked.settingsFor = (id) => Gio.Settings.new_full(ruleSchema, readOnly, commandPath(id));
  if (locked.add() !== null || settings.get_strv("command-order").length) {
    throw new Error("published a rule that could not be disabled");
  }
  locked.destroy();

  const store = new CommandStore(settings, extensionPath);
  const existing = store.add();
  if (!existing) throw new Error("could not create a writable command");
  const saved = store.settingsFor(existing);
  saved.set_string("command", "echo saved");
  let attempted;
  settings.set_strv = (_key, ids) => {
    attempted = ids;
    return false;
  };
  if (store.add() !== null || attempted?.length !== 2) {
    throw new Error("ignored a rejected command order");
  }
  const pending = store.settingsFor(attempted[1]);
  if (COMMAND_KEYS.some((key) => pending.get_user_value(key) !== null)) {
    throw new Error("unpublished command left partial settings");
  }
  if (store.remove(existing) || saved.get_string("command") !== "echo saved") {
    throw new Error("rejected removal cleared a saved command");
  }
  const rules = store.list();
  if (rules.length !== 1 || rules[0].id !== existing || rules[0].enabled) {
    throw new Error("failed command writes changed the existing rule");
  }
  store.destroy();
}
