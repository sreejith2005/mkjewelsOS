// New screen check: finds screens, sections, parts and permissions this branch adds, and what JewelOS requires with them.
// Reads only. It looks at which files and keys are there; whether the words and access are right is for the reviewer.
//   node scripts/checks/check-new-screen.mjs [--base origin/main]
// Exit: 0 nothing missing, 1 something missing, 2 could not check.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { addedLines, branchChanges, git, readOptions, report, runMain } from "./git.mjs";

export const FILES = {
  pages: "packages/core/src/roleMenu.ts",
  parts: "packages/core/src/settings/featureRegistry.ts",
  permissions: "packages/core/src/permissions/catalog.ts",
  help: "packages/core/src/assistant/appHelp.ts",
  helpReview: "docs/ASK_KIARA_APP_HELP_REVIEW.md",
  regression: "docs/REGRESSION_CHECKLIST.md",
};

const withoutComments = (source) => source.replace(/^\s*\/\/.*$/gm, "");
export const pageIds = (source) => [...(/PAGE_IDS = \[([\s\S]*?)\] as const/.exec(withoutComments(source))?.[1] ?? "").matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
export const partIds = (source) => [...withoutComments(source).matchAll(/\bnode\(\s*"([a-z0-9_.]+)",\s*"[a-z0-9_.]+",\s*"(?:[^"\\]|\\.)*"(,\s*true)?/g)].map((match) => ({ id: match[1], server: Boolean(match[2]) }));
export const permissionKeys = (source) => [...withoutComments(source).matchAll(/(?:\bkey:\s*|\bmodulePermission\(\s*)"([a-z0-9_.]+)"/g)].map((match) => match[1]);

const isTest = (file) => /\.(test|spec)\.tsx?$/.test(file) || file.startsWith("supabase/tests/");
const isScreen = (file) => /^apps\/web\/src\/(pages|features)\/.*\.tsx$/.test(file) && !isTest(file);

/**
 * @param before/now  the contents of FILES on main's side and here
 * @param files       changed files [{ status, path }]
 * @param web         all web source that is not a test, as one text
 * @param sql         the lines this branch adds to migrations, as one text
 */
export function checkNewScreen({ before, now, files, web, sql }) {
  const problems = [], notes = [], passed = [];
  const fresh = (list, old) => list.filter((item) => !old.includes(item));
  const pages = fresh(pageIds(now.pages), pageIds(before.pages));
  const oldParts = partIds(before.parts).map((part) => part.id);
  const parts = partIds(now.parts).filter((part) => !oldParts.includes(part.id));
  const permissions = fresh(permissionKeys(now.permissions), permissionKeys(before.permissions));
  const screens = files.filter((file) => file.status === "A" && isScreen(file.path) && /(Page|Tab|Workspace)\.tsx$/.test(file.path)).map((file) => file.path);
  const changedScreens = files.filter((file) => file.status !== "D" && isScreen(file.path));
  const changed = (file) => files.some((item) => item.path === file && item.status !== "D");
  const isNew = pages.length + parts.length + screens.length > 0;

  for (const id of pages) passed.push(`New section found: ${id}`);
  for (const part of parts) passed.push(`New part found: ${part.id}`);
  for (const file of screens) passed.push(`New screen file found: ${file}`);
  for (const key of permissions) passed.push(`New permission found: ${key}`);

  if (!isNew && !permissions.length) {
    passed.push(changedScreens.length ? "No new section, part, screen file or permission found" : "This branch changes no web screen");
    if (changedScreens.length) {
      notes.push(`${changedScreens.length} existing screen file(s) changed. A new tab or button inside them cannot be seen by this check: go through the list yourself`);
      if (!changed(FILES.help)) notes.push("Kiara's help did not change. Right only if no label, button or step changed");
    }
    return { problems, notes, passed, isNew };
  }

  const mentions = (text, key) => text.includes(`"${key}"`) || text.includes(`'${key}'`);
  if (isNew) {
    const needs = (file, text) => (changed(file) ? passed.push(`${text}: changed`) : problems.push(`${text} did not change: ${file}`));
    needs(FILES.help, "Kiara's help");
    needs(FILES.helpReview, "Kiara's help review document");
    needs(FILES.regression, "Regression checklist");
    if (screens.length && !parts.length && !pages.length) notes.push("No new Developer Mode switch. Right only if this screen belongs to a part that already has one: name that part in the pull request");
    if (!permissions.length) notes.push("No new permission. Name the existing one that covers this screen in the pull request");
    if (!files.some((file) => file.status !== "D" && /^(apps\/web|packages)\/.*\.(test|spec)\.tsx?$/.test(file.path))) problems.push("No web or core test was added or changed");
  }
  for (const part of parts) {
    if (!sql.includes(`'${part.id}'`)) problems.push(`Part ${part.id}: no new migration adds it to feature_registry()`);
    // A store's or section's ids are sometimes built from pieces, so a missing exact id is a question, not a fault.
    if (!mentions(web, part.id)) notes.push(`Part ${part.id}: no screen names it directly. Check that the screen asks useFeature, or builds the id`);
    if (part.server && !new RegExp(`assert_feature_enabled\\(\\s*'+${part.id.replaceAll(".", "\\.")}'+`).test(sql)) {
      notes.push(`Part ${part.id} is marked as checked by the server, but no new SQL calls assert_feature_enabled for it directly`);
    }
  }
  for (const key of permissions) {
    if (!sql.includes(key)) problems.push(`Permission ${key}: no new migration adds it to the database`);
    if (!files.some((file) => file.status !== "D" && file.path.startsWith("supabase/tests/"))) problems.push(`Permission ${key}: no database test was added for allowed and denied`);
  }
  notes.push("By hand: open it at 390 px, in both themes, as someone allowed and someone refused, and from more than one place (Home, Notifications, Tasks, a direct link)");
  return { problems: [...new Set(problems)], notes, passed, isNew };
}

export function checkBranch(root, baseRef = "origin/main") {
  const changes = branchChanges(root, baseRef);
  const before = {}, now = {};
  for (const [name, file] of Object.entries(FILES)) {
    before[name] = git(root, ["show", `${changes.base}:${file}`], { allowFail: true }) ?? "";
    now[name] = existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), "utf8") : "";
  }
  const web = git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "apps/web/src"]).split("\0")
    .filter((file) => /\.tsx?$/.test(file) && !isTest(file) && existsSync(path.join(root, file)))
    .map((file) => readFileSync(path.join(root, file), "utf8")).join("\n");
  const sql = addedLines(root, changes, (file) => file.startsWith("supabase/migrations/")).map((item) => item.text).join("\n");
  const result = checkNewScreen({ before, now, files: changes.files, web, sql });
  // If the files were reorganised, finding nothing would look like a pass.
  for (const [name, read] of [["pages", pageIds], ["parts", partIds], ["permissions", permissionKeys]]) {
    if (!read(now[name]).length) result.problems.push(`This check can no longer read ${FILES[name]}. Update scripts/checks/check-new-screen.mjs`);
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runMain((argv) => {
    const { base } = readOptions(argv, { values: ["base"] });
    return report("New screen check", checkBranch(git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim(), base));
  });
}
