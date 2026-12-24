import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SoundCache } from "../../dist/helpers/sound-cache.js";
import { until } from "./until.js";

const root = GLib.getenv("YUBIKEY_TEST_ROOT");
if (!root || GLib.get_user_cache_dir() !== root) throw new Error("expected an isolated cache");

const cancellable = new Gio.Cancellable();
const cache = new SoundCache(cancellable);
const empty = root + "/empty.wav";
const noSamples = root + "/no-samples.wav";
const pending = root + "/cancel.wav";
GLib.file_set_contents(empty, "input");
GLib.file_set_contents(pending, "input");

for (const source of [empty, noSamples]) {
  if ((await cache.prepare(source, 5)) !== source) {
    throw new Error(`empty conversion did not fall back to ${source}`);
  }
}

const converting = cache.prepare(pending, 5);
const marker = root + "/converting";
await until(() => GLib.file_test(marker, GLib.FileTest.EXISTS), "conversion did not start");
cancellable.cancel();
await converting;
const pid = new TextDecoder().decode(GLib.file_get_contents(marker)[1]);
if (GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS)) throw new Error("ffmpeg still running");
print("GJS cache failure tests passed");
