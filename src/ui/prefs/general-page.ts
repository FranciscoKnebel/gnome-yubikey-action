import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { DEFAULT_INDICATOR_POSITION, DETECTOR_REPOSITORY_URL } from "../../constants.js";
import { gettext as _ } from "../../helpers/gettext.js";
import { isValidSocketPath, resolveDetectorSocketPath } from "../../helpers/paths.js";
import {
  bindEntryWithApply,
  bindEnumCombo,
  bindSpinRow,
  bindSetting,
  createTextRow,
  unbindSettings,
  type SettingsBinding,
} from "./shared.js";

Gio._promisify(Gio.File.prototype, "query_info_async", "query_info_finish");

async function isSocketFile(path: string, cancel: Gio.Cancellable): Promise<boolean> {
  const type = Gio.FILE_ATTRIBUTE_STANDARD_FAST_CONTENT_TYPE;
  try {
    const info = await Gio.File.new_for_path(path).query_info_async(
      type,
      Gio.FileQueryInfoFlags.NONE,
      GLib.PRIORITY_LOW,
      cancel,
    );
    return info.get_attribute_string(type) === "inode/socket";
  } catch {
    return false;
  }
}

export interface LanguageEntry {
  code: string;
  name: string;
}

const INDICATOR_POSITIONS = ["left", "right"] as const;
type IndicatorPosition = (typeof INDICATOR_POSITIONS)[number];

function isIndicatorPosition(value: string): value is IndicatorPosition {
  return value === "left" || value === "right";
}

