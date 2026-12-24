# gnome-yubikey-action

GNOME Shell extension that reacts to `yubikey-touch-detector` touch requests with optional desktop notifications, a configurable alert sound, custom shell commands, and a blinking top-bar indicator.

The standalone `yubikey-touch-sound` script that played a sound from a systemd user service can be replaced by this extension. The `yubikey-touch-detector` dependency itself is still required.

## Features

- Listens to the `yubikey-touch-detector` Unix socket for GPG, U2F/FIDO, and HMAC touch events.
- Plays a configurable alert sound on touch request starts.
- Shows optional native GNOME notifications with custom text, priority and independent GPG, U2F and HMAC filters.
- Amplifies quiet sound files with `ffmpeg` and caches the result, with a linear volume gain up to `10.0`.
- Falls back across `paplay`, `pw-play`, and `canberra-gtk-play` automatically, and uses the canberra bell when the configured file is unavailable.
- Runs arbitrary custom shell commands on touch starts, touch finishes, and detector connection changes.
- Shows a top-bar indicator that blinks while a touch is required, changes color per state, and exposes a status menu.
- Provides detailed libadwaita preferences with three pages: **General**, **Alerts**, and **Commands**.
- Ships with English and Brazilian Portuguese translations.

## Dependency: yubikey-touch-detector

