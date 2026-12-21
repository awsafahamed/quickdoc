// Applies Tabibi's native settings to the generated Android and iOS projects.
// Safe to run repeatedly (after `cap add`, `cap sync`, or upgrading Capacitor).
import { readFile, writeFile } from 'node:fs/promises';

const app = process.argv[2] === 'rider' ? 'rider' : 'customer';
const rider = app === 'rider';

async function edit(path, change) {
  const before = await readFile(path, 'utf8');
  const after = change(before);
  if (after !== before) await writeFile(path, after);
}

// ── Android ──────────────────────────────────────────────────────────────
const permissions = [
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  // Android 13+ asks the person before showing order and delivery alerts.
  'android.permission.POST_NOTIFICATIONS',
  // Fingerprint / face sign-in.
  'android.permission.USE_BIOMETRIC',
  ...(rider ? ['android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_LOCATION'] : []),
];
await edit('android/app/src/main/AndroidManifest.xml', (xml) => {
  for (const permission of permissions) {
    if (!xml.includes(`"${permission}"`)) xml = xml.replace('<uses-permission android:name="android.permission.INTERNET" />', `<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="${permission}" />`);
  }
  // Deep link back from the system browser after Google sign-in: lk.tabibi.<app>://auth?google_code=…
  const scheme = `lk.tabibi.${app}`;
  if (!xml.includes(`android:scheme="${scheme}"`)) {
    xml = xml.replace(/(<category android:name="android\.intent\.category\.LAUNCHER" \/>\s*<\/intent-filter>)/, `$1
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="${scheme}" android:host="auth" />
            </intent-filter>`);
  }
  // Push notifications: the status-bar icon, its accent colour and the high-importance channel
  // Firebase uses when a message arrives while the app is closed.
  if (!xml.includes('default_notification_icon')) {
    xml = xml.replace(/(\n\s*<activity)/, `
        <meta-data android:name="com.google.firebase.messaging.default_notification_icon" android:resource="@drawable/ic_stat_tabibi" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_color" android:resource="@color/notification_accent" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="tabibi-alerts" />$1`);
  }
  if (!xml.includes('android.hardware.location.gps')) xml = xml.replace('</manifest>', '    <uses-feature android:name="android.hardware.location.gps" android:required="false" />\n</manifest>');
  return xml;
});

await edit('android/app/build.gradle', (gradle) => {
  // Version numbers come from CI (VERSION_CODE must increase with every Play Store upload).
  gradle = gradle.replace(/versionCode \d+/, 'versionCode((System.getenv("VERSION_CODE") ?: "1").toInteger())')
    .replace(/versionName "[^"]*"/, 'versionName(System.getenv("VERSION_NAME") ?: "1.0.0")');
  if (!gradle.includes('signingConfigs')) {
    // Release signing uses an upload keystore supplied through environment variables (never committed).
    gradle = gradle.replace('    buildTypes {\n        release {', `    signingConfigs {
        release {
            def keystore = System.getenv("ANDROID_KEYSTORE_PATH")
            if (keystore) {
                storeFile file(keystore)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            if (System.getenv("ANDROID_KEYSTORE_PATH")) signingConfig signingConfigs.release`);
  }
  return gradle;
});

// ── iOS ──────────────────────────────────────────────────────────────────
const strings = {
  NSLocationWhenInUseUsageDescription: rider
    ? 'Tabibi Rider uses your location to offer nearby deliveries and to show customers where their delivery is.'
    : 'Tabibi uses your location to fill in your delivery address and find print shops near you.',
  NSFaceIDUsageDescription: 'Tabibi uses Face ID so you can sign in quickly and securely.',
  NSCameraUsageDescription: 'Tabibi uses the camera when you choose to photograph a document to print.',
  NSPhotoLibraryUsageDescription: 'Tabibi opens your photos when you choose an image to print.',
  ...(rider ? {
    NSLocationAlwaysAndWhenInUseUsageDescription: 'While a delivery is in progress, Tabibi Rider keeps sharing your location with the customer even when the app is in the background.',
    NSLocationAlwaysUsageDescription: 'While a delivery is in progress, Tabibi Rider keeps sharing your location with the customer even when the app is in the background.',
  } : {}),
};
await edit('ios/App/App/Info.plist', (plist) => {
  let entries = '';
  for (const [key, value] of Object.entries(strings)) {
    if (!plist.includes(`<key>${key}</key>`)) entries += `\t<key>${key}</key>\n\t<string>${value}</string>\n`;
  }
  if (!plist.includes('<key>ITSAppUsesNonExemptEncryption</key>')) entries += '\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>\n';
  if (!plist.includes('<key>CFBundleURLTypes</key>')) entries += `\t<key>CFBundleURLTypes</key>\n\t<array>\n\t\t<dict>\n\t\t\t<key>CFBundleURLSchemes</key>\n\t\t\t<array>\n\t\t\t\t<string>lk.tabibi.${app}</string>\n\t\t\t</array>\n\t\t</dict>\n\t</array>\n`;
  if (rider && !plist.includes('<key>UIBackgroundModes</key>')) entries += '\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>location</string>\n\t</array>\n';
  return entries ? plist.replace(/<\/dict>\s*<\/plist>\s*$/, `${entries}</dict>\n</plist>\n`) : plist;
});

// Push notifications: hand the APNs device token to Capacitor's push plugin, and declare the
// capability (used when the app is signed for TestFlight / the App Store).
await edit('ios/App/App/AppDelegate.swift', (swift) => {
  if (swift.includes('didRegisterForRemoteNotificationsWithDeviceToken')) return swift;
  return swift.replace(/\n}\s*$/, `

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
}
`);
});
await writeFile('ios/App/App/App.entitlements', `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>aps-environment</key>
\t<string>development</string>
</dict>
</plist>
`);

console.log(`Native settings applied for the ${app} app`);
