import Gio from "gi://Gio";
import GLib from "gi://GLib";
import System from "system";

import { SCHEMA_ID } from "../../dist/constants.js";
import { CommandStore } from "../../dist/helpers/command-store.js";
import { SoundPlayer } from "../../dist/helpers/sound-player.js";
import { TouchController } from "../../dist/runtime/touch-controller.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const testDir = GLib.dir_make_tmp("yubikey-action-gjs-test-XXXXXX");
if (!testDir) throw new Error("failed to create temporary test directory");
const socketPath = GLib.build_filenamev([testDir, "detector.sock"]);
const commandLogPath = GLib.build_filenamev([testDir, "commands.log"]);
const playerLogPath = GLib.build_filenamev([testDir, "player.log"]);
const cacheDir = GLib.build_filenamev([testDir, "cache"]);
const scriptPath = GLib.filename_from_uri(import.meta.url)[0];
const gjsTestDir = GLib.path_get_dirname(scriptPath);
const testsDir = GLib.path_get_dirname(gjsTestDir);
const repoRoot = GLib.path_get_dirname(testsDir);
const fakeBinDir = GLib.build_filenamev([gjsTestDir, "bin"]);
const fakeDetector = GLib.build_filenamev([gjsTestDir, "fake-detector.py"]);

GLib.setenv("GSETTINGS_BACKEND", "memory", true);
GLib.setenv("XDG_CACHE_HOME", cacheDir, true);
GLib.setenv("FAKE_PLAYER_LOG", playerLogPath, true);
GLib.setenv("PATH", `${fakeBinDir}:${GLib.getenv("PATH") ?? "/usr/bin:/bin"}`, true);

const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
  GLib.build_filenamev([repoRoot, "src", "schemas"]),
  Gio.SettingsSchemaSource.get_default(),
  false,
);
const schema = schemaSource.lookup(SCHEMA_ID, false);
if (!schema) throw new Error(`missing schema ${SCHEMA_ID}; run npm run schema:compile first`);

const settings = new Gio.Settings({ settings_schema: schema });
settings.set_string("detector-socket-path", socketPath);
settings.set_boolean("sound-enabled", true);
settings.set_string("sound-file", "/usr/share/sounds/freedesktop/stereo/message-new-instant.oga");
settings.set_double("sound-volume", 5.0);

const store = new CommandStore(settings, GLib.build_filenamev([repoRoot, "src"]));
store.normalizeOrder();
function addRule(event, command) {
  const id = store.add();
  const ruleSettings = store.settingsFor(id);
  ruleSettings.set_string("name", event);
  ruleSettings.set_string("event", event);
  ruleSettings.set_string("command", command);
}
addRule(
  "any-start",
  `printf 'start:%s:%s\\n' "$YUBIKEY_ACTION_EVENT" "$YUBIKEY_ACTION_STATE" >> "${commandLogPath}"`,
);
addRule("any-stop", `printf 'stop:%s\\n' "$YUBIKEY_ACTION_EVENT" >> "${commandLogPath}"`);
addRule("detector-connected", `printf 'connected\\n' >> "${commandLogPath}"`);
addRule("detector-disconnected", `printf 'disconnected\\n' >> "${commandLogPath}"`);
store.destroy();

const python = GLib.find_program_in_path("python3") ?? "/usr/bin/python3";
const server = Gio.Subprocess.new(
  [python, fakeDetector, socketPath],
  Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
);

const waitStart = GLib.get_monotonic_time();
while (!GLib.file_test(socketPath, GLib.FileTest.EXISTS)) {
  if (GLib.get_monotonic_time() - waitStart > 2_000_000) {
    throw new Error("fake detector did not create its socket in time");
  }
  GLib.usleep(20_000);
}

const states = [];
const controller = new TouchController({
  settings,
  extensionPath: GLib.build_filenamev([repoRoot, "src"]),
  onStateChange: (state) => {
    states.push({ connected: state.connected, reasons: [...state.activeReasons] });
  },
});
controller.start();

const loop = new GLib.MainLoop(null, false);
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2400, () => {
  controller.destroy();
  loop.quit();
  return GLib.SOURCE_REMOVE;
});
loop.run();

const [okCommands, commandBytes] = GLib.file_get_contents(commandLogPath);
assert(okCommands, "custom command log was not written");
const commandLines = new TextDecoder().decode(commandBytes).trim().split("\n");
assert(
  commandLines.includes("connected"),
  `missing connected event: ${JSON.stringify(commandLines)}`,
);
assert(
  commandLines.includes("start:U2F_1:start"),
  `missing U2F start: ${JSON.stringify(commandLines)}`,
);
assert(commandLines.includes("stop:U2F_0"), `missing U2F stop: ${JSON.stringify(commandLines)}`);
assert(
  commandLines.includes("start:GPG_1:start"),
  `missing GPG start: ${JSON.stringify(commandLines)}`,
);
assert(
  commandLines.filter((line) => line === "disconnected").length === 1,
  `expected one disconnect event: ${JSON.stringify(commandLines)}`,
);

const [okPlayer, playerBytes] = GLib.file_get_contents(playerLogPath);
assert(okPlayer, "fake player was not invoked");
const playerLines = new TextDecoder().decode(playerBytes).trim().split("\n");
assert(playerLines.length === 2, `expected two sound plays, got ${JSON.stringify(playerLines)}`);
assert(
  playerLines.every((line) => line.includes("message-new-instant")),
  `unexpected sound file: ${JSON.stringify(playerLines)}`,
);

const lastState = states[states.length - 1];
assert(
  lastState?.connected === false,
  `expected disconnected final state: ${JSON.stringify(states)}`,
);
assert(
  lastState?.reasons.length === 0,
  `expected no active reasons at end: ${JSON.stringify(states)}`,
);
assert(
  states.some((state) => state.connected && state.reasons.includes("u2f")),
  `missing U2F active state: ${JSON.stringify(states)}`,
);
assert(
  states.some((state) => state.connected && state.reasons.includes("gpg")),
  `missing GPG active state: ${JSON.stringify(states)}`,
);

settings.set_string("sound-file", GLib.build_filenamev([testDir, "missing.oga"]));
const fallbackPlayer = new SoundPlayer(settings);
let fallbackPlayed = false;
let fallbackError = null;
const fallbackLoop = new GLib.MainLoop(null, false);
void fallbackPlayer
  .play()
  .then((played) => {
    fallbackPlayed = played;
  })
  .catch((error) => {
    fallbackError = error;
  })
  .finally(() => {
    fallbackPlayer.destroy();
    fallbackLoop.quit();
  });
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 3000, () => {
  fallbackLoop.quit();
  return GLib.SOURCE_REMOVE;
});
fallbackLoop.run();
assert(fallbackError === null, `fallback player failed: ${JSON.stringify(fallbackError)}`);
assert(fallbackPlayed, "missing sound file did not fall back to canberra bell");
const [okFallbackLog, fallbackBytes] = GLib.file_get_contents(playerLogPath);
assert(okFallbackLog, "missing fallback player log");
const fallbackLines = new TextDecoder().decode(fallbackBytes).trim().split("\n");
assert(
  fallbackLines.some((line) => line.startsWith("canberra -i bell")),
  `missing fallback bell invocation: ${JSON.stringify(fallbackLines)}`,
);

server.force_exit();
Gio.Subprocess.new(
  ["rm", "-rf", testDir],
  Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
);
print("GJS runtime smoke test passed");
System.exit(0);
