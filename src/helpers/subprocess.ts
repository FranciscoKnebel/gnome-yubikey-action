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

const activeSubprocesses = new Set<Gio.Subprocess>();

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

/** Starts a process and reaps it asynchronously without blocking the shell. */
export function spawnProcess(
  args: readonly string[],
  options: ProcessOptions = {},
): Gio.Subprocess | null {
  if (args.length === 0) return null;
  let subprocess: Gio.Subprocess;
  try {
    subprocess = createLauncher(options).spawnv([...args]);
  } catch (error) {
    logWarn("failed to spawn command", args[0], error instanceof Error ? error.message : error);
    return null;
  }

  activeSubprocesses.add(subprocess);
  void subprocess
    .wait_async(null)
    .catch(() => false)
    .finally(() => activeSubprocesses.delete(subprocess));
  return subprocess;
}

/** Runs a process to completion, returning true only when it exits successfully. */
export async function runProcess(
  args: readonly string[],
  options: ProcessOptions = {},
): Promise<boolean> {
  if (args.length === 0) return false;
  if (options.cancellable?.is_cancelled()) return false;
  let subprocess: Gio.Subprocess;
  try {
    subprocess = createLauncher(options).spawnv([...args]);
  } catch (error) {
    logWarn("failed to run command", args[0], error instanceof Error ? error.message : error);
    return false;
  }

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

  const cancellable = options.cancellable;
  let cancelId: number | null = null;
  if (cancellable) {
    if (cancellable.is_cancelled()) {
      subprocess.force_exit();
      if (timeoutId !== null) {
        GLib.Source.remove(timeoutId);
        timeoutId = null;
      }
      try {
        await subprocess.wait_async(null);
      } catch {
        // The process was already force-exited; nothing else to reap.
      }
      return false;
    }
    cancelId = cancellable.connect(() => subprocess.force_exit());
  }

  try {
    await subprocess.wait_async(null);
  } catch {
    return false;
  } finally {
    if (timeoutId !== null) GLib.Source.remove(timeoutId);
    if (cancellable && cancelId !== null) cancellable.disconnect(cancelId);
  }

  if (timedOut || cancellable?.is_cancelled()) return false;
  return subprocess.get_successful();
}
