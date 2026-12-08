// Monthly production report mock-up in the Everlenz identity (Montserrat, brand blues).
// Illustrative numbers, consistent among themselves.
// node docs/mockups/balanco-mensal/gerar.mjs  ->  pagina-1..3.svg, index.html
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = dirname(fileURLToPath(import.meta.url));
const W = 794;
const H = 1123;
const PX = 72; // side padding, as in the proposal pages
const CW = W - 2 * PX;
// Everlenz identity: one blue family, contrast does the work.
const C = {
  primary: '#1B5585',
  accent: '#3D9BFF',
  mid: '#2F78B8',
  sky: '#8DC2FA',
  pale: '#CFE3F7',
  ice: '#EAF3FC',
  text: '#1F2328',
  muted: '#5B6570',
  soft: '#7D8792',
  line: '#DDE2E8',
  wash: '#F3F4F6',
};
const FONT = 'Montserrat, Arial, sans-serif';

// ---------- data ----------
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const nf = (value, decimals = 0) =>
  value.toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const holidays = new Set([2, 20]);
const days = [];
for (let d = 1; d <= 30; d++) {
  const weekday = new Date(2026, 10, d).getDay();
  const off = weekday === 0 || holidays.has(d);
  const target = off ? 0 : weekday === 6 ? 44 : 88;
  let ratio = 0.8 + rand() * 0.32;
  if (d === 12) ratio = 0.52;
  if (d === 24) ratio = 0.66;
  const produced = off ? 0 : Math.round(target * ratio * 10) / 10;
  days.push({ d, weekday, off, holiday: holidays.has(d), target, produced });
}
const worked = days.filter((day) => !day.off);
const total = worked.reduce((s, day) => s + day.produced, 0);
const target = worked.reduce((s, day) => s + day.target, 0);
const met = worked.filter((day) => day.produced >= day.target).length;
const previous = Math.round((total / 1.064) * 10) / 10;
const pieces = Math.round(total * 1000);
const pallets = Math.round(pieces / 1680);
const tons = Math.round(total * 2.35 * 10) / 10;
const hours = { producing: 312, stopped: 41, manual: 7, offline: 10 };
const planned = hours.producing + hours.stopped + hours.manual;
const usage = hours.producing / planned;
const rate = total / hours.producing;
const lost = hours.stopped * rate;
const reached = total / target;
const withoutStops = total + lost;
const shifts = [
  { name: 'Turno A', time: '05:00 às 13:20', share: 0.535, use: 0.9 },
  { name: 'Turno B', time: '13:20 às 21:40', share: 0.465, use: 0.86 },
].map((s) => ({ ...s, produced: total * s.share, target: target / 2 }));
const products = [
  ['Tijolo 9F 14×19×29', 0.46],
  ['Tijolo 6F 9×14×19', 0.27],
  ['Tijolo 8F 11,5×19×19', 0.15],
  ['Canaleta 14×19×29', 0.08],
  ['Outros 3 produtos', 0.04],
].map(([name, share]) => ({ name, share, produced: total * share }));
const stops = [
  ['Troca de boquilha', 14.2, 9],
  ['Falta de argila no caixão', 11.5, 6],
  ['Manutenção do cortador', 8.3, 4],
  ['Sem motivo lançado na IHM', 7.0, 31],
];
/** Darker = closer to the goal. One family of blues, read without a legend. */
const shade = (ratio) =>
  ratio == null
    ? { fill: C.wash, ink: C.soft, sub: C.soft }
    : ratio >= 1
      ? { fill: C.primary, ink: '#FFFFFF', sub: C.pale }
      : ratio >= 0.9
        ? { fill: C.sky, ink: C.primary, sub: C.primary }
        : { fill: C.ice, ink: C.primary, sub: C.muted };

// ---------- svg helpers ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const t = (x, y, text, o = {}) =>
  `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${o.size ?? 11}" font-weight="${o.weight ?? 400}" fill="${o.color ?? C.text}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.spacing ? ` letter-spacing="${o.spacing}"` : ''}>${esc(text)}</text>`;
const rich = (x, y, parts, o = {}) =>
  `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${o.size ?? 11}" font-weight="${o.weight ?? 400}" fill="${o.color ?? C.text}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}>${parts
    .map((part) =>
      typeof part === 'string'
        ? esc(part)
        : `<tspan fill="${part[1].color ?? o.color ?? C.text}" font-weight="${part[1].weight ?? o.weight ?? 400}">${esc(part[0])}</tspan>`,
    )
    .join('')}</text>`;
const r = (x, y, w, h, fill, o = {}) =>
  `<rect x="${x}" y="${y}" width="${Math.max(w, 0)}" height="${h}" rx="${o.rx ?? 0}" fill="${fill}"${o.stroke ? ` stroke="${o.stroke}" stroke-width="${o.sw ?? 1}"` : ''}${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}/>`;
