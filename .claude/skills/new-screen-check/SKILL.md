---
name: new-screen-check
description: Check that a new or changed JewelOS screen, tab, section, button or permission has everything the repository requires with it. Use after building or renaming any part of the web app, before opening or updating its pull request.
---

# New screen check

## Steps

1. Run `node scripts/checks/check-new-screen.mjs`. Exit 1 means something is missing; exit 2 means nothing was checked.
2. Read the branch's diff yourself. The script sees new sections, parts, screen files and permissions. It cannot see a new tab or button inside an existing file, or a changed label.
3. For everything new, confirm each point. The rules are in `AGENTS.md` ("Keeping Ask Kiara current", "Keeping Developer Mode current", "Keeping Permission management current"); follow them there.
   - **Developer Mode:** its switch exists and the screen asks it. Steps: `docs/DEVELOPER_MODE.md`.
   - **Permission:** which key covers finding, opening, reading and each action, and that the database enforces it.
   - **Kiara:** the help uses the exact words on screen. `docs/ASK_KIARA_APP_HELP_REVIEW.md` is not clean UTF-8: append to it, never rewrite it.
   - **Regression checklist** and the area's own document.
   - **One work item:** a task, form or FMS step opens from Home, Notifications, Tasks and a direct link.
4. Fix what is missing, if the task was to build the screen. If the task was only to review, report it.
5. Run the focused tests: `pnpm --filter @jewelos/core test` and `pnpm --filter web test` (on Windows `pnpm.cmd`).
6. Open the screen at 390 px and on a computer, in both themes, as an allowed and a refused person, with local made-up data. If that is not possible here, say so.

## Limits

- "No problems found" means the files are there. It does not mean the words, access or look are right.
- Do not add a switch, permission or help text just to satisfy the script. Say why it is not needed.
- Never test on production.

## Report

What is new, what was missing and is now fixed, which permission covers it, and what was not tested.
