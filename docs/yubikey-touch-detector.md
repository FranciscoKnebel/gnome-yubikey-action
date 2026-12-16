# yubikey-touch-detector dependency

`gnome-yubikey-action` is a consumer of [yubikey-touch-detector](https://github.com/max-baz/yubikey-touch-detector). It does not detect YubiKey touches on its own. Without the detector running, the extension shows a warning indicator and does not emit sound or command actions.

## What the extension needs

- The detector running in the same user session as GNOME Shell.
- Its Unix socket present at `$XDG_RUNTIME_DIR/yubikey-touch-detector.socket` (configurable in **General > Custom socket path**).
- The detector publishing its five-byte events: `GPG_1`, `GPG_0`, `U2F_1`, `U2F_0`, `MAC_1`, `MAC_0`.

## Fedora 45 installation notes

The upstream `1.15.0` prebuilt Linux binary is linked against `libgpgme.so.11`. Fedora 45 ships `libgpgme.so.45`, so the prebuilt asset fails to start with a missing shared library error. Build the detector from source instead.

```bash
sudo dnf install -y gcc golang gpgme-devel libassuan-devel libgpg-error-devel pkgconf-pkg-config
git clone --depth 1 --branch 1.15.0 https://github.com/max-baz/yubikey-touch-detector.git /tmp/yubikey-touch-detector
cd /tmp/yubikey-touch-detector
go build -o "$HOME/.local/bin/yubikey-touch-detector" .
```

Verify the binary links against the system library:

```bash
ldd "$HOME/.local/bin/yubikey-touch-detector" | grep gpgme
```

If you prefer not to install development packages system-wide, you can download the matching `gpgme-devel`, `libassuan-devel`, and `libgpg-error-devel` RPMs with `dnf download`, extract them under a temporary prefix, and point `PKG_CONFIG_PATH`, `CGO_CFLAGS`, and `CGO_LDFLAGS` at that prefix while running `go build`.

Alternatively, on Arch Linux the package is available from the repositories:

```bash
sudo pacman -S yubikey-touch-detector
```

## systemd user units

The extension expects the detector socket to exist when it runs. Create user units under `~/.config/systemd/user/`.

`yubikey-touch-detector.socket`:

```ini
[Unit]
Description=Unix socket activation for YubiKey touch detector service

[Socket]
ListenStream=%t/yubikey-touch-detector.socket
RemoveOnStop=yes

[Install]
WantedBy=sockets.target
```

`yubikey-touch-detector.service`:

```ini
[Unit]
Description=Detects when your YubiKey is waiting for a touch
Requires=yubikey-touch-detector.socket

[Service]
ExecStart=%h/.local/bin/yubikey-touch-detector
EnvironmentFile=-%E/yubikey-touch-detector/service.conf

[Install]
Also=yubikey-touch-detector.socket
WantedBy=default.target
```

Enable and start it:

```bash
systemctl --user daemon-reload
systemctl --user enable --now yubikey-touch-detector.service
```

The upstream project also supports `--notify`, `--stdout`, `--dbus`, and a service configuration file at `~/.config/yubikey-touch-detector/service.conf`. Those features are not required by this extension.

## Verifying the detector

Check that the socket exists:

```bash
ls -l "$XDG_RUNTIME_DIR/yubikey-touch-detector.socket"
```

Check service state and logs:

```bash
systemctl --user status yubikey-touch-detector.service yubikey-touch-detector.socket
journalctl --user -u yubikey-touch-detector.service -f
```

Trigger a touch request, for example with `git commit -S` on a repository that uses a FIDO SSH key, or with a GPG secret key stored on a smartcard. In the extension's **General** page the **Detector socket** row should show **Socket file found** (refreshed every two seconds while preferences are open), and the top-bar indicator should blink while the key waits for a touch. A stale socket file can still show as found; the indicator warning state reflects whether the connection is actually alive.

If the detector is unavailable, check the GNOME Shell log for the extension prefix:

```bash
journalctl --user -f | grep gnome-yubikey-action
```

## Protocol reference

The detector sends fixed five-byte ASCII strings over its Unix socket:

```text
GPG_1   GPG_0   U2F_1   U2F_0   MAC_1   MAC_0
```

`_1` means an operation started waiting for a touch. `_0` means it stopped waiting (touched, cancelled, or timed out). The extension tracks these independently per reason (`gpg`, `u2f`, `mac`) so overlapping operations keep the indicator active until all reasons finish.

Upstream project and documentation: https://github.com/max-baz/yubikey-touch-detector