const line = (x1, y1, x2, y2, color = C.line, w = 1, dash) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
// ---------- Everlenz identity "Linha de Energia" (identidade-visual/README.md) ----------
// The name is never typed: the lettering and the symbol are drawn from the official SVG sources.
function lettering(x, y, h, color) {
  const s = h / 40;
  return `<g transform="translate(${x},${y}) scale(${s})"><g fill="${color}"><rect x="0" y="0" width="30" height="5.5"/><rect x="4" y="17.25" width="22" height="5.5"/><rect x="0" y="34.5" width="30" height="5.5"/><rect x="92" y="0" width="30" height="5.5"/><rect x="96" y="17.25" width="22" height="5.5"/><rect x="92" y="34.5" width="30" height="5.5"/><rect x="230" y="0" width="30" height="5.5"/><rect x="234" y="17.25" width="22" height="5.5"/><rect x="230" y="34.5" width="30" height="5.5"/></g><g fill="none" stroke="${color}" stroke-width="5.5" stroke-linejoin="miter" stroke-miterlimit="4"><path d="M48,0 L61,36.5 L74,0"/><path d="M140.75,40 V2.75 H156 A9.5 9.5 0 0 1 156,21.75 H140.75 M153,21.75 L166,40"/><path d="M186.75,0 V37.25 H214"/><path d="M278.75,40 V3 L301.25,37 V0"/><path d="M322,2.75 H350 L324,37.25 H352"/></g></g>`;
}
const symbolDefs = `<path id="ring" fill="none" d="M-116.8,-143.2 A117 117 0 1 1 116.8,-143.2 A25 25 0 0 0 143.2,-116.8 A117 117 0 1 1 143.2,116.8 A25 25 0 0 0 116.8,143.2 A117 117 0 1 1 -116.8,143.2 A25 25 0 0 0 -143.2,116.8 A117 117 0 1 1 -143.2,-116.8 A25 25 0 0 0 -116.8,-143.2 Z"/><path id="knot" fill="none" transform="rotate(45)" d="M37,106 L37,-106 A69 69 0 1 1 106,-37 L-106,-37 A69 69 0 1 1 -37,-106 L-37,106 A69 69 0 1 1 -106,37 L106,37 A69 69 0 1 1 37,106 Z"/><path id="overGap" fill="none" transform="rotate(45)" d="M37,-70 V-4 M-70,-37 H-4 M-37,4 V70 M4,37 H70"/><path id="over" fill="none" transform="rotate(45)" d="M37,-74 V0 M-74,-37 H0 M-37,0 V74 M0,37 H74"/><mask id="cortes" maskUnits="userSpaceOnUse" x="-400" y="-400" width="800" height="800"><rect x="-400" y="-400" width="800" height="800" fill="#fff"/><use href="#overGap" stroke="#000" stroke-width="46"/></mask><linearGradient id="preto" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#181C20"/><stop offset="1" stop-color="#0B0D10"/></linearGradient><filter id="halo" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="16"/></filter><filter id="suave" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="0.9"/></filter><pattern id="pontos" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="7" cy="7" r="0.8" fill="#FFFFFF" fill-opacity=".07"/></pattern>`;
// Flat symbol (blue on light paper). cx, cy = centre; r = outer radius of the contour in px.
function symbolFlat(cx, cy, r, color = C.primary) {
  const s = r / 282;
  return `<g transform="translate(${cx},${cy}) scale(${s})" stroke="${color}"><use href="#ring" stroke-width="30"/><use href="#knot" stroke-width="28" mask="url(#cortes)"/><use href="#over" stroke-width="28"/></g>`;
}
// Neon symbol: halo, edge, two steps, core (never pure white), stacked outer to inner.
function symbolNeon(cx, cy, r) {
  const s = r / 282;
  const layer = (color, ring, knot) => `<use href="#ring" stroke="${color}" stroke-width="${ring}"/><use href="#knot" stroke="${color}" stroke-width="${knot}" mask="url(#cortes)"/><use href="#over" stroke="${color}" stroke-width="${knot}"/>`;
  return `<g transform="translate(${cx},${cy}) scale(${s})"><g filter="url(#halo)" opacity=".85"><use href="#ring" stroke="#1F7BFF" stroke-width="40"/><use href="#knot" stroke="#1F7BFF" stroke-width="22" mask="url(#cortes)"/></g>${layer('#3D9BFF', 30, 28)}${layer('#6FB4FF', 26.5, 24.5)}${layer('#A8D2FF', 23, 21)}<g filter="url(#suave)">${layer('#EEF6FF', 19, 17)}</g></g>`;
}
// The energy line: straight, same thickness and neon as the contour, ending tangent at the
// lowest point of the symbol; it fades toward where it comes from (20% → 90% at 55% → 100%).
function energyLine(x0, cx, cy, r) {
  const s = r / 282;
  const y = cy + 267 * s;
  const seg = (color, w) => `<line x1="${x0}" y1="${y}" x2="${cx}" y2="${y}" stroke="${color}" stroke-width="${w * s}"/>`;
  return `<defs><linearGradient id="fade" gradientUnits="userSpaceOnUse" x1="${x0}" y1="0" x2="${cx}" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset=".55" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff"/></linearGradient><filter id="haloLine" filterUnits="userSpaceOnUse" x="${x0 - 20}" y="${y - 40}" width="${cx - x0 + 40}" height="80"><feGaussianBlur stdDeviation="${16 * s}"/></filter><filter id="suaveLine" filterUnits="userSpaceOnUse" x="${x0 - 20}" y="${y - 40}" width="${cx - x0 + 40}" height="80"><feGaussianBlur stdDeviation="${0.9 * s}"/></filter><mask id="fadeMask" maskUnits="userSpaceOnUse" x="${x0 - 20}" y="${y - 40}" width="${cx - x0 + 40}" height="80"><rect x="${x0 - 20}" y="${y - 40}" width="${cx - x0 + 40}" height="80" fill="url(#fade)"/></mask></defs><g mask="url(#fadeMask)"><g filter="url(#haloLine)" opacity=".85">${seg('#1F7BFF', 40)}</g>${seg('#3D9BFF', 30)}${seg('#6FB4FF', 26.5)}${seg('#A8D2FF', 23)}<g filter="url(#suaveLine)">${seg('#EEF6FF', 19)}</g></g>`;
}
const defs = `<defs><style>@import url('https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700&amp;display=swap');</style>${symbolDefs}<pattern id="hatch" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="${C.ice}"/><line x1="0" y1="0" x2="0" y2="6" stroke="${C.sky}" stroke-width="2.2"/></pattern></defs>`;

