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

interface PreferencesWindowState {
  languageChangedId: number;
  languageRebuildId: number | null;
  pages: Adw.PreferencesPage[];
  destroyed: boolean;
  building: boolean;
  languageChangedDuringBuild: boolean;
}

export class PreferencesWindow {
  private readonly _path: string;
  private readonly _drafts = new Map<string, string>();

  constructor(path: string) {
    this._path = path;
  }
  private _disposePage(window: Adw.PreferencesWindow, page: Adw.PreferencesPage): void {
    if (isDisposablePage(page)) page.cleanup();
    window.remove(page);
  }

  private _removeAllPages(window: Adw.PreferencesWindow, state: PreferencesWindowState): void {
    for (const page of state.pages) this._disposePage(window, page);
    state.pages = [];
  }

  private async _rebuildWindow(
    window: Adw.PreferencesWindow,
    settings: Gio.Settings,
    state: PreferencesWindowState,
  ): Promise<void> {
    state.building = true;
    try {
      await this._buildWindow(window, settings, state);
    } finally {
      state.building = false;
      this._schedulePendingLanguageChange(window, settings, state);
    }
  }

  private async _buildWindow(
    window: Adw.PreferencesWindow,
    settings: Gio.Settings,
    state: PreferencesWindowState,
  ): Promise<void> {
    await configureTranslations(this._path, settings.get_string("language"));
    if (state.destroyed) return;

    const languages = await loadLanguages(this._path);
    if (state.destroyed) return;

    this._removeAllPages(window, state);
    const generalPage = new GeneralPreferencesPage(settings, languages);
    window.add(generalPage);
    state.pages.push(generalPage);

    const alertsPage = new AlertsPreferencesPage(settings);
    window.add(alertsPage);
    state.pages.push(alertsPage);

    const commandsPage = new CommandsPreferencesPage(settings, this._path, this._drafts);
    window.add(commandsPage);
    state.pages.push(commandsPage);
  }

  async populate(window: Adw.PreferencesWindow, settings: Gio.Settings): Promise<void> {
    const state: PreferencesWindowState = {
      languageChangedId: 0,
      languageRebuildId: null,
      pages: [],
      destroyed: false,
      building: true,
      languageChangedDuringBuild: false,
    };

    const cleanup = () => {
      if (state.destroyed) return;
      state.destroyed = true;
      if (state.languageRebuildId !== null) {
        GLib.Source.remove(state.languageRebuildId);
        state.languageRebuildId = null;
      }
      if (state.languageChangedId) {
        settings.disconnect(state.languageChangedId);
        state.languageChangedId = 0;
      }
      this._removeAllPages(window, state);
      this._drafts.clear();
    };

    window.connect("close-request", () => {
      cleanup();
      return false;
    });
    window.connect("destroy", cleanup);

    state.languageChangedId = settings.connect("changed::language", () => {
      if (state.destroyed) return;
      if (state.building) {
        state.languageChangedDuringBuild = true;
        return;
      }
      this._scheduleWindowRebuild(window, settings, state);
    });

    // Shell 45 and 46 check visible_page before awaiting any asynchronous work.
    const loading = new Adw.PreferencesPage({ title: "YubiKey Action" });
    window.add(loading);
    state.pages.push(loading);
    await this._rebuildWindow(window, settings, state);
  }

  private _schedulePendingLanguageChange(
    window: Adw.PreferencesWindow,
    settings: Gio.Settings,
    state: PreferencesWindowState,
  ): void {
    if (!state.languageChangedDuringBuild || state.destroyed) return;
    state.languageChangedDuringBuild = false;
    this._scheduleWindowRebuild(window, settings, state);
  }

  private _scheduleWindowRebuild(
    window: Adw.PreferencesWindow,
    settings: Gio.Settings,
    state: PreferencesWindowState,
  ): void {
    if (state.destroyed) return;
    if (state.languageRebuildId !== null) GLib.Source.remove(state.languageRebuildId);
    state.languageRebuildId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
      state.languageRebuildId = null;
      if (state.destroyed) return GLib.SOURCE_REMOVE;
      void this._rebuildWindow(window, settings, state).catch((error: unknown) => {
        logError("failed to rebuild preferences window", error);
      });
      return GLib.SOURCE_REMOVE;
    });
  }
}
