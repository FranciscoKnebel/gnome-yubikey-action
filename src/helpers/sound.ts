import type { TouchDispatchEvent, TouchReason } from "./events.js";

export interface SoundSettings {
  readonly enabled: boolean;
  readonly onGpg: boolean;
  readonly onU2f: boolean;
  readonly onMac: boolean;
}

export function shouldPlaySound(event: TouchDispatchEvent, settings: SoundSettings): boolean {
  if (!settings.enabled || event.state !== "start") return false;
  return reasonSoundEnabled(event.reason, settings);
}

function reasonSoundEnabled(reason: TouchReason, settings: SoundSettings): boolean {
  if (reason === "gpg") return settings.onGpg;
  if (reason === "u2f") return settings.onU2f;
  return settings.onMac;
}

export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 1.0;
  return Math.min(10.0, Math.max(1.0, volume));
}

export function formatVolume(volume: number): string {
  return clampVolume(volume).toFixed(1).replace(/\.0$/, "");
}

export function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const MAX_CACHE_STEM_LENGTH = 128;

export function soundCacheFileName(
  soundFile: string,
  volume: number,
  mtimeSeconds: number,
  mtimeUsec: number,
  size: number,
): string {
  const parts = soundFile.split("/");
  let baseName = "sound";
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index];
    if (part) {
      baseName = part;
      break;
    }
  }
  const dot = baseName.lastIndexOf(".");
  const stem = (dot > 0 ? baseName.slice(0, dot) : baseName).replace(/[^A-Za-z0-9._-]/g, "_");
  const safeStem = stem.slice(0, MAX_CACHE_STEM_LENGTH) || "sound";
  const pathHash = hashString(soundFile);
  const cacheVolume = String(clampVolume(volume));
  const usec = String(Math.max(0, Math.trunc(mtimeUsec))).padStart(6, "0");
  // Read only v2 entries because older conversions could produce empty WAV headers.
  return `${safeStem}-${pathHash}-x${cacheVolume}-${mtimeSeconds}.${usec}-${size}-v2.wav`;
}

export function isSoundCacheFileName(name: string): boolean {
  const match =
    /^([A-Za-z0-9._-]+)-[0-9a-f]{8}-x(\d+(?:\.\d+)?)-(?:0|[1-9]\d*)\.\d{6}-(?:0|[1-9]\d*)(-v2)?\.wav$/.exec(
      name,
    );
  if (!match) return false;
  const [, stem, gain, version] = match;
  if (!stem || !gain || (version && stem.length > MAX_CACHE_STEM_LENGTH)) return false;
  return String(clampVolume(Number(gain))) === gain;
}

export function ffmpegArguments(source: string, output: string, volume: number): string[] {
  return [
    "-y",
    "-v",
    "error",
    "-abort_on",
    "empty_output",
    "-protocol_whitelist",
    "file",
    "-i",
    source,
    "-af",
    `volume=${clampVolume(volume)}`,
    "-c:a",
    "pcm_s16le",
    output,
  ];
}

export interface PlayerPaths {
  readonly paplay?: string | undefined;
  readonly pwPlay?: string | undefined;
  readonly canberra?: string | undefined;
}

export function playerCommandCandidates(players: PlayerPaths, soundPath: string): string[][] {
  const commands: string[][] = [];
  if (players.paplay) commands.push([players.paplay, soundPath]);
  if (players.pwPlay) commands.push([players.pwPlay, soundPath]);
  if (players.canberra) commands.push([players.canberra, "-f", soundPath]);
  return commands;
}

export function fallbackBellCommand(canberra: string | undefined): string[] | null {
  return canberra ? [canberra, "-i", "bell"] : null;
}
