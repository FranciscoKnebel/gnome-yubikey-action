import { COMMAND_BASE_PATH, COMMAND_ID_PATTERN } from "../constants.js";
import type { DispatchEvent, TriggerId } from "./events.js";

export interface CommandRule {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly event: TriggerId;
  readonly command: string;
}

export function isValidCommandId(value: string): boolean {
  return value.length > 0 && COMMAND_ID_PATTERN.test(value);
}

export function uniqueValidCommandIds(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const value of values) {
    if (!isValidCommandId(value) || seen.has(value)) continue;
    seen.add(value);
    ids.push(value);
  }
  return ids;
}

export function commandPath(id: string): string {
  if (!isValidCommandId(id)) throw new Error(`Invalid command id: ${id}`);
  return `${COMMAND_BASE_PATH}${id}/`;
}

export function matchesTrigger(trigger: TriggerId, event: DispatchEvent): boolean {
  if (event.kind === "detector") return trigger === event.trigger;
  if (trigger === event.trigger) return true;
  if (trigger === "any-start") return event.state === "start";
  if (trigger === "any-stop") return event.state === "stop";
  return false;
}

export function matchingRules(rules: readonly CommandRule[], event: DispatchEvent): CommandRule[] {
  return rules.filter((rule) => {
    if (!rule.enabled) return false;
    if (rule.command.trim().length === 0) return false;
    return matchesTrigger(rule.event, event);
  });
}

export function commandEnvironment(
  event: DispatchEvent,
  trigger: TriggerId = event.trigger,
): Record<string, string> {
  return {
    YUBIKEY_ACTION_EVENT: event.code,
    YUBIKEY_ACTION_REASON: event.reason,
    YUBIKEY_ACTION_STATE: event.state,
    YUBIKEY_ACTION_TRIGGER: trigger,
  };
}
