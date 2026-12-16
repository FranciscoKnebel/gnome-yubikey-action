import { NotificationTray } from "../../dist/ui/notification-tray.js";

class SignalTarget {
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
  constructor(title, iconName) {
    super();
    if (typeof title !== "string" || !iconName) throw new Error("expected positional source");
  }

  showNotification(notification) {
    this.last = notification;
  }
}

class LegacyNotification extends SignalTarget {
  constructor(source, title, body) {
    super();
    if (!(source instanceof LegacySource)) throw new Error("expected positional notification");
    this.title = title;
    this.body = body;
  }
}

class ModernSource extends SignalTarget {
  constructor({ title, iconName }) {
    super();
    if (!title || !iconName) throw new Error("expected source properties");
  }

  addNotification(notification) {
    this.last = notification;
  }
}

class ModernNotification extends SignalTarget {
  constructor(props) {
    super();
    if (!(props.source instanceof ModernSource) || props.useBodyMarkup !== false) {
      throw new Error("expected plain-text notification properties");
    }
    Object.assign(this, props);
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
      (source) => sources.push(source),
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
