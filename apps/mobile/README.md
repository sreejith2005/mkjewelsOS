# JewelOS for Android

The Android app is a thin native shell around the JewelOS web app: one
full-screen WebView of the deployed web origin (`EXPO_PUBLIC_JEWELOS_WEB_ORIGIN`),
so the app and the web are always the same build. Owner decision 2026-10-15; it
replaced the hand-written native screens, which are kept in Git under the tag
`mobile-native-archive`.

**A web deploy is an app update.** Every change to `apps/web` (or to the shared
packages the web bundles) reaches phones the next time the page loads. A new APK
is needed only for a change to this folder: the shell, `app.json`, permissions,
icons, or a native dependency.

What the shell does, and nothing more (`src/features/webShell/`):

| Concern | Behaviour |
|---|---|
| Sign-in | The page signs in and keeps its own session in the WebView's storage. The app holds no account session or JWT; recording uses only scoped expiring ingestion credentials. App backup is off, so that storage never leaves the phone. |
| Navigation | The top frame stays on the web origin. Other web addresses (including signed file links opened with `window.open`), `tel:`, `mailto:`, WhatsApp and other app links open outside the app. Anything else is blocked. |
| Downloads | A file the page builds in memory (`blob:`/`data:` with `<a download>`) is handed to the app and offered through Android's share sheet (15 MB cap, sanitised name). |
| Uploads, camera, microphone | The WebView's own file chooser and capture; Android asks for camera or microphone permission the first time. |
| Location (Attendance check-in) | `geolocationEnabled` on the WebView with `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`; Android asks the first time the Attendance page reads the position (migration 0587, since versionCode 21). The page sends the position to `attendance_punch`; the server clock decides the time. |
| Theme | The page reports its theme and colours; the status-bar and gesture-bar strips and the native dialogs follow. |
| Back button | Walks the page's history, then leaves the app. |
| Offline / crash | An offline banner, a "No connection" screen with retry, and a reload if Android stops the page's renderer. |
| Updates | The in-app update prompt (`src/features/appUpdate/`), unchanged. |
| Links into the app | `jewelos://<path>` and links on the web origin open that page. |
| Calling | `src/features/webShell/calls/` (migration 0588, `docs/CALLING.md`): dials a JewelOS call over the phone's own SIM, follows the call state (also with the app closed), reads the call log and the phone recorder's file, and uploads it to a one-time storage address. Its own bridge nonce; commands are parsed in `webShellBridge.ts`. App 2 (migration 0591): WhatsApp calls from WhatsApp's call notifications (`WhatsAppCallListener.kt`, notification access, contacts to turn a name into the number) and JewelOS coming to the front when a call ends (`CallPopup`, "Display over other apps"), each only once the person switches it on in Calls > Home > Phone setup. App 3 (migration 0594, `CALLS_BRIDGE_VERSION` 3): every call is read from Android's own call history (`CallStore.importHistory`, rows after the last `_ID` taken), so calls dialled from the phone's own dialler, received, missed and rejected are all logged; logging is switched on once from the page's **Allow call logging** sheet and cannot be switched off from the page; `calls.access` `app` opens the app's Android settings. Since 0595 a call goes to the page as soon as Android has written it and its recording follows within three minutes (`recording_wait`); JewelOS comes forward when a call with a client's number ends (`calls.mark` remembers them). App 4 (migration 0600, `CALLS_BRIDGE_VERSION` 4): when JewelOS is not on the screen, the after-call form opens in a small card over any app (`CallOverlay.kt`, `CallSheetActivity`: its own task, out of recent apps) showing the web page `/calls/sheet` with a per-card nonce and only the pending / status / ack / upload / mark commands; the app tells Android its web origin itself (`shellOrigin`), never the page. |
| Phone alerts | `calls/Alerts.kt` (migration 0600, no Firebase): the page registers the phone (`alerts.register` with a device id and secret from `register_push_device_v1`); `AlertsService` (foreground, `specialUse`) pulls new notifications every minute, `AlertsReceiver` every 15 minutes and after a restart or update, and each one shows in the phone's shade and opens its page. Sign-out unregisters. `calls.access` `battery` asks to run without battery limits, `autostart` (app 6) opens the phone maker's own list. |
| Calls without a page | `calls/CallSync.kt` (app 6, migration 0657, `docs/CALLING.md` "Calls in the background"): hands ended calls to `calls_phone_sync_v1` with the same device secret and compares the call history with JewelOS once an hour. A changed `.kt` file must be copied to `android/app/src/main/java/com/jewelos/mobile/calls/` too: the release builds that copy (`calls.sources.test.ts`). |

