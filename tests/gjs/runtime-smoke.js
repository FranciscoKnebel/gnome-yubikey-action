import Gio from "gi://Gio";
import GLib from "gi://GLib";
import System from "system";

import { SCHEMA_ID } from "../../dist/constants.js";
import { CommandStore } from "../../dist/helpers/command-store.js";
import { SoundPlayer } from "../../dist/helpers/sound-player.js";
import { TouchController } from "../../dist/runtime/touch-controller.js";
import { TouchNotifications } from "../../dist/ui/notifications.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const testDir = GLib.getenv("YUBIKEY_TEST_ROOT");
if (!testDir || GLib.get_user_cache_dir() !== testDir)
  throw new Error("run with npm run test:gjs to isolate the cache");
const socketPath = GLib.build_filenamev([testDir, "detector.sock"]);
const commandLogPath = GLib.build_filenamev([testDir, "commands.log"]);
const playerLogPath = GLib.build_filenamev([testDir, "player.log"]);
const cacheDir = testDir;
const fixture = GLib.build_filenamev([testDir, "fixture.wav"]);
const scriptPath = GLib.filename_from_uri(import.meta.url)[0];
const gjsTestDir = GLib.path_get_dirname(scriptPath);
const testsDir = GLib.path_get_dirname(gjsTestDir);
const repoRoot = GLib.path_get_dirname(testsDir);
const fakeBinDir = GLib.build_filenamev([gjsTestDir, "bin"]);
const fakeDetector = GLib.build_filenamev([gjsTestDir, "fake-detector.py"]);

GLib.setenv("GSETTINGS_BACKEND", "memory", true);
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
const visible = new Set();
let shown = 0;
const notifications = new TouchNotifications(settings, (content) => {
  shown++;
  visible.add(content);
  return () => visible.delete(content);
});
const idle = { connected: true, activeReasons: new Set() };
const gpg = { connected: true, activeReasons: new Set(["gpg"]) };
const both = { connected: true, activeReasons: new Set(["gpg", "mac"]) };
notifications.update(idle, gpg);
assert(!visible.size, "notifications must default to off");
settings.set_boolean("notification-enabled", true);
settings.set_boolean("notification-critical", true);
settings.set_string("notification-title", "{reason} {event}");
settings.set_string("notification-body", "{trigger} <&> {unknown}");
notifications.update(idle, gpg);
notifications.update(gpg, gpg);
const [first] = visible;
assert(
  shown === 1 &&
    first.critical &&
    first.title === "GPG GPG_1" &&
    first.body === "gpg-start <&> {unknown}",
  "incorrect or duplicate notification",
);
notifications.update(gpg, both);
assert(visible.size === 2, "overlapping touch reasons should notify separately");
notifications.update(both, gpg);
assert(visible.size === 1 && visible.has(first), "stop dismissed another reason");
settings.set_boolean("notification-on-gpg", false);
assert(!visible.size, "turning off a reason must dismiss its notification");
notifications.update(idle, gpg);
assert(!visible.size, "disabled reason still notified");
notifications.update(gpg, both);
notifications.update(both, { connected: false, activeReasons: new Set() });
assert(!visible.size, "disconnect left notifications behind");
notifications.update(idle, both);
settings.set_boolean("notification-enabled", false);
assert(!visible.size, "master switch left notifications behind");
settings.set_boolean("notification-enabled", true);
notifications.update(idle, both);
assert(visible.size === 1, "expected only HMAC");
notifications.destroy();
assert(!visible.size, "notification cleanup failed");
settings.set_string("detector-socket-path", socketPath);
settings.set_boolean("sound-enabled", true);
settings.set_string("sound-file", fixture);
settings.set_double("sound-volume", 5.0);

