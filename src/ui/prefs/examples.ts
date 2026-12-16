import { gettext as _ } from "../../helpers/gettext.js";

export interface CommandExample {
  readonly title: string;
  readonly trigger: string;
  readonly command: string;
  readonly note?: string;
}

export function commandExamples(): CommandExample[] {
  return [
    {
      title: _("Desktop notification"),
      trigger: _("Any touch request"),
      command: `notify-send -u critical "YubiKey" "Touch the security key to continue ($YUBIKEY_ACTION_REASON)"`,
    },
    {
      title: _("Pause media while waiting"),
      trigger: _("Any touch request"),
      command: "playerctl pause",
    },
    {
      title: _("Resume media afterward"),
      trigger: _("Any touch finished"),
      command: "playerctl play",
      note: _(
        "Only use this if your player was paused by the start rule; playerctl play can start playback from an idle player.",
      ),
    },
    {
      title: _("Log touch requests"),
      trigger: _("Any touch request"),
      command: `mkdir -p ~/.local/state && printf '%s %s\\n' "$(date -Is)" "$YUBIKEY_ACTION_EVENT" >> ~/.local/state/yubikey-action.log`,
    },
    {
      title: _("Send a push notification with ntfy"),
      trigger: _("Any touch request"),
      command: `curl -fsS --max-time 5 -d "YubiKey touch: $YUBIKEY_ACTION_EVENT" https://ntfy.sh/your-topic`,
      note: _("Replace the topic URL before enabling."),
    },
    {
      title: _("Call a webhook on start"),
      trigger: _("Any touch request"),
      command: `curl -fsS --max-time 5 -X POST -H 'Content-Type: application/json' -d '{"state":"on"}' http://homeassistant.local:8123/api/webhook/your-webhook-id`,
      note: _("Replace the webhook URL before enabling."),
    },
    {
      title: _("Play a different sound for U2F"),
      trigger: _("U2F/FIDO touch request"),
      command: "paplay ~/sounds/u2f.oga",
      note: _(
        "Requires paplay. Disable the built-in U2F sound under Alerts to avoid overlapping sounds.",
      ),
    },
    {
      title: _("Warn when the detector disconnects"),
      trigger: _("Detector disconnected"),
      command: `notify-send -u critical "YubiKey Action" "yubikey-touch-detector disconnected"`,
    },
    {
      title: _("Run a custom script"),
      trigger: _("Any touch request"),
      command: `~/bin/on-yubikey-touch "$YUBIKEY_ACTION_EVENT" "$YUBIKEY_ACTION_TRIGGER"`,
      note: _("Create the script and make it executable first."),
    },
  ];
}
