const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withMainApplication, withDangerousMod } = require('expo/config-plugins');

/**
 * JewelOS Calling (migration 0588, docs/CALLING.md): dialling over the phone's own SIM, following call state, reading
 * the call log and the phone recorder's files. The native sources live in src/features/webShell/calls and are copied
 * into the generated project, like the recorder's.
 */
const PERMISSIONS = [
  'android.permission.CALL_PHONE',
  'android.permission.READ_PHONE_STATE',
  'android.permission.READ_CALL_LOG',
  'android.permission.READ_MEDIA_AUDIO',
];

module.exports = function withCalls(config) {
  config = withAndroidManifest(config, mod => {
    const manifest = mod.modResults.manifest;
    manifest['uses-permission'] ||= [];
    for (const name of PERMISSIONS) {
      if (!manifest['uses-permission'].some(p => p.$['android:name'] === name)) manifest['uses-permission'].push({ $: { 'android:name': name } });
    }
    // The phone's recordings on Android 12 and older (Android 13+ reads them with READ_MEDIA_AUDIO).
    manifest['uses-permission'] = manifest['uses-permission'].filter(p => p.$['android:name'] !== 'android.permission.READ_EXTERNAL_STORAGE');
    manifest['uses-permission'].push({ $: { 'android:name': 'android.permission.READ_EXTERNAL_STORAGE', 'android:maxSdkVersion': '32' } });
    const app = manifest.application[0];
    app.receiver ||= [];
    if (!app.receiver.some(r => r.$['android:name'] === 'com.jewelos.mobile.calls.CallStateReceiver')) {
      app.receiver.push({
        $: { 'android:name': 'com.jewelos.mobile.calls.CallStateReceiver', 'android:exported': 'true' },
        'intent-filter': [{ action: [{ $: { 'android:name': 'android.intent.action.PHONE_STATE' } }] }],
      });
    }
    return mod;
  });
  config = withMainApplication(config, mod => {
    if (!mod.modResults.contents.includes('add(com.jewelos.mobile.calls.CallsPackage())')) {
      mod.modResults.contents = mod.modResults.contents.replace('PackageList(this).packages.apply {', 'PackageList(this).packages.apply {\n          add(com.jewelos.mobile.calls.CallsPackage())');
    }
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const target = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java/com/jewelos/mobile/calls');
    fs.mkdirSync(target, { recursive: true });
    const source = path.join(mod.modRequest.projectRoot, 'src/features/webShell/calls');
    for (const file of fs.readdirSync(source).filter(f => f.endsWith('.kt'))) fs.copyFileSync(path.join(source, file), path.join(target, file));
    return mod;
  }]);
};
