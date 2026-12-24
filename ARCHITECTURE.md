# Architecture

`gnome-yubikey-action` is a GNOME Shell extension written in TypeScript, compiled to ESM JavaScript, and executed by GJS. Preferences run in the separate GNOME Shell preferences process with GTK 4 and libadwaita.

## Module map

```text
src/
├── metadata.json                  # extension identity, schema, dependency description
├── constants.ts                   # UUID, schema IDs, defaults, timeouts
├── extension.ts                   # GNOME Shell entry point and indicator lifecycle
├── prefs.ts                       # ExtensionPreferences entry point
├── preferences-window.ts          # synchronous initial page, language rebuilds and cleanup
├── globals.d.ts                   # GJS ambient declarations
├── schemas/
│   └── org.gnome.shell.extensions.gnome-yubikey-action.gschema.xml
├── icons/
│   └── yubikey-action-symbolic.svg
├── stylesheet.css                 # indicator state colors
├── runtime/
│   └── touch-controller.ts        # detector socket -> state, sound, and command dispatch
├── helpers/
│   ├── events.ts                  # pure event codes, triggers, parser, dispatch events
│   ├── commands.ts                # pure command identifiers, rule matching, env builder
│   ├── sound.ts                   # pure sound decisions, gain math, cache names, player plans
│   ├── paths.ts                   # pure home expansion and detector socket resolution
│   ├── catalog.js                 # pure MO parser shared by GJS and the Node validator
│   ├── gettext.ts                 # bundled catalog loader for extension and prefs
│   ├── log.ts                     # prefixed logging helpers
│   ├── subprocess.ts              # Gio.Subprocess spawn/run wrappers with reaping/timeouts
│   ├── socket-client.ts           # Gio Unix socket client with reconnect and cancellation
│   ├── sound-player.ts            # playback validity and player fallback chain
│   ├── sound-cache.ts             # shared ffmpeg conversion, WAV publication and retention
│   ├── command-store.ts           # relocatable GSettings store for command rules
│   └── command-runner.ts          # executes matching rules through /bin/sh -c
└── ui/
    ├── labels.ts                  # translated trigger and reason labels
    ├── indicator-state.ts         # pure display mode derived from detector state and preferences
    ├── indicator.ts               # PanelMenu.Button, blink timer, status menu
    ├── notifications.ts           # notification templates, preview and per-reason lifecycle
    ├── notification-tray.ts       # native GNOME Shell 45 and 46+ notification APIs
    └── prefs/
        ├── shared.ts              # bindings, combo helpers, list cleanup, text rows
        ├── general-page.ts        # indicator, detector dependency/status, language
        ├── alerts-page.ts         # notification content, preview, sound file, gain and filters
        ├── commands-page.ts       # command rules list, env reference, examples
        └── examples.ts            # translated example recipes
```

## Boundaries

- Pure modules (`events.ts`, `commands.ts`, `sound.ts`, `paths.ts`, `catalog.js`, `constants.ts`) must not import `gi://` or `resource:///` modules. They are tested directly in Node.
- GJS adapters (`socket-client.ts`, `sound-player.ts`, `subprocess.ts`, `command-store.ts`, `gettext.ts`) may import `gi://Gio`, `gi://GLib`, and `gi://GObject` only.
- `runtime/touch-controller.ts` coordinates helpers and exposes only `DetectorState` callbacks; it does not import UI modules.
- `ui/indicator.ts` renders state and never opens the socket or executes commands.
- `ui/prefs/*` talks to GSettings through bindings and `CommandStore`; it never imports the runtime socket client or Shell indicator.
- `extension.ts` owns lifecycle, settings signal connections, translation loading, controller creation, and indicator mounting.
- `preferences-window.ts` installs a page synchronously for Shell 45 and 46, then manages three translated pages and their cleanup on close and language changes.

## Event flow

```text
yubikey-touch-detector
        │  five-byte Unix socket events
        ▼
DetectorSocketClient ──► EventParser (chunks -> GPG_1, U2F_0, ...)
        │
        ▼
TouchController ──► active reason set ──► onStateChange ──► YubiKeyActionIndicator
        │                                      └──► TouchNotifications ──► NotificationTray
        │
        ├──► shouldPlaySound ──► SoundPlayer ──► ffmpeg cache ──► paplay/pw-play/canberra
        │
        └──► matchingRules ──► CommandRunner ──► /bin/sh -c (env context, async reaping)
```

Socket connection changes are converted to synthetic `detector-connected` and `detector-disconnected` dispatch events. Active reasons are cleared before disconnect command dispatch. Reconnect attempts while already disconnected do not repeat the disconnect trigger.

`TouchNotifications` compares active reasons across state changes. It opens a silent, transient GNOME notification for each newly active, enabled reason and dismisses it on stop, disconnect or disable. The tray creates a new source after Shell destroys the last one. Preferences use the same template formatter for a local preview. Only `SoundPlayer` plays the built-in audio cue.

Each touch start gets a unique request token. Stop, disconnect or a new start for the same reason invalidates pending playback without cancelling shared audio preparation. A player error advances to the next candidate. A timeout ends the attempt sequence because the player may already have played part of the alert.

`CommandRunner` sets the trigger separately for each matching rule and tracks active `setsid` process groups until the shell exits or the controller is destroyed. New rules start disabled. The command editor only writes applied text to GSettings.

## Settings storage

The main schema holds global UI, sound, indicator, and socket settings. Custom command rules use a relocatable schema so each rule has its own GSettings path under `/org/gnome/shell/extensions/gnome-yubikey-action/commands/<id>/`. `command-order` is the ordered list of rule IDs. `CommandStore` validates IDs, cleans duplicate or invalid IDs, creates GSettings instances on demand and resets removed rules. The controller reads the current rules in one pass at dispatch time. Preferences observe the order and bind each row to its own settings.

## Build and packaging

- `tsc -p tsconfig.json` compiles `src/**/*.ts` to `dist/**/*.js` as ESM.
- `scripts/build-tests.mjs` compiles pure modules and Node tests to CommonJS under `dist-test/`.
- `scripts/copy-assets.mjs` copies metadata, stylesheet, icons, and schema XML into `dist/`.
- `scripts/check-i18n.mjs` validates the compiled MO entries for each language in `LINGUAS` with the same parser that GJS uses. The parser uses type-checked JavaScript so Node can run the check before a build. With `--compile` the script writes the validated bytes and `languages.json` under `dist/locale/`.
- `glib-compile-schemas` compiles schemas for source tests and for the packaged extension.
- `scripts/check-package.py` validates required zip entries, metadata, version, and compiled translations.
- `tests/gjs/run-runtime.py` isolates the cache before GJS starts. `runtime-smoke.js` exercises reconnection, command groups, per-rule triggers, live rule edits, WAV amplification, playback timeouts and fallback order. `cache-failures.js` covers empty output and cancellation during conversion.
- `tests/gjs/prefs-smoke.js` exercises the synchronous page, translated pages, socket detection, multiline command drafts, language changes and cleanup.
- `tests/shell/run.py` runs the packaged extension in a headless GNOME Shell session. A temporary Unix socket drives real panel and message tray state changes.
