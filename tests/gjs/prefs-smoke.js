import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";
import System from "system";

import { SCHEMA_ID } from "../../dist/constants.js";
import { CommandStore } from "../../dist/helpers/command-store.js";
import { configureTranslations } from "../../dist/helpers/gettext.js";
import { CommandsPreferencesPage } from "../../dist/ui/prefs/commands-page.js";
import { GeneralPreferencesPage } from "../../dist/ui/prefs/general-page.js";
import { SoundPreferencesPage } from "../../dist/ui/prefs/sound-page.js";

const scriptPath = GLib.filename_from_uri(import.meta.url)[0];
const gjsTestDir = GLib.path_get_dirname(scriptPath);
const testsDir = GLib.path_get_dirname(gjsTestDir);
const repoRoot = GLib.path_get_dirname(testsDir);

Adw.init();
Gtk.init();

const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
  GLib.build_filenamev([repoRoot, "src", "schemas"]),
  Gio.SettingsSchemaSource.get_default(),
  false,
);
const schema = schemaSource.lookup(SCHEMA_ID, false);
if (!schema) throw new Error(`missing schema ${SCHEMA_ID}; run npm run schema:compile first`);

const settings = new Gio.Settings({ settings_schema: schema });
const store = new CommandStore(settings, GLib.build_filenamev([repoRoot, "src"]));
store.normalizeOrder();
const ruleId = store.add();
store.settingsFor(ruleId).set_string("name", "Rule & <name>");
store.settingsFor(ruleId).set_string("command", "echo one && echo two\nprintf '%s\\n' done");
store.destroy();

const [okLanguages, languageBytes] = GLib.file_get_contents(
  GLib.build_filenamev([repoRoot, "dist", "locale", "languages.json"]),
);
if (!okLanguages)
  throw new Error("missing dist/locale/languages.json; run npm run compile:mo first");
const languages = JSON.parse(new TextDecoder().decode(languageBytes));

const loop = new GLib.MainLoop(null, false);
let failure = null;

void (async () => {
  try {
    await configureTranslations(GLib.build_filenamev([repoRoot, "dist"]), "pt_BR");
    const window = new Adw.PreferencesWindow();
    const general = new GeneralPreferencesPage(settings, languages);
    const sound = new SoundPreferencesPage(settings);
    const commands = new CommandsPreferencesPage(settings, GLib.build_filenamev([repoRoot, "src"]));
    window.add(general);
    window.add(sound);
    window.add(commands);

    const titles = [general.title, sound.title, commands.title];
    if (JSON.stringify(titles) !== JSON.stringify(["Geral", "Som", "Comandos"])) {
      throw new Error(`unexpected translated page titles: ${JSON.stringify(titles)}`);
    }
    window.destroy();
  } catch (error) {
    failure = error;
  } finally {
    loop.quit();
  }
})();

GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, () => {
  failure ??= new Error("preferences smoke test timed out");
  loop.quit();
  return GLib.SOURCE_REMOVE;
});
loop.run();

if (failure) {
  print("ERROR", failure, failure?.stack);
  System.exit(1);
}
print("GJS preferences smoke test passed");
System.exit(0);
