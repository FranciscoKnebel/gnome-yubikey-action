import type Adw from "gi://Adw";
import { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

import { PreferencesWindow } from "./preferences-window.js";

export default class YubiKeyActionPreferences extends ExtensionPreferences {
  override fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
    return new PreferencesWindow(this.path).populate(window, this.getSettings());
  }
}
