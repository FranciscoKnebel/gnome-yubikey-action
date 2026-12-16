import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SOUND_PROCESS_TIMEOUT_MS } from "../constants.js";
import { logWarn } from "./log.js";
import { expandHomePath } from "./paths.js";
import { SoundCache } from "./sound-cache.js";
import { clampVolume, fallbackBellCommand, playerCommandCandidates } from "./sound.js";
import { findExecutable, runProcess } from "./subprocess.js";

export type PlaybackResult = "amplified" | "original" | "bell" | "failed";

export class SoundPlayer {
  private readonly _settings: Gio.Settings;
  private readonly _cancellable = new Gio.Cancellable();
  private readonly _cache = new SoundCache(this._cancellable);

  constructor(settings: Gio.Settings) {
    this._settings = settings;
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
        if (expired()) return "failed";
      }
    }
    const bell = fallbackBellCommand(canberra);
    if (bell && (await run(bell))) return "bell";
    if (!expired()) {
      logWarn("no audio player succeeded; check paplay, pw-play or canberra-gtk-play");
    }
    return "failed";
  }
}
