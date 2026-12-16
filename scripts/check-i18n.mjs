#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const sourceDirectory = join(root, "src");
const poDirectory = join(sourceDirectory, "po");
const linguasPath = join(poDirectory, "LINGUAS");
const languageSentinel = "LANGUAGE_NAME";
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
  let current = null;
  let field = null;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (current && current.msgid !== null) entries.set(current.msgid, current.msgstr ?? "");
      current = null;
      field = null;
      continue;
    }
    if (trimmed.startsWith("msgid ")) {
      if (current && current.msgid !== null) entries.set(current.msgid, current.msgstr ?? "");
      current = { msgid: JSON.parse(trimmed.slice(6)), msgstr: "" };
      field = "msgid";
      continue;
    }
    if (trimmed.startsWith("msgstr ") && current) {
      current.msgstr = JSON.parse(trimmed.slice(7));
      field = "msgstr";
      continue;
    }
    if (trimmed.startsWith('"') && current) {
      const content = JSON.parse(trimmed);
      if (field === "msgid") current.msgid += content;
      else if (field === "msgstr") current.msgstr += content;
    }
  }
  if (current && current.msgid !== null) entries.set(current.msgid, current.msgstr ?? "");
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

let failed = false;
for (const code of linguas) {
  const path = join(poDirectory, `${code}.po`);
  if (!existsSync(path)) {
    console.error(`✗ missing ${relative(root, path)}`);
    failed = true;
    continue;
  }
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
  if (!entries.get(languageSentinel)) {
    console.error(`✗ ${code}.po: missing Language Sentinel "${languageSentinel}"`);
    failed = true;
  }
  if (spawnSync("msgfmt", ["--version"], { encoding: "utf-8" }).status !== 0) {
    console.error("✗ msgfmt not found; install gettext to validate translation catalogs");
    failed = true;
  } else {
    const result = spawnSync(
      "msgfmt",
      ["--check", "--check-format", "-o", "/dev/null", "--", path],
      { encoding: "utf-8" },
    );
    if (result.status !== 0) {
      console.error(`✗ ${code}.po: ${(result.stderr || "msgfmt failed").trim()}`);
      failed = true;
    }
  }
  if (verbose) console.log(`✓ ${code}.po: ${entries.size} entries`);
}

if (failed) process.exit(1);
console.log(`✓ i18n check passed (${sourceStrings.size} strings, ${linguas.length} languages)`);
