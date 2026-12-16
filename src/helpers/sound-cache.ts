import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { runProcess } from "./subprocess.js";

Gio._promisify(Gio.File.prototype, "query_info_async", "query_info_finish");
Gio._promisify(Gio.File.prototype, "delete_async", "delete_finish");
Gio._promisify(Gio.File.prototype, "enumerate_children_async", "enumerate_children_finish");
Gio._promisify(Gio.FileEnumerator.prototype, "next_files_async", "next_files_finish");
Gio._promisify(Gio.FileEnumerator.prototype, "close_async", "close_finish");

const priority = GLib.PRIORITY_LOW;
const cacheName = /-[0-9a-f]{8}-x[\d.]+-\d+\.\d{6}-\d+\.wav$/;
const modified = (info: Gio.FileInfo) => info.get_attribute_uint64("time::modified");

export async function soundSourceInfo(
  path: string,
  cancel: Gio.Cancellable,
): Promise<Gio.FileInfo> {
  if (!path.startsWith("/")) throw new Error("Expected an absolute sound path");
  const info = await Gio.File.new_for_path(path).query_info_async(
    "standard::type,standard::size,time::modified,time::modified-usec",
    Gio.FileQueryInfoFlags.NONE,
    GLib.PRIORITY_DEFAULT,
    cancel,
  );
  if (info.get_file_type() !== Gio.FileType.REGULAR) throw new Error("Not a regular file");
  return info;
}

export async function cached(file: Gio.File, cancel: Gio.Cancellable): Promise<boolean> {
  try {
    const info = await file.query_info_async(
      "standard::type,standard::size",
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      priority,
      cancel,
    );
    return info.get_file_type() === Gio.FileType.REGULAR && info.get_size() > 0;
  } catch (error) {
    if (!(error instanceof GLib.Error)) throw error;
    return false;
  }
}

export async function prepareDirectory(path: string, cancel: Gio.Cancellable): Promise<boolean> {
  return runProcess(["/bin/mkdir", "-p", "-m", "700", "--", path], {
    cancellable: cancel,
    timeoutMs: 3000,
  });
}

export async function publishCache(
  tempPath: string,
  destination: Gio.File,
  cancel: Gio.Cancellable,
): Promise<boolean> {
  const path = destination.get_path();
  if (!path) return false;
  // Same-directory rename replaces empty entries atomically, including on
  // Shell 45 where the async Gio move binding is unavailable.
  const moved = await runProcess(["/bin/mv", "-fT", "--", tempPath, path], {
    cancellable: cancel,
    timeoutMs: 3000,
  });
  return moved || (!cancel.is_cancelled() && (await cached(destination, cancel)));
}

export async function pruneCache(
  directory: Gio.File,
  current: Gio.File,
  cancel: Gio.Cancellable,
): Promise<void> {
  const entries = await directory.enumerate_children_async(
    "standard::name,standard::type,time::modified",
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
    priority,
    cancel,
  );
  const candidates: Gio.FileInfo[] = [];
  try {
    while (!cancel.is_cancelled()) {
      const batch = await entries.next_files_async(64, priority, cancel);
      if (!batch.length) break;
      for (const info of batch) {
        if (info.get_file_type() !== Gio.FileType.REGULAR || !cacheName.test(info.get_name()))
          continue;
        if (info.get_name() !== current.get_basename()) candidates.push(info);
      }
    }
  } finally {
    await entries.close_async(priority, null);
  }
  candidates.sort((a, b) => modified(b) - modified(a));
  for (const info of candidates.slice(15)) {
    if (cancel.is_cancelled()) return;
    await directory
      .get_child(info.get_name())
      .delete_async(priority, cancel)
      .catch(() => false);
  }
}
