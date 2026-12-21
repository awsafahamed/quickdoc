# Tabibi mobile apps (iOS and Android)

There are two store apps, built with [Capacitor](https://capacitorjs.com):

| App | Folder | Bundle / application ID | Opens |
| --- | --- | --- | --- |
| **Tabibi** (customers) | `mobile/customer` | `lk.tabibi.customer` | `https://customer-web-murex-seven.vercel.app/app` |
| **Tabibi Rider** | `mobile/rider` | `lk.tabibi.rider` | `https://rider-web-blue.vercel.app/` |

## How the apps work

Each app is a native shell (Swift on iOS, Java on Android) that shows the live Tabibi web app in a full-screen web view.
- **Web releases reach the apps immediately.** When `customer-web` or `rider-web` is deployed, the change appears in the apps without a store update. Only native changes need a new store build: permissions, plugins, icons, or the Capacitor version.
- **Native features.** The web code talks to the phone through `apps/*/app/native.ts`, which falls back to normal web APIs in a browser:
  - Phone GPS, used for the "My current location" address and to find nearby shops.
  - Rider apps only: background location while a rider is online or on a delivery. On Android a "Delivery in progress" notification shows while it runs, and on iOS the background location mode is used. Customers keep seeing the rider move on the map even when the rider's screen is off.
- **Built-in pages.** Each app has its own icon and splash screen, plus an offline page with **Try again** when there is no connection.
- **Device behaviour handled by the shell:** the Android back button; file pickers for PDFs, Office files, photos and the camera; phone (`tel:`) links; map links, which open the Maps app; and external downloads, which open the system browser.
- **Start screen.** The customer app starts at `/app`. Signed-in people go straight to their dashboard. Everyone else sees **Create account / Sign in / Continue as guest**.

## Get a test APK (Android)

The **Mobile apps** GitHub Action builds both apps on every change in `mobile/`.
1. Go to **GitHub → Releases** and open the newest **Tabibi mobile apps 1.0.N** release.
2. On your Android phone, download `Tabibi-customer-1.0.N-test.apk` or `Tabibi-rider-1.0.N-test.apk`.
3. Open the downloaded file, and allow your browser to install apps when Android asks.

Runs on other branches put the APKs under **Actions → Mobile apps → (run) → Artifacts** instead. You can also start a build by hand from **Actions → Mobile apps → Run workflow**.

> Test APKs are signed with a temporary key that changes between builds. Uninstall the old test app before installing a newer one. Once the signing secrets below are added, each release also has a properly signed APK that updates in place.

> **Renamed to Tabibi.** The apps are now `lk.tabibi.customer` and `lk.tabibi.rider`. They install as new apps next to any older `lk.quickdoc.*` build (uninstall the old ones). Firebase, Play Console and App Store Connect must use the new package names, so download `google-services.json` again after adding the new Android apps.

## Phone alerts when the app is closed (push notifications)

While an app is open it updates within about a second (a live connection to the API). To also get **alerts on the lock screen when the app is closed or in the background** (for example a rider being told a print is ready), Android phones get them through Firebase Cloud Messaging and iPhones straight from Apple. Tapping an alert opens the screen it is about (My orders in the customer app; Delivery requests or Active delivery in the rider app). This needs a one-time setup that only the account owner can do.

**Android (Firebase)**


1. In the [Firebase console](https://console.firebase.google.com) create a project (the free plan is enough).
2. **Project settings → Your apps → Add app → Android**, twice: package names `lk.tabibi.customer` and `lk.tabibi.rider`.
3. After both apps are added, download **`google-services.json`** (it lists both apps). Convert it to base64 (`base64 -w0 google-services.json` on Linux, `base64 -i google-services.json` on macOS) and save it as the GitHub repository secret **`GOOGLE_SERVICES_JSON_BASE64`**.
4. **Project settings → Service accounts → Generate new private key.** Put the whole downloaded JSON (or its base64) in the API's environment on Render as **`FCM_SERVICE_ACCOUNT_JSON`**, then redeploy the API.
5. Run the **Mobile apps** workflow again and install the new APKs. The first time a customer or rider signs in, Android asks to allow notifications.

> If the build log says *"GOOGLE_SERVICES_JSON_BASE64 has no Android app lk.tabibi.customer (it lists: "lk.quickdoc.customer" …)"*, the secret is the old file from before the rename: add the two `lk.tabibi.*` apps in Firebase (step 2), download `google-services.json` again and replace the secret.

**iPhone (Apple, needs the Apple Developer account)**

1. [developer.apple.com](https://developer.apple.com/account/resources/authkeys/list) → **Certificates, IDs & Profiles → Keys → +**, tick **Apple Push Notifications service (APNs)**, and download the `.p8` file (it can be downloaded only once). Note the **Key ID** and your **Team ID** (top right of the developer site).
2. On Render, add to the API: **`APNS_KEY_P8`** (the whole `.p8` file, or its base64), **`APNS_KEY_ID`** and **`APNS_TEAM_ID`**, then redeploy. One key works for both apps.
3. TestFlight and App Store builds already include the push capability. For an app run from Xcode on your own iPhone (development build), also set `APNS_ENVIRONMENT=sandbox`.

Admin → Settings shows whether Android and iPhone push are switched on and how many phones are signed up for alerts.

Without these steps nothing breaks: Android builds are made without the push plugin, and the apps still refresh live while open. Notifications are for the right app only (a delivery request goes to the rider app, not the customer app on the same account), several alerts at once are folded into one summary, and sign-out stops alerts for that phone.

## Build locally

You need Node 22 or newer. For Android, install Android Studio (JDK 21 + Android SDK 36). For iOS, you need a Mac with Xcode.

```bash
cd mobile/customer
```

```bash
npm install
```

```bash
npm run android:apk
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

To build for iOS instead, run this in the same folder. It opens the project in Xcode; choose a device and press Run:

```bash
npm run ios:open
```

Other scripts:
- `npm run sync` — refresh native projects after changing `capacitor.config.ts` or plugins. It also reapplies permissions and signing via `scripts/configure-native.mjs`.
- `npm run assets` — regenerate every icon and splash size from `scripts/brand.mjs`.
- To test against a staging or local site, set `TABIBI_START_URL=https://staging.example.com/app` before `npm run sync`.

## Publish to Google Play

1. **Create an upload key once,** and keep it safe. Losing it means contacting Google support.
   ```bash
   keytool -genkeypair -v -keystore tabibi-upload.keystore -alias tabibi -keyalg RSA -keysize 2048 -validity 10000
   ```
2. **Add GitHub secrets** (repository → Settings → Secrets and variables → Actions):
   - `ANDROID_KEYSTORE_BASE64`: the output of `base64 -w0 tabibi-upload.keystore`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`: `tabibi`
   - `ANDROID_KEY_PASSWORD`

   The next build then attaches `Tabibi-…-playstore.aab` and a signed `Tabibi-….apk` to the release.
3. **Set up the listings.** In [Google Play Console](https://play.google.com/console), create two apps: *Tabibi* (`lk.tabibi.customer`) and *Tabibi Rider* (`lk.tabibi.rider`). Turn on Play App Signing, then upload the `.aab` to **Internal testing** first.
4. **Fill in the store listing and policies:**
   - Privacy policy URL.
   - Data safety form: location, name, email, phone and uploaded files.
   - Content rating.
   - Rider app only: the **foreground service (location)** declaration. Explain that location is shared with the customer only while the rider is online or on a delivery, and attach a short video of a delivery.
5. **Version numbers** come from the build number (`VERSION_CODE` = GitHub run number), so every build can be uploaded.

## Publish to the App Store

1. **Set up Apple accounts.** You need an Apple Developer Program membership. In App Store Connect, create two apps with bundle IDs `lk.tabibi.customer` and `lk.tabibi.rider`.
2. **Create an API key** in App Store Connect → Users and Access → Integrations, with the **Admin** role. Admin lets the build create signing certificates automatically.
3. **Add GitHub secrets:**
   - `IOS_TEAM_ID`: your 10-character team ID
   - `APPSTORE_KEY_ID`
   - `APPSTORE_ISSUER_ID`
   - `APPSTORE_API_KEY_P8`: the full contents of the downloaded `.p8` file
4. **Upload a build.** Run **Actions → Mobile apps → Run workflow** with **Upload iOS builds to TestFlight** ticked. Both apps are archived, signed and uploaded to TestFlight.
5. **Submit for review** in App Store Connect:
   - Screenshots for 6.7" and 6.5" iPhones.
   - Privacy policy URL.
   - App Privacy answers: location, contact info, user content.
   - A demo account for the reviewer, e.g. `customer@quickdoc.test` or `rider@quickdoc.test` on a review environment.
   - For the rider app, explain background location: it is used only while the rider is online or delivering, so the customer can track the delivery.

## Before the first store submission

- [ ] Privacy policy and terms pages are live on the customer site and linked in both stores.
- [x] Account deletion is available in the app, as both stores require (Profile → Delete account).
- [ ] Demo accounts for the store reviewers are working on production.
- [ ] Store screenshots taken from the apps (phone frames), with short descriptions.
- [ ] Push notifications switched on: Firebase for Android and an APNs key for iPhone (see *Phone alerts when the app is closed*).

## Test builds share one signing key

Test APKs (`*-test.apk`) are signed with `mobile/test-signing.keystore` (a deliberately public key), so every new test build installs over the previous one. If you installed a test build made before this change, uninstall it once first. Play Store builds use your own upload key (see the signing secrets above), never this one.
