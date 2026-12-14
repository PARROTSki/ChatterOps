/*
  Made-up screenshots for the mock: little SVG drawings of what a chatter's screen could show (a chat app with
  bubbles, a video site, a social feed, a spreadsheet, a music app, notes, the desktop). Deterministic: the same spec
  always draws the same picture.
*/

export type ScreenKind = 'chat' | 'video' | 'feed' | 'sheet' | 'notes' | 'music' | 'desktop';

export interface DrawSpec {
  kind: ScreenKind;
  /** The app or site's name drawn in it ("Fanvue"). */
  brand: string;
  /** Its accent color. */
  color: string;
  /** Draw a browser's tabs and address bar around it. */
  browser: boolean;
  url?: string;
  seed: number;
  w: number;
  h: number;
}

const FONT = "Segoe UI, Inter, Helvetica, Arial, sans-serif";
const FANS = ['Mike R.', 'jason_88', 'Daniel', 'Chris W.', 'BigTony', 'ryan.k', 'Alex M.', 'Sam P.', 'Kevin', 'Marcus', 'Tom H.', 'J.D.', 'Leo', 'mark_77'];
const SWATCHES = ['#F59E0B', '#10B981', '#3B82F6', '#EC4899', '#8B5CF6', '#14B8A6', '#F97316', '#64748B', '#EF4444', '#22C55E'];

function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const rect = (x: number, y: number, w: number, h: number, fill: string, rx = 0, extra = '') =>
  `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(0, w).toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" rx="${rx}" fill="${fill}"${extra ? ` ${extra}` : ''}/>`;
