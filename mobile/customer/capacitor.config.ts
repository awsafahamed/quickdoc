import type { CapacitorConfig } from '@capacitor/cli';

// The app shows the live Tabibi customer web app inside a native shell, so every web
// release reaches app users immediately. Point it elsewhere with TABIBI_START_URL.
const startUrl = process.env.TABIBI_START_URL || 'https://customer-web-murex-seven.vercel.app/app';

const config: CapacitorConfig = {
  appId: 'lk.tabibi.customer',
  appName: 'Tabibi',
  webDir: 'www',
  appendUserAgent: 'TabibiApp/1.0 (customer)',
  backgroundColor: '#ffffff',
  server: {
    url: startUrl,
    errorPath: 'offline.html',
    allowNavigation: [new URL(startUrl).host],
  },
  android: { allowMixedContent: false },
  ios: { contentInset: 'never', limitsNavigationsToAppBoundDomains: false },
  plugins: {
    SplashScreen: { launchShowDuration: 1500, launchAutoHide: true, backgroundColor: '#ffffff', showSpinner: false, androidScaleType: 'CENTER_CROP' },
    // The app draws edge to edge (see MainActivity): transparent status bar over the page. Icon colour
    // follows the theme at run time. The page handles the insets itself, so Capacitor's own is off.
    StatusBar: { style: 'LIGHT', overlaysWebView: true },
    SystemBars: { insetsHandling: 'disable' },
    // An alert that arrives while the app is open still shows as a banner (iOS), and the page refreshes.
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
  },
};

export default config;