// Page 1 opens on the brand band: matte black, the neon symbol on the right, and the energy
// line entering from the left edge, running under the name and ending at the symbol's base.
const BAND = 440; // page 1: brand row + the hero
function band() {
  const rad = 50;
  const cx = W - PX - rad;
  const cy = 74;
  const lineY = cy + (267 / 282) * rad;
  return [
    r(0, 0, W, BAND, 'url(#preto)'),
    r(0, 0, W, BAND, 'url(#pontos)'),
    `<defs><radialGradient id="spot" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${rad * 2.2}"><stop offset="0" stop-color="#1A4F8A" stop-opacity=".5"/><stop offset=".6" stop-color="#123A66" stop-opacity=".12"/><stop offset="1" stop-color="#0B0D10" stop-opacity="0"/></radialGradient></defs>`,
    `<rect x="${cx - rad * 2.2}" y="0" width="${rad * 4.4}" height="${BAND}" fill="url(#spot)"/>`,
    energyLine(0, cx, cy, rad),
    symbolNeon(cx, cy, rad),
    lettering(PX, lineY - 40, 18, '#FFFFFF'),
    t(PX, lineY + 30, 'BALANÇO DE PRODUÇÃO', { size: 7.5, weight: 500, color: '#6FA8E6', spacing: 3.75 }),
    t(cx - rad - 28, lineY - 26, 'Novembro de 2026', { size: 13, weight: 600, color: '#FFFFFF', anchor: 'end' }),
    t(cx - rad - 28, lineY - 10, 'Cerâmica Exemplo · Linha 1', { size: 10, weight: 500, color: '#C7D0D9', anchor: 'end' }),
  ].join('');
}
// Inner pages: the flat blue symbol and the graphite lettering on paper.
function head() {
  return [
    symbolFlat(PX + 14, 66, 14),
    lettering(PX + 38, 60, 12, C.text),
    t(PX + 38, 88, 'BALANÇO DE PRODUÇÃO', { size: 6.5, weight: 500, color: C.primary, spacing: 3.25 }),
    t(W - PX, 66, 'Novembro de 2026', { size: 11, weight: 600, color: C.text, anchor: 'end' }),
    t(W - PX, 82, 'Cerâmica Exemplo · Linha 1', { size: 10, color: C.muted, anchor: 'end' }),
    line(PX, 104, W - PX, 104),
  ].join('');
}
// Footer: the README's three contacts, outline icons centred on the text, in the secondary grey.
const ICON = {
  whats: (x, y) => `<path d="M${x + 1.2} ${y + 10.6} l0.8 -2.8 a5.2 5.2 0 1 1 2 2 z" />`,
  insta: (x, y) => `<rect x="${x + 0.8}" y="${y + 0.8}" width="9.4" height="9.4" rx="2.8"/><circle cx="${x + 5.5}" cy="${y + 5.5}" r="2.2"/><circle cx="${x + 8}" cy="${y + 3}" r="0.4" fill="#7D8792"/>`,
  mail: (x, y) => `<rect x="${x + 0.6}" y="${y + 1.8}" width="9.8" height="7.4" rx="1.4"/><path d="M${x + 0.9} ${y + 2.4} l4.6 3.6 l4.6 -3.6"/>`,
};
function foot(page) {
  const y = H - 46;
  const contacts = [
    ['whats', '(54) 9 9901-5533'],
    ['insta', '@everlenzoficial'],
    ['mail', 'gustavo@everlenz.com.br'],
  ];
  let x = PX;
  const parts = [line(PX, H - 72, W - PX, H - 72)];
  for (const [icon, text] of contacts) {
    parts.push(`<g fill="none" stroke="#7D8792" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${ICON[icon](x, y - 9.5)}</g>`);
    parts.push(t(x + 16, y, text, { size: 9, weight: 500, color: '#7D8792', spacing: 0.6 }));
    x += 16 + text.length * 5.6 + 26;
  }
  parts.push(t(W - PX - 64, y, 'dados ilustrativos', { size: 8.5, color: C.soft, anchor: 'end' }));
  parts.push(t(W - PX - 26, y, String(page).padStart(2, '0'), { size: 10, weight: 600, color: C.primary, anchor: 'end' }));
  parts.push(symbolFlat(W - PX - 9, y - 3.5, 9));
  return parts.join('');
}
const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs}${r(0, 0, W, H, '#FFFFFF')}${body}</svg>`;
// ---------- attention (pnl + visual-everlenz) ----------
// One hero number, one highlight per topic (the isolated item is the one remembered), every loss said
// in milheiros, and each topic ends on "what it means" in a tinted box. Icons in every title.
const LUCIDE = {
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h16.9a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  weeks: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M7 14h10M7 18h6"/>',
  bars: '<path d="M3 3v18h18"/><path d="M7 16v-5M12 16V8M17 16V9"/>',
  pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  stop: '<path d="M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86z"/><path d="M10 9v6M14 9v6"/>',
  users: '<circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/><path d="M21 21v-2a4 4 0 0 0-3-3.85"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  bulb: '<path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
  down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
};
const icon = (name, x, y, size, color, sw = 2) =>
  `<g transform="translate(${x},${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${LUCIDE[name]}</g>`;
const tile = (name, x, y, s = 26, fill = C.primary, ink = '#FFFFFF') =>
  r(x, y, s, s, fill, { rx: 7 }) + icon(name, x + s * 0.22, y + s * 0.22, s * 0.56, ink, 2.2);