export const GeneralPreferencesPage = GObject.registerClass(
  class GeneralPreferencesPage extends Adw.PreferencesPage {
    declare _settings: Gio.Settings;
    declare _languages: LanguageEntry[];
    declare _signalIds: number[];
    declare _bindings: SettingsBinding[];
    declare _statusIntervalId: number | null;
    declare _statusCheck: Gio.Cancellable | null;

    override _init(settings: Gio.Settings, languages: LanguageEntry[]) {
      super._init({
        title: _("General"),
        icon_name: "preferences-system-symbolic",
      });

      this._settings = settings;
      this._languages = languages;
      this._signalIds = [];
      this._bindings = [];
      this._statusIntervalId = null;
      this._statusCheck = null;
      this.connect("destroy", () => this.cleanup());

      this.add(this._buildIndicatorGroup());
      this.add(this._buildDetectorGroup());
      this.add(this._buildLanguageGroup());
    }

    cleanup(): void {
      for (const id of this._signalIds) this._settings.disconnect(id);
      this._signalIds.length = 0;
      if (this._statusIntervalId !== null) {
        GLib.Source.remove(this._statusIntervalId);
        this._statusIntervalId = null;
      }
      this._statusCheck?.cancel();
      this._statusCheck = null;
      unbindSettings(this._bindings);
    }

    private _buildIndicatorGroup(): Adw.PreferencesGroup {
      const group = new Adw.PreferencesGroup({
        title: _("Top bar indicator"),
        description: _(
          "Control the YubiKey Action indicator in the GNOME top bar. The icon blinks while a touch is required.",
        ),
      });

      const showRow = new Adw.SwitchRow({
        title: _("Show indicator"),
        subtitle: _("Display the YubiKey Action indicator in the top bar."),
      });
      bindSetting(this._settings, "indicator-enabled", showRow, "active", this._bindings);
      group.add(showRow);

      const idleRow = new Adw.SwitchRow({
        title: _("Show when idle"),
        subtitle: _(
          "Keep the icon visible while no touch is requested. When off, it appears only while a touch is required or yubikey-touch-detector is unavailable.",
        ),
      });
      bindSetting(this._settings, "indicator-show-when-idle", idleRow, "active", this._bindings);
      group.add(idleRow);

      const positionRow = new Adw.ComboRow({
        title: _("Position"),
        subtitle: _("Side of the top bar where the indicator appears."),
      });
      bindEnumCombo(
        this._settings,
        "indicator-position",
        INDICATOR_POSITIONS,
        [_("Left"), _("Right")],
        isIndicatorPosition,
        DEFAULT_INDICATOR_POSITION,
        positionRow,
        this._signalIds,
      );
      group.add(positionRow);

      const blinkRow = bindSpinRow(
        this._settings,
        "indicator-blink-interval-ms",
        _("Blink interval (ms)"),
        _("Milliseconds between the bright and dim phases while waiting for a touch."),
        100,
        2000,
        50,
        0,
        this._bindings,
      );
      group.add(blinkRow);

      return group;
    }

    private _buildDetectorGroup(): Adw.PreferencesGroup {
      const group = new Adw.PreferencesGroup({
        title: _("yubikey-touch-detector"),
        description: _(
          "YubiKey Action depends on yubikey-touch-detector. Install and run it in your user session so it watches GPG, U2F/FIDO, and HMAC requests and publishes five-byte events on its Unix socket. The extension only listens to that socket and never talks to the YubiKey directly.",
        ),
      });

      const dependencyRow = createTextRow(
        _("Required dependency"),
        _("yubikey-touch-detector: %s").replace("%s", DETECTOR_REPOSITORY_URL),
      );
      const projectButton = new Gtk.LinkButton({
        uri: DETECTOR_REPOSITORY_URL,
        label: _("Open project"),
        valign: Gtk.Align.CENTER,
      });
      dependencyRow.add_suffix(projectButton);
      group.add(dependencyRow);

      const statusRow = createTextRow(_("Detector socket"), "");
      const statusIcon = new Gtk.Image({ valign: Gtk.Align.CENTER });
      statusRow.add_suffix(statusIcon);
      group.add(statusRow);

      const refreshStatus = () => {
        this._statusCheck?.cancel();
        this._statusCheck = null;
        const socketPath = resolveDetectorSocketPath(
          this._settings.get_string("detector-socket-path"),
          GLib.get_user_runtime_dir(),
          GLib.get_home_dir(),
        );
        if (!isValidSocketPath(socketPath)) {
          statusRow.subtitle = _(
            "Use an absolute socket path of at most 107 bytes after expanding ~/.",
          );
          statusIcon.icon_name = "dialog-warning-symbolic";
          return;
        }
        const check = new Gio.Cancellable();
        this._statusCheck = check;
        void isSocketFile(socketPath, check).then((found) => {
          if (check.is_cancelled()) return;
          this._statusCheck = null;
          const message = found
            ? _("Socket file found at %s")
            : _(
                "Socket file not found at %s. Start yubikey-touch-detector or set a custom socket path below.",
              );
          statusRow.subtitle = message.replace("%s", () => socketPath);
          statusIcon.icon_name = found ? "emblem-ok-symbolic" : "dialog-warning-symbolic";
        });
      };
      this._signalIds.push(this._settings.connect("changed::detector-socket-path", refreshStatus));
      refreshStatus();
      this._statusIntervalId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
        if (!this._statusCheck) refreshStatus();
        return GLib.SOURCE_CONTINUE;
      });

      const socketEntry = new Adw.EntryRow({
        title: _("Custom socket path"),
        show_apply_button: true,
      });
      bindEntryWithApply(this._settings, "detector-socket-path", socketEntry, this._signalIds);
      group.add(socketEntry);

      return group;
    }

    private _buildLanguageGroup(): Adw.PreferencesGroup {
      const group = new Adw.PreferencesGroup({
        title: _("Language"),
      });

      const sorted = this._languages.toSorted((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
      const model = Gtk.StringList.new([_("Follow system"), ...sorted.map((entry) => entry.name)]);
      const row = new Adw.ComboRow({
        title: _("Display language"),
        subtitle: _("Choose an explicit language or follow the system locale."),
        model,
      });

      const currentCode = this._settings.get_string("language");
      const currentIndex = sorted.findIndex((entry) => entry.code === currentCode);
      row.selected = currentIndex >= 0 ? currentIndex + 1 : 0;

      row.connect("notify::selected", (combo: Adw.ComboRow) => {
        const nextCode = combo.selected === 0 ? "" : (sorted[combo.selected - 1]?.code ?? "");
        if (this._settings.get_string("language") !== nextCode) {
          this._settings.set_string("language", nextCode);
        }
      });
      group.add(row);
      return group;
    }
  },
);