The web knows it is inside the app from the `JewelOSApp/1` user-agent token. It
does not change its behaviour for it today.

---

## Prerequisites on this machine

Everything below is already installed on the current development host; the
versions are recorded so a second machine can be set up to match.

| Tool | Version | Notes |
|---|---|---|
| Node | 24.17.0 | `>=20.19.0` is the workspace minimum |
| pnpm | 11.20.0 | `packageManager` in the root `package.json` |
| JDK | Temurin 17 | Expo SDK 57 requires 17; newer JDKs are not supported by this Gradle |
| Android SDK | `C:\Android` | `ANDROID_HOME` must point here |
| Build tools | 36.0.0 | plus platform `android-36` |
| NDK | 27.1.12297006 | needed by React Native's C++ codegen |

`android/local.properties` is untracked and must contain the SDK path with
forward slashes:

```properties
sdk.dir=C:/Android
```

---

## Environment configuration

`apps/mobile/.env` (untracked) holds one value, copied from `.env.example`:

```bash
EXPO_PUBLIC_JEWELOS_WEB_ORIGIN=https://app.mkjewels.net
```

It is **required for a release**: `scripts/release-mobile.ps1` refuses to build
without a valid https origin and prints the value it uses. A debug build may use
a local `http://10.0.2.2:<port>` (emulator) or LAN address. It is inlined **at
build time**, so changing it needs a rebuild and a new release; installed apps
keep the origin they were built with. Nothing secret belongs in this file: it is
compiled into an APK anyone can download.

---

## Development on a physical device

The physical phone is the primary target; no emulator is required.

```powershell
# 1. Install. The mobile app has its own install, separate from the pnpm
#    workspace — see "Why this app installs with npm" below.
pnpm.cmd install          # from the repository root — the workspace: web and packages/*
cd apps\mobile
npm install               # this app installs with npm, not pnpm

# 2. On the phone: Settings › About phone › tap "Build number" seven times,
#    then Settings › System › Developer options › USB debugging.
#    Connect over USB-C and accept the "Allow USB debugging?" prompt.

# 3. Confirm the host can see it. The device must be listed as `device`,
#    not `unauthorized` (accept the prompt) and not `offline` (replug).
npm run devices

# 4. Build, install, and launch, starting Metro alongside it
npm run android

# 5. Watch the JavaScript logs in a second terminal
npm run logs
```

**Reloading.** Press `r` in the Metro terminal, or shake the device. If the
shake gesture is awkward, `adb shell input keyevent 82` opens the developer
menu.

**When a reload is not enough.** Metro only reloads JavaScript. Re-run
`run android` after any of these:

- adding or removing a native dependency;
- changing `app.json`, a config plugin, or anything under `android/`;
- changing a value in `.env`.

**If the device is not detected.** `adb kill-server; adb start-server`, then
replug. A cable that only supplies power will charge the phone and never appear
in `adb devices`. A device listed as `unauthorized` needs the "Allow USB
debugging?" prompt accepted on an unlocked screen.

**Careful with `tsconfig.json#paths`.** Expo's Metro resolves runtime imports
through it, not just types. A mapping added for the type-checker's benefit will
silently redirect a real import — pointing `react` at `@types/react` produces
`Unable to resolve "react" from "App.tsx"`, because that package has no runtime
entry. Keep `paths` to genuine source aliases such as `@/*`.

