import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { GETTEXT_DOMAIN } from "../constants.js";
import { parseCatalog } from "./catalog.js";

let catalog = new Map<string, string>();
let configureGeneration = 0;

Gio._promisify(Gio.File.prototype, "load_contents_async", "load_contents_finish");

export async function configureTranslations(
  extensionPath: string,
  language: string,
): Promise<void> {
  const generation = ++configureGeneration;
  const explicit = language.trim();
  const candidates = explicit ? [explicit] : GLib.get_language_names();

  for (const candidate of candidates) {
    if (!/^[A-Za-z0-9_@.-]+$/.test(candidate)) continue;
    const code = candidate.split(".")[0];
    if (!code) continue;
    try {
      const path = GLib.build_filenamev([
        extensionPath,
        "locale",
        code,
        "LC_MESSAGES",
        `${GETTEXT_DOMAIN}.mo`,
      ]);
      const [bytes] = await Gio.File.new_for_path(path).load_contents_async(null);
      if (generation !== configureGeneration) return;
      catalog = parseCatalog(bytes);
      return;
    } catch {
      if (generation !== configureGeneration) return;
    }
  }
  // Keep the previous translation active until all candidates have failed.
  catalog = new Map<string, string>();
}

export function gettext(text: string): string {
  return catalog.get(text) || text;
}
