import Gio from "gi://Gio";
import GLib from "gi://GLib";

import {
  FFMPEG_TIMEOUT_MS,
  SOUND_CACHE_SUBDIRECTORY,
  SOUND_PROCESS_TIMEOUT_MS,
} from "../constants.js";
import { logWarn } from "./log.js";
import { expandHomePath } from "./paths.js";
import {
  clampVolume,
  fallbackBellCommand,
  ffmpegArguments,
  playerCommandCandidates,
  soundCacheFileName,
  type PlayerPaths,
} from "./sound.js";
import { findExecutable, runProcess } from "./subprocess.js";

Gio._promisify(Gio.File.prototype, "query_info_async", "query_info_finish");

export class SoundPlayer {
  private readonly _settings: Gio.Settings;
  private readonly _settingsSignalIds: number[] = [];
  private readonly _cancellable = new Gio.Cancellable();
  private _preparedKey: string | null = null;
  private _preparedPromise: Promise<string | null> | null = null;
  private _destroyed = false;
  private _missingWarnedFor: string | null = null;

  constructor(settings: Gio.Settings) {
    this._settings = settings;
    for (const key of ["sound-file", "sound-volume"]) {
      this._settingsSignalIds.push(
        settings.connect(`changed::${key}`, () => {
          this._preparedKey = null;
          this._preparedPromise = null;
          this._warnMissingIfNeeded();
          void this._prepare();
        }),
      );
    }
    void this._prepare();
  }

  destroy(): void {
    this._destroyed = true;
    this._cancellable.cancel();
    for (const id of this._settingsSignalIds) this._settings.disconnect(id);
    this._settingsSignalIds.length = 0;
    this._preparedKey = null;
    this._preparedPromise = null;
  }

  async play(): Promise<boolean> {
    const soundPath = await this._prepare();
    if (this._destroyed) return false;

    let commands: string[][];
    if (soundPath) {
      commands = playerCommandCandidates(this._discoverPlayers(), soundPath);
      if (commands.length === 0) {
        logWarn(
          "no supported audio player found; install paplay (pulseaudio-utils), pw-play (pipewire-utils), or canberra-gtk-play (libcanberra-gtk3)",
        );
        return false;
      }
    } else {
      const fallback = fallbackBellCommand(findExecutable("canberra-gtk-play") ?? undefined);
      if (!fallback) {
        logWarn("sound file is unavailable and canberra-gtk-play is not installed");
        return false;
      }
      commands = [fallback];
    }

    for (const command of commands) {
      const successful = await runProcess(command, { timeoutMs: SOUND_PROCESS_TIMEOUT_MS });
      if (this._destroyed) return false;
      if (successful) return true;
    }
    logWarn("all available audio players failed to play the configured sound");
    return false;
  }

  private _warnMissingIfNeeded(): void {
    const soundFile = this._configuredSoundFile();
    if (soundFile.length > 0 && !GLib.file_test(soundFile, GLib.FileTest.EXISTS)) {
      if (this._missingWarnedFor !== soundFile) {
        logWarn(`sound file does not exist: ${soundFile}`);
        this._missingWarnedFor = soundFile;
      }
    }
  }

  private _configuredSoundFile(): string {
    return expandHomePath(this._settings.get_string("sound-file"), GLib.get_home_dir());
  }

  private _discoverPlayers(): PlayerPaths {
    return {
      paplay: findExecutable("paplay") ?? undefined,
      pwPlay: findExecutable("pw-play") ?? undefined,
      canberra: findExecutable("canberra-gtk-play") ?? undefined,
    };
  }

  private _prepare(): Promise<string | null> {
    if (this._destroyed) return Promise.resolve(null);
    const soundFile = this._configuredSoundFile();
    const volume = clampVolume(this._settings.get_double("sound-volume"));
    const key = `${soundFile}\u0000${volume}`;
    if (key === this._preparedKey && this._preparedPromise) return this._preparedPromise;

    this._preparedKey = key;
    this._warnMissingIfNeeded();
    const promise = this._buildPreparedPath(soundFile, volume)
      .catch((error: unknown) => {
        logWarn("could not prepare sound file", error instanceof Error ? error.message : error);
        return soundFile.length > 0 ? soundFile : null;
      })
      .then((path) => {
        if (path === null && this._preparedKey === key) {
          this._preparedKey = null;
          this._preparedPromise = null;
        }
        return path;
      });
    this._preparedPromise = promise;
    return promise;
  }

  private async _buildPreparedPath(soundFile: string, volume: number): Promise<string | null> {
    if (soundFile.length === 0) return null;
    const file = Gio.File.new_for_path(soundFile);
    let info: Gio.FileInfo;
    try {
      info = await file.query_info_async(
        "time::modified,standard::size",
        Gio.FileQueryInfoFlags.NONE,
        GLib.PRIORITY_DEFAULT,
        this._cancellable,
      );
    } catch {
      return null;
    }
    if (volume <= 1.0) return soundFile;

    const ffmpeg = findExecutable("ffmpeg");
    if (!ffmpeg) {
      logWarn("ffmpeg not found; playing the original sound without amplification");
      return soundFile;
    }

    const cacheDir = GLib.build_filenamev([GLib.get_user_cache_dir(), ...SOUND_CACHE_SUBDIRECTORY]);
    GLib.mkdir_with_parents(cacheDir, 0o700);
    const mtime = info.get_attribute_uint64("time::modified");
    const size = info.get_size();
    const cachePath = GLib.build_filenamev([
      cacheDir,
      soundCacheFileName(soundFile, volume, mtime, size),
    ]);
    if (GLib.file_test(cachePath, GLib.FileTest.EXISTS)) return cachePath;

    const tempPath = `${cachePath}.${GLib.uuid_string_random()}.tmp.wav`;
    const successful = await runProcess([ffmpeg, ...ffmpegArguments(soundFile, tempPath, volume)], {
      timeoutMs: FFMPEG_TIMEOUT_MS,
      cancellable: this._cancellable,
    });
    if (!successful) {
      logWarn("ffmpeg failed to amplify the sound; playing the original file");
      this._deleteQuietly(tempPath);
      return soundFile;
    }
    if (GLib.rename(tempPath, cachePath) !== 0) {
      this._deleteQuietly(tempPath);
      return GLib.file_test(cachePath, GLib.FileTest.EXISTS) ? cachePath : soundFile;
    }
    return cachePath;
  }

  private _deleteQuietly(path: string): void {
    try {
      Gio.File.new_for_path(path).delete(null);
    } catch {
      // Best-effort cleanup of a temporary file that may not exist.
    }
  }
}
