import type Gio from "gi://Gio";
import GLib from "gi://GLib";

import { commandEnvironment, matchingRules, type CommandRule } from "./commands.js";
import type { DispatchEvent } from "./events.js";
import { logWarn } from "./log.js";
import { findExecutable, runProcess, spawnProcess } from "./subprocess.js";

export class CommandRunner {
  private readonly _running = new Set<Gio.Subprocess>();

  destroy(): void {
    for (const process of this._running) {
      const pid = process.get_identifier();
      if (!pid) continue;
      // Kill the leader even if setsid has not created its process group yet.
      process.force_exit();
      void runProcess(["/bin/kill", "-KILL", "--", `-${pid}`]);
    }
    this._running.clear();
  }

  run(rules: readonly CommandRule[], event: DispatchEvent): void {
    const matching = matchingRules(rules, event);
    if (matching.length === 0) return;

    const setsid = findExecutable("setsid");
    if (!setsid || !findExecutable("/bin/kill")) {
      logWarn("custom commands require setsid and /bin/kill");
      return;
    }
    const cwd = GLib.get_home_dir();

    for (const rule of matching) {
      const env = commandEnvironment(event, rule.event);
      const process = spawnProcess([setsid, "/bin/sh", "-c", rule.command], { cwd, env });
      if (!process) {
        logWarn(`failed to start custom command "${rule.name || rule.id}" for ${event.trigger}`);
        continue;
      }
      this._running.add(process);
      void process
        .wait_async(null)
        .catch(() => false)
        .finally(() => this._running.delete(process));
    }
  }
}
