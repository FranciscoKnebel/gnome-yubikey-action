import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  expandHomePath,
  isValidSocketPath,
  resolveDetectorSocketPath,
} from "../src/helpers/paths.js";

it("rejects relative, embedded NUL and overlong Unix socket paths by byte length", () => {
  assert.equal(isValidSocketPath("relative.socket"), false);
  assert.equal(isValidSocketPath("/tmp/a\0b"), false);
  assert.equal(isValidSocketPath(`/${"é".repeat(53)}`), true);
  assert.equal(isValidSocketPath(`/${"é".repeat(53)}a`), false);
});

describe("expandHomePath", () => {
  it("expands only leading tilde paths", () => {
    assert.equal(expandHomePath("", "/home/user"), "");
    assert.equal(expandHomePath("~", "/home/user"), "/home/user");
    assert.equal(expandHomePath("~/sound.oga", "/home/user"), "/home/user/sound.oga");
    assert.equal(expandHomePath("/tmp/sound.oga", "/home/user"), "/tmp/sound.oga");
    assert.equal(expandHomePath("~other/sound.oga", "/home/user"), "~other/sound.oga");
  });
});

describe("resolveDetectorSocketPath", () => {
  it("defaults to the yubikey-touch-detector socket in the runtime directory", () => {
    assert.equal(
      resolveDetectorSocketPath("", "/run/user/1000", "/home/user"),
      "/run/user/1000/yubikey-touch-detector.socket",
    );
    assert.equal(
      resolveDetectorSocketPath("   ", "/run/user/1000/", "/home/user"),
      "/run/user/1000/yubikey-touch-detector.socket",
    );
  });

  it("uses an explicit socket path override and expands home", () => {
    assert.equal(
      resolveDetectorSocketPath("~/custom.socket", "/run/user/1000", "/home/user"),
      "/home/user/custom.socket",
    );
    assert.equal(
      resolveDetectorSocketPath("/tmp/custom.socket", "/run/user/1000", "/home/user"),
      "/tmp/custom.socket",
    );
  });

  it("falls back to /run/user when the runtime directory is empty", () => {
    assert.equal(
      resolveDetectorSocketPath("", "", "/home/user"),
      "/run/user/yubikey-touch-detector.socket",
    );
  });
});
