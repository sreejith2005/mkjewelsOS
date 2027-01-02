import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkNewScreen, pageIds, partIds, permissionKeys } from "./check-new-screen.mjs";
import { compareMigrations, parseLedger } from "./check-migrations.mjs";
import { ciCommands, findSecrets, releaseSteps, writeReport } from "./release-check.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, "../..");
const M = "supabase/migrations/";

/** A small made-up repository with a main branch on a made-up "origin". */
function sandbox(t) {
  const root = mkdtempSync(path.join(tmpdir(), "jewelos-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=none", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const write = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
  const commit = (message) => { git("add", "-A"); git("commit", "-qm", message); };
  const run = (script, ...args) => {
    const result = spawnSync(process.execPath, [path.join(here, script), ...args], { cwd: root, encoding: "utf8" });
    return { code: result.status, text: result.stdout + result.stderr };
  };
  git("init", "-q", "-b", "main");
  write(".gitignore", ".local/\n");
  write(`${M}0001_first.sql`, "select 1;\n");
  write(`${M}0002_second.sql`, "select 2;\n");
  write("packages/core/src/roleMenu.ts", 'export const PAGE_IDS = [\n  "home",\n] as const;\n');
  write("packages/core/src/settings/featureRegistry.ts", 'const all = [\n  node("home.card", "home", "Card"),\n];\n');
  write("packages/core/src/permissions/catalog.ts", 'const all = [\n  modulePermission("home.view", "home"),\n];\n');
  write(".github/workflows/ci.yml", "      - run: pnpm install --frozen-lockfile\n      - run: pnpm check:sample\n      - run: git diff --check\n");
  write("package.json", '{ "name": "sample", "scripts": { "check:sample": "node sample.mjs" } }\n');
  write("sample.mjs", "process.exit(0);\n");
  commit("start");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("switch", "-qc", "work");
  return { root, git, write, commit, run };
}

const compare = (input) => compareMigrations({ mine: [], here: [], onMain: ["0001_first.sql", "0002_second.sql"], elsewhere: [], ledger: null, ...input });

test("migrations: a free number passes, and the next one counts other branches", () => {
  const result = compare({ mine: ["0003_mine.sql"], here: ["0001_first.sql", "0002_second.sql", "0003_mine.sql"], elsewhere: [{ branch: "b", file: "0004_theirs.sql" }] });
  assert.deepEqual(result.problems, []);
  assert.equal(result.next, "0005");
});

test("migrations: a number on main, on another branch, or live under another name is a clash", () => {
  assert.match(compare({ mine: ["0002_mine.sql"] }).problems.join(), /already on main as 0002_second/);
  assert.match(compare({ mine: ["0003_mine.sql"], elsewhere: [{ branch: "b", file: "0003_theirs.sql" }] }).problems.join(), /branch b also uses 0003/);
  const ledger = [{ version: "0001", name: "first" }, { version: "0002", name: "second" }, { version: "0003", name: "theirs" }];
  assert.match(compare({ mine: ["0003_mine.sql"], ledger }).problems.join(), /skipped in silence/);
  assert.deepEqual(compare({ mine: ["0003_theirs.sql"], ledger }).problems, []);
});

test("migrations: a number below the newest is out of order; a skipped file on main is found", () => {
  assert.match(compare({ mine: ["0003_mine.sql"], onMain: ["0001_first.sql", "0004_later.sql"] }).problems.join(), /out of order/);
  assert.match(compare({ ledger: [{ version: "0001", name: "first" }, { version: "0002", name: "other" }] }).problems.join(), /probably skipped/);
});

test("migrations: without the live list it says production was not checked", () => {
  assert.match(compare({}).notes.join(), /NOT CHECKED against production/);
});

test("migrations: an empty, broken or incomplete live list is refused", () => {
  for (const text of ["", "[]", "{}", '{"migrations":[]}', '[{"version":"0001"}]']) assert.throws(() => parseLedger(text));
  assert.equal(parseLedger('{"migrations":[{"version":"0001","name":"first"}]}').length, 1);
});

test("migrations script: free, edited, duplicate and forbidden SQL in a real Git repository", (t) => {
  const box = sandbox(t);
  box.write(`${M}0003_mine.sql`, "-- never raise errcode = '40001'\nselect 3;\n");
  assert.equal(box.run("check-migrations.mjs").code, 0);
  box.write(`${M}0003_twin.sql`, "raise exception 'x' using errcode = '40001';\n");
  box.write(`${M}0001_first.sql`, "select 100;\n");
  const bad = box.run("check-migrations.mjs");
  assert.equal(bad.code, 1);
  assert.match(bad.text, /0003 is used twice/);
  assert.match(bad.text, /0001_first\.sql is on main and was edited/);
  assert.match(bad.text, /0003_twin\.sql:1 raises 40001/);
  assert.doesNotMatch(bad.text, /0003_mine\.sql:1/);
});

test("migrations script: finds the clash on another pushed branch", (t) => {
  const box = sandbox(t);
  box.write(`${M}0003_theirs.sql`, "select 3;\n");
  box.commit("theirs");
  box.git("update-ref", "refs/remotes/origin/other", "HEAD");
  box.git("reset", "-q", "--hard", "origin/main");
  box.write(`${M}0003_mine.sql`, "select 3;\n");
  const result = box.run("check-migrations.mjs");
  assert.equal(result.code, 1);
  assert.match(result.text, /branch other also uses 0003/);
});

test("scripts: a wrong option, a missing file or no origin/main is exit 2, not a pass", (t) => {
  const box = sandbox(t);
  assert.equal(box.run("check-migrations.mjs", "--legder", "x").code, 2);
  assert.equal(box.run("check-migrations.mjs", "--ledger", "missing.json").code, 2);
  assert.equal(box.run("check-migrations.mjs", "--days", "soon").code, 2);
  box.git("update-ref", "-d", "refs/remotes/origin/main");
  for (const script of ["check-migrations.mjs", "check-new-screen.mjs", "release-check.mjs"]) assert.equal(box.run(script).code, 2);
});

test("new screen: the real repository's lists can still be read", () => {
  const read = (file) => readFileSync(path.join(repo, file), "utf8");
  assert.ok(pageIds(read("packages/core/src/roleMenu.ts")).includes("attendance"));
  assert.ok(partIds(read("packages/core/src/settings/featureRegistry.ts")).some((part) => part.id === "attendance.salary" && part.server));
  assert.ok(permissionKeys(read("packages/core/src/permissions/catalog.ts")).includes("users.manage"));
});

test("new screen script: reports what is missing, then passes when it is there", (t) => {
  const box = sandbox(t);
  const registry = 'const all = [\n  node("home.card", "home", "Card"),\n  node("home.gold", "home", "Gold", true),\n];\n';
  box.write("packages/core/src/settings/featureRegistry.ts", registry);
  box.write("apps/web/src/pages/GoldPage.tsx", "export const GoldPage = () => null;\n");
  const bad = box.run("check-new-screen.mjs");
  assert.equal(bad.code, 1);
  for (const text of [/Kiara's help did not change/, /Regression checklist did not change/, /home\.gold: no new migration/, /No web or core test/]) assert.match(bad.text, text);
  box.write("apps/web/src/pages/GoldPage.tsx", 'export const GoldPage = () => useFeature("home.gold");\n');
  box.write("apps/web/src/pages/GoldPage.test.tsx", "test\n");
  box.write("packages/core/src/assistant/appHelp.ts", "help\n");
  box.write("docs/ASK_KIARA_APP_HELP_REVIEW.md", "help\n");
  box.write("docs/REGRESSION_CHECKLIST.md", "list\n");
  box.write(`${M}0003_gold.sql`, "('home.gold', 'home')\nperform public.assert_feature_enabled('home.gold');\n");
  const good = box.run("check-new-screen.mjs");
  assert.equal(good.code, 0, good.text);
  assert.doesNotMatch(good.text, /home\.gold(:| is marked)/);
});

test("new screen: a permission needs a migration and a database test", () => {
  const empty = { pages: "", parts: "", permissions: "", help: "", helpReview: "", regression: "" };
  const now = { ...empty, permissions: '{ key: "gold.edit", kind: "action" }' };
  assert.equal(checkNewScreen({ before: empty, now, files: [], web: "", sql: "" }).problems.length, 2);
  assert.deepEqual(checkNewScreen({ before: empty, now, files: [{ status: "A", path: "supabase/tests/0003_gold.test.sql" }], web: "", sql: "('gold.edit')" }).problems, []);
});

test("release: uses GitHub's commands and refuses one it does not know", () => {
  const commands = ciCommands(readFileSync(path.join(repo, ".github/workflows/ci.yml"), "utf8"));
  assert.ok(commands.includes("pnpm --filter web test"));
  assert.ok(!commands.some((command) => command.includes("install")));
  for (const bad of ["pnpm run deploy", "supabase db push --linked", "pnpm exec turbo run build && curl example.invalid", "|"]) assert.throws(() => ciCommands(`      - run: ${bad}\n`));
});

test("release: finds secrets and private files without repeating the value", () => {
  // Built from pieces, so that this file itself holds nothing that looks like a key.
  const key = ["sb", "secret", "x".repeat(24)].join("_");
  const token = ["eyJhbGciOiJIUzI1NiJ9", Buffer.from('{"role":"service_role"}').toString("base64url"), "sig"].join(".");
  const anon = ["eyJhbGciOiJIUzI1NiJ9", Buffer.from('{"role":"anon"}').toString("base64url"), "sig"].join(".");
  const found = findSecrets({
    files: [{ status: "A", path: "apps/web/.env" }, { status: "A", path: ".env.example" }, { status: "D", path: ".env.local" }],
    added: [{ path: "a.ts", line: 4, text: `const k = "${key}"` }, { path: "b.ts", line: 9, text: token }, { path: "c.ts", line: 1, text: anon }, { path: "d.ts", line: 1, text: "sb_secret_ keys stay out" }],
  });
  assert.deepEqual(found, ["apps/web/.env must not be in Git", "a.ts:4 looks like a Supabase secret key", "b.ts:9 looks like a Supabase service key"]);
});

test("release: lists the live steps, database first", () => {
  const files = ["supabase/functions/fms-ai/index.ts", "apps/web/src/App.tsx", "apps/mobile/app.json"].map((file) => ({ status: "M", path: file }));
  const steps = releaseSteps(files, ["0003_gold.sql"]);
  assert.match(steps[0], /Database first.*0003_gold/);
  assert.match(steps[1], /fms-ai/);
  assert.equal(steps.length, 4);
  assert.match(releaseSteps([{ status: "M", path: "docs/a.md" }], [])[0], /Nothing to put live/);
});

test("release: a check that did not run is never called passed", () => {
  const base = { branch: "b", commit: "c", dirty: false, steps: ["x"], notes: [] };
  assert.match(writeReport({ ...base, results: [{ name: "a", state: "skipped" }] }), /did not run/);
  assert.match(writeReport({ ...base, results: [{ name: "a", state: "failed" }] }), /NOT READY/);
});

test("release script: passes, then fails when a test command fails, and leaves the repository unchanged", (t) => {
  const box = sandbox(t);
  box.write("docs/a.md", "text\n");
  box.commit("docs");
  const good = box.run("release-check.mjs");
  assert.equal(good.code, 0, good.text);
  assert.equal(box.git("status", "--porcelain"), "");
  box.write("sample.mjs", "process.exit(3);\n");
  box.commit("break");
  const bad = box.run("release-check.mjs");
  assert.equal(bad.code, 1);
  assert.match(readFileSync(path.join(box.root, ".local/release-check.md"), "utf8"), /NOT READY[\s\S]*FAILED: pnpm check:sample/);
  assert.match(box.run("release-check.mjs", "--quick").text, /NOT RUN: pnpm check:sample/);
});