---

## Checks

```powershell
cd apps\mobile
npm run typecheck
npm test
```

The tests cover the pure modules: the shell's navigation and message rules
(`webShellBridge.test.ts`), the update manifest, and the theme. The page script
the shell injects is plain ES2017 in `webShellBridge.ts`; keep it small and
dependency-free.

## Building an APK

Releases are built, signed and published only by `scripts/release-mobile.ps1`
(`docs/MOBILE_RELEASE_GUIDE.md`). `npm run apk:debug` builds a debug APK for a
USB-connected test phone; it expects Metro unless bundled.

### Why this app installs with npm

This is the one structural oddity in the repository, and it exists for a
measured reason.

React Native's Android build compiles third-party C++, and CMake names every
object file after the full path of its source. pnpm's isolated layout routes
that through `node_modules/.pnpm/<name>@<version>_<32-char hash>/node_modules/`,
and the result runs past Windows' 260-character limit. `ninja` then fails with
`Filename longer than 260 characters`, or loops until it gives up with
`manifest 'build.ninja' still dirty after 100 tries`. Enabling `LongPathsEnabled`
in the registry does not help: the NDK's `ninja.exe` is not long-path aware.

Measured object path for the same source file, against that 260 limit:

| Checkout | node_modules | Length | |
|---|---|---|---|
| `C:\Users\...\MKJewelOS\jewelos` | pnpm isolated | 442 | fails |
| `C:\Users\...\MKJewelOS\jewelos` | flat | 282 | fails |
| `C:\jos` | pnpm isolated | 374 | fails |
| `C:\jos` | flat (npm) | **214** | builds |

Both changes were needed. Two other approaches were tried and rejected:

