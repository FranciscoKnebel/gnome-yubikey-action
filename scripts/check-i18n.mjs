#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const sourceDirectory = join(root, "src");
const poDirectory = join(sourceDirectory, "po");
const linguasPath = join(poDirectory, "LINGUAS");
const languageSentinel = "LANGUAGE_NAME";
const compile = process.argv.includes("--compile");
const distLocale = join(root, "dist", "locale");
const verbose = process.argv.includes("-v") || process.argv.includes("--verbose");

function walk(directory) {
  const files = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== "node_modules") files.push(...walk(full));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".d.ts")) {
      files.push(full);
    }
  }
  return files;
}

function unescapePo(value) {
  return JSON.parse(`"${value}"`);
}

function extractSourceStrings() {
  const strings = new Set();
  const pattern = /_\(\s*(["'])((?:(?!\1)[^\\]|\\.)*)\1\s*,?\s*\)/g;
  for (const file of walk(sourceDirectory)) {
    const source = readFileSync(file, "utf-8");
    let match;
    while ((match = pattern.exec(source)) !== null) {
      strings.add(unescapePo(match[2]));
    }
  }
  return strings;
}

function parsePo(text) {
  const entries = new Map();
  let current;
  let field;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    // Runtime gettext looks up plain singular msgids only.
    if (/^(?:msgctxt|msgid_plural|msgstr\[)/.test(trimmed)) {
      throw new Error("Contextual and plural translations are not supported by the extension");
    }
    if (trimmed.startsWith("#,") && /\bfuzzy\b/.test(trimmed)) {
      throw new Error("Fuzzy translations are excluded from compiled catalogs");
    }
    const start = /^(msgid|msgstr)\s+(.+)$/.exec(trimmed);
    if (start) {
      field = start[1];
      if (field === "msgid") {
        if (current) entries.set(current.msgid, current.msgstr);
        current = { msgid: "", msgstr: "" };
      }
      current[field] = JSON.parse(start[2]);
    } else if (trimmed.startsWith('"') && current) {
      current[field] += JSON.parse(trimmed);
    }
  }
  if (current) entries.set(current.msgid, current.msgstr);
  return entries;
}

function placeholders(value) {
  return (value.match(/%%|%(?:\d+\$)?[sdif]|\{(?:reason|event|trigger)\}/g) ?? [])
    .toSorted()
    .join(",");
}

const sourceStrings = extractSourceStrings();
const linguas = readFileSync(linguasPath, "utf-8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"));

if (!linguas.includes("en") || !linguas.includes("pt_BR")) {
  throw new Error("LINGUAS must include en and pt_BR");
}
const catalogs = [];
let failed = false;
for (const code of linguas) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_@-]*$/.test(code)) throw new Error(`Invalid language code: ${code}`);
  const path = join(poDirectory, `${code}.po`);
  if (!existsSync(path)) {
    console.error(`✗ missing ${relative(root, path)}`);
    failed = true;
    continue;
  }
  const bytes = execFileSync("msgfmt", ["--check", "--check-format", "-o", "-", "--", path]);
  const entries = parsePo(readFileSync(path, "utf-8"));
  for (const string of sourceStrings) {
    const translated = entries.get(string);
    if (!translated) {
      console.error(`✗ ${code}.po: missing or empty translation for "${string}"`);
      failed = true;
    } else if (placeholders(string) !== placeholders(translated)) {
      console.error(`✗ ${code}.po: placeholder mismatch for "${string}"`);
      failed = true;
    }
  }
  const name = entries.get(languageSentinel);
  if (!name) {
    console.error(`✗ ${code}.po: missing Language Sentinel "${languageSentinel}"`);
    failed = true;
  }
  catalogs.push({ code, name, bytes });
  if (verbose) console.log(`✓ ${code}.po: ${entries.size} entries`);
}

if (failed) process.exit(1);
if (compile) {
  const languages = [];
  for (const { code, name, bytes } of catalogs) {
    const directory = join(distLocale, code, "LC_MESSAGES");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "gnome-yubikey-action.mo"), bytes);
    languages.push({ code, name });
  }
  writeFileSync(join(distLocale, "languages.json"), JSON.stringify(languages, null, 2) + "\n");
}
console.log(`✓ i18n check passed (${sourceStrings.size} strings, ${linguas.length} languages)`);
