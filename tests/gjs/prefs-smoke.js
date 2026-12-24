import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";
import System from "system";

import { SCHEMA_ID } from "../../dist/constants.js";
import { CommandStore } from "../../dist/helpers/command-store.js";
import { gettext } from "../../dist/helpers/gettext.js";
import { populatePreferencesWindow } from "../../dist/preferences-window.js";
import { until } from "./until.js";

async function checkSocketStatus(settings, row) {
  const directory = GLib.dir_make_tmp("yubikey-prefs-XXXXXX");
  const path = GLib.build_filenamev([directory, "test-$&.sock"]);
  const file = GLib.build_filenamev([directory, "regular"]);
  const listener = new Gio.SocketListener();
  try {
    GLib.file_set_contents(file, "regular file");
    settings.set_string("detector-socket-path", file);
    await until(
      () => row.subtitle.includes(`não encontrado em ${file}`),
      "regular file reported as socket",
    );
    listener.add_address(
      new Gio.UnixSocketAddress({ path }),
      Gio.SocketType.STREAM,
      Gio.SocketProtocol.DEFAULT,
      null,
    );
    settings.set_string("detector-socket-path", path);
    await until(
      () => row.subtitle === `Arquivo de socket encontrado em ${path}`,
      "Unix socket not recognized or path changed",
    );
    settings.set_string("detector-socket-path", file);
    settings.set_string("detector-socket-path", "relative");
    if (!row.subtitle.includes("107")) throw new Error("missing invalid socket path feedback");
  } finally {
    listener.close();
    GLib.unlink(file);
    GLib.unlink(path);
    GLib.rmdir(directory);
  }
}

function find(widget, predicate) {
  if (predicate(widget)) return widget;
  for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
    const match = find(child, predicate);
    if (match) return match;
  }
  return null;
}

async function checkPendingSettings(settings, row, button) {
  const file = row("Arquivo de som");
  const status = row("Som de teste");
  const play = button("Reproduzir");
  const saved = settings.get_string("sound-file");
  const pending = "/tmp/unsaved.oga";
  const played = [];
  const player = file.get_ancestor(Adw.PreferencesPage.$gtype)._soundPlayer;
  const commandSettings = row("Rule & <name>")._settings;
  try {
    player.play = () => {
      played.push(settings.get_string("sound-file"));
      return Promise.resolve("original");
    };
    settings.set_string = () => false;
    commandSettings.set_string = () => false;
    file.text = pending;
    play.emit("clicked");
    if (played.length) throw new Error("played the saved file after rejecting a new path");
    if (
      file.text !== saved ||
      !play.sensitive ||
      !status.subtitle.includes("Não foi possível salvar")
    ) {
      throw new Error("missing sound path rollback or error");
    }
    const socket = row("Caminho personalizado do socket");
    socket.text = "/tmp/unsaved.sock";
    socket.emit("apply");
    if (socket.text !== settings.get_string("detector-socket-path"))
      throw new Error("rejected socket path is still visible");
    for (const title of ["Posição", "Gatilho", "Idioma de exibição"]) {
      const combo = row(title);
      const previous = combo.selected;
      combo.selected = previous === 0 ? 1 : 0;
      if (combo.selected !== previous)
        throw new Error(`rejected selection is still visible: ${title}`);
    }
    delete settings.set_string;
    file.text = pending;
    play.emit("clicked");
    await until(() => play.sensitive, "sound test button stayed disabled");
    if (played.length !== 1 || played[0] !== pending)
      throw new Error("did not play the accepted sound path");
  } finally {
    delete settings.set_string;
    delete commandSettings.set_string;
    delete player.play;
  }
}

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
if (!ruleId) throw new Error("failed to add the initial command");
store.settingsFor(ruleId).set_string("name", "Rule & <name>");
store.settingsFor(ruleId).set_string("command", "echo one && echo two\nprintf '%s\\n' done");
settings.set_string("language", "pt_BR");

const loop = new GLib.MainLoop(null, false);
let failure = null;

