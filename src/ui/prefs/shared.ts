import Adw from "gi://Adw";
import Gio from "gi://Gio";
import type GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

export interface DisposablePage {
  cleanup(): void;
}

export interface SettingsBinding {
  target: GObject.Object;
  property: string;
}

export function isDisposablePage(
  page: Adw.PreferencesPage,
): page is Adw.PreferencesPage & DisposablePage {
  return "cleanup" in page && typeof page.cleanup === "function";
}

function isDisposableWidget(widget: Gtk.Widget): widget is Gtk.Widget & DisposablePage {
  return "cleanup" in widget && typeof widget.cleanup === "function";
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
    if (isDisposableWidget(child)) child.cleanup();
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
  guard: (value: string) => value is Value,
  fallback: Value,
  row: Adw.ComboRow,
  changedIds: number[],
): void {
  row.model = Gtk.StringList.new([...labels]);
  const fallbackIndex = Math.max(0, values.indexOf(fallback));

  const updateFromSettings = () => {
    const value = settings.get_string(key);
    const index = guard(value) ? values.indexOf(value) : -1;
    const selected = index >= 0 ? index : fallbackIndex;
    if (row.selected !== selected) row.selected = selected;
  };

  changedIds.push(settings.connect(`changed::${key}`, updateFromSettings));
  updateFromSettings();

  row.connect("notify::selected", (combo: Adw.ComboRow) => {
    const value = values[combo.selected] ?? fallback;
    if (settings.get_string(key) !== value) settings.set_string(key, value);
  });
}

export function bindEntryWithApply(
  settings: Gio.Settings,
  key: string,
  row: Adw.EntryRow,
  changedIds: number[],
): () => void {
  const apply = () => {
    const value = row.text.trim();
    if (settings.get_string(key) !== value) settings.set_string(key, value);
  };
  row.connect("apply", apply);
  row.connect("entry-activated", apply);
  const refresh = () => {
    const value = settings.get_string(key);
    if (row.text !== value) row.text = value;
  };
  changedIds.push(settings.connect(`changed::${key}`, refresh));
  refresh();
  return apply;
}

export function bindIntSpinRow(
  settings: Gio.Settings,
  key: string,
  title: string,
  subtitle: string,
  lower: number,
  upper: number,
  step: number,
  bindings: SettingsBinding[],
): Adw.SpinRow {
  const adjustment = new Gtk.Adjustment({
    lower,
    upper,
    step_increment: step,
    page_increment: step * 5,
    value: settings.get_int(key),
  });
  const row = new Adw.SpinRow({ title, subtitle, adjustment, digits: 0 });
  bindSetting(settings, key, adjustment, "value", bindings);
  return row;
}

export function bindDoubleSpinRow(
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
    value: settings.get_double(key),
  });
  const row = new Adw.SpinRow({ title, subtitle, adjustment, digits });
  bindSetting(settings, key, adjustment, "value", bindings);
  return row;
}
