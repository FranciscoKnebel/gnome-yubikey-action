import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk?version=4.0";

import { gettext as _ } from "../../helpers/gettext.js";
import { logError } from "../../helpers/log.js";
import { SoundPlayer, type PlaybackResult } from "../../helpers/sound-player.js";
import {
  bindDoubleSpinRow,
  bindEntryWithApply,
  bindSetting,
  createTextRow,
  unbindSettings,
  type SettingsBinding,
} from "./shared.js";

export const SoundPreferencesPage = GObject.registerClass(
  class SoundPreferencesPage extends Adw.PreferencesPage {
    declare _settings: Gio.Settings;
    declare _soundPlayer: SoundPlayer;
    declare _signalIds: number[];
    declare _bindings: SettingsBinding[];
    declare _destroyed: boolean;

    override _init(settings: Gio.Settings) {
      super._init({
        title: _("Sound"),
        icon_name: "audio-volume-high-symbolic",
      });

      this._settings = settings;
      this._signalIds = [];
      this._bindings = [];
      this._destroyed = false;
      this._soundPlayer = new SoundPlayer(settings);
      this.connect("destroy", () => this.cleanup());

      this.add(this._buildSoundGroup());
      this.add(this._buildTriggersGroup());
    }

    cleanup(): void {
      this._destroyed = true;
      for (const id of this._signalIds) this._settings.disconnect(id);
      this._signalIds.length = 0;
      unbindSettings(this._bindings);
      this._soundPlayer.destroy();
    }

    private async _playTestSound(row: Adw.ActionRow): Promise<void> {
      if (this._destroyed) return;
      row.subtitle = _("Playing test sound...");
      let result: PlaybackResult = "failed";
      try {
        result = await this._soundPlayer.play();
      } catch (error) {
        logError("failed to play test sound", error);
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
        text: this._settings.get_string("sound-file"),
        show_apply_button: true,
      });
      const applyFile = bindEntryWithApply(this._settings, "sound-file", fileRow, this._signalIds);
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
        applyFile();
        void this._playTestSound(testRow);
      });
      testRow.add_suffix(testButton);
      group.add(testRow);

      const volumeRow = bindDoubleSpinRow(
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
