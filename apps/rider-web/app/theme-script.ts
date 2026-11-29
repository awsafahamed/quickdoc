// Server-safe: inlined in <head> by the root layout so the theme applies before first paint.
const KEY = 'quickdoc-theme';
/** Runs before React; keep it tiny and dependency-free. Light unless the person chose otherwise. */
export const themeBootScript = `(function(){try{var c=localStorage.getItem('${KEY}')||'light';var d=c==='dark'||(c==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';document.documentElement.style.colorScheme=d?'dark':'light';}catch(e){document.documentElement.dataset.theme='light';}})();`;

