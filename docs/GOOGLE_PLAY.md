# Google Play build

The app staff use is the APK of `scripts/release-mobile.ps1`. Google Play gets its own bundle from the same commit:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-play.ps1
```

- Run it from `main` after the normal release, so both have the same `versionCode`. It publishes nothing; upload the `.aab` in Play Console.
- `-PjewelosPlay=true` adds `apps/mobile/android/app/src/play/AndroidManifest.xml`, which removes `REQUEST_INSTALL_PACKAGES` (Play forbids
  self-updates) and `READ_MEDIA_IMAGES`. `updatesItself()` reads the installed manifest, so the update prompt never appears in that build.
- **Signing.** In Play App Signing provide the existing release key before anyone installs from Play. With a key made by Google the Play
  version cannot install over the APK.
- Start with Internal testing (100 people). Before a public release: a privacy policy link and explanation screens in the app, and an owner
  decision on call recordings, the battery question and the card over other apps. Google names call recording as an invalid use of call log access.
- Not proven yet: the bundle has not been built or installed (2026-12-28); Gradle could not run where this was written.
