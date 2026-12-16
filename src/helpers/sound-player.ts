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
  private readonly _pendingPreparations = new Map<string, Promise<boolean>>();
  private _destroyed = false;
  private _missingWarnedFor: string | null = null;
  private _invalidPathWarnedFor: string | null = null;
  private _ffmpegMissingWarned = false;

  constructor(settings: Gio.Settings) {
    this._settings = settings;
    for (const key of ["sound-file", "sound-volume"]) {
      this._settingsSignalIds.push(
        settings.connect(`changed::${key}`, () => {
          this._warnMissingIfNeeded();
          void this._prepare();
        }),
      );
    }
    this._warnMissingIfNeeded();
    void this._prepare();
  }

  destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;
    this._cancellable.cancel();
    for (const id of this._settingsSignalIds) this._settings.disconnect(id);
    this._settingsSignalIds.length = 0;
    this._pendingPreparations.clear();
  }

  async play(): Promise<boolean> {
    const soundPath = await this._prepare();
    if (this._destroyed || this._cancellable.is_cancelled()) return false;

    const commands: string[][] = [];
    if (soundPath) {
      commands.push(...playerCommandCandidates(this._discoverPlayers(), soundPath));
    }
    const bell = fallbackBellCommand(findExecutable("canberra-gtk-play") ?? undefined);
    if (bell) commands.push(bell);

    if (commands.length === 0) {
      if (!soundPath) {
        logWarn("sound file is unavailable and canberra-gtk-play is not installed");
      } else {
        logWarn(
          "no supported audio player found; install paplay (pulseaudio-utils), pw-play (pipewire-utils), or canberra-gtk-play (libcanberra-gtk3)",
        );
      }
      return false;
    }

    for (const command of commands) {
      const successful = await runProcess(command, {
        timeoutMs: SOUND_PROCESS_TIMEOUT_MS,
        cancellable: this._cancellable,
      });
      if (this._destroyed || this._cancellable.is_cancelled()) return false;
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
    const configured = this._settings.get_string("sound-file");
    const expanded = expandHomePath(configured, GLib.get_home_dir());
    if (expanded.length > 0 && !expanded.startsWith("/")) {
      if (this._invalidPathWarnedFor !== expanded) {
        logWarn(`sound file path must be absolute or start with ~: ${configured}`);
        this._invalidPathWarnedFor = expanded;
      }
      return "";
    }
    return expanded;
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
    this._warnMissingIfNeeded();
    const soundFile = this._configuredSoundFile();
    if (soundFile.length === 0) return Promise.resolve(null);
    const volume = clampVolume(this._settings.get_double("sound-volume"));
    return this._prepareCurrent(soundFile, volume).catch((error: unknown) => {
      if (!this._destroyed && !this._cancellable.is_cancelled()) {
        logWarn(
          "could not prepare sound file",
          error instanceof Error ? error.message : String(error),
        );
      }
      return null;
    });
  }

  private async _prepareCurrent(soundFile: string, volume: number): Promise<string | null> {
    const file = Gio.File.new_for_path(soundFile);
    let info: Gio.FileInfo;
    try {
      info = await file.query_info_async(
        "time::modified,time::modified-usec,standard::size",
        Gio.FileQueryInfoFlags.NONE,
        GLib.PRIORITY_DEFAULT,
        this._cancellable,
      );
    } catch {
      if (!this._destroyed && !this._cancellable.is_cancelled()) {
        if (GLib.file_test(soundFile, GLib.FileTest.EXISTS)) {
          logWarn("could not inspect sound file", soundFile);
        } else {
          this._warnMissingIfNeeded();
        }
      }
      return null;
    }
    if (this._destroyed || this._cancellable.is_cancelled()) return null;
    if (volume <= 1.0) return soundFile;

    const cacheDir = GLib.build_filenamev([GLib.get_user_cache_dir(), ...SOUND_CACHE_SUBDIRECTORY]);
    if (GLib.mkdir_with_parents(cacheDir, 0o700) !== 0) {
      logWarn("could not create sound cache directory", cacheDir);
      return soundFile;
    }
    const mtime = info.get_attribute_uint64("time::modified");
    const mtimeUsec = info.get_attribute_uint32("time::modified-usec");
    const size = info.get_size();
    const cachePath = GLib.build_filenamev([
      cacheDir,
      soundCacheFileName(soundFile, volume, mtime, mtimeUsec, size),
    ]);
    if (GLib.file_test(cachePath, GLib.FileTest.EXISTS)) return cachePath;

    const ffmpeg = findExecutable("ffmpeg");
    if (!ffmpeg) {
      if (!this._ffmpegMissingWarned) {
        logWarn("ffmpeg not found; playing the original sound without amplification");
        this._ffmpegMissingWarned = true;
      }
      return soundFile;
    }

    let pending = this._pendingPreparations.get(cachePath);
    if (!pending) {
      pending = this._generateCache(ffmpeg, soundFile, cachePath, volume);
      this._pendingPreparations.set(cachePath, pending);
      void pending
        .finally(() => {
          if (this._pendingPreparations.get(cachePath) === pending) {
            this._pendingPreparations.delete(cachePath);
          }
        })
        .catch(() => {
          // The caller awaiting pending handles preparation failures.
        });
    }
    const successful = await pending;
    if (this._destroyed || this._cancellable.is_cancelled()) return null;
    return successful ? cachePath : soundFile;
  }

  private async _generateCache(
    ffmpeg: string,
    sourcePath: string,
    cachePath: string,
    volume: number,
  ): Promise<boolean> {
    const tempPath = `${cachePath}.${GLib.uuid_string_random()}.tmp.wav`;
    const successful = await runProcess(
      [ffmpeg, ...ffmpegArguments(sourcePath, tempPath, volume)],
      {
        timeoutMs: FFMPEG_TIMEOUT_MS,
        cancellable: this._cancellable,
      },
    );
    if (this._destroyed || this._cancellable.is_cancelled()) {
      this._deleteQuietly(tempPath);
      return false;
    }
    if (!successful) {
      logWarn("ffmpeg failed to amplify the sound; playing the original file");
      this._deleteQuietly(tempPath);
      return false;
    }
    if (GLib.rename(tempPath, cachePath) !== 0) {
      this._deleteQuietly(tempPath);
      return GLib.file_test(cachePath, GLib.FileTest.EXISTS);
    }
    return true;
  }

  private _deleteQuietly(path: string): void {
    try {
      Gio.File.new_for_path(path).delete(null);
    } catch {
      // Best-effort cleanup of a temporary file that may not exist.
    }
  }
}
