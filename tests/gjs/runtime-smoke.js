import Gio from "gi://Gio";
import GLib from "gi://GLib";
import System from "system";

import { SCHEMA_ID } from "../../dist/constants.js";
import { CommandStore } from "../../dist/helpers/command-store.js";
import { SoundPlayer } from "../../dist/helpers/sound-player.js";
import { soundCacheFileName } from "../../dist/helpers/sound.js";
import { TouchController } from "../../dist/runtime/touch-controller.js";
import { TouchNotifications } from "../../dist/ui/notifications.js";
import { testNotificationTray } from "./notification-tray.js";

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
testNotificationTray();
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

const editorSettings = new Gio.Settings({ settings_schema: schema });
const store = new CommandStore(editorSettings, GLib.build_filenamev([repoRoot, "src"]));
store.normalizeOrder();
function addRule(event, command) {
  const id = store.add();
  const ruleSettings = store.settingsFor(id);
  assert(!ruleSettings.get_boolean("enabled"), "new rule started enabled");
  ruleSettings.set_string("name", event);
  ruleSettings.set_string("event", event);
  ruleSettings.set_string("command", command);
  ruleSettings.set_boolean("enabled", true);
  return id;
}
addRule(
  "any-start",
  `printf 'start:%s:%s\\n' "$YUBIKEY_ACTION_EVENT" "$YUBIKEY_ACTION_STATE" >> "$YUBIKEY_TEST_ROOT/commands.log"`,
);
addRule(
  "any-stop",
  `printf 'stop:%s:%s\\n' "$YUBIKEY_ACTION_EVENT" "$YUBIKEY_ACTION_TRIGGER" >> "$YUBIKEY_TEST_ROOT/commands.log"`,
);
addRule(
  "u2f-stop",
  `printf '%s\\n' "$YUBIKEY_ACTION_TRIGGER" >> "$YUBIKEY_TEST_ROOT/commands.log"`,
);
addRule("mac-start", `sleep 15 & echo running:$! >> "$YUBIKEY_TEST_ROOT/commands.log"; wait`);
addRule("detector-connected", `printf 'connected\\n' >> "$YUBIKEY_TEST_ROOT/commands.log"`);
addRule("detector-disconnected", `printf 'disconnected\\n' >> "$YUBIKEY_TEST_ROOT/commands.log"`);
const record = (text) => `echo ${text} >> "$YUBIKEY_TEST_ROOT/commands.log"`;
const disabled = addRule("mac-start", record("stale-disabled"));
const removed = addRule("mac-start", record("stale-removed"));
const changed = addRule("mac-start", record("stale-command"));

const waitStart = GLib.get_monotonic_time();
while (!GLib.file_test(socketPath, GLib.FileTest.EXISTS)) {
  if (GLib.get_monotonic_time() - waitStart > 2_000_000) {
    throw new Error("fake detector did not create its socket in time");
  }
  GLib.usleep(20_000);
}

const info = Gio.File.new_for_path(fixture).query_info(
  "time::modified,time::modified-usec,standard::size",
  Gio.FileQueryInfoFlags.NONE,
  null,
);
const key = soundCacheFileName(
  fixture,
  5,
  info.get_attribute_uint64("time::modified"),
  info.get_attribute_uint32("time::modified-usec"),
  info.get_size(),
);
const soundDir = GLib.build_filenamev([cacheDir, "gnome-yubikey-action", "sound"]);
const emptyCache = GLib.build_filenamev([soundDir, key]);
const oldEntries = JSON.parse(GLib.getenv("YUBIKEY_TEST_OLD_ENTRIES"));
GLib.file_set_contents(emptyCache, "");
// Older converters accepted WAV headers with no packets. Never play an old entry.
const legacyCache = GLib.build_filenamev([soundDir, key.replace(/-v2\.wav$/, ".wav")]);
GLib.file_set_contents(legacyCache, GLib.file_get_contents(`${testDir}/no-samples.wav`)[1]);
Gio.File.new_for_path(legacyCache).set_attribute_uint64(
  "time::modified",
  1,
  Gio.FileQueryInfoFlags.NONE,
  null,
);