const HEAD_H = 92; // opener + heading: content starts here
/** A topic opens on its icon tile, number and name over a rule; then the sentence that answers it. */
function opener(number, label, ic, heading, note) {
  return [
    tile(ic, PX, 0),
    t(PX + 38, 17.5, number, { size: 10, weight: 600, color: C.accent }),
    t(PX + 60, 17.5, label.toUpperCase(), { size: 9.5, weight: 600, color: C.primary, spacing: 2.4 }),
    note ? t(W - PX, 17.5, note, { size: 9.5, color: C.muted, anchor: 'end' }) : '',
    line(PX, 38, W - PX, 38, C.line),
    heading ? t(PX, 70, heading, { size: 17, weight: 600, color: C.primary }) : '',
  ].join('');
}
/** "What it means": number → meaning → next step, in one tinted line. */
function insight(y, parts) {
  return [
    r(PX, y, CW, 42, C.ice, { rx: 8 }),
    r(PX, y, 4, 42, C.accent, { rx: 2 }),
    icon('bulb', PX + 16, y + 12, 18, C.accent, 2),
    rich(PX + 44, y + 25.5, parts, { size: 10.5, color: C.text }),
  ].join('');
}
const block = (h, ...parts) => ({ h, svg: parts.join('') });
function stack(top, blocks, gap = 52) {
  let y = top;
  return blocks
    .map((b) => {
      const out = `<g transform="translate(0,${y})">${b.svg}</g>`;
      y += b.h + gap;
      return out;
    })
    .join('');
}
const pct = (v) => `${nf(v * 100)}%`;
const B = (s) => [s, { weight: 600, color: C.primary }];
const lossShiftB = shifts[1].target - shifts[1].produced;
const lossNozzle = 14.2 * rate;
const weak = days.filter((d) => d.d === 12 || d.d === 24);
const lossWeak = weak.reduce((s, d) => s + d.target - d.produced, 0);

