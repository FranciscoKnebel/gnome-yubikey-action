import GLib from "gi://GLib";

import { commandEnvironment, matchingRules, type CommandRule } from "./commands.js";
import type { DispatchEvent } from "./events.js";
import { logWarn } from "./log.js";
import { spawnProcess } from "./subprocess.js";

export class CommandRunner {
  run(rules: readonly CommandRule[], event: DispatchEvent): void {
    const matching = matchingRules(rules, event);
    if (matching.length === 0) return;

    const shell = GLib.find_program_in_path("sh") ?? "/bin/sh";
    const cwd = GLib.get_home_dir();
    const env = commandEnvironment(event);

    for (const rule of matching) {
      const process = spawnProcess([shell, "-c", rule.command], { cwd, env });
      if (!process) {
        logWarn(`failed to start custom command "${rule.name || rule.id}" for ${event.trigger}`);
      }
    }
  }
}
