import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** The check could not run (bad option, no Git, no origin/main). Exit code 2, never mistaken for "passed" or "failed". */
export class CannotCheck extends Error {}

/** Read-only Git. Arguments are passed as a list, so nothing in a file or branch name is run by a shell. */
export function git(root, args, { allowFail = false } = {}) {
  const result = spawnSync("git", ["-c", "core.quotepath=off", ...args], { cwd: root, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  if (result.error) throw new CannotCheck(`Git could not start: ${result.error.message}`);
  if (result.status !== 0) {
    if (allowFail) return null;
    throw new CannotCheck(`git ${args.slice(0, 2).join(" ")} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

export const lines = (text) => (text ?? "").split(/\r?\n/).filter(Boolean);

/** Options are a fixed list: a mistyped one stops the check instead of being ignored. */
export function readOptions(argv, { flags = [], values = [] }) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i].replace(/^--/, "");
    if (argv[i].startsWith("--") && flags.includes(name)) options[name] = true;
    else if (argv[i].startsWith("--") && values.includes(name)) {
      const value = argv[i += 1];
      if (!value || value.startsWith("--")) throw new CannotCheck(`--${name} needs a value`);
      options[name] = value;
    } else throw new CannotCheck(`Unknown option: ${argv[i]}`);
  }
  return options;
}

/** Everything this branch changes against `main`, committed or not, new files included. */
export function branchChanges(root, baseRef = "origin/main") {
  if (git(root, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`], { allowFail: true }) === null) {
    throw new CannotCheck(`${baseRef} is not here. Run: git fetch origin`);
  }
  const base = git(root, ["merge-base", baseRef, "HEAD"], { allowFail: true })?.trim();
  if (!base) throw new CannotCheck(`No common commit with ${baseRef}. In a shallow clone run: git fetch --unshallow origin`);
  const files = [];
  const parts = git(root, ["diff", "--name-status", "--no-renames", "-z", base, "--"]).split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) files.push({ status: parts[i], path: parts[i + 1] });
  for (const file of git(root, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean)) {
    files.push({ status: "A", path: file, untracked: true });
  }
  const behind = Number(git(root, ["rev-list", "--count", `HEAD..${baseRef}`]).trim());
  return { base, files, behind };
}

/** Lines added by this branch: [{ path, line, text }]. Binary files have none. */
export function addedLines(root, changes, wanted = () => true) {
  const found = [];
  const tracked = changes.files.filter((file) => file.status !== "D" && !file.untracked && wanted(file.path));
  // In batches: Windows limits how long one command may be.
  for (let start = 0; start < tracked.length; start += 100) {
    const diff = git(root, ["diff", "--no-color", "--no-ext-diff", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "-U0", changes.base, "--",
      ...tracked.slice(start, start + 100).map((file) => `:(literal)${file.path}`)]);
    let current = null, line = 0, inHunk = false;
    for (const text of diff.split("\n")) {
      if (text.startsWith("diff --git ")) { inHunk = false; current = null; }
      else if (!inHunk && text.startsWith("+++ ")) current = text.slice(4).replace(/\t$/, "").replace(/^"?b\//, "").replace(/"$/, "");
      else if (text.startsWith("@@")) { inHunk = true; line = Number(/\+(\d+)/.exec(text)[1]); }
      else if (inHunk && text.startsWith("+")) { found.push({ path: current, line, text: text.slice(1).replace(/\r$/, "") }); line += 1; }
    }
  }
  for (const file of changes.files.filter((item) => item.untracked && wanted(item.path))) {
    const full = path.join(root, file.path);
    if (!existsSync(full)) continue;
    const content = readFileSync(full);
    if (content.subarray(0, 8000).includes(0)) continue;
    content.toString("utf8").split(/\r?\n/).forEach((text, index) => found.push({ path: file.path, line: index + 1, text }));
  }
  return found;
}

/** Print a result list and give the exit code: 1 when something must be fixed, else 0. */
export function report(title, { problems = [], notes = [], passed = [] }, write = console.log) {
  write(title);
  for (const text of passed) write(`  OK       ${text}`);
  for (const text of notes) write(`  LOOK     ${text}`);
  for (const text of problems) write(`  PROBLEM  ${text}`);
  write(problems.length ? `Result: ${problems.length} problem(s) to fix.` : "Result: no problems found.");
  return problems.length ? 1 : 0;
}

export async function runMain(main) {
  try { process.exitCode = await main(process.argv.slice(2)); }
  catch (error) {
    if (!(error instanceof CannotCheck)) throw error;
    console.error(`NOT CHECKED: ${error.message}`);
    process.exitCode = 2;
  }
}