const circle = (cx: number, cy: number, r: number, fill: string) => `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${fill}"/>`;
const text = (x: number, y: number, value: string, size: number, fill: string, weight = 400, anchor = 'start') =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(value)}</text>`;

/** The browser's tab strip and address bar; gives the y where the page starts. */
function browserChrome(spec: DrawSpec, parts: string[]): number {
  const { w, color } = spec;
  parts.push(rect(0, 0, w, 40, '#DEE3EA'));
  parts.push(rect(14, 6, 290, 34, '#FFFFFF', 9));
  parts.push(rect(14, 26, 290, 14, '#FFFFFF'));
  parts.push(circle(34, 23, 7, color));
  parts.push(text(50, 28, `${spec.brand}`, 13, '#1F2937', 500));
  parts.push(rect(318, 14, 150, 18, '#CFD6E0', 9));
  parts.push(rect(0, 40, w, 44, '#FFFFFF'));
  for (let i = 0; i < 3; i++) parts.push(circle(24 + i * 28, 62, 7, '#C5CCD6'));
  parts.push(rect(110, 49, Math.min(980, w - 260), 26, '#F1F3F6', 13));
  parts.push(text(130, 67, spec.url ?? `${spec.brand.toLowerCase()}.com`, 13, '#4B5563'));
  parts.push(circle(w - 36, 62, 11, '#E3E7ED'));
  parts.push(rect(0, 83, w, 1, '#E5E7EB'));
  return 84;
}

/** A desktop app's title bar; gives the y where the window's content starts. */
function appChrome(spec: DrawSpec, parts: string[], dark = false): number {
  parts.push(rect(0, 0, spec.w, 36, dark ? '#0B0B0B' : '#F3F4F8'));
  parts.push(text(18, 23, spec.brand, 13, dark ? '#D1D5DB' : '#374151', 600));
  for (let i = 0; i < 3; i++) parts.push(rect(spec.w - 120 + i * 40, 15, 14, 2, dark ? '#9CA3AF' : '#6B7280'));
  return 36;
}

function bars(parts: string[], r: () => number, x: number, y: number, maxW: number, lines: number, fill: string, height = 10, gap = 16) {
  for (let i = 0; i < lines; i++) {
    const w = i === lines - 1 ? maxW * (0.35 + r() * 0.45) : maxW * (0.75 + r() * 0.25);
    parts.push(rect(x, y + i * gap, w, height, fill, height / 2));
  }
}

function drawChat(spec: DrawSpec, parts: string[], r: () => number) {
  const { w, h, color } = spec;
  const top = spec.browser ? browserChrome(spec, parts) : appChrome(spec, parts);
  const side = 340;
  parts.push(rect(0, top, side, h - top, '#FFFFFF'));
  parts.push(rect(side, top, 1, h - top, '#E7E9F0'));
  parts.push(text(24, top + 42, spec.brand, 24, color, 700));
  parts.push(rect(24, top + 62, side - 48, 36, '#F2F4F8', 18));
  parts.push(text(44, top + 85, 'Search', 13, '#9CA3AF'));
  const fans = [...FANS].sort(() => r() - 0.5);
  const picked = Math.floor(r() * 3);
  for (let i = 0; i * 74 + top + 118 < h - 20; i++) {
    const y = top + 112 + i * 74;
    if (i === picked) parts.push(rect(8, y, side - 16, 66, `${color}1F`, 12));
    parts.push(circle(48, y + 33, 21, SWATCHES[(i + spec.seed) % SWATCHES.length]));
    parts.push(text(80, y + 28, fans[i % fans.length], 15, '#111827', 600));
    parts.push(rect(80, y + 40, 150 + r() * 80, 9, '#D1D5DB', 4.5));
    parts.push(text(side - 24, y + 28, `${1 + Math.floor(r() * 59)}m`, 12, '#9CA3AF', 400, 'end'));
    if (r() < 0.35) parts.push(circle(side - 32, y + 44, 8, color));
  }
  // The open conversation.
  const fan = fans[picked % fans.length];
  parts.push(rect(side + 1, top, w - side - 1, h - top, '#F6F7FB'));
  parts.push(rect(side + 1, top, w - side - 1, 74, '#FFFFFF'));
  parts.push(rect(side + 1, top + 74, w - side - 1, 1, '#E7E9F0'));
  parts.push(circle(side + 46, top + 37, 21, SWATCHES[(picked + spec.seed) % SWATCHES.length]));
  parts.push(text(side + 80, top + 33, fan, 17, '#111827', 700));
  parts.push(text(side + 80, top + 53, 'Online', 12, '#10B981', 500));
  parts.push(rect(w - 190, top + 22, 140, 32, `${color}1A`, 16));
  parts.push(text(w - 120, top + 43, 'Subscriber', 12, color, 600, 'middle'));
  let y = top + 104;
  const bottom = h - 110;
  let mine = r() < 0.5;
  while (y < bottom - 60) {
    const lines = r() < 0.4 ? 2 : 1;
    const bh = lines === 2 ? 70 : 46;
    if (y + bh > bottom) break;
    const bw = 200 + r() * 320;
    const x = mine ? w - 40 - bw : side + 40;
    parts.push(rect(x, y, bw, bh, mine ? color : '#FFFFFF', 18, mine ? '' : 'stroke="#E5E7EB"'));
    bars(parts, r, x + 18, y + 18, bw - 36, lines, mine ? 'rgba(255,255,255,0.75)' : '#CBD2DC', 9, 22);
    if (r() < 0.25 && mine) parts.push(rect(x - 150, y + 8, 132, 30, '#FDE68A', 15), text(x - 84, y + 28, 'Tip $20', 12, '#92400E', 700, 'middle'));
    y += bh + 16;
    mine = r() < 0.55 ? !mine : mine;
  }
  parts.push(rect(side + 30, h - 84, w - side - 60, 56, '#FFFFFF', 28, 'stroke="#E5E7EB"'));
  parts.push(rect(side + 56, h - 61, 260 + r() * 200, 10, '#D1D5DB', 5));
  parts.push(rect(side + 56 + 470, h - 66, 2, 20, color));
  parts.push(circle(w - 66, h - 56, 19, color));
}

function drawVideo(spec: DrawSpec, parts: string[], r: () => number) {
  const { w, h, color } = spec;
  const top = spec.browser ? browserChrome(spec, parts) : appChrome(spec, parts);
  parts.push(rect(0, top, w, h - top, '#FFFFFF'));
  parts.push(rect(28, top + 18, 44, 30, color, 8));
  parts.push(`<path d="M44 ${top + 25} L58 ${top + 33} L44 ${top + 41} Z" fill="#FFFFFF"/>`);
  parts.push(text(82, top + 41, spec.brand, 21, '#111827', 700));
  parts.push(rect(w / 2 - 300, top + 15, 600, 38, '#F3F4F6', 19, 'stroke="#E5E7EB"'));
  parts.push(circle(w - 50, top + 34, 17, '#A78BFA'));
  const px = 32;
  const py = top + 72;
  const pw = Math.min(w * 0.66, ((h - py - 110) * 16) / 9);
  const ph = (pw * 9) / 16;
  const hue = Math.floor(r() * 360);
  parts.push(`<defs><linearGradient id="v${spec.seed}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},55%,28%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},65%,12%)"/></linearGradient></defs>`);
  parts.push(rect(px, py, pw, ph, `url(#v${spec.seed})`, 14));
  parts.push(circle(px + pw * 0.3, py + ph * 0.42, ph * 0.18, `hsla(${(hue + 30) % 360},70%,60%,0.35)`));
  parts.push(rect(px + pw * 0.45, py + ph * 0.3, pw * 0.35, ph * 0.45, `hsla(${(hue + 200) % 360},60%,70%,0.18)`, 10));
  parts.push(rect(px + 20, py + ph - 26, pw - 40, 5, 'rgba(255,255,255,0.3)', 3));
  parts.push(rect(px + 20, py + ph - 26, (pw - 40) * (0.15 + r() * 0.7), 5, color, 3));
  bars(parts, r, px, py + ph + 24, pw * 0.8, 1, '#111827', 16);
  parts.push(circle(px + 20, py + ph + 70, 18, '#F59E0B'));
  bars(parts, r, px + 48, py + ph + 62, 220, 1, '#9CA3AF', 10);
  const cx = px + pw + 28;
  for (let i = 0; cx < w - 100 && py + i * 112 + 96 < h; i++) {
    const y = py + i * 112;
    parts.push(rect(cx, y, 168, 96, `hsl(${(hue + i * 47) % 360},45%,${45 + (i % 3) * 8}%)`, 10));
    bars(parts, r, cx + 182, y + 8, w - cx - 220, 2, '#374151', 10, 18);
    parts.push(rect(cx + 182, y + 54, 90, 8, '#D1D5DB', 4));
  }
}

