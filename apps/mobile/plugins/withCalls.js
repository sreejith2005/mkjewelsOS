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
  // The number of each SIM, to take only official numbers' calls (0665).
  'android.permission.READ_PHONE_NUMBERS',
  'android.permission.READ_CALL_LOG',
  'android.permission.READ_MEDIA_AUDIO',
  // A WhatsApp call shows the contact's name: the phone's contacts turn it into the number (migration 0591).
  'android.permission.READ_CONTACTS',
  // Phone alerts without Firebase (migration 0600): shown in the shade, checked by a small foreground service that
  // starts again after a restart.
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  // Calls go up without a page (migration 0657): Android's question to run without battery limits, and a moment awake
  // after a call to send it.
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.WAKE_LOCK',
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
    // WhatsApp calls from WhatsApp's call notifications (migration 0591); Android binds it only once the person allows
    // notification access for JewelOS.
    app.service ||= [];
    if (!app.service.some(s => s.$['android:name'] === 'com.jewelos.mobile.calls.WhatsAppCallListener')) {
      app.service.push({
        $: { 'android:name': 'com.jewelos.mobile.calls.WhatsAppCallListener', 'android:exported': 'true', 'android:label': 'JewelOS WhatsApp calls',
             'android:permission': 'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE' },
        'intent-filter': [{ action: [{ $: { 'android:name': 'android.service.notification.NotificationListenerService' } }] }],
      });
    }
    // Phone alerts (migration 0600): the service that checks every minute, and the alarm / restart receiver.
    if (!app.service.some(s => s.$['android:name'] === 'com.jewelos.mobile.calls.AlertsService')) {
      app.service.push({
        $: { 'android:name': 'com.jewelos.mobile.calls.AlertsService', 'android:exported': 'false', 'android:foregroundServiceType': 'specialUse' },
        property: [{ $: { 'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE', 'android:value': 'Delivers JewelOS work notifications without Google push and hands over the calls of the office phone' } }],
      });
    }
    if (!app.receiver.some(r => r.$['android:name'] === 'com.jewelos.mobile.calls.AlertsReceiver')) {
      app.receiver.push({
        $: { 'android:name': 'com.jewelos.mobile.calls.AlertsReceiver', 'android:exported': 'true' },
        'intent-filter': [{ action: [
          { $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } },
          { $: { 'android:name': 'android.intent.action.MY_PACKAGE_REPLACED' } },
        ] }],
      });
    }
    // The after-call form floating over other apps (app 4): its own small task, kept out of recent apps.
    app.activity ||= [];
    if (!app.activity.some(a => a.$['android:name'] === 'com.jewelos.mobile.calls.CallSheetActivity')) {
      app.activity.push({
        $: { 'android:name': 'com.jewelos.mobile.calls.CallSheetActivity', 'android:exported': 'false', 'android:theme': '@android:style/Theme.DeviceDefault.Light.Dialog.NoActionBar',
             'android:taskAffinity': 'com.jewelos.mobile.callsheet', 'android:excludeFromRecents': 'true', 'android:launchMode': 'singleTask',
             'android:windowSoftInputMode': 'adjustResize', 'android:configChanges': 'orientation|screenSize|keyboardHidden' },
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
