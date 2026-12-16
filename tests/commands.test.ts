import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  commandEnvironment,
  commandPath,
  isValidCommandId,
  matchingRules,
  matchesTrigger,
  uniqueValidCommandIds,
  type CommandRule,
} from "../src/helpers/commands.js";
import {
  dispatchForConnectionChange,
  parseTouchEventCode,
  type DispatchEvent,
} from "../src/helpers/events.js";

function touch(code: string): DispatchEvent {
  const event = parseTouchEventCode(code);
  assert.ok(event);
  return event;
}

function rule(overrides: Partial<CommandRule> = {}): CommandRule {
  return {
    id: "rule-1",
    name: "Rule",
    enabled: true,
    event: "u2f-start",
    command: "notify-send hi",
    ...overrides,
  };
}

describe("command identifiers", () => {
  it("validates identifiers and builds GSettings paths", () => {
    assert.equal(isValidCommandId("abc-123_X"), true);
    assert.equal(isValidCommandId("bad/id"), false);
    assert.equal(isValidCommandId(""), false);
    assert.equal(
      commandPath("abc-123"),
      "/org/gnome/shell/extensions/gnome-yubikey-action/commands/abc-123/",
    );
    assert.throws(() => commandPath("../escape"), /Invalid command id/);
  });

  it("filters duplicates and invalid ids while preserving order", () => {
    assert.deepEqual(uniqueValidCommandIds(["b", "a", "b", "bad/id", "", "c"]), ["b", "a", "c"]);
  });
});

describe("matchesTrigger", () => {
  it("matches exact touch triggers", () => {
    assert.equal(matchesTrigger("u2f-start", touch("U2F_1")), true);
    assert.equal(matchesTrigger("u2f-start", touch("U2F_0")), false);
    assert.equal(matchesTrigger("gpg-stop", touch("GPG_0")), true);
  });

  it("matches any-start and any-stop for touch events only", () => {
    assert.equal(matchesTrigger("any-start", touch("MAC_1")), true);
    assert.equal(matchesTrigger("any-start", touch("MAC_0")), false);
    assert.equal(matchesTrigger("any-stop", touch("MAC_0")), true);
    assert.equal(matchesTrigger("any-stop", dispatchForConnectionChange(false)), false);
    assert.equal(matchesTrigger("any-start", dispatchForConnectionChange(true)), false);
  });

  it("matches detector triggers only for detector connection changes", () => {
    assert.equal(matchesTrigger("detector-connected", dispatchForConnectionChange(true)), true);
    assert.equal(matchesTrigger("detector-connected", dispatchForConnectionChange(false)), false);
    assert.equal(matchesTrigger("detector-disconnected", dispatchForConnectionChange(false)), true);
    assert.equal(matchesTrigger("detector-connected", touch("GPG_1")), false);
  });
});

describe("matchingRules", () => {
  it("filters disabled rules, empty commands, and unmatched triggers", () => {
    const rules: CommandRule[] = [
      rule({ id: "one", event: "any-start" }),
      rule({ id: "two", event: "any-start", enabled: false }),
      rule({ id: "three", event: "any-start", command: "   " }),
      rule({ id: "four", event: "u2f-stop" }),
      rule({ id: "five", event: "u2f-start" }),
    ];
    assert.deepEqual(
      matchingRules(rules, touch("U2F_1")).map((item) => item.id),
      ["one", "five"],
    );
  });
});

describe("commandEnvironment", () => {
  it("exposes touch event metadata to custom commands", () => {
    assert.deepEqual(commandEnvironment(touch("GPG_0"), "gpg-stop"), {
      YUBIKEY_ACTION_EVENT: "GPG_0",
      YUBIKEY_ACTION_REASON: "gpg",
      YUBIKEY_ACTION_STATE: "stop",
      YUBIKEY_ACTION_TRIGGER: "gpg-stop",
    });
  });

  it("preserves aggregate triggers alongside the exact detector code", () => {
    const start = commandEnvironment(touch("GPG_1"), "any-start");
    const stop = commandEnvironment(touch("MAC_0"), "any-stop");
    assert.equal(start.YUBIKEY_ACTION_TRIGGER, "any-start");
    assert.equal(start.YUBIKEY_ACTION_EVENT, "GPG_1");
    assert.equal(stop.YUBIKEY_ACTION_TRIGGER, "any-stop");
    assert.equal(stop.YUBIKEY_ACTION_EVENT, "MAC_0");
  });

  it("exposes detector connection metadata", () => {
    assert.deepEqual(commandEnvironment(dispatchForConnectionChange(true), "detector-connected"), {
      YUBIKEY_ACTION_EVENT: "DETECTOR_CONNECTED",
      YUBIKEY_ACTION_REASON: "detector",
      YUBIKEY_ACTION_STATE: "connected",
      YUBIKEY_ACTION_TRIGGER: "detector-connected",
    });
  });
});