- **Hoisting the whole pnpm workspace** (Expo's usual advice for pnpm). It
  shortens the paths, but this repository carries two React majors — 18 for the
  web app, 19 for React Native — and hoisting leaves two React 18 directories on
  disk: `apps/web/node_modules/react` and the one nested beside
  `@testing-library/react`. Two directories are two module instances, two hook
  dispatchers, and a null `useState` in all 90 web render tests. Vitest aliases
  cannot reach Testing Library's CommonJS `require`.
- **`nodeLinker: hoisted` for this app alone.** pnpm still keeps
  peer-resolved packages — `react-native` and every native library among them —
  under `.pnpm/`, so the long segment survived and the build still failed.

npm produces a genuinely flat tree, so `react-native`, `expo-modules-core`, and
the native libraries sit directly in `apps/mobile/node_modules`. The shared
`@jewelos/*` packages are linked from the pnpm workspace with `file:` specifiers,
so their own dependencies still resolve out of the workspace install and there is
still exactly one copy of the business logic.

The web app's install is untouched by all of this, and its tests stay green.

**Consequence to remember:** this app is not a pnpm workspace member. Use `npm`
inside `apps/mobile`, or the `mobile:*` scripts from the repository root.
`pnpm --filter mobile` will not find it.

---

## How the code is arranged

```text
App.tsx                     theme, error boundary, the web shell, the update prompt
index.js                    Expo entry point
plugins/                    config plugins applied during prebuild
src/
  config/env.ts             the only reader of EXPO_PUBLIC_* values
  features/webShell/        the WebView screen, its rules, and download saving
  features/appUpdate/       the in-app update prompt and installer
  lib/                      logging, the offline banner
  theme/                    the native palette (from @jewelos/ui-tokens) for the shell's own screens
  ui/                       the few components the shell's own screens use
```

Keep it this small. A feature belongs in the web app; native code is only for
what a web page cannot do on a phone.

## Recording pilot native service

The single WebView remains the only product UI. Approved recording capture is
implemented by a narrow Kotlin `AudioRecord` microphone foreground service in
`src/features/webShell/native`; `plugins/withRecorder.js` installs these same
sources, permissions, module registration and synthetic instrumentation tests
when prebuilding. Do not edit only the generated Android copy. Android 8/API26+
is required for this recorder; older supported shell devices receive a rejection.

Recorder commands require the existing allowed origin and a native-generated
32-byte bridge nonce injected only into the top frame. The shell waits for
that capability before mounting the WebView; older APKs keep their normal UI
without advertising native recording. Navigation restrictions remain in force.

SDK57/RN0.86 uses the legacy native-module interoperability layer for
`RecorderPackage` registration. No Expo Audio or Siteed dependency was added:
Expo Audio background capture alone does not establish durable chunk journaling,
ACK/replay or capture independent of the RN runtime. Here Android `AudioRecord`
produces PCM directly into private Android Keystore AES-GCM chunk files. HTTPS
uploads continuously drain those chunks in order; SHA-256 acknowledgements precede
deletion. Pending audio is never evicted. The 64 MiB limit pauses capture before
capacity is exhausted; four hours of captured samples is the session limit.
Background continuity, runtime interoperability and OEM interruption behaviour
remain physical-device release gates, not conclusions from a Kotlin compile.

The web sends only an opaque expiring ingestion ticket and scope; its JewelOS
JWT stays in the WebView. Tickets and five-minute leases are memory-only. If a
lease expires during an extended offline period or the process dies, reopen
JewelOS to refresh the ticket for the **same** session. Audio stays encrypted on
the device. No microphone auto-restart occurs after a crash. Reload recovery uses
`recorder.status` without requiring the page to know the native session first.
Resume remains a deliberate visible activity action. A notification Stop flushes
and commits without relying on the page remaining alive.

Internal native validation (not a public APK release):

```powershell
# apps/mobile; JDK17 and ANDROID_HOME as above
npm test
npm run typecheck
cd android
.\gradlew.bat :app:compileDebugKotlin :app:compileDebugAndroidTestKotlin --no-daemon
# Dedicated synthetic debug test device only; does not use a production account:
.\gradlew.bat :app:connectedDebugAndroidTest --no-daemon
```

`src/features/webShell/nativeTests/jvm/run.sh` runs the real `RecorderService.kt` on a computer, 200 rounds of Pause and Continue with a bad
connection (needs `kotlinc` and the `org.json` jar). It proves the order of commands, not a phone's microphone.

Physical test matrix before the documented release script:

| Test | Required observation |
|---|---|
| Deny microphone or notifications | Clear permission error; no microphone/foreground service starts |
| Start from visible screen | Red web state, timer/meter; persistent microphone notification with Stop |
| Home, lock and battery saver for 10 minutes | Ordered chunks reach same durable session, or explicit interruption; measure OEM behaviour |
| Incoming call / another app takes microphone | Partial chunk preserved, Needs attention; no automatic resume |
| Airplane mode then reconnect | Local queue grows; ordered replay with no duplicate sequences/hash conflicts |
| Offline longer than lease | Audio retained; fresh ticket needed on return to JewelOS; no new conversation |
| WebView route/reload/renderer restart | Native capture continues; status recovers same session |
| Kill process / force stop then relaunch | Encrypted queue recovered; Needs attention, same session, deliberate resume/save |
| Notification Stop with WebView background | Final partial ACK then commit; Saving -> Processing; no lost last samples |
| Queue full | Capture pauses; prior unacknowledged bytes remain, no eviction |
| Clear app data / uninstall | Explain that Android removes local app storage; upload before either action |

Measure actual provisional end-of-audio lag p50/p95 with concurrent warm/cold
workers and reconnects; no latency claim is implied by two-second native chunks.
No signed production release until staging ingestion, authorization, these
physical tests and the repo release gates pass. Use only
`scripts/release-mobile.ps1`; no version bump or public replacement APK is part
of this implementation validation.
