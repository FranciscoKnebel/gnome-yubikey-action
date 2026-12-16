import type { TouchReason, TriggerId } from "../helpers/events.js";
import { gettext as _ } from "../helpers/gettext.js";

export function triggerLabel(trigger: TriggerId): string {
  switch (trigger) {
    case "gpg-start":
      return _("GPG touch request");
    case "gpg-stop":
      return _("GPG touch finished");
    case "u2f-start":
      return _("U2F/FIDO touch request");
    case "u2f-stop":
      return _("U2F/FIDO touch finished");
    case "mac-start":
      return _("HMAC touch request");
    case "mac-stop":
      return _("HMAC touch finished");
    case "any-start":
      return _("Any touch request");
    case "any-stop":
      return _("Any touch finished");
    case "detector-connected":
      return _("Detector connected");
    case "detector-disconnected":
      return _("Detector disconnected");
    default:
      return trigger;
  }
}

export function reasonLabel(reason: TouchReason): string {
  switch (reason) {
    case "gpg":
      return _("GPG");
    case "u2f":
      return _("U2F");
    case "mac":
      return _("HMAC");
    default:
      return reason;
  }
}

export function formatReasons(reasons: ReadonlySet<TouchReason>): string {
  const ordered: TouchReason[] = ["gpg", "u2f", "mac"];
  return ordered
    .filter((reason) => reasons.has(reason))
    .map((reason) => reasonLabel(reason))
    .join(", ");
}
