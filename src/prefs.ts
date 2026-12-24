import type Adw from "gi://Adw";
import { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

import { populatePreferencesWindow } from "./preferences-window.js";

export default class YubiKeyActionPreferences extends ExtensionPreferences {
  override fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
    return populatePreferencesWindow(window, this.getSettings(), this.path);
  }
}
