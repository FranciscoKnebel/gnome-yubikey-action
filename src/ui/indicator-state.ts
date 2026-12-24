import type { DetectorState } from "../helpers/events.js";

export function indicatorMode(
  state: DetectorState,
  showWhenIdle: boolean,
): "unavailable" | "waiting" | "idle" | "hidden" {
  if (!state.connected) return "unavailable";
  if (state.activeReasons.size) return "waiting";
  return showWhenIdle ? "idle" : "hidden";
}
