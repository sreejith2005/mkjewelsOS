// Release check: runs the same commands as GitHub's check, looks for secrets and number clashes, and lists what a release needs.
// It never merges, pushes, deploys, or contacts the database. The report goes to .local/release-check.md (not in Git).
//   node scripts/checks/release-check.mjs [--ledger live.json] [--fetch] [--quick]
// Exit: 0 all checks passed, 1 something failed, 2 could not check.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { checkMigrations, parseLedger } from "./check-migrations.mjs";
import { checkBranch } from "./check-new-screen.mjs";
import { addedLines, branchChanges, CannotCheck, git, readOptions, runMain } from "./git.mjs";

/** GitHub's own list is the only list, so the two can never drift apart. Installing is left to the person. */
export function ciCommands(yaml) {
  const commands = [...yaml.matchAll(/^\s*- run:\s*(.+?)\s*$/gm)].map((match) => match[1]).filter((command) => !/\binstall\b/.test(command));
  if (!commands.length || commands.some((command) => /^[|>]/.test(command))) throw new CannotCheck("The commands in .github/workflows/ci.yml can no longer be read");
  // Only test, build and check commands belong here. Anything else stops the check instead of being run.
  const odd = commands.find((command) => !/^(pnpm (--filter \S+ test|exec turbo run (typecheck|build|lint)\b[^&|;<>`$]*|check:[\w-]+)|git diff --check)$/.test(command));
  if (odd) throw new CannotCheck(`ci.yml has a command this check does not know, so it was not run: ${odd}`);
  return commands;
}

const SECRETS = [
  ["private key", /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ["Supabase secret key", /\bsb_secret_[A-Za-z0-9_-]{16,}/],
  ["Supabase access token", /\bsbp_[a-f0-9]{30,}/],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ["AWS key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["Google key", /\bAIza[A-Za-z0-9_-]{35}/],
  ["OpenAI or Anthropic key", /\bsk-[A-Za-z0-9_-]{24,}/],
  ["database address with a password", /\bpostgres(?:ql)?:\/\/[^\s:@/]+:(?!postgres@)[^\s@$<{[]+@(?!localhost|127\.0\.0\.1)/],
];
const FORBIDDEN = /(^|\/)\.env(\.(?!example$)[^/]*)?$|^supabase\/\.temp\/|(^|\/)\.supabase\/|\.(jks|keystore|p12|pem|pfx)$|(^|\/)google-services\.json$/;

function serviceRoleToken(text) {
  for (const [, body] of text.matchAll(/\beyJ[A-Za-z0-9_-]+\.(eyJ[A-Za-z0-9_-]+)\./g)) {
    if (Buffer.from(body, "base64url").toString("utf8").includes("service_role")) return true;
  }
  return false;
}

/** Says what kind and where. The value itself is never printed or written. */
export function findSecrets({ files, added }) {
  const found = files.filter((file) => file.status !== "D" && FORBIDDEN.test(file.path)).map((file) => `${file.path} must not be in Git`);
  for (const { path: file, line, text } of added) {
    const kind = SECRETS.find(([, pattern]) => pattern.test(text))?.[0] ?? (serviceRoleToken(text) ? "Supabase service key" : null);
    if (kind) found.push(`${file}:${line} looks like a ${kind}`);
  }
  return found;
}

/** What going live takes, in the order of AGENTS.md. Steps for the owner; nothing here runs them. */
export function releaseSteps(files, newMigrations) {
  const touched = files.map((file) => file.path);
  const functions = [...new Set(touched.map((file) => /^supabase\/functions\/([^/]+)\//.exec(file)?.[1]).filter(Boolean))];
  const steps = [];
  if (newMigrations.length) steps.push(`Database first: owner runs the dry run, checks it, then pushes ${newMigrations.join(", ")}`);
  const named = functions.filter((name) => name !== "_shared");
  if (named.length) steps.push(`Edge Functions: owner deploys ${named.join(", ")}`);
  if (functions.includes("_shared")) steps.push("Shared function code changed: find every function that imports it, and deploy those too");
  if (touched.some((file) => /^supabase\/config\.toml$/.test(file))) steps.push("supabase/config.toml changed: check what it means for the live project");
  if (touched.some((file) => /^(apps\/web|packages)\//.test(file))) steps.push("Web: goes live by itself after the merge, for Super Admins first. Everyone else gets it after Publish update");
  if (touched.some((file) => file.startsWith("apps/mobile/"))) steps.push("Android: a new release with scripts/release-mobile.ps1");
  if (touched.some((file) => file.startsWith("services/"))) steps.push("services/ changed: it has its own deploy steps, in its docs");
  return steps.length ? steps : ["Nothing to put live: only documents, scripts or tests changed"];
}

const MARK = { passed: "PASSED", failed: "FAILED", skipped: "NOT RUN", look: "LOOK" };

export function writeReport({ branch, commit, dirty, results, steps, notes }) {
  const failed = results.filter((item) => item.state === "failed").length;
  const skipped = results.filter((item) => item.state === "skipped").length;
  const headline = failed ? `NOT READY: ${failed} check(s) failed.` : skipped ? `Nothing failed, but ${skipped} check(s) did not run.` : "All checks passed. Merging is the owner's decision.";
  return [
    "# Release check", "", headline, "",
    `Branch ${branch}, commit ${commit}${dirty ? ", plus changes that are not committed" : ""}`, "",
    "## Checks", "", ...results.flatMap((item) => [`- ${MARK[item.state]}: ${item.name}${item.seconds === undefined ? "" : ` (${item.seconds} s)`}`, ...(item.detail ?? []).map((text) => `  - ${text}`)]), "",
    "## Look at these", "", ...(notes.length ? notes.map((text) => `- ${text}`) : ["- Nothing"]), "",
    "## To go live", "", ...steps.map((text, index) => `${index + 1}. ${text}`), "",
    "## Not proven by this check", "",
    "- Database rules and functions: needs `supabase db reset` and `supabase test db` on a local database",
    "- How screens look and work on a real phone", "- Anything on the live site", "",
  ].join("\n");
}

function runCommand(root, command) {
  const start = Date.now();
  console.log(`\n> ${command}`);
  // The commands passed the fixed pattern in ciCommands. Windows needs a shell to start pnpm.cmd.
  const result = spawnSync(command, { cwd: root, shell: true, stdio: "inherit" });
  const ok = !result.error && result.status === 0;
  return { name: command, state: ok ? "passed" : "failed", seconds: Math.round((Date.now() - start) / 1000), detail: ok ? [] : ["The reason is in the output above"] };
}

export function releaseCheck(root, { ledger = null, fetch = false, quick = false } = {}) {
  const migrations = checkMigrations(root, { ledger, fetch });
  const changes = branchChanges(root);
  const screens = checkBranch(root);
  const added = addedLines(root, changes);
  const secrets = findSecrets({ files: changes.files, added });
  const spaces = git(root, ["diff", "--check", changes.base], { allowFail: true }) === null;
  const dirty = Boolean(git(root, ["status", "--porcelain"]).trim());
  const result = (name, problems) => ({ name, state: problems.length ? "failed" : "passed", detail: problems });
  const results = [
    result("Migration numbers", migrations.problems),
    ...(ledger ? [] : [{ name: "Migration numbers against production", state: "skipped", detail: ["No live list was given"] }]),
    result("New screen checklist", screens.problems),
    result("Secrets and private files", secrets),
    result("Stray spaces (git diff --check)", spaces ? ["Run git diff --check origin/main to see them"] : []),
  ];
  for (const command of ciCommands(readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8")).filter((item) => item !== "git diff --check")) {
    results.push(quick ? { name: command, state: "skipped", detail: ["--quick"] } : runCommand(root, command));
  }
  const notes = [...migrations.notes, ...screens.notes];
  if (dirty) notes.unshift("Some changes are not committed. GitHub and the merge will not have them");
  return {
    branch: git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim(), commit: git(root, ["rev-parse", "--short", "HEAD"]).trim(),
    dirty, results, notes, steps: releaseSteps(changes.files, migrations.mine),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runMain((argv) => {
    const options = readOptions(argv, { flags: ["fetch", "quick"], values: ["ledger"] });
    let ledger = null;
    if (options.ledger) {
      let text;
      try { text = readFileSync(options.ledger, "utf8"); } catch { throw new CannotCheck(`Cannot read ${options.ledger}`); }
      ledger = parseLedger(text);
    }
    const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
    const outcome = releaseCheck(root, { ...options, ledger });
    const text = writeReport(outcome);
    mkdirSync(path.join(root, ".local"), { recursive: true });
    writeFileSync(path.join(root, ".local/release-check.md"), text);
    console.log(`\n${text}\nSaved in .local/release-check.md`);
    return outcome.results.some((item) => item.state === "failed") ? 1 : 0;
  });
}
