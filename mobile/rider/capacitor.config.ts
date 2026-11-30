import type { CapacitorConfig } from '@capacitor/cli';

// The app shows the live QuickDoc rider web app inside a native shell, so every web
// release reaches app users immediately. Point it elsewhere with QUICKDOC_START_URL.
const startUrl = process.env.QUICKDOC_START_URL || 'https://rider-web-blue.vercel.app/';

const config: CapacitorConfig = {
  appId: 'lk.quickdoc.rider',
  appName: 'QuickDoc Rider',
  webDir: 'www',
  appendUserAgent: 'QuickDocApp/1.0 (rider)',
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
  },
};

export default config;
