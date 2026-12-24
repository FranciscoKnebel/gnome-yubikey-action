import Adw from "gi://Adw";
import Gio from "gi://Gio";
import type GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { gettext as _ } from "../../helpers/gettext.js";

export function showWriteError(widget: Gtk.Widget): void {
  const window = widget.get_root();
  if (window instanceof Adw.PreferencesWindow) {
    window.add_toast(
      Adw.Toast.new(_("Could not save this change. The previous settings still apply.")),
    );
  }
}

export interface SettingsBinding {
  target: GObject.Object;
  property: string;
}

export function cleanupWidget(widget: Gtk.Widget): void {
  if ("cleanup" in widget && typeof widget.cleanup === "function") widget.cleanup();
}

export function bindSetting(
  settings: Gio.Settings,
  key: string,
  target: GObject.Object,
  property: string,
  bindings: SettingsBinding[],
): void {
  settings.bind(key, target, property, Gio.SettingsBindFlags.DEFAULT);
  bindings.push({ target, property });
}

export function unbindSettings(bindings: SettingsBinding[]): void {
  for (const { target, property } of bindings) {
    Gio.Settings.unbind(target, property);
  }
  bindings.length = 0;
}

export function clearListBox(listBox: Gtk.ListBox): void {
  let child = listBox.get_first_child();
  while (child) {
    const next = child.get_next_sibling();
    cleanupWidget(child);
    listBox.remove(child);
    child = next;
  }
}

/** Creates an ActionRow whose user-facing subtitle is never parsed as Pango markup. */
export function createTextRow(title: string, subtitle: string): Adw.ActionRow {
  const row = new Adw.ActionRow({ title });
  row.use_markup = false;
  row.subtitle = subtitle;
  row.subtitle_lines = 0;
  row.subtitle_selectable = true;
  return row;
}

export function bindEnumCombo<Value extends string>(
  settings: Gio.Settings,
  key: string,
  values: readonly Value[],
  labels: readonly string[],
  fallback: Value,
  row: Adw.ComboRow,
  changedIds: number[],
): void {
  row.model = Gtk.StringList.new([...labels]);
  const fallbackIndex = Math.max(0, values.indexOf(fallback));

  const savedIndex = () => {
    const value = settings.get_string(key);
    const index = values.findIndex((item) => item === value);
    return index >= 0 ? index : fallbackIndex;
  };
  const updateFromSettings = () => {
    row.selected = savedIndex();
  };

  changedIds.push(settings.connect(`changed::${key}`, updateFromSettings));
  updateFromSettings();

  row.connect("notify::selected", (combo: Adw.ComboRow) => {
    const previous = savedIndex();
    if (combo.selected === previous) return;
    const value = values[combo.selected] ?? fallback;
    if (!settings.set_string(key, value)) {
      combo.selected = previous;
      showWriteError(combo);
    }
  });
}

export function bindEntryWithApply(
  settings: Gio.Settings,
  key: string,
  row: Adw.EntryRow,
  changedIds: number[],
): () => boolean {
  const refresh = () => {
    const value = settings.get_string(key);
    if (row.text !== value) row.text = value;
  };
  const apply = () => {
    const value = row.text.trim();
    const saved = settings.get_string(key) === value || settings.set_string(key, value);
    refresh();
    if (!saved) showWriteError(row);
    return saved;
  };
  row.connect("apply", apply);
  row.connect("entry-activated", apply);
  changedIds.push(settings.connect(`changed::${key}`, refresh));
  refresh();
  return apply;
}

export function bindSpinRow(
  settings: Gio.Settings,
  key: string,
  title: string,
  subtitle: string,
  lower: number,
  upper: number,
  step: number,
  digits: number,
  bindings: SettingsBinding[],
): Adw.SpinRow {
  const adjustment = new Gtk.Adjustment({
    lower,
    upper,
    step_increment: step,
    page_increment: step * 5,
  });
  const row = new Adw.SpinRow({ title, subtitle, adjustment, digits });
  bindSetting(settings, key, adjustment, "value", bindings);
  return row;
}
