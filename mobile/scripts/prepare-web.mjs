// Writes the small local web bundle each app ships with:
// - index.html: forwards to the live QuickDoc web app (used only if the start URL is not loaded directly)
// - offline.html: shown by Capacitor when the device is offline or QuickDoc cannot be reached
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const { startUrl, displayName, brand } = pkg.quickdoc;
const url = process.env.QUICKDOC_START_URL || startUrl;
await mkdir('www', { recursive: true });
const page = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${displayName}</title>
<style>:root{color-scheme:light dark}*{box-sizing:border-box}body{display:grid;min-height:100vh;margin:0;padding:24px;place-items:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#17212b;background:#fff;text-align:center}
@media(prefers-color-scheme:dark){body{color:#e6edf5;background:#0b1220}p{color:#9aa8b8!important}}
.mark{display:grid;width:76px;height:76px;margin:0 auto 22px;place-items:center;background:${brand};border-radius:20px}h1{margin:0 0 8px;font-size:22px}p{max-width:320px;margin:0 auto 24px;color:#5b6876;line-height:1.5}
button{min-width:180px;padding:14px 20px;color:#fff;background:${brand};border:0;border-radius:12px;font:inherit;font-weight:700}</style></head><body><main>${body}</main></body></html>`;
const mark = `<div class="mark"><svg width="46" height="46" viewBox="18 18 36 36" aria-hidden="true"><path d="M18 18h24l12 12v24H18z" fill="#fff"/><path d="M42 18v12h12z" fill="#dbeafe"/><path d="M35 31l-9 12.5h6.5l-3 8.5 12.5-14h-7z" fill="${brand}"/></svg></div>`;
await writeFile('www/index.html', page(`${mark}<h1>${displayName}</h1><p>Opening…</p><script>location.replace(${JSON.stringify(url)})</script>`));
await writeFile('www/offline.html', page(`${mark}<h1>You’re offline</h1><p>${displayName} needs an internet connection. Check Wi-Fi or mobile data, then try again.</p><button type="button" onclick="location.replace(${JSON.stringify(url).replace(/"/g, '&quot;')})">Try again</button>
<script>window.addEventListener('online',function(){location.replace(${JSON.stringify(url)})})</script>`));
console.log(`Local pages written; app opens ${url}`);
