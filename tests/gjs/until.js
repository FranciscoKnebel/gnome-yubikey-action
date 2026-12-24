import GLib from "gi://GLib";

export async function until(condition, message, timeoutMs = 3000) {
  const deadline = GLib.get_monotonic_time() + timeoutMs * 1000;
  while (!condition()) {
    if (GLib.get_monotonic_time() >= deadline) throw new Error(message);
    await new Promise((resolve) =>
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
      }),
    );
  }
}
