import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { TOUCH_START_EVENTS } from "../../helpers/events.js";
import { gettext as _ } from "../../helpers/gettext.js";
import { logError } from "../../helpers/log.js";
import { SoundPlayer, type PlaybackResult } from "../../helpers/sound-player.js";
import { reasonLabel } from "../labels.js";
import { notificationContent } from "../notifications.js";
import {
  bindSpinRow,
  bindEntryWithApply,
  bindSetting,
  createTextRow,
  unbindSettings,
  type SettingsBinding,
} from "./shared.js";

export const AlertsPreferencesPage = GObject.registerClass(
  class AlertsPreferencesPage extends Adw.PreferencesPage {
    declare _settings: Gio.Settings;
    declare _soundPlayer: SoundPlayer;
    declare _signalIds: number[];
    declare _bindings: SettingsBinding[];
    declare _destroyed: boolean;
    declare _chooser: Gio.Cancellable;

    override _init(settings: Gio.Settings) {
      super._init({
        title: _("Alerts"),
        icon_name: "preferences-system-notifications-symbolic",
      });

      this._settings = settings;
      this._signalIds = [];
      this._bindings = [];
      this._destroyed = false;
      this._chooser = new Gio.Cancellable();
      this._soundPlayer = new SoundPlayer(settings);
      this.connect("destroy", () => this.cleanup());

      this.add(this._buildNotificationsGroup());
      this.add(this._buildSoundGroup());
      this.add(this._buildTriggersGroup());
    }

    cleanup(): void {
      this._destroyed = true;
      this._chooser.cancel();
      for (const id of this._signalIds) this._settings.disconnect(id);
      this._signalIds.length = 0;
      unbindSettings(this._bindings);
      this._soundPlayer.destroy();
    }

    private _buildNotificationsGroup(): Adw.PreferencesGroup {
      const group = new Adw.PreferencesGroup({
        title: _("Desktop notifications"),
        description: _(
          "Notifications and sound work independently. A notification closes when the touch request ends.",
        ),
      });
      const enabled = new Adw.SwitchRow({ title: _("Show desktop notifications") });
      bindSetting(this._settings, "notification-enabled", enabled, "active", this._bindings);
      group.add(enabled);

      const critical = new Adw.SwitchRow({
        title: _("Critical priority"),
        subtitle: _("Show even when Do Not Disturb is on."),
      });
      bindSetting(this._settings, "notification-critical", critical, "active", this._bindings);
      group.add(critical);

      const triggers = new Adw.ExpanderRow({ title: _("Notify for") });
      for (const { reason } of TOUCH_START_EVENTS) {
        const row = new Adw.SwitchRow({ title: reasonLabel(reason) });
        bindSetting(this._settings, `notification-on-${reason}`, row, "active", this._bindings);
        triggers.add_row(row);
      }
      group.add(triggers);

      const title = new Adw.EntryRow({ title: _("Notification title") });
      const body = new Adw.EntryRow({ title: _("Notification message") });
      bindSetting(this._settings, "notification-title", title, "text", this._bindings);
      bindSetting(this._settings, "notification-body", body, "text", this._bindings);
      group.add(title);
      group.add(body);
      group.add(
        createTextRow(
          _("Available fields"),
          _(
            "Use {reason}, {event} or {trigger} in either field. Leave a field empty for its default.",
          ),
        ),
      );

      const sample = new Adw.ComboRow({
        title: _("Preview request"),
        model: Gtk.StringList.new(TOUCH_START_EVENTS.map(({ reason }) => reasonLabel(reason))),
      });
      const preview = createTextRow("", "");
      const refresh = () => {
        const event = TOUCH_START_EVENTS[sample.selected];
        if (!event) return;
        const content = notificationContent(this._settings, event);
        preview.title = content.title;
        preview.subtitle = content.body;
      };
      sample.connect("notify::selected", refresh);
      for (const key of ["notification-title", "notification-body"]) {
        this._signalIds.push(this._settings.connect(`changed::${key}`, refresh));
      }
      refresh();
      group.add(sample);
      group.add(preview);
      return group;
    }

    private _chooseSound(row: Adw.EntryRow, apply: () => boolean): void {
      const root = this.get_root();
      if (!(root instanceof Gtk.Window)) return;
      const filter = new Gtk.FileFilter({ name: _("Audio files") });
      filter.add_mime_type("audio/*");
      const filters = new Gio.ListStore({ item_type: Gtk.FileFilter.$gtype });
      filters.append(filter);
      const dialog = new Gtk.FileDialog({
        title: _("Choose sound file"),
        filters,
        default_filter: filter,
      });
      dialog.open(root, this._chooser, (_source, result) => {
        try {
          const path = dialog.open_finish(result).get_path();
          if (!path || this._destroyed) return;
          row.text = path;
          apply();
        } catch {
          // Dismissing the chooser keeps the previous selection.
        }
      });
    }

    private async _playTestSound(row: Adw.ActionRow, button: Gtk.Button): Promise<void> {
      if (this._destroyed || !button.sensitive) return;
      button.sensitive = false;
      row.subtitle = _("Playing test sound...");
      let result: PlaybackResult = "failed";
      try {
        result = await this._soundPlayer.play();
      } catch (error) {
        logError("failed to play test sound", error);
      } finally {
        if (!this._destroyed) button.sensitive = true;
      }
      if (this._destroyed) return;
      switch (result) {
        case "amplified":
          row.subtitle = _("Test sound played.");
          break;
        case "original":
          row.subtitle = _("Played the original file without amplification.");
          break;
        case "bell":
          row.subtitle = _("Played the fallback bell. Check the sound file and players.");
          break;
        case "timeout":
          row.subtitle = _("Playback timed out. Try a shorter sound or check the audio player.");
          break;
        case "failed":
          row.subtitle = _("Could not play the test sound. Check the file path and the journal.");
      }
    }

    private _buildSoundGroup(): Adw.PreferencesGroup {
      const group = new Adw.PreferencesGroup({
        title: _("Alert sound"),
        description: _(
          "Play an audio cue when yubikey-touch-detector reports that a touch is required. The extension tries paplay, pw-play, and canberra-gtk-play in that order, and falls back to the canberra bell when the configured file is unavailable. ffmpeg builds a cached amplified WAV when volume gain is above 1.0.",
        ),
      });

      const enabledRow = new Adw.SwitchRow({
        title: _("Enable sound alert"),
        subtitle: _("Play the configured sound when a supported touch request starts."),
      });
      bindSetting(this._settings, "sound-enabled", enabledRow, "active", this._bindings);
      group.add(enabledRow);

      const fileRow = new Adw.EntryRow({
        title: _("Sound file"),
        show_apply_button: true,
      });
      const applyFile = bindEntryWithApply(this._settings, "sound-file", fileRow, this._signalIds);
      const browse = new Gtk.Button({
        icon_name: "folder-open-symbolic",
        tooltip_text: _("Choose sound file"),
        valign: Gtk.Align.CENTER,
      });
      browse.add_css_class("flat");
      browse.connect("clicked", () => this._chooseSound(fileRow, applyFile));
      fileRow.add_suffix(browse);
      const reset = new Gtk.Button({
        icon_name: "edit-undo-symbolic",
        tooltip_text: _("Restore default sound"),
        valign: Gtk.Align.CENTER,
      });
      reset.add_css_class("flat");
      reset.connect("clicked", () => {
        this._settings.reset("sound-file");
        fileRow.text = this._settings.get_string("sound-file");
      });
      fileRow.add_suffix(reset);
      group.add(fileRow);

      const testRow = createTextRow(
        _("Test sound"),
        _("Play the configured file with its current volume."),
      );
      const testButton = new Gtk.Button({
        label: _("Play"),
        valign: Gtk.Align.CENTER,
      });
      testButton.connect("clicked", () => {
        if (!applyFile()) {
          testRow.subtitle = _("Could not save the sound file path. No sound was played.");
          return;
        }
        void this._playTestSound(testRow, testButton);
      });
      testRow.add_suffix(testButton);
      group.add(testRow);

      const volumeRow = bindSpinRow(
        this._settings,
        "sound-volume",
        _("Volume gain"),
        _("Linear gain applied through ffmpeg: 1.0 plays the file unchanged, 5.0 is about +14 dB."),
        1.0,
        10.0,
        0.5,
        1,
        this._bindings,
      );
      group.add(volumeRow);

      return group;
    }

    private _buildTriggersGroup(): Adw.PreferencesGroup {
      const group = new Adw.PreferencesGroup({
        title: _("Play alert for"),
        description: _(
          "Select which touch request start events play the built-in sound. Finish events never play the sound; use a custom command for those.",
        ),
      });

      const gpgRow = new Adw.SwitchRow({
        title: _("GPG requests"),
        subtitle: _("GPG_1 events from GnuPG, Git signing, and pinentry flows."),
      });
      bindSetting(this._settings, "sound-on-gpg", gpgRow, "active", this._bindings);
      group.add(gpgRow);

      const u2fRow = new Adw.SwitchRow({
        title: _("U2F/FIDO requests"),
        subtitle: _("U2F_1 events from FIDO security keys, including SSH ed25519-sk and WebAuthn."),
      });
      bindSetting(this._settings, "sound-on-u2f", u2fRow, "active", this._bindings);
      group.add(u2fRow);

      const macRow = new Adw.SwitchRow({
        title: _("HMAC requests"),
        subtitle: _("MAC_1 events from HMAC-secret operations."),
      });
      bindSetting(this._settings, "sound-on-mac", macRow, "active", this._bindings);
      group.add(macRow);

      return group;
    }
  },
);
