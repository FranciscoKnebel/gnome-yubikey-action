import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  EventParser,
  dispatchForConnectionChange,
  isTriggerId,
  parseTouchEventCode,
} from "../src/helpers/events.js";

const encoder = new TextEncoder();

describe("parseTouchEventCode", () => {
  it("maps every detector code to reason, state, and trigger", () => {
    assert.deepEqual(parseTouchEventCode("GPG_1"), {
      kind: "touch",
      code: "GPG_1",
      reason: "gpg",
      state: "start",
      trigger: "gpg-start",
    });
    assert.deepEqual(parseTouchEventCode("U2F_0"), {
      kind: "touch",
      code: "U2F_0",
      reason: "u2f",
      state: "stop",
      trigger: "u2f-stop",
    });
    assert.deepEqual(parseTouchEventCode("MAC_1"), {
      kind: "touch",
      code: "MAC_1",
      reason: "mac",
      state: "start",
      trigger: "mac-start",
    });
    assert.deepEqual(parseTouchEventCode("MAC_0"), {
      kind: "touch",
      code: "MAC_0",
      reason: "mac",
      state: "stop",
      trigger: "mac-stop",
    });
  });

  it("returns null for unknown event codes and inherited object properties", () => {
    assert.equal(parseTouchEventCode("GPG_2"), null);
    assert.equal(parseTouchEventCode("U2F_"), null);
    assert.equal(parseTouchEventCode(""), null);
    assert.equal(parseTouchEventCode("valueOf"), null);
    assert.equal(parseTouchEventCode("toString"), null);
  });
});

describe("dispatchForConnectionChange", () => {
  it("builds detector connected and disconnected events", () => {
    assert.deepEqual(dispatchForConnectionChange(true), {
      kind: "detector",
      code: "DETECTOR_CONNECTED",
      reason: "detector",
      state: "connected",
      trigger: "detector-connected",
    });
    assert.deepEqual(dispatchForConnectionChange(false), {
      kind: "detector",
      code: "DETECTOR_DISCONNECTED",
      reason: "detector",
      state: "disconnected",
      trigger: "detector-disconnected",
    });
  });
});

describe("isTriggerId", () => {
  it("accepts configured trigger identifiers only", () => {
    assert.equal(isTriggerId("u2f-start"), true);
    assert.equal(isTriggerId("detector-disconnected"), true);
    assert.equal(isTriggerId("any-stop"), true);
    assert.equal(isTriggerId("u2f"), false);
    assert.equal(isTriggerId(""), false);
  });
});

describe("EventParser", () => {
  it("reassembles events split across arbitrary chunks", () => {
    const parser = new EventParser();
    assert.deepEqual(parser.push(encoder.encode("GP")), []);
    assert.deepEqual(parser.push(encoder.encode("G_1U2")), ["GPG_1"]);
    assert.deepEqual(parser.push(encoder.encode("F_0MAC_1")), ["U2F_0", "MAC_1"]);
    assert.deepEqual(parser.push(encoder.encode("GPG_")), []);
    assert.deepEqual(parser.push(encoder.encode("0")), ["GPG_0"]);
  });

  it("ignores empty chunks and unknown five-byte payloads", () => {
    const parser = new EventParser();
    assert.deepEqual(parser.push(new Uint8Array()), []);
    assert.deepEqual(parser.push(encoder.encode("XXXXXU2F_1")), ["U2F_1"]);
  });

  it("drops partial buffered bytes on reset", () => {
    const parser = new EventParser();
    assert.deepEqual(parser.push(encoder.encode("GPG_")), []);
    parser.reset();
    assert.deepEqual(parser.push(encoder.encode("U2F_1")), ["U2F_1"]);
  });
});