void (async () => {
  try {
    const window = new Adw.PreferencesWindow();
    const loaded = populatePreferencesWindow(
      window,
      settings,
      GLib.build_filenamev([repoRoot, "dist"]),
    );
    if (!window.get_visible_page()) throw new Error("Shell 45/46 requires a synchronous page");
    await loaded;
    for (const title of ["Geral", "Alertas", "Comandos"]) {
      if (!find(window, (w) => w instanceof Adw.PreferencesPage && w.title === title)) {
        throw new Error(`missing translated page: ${title}`);
      }
    }
    const row = (title) =>
      find(window, (w) => w instanceof Adw.PreferencesRow && w.title === title);
    const blink = row("Intervalo de piscar (ms)");
    const volume = row("Ganho de volume");
    if (blink.value !== 450 || volume.value !== 5)
      throw new Error("spin row defaults differ from settings");
    blink.value = 750;
    volume.value = 2.5;
    if (
      settings.get_int("indicator-blink-interval-ms") !== 750 ||
      settings.get_double("sound-volume") !== 2.5
    )
      throw new Error("spin row edits were not applied");
    await checkSocketStatus(settings, row("Socket do detector"));
    const preview = row("YubiKey Action");
    if (preview.use_markup || preview.subtitle !== "Toque na sua YubiKey para continuar (GPG).") {
      throw new Error("missing plain-text notification preview");
    }
    row("Mostrar notificações na área de trabalho").active = true;
    row("Ativar alerta sonoro").active = false;
    if (!settings.get_boolean("notification-enabled") || settings.get_boolean("sound-enabled")) {
      throw new Error("notification and sound switches must be independent");
    }
    row("Título da notificação").text = "<{reason}> & {event}";
    row("Mensagem da notificação").text = "{trigger} {reason} {reason}";
    row("Solicitação para prévia").selected = 2;
    if (preview.title !== "<HMAC> & MAC_1" || preview.subtitle !== "mac-start HMAC HMAC") {
      throw new Error(`incorrect preview: ${preview.title} ${preview.subtitle}`);
    }
    const defaultFile = settings.get_string("sound-file");
    settings.set_string("sound-file", "/tmp/test.oga");
    find(window, (w) => w instanceof Gtk.Button && w.tooltip_text === "Restaurar som padrão").emit(
      "clicked",
    );
    if (settings.get_string("sound-file") !== defaultFile) throw new Error("sound reset failed");
    const commandEditor = (label) => {
      const editor = find(window, (w) => w instanceof Gtk.TextView);
      const caption = find(window, (w) => w instanceof Gtk.Label && w.label === label);
      if (!editor || caption?.get_mnemonic_widget() !== editor)
        throw new Error("command editor is missing its accessible label");
      return editor;
    };
    const editor = commandEditor("Comando");
    const button = (label) => find(window, (w) => w instanceof Gtk.Button && w.label === label);
    settings.set_strv = () => false;
    button("Adicionar comando").emit("clicked");
    delete settings.set_strv;
    const writeError =
      "Não foi possível salvar a alteração. As configurações anteriores continuam valendo.";
    if (!find(window, (w) => w instanceof Gtk.Label && w.label === writeError)) {
      throw new Error("missing feedback for a rejected command write");
    }
    await checkPendingSettings(settings, row, button);
    const rule = store.settingsFor(ruleId);
    rule.set_boolean("enabled", true);
    const original = rule.get_string("command");
    editor.buffer.text = "echo draft";
    if (rule.get_string("command") !== original) throw new Error("draft became executable");
    rule.set_string("command", "echo external");
    if (editor.buffer.text !== "echo draft") throw new Error("external update replaced draft");
    button("Descartar").emit("clicked");
    if (editor.buffer.text !== "echo external") throw new Error("discard ignored external update");
    rule.set_string("command", original);
    if (editor.buffer.text !== original) throw new Error("clean editor ignored external update");
    editor.buffer.text = "echo saved\necho done";
    button("Aplicar comando").emit("clicked");
    if (rule.get_string("command") !== "echo saved\necho done") throw new Error("apply failed");
    editor.buffer.text = "echo pending";
    settings.set_string("language", "en");
    if (gettext("Alerts") !== "Alertas")
      throw new Error("active translations cleared during reload");
    settings.set_string("language", "pt_BR");
    settings.set_string("language", "en");
    await until(() => window.get_visible_page()?.title === "General", "language change timed out");
    const rebuilt = commandEditor("Command");
    if (
      rebuilt.buffer.text !== "echo pending" ||
      rule.get_string("command") !== "echo saved\necho done"
    ) {
      throw new Error("language change lost or published the pending draft");
    }
    settings.set_string("language", "pt_BR");
    await until(
      () => window.get_visible_page()?.title === "Geral",
      "Portuguese catalog did not load",
    );
    settings.set_string("language", "missing");
    if (gettext("Alerts") !== "Alertas")
      throw new Error("pending fallback cleared the active catalog");
    await until(
      () => window.get_visible_page()?.title === "General",
      "missing catalog did not fall back",
    );
    window.emit("close-request");
    if (window.get_visible_page()) throw new Error("page still attached after cleanup");
    store.destroy();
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
