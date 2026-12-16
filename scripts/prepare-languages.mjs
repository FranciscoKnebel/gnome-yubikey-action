import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = join(scriptDirectory, "..");
const poDirectory = join(repositoryRoot, "src", "po");
const distLocale = join(repositoryRoot, "dist", "locale");
const linguasPath = join(poDirectory, "LINGUAS");
const languageSentinel = "LANGUAGE_NAME";
const domain = "gnome-yubikey-action";

function readLinguas() {
  return readFileSync(linguasPath, "utf-8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

function parsePoEntries(text) {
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
    if (trimmed.startsWith('"')) {
      const content = JSON.parse(trimmed);
      if (field === "msgid" && current && current.msgid === "") current.msgid = content;
      else if (field === "msgstr" && current) current.msgstr += content;
      else if (field === "msgid" && current) current.msgid += content;
      continue;
    }
    const msgidMatch = trimmed.match(/^msgid\s+(.*)/);
    if (msgidMatch) {
      if (current && current.msgid !== null) entries.set(current.msgid, current.msgstr ?? "");
      current = { msgid: JSON.parse(msgidMatch[1]), msgstr: "" };
      field = "msgid";
      continue;
    }
    const msgstrMatch = trimmed.match(/^msgstr\s+(.*)/);
    if (msgstrMatch && current) {
      current.msgstr = JSON.parse(msgstrMatch[1]);
      field = "msgstr";
    }
  }
  if (current && current.msgid !== null) entries.set(current.msgid, current.msgstr ?? "");
  return entries;
}

const linguas = readLinguas();
const languages = [];

for (const code of linguas) {
  const poPath = join(poDirectory, `${code}.po`);
  const moPath = join(distLocale, code, "LC_MESSAGES", `${domain}.mo`);
  if (!existsSync(poPath)) {
    console.error(`✗ ${code}.po not found in LINGUAS`);
    process.exit(1);
  }
  const entries = parsePoEntries(readFileSync(poPath, "utf-8"));
  const name = entries.get(languageSentinel);
  if (!name) {
    console.error(`✗ ${code}.po missing Language Sentinel (msgid "${languageSentinel}")`);
    process.exit(1);
  }
  execSync(`node scripts/compile-mo.mjs "${poPath}" "${moPath}"`, {
    stdio: "inherit",
    cwd: repositoryRoot,
  });
  languages.push({ code, name });
}

const outPath = join(distLocale, "languages.json");
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(languages, null, 2) + "\n");
console.log(
  `✓ ${languages.length} language(s): ${languages.map((language) => language.code).join(", ")} → ${outPath}`,
);
