import type * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";

import { gettext as _ } from "../helpers/gettext.js";
import type { NotificationContent } from "./notifications.js";

interface Banner {
  connect(signal: "destroy", callback: () => void): void;
  destroy(reason: number): void;
}

interface LegacyBanner extends Banner {
  setUrgency(value: number): void;
  setTransient(value: boolean): void;
}

interface LegacyTray {
  Source: new (
    title: string,
    iconName: string,
  ) => MessageTray.Source & {
    showNotification(notification: LegacyBanner): void;
  };
  Notification: new (source: MessageTray.Source, title: string, body: string) => LegacyBanner;
  Urgency: typeof MessageTray.Urgency;
  NotificationDestroyedReason: typeof MessageTray.NotificationDestroyedReason;
}

interface Channel {
  source: MessageTray.Source;
  publish(content: NotificationContent, onDestroy: () => void): Banner;
}

type OpenChannel = (title: string, iconName: string) => Channel;

function modernChannel({ Source, Notification, Urgency }: typeof MessageTray): OpenChannel {
  return (sourceTitle, iconName) => {
    const source = new Source({ title: sourceTitle, iconName });
    return {
      source,
      publish({ title, body, critical }, onDestroy) {
        const notification = new Notification({
          source,
          title,
          body,
          urgency: critical ? Urgency.CRITICAL : Urgency.NORMAL,
          isTransient: true,
          useBodyMarkup: false,
        });
        notification.connect("destroy", onDestroy);
        source.addNotification(notification);
        return notification;
      },
    };
  };
}

function legacyChannel({ Source, Notification, Urgency }: LegacyTray): OpenChannel {
  return (sourceTitle, iconName) => {
    const source = new Source(sourceTitle, iconName);
    return {
      source,
      publish({ title, body, critical }, onDestroy) {
        const notification = new Notification(source, title, body);
        notification.setUrgency(critical ? Urgency.CRITICAL : Urgency.NORMAL);
        notification.setTransient(true);
        notification.connect("destroy", onDestroy);
        source.showNotification(notification);
        return notification;
      },
    };
  };
}

function isLegacy(tray: typeof MessageTray | LegacyTray): tray is LegacyTray {
  return typeof tray.Source.prototype.addNotification !== "function";
}

export class NotificationTray {
  private _channel: Channel | null = null;
  private readonly _open: OpenChannel;
  private readonly _add: (source: MessageTray.Source) => void;
  private readonly _reasons: typeof MessageTray.NotificationDestroyedReason;

  constructor(tray: typeof MessageTray | LegacyTray, add: (source: MessageTray.Source) => void) {
    this._open = isLegacy(tray) ? legacyChannel(tray) : modernChannel(tray);
    this._add = add;
    this._reasons = tray.NotificationDestroyedReason;
  }

  private _getChannel(): Channel {
    if (this._channel) return this._channel;
    const channel = this._open(_("YubiKey Action"), "dialog-password-symbolic");
    channel.source.connect("destroy", () => {
      this._channel = null;
    });
    this._channel = channel;
    this._add(channel.source);
    return channel;
  }

  show(content: NotificationContent): () => void {
    let active = true;
    const notification = this._getChannel().publish(content, () => {
      active = false;
    });
    return () => {
      if (active) notification.destroy(this._reasons.EXPIRED);
    };
  }

  destroy(): void {
    this._channel?.source.destroy(this._reasons.SOURCE_CLOSED);
  }
}
