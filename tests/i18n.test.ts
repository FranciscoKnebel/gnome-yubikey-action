import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

import { parseCatalog } from "../src/helpers/catalog.js";

it("checks and packages the same translations in a directory containing shell characters", (t) => {
  const root = mkdtempSync(join(tmpdir(), "translations $USER "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = join(root, "scripts", "check-i18n.mjs");
  const po = join(root, "src", "po");
  const locale = join(root, "dist", "locale");
  mkdirSync(join(root, "scripts"));
  copyFileSync("package.json", join(root, "package.json"));
  copyFileSync("scripts/check-i18n.mjs", script);
  cpSync("src/helpers/catalog.js", join(root, "src", "helpers", "catalog.js"));
  cpSync("src/po", po, { recursive: true });
  writeFileSync(
    join(root, "src", "example.ts"),
    '_("Alerts"); _("Touch your YubiKey to continue ({reason}).");',
  );

  const file = join(po, "pt_BR.po");
  const original = readFileSync(file, "utf8");
  // Gettext decodes octal escapes before the runtime sees the placeholder.
  writeFileSync(file, original.replace("continuar ({reason})", "continuar (\\173reason\\175)"));
  execFileSync(process.execPath, [script]);
  assert.equal(existsSync(locale), false);
  execFileSync(process.execPath, [script, "--compile"]);
  const bytes = readFileSync(join(locale, "pt_BR", "LC_MESSAGES", "gnome-yubikey-action.mo"));
  const entries = parseCatalog(bytes);
  assert.equal(entries.get("LANGUAGE_NAME"), "Português (Brasil)");
  assert.equal(
    entries.get("Touch your YubiKey to continue ({reason})."),
    "Toque na sua YubiKey para continuar ({reason}).",
  );

  const invalid = [
    [original.replace("continuar ({reason})", "continuar"), /placeholder mismatch/],
    [original.replace('msgid "Alerts"', '#, fuzzy\nmsgid "Alerts"'), /fuzzy/i],
    [original.replace('msgid "Alerts"', '#= fuzzy\nmsgid "Alerts"'), /fuzzy/i],
    [original.replace('msgstr "Português (Brasil)"', 'msgstr ""'), /LANGUAGE_NAME/],
    [original.replace('msgid "Alerts"', 'msgctxt "preferences"\nmsgid "Alerts"'), /context/i],
    [
      original.replace(
        'msgid "Alerts"\nmsgstr "Alertas"',
        'msgid "Alerts"\nmsgid_plural "More alerts"\nmsgstr[0] "Alerta"\nmsgstr[1] "Alertas"',
      ),
      /plural/i,
    ],
  ] as const;
  rmSync(locale, { recursive: true });
  for (const [catalog, expected] of invalid) {
    writeFileSync(file, catalog);
    for (const flags of [[], ["--compile"]]) {
      const result = spawnSync(process.execPath, [script, ...flags], { encoding: "utf8" });
      assert.equal(
        result.status,
        1,
        `Expected ${expected.source} with args ${JSON.stringify(flags)}`,
      );
      assert.match(result.stderr, expected);
      assert.equal(existsSync(locale), false);
    }
  }
});