// ---------- 01 the month: the hero lives in the dark brand block ----------
// One drawing that explains the number: the month's path. The produced total climbs day by day in
// the brand's neon; the goal climbs dashed beside it and ends on a flag. The gap at the end is
// what was missing.
const HERO_H = 440;
function heroBlock() {
  const p = [];
  // left: the hero number and one sentence
  p.push(t(PX, 214, 'PRODUZIDO EM NOVEMBRO', { size: 8, weight: 600, color: '#6FA8E6', spacing: 2.6 }));
  p.push(t(PX - 3, 276, nf(total), { size: 60, weight: 700, color: '#FFFFFF', spacing: -1.5 }));
  p.push(t(PX, 302, 'milheiros', { size: 14, weight: 500, color: '#C7D0D9' }));
  p.push(rich(PX, 346, [[`${pct(reached)} da meta`, { weight: 700, color: '#FFFFFF' }], ` · faltaram ${nf(target - total)}`], { size: 13, color: '#C7D0D9' }));
  p.push(rich(PX, 368, [['▲ ', { color: '#6FB4FF', weight: 600 }], `${nf((total / previous - 1) * 100, 1)}% sobre outubro (${nf(previous)})`], { size: 11, color: '#C7D0D9' }));
  // right: the path of the month
  const x0 = PX + 270;
  const x1 = W - PX - 74;
  const y0 = 206;
  const y1 = 392;
  const X = (d) => x0 + ((d - 0.5) / 30) * (x1 - x0);
  const Y = (v) => y1 - (v / 2000) * (y1 - y0);
  let cp = 0;
  let ct = 0;
  const prod = [[X(0.5), Y(0)]];
  const goal = [[X(0.5), Y(0)]];
  for (const day of days) {
    cp += day.produced;
    ct += day.target;
    prod.push([X(day.d + 0.5), Y(cp)]);
    goal.push([X(day.d + 0.5), Y(ct)]);
  }
  const pts = (list) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  p.push(line(x0, y1, x1, y1, '#2A3340', 1));
  p.push(`<polyline points="${pts(goal)}" fill="none" stroke="#7D8792" stroke-width="1.4" stroke-dasharray="4 4"/>`);
  p.push(`<defs><filter id="pathHalo" filterUnits="userSpaceOnUse" x="${x0 - 20}" y="${y0 - 30}" width="${x1 - x0 + 40}" height="${y1 - y0 + 60}"><feGaussianBlur stdDeviation="3.5"/></filter><filter id="pathSoft" filterUnits="userSpaceOnUse" x="${x0 - 20}" y="${y0 - 30}" width="${x1 - x0 + 40}" height="${y1 - y0 + 60}"><feGaussianBlur stdDeviation="0.5"/></filter></defs>`);
  const neon = (color, w, extra = '') => `<polyline points="${pts(prod)}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"${extra}/>`;
  p.push(`<g filter="url(#pathHalo)" opacity=".85">${neon('#1F7BFF', 7)}</g>`, neon('#3D9BFF', 4.2), neon('#A8D2FF', 2.8), `<g filter="url(#pathSoft)">${neon('#EEF6FF', 1.6)}</g>`);
  // the flag where the goal ends, the dot where production ended
  const [gx, gy] = goal.at(-1);
  const [px, py] = prod.at(-1);
  p.push(line(gx, gy, gx, gy - 26, '#C7D0D9', 1.4), `<path d="M${gx} ${gy - 26} l14 5 l-14 5 z" fill="#6FA8E6"/>`);
  p.push(t(gx + 18, gy - 18, `Meta ${nf(target)}`, { size: 10, weight: 600, color: '#FFFFFF' }));
  p.push(`<circle cx="${px}" cy="${py}" r="5" fill="#EEF6FF" stroke="#3D9BFF" stroke-width="2.5"/>`);
  p.push(t(px + 12, py + 6, nf(total), { size: 11, weight: 700, color: '#EEF6FF' }), t(px + 12, py + 20, `faltaram ${nf(target - total)}`, { size: 8.5, weight: 500, color: '#6FA8E6' }));
  // the gap at the end, named
  // the two weak days, where the path flattens
  for (const d of [12, 24]) {
    const [wx, wy] = prod[d];
    p.push(`<circle cx="${wx}" cy="${wy}" r="3.5" fill="#0B0D10" stroke="#6FB4FF" stroke-width="1.6"/>`);
    p.push(t(wx + 2, wy + 16, `dia ${d}`, { size: 8, weight: 600, color: '#6FB4FF', anchor: 'middle' }));
  }
  [[1, '1 nov'], [15, '15'], [30, '30 nov']].forEach(([d, label]) => p.push(t(X(d), y1 + 16, label, { size: 8, color: '#7D8792', anchor: 'middle' })));
  p.push(line(x0, y0 - 5, x0 + 16, y0 - 5, '#3D9BFF', 3), t(x0 + 22, y0 - 2, 'produzido', { size: 8.5, color: '#C7D0D9' }), line(x0 + 84, y0 - 5, x0 + 100, y0 - 5, '#7D8792', 1.4, '4 3'), t(x0 + 106, y0 - 2, 'meta acumulada', { size: 8.5, color: '#C7D0D9' }));
  return p.join('');
}
// Under the dark block: the supporting figures, quiet and equal, and what the stops cost.
function bFigures() {
  const p = [];
  const fw = CW / 4;
  [
    [nf(pieces), 'Peças', '▲ 6,4% vs outubro'],
    [nf(pallets), 'Paletes', '▲ 5,1% vs outubro'],
    [nf(tons), 'Toneladas', '▲ 6,4% vs outubro'],
    [pct(usage), 'Aproveitamento', '▲ 2 pontos vs outubro'],
  ].forEach(([value, label, delta], i) => {
    const x = PX + i * fw;
    if (i) p.push(line(x - 14, 0, x - 14, 60, C.line));
    p.push(t(x, 10, label.toUpperCase(), { size: 8, weight: 600, color: C.muted, spacing: 1.6 }));
    p.push(t(x, 38, value, { size: 20, weight: 700, color: C.text }));
    p.push(t(x, 56, delta, { size: 9, weight: 500, color: C.primary }));
  });
  p.push(insight(84, ['Sem as paradas, o mês chegaria a ', B(`${nf(withoutStops)} milheiros`), `: ${pct(withoutStops / target)} da meta. As paradas custaram mais do que faltou.`]));
  return block(126, ...p);
}
// ---------- 02 where the missing milheiros went ----------
function bActions() {
  const p = [opener('02', 'O que olhar agora', 'alert', 'Onde ficaram os milheiros que faltaram', 'em ordem de impacto')];
  const tw = (CW - 2 * 14) / 3;
  [
    ['users', 'Turno B abaixo da meta', `−${nf(lossShiftB)}`, 'milheiros contra a meta do turno', `Fez ${pct(shifts[1].produced / shifts[1].target)}; o Turno A, ${pct(shifts[0].produced / shifts[0].target)}.`],
    ['stop', 'Troca de boquilha', `−${nf(lossNozzle)}`, 'milheiros em 14 h de linha parada', '9 trocas no mês: a maior causa.'],
    ['alert', 'Paradas sem motivo', '31', 'paradas sem causa lançada (7 h)', 'Lance o motivo na IHM.'],
  ].forEach(([ic, title, big, unit, text], i) => {
    const x = PX + i * (tw + 14);
    const y = HEAD_H;
    const first = i === 0;
    p.push(r(x, y, tw, 132, first ? C.primary : '#FFFFFF', { rx: 12, stroke: first ? undefined : C.line }));
    p.push(tile(ic, x + 18, y + 18, 24, first ? '#FFFFFF' : C.ice, C.primary));
    p.push(t(x + 52, y + 35, title, { size: 11, weight: 600, color: first ? '#FFFFFF' : C.primary }));
    p.push(t(x + 18, y + 82, big, { size: 30, weight: 700, color: first ? '#FFFFFF' : C.primary, spacing: -0.8 }));
    p.push(t(x + 18, y + 100, unit, { size: 9.5, color: first ? C.pale : C.muted }));
    p.push(t(x + 18, y + 118, text, { size: 9.5, weight: 500, color: first ? '#FFFFFF' : C.text }));
  });
  return block(HEAD_H + 132, ...p);
}

