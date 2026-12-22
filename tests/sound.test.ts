import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseTouchEventCode, type TouchDispatchEvent } from "../src/helpers/events.js";
import {
  clampVolume,
  fallbackBellCommand,
  ffmpegArguments,
  formatVolume,
  isSoundCacheFileName,
  playerCommandCandidates,
  shouldPlaySound,
  soundCacheFileName,
  type SoundSettings,
} from "../src/helpers/sound.js";

function touch(code: string): TouchDispatchEvent {
  const event = parseTouchEventCode(code);
  assert.ok(event);
  return event;
}

function settings(overrides: Partial<SoundSettings> = {}): SoundSettings {
  return {
    enabled: true,
    onGpg: true,
    onU2f: true,
    onMac: true,
    ...overrides,
  };
}

describe("shouldPlaySound", () => {
  it("plays only on start events when enabled and allowed for the reason", () => {
    assert.equal(shouldPlaySound(touch("GPG_1"), settings()), true);
    assert.equal(shouldPlaySound(touch("GPG_0"), settings()), false);
    assert.equal(shouldPlaySound(touch("GPG_1"), settings({ enabled: false })), false);
    assert.equal(shouldPlaySound(touch("GPG_1"), settings({ onGpg: false })), false);
    assert.equal(shouldPlaySound(touch("U2F_1"), settings({ onGpg: false })), true);
    assert.equal(shouldPlaySound(touch("MAC_1"), settings({ onMac: false })), false);
  });
});

describe("volume helpers", () => {
  it("clamps gain to the supported range", () => {
    assert.equal(clampVolume(Number.NaN), 1);
    assert.equal(clampVolume(0.2), 1);
    assert.equal(clampVolume(5), 5);
    assert.equal(clampVolume(25), 10);
  });

  it("formats gain compactly", () => {
    assert.equal(formatVolume(5), "5");
    assert.equal(formatVolume(2.5), "2.5");
    assert.equal(formatVolume(1), "1");
  });

  it("restricts ffmpeg input to files before applying gain", () => {
    assert.deepEqual(ffmpegArguments("/in.oga", "/out.wav", 5), [
      "-y",
      "-v",
      "error",
      "-abort_on",
      "empty_output",
      "-protocol_whitelist",
      "file",
      "-i",
      "/in.oga",
      "-af",
      "volume=5",
      "-c:a",
      "pcm_s16le",
      "/out.wav",
    ]);
  });
});

describe("sound cache naming", () => {
  it("prunes long legacy names while restricting the current format to 128 stem characters", () => {
    const name = `${"a".repeat(140)}-12345678-x5-123.000000-42`;
    assert.equal(isSoundCacheFileName(`${name}.wav`), true);
    assert.equal(isSoundCacheFileName(`${name}-v2.wav`), false);
    assert.equal(isSoundCacheFileName(`${name}.tmp.wav`), false);
  });

  it("only accepts complete cache keys for pruning", () => {
    for (const gain of [1, 2.96, 10]) {
      assert.ok(isSoundCacheFileName(soundCacheFileName("a".repeat(150), gain, 0, 999999, 0)));
    }
    const key = soundCacheFileName("/tmp/a b.ogg", 5, 1, 0, 2);
    const legacy = key.replace(/-v2\.wav$/, ".wav");
    assert.notEqual(key, legacy);
    assert.ok(isSoundCacheFileName(legacy));
    for (const invalid of [
      key.replace("-v2.wav", "-v3.wav"),
      "music.wav",
      `${key}.tmp.wav`,
      `!${key}`,
      `a/${key}`,
      key.replace("000000", "000"),
      ...["1..2", "11", "0", "5.0"].map((gain) => key.replace("-x5-", `-x${gain}-`)),
    ]) {
      assert.equal(isSoundCacheFileName(invalid), false, invalid);
    }
  });

  it("includes a path hash, raw volume, mtime including microseconds, and size", () => {
    const name = soundCacheFileName(
      "/usr/share/sounds/message new!?.oga",
      5,
      1700000000,
      123,
      1234,
    );
    assert.match(name, /^message_new__-[0-9a-f]{8}-x5-1700000000\.000123-1234-v2\.wav$/);
    assert.match(
      soundCacheFileName("noextension", 2.5, 10, 0, 20),
      /-x2\.5-10\.000000-20-v2\.wav$/,
    );
    assert.match(soundCacheFileName("/", 5, 1, 0, 2), /^sound-[0-9a-f]{8}-x5-1\.000000-2-v2\.wav$/);
  });

  it("distinguishes nearby gains, source paths, and sub-second mtimes", () => {
    const path = "/usr/share/sounds/message.oga";
    const base = soundCacheFileName(path, 3.0, 100, 0, 10);
    assert.notEqual(soundCacheFileName(path, 2.96, 100, 0, 10), base);
    assert.notEqual(soundCacheFileName(path, 3.01, 100, 0, 10), base);
    assert.notEqual(soundCacheFileName(path, 3.04, 100, 0, 10), base);
    assert.notEqual(soundCacheFileName("/a/message.oga", 3.0, 100, 0, 10), base);
    assert.notEqual(soundCacheFileName("/b/message.oga", 3.0, 100, 0, 10), base);
    assert.notEqual(soundCacheFileName(path, 3.0, 100, 1, 10), base);
  });
});

describe("playerCommandCandidates", () => {
  it("orders paplay, pw-play, and canberra fallbacks", () => {
    assert.deepEqual(
      playerCommandCandidates(
        {
          paplay: "/usr/bin/paplay",
          pwPlay: "/usr/bin/pw-play",
          canberra: "/usr/bin/canberra-gtk-play",
        },
        "/tmp/sound.wav",
      ),
      [
        ["/usr/bin/paplay", "/tmp/sound.wav"],
        ["/usr/bin/pw-play", "/tmp/sound.wav"],
        ["/usr/bin/canberra-gtk-play", "-f", "/tmp/sound.wav"],
      ],
    );
  });

  it("skips unavailable players", () => {
    assert.deepEqual(playerCommandCandidates({ pwPlay: "/usr/bin/pw-play" }, "/sound.oga"), [
      ["/usr/bin/pw-play", "/sound.oga"],
    ]);
    assert.deepEqual(playerCommandCandidates({}, "/sound.oga"), []);
  });
});

describe("fallbackBellCommand", () => {
  it("uses the canberra bell only when canberra-gtk-play is available", () => {
    assert.deepEqual(fallbackBellCommand("/usr/bin/canberra-gtk-play"), [
      "/usr/bin/canberra-gtk-play",
      "-i",
      "bell",
    ]);
    assert.equal(fallbackBellCommand(undefined), null);
  });
});
