// Migration number check. Reads only: Git, and a saved copy of the live migration list. It never contacts the database.
//   node scripts/checks/check-migrations.mjs [--ledger live.json] [--fetch] [--days 45]
// Exit: 0 no problem, 1 something to fix, 2 could not check.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { addedLines, branchChanges, CannotCheck, git, lines, readOptions, report, runMain } from "./git.mjs";

const DIR = "supabase/migrations/";
const NAME = /^(\d{4})_([a-z0-9_]+)\.sql$/;
/** The live list names 0054 differently from its file, from before this check. Nothing to do about it. */
const KNOWN_LIVE_NAMES = { "0054": "restrict_user_week_off_to_super_admin" };

export const parseName = (file) => {
  const match = NAME.exec(file.startsWith(DIR) ? file.slice(DIR.length) : file);
  return match ? { version: match[1], name: match[2], file: match[0] } : null;
};

/** Accepts what the Supabase connector returns ({ migrations: [{ version, name }] }) or the bare list. */
export function parseLedger(text) {
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new CannotCheck("The live list is not valid JSON"); }
  const list = Array.isArray(data) ? data : data?.migrations;
  if (!Array.isArray(list) || !list.length || list.some((row) => typeof row?.version !== "string" || typeof row?.name !== "string")) {
    throw new CannotCheck("The live list must hold version and name for every migration, and may not be empty");
  }
  return list;
}

/**
 * @param mine     file names this branch adds
 * @param here     every migration file name in this checkout
 * @param onMain   every migration file name on origin/main
 * @param elsewhere [{ branch, file }] on other branches and not on main
 * @param ledger   the live list, or null when it was not given
 */
export function compareMigrations({ mine, here, onMain, elsewhere, ledger }) {
  const problems = [], notes = [], passed = [];
  const byVersion = new Map();
  for (const file of here) {
    const parsed = parseName(file);
    if (!parsed) { problems.push(`${file}: the name must look like 0123_what_it_does.sql`); continue; }
    byVersion.set(parsed.version, [...(byVersion.get(parsed.version) ?? []), file]);
  }
  for (const [version, files] of byVersion) if (files.length > 1) problems.push(`Number ${version} is used twice: ${files.join(", ")}`);

  const own = mine.map(parseName).filter(Boolean);
  const main = onMain.map(parseName).filter(Boolean);
  const others = elsewhere.map(({ branch, file }) => ({ branch, ...parseName(file) })).filter((item) => item.version);
  const live = new Map((ledger ?? []).map((row) => [row.version, row.name]));
  const top = [...main, ...own].map((item) => item.version).concat([...live.keys()].filter((version) => /^\d{4}$/.test(version))).sort().at(-1) ?? "0000";

  for (const item of own) {
    const clash = main.find((other) => other.version === item.version && other.file !== item.file);
    if (clash) problems.push(`${item.file}: number ${item.version} is already on main as ${clash.file}. Rename yours`);
    for (const other of others.filter((entry) => entry.version === item.version && entry.file !== item.file)) {
      problems.push(`${item.file}: branch ${other.branch} also uses ${item.version} (${other.file}). One of the two must be renamed`);
    }
    if (live.has(item.version)) {
      if (live.get(item.version) === item.name) notes.push(`${item.file} is already live. Do not edit it any more`);
      else problems.push(`${item.file}: production already has ${item.version} as "${live.get(item.version)}". Yours would be skipped in silence. Rename it`);
    } else {
      const later = main.map((entry) => entry.version).concat([...live.keys()].filter((version) => /^\d{4}$/.test(version))).sort().at(-1);
      if (later && item.version < later) problems.push(`${item.file}: ${later} is already on main or live, so ${item.version} would be applied out of order. Use a later number`);
    }
  }
  if (own.length && !problems.length) passed.push(`${own.length} new migration(s), each with its own number: ${own.map((item) => item.version).join(", ")}`);
  if (!own.length) passed.push("This branch adds no migration");

  if (ledger) {
    for (const item of main) {
      if (!live.has(item.version)) notes.push(`On main but not live: ${item.file}. The owner's next database push will include it`);
      else if (live.get(item.version) !== item.name && KNOWN_LIVE_NAMES[item.version] !== live.get(item.version)) {
        problems.push(`${item.file}: production has ${item.version} under another name, "${live.get(item.version)}". This file was probably skipped`);
      }
    }
    const known = new Set([...main, ...own].map((item) => item.version));
    for (const [version, name] of live) if (!known.has(version)) notes.push(`Live but not on main: ${version}_${name}. It belongs to another branch, or was applied by hand`);
  } else notes.push("NOT CHECKED against production: no live list was given (--ledger)");

  // Only numbers after the newest known one matter for the next free number.
  const taken = new Set([top, ...others.map((item) => item.version).filter((version) => version > top)]);
  let next = Number(top) + 1;
  while (taken.has(String(next).padStart(4, "0"))) next += 1;
  return { problems, notes, passed, next: String(next).padStart(4, "0") };
}

