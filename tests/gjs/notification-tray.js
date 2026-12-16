import { NotificationTray } from "../../dist/ui/notification-tray.js";

class SignalTarget {
  onDestroy = null;
  closed = null;

  connect(signal, callback) {
    if (signal !== "destroy") throw new Error(`unexpected signal: ${signal}`);
    this.onDestroy = callback;
  }

  destroy(reason) {
    if (this.closed) throw new Error("duplicate destroy");
    this.closed = reason;
    this.onDestroy();
  }
}

class LegacySource extends SignalTarget {
  last = null;

  constructor(title, iconName) {
    super();
    if (typeof title !== "string" || !iconName) throw new Error("expected positional source");
    Object.seal(this);
  }

  showNotification(notification) {
    this.last = notification;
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

class ModernSource extends SignalTarget {
  last = null;

  constructor({ title, iconName, ...extra }) {
    super();
    if (!title || !iconName || Object.keys(extra).length)
      throw new Error("expected source properties");
    Object.seal(this);
  }

  addNotification(notification) {
    this.last = notification;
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
    const first = sources[0].last;
    if (
      first.title !== content.title ||
      first.body !== content.body ||
      !first.isTransient ||
      first.urgency !== 3
    ) {
      throw new Error("incorrect native banner");
    }
    const dismiss = tray.show({ ...content, critical: false });
    if (sources.length !== 1 || sources[0].last.urgency !== 1) throw new Error("source not reused");
    first.destroy(2);
    close();
    dismiss();
    if (sources[0].last.closed !== 1) throw new Error("banner did not expire");
    tray.destroy();
    if (sources[0].closed !== 3) throw new Error("source was not closed");
  }
}
