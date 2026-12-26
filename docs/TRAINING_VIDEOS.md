# Training Videos and the first-run journey

Owner request 2026-12-24: a section at the end of the menu with a how-to video for every section, shown by what each
person can open, and a short journey the first time JewelOS opens on a device.

## What people see

- **Training Videos** (`/training`, last in the menu, group Help): one narrated video per section, for a phone and for a
  computer. A phone opens the phone version by itself; **Phone** and **Computer** switch. The steps of the video are
  written below it. **Search videos** finds a lesson by a word. **Play all** runs the person's lessons one after another:
  that is the full video of their role.
- **Before the first sign-in** on a new installation: Welcome, Sign in, Then a short tour (Skip, Back, Next).
- **After the first sign-in** on that device: the person's main sections, each with **Watch video**, then **Change
  password** and **Start**. **Show the tour** in Training Videos opens it again.

## Who sees which lesson

`packages/core/src/training/index.ts` is the list. A lesson names its section and, for lessons about managing others, a
permission. `trainingLessonsFor` asks the same section and permission checks as the menu, so access changed in Permission
management or a section switched off in Developer Mode changes the lessons too. There is no list of roles. By default:

| Role | Lessons besides Getting started, Home, Tasks, Attendance, Notifications, Reports, Ask Kiara, Settings |
|---|---|
| Staff | Forms Library, FMS |
| CRM department | Forms Library, FMS, Calls, CRM |
| Doer | FMS |
| Housekeeping | none |
| HR | Team attendance, Task Control, Users |
| Manager | Forms Library, FMS, Calls, CRM, Team attendance, Task Control, Users, Marketing, Store Intelligence |
| Admin | as Manager |
| Super Admin | everything, with Dropdown Master and Permissions and Developer Mode |

The permission is `training.view` (**Open Training Videos**, category Help), on for every role, changeable like any
section. The section has one Developer Mode switch, which also closes the journey. It has no table and no function
(migration 0617 adds only the permission, the switch and the place in a saved menu order).

## Where things are kept

- Recordings: `apps/web/public/assets/training-2026-12/<lesson>-<phone|computer>.mp4`, with `.vtt` captions and a `.jpg`
  picture. The site keeps `/assets/` files for a year, so **a new recording goes in a new folder** and `FOLDER` in
  `features/training/videoFiles.ts` changes with it, as do the lengths there.
- They are static files that anyone with the address could open, so they show **sample data only**: invented people and
  numbers from a local database. Never record production.
- They are loaded only when a lesson is played (`preload="none"`), outside the JavaScript budgets.
- That the journey was shown is kept on the device (`jewelos.welcome.v1`, `jewelos.tour.v1.<person>`), because it belongs
  to the installation. A new phone or browser shows it once more.
- The daily checklist and the notification question wait until the tour is closed.

## When a screen changes

1. Change the lesson's steps in `packages/core/src/training/index.ts` and record that lesson again, both shapes.
2. A new section needs a lesson, and its recordings; `features/training/training.test.tsx` fails while a file is missing.
3. Update `training` in `appHelp.ts` if a label on the page changes.

## To record again

- Store Intelligence (`store_intelligence`, phone and computer): the tabs and the chat page changed on 2026-12-26 (0649).
  `pnpm.cmd seed:store-intelligence` fills a local database with invented chats for it.

## Limits

- The narration and captions are in English.
- The Android app has no full-screen button for a video (`allowsFullscreenVideo` is off in the shell); the phone version
  is recorded tall so that it fills the page.
