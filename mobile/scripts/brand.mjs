// Generates the source artwork @capacitor/assets turns into every app icon and splash size.
// Run from an app folder: node ../scripts/brand.mjs customer|rider
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const variant = process.argv[2] === 'rider' ? 'rider' : 'customer';
const name = variant === 'rider' ? 'Tabibi Rider' : 'Tabibi';
const MIDNIGHT = '#030816';

// The tabibi mark: the "b" from the wordmark with the location pin in its bowl (1124 x 1124 grid,
// traced from the logo artwork). Drawn white on the brand gradient for the app icon.
const MARK_SIZE = 1124.0;
const mark = (body = '#fff') => `<g transform="translate(0.000000,1124.000000) scale(0.100000,-0.100000)"><path fill="${body}" d="M1218 10935 c-52 -27 -111 -84 -136 -130 -16 -28 -18 -388 -24 -4725 -4 -2582 -10 -4880 -13 -5105 -6 -403 -6 -411 15 -468 24 -63 92 -132 152 -154 45 -16 1205 -18 1263 -2 53 15 116 67 150 124 26 46 26 46 25 423 -1 207 -1 383 -1 390 1 20 19 14 58 -23 182 -166 414 -339 648 -482 38 -23 360 -181 425 -208 36 -15 73 -31 82 -36 27 -14 213 -81 288 -104 25 -7 59 -18 75 -24 72 -24 163 -50 200 -56 22 -4 58 -13 80 -20 22 -7 72 -16 110 -20 39 -3 95 -13 125 -20 30 -7 91 -16 135 -20 44 -4 134 -14 200 -22 93 -13 219 -16 565 -17 414 -1 456 1 605 22 320 46 444 71 650 129 50 14 119 34 155 44 36 10 94 29 130 42 161 60 237 89 265 101 17 8 53 24 80 36 56 24 312 147 335 160 370 215 651 416 875 623 525 487 907 1055 1166 1736 265 693 318 1507 149 2301 -42 199 -62 266 -147 484 -179 459 -272 637 -525 1002 -299 433 -741 854 -1178 1124 -74 46 -147 91 -162 101 -38 27 -351 183 -433 217 -294 122 -326 133 -500 181 -44 13 -103 29 -131 37 -28 8 -71 18 -95 23 -24 5 -100 21 -169 36 -441 92 -956 110 -1449 51 -391 -47 -775 -156 -1191 -339 -125 -55 -356 -174 -390 -201 -8 -7 -49 -32 -90 -56 -262 -152 -633 -446 -839 -667 -44 -47 -85 -83 -92 -81 -13 4 -13 149 2 1953 6 715 9 1329 7 1365 -9 124 -65 206 -180 267 -53 28 -53 28 -638 30 -585 2 -585 2 -632 -22z m4707 -3615 c225 -20 524 -91 744 -176 216 -83 449 -194 548 -261 36 -24 66 -43 68 -43 3 0 24 -14 47 -30 24 -17 54 -38 68 -48 178 -120 528 -462 636 -622 20 -30 41 -57 45 -60 7 -5 46 -66 131 -205 52 -86 168 -318 168 -336 0 -8 7 -27 16 -44 24 -44 98 -277 122 -380 116 -499 66 -1141 -125 -1610 -13 -33 -30 -73 -36 -90 -43 -107 -233 -453 -296 -538 -304 -407 -690 -737 -1116 -954 -231 -117 -596 -251 -768 -282 -32 -6 -61 -12 -65 -15 -4 -2 -86 -17 -182 -32 -265 -43 -727 -40 -1020 6 -88 14 -276 56 -340 76 -25 8 -81 25 -125 39 -406 125 -776 345 -1066 635 -278 277 -477 599 -602 971 -118 349 -143 537 -141 1044 2 486 22 694 88 950 51 193 181 503 272 642 119 184 155 236 227 327 182 230 493 497 722 621 36 19 82 45 102 58 41 26 210 101 308 137 33 13 81 31 107 41 26 11 52 19 58 19 7 0 26 7 43 15 100 47 473 131 647 145 127 11 601 11 715 0z M5562 6280 c-358 -41 -708 -246 -939 -550 -67 -88 -145 -237 -171 -325 -70 -240 -74 -263 -75 -440 -1 -177 21 -334 58 -405 8 -16 15 -35 15 -42 0 -8 9 -30 19 -51 10 -20 22 -49 26 -64 4 -16 11 -33 15 -38 5 -6 30 -51 55 -100 26 -50 63 -112 84 -140 20 -27 76 -108 124 -180 49 -71 117 -170 152 -220 36 -49 81 -112 100 -140 43 -60 123 -163 175 -225 35 -41 84 -106 128 -170 9 -14 58 -79 107 -144 50 -65 105 -139 123 -164 56 -79 121 -150 143 -157 13 -4 28 0 41 12 29 26 181 220 386 493 97 129 221 292 276 362 56 70 118 151 139 180 21 29 73 100 115 158 64 87 167 240 220 325 6 11 26 49 43 85 16 36 36 79 44 95 8 17 25 66 39 110 13 44 32 107 43 140 25 84 27 463 2 540 -9 28 -20 67 -23 87 -8 43 -30 97 -92 223 -129 261 -281 422 -536 569 -53 31 -100 56 -103 56 -4 0 -21 7 -38 15 -202 92 -463 132 -695 105z m253 -805 c146 -28 309 -145 371 -267 32 -63 64 -177 64 -232 0 -114 -81 -288 -173 -372 -293 -268 -752 -140 -861 240 -62 213 52 482 245 582 115 59 223 74 354 49z"/></g>`;
const svg = (size, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>`);
// Centres the mark so its height is `scale` of the canvas.
const markAt = (size, scale, body) => { const s = (size * scale) / MARK_SIZE; const o = (size - MARK_SIZE * s) / 2; return `<g transform="translate(${o} ${o}) scale(${s})">${mark(body)}</g>`; };
// Brand gradient behind the icon: deep navy to bright blue, as in the wordmark.
const GRADIENT = `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#03237a"/><stop offset="1" stop-color="#0a4cff"/></linearGradient></defs><rect width="1024" height="1024" fill="url(#bg)"/>`;

await mkdir('assets', { recursive: true });
// Full icon (iOS + legacy Android): white mark on navy.
await sharp(svg(1024, `${GRADIENT}${markAt(1024, 0.56, '#fff')}`)).png().toFile('assets/icon-only.png');
// Adaptive icon layers (Android): the mark must sit inside the central safe zone.
await sharp(svg(1024, markAt(1024, 0.46, '#fff'))).png().toFile('assets/icon-foreground.png');
await sharp(svg(1024, GRADIENT)).png().toFile('assets/icon-background.png');
// Splash screens: the full tabibi logo (paths, so no font is needed) centred on white / midnight.
const logoDir = '../../apps/customer-web/public/logo';
const splash = async (background, file) => {
  const logo = await sharp(`${logoDir}/${file}`, { density: 72 }).resize({ width: 1500 }).png().toBuffer();
  return sharp({ create: { width: 2732, height: 2732, channels: 4, background } }).composite([{ input: logo, gravity: 'center' }]).png();
};
(await splash('#ffffff', 'tabibi-logo.svg')).toFile('assets/splash.png');
(await splash(MIDNIGHT, 'tabibi-logo-reversed.svg')).toFile('assets/splash-dark.png');
await writeFile('assets/README.md', `Generated by ../scripts/brand.mjs (${variant}). Run \`npm run assets\` to rebuild all icon and splash sizes.\n`);
console.log(`Brand artwork written for ${name}`);
