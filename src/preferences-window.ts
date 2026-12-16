import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { configureTranslations } from "./helpers/gettext.js";
import { logError } from "./helpers/log.js";
import { AlertsPreferencesPage } from "./ui/prefs/alerts-page.js";
import { CommandsPreferencesPage } from "./ui/prefs/commands-page.js";
import { GeneralPreferencesPage, type LanguageEntry } from "./ui/prefs/general-page.js";
import { isDisposablePage } from "./ui/prefs/shared.js";

Gio._promisify(Gio.File.prototype, "load_contents_async", "load_contents_finish");

async function loadLanguages(extensionPath: string): Promise<LanguageEntry[]> {
  try {
    const path = GLib.build_filenamev([extensionPath, "locale", "languages.json"]);
    const [contents] = await Gio.File.new_for_path(path).load_contents_async(null);
    const parsed: unknown = JSON.parse(new TextDecoder().decode(contents));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry: unknown): entry is LanguageEntry =>
        typeof entry === "object" &&
        entry !== null &&
        "code" in entry &&
        typeof entry.code === "string" &&
        "name" in entry &&
        typeof entry.name === "string",
    );
  } catch {
    logError("failed to load languages.json; the language dropdown will be empty");
    return [];
  }
}

export class PreferencesWindow {
  private readonly _path: string;

  constructor(path: string) {
    this._path = path;
  }

  async populate(window: Adw.PreferencesWindow, settings: Gio.Settings): Promise<void> {
    const drafts = new Map<string, string>();
    const pages: Adw.PreferencesPage[] = [];
    const add = (page: Adw.PreferencesPage) => {
      window.add(page);
      pages.push(page);
    };
    const clear = () => {
      for (const page of pages.splice(0)) {
        if (isDisposablePage(page)) page.cleanup();
        window.remove(page);
      }
    };

    // Shell 45 and 46 check visible_page before awaiting any asynchronous work.
    add(new Adw.PreferencesPage({ title: "YubiKey Action" }));
    const languages = loadLanguages(this._path);
    let generation = 0;
    const rebuild = async () => {
      const current = ++generation;
      const [entries] = await Promise.all([
        languages,
        configureTranslations(this._path, settings.get_string("language")),
      ]);
      if (current !== generation) return;
      clear();
      add(new GeneralPreferencesPage(settings, entries));
      add(new AlertsPreferencesPage(settings));
      add(new CommandsPreferencesPage(settings, this._path, drafts));
    };

    let languageChangedId = settings.connect("changed::language", () => {
      void rebuild().catch((error: unknown) =>
        logError("failed to rebuild preferences window", error),
      );
    });
    const cleanup = () => {
      if (!languageChangedId) return;
      generation++;
      settings.disconnect(languageChangedId);
      languageChangedId = 0;
      clear();
      drafts.clear();
    };
    window.connect("close-request", () => {
      cleanup();
      return false;
    });
    window.connect("destroy", cleanup);
    await rebuild();
  }
}
