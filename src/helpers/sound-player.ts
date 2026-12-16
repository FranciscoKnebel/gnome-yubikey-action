import Gio from "gi://Gio";
import GLib from "gi://GLib";

import {
  FFMPEG_TIMEOUT_MS,
  SOUND_CACHE_SUBDIRECTORY,
  SOUND_PROCESS_TIMEOUT_MS,
} from "../constants.js";
import { logWarn } from "./log.js";
import { expandHomePath } from "./paths.js";
import { cached, prepareDirectory, pruneCache, publishCache } from "./sound-cache.js";
import {
  clampVolume,
  fallbackBellCommand,
  ffmpegArguments,
  playerCommandCandidates,
  soundCacheFileName,
} from "./sound.js";
import { findExecutable, runProcess } from "./subprocess.js";

Gio._promisify(Gio.File.prototype, "query_info_async", "query_info_finish");

export type PlaybackResult = "amplified" | "original" | "bell" | "failed";

export class SoundPlayer {
  private readonly _settings: Gio.Settings;
  private readonly _cancellable = new Gio.Cancellable();
  private readonly _pendingPreparations = new Map<string, Promise<boolean>>();
  private _warnedPath: string | null = null;
  private _ffmpegMissingWarned = false;

  constructor(settings: Gio.Settings) {
    this._settings = settings;
  }

  destroy(): void {
    this._cancellable.cancel();
    this._pendingPreparations.clear();
  }

  async play(): Promise<PlaybackResult> {
    const source = expandHomePath(this._settings.get_string("sound-file"), GLib.get_home_dir());
    const volume = clampVolume(this._settings.get_double("sound-volume"));
    const path = await this._prepare(source, volume);
    if (this._cancellable.is_cancelled()) return "failed";
    const canberra = findExecutable("canberra-gtk-play") ?? undefined;
    const run = (args: string[]) =>
      runProcess(args, {
        timeoutMs: SOUND_PROCESS_TIMEOUT_MS,
        cancellable: this._cancellable,
      });
    if (path) {
      const players = {
        paplay: findExecutable("paplay") ?? undefined,
        pwPlay: findExecutable("pw-play") ?? undefined,
        canberra,
      };
      for (const command of playerCommandCandidates(players, path)) {
        if (await run(command)) return path === source ? "original" : "amplified";
        if (this._cancellable.is_cancelled()) return "failed";
      }
    }
    const bell = fallbackBellCommand(canberra);
    if (bell && (await run(bell))) return "bell";
    if (!this._cancellable.is_cancelled()) {
      logWarn("no audio player succeeded; check paplay, pw-play or canberra-gtk-play");
    }
    return "failed";
  }

  private async _prepare(source: string, volume: number): Promise<string | null> {
    let info: Gio.FileInfo;
    try {
      if (!source.startsWith("/")) throw new Error("Expected an absolute sound path");
      info = await Gio.File.new_for_path(source).query_info_async(
        "standard::type,standard::size,time::modified,time::modified-usec",
        Gio.FileQueryInfoFlags.NONE,
        GLib.PRIORITY_DEFAULT,
        this._cancellable,
      );
      if (info.get_file_type() !== Gio.FileType.REGULAR) throw new Error("Not a regular file");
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
    if (await cached(destination, cancel)) return true;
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
    const converted = await runProcess([ffmpeg, ...ffmpegArguments(source, tempPath, volume)], {
      timeoutMs: FFMPEG_TIMEOUT_MS,
      cancellable: cancel,
    });
    const ready = converted && (await publishCache(temp, destination, cancel));
    await temp.delete_async(GLib.PRIORITY_LOW, null).catch(() => false);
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
