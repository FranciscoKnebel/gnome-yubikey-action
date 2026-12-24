import Gio from "gi://Gio";
import GLib from "gi://GLib";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";

import { until } from "../gjs/until.js";

const uuid = "gnome-yubikey-action@franciscoknebel.com";
const indicator = () => Main.panel.statusArea[uuid];
const source = () => Main.messageTray.getSources().find((item) => item.title === "YubiKey Action");

export async function run() {
  await until(
    () => indicator()?.accessible_name === "YubiKey Action: detector unavailable",
    "missing initial warning indicator",
  );
  const extension = Main.extensionManager.lookup(uuid).stateObj;
  const settings = extension.getSettings();
  const path = GLib.build_filenamev([GLib.get_user_runtime_dir(), "test.sock"]);
  const server = new Gio.SocketService();
  let peer;
  server.connect("incoming", (_service, connection) => {
    peer = connection;
    return true;
  });
  server.add_address(
    new Gio.UnixSocketAddress({ path }),
    Gio.SocketType.STREAM,
    Gio.SocketProtocol.DEFAULT,
    null,
  );
  const send = (event) => peer.get_output_stream().write_all(new TextEncoder().encode(event), null);
  try {
    extension.disable();
    settings.set_string("detector-socket-path", path);
    settings.set_string("language", "en");
    settings.set_boolean("sound-enabled", false);
    settings.set_boolean("notification-enabled", true);
    settings.set_boolean("notification-critical", true);
    settings.set_string("notification-title", "<{reason}> & {event}");
    settings.set_boolean("indicator-show-when-idle", false);
    settings.set_int("indicator-blink-interval-ms", 100);
    extension.enable();
    // Change language before the first asynchronous catalog read completes.
    settings.set_string("language", "pt_BR");
    await until(
      () =>
        peer && indicator()?.accessible_name === "YubiKey Action: pronto" && !indicator().visible,
      "initial language change lost or idle indicator visible",
    );
    send("GPG_1MAC_1");
    await until(() => source()?.count === 2 && indicator()?.visible, "overlapping requests lost");
    const original = source();
    const [first] = original.notifications;
    if (
      first.title !== "<GPG> & GPG_1" ||
      first.body !== "Toque na sua YubiKey para continuar (GPG)." ||
      first.useBodyMarkup ||
      !first.isTransient ||
      first.sound ||
      first.urgency !== MessageTray.Urgency.CRITICAL
    ) {
      throw new Error("incorrect native notification properties");
    }
    const icon = indicator().get_first_child();
    await until(() => icon.opacity < 255, "indicator did not blink");
    const previous = indicator();
    settings.set_string("indicator-position", "left");
    await until(
      () =>
        indicator() &&
        indicator() !== previous &&
        indicator().accessible_name === "YubiKey Action: toque necessário",
      "remount lost touch state",
    );
    send("GPG_0");
    await until(
      () => source()?.count === 1 && source().notifications[0].title === "<HMAC> & MAC_1",
      "closing GPG affected HMAC",
    );
    send("MAC_0");
    await until(
      () => !source() && !indicator().visible && indicator().get_first_child().opacity === 255,
      "last stop left a notification or a blinking indicator",
    );
    send("U2F_1");
    await until(
      () => source()?.count === 1 && source() !== original,
      "notification source was not recreated",
    );
    peer.close(null);
    await until(
      () => !source() && indicator()?.accessible_name === "YubiKey Action: detector indisponível",
      "disconnect did not dismiss alerts and show warning",
    );
    extension.disable();
    if (indicator() || source()) throw new Error("disable left shell UI behind");
    print("Shell integration test passed");
  } finally {
    server.stop();
    server.close();
    peer?.close(null);
  }
}