function drawFeed(spec: DrawSpec, parts: string[], r: () => number) {
  const { w, h, color } = spec;
  const top = spec.browser ? browserChrome(spec, parts) : appChrome(spec, parts);
  parts.push(rect(0, top, w, h - top, '#F0F2F5'));
  parts.push(rect(0, top, w, 58, '#FFFFFF'));
  parts.push(circle(36, top + 29, 20, color));
  parts.push(text(36, top + 36, spec.brand[0], 22, '#FFFFFF', 700, 'middle'));
  parts.push(rect(68, top + 12, 240, 34, '#F0F2F5', 17));
  for (let i = 0; i < 5; i++) parts.push(rect(w / 2 - 260 + i * 110, top + 16, 60, 26, i === 0 ? `${color}22` : '#FFFFFF', 8));
  for (let i = 0; i < 7; i++) {
    parts.push(circle(40, top + 100 + i * 52, 15, SWATCHES[(i + spec.seed) % SWATCHES.length]));
    parts.push(rect(66, top + 94 + i * 52, 140, 11, '#C7CDD6', 5));
  }
  const fx = w / 2 - 290;
  let y = top + 78;
  for (let i = 0; y < h - 40; i++) {
    const tall = i % 2 === 0;
    const ch = tall ? 420 : 160;
    parts.push(rect(fx, y, 580, ch, '#FFFFFF', 12));
    parts.push(circle(fx + 34, y + 34, 18, SWATCHES[(i * 3 + spec.seed) % SWATCHES.length]));
    parts.push(rect(fx + 62, y + 24, 140, 11, '#374151', 5));
    parts.push(rect(fx + 62, y + 42, 80, 8, '#C7CDD6', 4));
    bars(parts, r, fx + 20, y + 72, 540, 2, '#9CA3AF', 9, 18);
    if (tall) parts.push(rect(fx, y + 120, 580, 250, `hsl(${Math.floor(r() * 360)},50%,62%)`));
    y += ch + 16;
  }
  for (let i = 0; i < 8; i++) {
    parts.push(circle(w - 250, top + 100 + i * 50, 14, SWATCHES[(i + 4) % SWATCHES.length]));
    parts.push(rect(w - 226, top + 94 + i * 50, 120, 11, '#C7CDD6', 5));
  }
}