// ---------- 03 each day ----------
function bCalendar() {
  const p = [opener('03', 'Cada dia do mês', 'calendar', `Meta batida em ${met} de ${worked.length} dias`, 'cor mais escura = mais perto da meta')];
  const cg = 6;
  const cw = (CW - 6 * cg) / 7;
  const ch = 58;
  const top = HEAD_H + 4;
  WEEK.forEach((name, i) => p.push(t(PX + i * (cw + cg) + cw / 2, top, name.toUpperCase(), { size: 7.5, weight: 600, color: C.soft, anchor: 'middle', spacing: 1.2 })));
  for (const day of days) {
    const index = day.d - 1 + new Date(2026, 10, 1).getDay();
    const x = PX + (index % 7) * (cw + cg);
    const y = top + 12 + Math.floor(index / 7) * (ch + cg);
    const ratio = day.off ? null : day.produced / day.target;
    const k = shade(ratio);
    const isWeak = day.d === 12 || day.d === 24;
    p.push(r(x, y, cw, ch, k.fill, { rx: 6, stroke: isWeak ? C.accent : undefined, sw: 2.5 }));
    p.push(t(x + 9, y + 16, String(day.d), { size: 9, weight: 600, color: k.sub }));
    if (isWeak) p.push(icon('down', x + cw - 22, y + 6, 13, C.accent, 2.6));
    if (day.off) p.push(t(x + 9, y + 47, day.holiday ? 'feriado' : 'sem turno', { size: 8, color: C.soft }));
    else {
      p.push(t(x + 9, y + 37, pct(ratio), { size: 15, weight: 600, color: k.ink }));
      p.push(t(x + 9, y + 50, `${nf(day.produced, 1)} mil.`, { size: 8, color: k.sub }));
    }
  }
  const ly = top + 12 + 5 * (ch + cg) + 14;
  [[C.primary, 'meta batida'], [C.sky, '90 a 99% da meta'], [C.ice, 'abaixo de 90%'], [C.wash, 'sem produção']].forEach(([fill, label], i) => {
    const x = PX + i * 132;
    p.push(r(x, ly - 9, 11, 11, fill, { rx: 3, stroke: fill === C.ice || fill === C.wash ? C.line : undefined }));
    p.push(t(x + 17, ly, label, { size: 9, color: C.muted }));
  });
  p.push(r(PX + 4 * 132, ly - 9, 11, 11, '#FFFFFF', { rx: 3, stroke: C.accent, sw: 2 }));
  p.push(t(PX + 4 * 132 + 17, ly, 'dias mais fracos', { size: 9, color: C.muted }));
  const iy = ly + 22;
  p.push(insight(iy, ['Os dias 12 e 24, sozinhos, deixaram de fazer ', B(`${nf(lossWeak)} milheiros`), ` dos ${nf(target - total)} que faltaram para a meta.`]));
  return block(iy + 42, ...p);
}
function bWeeks() {
  const p = [opener('04', 'Semana a semana', 'weeks', 'Todas as semanas passaram de 90% da meta', 'produzido de meta, em milheiros')];
  const weeks = [['02 a 07/11', 2, 7], ['09 a 14/11', 9, 14], ['16 a 21/11', 16, 21], ['23 a 28/11', 23, 28], ['30/11', 30, 30]].map(([label, a, b]) => {
    const list = worked.filter((day) => day.d >= a && day.d <= b);
    return { label, produced: list.reduce((s, d) => s + d.produced, 0), target: list.reduce((s, d) => s + d.target, 0) };
  });
  const wg = 10;
  const ww = (CW - 4 * wg) / 5;
  weeks.forEach((w, i) => {
    const x = PX + i * (ww + wg);
    const ratio = w.produced / w.target;
    p.push(r(x, HEAD_H, ww, 84, C.wash, { rx: 10 }));
    p.push(t(x + 14, HEAD_H + 22, w.label, { size: 9, color: C.muted }));
    p.push(t(x + 14, HEAD_H + 50, pct(ratio), { size: 19, weight: 600, color: ratio >= 1 ? C.primary : C.text }));
    p.push(t(x + 14, HEAD_H + 70, `${nf(w.produced)} de ${nf(w.target)}`, { size: 8.5, color: C.muted }));
    p.push(r(x + 14, HEAD_H + 76, ww - 28, 3, '#FFFFFF', { rx: 1.5 }), r(x + 14, HEAD_H + 76, (ww - 28) * Math.min(ratio, 1), 3, ratio >= 1 ? C.primary : C.sky, { rx: 1.5 }));
  });
  return block(HEAD_H + 84, ...p);
}

// ---------- 05 + 06 production ----------
function bDaily() {
  const p = [opener('05', 'Produção dia a dia', 'bars', 'Os dias 12 e 24 foram os mais fracos do mês', 'milheiros · traço = meta do dia')];
  const gx = PX + 26;
  const gy = HEAD_H + 22;
  const gw = CW - 26;
  const gh = 200;
  for (const v of [0, 50, 100]) {
    const y = gy + gh - (v / 100) * gh;
    p.push(line(gx, y, gx + gw, y, C.line, v ? 0.8 : 1.2));
    p.push(t(gx - 8, y + 3, nf(v), { size: 8.5, color: C.soft, anchor: 'end' }));
  }
  const slot = gw / 30;
  for (const day of days) {
    const x = gx + (day.d - 1) * slot;
    if (!day.off) {
      const isWeak = day.d === 12 || day.d === 24;
      const bh = (day.produced / 100) * gh;
      // the two weak days are the only strong colour: everything else steps back
      p.push(r(x + slot * 0.18, gy + gh - bh, slot * 0.64, bh, isWeak ? C.accent : day.produced >= day.target ? C.primary : C.pale, { rx: 2 }));
      const ty = gy + gh - (day.target / 100) * gh;
      p.push(line(x + 1.5, ty, x + slot - 1.5, ty, C.text, 1.4));
      if (isWeak) p.push(t(x + slot / 2, gy + gh - bh - 8, pct(day.produced / day.target), { size: 9, weight: 700, color: C.accent, anchor: 'middle' }));
    }
    p.push(t(x + slot / 2, gy + gh + 16, String(day.d), { size: 7.5, weight: day.d === 12 || day.d === 24 ? 700 : 400, color: day.off ? C.line : day.d === 12 || day.d === 24 ? C.accent : C.muted, anchor: 'middle' }));
  }
  const iy = gy + gh + 34;
  p.push(insight(iy, ['No dia 12 o contador foi editado à mão e no 24 a IHM reiniciou: ', B('confira os registros desses dias'), '.']));
  return block(iy + 42, ...p);
}
function bRhythm() {
  const p = [opener('06', 'Ritmo ao longo do dia', 'pulse', 'O ritmo cai 37% na hora do almoço', 'milheiros por hora, média do mês')];
  const hrs = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
  const prof = [3.6, 4.4, 4.6, 4.5, 4.7, 4.6, 4.2, 2.9, 3.4, 4.3, 4.4, 4.5, 4.3, 4.1, 3.9, 3.8, 3.1];
  const ax = PX + 26;
  const ay = HEAD_H + 10;
  const aw = CW - 26;
  const ah = 150;
  const hx = (i) => ax + (i / (hrs.length - 1)) * aw;
  const hyv = (v) => ay + ah - (v / 5) * ah;
  for (const v of [0, 2.5, 5]) {
    p.push(line(ax, hyv(v), ax + aw, hyv(v), C.line, v ? 0.8 : 1.2));
    p.push(t(ax - 8, hyv(v) + 3, nf(v, 1), { size: 8.5, color: C.soft, anchor: 'end' }));
  }
  // the lunch dip is the only thing in colour
  p.push(r(hx(6.5), ay, hx(8.5) - hx(6.5), ah, C.ice));
  const pts = prof.map((v, i) => `${hx(i)},${hyv(v)}`).join(' ');
  p.push(`<polyline points="${pts}" fill="none" stroke="${C.primary}" stroke-width="2.2" stroke-linejoin="round"/>`);
  hrs.forEach((h, i) => p.push(t(hx(i), ay + ah + 16, `${h}h`, { size: 8, weight: i === 7 ? 700 : 400, color: i === 7 ? C.accent : C.muted, anchor: 'middle' })));
  p.push(`<circle cx="${hx(7)}" cy="${hyv(2.9)}" r="5" fill="${C.accent}" stroke="#FFFFFF" stroke-width="2"/>`);
  p.push(t(hx(7), hyv(2.9) + 22, '2,9 por hora', { size: 9.5, weight: 700, color: C.accent, anchor: 'middle' }));
  const iy = ay + ah + 34;
  p.push(insight(iy, ['Revezar o almoço e manter 4,5 por hora nesse horário renderia cerca de ', B(`${nf(1.6 * worked.length)} milheiros a mais`), ' no mês.']));
  return block(iy + 42, ...p);
}

