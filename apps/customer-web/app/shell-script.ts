// Server-safe: inlined in <head> so the right shell (desktop web vs the iOS/Android app) applies before
// first paint. The apps add "TabibiApp" to their user agent (see mobile/*/capacitor.config.ts).
export const shellBootScript = `(function(){try{var d=document.documentElement,u=navigator.userAgent,c=window.Capacitor,app=/TabibiApp/.test(u)||!!(c&&c.isNativePlatform&&c.isNativePlatform());d.dataset.shell=app?'app':'web';if(app)d.dataset.platform=/iPhone|iPad|iPod|Macintosh/.test(u)?'ios':'android';}catch(e){document.documentElement.dataset.shell='web';}})();`;