function drawSheet(spec: DrawSpec, parts: string[], r: () => number) {
  const { w, h, color } = spec;
  const top = spec.browser ? browserChrome(spec, parts) : appChrome(spec, parts);
  parts.push(rect(0, top, w, h - top, '#FFFFFF'));
  parts.push(rect(20, top + 14, 30, 38, color, 5));
  parts.push(text(64, top + 34, 'Shift tracker', 17, '#111827', 500));
  for (let i = 0; i < 7; i++) parts.push(rect(64 + i * 60, top + 44, 44, 9, '#CBD2DC', 4));
  parts.push(rect(0, top + 66, w, 40, '#EEF1F6'));
  for (let i = 0; i < 14; i++) parts.push(rect(18 + i * 38, top + 76, 22, 20, '#D3D9E2', 4));
  const gy = top + 112;
  const colW = 150;
  const rowH = 30;
  parts.push(rect(0, gy, w, rowH, '#F3F5F8'));
  parts.push(rect(0, gy, 46, h - gy, '#F3F5F8'));
  for (let c = 0; 46 + c * colW < w; c++) {
    parts.push(rect(46 + c * colW, gy, 1, h - gy, '#E2E6EC'));
    parts.push(text(46 + c * colW + colW / 2, gy + 20, String.fromCharCode(65 + c), 12, '#6B7280', 500, 'middle'));
  }
  for (let row = 1; gy + row * rowH < h; row++) {
    const y = gy + row * rowH;
    parts.push(rect(0, y, w, 1, '#E2E6EC'));
    parts.push(text(23, y + 20, String(row), 11, '#6B7280', 400, 'middle'));
    for (let c = 0; c < 7; c++) {
      if (r() < (row === 1 ? 1 : 0.62)) parts.push(rect(56 + c * colW, y + 11, (row === 1 ? 90 : 40) + r() * 60, 9, row === 1 ? '#374151' : '#AEB6C2', 4));
    }
  }
  parts.push(rect(46 + 2 * colW, gy + 4 * rowH, colW, rowH, 'none', 0, `stroke="${color}" stroke-width="2.5"`));
}

function drawNotes(spec: DrawSpec, parts: string[], r: () => number) {
  const { w, h } = spec;
  const top = spec.browser ? browserChrome(spec, parts) : appChrome(spec, parts);
  parts.push(rect(0, top, w, h - top, '#FFFFFF'));
  parts.push(rect(0, top, 260, h - top, '#F7F7F5'));
  for (let i = 0; i < 10; i++) parts.push(rect(24, top + 30 + i * 34, 120 + r() * 90, 11, '#C9C9C4', 5));
  parts.push(text(340, top + 96, 'Scripts & openers', 38, '#191919', 700));
  let y = top + 140;
  for (let p = 0; y < h - 60; p++) {
    bars(parts, r, 340, y, w - 520, 3, '#B9B9B4', 11, 22);
    y += 100;
  }
}

