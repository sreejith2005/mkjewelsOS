# Reusable checks for JewelOS work

Three jobs came up in almost every change, so each is now a script and a skill. The script does the part that has one
right answer. The skill tells the AI assistant what to read and judge, and when to stop.

| Check | Say or type | Script alone |
|---|---|---|
| Is this branch ready to go live? | `/release-check` | `pnpm.cmd check:release` |
| Is this migration number free? | `/migration-number-check` | `pnpm.cmd check:migrations` |
| Does the new screen have everything it needs? | `/new-screen-check` | `pnpm.cmd check:new-screen` |

In Claude Code, started in this repository, the skills load by themselves, and plain words work too ("is this ready to
merge?"). Another assistant can read `.claude/skills/<name>/SKILL.md` as ordinary instructions. Nothing to install: the
scripts need only Node and Git; `check:release` also needs `pnpm.cmd install` done once.

## What happens

```text
migration number   live list (read only) + main + other branches  ->  free, or a clash and what to rename
new screen         changes against main                           ->  what is missing  ->  the assistant judges the rest
release            numbers + screens + secrets + GitHub's tests   ->  report  ->  the assistant reviews  ->  STOP: owner decides
```

- **Nothing runs by itself.** There is no Git hook, schedule or GitHub trigger. A check runs when a person or the assistant starts it.
- **Nothing is changed.** The scripts read Git and files. `--fetch` updates Git's copy of the other branches. `check:release`
  also runs the tests and build, and writes `.local/release-check.md`, which stays out of Git.
- **The owner decides** every merge, database push, function deploy, Android release and secret change.

## Options and results

| Option | For | Meaning |
|---|---|---|
| `--ledger file.json` | migrations, release | The live migration list, as the Supabase connector's `list_migrations` returns it. Without it, production is reported as not checked |
| `--fetch` | migrations, release | Run `git fetch` first |
| `--days 45` | migrations | How far back to look at other branches |
| `--quick` | release | Leave out the tests and build; they are reported as not run |
| `--base <commit>` | new screen | Compare with something other than `origin/main` |

Result code: 0 no problem, 1 something to fix, 2 the check could not run (never the same as passed).

## Limits

- Branches that were never pushed cannot be seen.
- The new screen check sees new sections, parts, permissions and files named `...Page`, `...Tab` or `...Workspace`. A
  button or tab added inside an existing file needs the skill's own reading.
- The secrets check knows common key shapes only.
- None of them tests the database rules, a real phone or the live site.

## Keeping it working

- `check:release` reads its commands from `.github/workflows/ci.yml`. A new kind of command there stops the check until it
  is allowed in `ciCommands` in `scripts/checks/release-check.mjs`.
- If the page, switch or permission lists move, update `FILES` in `scripts/checks/check-new-screen.mjs`. It reports a
  problem when it can no longer read them.
- After a change to a script run `pnpm.cmd check:scripts`.
- Rules live in `AGENTS.md`. Change a rule there, not in a skill.

## Switching off or removing

- One skill, for yourself: in `.claude/settings.local.json` add `{"skillOverrides": {"release-check": "off"}}`.
- One skill, for everyone: delete its folder in `.claude/skills`.
- Everything: delete the three skill folders, `scripts/checks`, this file, its row in `AGENTS.md`, the four `check:`
  lines in `package.json` (not `check:web-performance`), and put `.claude/` back in `.gitignore`. Nothing else uses them.
