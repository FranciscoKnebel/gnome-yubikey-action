export const TOUCH_EVENT_CODES = ["GPG_1", "GPG_0", "U2F_1", "U2F_0", "MAC_1", "MAC_0"] as const;

export type TouchEventCode = (typeof TOUCH_EVENT_CODES)[number];
export type TouchReason = "gpg" | "u2f" | "mac";
export type TouchState = "start" | "stop";

export const TOUCH_TRIGGER_IDS = [
  "gpg-start",
  "gpg-stop",
  "u2f-start",
  "u2f-stop",
  "mac-start",
  "mac-stop",
  "any-start",
  "any-stop",
] as const;

export const DETECTOR_TRIGGER_IDS = ["detector-connected", "detector-disconnected"] as const;

export const TRIGGER_IDS = [...TOUCH_TRIGGER_IDS, ...DETECTOR_TRIGGER_IDS] as const;

export const DEFAULT_TRIGGER: TriggerId = "u2f-start";

export type TouchTriggerId = (typeof TOUCH_TRIGGER_IDS)[number];
export type DetectorTriggerId = (typeof DETECTOR_TRIGGER_IDS)[number];
export type TriggerId = (typeof TRIGGER_IDS)[number];

export interface TouchDispatchEvent {
  readonly kind: "touch";
  readonly code: TouchEventCode;
  readonly reason: TouchReason;
  readonly state: TouchState;
  readonly trigger: Exclude<TouchTriggerId, "any-start" | "any-stop">;
}

export type DetectorEventCode = "DETECTOR_CONNECTED" | "DETECTOR_DISCONNECTED";

export interface DetectorDispatchEvent {
  readonly kind: "detector";
  readonly code: DetectorEventCode;
  readonly reason: "detector";
  readonly state: "connected" | "disconnected";
  readonly trigger: DetectorTriggerId;
}

export type DispatchEvent = TouchDispatchEvent | DetectorDispatchEvent;

export interface DetectorState {
  readonly connected: boolean;
  readonly activeReasons: ReadonlySet<TouchReason>;
}

export function indicatorMode(
  state: DetectorState,
  showWhenIdle: boolean,
): "unavailable" | "waiting" | "idle" | "hidden" {
  if (!state.connected) return "unavailable";
  if (state.activeReasons.size) return "waiting";
  return showWhenIdle ? "idle" : "hidden";
}

const TOUCH_EVENT_TABLE = {
  GPG_1: { reason: "gpg", state: "start", trigger: "gpg-start" },
  GPG_0: { reason: "gpg", state: "stop", trigger: "gpg-stop" },
  U2F_1: { reason: "u2f", state: "start", trigger: "u2f-start" },
  U2F_0: { reason: "u2f", state: "stop", trigger: "u2f-stop" },
  MAC_1: { reason: "mac", state: "start", trigger: "mac-start" },
  MAC_0: { reason: "mac", state: "stop", trigger: "mac-stop" },
} as const satisfies Record<TouchEventCode, Omit<TouchDispatchEvent, "kind" | "code">>;

export const TOUCH_START_EVENTS = TOUCH_EVENT_CODES.flatMap((code) => {
  const meta = TOUCH_EVENT_TABLE[code];
  return meta.state === "start" ? [{ code, ...meta }] : [];
});

export type TouchStartEvent = (typeof TOUCH_START_EVENTS)[number];

const TRIGGER_ID_SET: ReadonlySet<string> = new Set(TRIGGER_IDS);

export function isTriggerId(value: string): value is TriggerId {
  return TRIGGER_ID_SET.has(value);
}

export function isTouchEventCode(value: string): value is TouchEventCode {
  return Object.hasOwn(TOUCH_EVENT_TABLE, value);
}

export function parseTouchEventCode(code: string): TouchDispatchEvent | null {
  if (!isTouchEventCode(code)) return null;
  const meta = TOUCH_EVENT_TABLE[code];
  return { kind: "touch", code, ...meta };
}

export function dispatchForConnectionChange(connected: boolean): DetectorDispatchEvent {
  if (connected) {
    return {
      kind: "detector",
      code: "DETECTOR_CONNECTED",
      reason: "detector",
      state: "connected",
      trigger: "detector-connected",
    };
  }
  return {
    kind: "detector",
    code: "DETECTOR_DISCONNECTED",
    reason: "detector",
    state: "disconnected",
    trigger: "detector-disconnected",
  };
}

/** Reassembles fixed five-byte detector events from arbitrary stream chunks. */
export class EventParser {
  private _buffer = new Uint8Array(0);

  push(chunk: Uint8Array): TouchEventCode[] {
    if (chunk.length === 0) return [];
    const merged = new Uint8Array(this._buffer.length + chunk.length);
    merged.set(this._buffer);
    merged.set(chunk, this._buffer.length);

    const events: TouchEventCode[] = [];
    let offset = 0;
    while (merged.length - offset >= 5) {
      let code = "";
      for (let index = 0; index < 5; index++) {
        code += String.fromCharCode(merged[offset + index] ?? 0);
      }
      offset += 5;
      if (isTouchEventCode(code)) events.push(code);
    }

    this._buffer = merged.slice(offset);
    return events;
  }

  reset(): void {
    this._buffer = new Uint8Array(0);
  }
}