function drawMusic(spec: DrawSpec, parts: string[], r: () => number) {
  const { w, h, color } = spec;
  const top = appChrome(spec, parts, true);
  parts.push(rect(0, top, w, h - top, '#121212'));
  parts.push(rect(8, top + 8, 300, h - top - 104, '#181818', 10));
  for (let i = 0; i < 8; i++) {
    parts.push(rect(24, top + 30 + i * 62, 46, 46, `hsl(${(i * 53 + spec.seed) % 360},50%,45%)`, 6));
    parts.push(rect(84, top + 42 + i * 62, 140, 10, '#A7A7A7', 5));
  }
  parts.push(`<defs><linearGradient id="m${spec.seed}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5B3F9A"/><stop offset="1" stop-color="#121212"/></linearGradient></defs>`);
  parts.push(rect(316, top + 8, w - 324, 300, `url(#m${spec.seed})`, 10));
  parts.push(rect(346, top + 60, 200, 200, '#8B5CF6', 6));
  parts.push(text(580, top + 200, 'Chill evening', 52, '#FFFFFF', 800));
  for (let i = 0; top + 330 + i * 46 < h - 110; i++) {
    const y = top + 330 + i * 46;
    parts.push(text(346, y + 18, String(i + 1), 14, '#A7A7A7'));
    parts.push(rect(386, y + 6, 200 + r() * 120, 11, '#E5E5E5', 5));
    parts.push(rect(w - 220, y + 6, 40, 11, '#6A6A6A', 5));
  }
  parts.push(rect(0, h - 88, w, 88, '#181818'));
  parts.push(circle(w / 2, h - 52, 20, color));
  parts.push(rect(w / 2 - 300, h - 20, 600, 4, '#4D4D4D', 2));
  parts.push(rect(w / 2 - 300, h - 20, 220 + r() * 200, 4, '#FFFFFF', 2));
}

function drawDesktop(spec: DrawSpec, parts: string[], r: () => number) {
  const { w, h } = spec;
  const hue = 210 + Math.floor(r() * 60);
  parts.push(`<defs><linearGradient id="d${spec.seed}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},70%,55%)"/><stop offset="1" stop-color="hsl(${hue + 50},65%,30%)"/></linearGradient></defs>`);
  parts.push(rect(0, 0, w, h, `url(#d${spec.seed})`));
  parts.push(circle(w * 0.72, h * 0.38, h * 0.3, 'rgba(255,255,255,0.08)'));
  for (let i = 0; i < 6; i++) {
    parts.push(rect(26, 26 + i * 104, 64, 64, `hsl(${(i * 61) % 360},55%,62%)`, 14));
    parts.push(rect(22, 98 + i * 104, 72, 9, 'rgba(255,255,255,0.85)', 4));
  }
  parts.push(rect(0, h - 52, w, 52, 'rgba(20,24,33,0.88)'));
  for (let i = 0; i < 7; i++) parts.push(rect(w / 2 - 210 + i * 60, h - 42, 34, 34, i === 0 ? '#60A5FA' : `hsl(${(i * 70) % 360},45%,60%)`, 8));
  parts.push(text(w - 30, h - 20, '3:42 PM', 14, '#FFFFFF', 500, 'end'));
}

const DRAW: Record<ScreenKind, (spec: DrawSpec, parts: string[], r: () => number) => void> = {
  chat: drawChat,
  video: drawVideo,
  feed: drawFeed,
  sheet: drawSheet,
  notes: drawNotes,
  music: drawMusic,
  desktop: drawDesktop,
};

export function drawScreen(spec: DrawSpec): string {
  const parts: string[] = [];
  DRAW[spec.kind](spec, parts, rng(spec.seed * 7919 + spec.w));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.w}" height="${spec.h}" viewBox="0 0 ${spec.w} ${spec.h}">${parts.join('')}</svg>`;
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