/** Applied files must never change; these are the two SQL mistakes that took production down or failed a push. */
export function checkContent({ changes, added, onMain }) {
  const problems = [];
  for (const file of changes.files) {
    if (file.path.startsWith(DIR) && file.status !== "A" && onMain.includes(file.path.slice(DIR.length))) {
      problems.push(`${file.path.slice(DIR.length)} is on main and was ${file.status === "D" ? "removed or renamed" : "edited"}. Put it back and add a new migration`);
    }
  }
  for (const { path: file, line, text } of added) {
    const sql = text.replace(/--.*$/, "");
    if (/(errcode\s*=\s*|sqlstate\s*)'40001'/i.test(sql)) {
      // `exception when sqlstate '40001'` only catches it, which is allowed.
      if (!/\bwhen\s+sqlstate/i.test(sql)) problems.push(`${file}:${line} raises 40001, which loops production. Use PT409`);
    }
    if (/alter\s+function\b.*\bset\s+"?customer\./i.test(sql)) problems.push(`${file}:${line} sets customer.* on a function. Hosted Supabase refuses it`);
  }
  return problems;
}

function branchMigrations(root, onMain, days) {
  const current = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  const since = Date.now() / 1000 - days * 86400;
  const refs = lines(git(root, ["for-each-ref", "--format=%(committerdate:unix) %(refname)", "refs/remotes/origin"]))
    .map((row) => ({ time: Number(row.slice(0, row.indexOf(" "))), ref: row.slice(row.indexOf(" ") + 1) }))
    .map((item) => ({ ...item, branch: item.ref.replace("refs/remotes/origin/", "") }))
    .filter((item) => item.time >= since && !["HEAD", "main", current].includes(item.branch));
  const found = [];
  for (const { ref, branch } of refs) {
    for (const file of lines(git(root, ["ls-tree", "--name-only", ref, DIR]))) {
      const name = file.slice(DIR.length);
      if (!onMain.has(name)) found.push({ branch, file: name });
    }
  }
  return { found, count: refs.length };
}

export function checkMigrations(root, { ledger = null, fetch = false, days = 45 } = {}) {
  if (fetch) git(root, ["fetch", "--quiet", "origin"]);
  const changes = branchChanges(root);
  const names = (text) => lines(text).filter((file) => file.endsWith(".sql")).map((file) => file.slice(DIR.length));
  const onMain = names(git(root, ["ls-tree", "--name-only", "origin/main", DIR]));
  const atBase = new Set(names(git(root, ["ls-tree", "--name-only", changes.base, DIR])));
  const gone = new Set(changes.files.filter((file) => file.status === "D").map((file) => file.path));
  const here = [...new Set(names(git(root, ["ls-files", "--cached", "--others", "--exclude-standard", DIR])))].filter((file) => !gone.has(DIR + file));
  const mine = here.filter((file) => !atBase.has(file) && !onMain.includes(file));
  const { found: elsewhere, count } = branchMigrations(root, new Set(onMain), days);
  const result = compareMigrations({ mine, here, onMain, elsewhere, ledger });
  const added = addedLines(root, changes, (file) => file.startsWith(DIR));
  result.problems.push(...checkContent({ changes, added, onMain: [...atBase] }));
  result.passed.push(`Compared with main and ${count} other branch(es) changed in the last ${days} days${fetch ? "" : ", as of your last git fetch"}`);
  if (changes.behind) result.notes.push(`main has ${changes.behind} commit(s) this branch does not. Merge main in, then run this again`);
  return { ...result, mine };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runMain((argv) => {
    const options = readOptions(argv, { flags: ["fetch"], values: ["ledger", "days"] });
    const days = options.days === undefined ? 45 : Number(options.days);
    if (!Number.isInteger(days) || days < 1) throw new CannotCheck("--days must be a whole number above 0");
    let ledger = null;
    if (options.ledger) {
      let text;
      try { text = readFileSync(options.ledger, "utf8"); } catch { throw new CannotCheck(`Cannot read ${options.ledger}`); }
      ledger = parseLedger(text);
    }
    const result = checkMigrations(git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim(), { ledger, fetch: options.fetch, days });
    const code = report("Migration number check", result);
    console.log(`Next free number: ${result.next}`);
    return code;
  });
}
