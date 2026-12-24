import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { logWarn } from "./log.js";

Gio._promisify(Gio.Subprocess.prototype, "wait_async", "wait_finish");

export interface ProcessOptions {
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly cancellable?: Gio.Cancellable;
}

export function findExecutable(name: string): string | null {
  const path = GLib.find_program_in_path(name);
  return path && path.length > 0 ? path : null;
}

function createLauncher(options: ProcessOptions): Gio.SubprocessLauncher {
  const launcher = Gio.SubprocessLauncher.new(
    Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
  );
  launcher.set_stdin_file_path("/dev/null");
  if (options.cwd) launcher.set_cwd(options.cwd);
  if (options.env) {
    for (const [key, value] of Object.entries(options.env)) {
      launcher.setenv(key, value, true);
    }
  }
  return launcher;
}

/** Starts a process. The caller owns its lifetime and must await wait_async. */
export function spawnProcess(
  args: readonly string[],
  options: Pick<ProcessOptions, "cwd" | "env"> = {},
): Gio.Subprocess | null {
  if (args.length === 0) return null;
  try {
    return createLauncher(options).spawnv([...args]);
  } catch (error) {
    logWarn("failed to spawn command", args[0], error instanceof Error ? error.message : error);
    return null;
  }
}

/** Wait for the child to exit even if it is cancelled or exceeds its deadline. */
export async function runProcess(
  args: readonly string[],
  options: ProcessOptions = {},
): Promise<"success" | "failed" | "timeout"> {
  if (options.cancellable?.is_cancelled()) return "failed";
  const subprocess = spawnProcess(args, options);
  if (!subprocess) return "failed";

  let timedOut = false;
  let timeoutId: number | null = null;
  if (options.timeoutMs && options.timeoutMs > 0) {
    timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, options.timeoutMs, () => {
      timeoutId = null;
      timedOut = true;
      subprocess.force_exit();
      return GLib.SOURCE_REMOVE;
    });
  }

  const clearTimeoutSource = () => {
    if (timeoutId === null) return;
    GLib.Source.remove(timeoutId);
    timeoutId = null;
  };
  const { cancellable } = options;
  const cancelId = cancellable?.connect(() => {
    clearTimeoutSource();
    subprocess.force_exit();
  });

  try {
    await subprocess.wait_async(null);
  } catch {
    return "failed";
  } finally {
    clearTimeoutSource();
    if (cancelId) cancellable?.disconnect(cancelId);
  }

  if (cancellable?.is_cancelled()) return "failed";
  if (timedOut) return "timeout";
  return subprocess.get_successful() ? "success" : "failed";
}
