# AGENTS.md: YubiKey Action GNOME Extension

Guidelines for agents and contributors. All code, documentation, commit messages, and issues must be in English.

## Project

GNOME Shell extension that consumes `yubikey-touch-detector` events and turns them into a configurable alert sound, custom shell commands, and a blinking top-bar indicator. Written in TypeScript, compiled to ESM JavaScript, runs in GJS. Preferences use GTK 4 and libadwaita.

Read `CONTEXT.md` for canonical domain terms and `ARCHITECTURE.md` for module boundaries before changing code.

## Commands

```bash
npm ci                  # install dependencies
npm run typecheck       # tsc for src, tests, and scripts
npm run lint            # oxlint type-aware, fails on warnings
npm run format          # oxfmt write
npm run format:check    # oxfmt check
npm run check:i18n      # validate en and pt_BR translations against source strings
npm run test            # build pure modules/tests and run node:test
npm run test:gjs        # GJS runtime smoke test with fake detector and player
npm run check           # typecheck + lint + format:check + i18n + Node tests
npm run check:all       # check + GJS runtime smoke test
npm run build           # tsc to dist/
npm run schema:compile  # glib-compile-schemas src/schemas
npm run pack            # build, assets, schemas, mo catalogs, zip, validation
npm run install:local   # pack and install with gnome-extensions
```

## Code style

- TypeScript strict mode, no `any` without justification, no non-null assertions, no unsafe type assertions.
- Run `npm run format` before committing. oxfmt uses double quotes, semicolons, trailing commas, 100-column width, sorted imports.
- Keep one responsibility per file. Pure logic belongs in `src/helpers/{events,commands,sound,paths}.ts` and `src/helpers/catalog.js` and must stay free of `gi://` imports so Node tests can run without a GJS runtime.
- GJS-only helpers live next to pure helpers and import only `Gio`, `GLib`, `GObject`, or Shell resource modules as needed.
- Never import UI modules from helpers or runtime code. The indicator renders state; the controller owns socket, sound, and command actions.
- Avoid comments unless they explain a non-obvious constraint. Use clear names and small functions.

## Extension-specific rules

- **Dependency on yubikey-touch-detector is explicit.** Do not add direct hardware access, PC/SC, libfido2, or gpg-agent calls to the extension. The dependency must remain clear in metadata, preferences, README, and logs.
- **Do not block GNOME Shell.** Socket I/O, subprocess waits, and ffmpeg preparation must remain asynchronous (`Gio` async calls or `GLib` timeouts with cancellation). Never use synchronous process waits or blocking socket reads in extension runtime code.
- **Clean up on disable/destroy.** Disconnect every GSettings signal, cancel sockets/subprocesses, remove GLib timeout sources, destroy indicators, and clear callbacks. A disabled extension must leave no timers or reconnect loops running.
- **Respect subprocess reaping and cancellation.** Use `helpers/subprocess.ts` for shell commands, sound players, and ffmpeg. Do not create orphan processes or leak inherited file descriptors. Do not disconnect a `GCancellable` signal from inside its own cancel callback; GJS can hang on reentrant disconnects.
- **Treat popup/menu and preference strings as plain text.** User-provided names, paths, and shell commands must not be parsed as Pango markup. Use `createTextRow()` or set `use_markup = false` before assigning arbitrary text.
- **Keep defaults compatible with the standalone script.** Default sound file is `/usr/share/sounds/freedesktop/stereo/message-new-instant.oga`, default volume gain is `5.0`, and sound plays for GPG, U2F, and HMAC start events. The extension does not send desktop notifications by default.
- **Custom commands are user-trusted shell code.** Execute rules with `/bin/sh -c` from the home directory, pass `YUBIKEY_ACTION_*` environment variables, ignore empty commands, and never run disabled rules.

## i18n

Source strings are wrapped with `_()` from `src/helpers/gettext.ts`. When adding or changing a user-visible string:

1. Wrap it with `_()` at the point of rendering, not at module load time, so the active catalog is used.
2. Add the translation to both `src/po/en.po` and `src/po/pt_BR.po` with a non-empty `msgstr`.
3. Run `npm run check:i18n`.
4. Keep the `LANGUAGE_NAME` sentinel entry in both catalogs.

## Testing expectations

- Pure logic changes need Node tests in `tests/*.test.ts` covering normal, boundary, and rejection paths.
- Runtime changes to socket, controller, command store, or sound player need the GJS smoke test to stay green (`npm run test:gjs`).
- Preferences UI changes need the GJS preferences smoke test to stay green (`npm run test:prefs`, or `xvfb-run -a npm run test:prefs` without a display).
- Packaging or schema changes must pass `npm run pack` and schema compilation with `--strict`.
- Before finishing, run `npm run check:all` and `npm run pack`.
- Do not claim a GTK/libadwaita visual behavior was verified unless the preferences window was actually opened or a GJS/Gtk test exercised it.

## Security checklist

- Never log secrets or arbitrary command output.
- Do not add network access to extension runtime code; network calls belong only in user-configured custom commands.
- Do not cache credentials or persist detector event payloads.
- Keep socket path validation and command ID validation intact.
