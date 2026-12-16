import type Gio from "gi://Gio";

import {
  TOUCH_START_EVENTS,
  type DetectorState,
  type TouchReason,
  type TouchStartEvent,
} from "../helpers/events.js";
import { gettext as _ } from "../helpers/gettext.js";
import { logError } from "../helpers/log.js";
import { reasonLabel } from "./labels.js";

export interface NotificationContent {
  title: string;
  body: string;
  critical: boolean;
}

export function notificationContent(
  settings: Gio.Settings,
  event: TouchStartEvent,
): NotificationContent {
  const format = (template: string) =>
    template.replace(/\{(reason|event|trigger)\}/g, (token) => {
      if (token === "{reason}") return reasonLabel(event.reason);
      if (token === "{event}") return event.code;
      return event.trigger;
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
      ...TOUCH_START_EVENTS.map(({ reason }) => `notification-on-${reason}`),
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
    for (const event of TOUCH_START_EVENTS) {
      const { reason } = event;
      if (!current.connected || !current.activeReasons.has(reason)) {
        this._close(reason);
      } else if (!previous.activeReasons.has(reason) && this._enabled(reason)) {
        try {
          this._open.set(reason, this._show(notificationContent(this._settings, event)));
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
