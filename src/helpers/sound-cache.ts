import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { FFMPEG_TIMEOUT_MS, SOUND_CACHE_SUBDIRECTORY } from "../constants.js";
import { logWarn } from "./log.js";
import { ffmpegArguments, isSoundCacheFileName, soundCacheFileName } from "./sound.js";
import { findExecutable, runProcess } from "./subprocess.js";

Gio._promisify(Gio.File.prototype, "query_info_async", "query_info_finish");
Gio._promisify(Gio.File.prototype, "delete_async", "delete_finish");
Gio._promisify(Gio.File.prototype, "enumerate_children_async", "enumerate_children_finish");
Gio._promisify(Gio.FileEnumerator.prototype, "next_files_async", "next_files_finish");
Gio._promisify(Gio.FileEnumerator.prototype, "close_async", "close_finish");

const priority = GLib.PRIORITY_LOW;
const modified = (info: Gio.FileInfo) => info.get_attribute_uint64("time::modified");

async function soundSourceInfo(path: string, cancel: Gio.Cancellable): Promise<Gio.FileInfo> {
  if (!path.startsWith("/")) throw new Error("Expected an absolute sound path");
  const info = await Gio.File.new_for_path(path).query_info_async(
    "standard::type,standard::size,time::modified,time::modified-usec",
    Gio.FileQueryInfoFlags.NONE,
    GLib.PRIORITY_DEFAULT,
    cancel,
  );
  if (info.get_file_type() !== Gio.FileType.REGULAR) throw new Error("Not a regular file");
  return info;
}

async function isNonemptyFile(file: Gio.File, cancel: Gio.Cancellable): Promise<boolean> {
  try {
    const info = await file.query_info_async(
      "standard::type,standard::size",
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      priority,
      cancel,
    );
    return info.get_file_type() === Gio.FileType.REGULAR && info.get_size() > 0;
  } catch (error) {
    if (!(error instanceof GLib.Error)) throw error;
    return false;
  }
}

async function prepareDirectory(path: string, cancel: Gio.Cancellable): Promise<boolean> {
  const result = await runProcess(["/bin/mkdir", "-p", "-m", "700", "--", path], {
    cancellable: cancel,
    timeoutMs: 3000,
  });
  return result === "success";
}

async function publishCache(
  tempPath: string,
  destination: Gio.File,
  cancel: Gio.Cancellable,
): Promise<boolean> {
  const path = destination.get_path();
  if (!path) return false;
  // Same-directory rename replaces empty entries atomically, including on
  // Shell 45 where the async Gio move binding is unavailable.
  const result = await runProcess(["/bin/mv", "-fT", "--", tempPath, path], {
    cancellable: cancel,
    timeoutMs: 3000,
  });
  return (
    result === "success" || (!cancel.is_cancelled() && (await isNonemptyFile(destination, cancel)))
  );
}

async function pruneCache(
  directory: Gio.File,
  current: Gio.File,
  cancel: Gio.Cancellable,
): Promise<void> {
  const entries = await directory.enumerate_children_async(
    "standard::name,standard::type,time::modified",
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
    priority,
    cancel,
  );
  const candidates: Gio.FileInfo[] = [];
  try {
    while (!cancel.is_cancelled()) {
      const batch = await entries.next_files_async(64, priority, cancel);
      if (!batch.length) break;
      for (const info of batch) {
        if (info.get_file_type() !== Gio.FileType.REGULAR || !isSoundCacheFileName(info.get_name()))
          continue;
        if (info.get_name() !== current.get_basename()) candidates.push(info);
      }
    }
  } finally {
    await entries.close_async(priority, null);
  }
  candidates.sort((a, b) => modified(b) - modified(a));
  for (const info of candidates.slice(15)) {
    if (cancel.is_cancelled()) return;
    await directory
      .get_child(info.get_name())
      .delete_async(priority, cancel)
      .catch(() => false);
  }
}

export class SoundCache {
  private readonly _cancellable: Gio.Cancellable;
  private readonly _pendingPreparations = new Map<string, Promise<boolean>>();
  private _warnedPath: string | null = null;
  private _ffmpegMissingWarned = false;

  constructor(cancellable: Gio.Cancellable) {
    this._cancellable = cancellable;
  }

  async prepare(source: string, volume: number): Promise<string | null> {
    let info: Gio.FileInfo;
    try {
      info = await soundSourceInfo(source, this._cancellable);
      this._warnedPath = null;
    } catch {
      if (!this._cancellable.is_cancelled() && this._warnedPath !== source) {
        logWarn("sound file is unavailable; use an absolute path or ~/ path", source);
        this._warnedPath = source;
      }
      return null;
    }
    if (volume <= 1) return source;
    const directory = GLib.build_filenamev([
      GLib.get_user_cache_dir(),
      ...SOUND_CACHE_SUBDIRECTORY,
    ]);
    const name = soundCacheFileName(
      source,
      volume,
      info.get_attribute_uint64("time::modified"),
      info.get_attribute_uint32("time::modified-usec"),
      info.get_size(),
    );
    const path = GLib.build_filenamev([directory, name]);
    let pending = this._pendingPreparations.get(path);
    if (!pending) {
      pending = this._generateCache(source, volume, directory, Gio.File.new_for_path(path));
      this._pendingPreparations.set(path, pending);
    }
    try {
      return (await pending) ? path : source;
    } finally {
      if (this._pendingPreparations.get(path) === pending) this._pendingPreparations.delete(path);
    }
  }

  private async _generateCache(
    source: string,
    volume: number,
    directory: string,
    destination: Gio.File,
  ): Promise<boolean> {
    const cancel = this._cancellable;
    if (await isNonemptyFile(destination, cancel)) return true;
    if (cancel.is_cancelled()) return false;
    const ffmpeg = findExecutable("ffmpeg");
    if (!ffmpeg) {
      if (!this._ffmpegMissingWarned) {
        logWarn("ffmpeg not found; playing the original sound without amplification");
        this._ffmpegMissingWarned = true;
      }
      return false;
    }
    if (!(await prepareDirectory(directory, cancel))) {
      if (!cancel.is_cancelled()) logWarn("could not create sound cache directory", directory);
      return false;
    }
    const tempPath = GLib.build_filenamev([directory, `${GLib.uuid_string_random()}.tmp.wav`]);
    const temp = Gio.File.new_for_path(tempPath);
    let ready = false;
    try {
      const converted = await runProcess([ffmpeg, ...ffmpegArguments(source, tempPath, volume)], {
        timeoutMs: FFMPEG_TIMEOUT_MS,
        cancellable: cancel,
      });
      ready =
        converted === "success" &&
        (await isNonemptyFile(temp, cancel)) &&
        (await publishCache(tempPath, destination, cancel));
    } finally {
      await temp.delete_async(GLib.PRIORITY_LOW, null).catch(() => false);
    }
    if (!ready) {
      if (!cancel.is_cancelled())
        logWarn("could not cache amplified sound; playing the original file");
      return false;
    }
    void pruneCache(Gio.File.new_for_path(directory), destination, cancel).catch(() => {
      if (!cancel.is_cancelled()) logWarn("could not prune the sound cache");
    });
    return true;
  }
}
