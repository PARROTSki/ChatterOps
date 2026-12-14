// Draws ChatterOps' icons (docs/DESIGN.md, "Brand": a rounded square with a #6366F1 → #8B5CF6 gradient holding a white
// chat bubble with a small pulse line) as SVG and writes them as PNG with sharp. The PNGs are committed; run this again
// (npm run icons) only after changing the drawing.
//   build/icon.png        1024 px, the program's icon (electron-builder turns it into .ico for Windows)
//   build/icon-mac.png    1024 px with macOS' margins and shadow (electron-builder turns it into .icns)
//   assets/icon.png       512 px, the window's icon on Windows and Linux
//   assets/tray/tray.png, tray@2x.png                    16 / 32 px, colored (Windows, Linux)
//   assets/tray/trayTemplate.png, trayTemplate@2x.png    16 / 32 px, black on transparent (the macOS menu bar)
//   assets/overlay.png, overlay@2x.png                   16 / 32 px, the red dot on the Windows taskbar button
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const FROM = '#6366F1';
const TO = '#8B5CF6';

/** The chat bubble (in a 100 × 100 box): a rounded body and a tail at the bottom left. */
function bubble({ x = 22, y = 24, w = 56, h = 40, r = 13, tail = true } = {}) {
  const body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ry="${r}"/>`;
  if (!tail) return body;
  // The tail starts inside the body's bottom edge and curls down to the left.
  const tx = x + w * 0.2;
  const bottom = y + h;
  return `${body}<path d="M ${tx} ${bottom - 6} C ${tx} ${bottom + 4}, ${tx - 3} ${bottom + 9}, ${tx - 8} ${bottom + 13} C ${tx + 4} ${bottom + 12}, ${tx + 11} ${bottom + 8}, ${tx + 16} ${bottom - 2} Z"/>`;
}

/** The pulse line across the bubble: flat, a beat up and down, flat (one bold beat at tray sizes). */
function pulse(simple) {
  return simple ? '24,45 39,45 46,30 54,60 61,45 76,45' : '30,45 40,45 44.5,36.5 50.5,54 55,41.5 58.5,45 70,45';
}

/**
 * The colored mark. `margin`: space around the square (in a 100 box); `shadow`: a soft drop shadow (macOS);
 * `small`: thicker lines for 16–32 px.
 */
function mark({ size, margin = 0, shadow = false, small = false }) {
  const side = 100 - margin * 2;
  const radius = side * 0.225;
  const stroke = small ? 9 : 4.6;
  const filter = shadow
    ? `<filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
         <feGaussianBlur in="SourceAlpha" stdDeviation="1.6"/>
         <feOffset dy="1.2" result="blur"/>
         <feComponentTransfer><feFuncA type="linear" slope="0.32"/></feComponentTransfer>
         <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
       </filter>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${FROM}"/>
      <stop offset="1" stop-color="${TO}"/>
    </linearGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.18"/>
      <stop offset="0.55" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="line" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${FROM}"/>
      <stop offset="1" stop-color="${TO}"/>
    </linearGradient>
    ${filter}
  </defs>
  <g ${shadow ? 'filter="url(#shadow)"' : ''}>
    <rect x="${margin}" y="${margin}" width="${side}" height="${side}" rx="${radius}" ry="${radius}" fill="url(#bg)"/>
    ${small ? '' : `<rect x="${margin}" y="${margin}" width="${side}" height="${side}" rx="${radius}" ry="${radius}" fill="url(#shine)"/>`}
  </g>
  <g transform="translate(50 50) scale(${side / 100}) translate(-50 -50)">
    <g fill="#FFFFFF">${bubble(small ? { x: 11, y: 14, w: 78, h: 58, r: 16 } : {})}</g>
    <polyline points="${pulse(small)}" fill="none" stroke="${small ? FROM : 'url(#line)'}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-linejoin="round" ${small ? 'transform="translate(0 -2)"' : ''}/>
  </g>
</svg>`;
}

/** The macOS menu bar icon: the bubble in black, the pulse line cut out of it (macOS colors it to match the bar). */
function template(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
  <defs>
    <mask id="cut">
      <rect x="0" y="0" width="100" height="100" fill="#FFFFFF"/>
      <polyline points="${pulse(true)}" fill="none" stroke="#000000" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"
        transform="translate(0 -4)"/>
    </mask>
  </defs>
  <g fill="#000000" mask="url(#cut)">${bubble({ x: 2, y: 8, w: 96, h: 68, r: 20 })}</g>
</svg>`;
}

/** Windows' taskbar overlay: a red dot with a white ring. */
function dot(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16">
  <circle cx="8" cy="8" r="7" fill="#FFFFFF"/>
  <circle cx="8" cy="8" r="5.6" fill="#DC2626"/>
</svg>`;
}

async function write(file, svg) {
  const out = path.join(root, file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(out);
  const { width, height } = await sharp(out).metadata();
  console.log(`${file}  ${width} × ${height}`);
}

await write('build/icon.png', mark({ size: 1024, margin: 3 }));
// macOS' icon grid: an 824 px body on a 1024 px canvas, with a soft shadow below.
await write('build/icon-mac.png', mark({ size: 1024, margin: 9.8, shadow: true }));
await write('assets/icon.png', mark({ size: 512, margin: 3 }));
await write('assets/tray/tray.png', mark({ size: 16, small: true }));
await write('assets/tray/tray@2x.png', mark({ size: 32, small: true }));
await write('assets/tray/trayTemplate.png', template(16));
await write('assets/tray/trayTemplate@2x.png', template(32));
await write('assets/overlay.png', dot(16));
await write('assets/overlay@2x.png', dot(32));