const store = new CommandStore(settings, GLib.build_filenamev([repoRoot, "src"]));
store.normalizeOrder();
function addRule(event, command) {
  const id = store.add();
  const ruleSettings = store.settingsFor(id);
  assert(!ruleSettings.get_boolean("enabled"), "new rule started enabled");
  ruleSettings.set_string("name", event);
  ruleSettings.set_string("event", event);
  ruleSettings.set_string("command", command);
  ruleSettings.set_boolean("enabled", true);
}
addRule(
  "any-start",
  `printf 'start:%s:%s\\n' "$YUBIKEY_ACTION_EVENT" "$YUBIKEY_ACTION_STATE" >> "${commandLogPath}"`,
);
addRule(
  "any-stop",
  `printf 'stop:%s:%s\\n' "$YUBIKEY_ACTION_EVENT" "$YUBIKEY_ACTION_TRIGGER" >> "${commandLogPath}"`,
);
addRule("u2f-stop", `printf '%s\\n' "$YUBIKEY_ACTION_TRIGGER" >> "${commandLogPath}"`);
addRule(
  "mac-start",
  `echo running >> "${commandLogPath}"; (sleep 1.5; echo survived >> "${commandLogPath}") & wait`,
);
addRule("detector-connected", `printf 'connected\\n' >> "${commandLogPath}"`);
addRule("detector-disconnected", `printf 'disconnected\\n' >> "${commandLogPath}"`);
store.destroy();

const python = GLib.find_program_in_path("python3") ?? "/usr/bin/python3";
const server = Gio.Subprocess.new(
  [python, fakeDetector, socketPath, fixture],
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
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2600, () => {
  controller.destroy();
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1600, () => {
    loop.quit();
    return GLib.SOURCE_REMOVE;
  });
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
assert(
  commandLines.includes("stop:U2F_0:any-stop"),
  `missing aggregate trigger: ${JSON.stringify(commandLines)}`,
);
assert(commandLines.includes("u2f-stop"), "missing exact trigger");
assert(commandLines.filter((line) => line === "connected").length === 2, "expected a reconnect");
assert(
  commandLines.includes("running") && !commandLines.includes("survived"),
  "command group was not stopped",
);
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
assert(playerLines.length === 3, `expected three sound plays, got ${JSON.stringify(playerLines)}`);
assert(
  playerLines.every(
    (line) =>
      line.startsWith(`${cacheDir}/gnome-yubikey-action/sound/fixture-`) && line.endsWith(".wav"),
  ),
  `unexpected sound file: ${JSON.stringify(playerLines)}`,
);
const wav = GLib.file_get_contents(playerLines[0])[1];
const samples = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
assert(samples.getInt16(wav.length - 2, true) === 500, "expected linear gain of 5");

const lastState = states[states.length - 1];
assert(
  lastState?.connected && lastState.reasons.includes("mac"),
  `expected MAC after reconnect: ${JSON.stringify(states)}`,
);
assert(
  states.some((state, i) => i > 0 && !state.connected && state.reasons.length === 0),
  `expected no active reasons on disconnect: ${JSON.stringify(states)}`,
);
assert(
  states.some((state) => state.connected && state.reasons.includes("u2f")),
  `missing U2F active state: ${JSON.stringify(states)}`,
);
assert(
  states.some((state) => state.connected && state.reasons.includes("gpg")),
  `missing GPG active state: ${JSON.stringify(states)}`,
);

GLib.unlink(fixture);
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
assert(fallbackPlayed === "bell", "missing sound file did not fall back to canberra bell");
const [okFallbackLog, fallbackBytes] = GLib.file_get_contents(playerLogPath);
assert(okFallbackLog, "missing fallback player log");
const fallbackLines = new TextDecoder().decode(fallbackBytes).trim().split("\n");
assert(
  fallbackLines.some((line) => line.startsWith("canberra -i bell")),
  `missing fallback bell invocation: ${JSON.stringify(fallbackLines)}`,
);

server.force_exit();
print("GJS runtime smoke test passed");
System.exit(0);