This extension does **not** talk to the YubiKey directly. It depends on [yubikey-touch-detector](https://github.com/max-baz/yubikey-touch-detector) running in the user session and publishing events on its Unix socket.

Default socket path:

```text
$XDG_RUNTIME_DIR/yubikey-touch-detector.socket
```

The socket path can be overridden with the `detector-socket-path` setting in **General**. The extension logs to the GNOME Shell journal and shows a warning icon in the top bar when it cannot connect to the detector.

`yubikey-touch-detector` emits fixed five-byte events:

| Event   | Meaning                                     |
| ------- | ------------------------------------------- |
| `GPG_1` | A GPG operation started waiting for a touch |
| `GPG_0` | A GPG operation stopped waiting for a touch |
| `U2F_1` | A U2F/FIDO operation started waiting        |
| `U2F_0` | A U2F/FIDO operation stopped waiting        |
| `MAC_1` | An HMAC operation started waiting           |
| `MAC_0` | An HMAC operation stopped waiting           |

The extension shows the detector status and actual resolved socket path in **General**. See [docs/yubikey-touch-detector.md](docs/yubikey-touch-detector.md) for installation and verification instructions, including a Fedora 45 build workaround for the prebuilt binary's `libgpgme.so.11` dependency.

## Requirements

- GNOME Shell 45 to 51
- `yubikey-touch-detector` in the user session
- Custom commands: `/bin/sh`, `setsid` (util-linux) and `/bin/kill` to manage command process groups.
- Runtime audio: `ffmpeg` for sound amplification when volume gain is greater than `1.0` (optional; without it the original file is played) and one of `paplay`, `pw-play`, or `canberra-gtk-play` to play audio. Fedora package names are `pulseaudio-utils`, `pipewire-utils`, and `libcanberra-gtk3`; use your distribution equivalents elsewhere.
- Building and testing: Node.js 22 or newer, `glib-compile-schemas` (from `glib2` / `libglib2.0-bin`), `msgfmt` from `gettext`, `python3`, and `zip`.
- Optional development tools: `gjs` for `npm run test:gjs` / `npm run check:all`; `gnome-extensions` CLI (bundled with GNOME Shell) for installing and enabling the extension; GTK 4 and libadwaita GIR bindings plus `xvfb` for the preferences smoke test (`gir1.2-gtk-4.0`, `gir1.2-adw-1` on Debian/Ubuntu).

## Installation

### From source

```bash
git clone https://github.com/FranciscoKnebel/gnome-yubikey-action.git
cd gnome-yubikey-action
npm ci
npm run install:local
gnome-extensions enable gnome-yubikey-action@franciscoknebel.com
```

If GNOME Shell does not list the new extension immediately, log out and log back in or restart the session. Open preferences with:

```bash
gnome-extensions prefs gnome-yubikey-action@franciscoknebel.com
```

### From a release zip

```bash
gnome-extensions install --force gnome-yubikey-action@franciscoknebel.com.shell-extension.zip
gnome-extensions enable gnome-yubikey-action@franciscoknebel.com
```

## How it works

1. The extension connects to the `yubikey-touch-detector` Unix socket and reassembles fixed five-byte events, even when bytes arrive in arbitrary chunks.
2. It tracks which touch reasons are active. The top-bar indicator blinks while at least one reason is active and returns to steady when all active operations finish.
3. On `GPG_1`, `U2F_1`, and `MAC_1` events it optionally plays the configured alert sound and runs every matching custom command rule.
4. On `GPG_0`, `U2F_0`, and `MAC_0` events it clears that reason and runs matching finish commands.
5. On socket connection and disconnection it emits synthetic `detector-connected` and `detector-disconnected` triggers for commands and updates the indicator warning state.
6. If the socket disappears, the client retries silently every second and never blocks the GNOME Shell main loop.

## Configuration

Open the preferences window from the indicator menu (**Preferences**) or with:

```bash
gnome-extensions prefs gnome-yubikey-action@franciscoknebel.com
```

### General page

- **Show indicator**: enable or hide the top-bar indicator.
- **Show when idle**: keep the indicator visible while no touch is requested. When off, it appears only while a touch is required or the detector is unavailable.
- **Position**: left or right side of the top bar.
- **Blink interval (ms)**: 100 to 2000 ms between bright and dim phases.
- **Required dependency**: dependency note with the upstream repository URL.
- **Detector socket**: checks whether the path points to a Unix socket without opening a connection. The top-bar indicator shows whether the detector is connected.
- **Custom socket path**: leave empty for the default. Use an absolute path of at most 107 UTF-8 bytes after expanding `~/`. Invalid paths stop connection attempts until corrected.
- **Display language**: follow the system locale or choose an explicit bundled language.

### Alerts page

**Desktop notifications** and **Alert sound** have separate switches and filters. Enable either, both, or neither. By default, sound is on and notifications are off. The indicator and custom commands work independently of both switches.

#### Desktop notifications

- **Show desktop notifications**: show one native GNOME notification per pending touch reason. It closes when the request ends, the detector disconnects, the reason is disabled or the extension stops. GNOME may hide normal banners earlier.
- **Critical priority**: request a critical banner even in Do Not Disturb mode. Normal priority is the default.
- **Notify for**: choose GPG, U2F or HMAC independently of the audio filters.
- **Notification title** and **Notification message**: enter plain text or leave either field empty for its translated default. **Preview request** shows the result for a sample request without sending a notification.

For example, use `YubiKey: {reason}` as the title and `Touch the key to continue ({event}, {trigger}).` as the message. A GPG request replaces the fields with `GPG`, `GPG_1` and `gpg-start`. Unknown fields stay literal. Changes to text and priority apply to the next request.

#### Alert sound

- **Enable sound alert**: master switch for the built-in alert sound.
- **Sound file**: choose a local audio file with the folder button or enter an absolute or `~/` path. The reset button restores `/usr/share/sounds/freedesktop/stereo/message-new-instant.oga`. The notification banner adds no second sound.
- **Test sound** applies the pending sound file path and reports amplified playback, original playback, the fallback bell, a timeout, or failure. If GSettings rejects the path, preferences restore the saved value and skip playback. You can test a sound even when automatic alerts are disabled.
- **Volume gain**: linear gain from `1.0` to `10.0`; `5.0` is about `+14 dB`.
- **Play alert for**: independently enable GPG, U2F/FIDO, and HMAC start events.

Playback prepares audio on demand. When gain exceeds `1.0`, `ffmpeg` writes an amplified WAV into `$XDG_CACHE_HOME/gnome-yubikey-action/sound/` (usually `~/.cache/gnome-yubikey-action/sound/`). The key includes the cache format version, source path hash, gain, modification time and size. The extension regenerates older entries on demand. After generating a WAV the extension keeps it and up to 15 other recent entries. Opening preferences or changing gain does not start a conversion.

The converter accepts only the `file` input protocol. If `ffmpeg` is missing, fails or produces no audio samples, the extension logs a warning and plays the original file.

Choose a short alert sound. If a player runs for 10 seconds, the extension stops it and skips further playback for that request. If the file is unavailable or all file players return errors, it tries `canberra-gtk-play -i bell`. Finish events never play the built-in sound.

### Commands page

- **Custom commands**: new rules start disabled. Select the trigger, edit the multiline command, click **Apply command**, then turn on **Enabled**. **Discard** restores the saved command. Enabled rules keep running the last applied command while you edit. Disable a rule first if you also need to change its trigger.
- **Environment variables**: reference list for the variables exposed to every command.
- **Example commands**: ready-to-copy recipes for notifications, media control, logging, webhooks, push notifications, per-reason sounds, detector disconnect warnings, and custom scripts, with prerequisite notes where needed.

Each rule is stored in a relocatable GSettings instance with four keys. The table shows schema defaults. To preserve existing rules, the schema default for `enabled` remains `true`. Preferences add a rule to the list only after saving it with `enabled` set to `false`. If GSettings rejects an addition, removal or command edit, preferences show an error and keep the previously saved commands.

| Key       | Type   | Default     | Description                                                               |
| --------- | ------ | ----------- | ------------------------------------------------------------------------- |
| `name`    | string | `''`        | Display name in the preferences list                                      |
| `enabled` | bool   | `true`      | Whether the rule runs                                                     |
| `event`   | string | `u2f-start` | Trigger identifier                                                        |
| `command` | string | `''`        | Shell command passed to `/bin/sh -c`; empty or whitespace-only is ignored |

Commands start in the user's home directory with stdin set to `/dev/null` and stdout/stderr silenced. They run asynchronously and have no timeout. Disabling the extension stops running command groups. Keep scripts in the foreground: detached jobs or children left behind after the shell exits are outside this lifecycle. Only add commands you trust: they run with your user privileges.

### Top-bar indicator

- **Connected and idle**: steady key icon, visible if **Show when idle** is enabled.
- **Touch required**: blinks between full and dim opacity, highlighted in amber, with the active reasons shown in the menu.
- **Detector unavailable**: steady red warning icon and a menu hint to start `yubikey-touch-detector`.
- Clicking opens a menu with detector status, active touch reasons, and **Preferences**.

### GSettings reference

Main schema: `org.gnome.shell.extensions.gnome-yubikey-action`

| Key                           | Type     | Default                                                        | Description                                                                       |
| ----------------------------- | -------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `language`                    | string   | `''`                                                           | UI language code or empty to follow the system locale                             |
| `detector-socket-path`        | string   | `''`                                                           | Socket path override; empty uses `$XDG_RUNTIME_DIR/yubikey-touch-detector.socket` |
| `notification-enabled`        | bool     | `false`                                                        | Show native desktop notifications                                                 |
| `notification-title`          | string   | `''`                                                           | Title template; empty uses the translated default                                 |
| `notification-body`           | string   | `''`                                                           | Message template; empty uses the translated default                               |
| `notification-critical`       | bool     | `false`                                                        | Use critical priority                                                             |
| `notification-on-gpg`         | bool     | `true`                                                         | Notify on GPG touch requests                                                      |
| `notification-on-u2f`         | bool     | `true`                                                         | Notify on U2F touch requests                                                      |
| `notification-on-mac`         | bool     | `true`                                                         | Notify on HMAC touch requests                                                     |
| `sound-enabled`               | bool     | `true`                                                         | Play alert sound on supported touch start events                                  |
| `sound-file`                  | string   | `/usr/share/sounds/freedesktop/stereo/message-new-instant.oga` | Audio file path                                                                   |
| `sound-volume`                | double   | `5.0`                                                          | Linear volume gain, range `1.0` to `10.0`                                         |
| `sound-on-gpg`                | bool     | `true`                                                         | Play alert on `GPG_1`                                                             |
| `sound-on-u2f`                | bool     | `true`                                                         | Play alert on `U2F_1`                                                             |
| `sound-on-mac`                | bool     | `true`                                                         | Play alert on `MAC_1`                                                             |
| `indicator-enabled`           | bool     | `true`                                                         | Show the top-bar indicator                                                        |
| `indicator-position`          | string   | `'right'`                                                      | Indicator side: `left` or `right`                                                 |
| `indicator-show-when-idle`    | bool     | `true`                                                         | Keep the indicator visible when idle                                              |
| `indicator-blink-interval-ms` | int      | `450`                                                          | Blink interval in milliseconds, range `100` to `2000`                             |
| `command-order`               | string[] | `[]`                                                           | Ordered command rule identifiers                                                  |

Relocatable command schema: `org.gnome.shell.extensions.gnome-yubikey-action.command` at `/org/gnome/shell/extensions/gnome-yubikey-action/commands/<id>/`.

You can also change values from a terminal using the bundled schema directory:

```bash
SCHEMADIR="$HOME/.local/share/gnome-shell/extensions/gnome-yubikey-action@franciscoknebel.com/schemas"

gsettings --schemadir "$SCHEMADIR" set \
  org.gnome.shell.extensions.gnome-yubikey-action sound-volume 5.0

gsettings --schemadir "$SCHEMADIR" set \
  org.gnome.shell.extensions.gnome-yubikey-action sound-file \
  /usr/share/sounds/freedesktop/stereo/dialog-warning.oga

gsettings --schemadir "$SCHEMADIR" get \
  org.gnome.shell.extensions.gnome-yubikey-action indicator-show-when-idle
```

### Command triggers

| Trigger                 | Matches                                                                 |
| ----------------------- | ----------------------------------------------------------------------- |
| `gpg-start`             | `GPG_1`                                                                 |
| `gpg-stop`              | `GPG_0`                                                                 |
| `u2f-start`             | `U2F_1`                                                                 |
| `u2f-stop`              | `U2F_0`                                                                 |
| `mac-start`             | `MAC_1`                                                                 |
| `mac-stop`              | `MAC_0`                                                                 |
| `any-start`             | Any touch start event (`GPG_1`, `U2F_1`, `MAC_1`)                       |
| `any-stop`              | Any touch finish event (`GPG_0`, `U2F_0`, `MAC_0`)                      |
| `detector-connected`    | Socket connection established                                           |
| `detector-disconnected` | Socket connection lost; emitted once per connected-to-disconnected edge |

`detector-connected` and `detector-disconnected` never match `any-start` or `any-stop`. When the connection drops, active touch reasons are cleared before the disconnect command runs.

### Command environment

| Variable                 | Values                                                                                              |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| `YUBIKEY_ACTION_EVENT`   | `GPG_1`, `GPG_0`, `U2F_1`, `U2F_0`, `MAC_1`, `MAC_0`, `DETECTOR_CONNECTED`, `DETECTOR_DISCONNECTED` |
| `YUBIKEY_ACTION_REASON`  | `gpg`, `u2f`, `mac`, or `detector`                                                                  |
| `YUBIKEY_ACTION_STATE`   | `start`, `stop`, `connected`, or `disconnected`                                                     |
| `YUBIKEY_ACTION_TRIGGER` | The matched rule's trigger, including `any-start` or `any-stop` for aggregate rules                 |

## Command recipes

These recipes are also shown in **Commands > Example commands**. Adapt paths, topics, and URLs before enabling them.

Desktop notification using a custom command (disable built-in notifications for the same reasons to avoid duplicates):

```sh
notify-send -u critical "YubiKey" "Touch the security key to continue ($YUBIKEY_ACTION_REASON)"
```

Pause and resume media while waiting for a touch (use `any-start` and `any-stop` rules respectively). Only use the resume rule if your player was paused by the start rule; `playerctl play` can start playback from an idle player:

```sh
playerctl pause
playerctl play
```

Append an audit line for every touch start or finish:

```sh
mkdir -p ~/.local/state && printf '%s %s\n' "$(date -Is)" "$YUBIKEY_ACTION_EVENT" >> ~/.local/state/yubikey-action.log
```

Send a push notification with ntfy (replace the topic URL first):

```sh
curl -fsS --max-time 5 -d "YubiKey touch: $YUBIKEY_ACTION_EVENT" https://ntfy.sh/your-topic
```

Call a Home Assistant webhook or another local HTTP endpoint (replace the webhook URL first):

```sh
curl -fsS --max-time 5 -X POST -H 'Content-Type: application/json' -d '{"state":"on"}' http://homeassistant.local:8123/api/webhook/your-webhook-id
```

Play a different sound for U2F/FIDO events (requires `paplay`; disable the built-in U2F alert under **Alerts > Play alert for** to avoid overlapping sounds):

```sh
paplay ~/sounds/u2f.oga
```

Warn when `yubikey-touch-detector` itself disconnects:

```sh
notify-send -u critical "YubiKey Action" "yubikey-touch-detector disconnected"
```

Run a more complex script that receives the event context as arguments (create it and make it executable first):

```sh
~/bin/on-yubikey-touch "$YUBIKEY_ACTION_EVENT" "$YUBIKEY_ACTION_TRIGGER"
```

Other useful automation ideas:

- Smart light or desk indicator on start, restored on finish.
- Pause a recording or stream while the key waits for a touch.
- Send a message to a phone before a long-running signing operation.
- Log detector disconnects to a monitoring endpoint.

## Replacing the standalone sound script

1. Install and enable this extension.
2. Disable the old sound service so the bell does not play twice:

   ```bash
   systemctl --user disable --now yubikey-touch-sound.service
   ```

3. Inspect Git's signing programs and their configuration origins:

   ```bash
   git config --show-origin --get-all gpg.ssh.program
   git config --show-origin --get-all gpg.program
   ```

   These commands only read configuration. An unset key prints nothing. If a value exactly matches the old wrapper you installed, manually restore its previous value in the file shown. The extension does not require any Git configuration changes.

4. Keep `yubikey-touch-detector.service` or its socket unit enabled. The extension only replaces the consumer of detector events.
5. Test with a signing operation, for example `git commit --allow-empty -S -m "test"`.

The extension defaults mirror the previous setup: `message-new-instant.oga` at volume gain `5.0` for GPG, U2F, and HMAC start events, with no desktop notification.

## Development

The runtime smoke test needs Python 3, `ffmpeg`, `setsid` and `/bin/kill`. It generates a temporary WAV and uses an isolated cache, fake detector and fake players.

The optional Shell integration test requires `gnome-shell-test-tool` with `--headless` and `--extension` support, `gnome-extensions`, `dbus-run-session`, `timeout` and software rendering. It runs the ZIP on a private session bus with temporary settings and a simulated detector. It does not change your installed extension or services.

```bash
npm ci
npm run check          # typecheck, lint, formatting, i18n, Node tests
npm run test:gjs       # GJS runtime smoke test with fake detector and player
npm run test:prefs     # GJS Adw preferences page smoke test (needs a display; use xvfb-run -a when headless)
npm run pack           # build, compile schemas and translations, validate zip
npm run test:shell     # pack and exercise the panel and notifications in headless GNOME Shell
npm run check:all      # check + GJS smoke test
```

Useful individual commands:

```bash
npm run typecheck
npm run lint
npm run format:check
npm run format
npm run test
npm run check:i18n
npm run schema:compile
npm run build
```

Source layout and module responsibilities are documented in [ARCHITECTURE.md](ARCHITECTURE.md). Domain terms are listed in [CONTEXT.md](CONTEXT.md).

## Security and privacy

- The extension reads local `yubikey-touch-detector` events only. It does not access the YubiKey, store credentials, or make network requests on its own.
- Custom commands are arbitrary shell code configured by the user and run with the user's privileges. The extension only executes rules marked enabled with a non-empty command.
- Command output is discarded; redirect to a file or use a logger inside the command if you need diagnostics.
- The socket path is local to the user runtime directory unless overridden.

## License

GPL-3.0. See [LICENSE](LICENSE).