// ---------- 07 + 08 time and stops ----------
function bTime() {
  const p = [opener('07', 'Para onde foi o tempo', 'clock', `${hours.producing} das ${planned} horas de turno produzindo`, 'cada quadrado é 1 hora de turno')];
  const parts = [
    [hours.producing, C.pale, 'produzindo'],
    [hours.stopped, C.accent, 'parada'],
    [hours.manual, C.sky, 'em manual'],
  ];
  const fy = HEAD_H + 22;
  parts.forEach(([v, color, label], i) => {
    const x = PX + i * 170;
    p.push(r(x, fy - 22, 4, 38, color, { rx: 2 }));
    p.push(t(x + 14, fy - 2, `${v} h`, { size: 20, weight: 600, color: i === 1 ? C.accent : C.text }));
    p.push(t(x + 14, fy + 14, label, { size: 10, color: C.muted }));
  });
  const cols = 36;
  const gap = 3;
  const size = (CW - (cols - 1) * gap) / cols;
  const wy = fy + 40;
  let n = 0;
  for (const [v, color] of parts)
    for (let i = 0; i < v; i++, n++)
      p.push(r(PX + (n % cols) * (size + gap), wy + Math.floor(n / cols) * (size + gap), size, size, color, { rx: 2 }));
  const wEnd = wy + Math.ceil(n / cols) * (size + gap);
  p.push(t(PX, wEnd + 18, `Outras ${hours.offline} h sem comunicação com a IHM ficam de fora: não são parada.`, { size: 9.5, color: C.soft }));
  const iy = wEnd + 34;
  p.push(insight(iy, ['As ', B(`${hours.stopped} h paradas`), ' equivalem a cerca de ', B(`${nf(lost)} milheiros`), `: mais que o dobro dos ${nf(target - total)} que faltaram.`]));
  return block(iy + 42, ...p);
}
function bStops() {
  const p = [opener('08', 'Por que a linha parou', 'stop', 'Troca de boquilha foi a maior causa', `${hours.stopped} horas paradas no mês`)];
  const smax = Math.max(...stops.map((s) => s[1]));
  const bx = PX + 196;
  const bw = CW - 196 - 96;
  stops.forEach(([name, h, times], i) => {
    const y = HEAD_H + 16 + i * 38;
    const none = i === stops.length - 1;
    const top = i === 0;
    p.push(t(PX, y, name, { size: 11, weight: top ? 700 : 500, color: top ? C.primary : C.text }));
    p.push(r(bx, y - 10, bw, 12, C.wash, { rx: 6 }));
    p.push(r(bx, y - 10, bw * (h / smax), 12, none ? 'url(#hatch)' : top ? C.primary : C.sky, { rx: 6, stroke: none ? C.sky : undefined }));
    p.push(t(W - PX - 44, y, `${times}×`, { size: 9.5, color: C.muted, anchor: 'end' }));
    p.push(t(W - PX, y, `${nf(h, 1)} h`, { size: 11, weight: top ? 700 : 600, color: top ? C.primary : C.text, anchor: 'end' }));
  });
  const ny = HEAD_H + 16 + stops.length * 38 - 6;
  p.push(t(PX, ny, 'Hachurado: paradas sem motivo lançado. Com o motivo na IHM, elas entram nas causas acima.', { size: 9.5, color: C.soft }));
  const iy = ny + 18;
  p.push(insight(iy, ['Reduzir pela metade o tempo de troca de boquilha devolve cerca de ', B(`${nf(lossNozzle / 2)} milheiros por mês`), '.']));
  return block(iy + 42, ...p);
}

