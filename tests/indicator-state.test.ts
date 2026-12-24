import assert from "node:assert/strict";
import { it } from "node:test";

import type { TouchReason } from "../src/helpers/events.js";
import { indicatorMode } from "../src/ui/indicator-state.js";

it("keeps the indicator visible through overlapping requests and detector failure", () => {
  const activeReasons = new Set<TouchReason>(["gpg", "mac"]);
  const state = { connected: true, activeReasons };
  assert.equal(indicatorMode(state, false), "waiting");
  activeReasons.delete("mac");
  assert.equal(indicatorMode(state, false), "waiting");
  state.connected = false;
  assert.equal(indicatorMode(state, false), "unavailable");
  activeReasons.clear();
  assert.equal(indicatorMode(state, false), "unavailable");
  state.connected = true;
  assert.equal(indicatorMode(state, false), "hidden");
  assert.equal(indicatorMode(state, true), "idle");
});
