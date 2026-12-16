import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { describeError } from "../src/helpers/log.js";

describe("describeError", () => {
  it("formats Error instances, strings, and primitives", () => {
    assert.equal(describeError(new TypeError("broken")), "TypeError: broken");
    assert.equal(describeError("plain message"), "plain message");
    assert.equal(describeError(42), "42");
    assert.equal(describeError(null), "null");
  });

  it("uses message-like objects such as GLib.Error without dumping JSON internals", () => {
    assert.equal(
      describeError({ name: "Gio.IOErrorEnum", message: "Connection refused" }),
      "Gio.IOErrorEnum: Connection refused",
    );
    assert.equal(describeError({ message: "No such file" }), "Error: No such file");
  });

  it("falls back safely for circular objects", () => {
    const circular: { self?: unknown } = {};
    circular.self = circular;
    assert.equal(describeError(circular), "unknown error");
  });
});
