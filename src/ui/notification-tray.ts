import type * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";

import { gettext as _ } from "../helpers/gettext.js";
import type { NotificationContent } from "./notifications.js";

interface TrayApi {
  createSource(title: string, iconName: string): MessageTray.Source;
  publish(
    source: MessageTray.Source,
    content: NotificationContent,
    onDestroy: () => void,
  ): MessageTray.Notification;
}

function selectApi(tray: typeof MessageTray): TrayApi {
  const { Source, Notification, Urgency } = tray;
  if (typeof Source.prototype.addNotification === "function") {
    return {
      createSource: (title, iconName) => new Source({ title, iconName }),
      publish(source, { title, body, critical }, onDestroy) {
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
  }

  // Shell 45 uses positional constructors and showNotification.
  return {
    // @ts-expect-error The installed Shell types only describe the modern API.
    createSource: (title, iconName) => new Source(title, iconName),
    publish(source, { title, body, critical }, onDestroy) {
      // @ts-expect-error Shell 45 positional constructor.
      const notification = new Notification(source, title, body);
      notification.urgency = critical ? Urgency.CRITICAL : Urgency.NORMAL;
      notification.isTransient = true;
      notification.connect("destroy", onDestroy);
      // @ts-expect-error Shell 45 source method.
      source.showNotification(notification);
      return notification;
    },
  };
}

export class NotificationTray {
  private _source: MessageTray.Source | null = null;
  private readonly _api: TrayApi;
  private readonly _add: (source: MessageTray.Source) => void;
  private readonly _reasons: typeof MessageTray.NotificationDestroyedReason;

  constructor(tray: typeof MessageTray, add: (source: MessageTray.Source) => void) {
    this._api = selectApi(tray);
    this._add = add;
    this._reasons = tray.NotificationDestroyedReason;
  }

  private _getSource(): MessageTray.Source {
    if (this._source) return this._source;
    const source = this._api.createSource(_("YubiKey Action"), "dialog-password-symbolic");
    source.connect("destroy", () => {
      this._source = null;
    });
    this._source = source;
    this._add(source);
    return source;
  }

  show(content: NotificationContent): () => void {
    let active = true;
    const notification = this._api.publish(this._getSource(), content, () => {
      active = false;
    });
    return () => {
      if (active) notification.destroy(this._reasons.EXPIRED);
    };
  }

  destroy(): void {
    this._source?.destroy(this._reasons.SOURCE_CLOSED);
  }
}
