import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";

import { gettext as _ } from "../helpers/gettext.js";
import type { NotificationContent } from "./notifications.js";

export class NotificationTray {
  private _source: MessageTray.Source | null = null;

  private _getSource(): MessageTray.Source {
    if (this._source) return this._source;
    const title = _("YubiKey Action");
    const iconName = "dialog-password-symbolic";
    const source =
      typeof MessageTray.Source.prototype.addNotification === "function"
        ? new MessageTray.Source({ title, iconName })
        : // @ts-expect-error Shell 45 uses positional arguments.
          new MessageTray.Source(title, iconName);
    source.connect("destroy", () => {
      this._source = null;
    });
    this._source = source;
    Main.messageTray.add(source);
    return source;
  }

  show({ title, body, critical }: NotificationContent): () => void {
    const source = this._getSource();
    const urgency = critical ? MessageTray.Urgency.CRITICAL : MessageTray.Urgency.NORMAL;
    const notification =
      typeof source.addNotification === "function"
        ? new MessageTray.Notification({
            source,
            title,
            body,
            urgency,
            isTransient: true,
            useBodyMarkup: false,
          })
        : // @ts-expect-error Shell 45 uses positional arguments and plain text by default.
          new MessageTray.Notification(source, title, body);
    let active = true;
    notification.connect("destroy", () => {
      active = false;
    });
    if ("showNotification" in source && typeof source.showNotification === "function") {
      notification.urgency = urgency;
      notification.isTransient = true;
      source.showNotification(notification);
    } else {
      source.addNotification(notification);
    }
    return () => {
      if (active) notification.destroy(MessageTray.NotificationDestroyedReason.EXPIRED);
    };
  }

  destroy(): void {
    this._source?.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
  }
}
