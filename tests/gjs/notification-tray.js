import { NotificationTray } from "../../dist/ui/notification-tray.js";

class SignalTarget {
  onDestroy = [];
  closed = null;

  connect(signal, callback) {
    if (signal !== "destroy") throw new Error(`unexpected signal: ${signal}`);
    this.onDestroy.push(callback);
  }

  destroy(reason) {
    if (this.closed) throw new Error("duplicate destroy");
    this.closed = reason;
    for (const callback of this.onDestroy) callback();
  }
}

class TestSource extends SignalTarget {
  notifications = [];

  track(notification) {
    if (this.closed) throw new Error("reused a destroyed notification source");
    this.notifications.push(notification);
    notification.connect("destroy", () => {
      this.notifications.splice(this.notifications.indexOf(notification), 1);
      if (!this.closed && !this.notifications.length) this.destroy(1);
    });
  }

  destroy(reason) {
    super.destroy(reason);
    while (this.notifications.length) this.notifications[0].destroy(reason);
  }
}

class LegacySource extends TestSource {
  constructor(title, iconName) {
    super();
    if (typeof title !== "string" || !iconName) throw new Error("expected positional source");
    Object.seal(this);
  }

  showNotification(notification) {
    this.track(notification);
  }
}

class LegacyNotification extends SignalTarget {
  #priority;
  #transient;

  constructor(source, title, body) {
    super();
    if (!(source instanceof LegacySource)) throw new Error("expected positional notification");
    this.title = title;
    this.body = body;
    Object.seal(this);
  }

  setUrgency(value) {
    this.#priority = value;
  }

  get urgency() {
    return this.#priority;
  }

  setTransient(value) {
    this.#transient = value;
  }

  get isTransient() {
    return this.#transient;
  }
}

class ModernSource extends TestSource {
  constructor({ title, iconName, ...extra }) {
    super();
    if (!title || !iconName || Object.keys(extra).length)
      throw new Error("expected source properties");
    Object.seal(this);
  }

  addNotification(notification) {
    this.track(notification);
  }
}

class ModernNotification extends SignalTarget {
  constructor({ source, title, body, urgency, isTransient, useBodyMarkup, ...extra }) {
    super();
    if (!(source instanceof ModernSource) || useBodyMarkup !== false || Object.keys(extra).length) {
      throw new Error("expected plain-text notification properties");
    }
    Object.assign(this, { title, body, urgency, isTransient });
    Object.seal(this);
  }
}

export function testNotificationTray() {
  for (const [Source, Notification] of [
    [LegacySource, LegacyNotification],
    [ModernSource, ModernNotification],
  ]) {
    const sources = [];
    const tray = new NotificationTray(
      {
        Source,
        Notification,
        Urgency: { NORMAL: 1, CRITICAL: 3 },
        NotificationDestroyedReason: { EXPIRED: 1, SOURCE_CLOSED: 3 },
      },
      { add: (source) => sources.push(source) },
    );
    const content = { title: "Test", body: "<&>", critical: true };
    const close = tray.show(content);
    const [first] = sources[0].notifications;
    if (
      first.title !== content.title ||
      first.body !== content.body ||
      !first.isTransient ||
      first.urgency !== 3
    ) {
      throw new Error("incorrect native banner");
    }
    const dismiss = tray.show({ ...content, critical: false });
    const second = sources[0].notifications[1];
    if (sources.length !== 1 || second?.urgency !== 1) throw new Error("source not reused");
    first.destroy(2);
    close();
    if (sources[0].closed || second.closed) throw new Error("closed an overlapping alert");
    dismiss();
    if (second.closed !== 1 || !sources[0].closed) throw new Error("last banner did not expire");
    const closeAgain = tray.show(content);
    if (sources.length !== 2) throw new Error("source was not recreated");
    const [third] = sources[1].notifications;
    tray.destroy();
    closeAgain();
    if (sources[1].closed !== 3 || third.closed !== 3) throw new Error("source was not closed");
  }
}