// ---------- 09 – 11 shifts, products, check ----------
function bShifts() {
  const p = [opener('09', 'Os turnos lado a lado', 'users', 'O Turno A bateu a meta; o B ficou em 88%', 'meta de cada turno: metade da do mês')];
  const half = (CW - 14) / 2;
  shifts.forEach((shift, i) => {
    const x = PX + i * (half + 14);
    const ratio = shift.produced / shift.target;
    const y = HEAD_H;
    const behind = ratio < 1;
    p.push(r(x, y, half, 150, C.wash, { rx: 12, stroke: behind ? C.accent : undefined, sw: 2 }));
    p.push(t(x + 22, y + 30, shift.name.toUpperCase(), { size: 9, weight: 600, color: C.muted, spacing: 2.4 }));
    p.push(t(x + half - 22, y + 30, shift.time, { size: 9.5, color: C.muted, anchor: 'end' }));
    p.push(t(x + 22, y + 72, nf(shift.produced), { size: 30, weight: 600 }));
    p.push(t(x + 22, y + 90, 'milheiros', { size: 10, color: C.muted }));
    if (behind) p.push(t(x + half - 22, y + 72, `−${nf(shift.target - shift.produced)}`, { size: 18, weight: 700, color: C.accent, anchor: 'end' }), t(x + half - 22, y + 90, 'contra a meta', { size: 9, color: C.muted, anchor: 'end' }));
    p.push(r(x + 22, y + 106, half - 44, 8, '#FFFFFF', { rx: 4 }));
    p.push(r(x + 22, y + 106, (half - 44) * Math.min(ratio, 1), 8, behind ? C.accent : C.primary, { rx: 4 }));
    p.push(rich(x + 22, y + 134, [[`${pct(ratio)} da meta`, { weight: 600, color: C.primary }], `  ·  ${pct(shift.use)} de aproveitamento`], { size: 10, color: C.muted }));
  });
  const iy = HEAD_H + 168;
  p.push(insight(iy, ['Se o Turno B chegasse à meta, o mês teria ', B(`mais ${nf(lossShiftB)} milheiros`), ': o suficiente para bater a meta do mês.']));
  return block(iy + 42, ...p);
}
function bProducts() {
  const p = [opener('10', 'O que foi produzido', 'box', 'O Tijolo 9F foi quase metade do mês', 'milheiros por produto')];
  const shades = [C.primary, C.mid, C.accent, C.sky, C.pale];
  let px = PX;
  products.forEach((prod, i) => {
    const w = CW * prod.share;
    p.push(r(px, HEAD_H, w - 2, 22, shades[i], { rx: 3 }));
    if (prod.share > 0.1) p.push(t(px + 8, HEAD_H + 15, pct(prod.share), { size: 9.5, weight: 600, color: '#FFFFFF' }));
    px += w;
  });
  products.forEach((prod, i) => {
    const y = HEAD_H + 54 + i * 24;
    p.push(r(PX, y - 8, 9, 9, shades[i], { rx: 2 }));
    p.push(t(PX + 16, y, prod.name, { size: 10.5, weight: i === 0 ? 600 : 400 }));
    p.push(line(PX + 190, y - 3, W - PX - 110, y - 3, C.line, 0.8, '1 3'));
    p.push(t(W - PX - 44, y, pct(prod.share), { size: 10, color: C.muted, anchor: 'end' }));
    p.push(t(W - PX, y, nf(prod.produced), { size: 10.5, weight: 600, anchor: 'end' }));
  });
  return block(HEAD_H + 54 + 4 * 24 + 6, ...p);
}
function bCheck() {
  const p = [opener('11', 'Conferência dos dados', 'shield', 'Os números batem com a IHM', 'de onde vêm os números')];
  const rows = [
    ['Contagem', 'Total igual ao contador da IHM no fechamento de cada turno.'],
    ['Ajustes', '12/11 contador editado à mão (−1.200 peças) · 24/11 IHM reiniciada, dia recalculado.'],
    ['Sem IHM', `${hours.offline} h sem comunicação, mostradas à parte e nunca como parada.`],
  ];
  rows.forEach(([label, text], i) => {
    const y = HEAD_H + 6 + i * 30;
    p.push(t(PX, y, label, { size: 10, weight: 600, color: C.primary }));
    p.push(t(PX + 90, y, text, { size: 10 }));
    p.push(line(PX, y + 12, W - PX, y + 12));
  });
  return block(HEAD_H + 6 + 2 * 30 + 12, ...p);
}

// ---------- pages: the month first, then one theme per page ----------
const page = (n, top, blocks, gap) => svg((n === 1 ? band() + heroBlock() : head()) + stack(top, blocks, gap) + foot(n));
const pages = [
  page(1, BAND + 34, [bFigures(), bActions()], 44),
  page(2, 140, [bCalendar(), bWeeks()], 52),
  page(3, 140, [bDaily(), bRhythm()], 56),
  page(4, 140, [bTime(), bStops()], 56),
  page(5, 140, [bShifts(), bProducts(), bCheck()], 48),
];
pages.forEach((content, i) => writeFileSync(join(out, `pagina-${i + 1}.svg`), content));
// <object> (not <img>) so each page can load Montserrat.
writeFileSync(
  join(out, 'index.html'),
  `<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8"><title>Balanço mensal — rascunho</title>
<style>body{margin:0;background:#E9EDF1;display:flex;flex-direction:column;align-items:center;gap:28px;padding:28px}object{box-shadow:0 10px 36px #1B558526;background:#fff}</style>
${pages.map((_, i) => `<object data="pagina-${i + 1}.svg" type="image/svg+xml" width="794" height="1123"></object>`).join('')}</html>`,
);
console.log({ total: Math.round(total), target, met, worked: worked.length, lost: Math.round(lost), lossShiftB: Math.round(lossShiftB), lossNozzle: Math.round(lossNozzle), lossWeak: Math.round(lossWeak) });
