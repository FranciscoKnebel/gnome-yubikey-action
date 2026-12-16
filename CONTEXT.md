# Context and glossary

Terms used consistently across `gnome-yubikey-action`:

- **Detector**: `yubikey-touch-detector`, an external user-session service/tool that watches YubiKey operations and publishes touch wait events on a Unix socket. The extension depends on it and never talks to the YubiKey hardware directly.
- **Detector socket**: Unix stream socket at `$XDG_RUNTIME_DIR/yubikey-touch-detector.socket` or the configured override path.
- **Detector event**: one fixed five-byte ASCII message received from the detector socket: `GPG_1`, `GPG_0`, `U2F_1`, `U2F_0`, `MAC_1`, or `MAC_0`.
- **Touch reason**: the source category of a touch request: `gpg`, `u2f`, or `mac`. Reasons are tracked independently so overlapping requests stay active until each finish event arrives.
- **Touch start / finish**: `_1` events mark the start of waiting for a touch; `_0` events mark the end of waiting (touch, cancel, or timeout).
- **Trigger**: the stable identifier a command rule matches against. Ten triggers exist: six exact touch triggers (`gpg-start`, `gpg-stop`, `u2f-start`, `u2f-stop`, `mac-start`, `mac-stop`), two aggregate touch triggers (`any-start`, `any-stop`), and two detector connection triggers (`detector-connected`, `detector-disconnected`).
- **Command rule**: one configurable custom command stored in a relocatable GSettings instance with `name`, `enabled`, `event` (trigger), and `command` keys.
- **Command order**: ordered list of command rule identifiers in the `command-order` setting.
- **Alert sound**: built-in sound behavior that plays a configured audio file on allowed touch start events using the automatic player chain and optional `ffmpeg` amplification cache.
- **Volume gain**: linear multiplier from `1.0` to `10.0` used by `ffmpeg` to pre-amplify the alert sound file. `5.0` corresponds to approximately `+14 dB`.
- **Indicator state**: derived from detector connectivity and the set of active touch reasons: connected idle, connected waiting (blinking), or detector unavailable (warning).
- **Synthetic detector event**: internal `DETECTOR_CONNECTED` or `DETECTOR_DISCONNECTED` context passed to command rules when the socket connection changes; not a message sent by the detector.
