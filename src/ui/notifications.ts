import type Gio from "gi://Gio";

import type { DetectorState, TouchReason } from "../helpers/events.js";
import { gettext as _ } from "../helpers/gettext.js";
import { logError } from "../helpers/log.js";
import { reasonLabel } from "./labels.js";

export const NOTIFICATION_REASONS = ["gpg", "u2f", "mac"] as const;

export interface NotificationContent {
  title: string;
  body: string;
  critical: boolean;
}

export function notificationContent(
  settings: Gio.Settings,
  reason: TouchReason,
): NotificationContent {
  const format = (template: string) =>
    template.replace(/\{(reason|event|trigger)\}/g, (token) => {
      if (token === "{reason}") return reasonLabel(reason);
      if (token === "{event}") return `${reason.toUpperCase()}_1`;
      return `${reason}-start`;
    });
  return {
    title: format(settings.get_string("notification-title").trim() || _("YubiKey Action")),
    body: format(
      settings.get_string("notification-body").trim() ||
        _("Touch your YubiKey to continue ({reason})."),
    ),
    critical: settings.get_boolean("notification-critical"),
  };
}

type ShowNotification = (content: NotificationContent) => () => void;

export class TouchNotifications {
  private readonly _open = new Map<TouchReason, () => void>();
  private readonly _settings: Gio.Settings;
  private readonly _show: ShowNotification;
  private readonly _signalIds: number[];

  constructor(settings: Gio.Settings, show: ShowNotification) {
    this._settings = settings;
    this._show = show;
    this._signalIds = [
      "notification-enabled",
      ...NOTIFICATION_REASONS.map((reason) => `notification-on-${reason}`),
    ].map((key) =>
      settings.connect(`changed::${key}`, () => {
        for (const reason of this._open.keys()) {
          if (!this._enabled(reason)) this._close(reason);
        }
      }),
    );
  }

  private _enabled(reason: TouchReason): boolean {
    return (
      this._settings.get_boolean("notification-enabled") &&
      this._settings.get_boolean(`notification-on-${reason}`)
    );
  }

  private _close(reason: TouchReason): void {
    const close = this._open.get(reason);
    this._open.delete(reason);
    close?.();
  }

  update(previous: DetectorState, current: DetectorState): void {
    for (const reason of NOTIFICATION_REASONS) {
      if (!current.connected || !current.activeReasons.has(reason)) {
        this._close(reason);
      } else if (!previous.activeReasons.has(reason) && this._enabled(reason)) {
        try {
          this._open.set(reason, this._show(notificationContent(this._settings, reason)));
        } catch (error) {
          logError("failed to show touch notification", error);
        }
      }
    }
  }

  destroy(): void {
    for (const id of this._signalIds) this._settings.disconnect(id);
    for (const reason of this._open.keys()) this._close(reason);
  }
}