const states = [];
const controller = new TouchController({
  settings,
  extensionPath: GLib.build_filenamev([repoRoot, "src"]),
  onStateChange: (state) => {
    if (states.at(-1)?.connected && !state.connected) {
      // Simulate preferences editing live rules between connections.
      store.settingsFor(disabled).set_boolean("enabled", false);
      store.settingsFor(changed).set_string("command", record("updated"));
      store.remove(removed);
      addRule("mac-start", record("added"));
    }
    states.push({ connected: state.connected, reasons: [...state.activeReasons] });
    if (state.activeReasons.has("mac") && state.activeReasons.has("u2f")) {
      // MAC started first and is still waiting on the shared conversion.
      settings.set_boolean("sound-on-mac", false);
      GLib.file_set_contents(`${testDir}/release`, "");
    }
  },
});
controller.start();

function readLines(path) {
  if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return [];
  return new TextDecoder().decode(GLib.file_get_contents(path)[1]).trim().split("\n");
}

function waitUntil(condition, message) {
  const loop = new GLib.MainLoop(null, false);
  const deadline = GLib.get_monotonic_time() + 5_000_000;
  let ready = false;
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 25, () => {
    ready = condition();
    if (!ready && GLib.get_monotonic_time() < deadline) return GLib.SOURCE_CONTINUE;
    loop.quit();
    return GLib.SOURCE_REMOVE;
  });
  loop.run();
  assert(ready, message);
}

try {
  waitUntil(() => {
    const commands = readLines(commandLogPath);
    return (
      commands.filter((line) => line === "connected").length >= 2 &&
      commands.some((line) => /^running:\d+$/.test(line)) &&
      commands.includes("updated") &&
      commands.includes("added") &&
      readLines(playerLogPath).length >= 1
    );
  }, "timed out waiting for reconnect, child process and U2F playback");
  waitUntil(
    () =>
      !GLib.file_test(legacyCache, GLib.FileTest.EXISTS) &&
      oldEntries.filter((path) => GLib.file_test(path, GLib.FileTest.EXISTS)).length === 15,
    "cache pruning did not finish before shutdown",
  );
} finally {
  controller.destroy();
  store.destroy();
}

const commandLines = readLines(commandLogPath);
assert(!commandLines.some((line) => line.startsWith("stale-")), "ran a stale command rule");
const childPid = commandLines.find((line) => line.startsWith("running:")).split(":")[1];
waitUntil(
  () => !GLib.file_test(`/proc/${childPid}`, GLib.FileTest.EXISTS),
  "command group was not stopped",
);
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
  commandLines.includes("start:GPG_1:start"),
  `missing GPG start: ${JSON.stringify(commandLines)}`,
);
assert(
  commandLines.filter((line) => line === "disconnected").length === 1,
  `expected one disconnect event: ${JSON.stringify(commandLines)}`,
);

const playerLines = readLines(playerLogPath);
assert(
  playerLines.length === 1,
  `expected only the enabled U2F alert, got ${JSON.stringify(playerLines)}`,
);
assert(
  playerLines.every((line) => line === emptyCache),
  `unexpected sound file: ${JSON.stringify(playerLines)}`,
);
const wav = GLib.file_get_contents(emptyCache)[1];
assert(wav.length > 44, "empty cache entry was not replaced");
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
const player = new SoundPlayer(settings, 500);
try {
  GLib.unlink(playerLogPath);
  assert((await player.play()) === "bell", "missing sound file did not fall back to the bell");
  assert(readLines(playerLogPath).join("\n") === "canberra -i bell", "expected only the bell");

  settings.set_double("sound-volume", 1);
  const broken = `${testDir}/broken.wav`;
  GLib.file_set_contents(broken, "invalid audio");
  settings.set_string("sound-file", broken);
  GLib.unlink(playerLogPath);
  assert((await player.play()) === "bell", "file player failures did not trigger the bell");
  assert(
    readLines(playerLogPath).join("\n") ===
      [broken, `pw-play ${broken}`, `canberra -f ${broken}`, "canberra -i bell"].join("\n"),
    "unexpected fallback order",
  );

  const slow = `${testDir}/timeout.wav`;
  GLib.file_set_contents(slow, wav);
  settings.set_string("sound-file", slow);
  GLib.unlink(playerLogPath);
  const result = await player.play();
  const attempts = readLines(playerLogPath);
  assert(
    attempts.length === 1 && attempts[0] === slow,
    `retried after timeout: ${JSON.stringify(attempts)}`,
  );
  assert(result === "timeout", `unexpected timeout result: ${result}`);
  const [pid] = readLines(`${playerLogPath}.pid`);
  assert(pid && !GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS), "player still running");
} finally {
  player.destroy();
}

print("GJS runtime smoke test passed");
System.exit(0);
