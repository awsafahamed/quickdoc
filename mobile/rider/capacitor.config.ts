import type { CapacitorConfig } from '@capacitor/cli';

// The app shows the live QuickDoc rider web app inside a native shell, so every web
// release reaches app users immediately. Point it elsewhere with QUICKDOC_START_URL.
const startUrl = process.env.QUICKDOC_START_URL || 'https://rider-web-blue.vercel.app/';

const config: CapacitorConfig = {
  appId: 'lk.quickdoc.rider',
  appName: 'QuickDoc Rider',
  webDir: 'www',
  appendUserAgent: 'QuickDocApp/1.0 (rider)',
  backgroundColor: '#0b0d10',
  server: {
    url: startUrl,
    errorPath: 'offline.html',
    allowNavigation: [new URL(startUrl).host],
  },
  android: { allowMixedContent: false },
  ios: { contentInset: 'never', limitsNavigationsToAppBoundDomains: false },
  plugins: {
    SplashScreen: { launchShowDuration: 1500, launchAutoHide: true, backgroundColor: '#0b0d10', showSpinner: false, androidScaleType: 'CENTER_CROP' },
    StatusBar: { style: 'DARK', backgroundColor: '#0b0d10', overlaysWebView: false },
  },
};

export default config;
