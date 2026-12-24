import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SOUND_PROCESS_TIMEOUT_MS } from "../constants.js";
import { logWarn } from "./log.js";
import { expandHomePath } from "./paths.js";
import { SoundCache } from "./sound-cache.js";
import { clampVolume, fallbackBellCommand, playerCommandCandidates } from "./sound.js";
import { findExecutable, runProcess } from "./subprocess.js";

export type PlaybackResult = "amplified" | "original" | "bell" | "timeout" | "failed";

export class SoundPlayer {
  private readonly _settings: Gio.Settings;
  private readonly _timeoutMs: number;
  private readonly _cancellable = new Gio.Cancellable();
  private readonly _cache = new SoundCache(this._cancellable);

  constructor(settings: Gio.Settings, timeoutMs = SOUND_PROCESS_TIMEOUT_MS) {
    this._settings = settings;
    this._timeoutMs = timeoutMs;
  }

  destroy(): void {
    this._cancellable.cancel();
  }

  async play(isCurrent: () => boolean = () => true): Promise<PlaybackResult> {
    const source = expandHomePath(this._settings.get_string("sound-file"), GLib.get_home_dir());
    const volume = clampVolume(this._settings.get_double("sound-volume"));
    const path = await this._cache.prepare(source, volume);
    const expired = () => this._cancellable.is_cancelled() || !isCurrent();
    if (expired()) return "failed";
    const canberra = findExecutable("canberra-gtk-play") ?? undefined;
    const attempts: { args: string[]; result: PlaybackResult }[] = [];
    if (path) {
      const players = {
        paplay: findExecutable("paplay") ?? undefined,
        pwPlay: findExecutable("pw-play") ?? undefined,
        canberra,
      };
      for (const args of playerCommandCandidates(players, path)) {
        attempts.push({ args, result: path === source ? "original" : "amplified" });
      }
    }
    const bell = fallbackBellCommand(canberra);
    if (bell) attempts.push({ args: bell, result: "bell" });
    for (const { args, result } of attempts) {
      const status = await runProcess(args, {
        timeoutMs: this._timeoutMs,
        cancellable: this._cancellable,
      });
      if (status === "success") return result;
      if (expired()) return "failed";
      if (status === "timeout") {
        logWarn("audio player timed out, stopping playback");
        return "timeout";
      }
    }
    logWarn("no audio player succeeded; check paplay, pw-play or canberra-gtk-play");
    return "failed";
  }
}
