'use strict';
// Design tokens that do not depend on the DOM: UI scale, density, fonts, console palettes (with a contrast check),
// the mode list and the lint rules that keep long dashes and filler words out of the interface text.

const SCALES = [90, 100, 125, 150, 175];
const nearestScale = (v) => { const n = Number(v); if (!isFinite(n)) return 100; return SCALES.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a)); };

// Window width is measured in CSS pixels, so Windows scaling is already taken into account.
const densityFor = (cssWidth) => (Number(cssWidth) > 1920 ? 'spacious' : 'compact');
// Suggested extra UI scale. Only very wide work areas (a 4K screen left at 100% in Windows) get a bump; nothing is guessed below that.
const suggestScale = (cssWidth) => (Number(cssWidth) >= 3400 ? 150 : 100);

const UI_FONT = "Inter, 'Segoe UI', system-ui, -apple-system, 'Noto Sans', sans-serif";
const MONO = {
  'jetbrains': { name: 'JetBrains Mono', css: "'JetBrains Mono', 'Cascadia Mono', Consolas, monospace" },
  'cascadia': { name: 'Cascadia Code', css: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace" },
  'fira': { name: 'Fira Code', css: "'Fira Code', 'JetBrains Mono', Consolas, monospace" },
  'system': { name: 'Системный моноширинный', css: "ui-monospace, 'Cascadia Mono', Consolas, 'DejaVu Sans Mono', monospace" },
};
const monoCss = (id) => (MONO[id] || MONO.jetbrains).css;
const clampSize = (v, def = 13) => { const n = Math.round(Number(v)); if (!isFinite(n) || n === 0) return def; return Math.min(26, Math.max(9, n)); };

/* ---------- colour helpers ---------- */
const hex2rgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(h); if (!m) throw new Error('bad colour ' + h); const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgb2hex = (c) => '#' + c.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
const lum = (h) => { const [r, g, b] = hex2rgb(h).map((x) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// Moves a colour toward white (dark background) or black (light background) in small steps until the contrast is enough.
function ensureContrast(fg, bg, min = 4.5) {
  let c = hex2rgb(fg); const toward = lum(bg) < 0.5 ? 255 : 0;
  for (let i = 0; i < 60 && contrast(rgb2hex(c), bg) < min; i++) c = c.map((x) => x + (toward - x) * 0.06);
  return rgb2hex(c);
}

/* ---------- console palettes ---------- */
const ANSI_KEYS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
const RAW = {
  opsdark: { name: 'Ops Deck (тёмная)', dark: true, background: '#0b0d11', foreground: '#d3d8e2', cursor: '#4cc9b0', selectionBackground: '#25423d', ansi: ['#6b7385', '#ff8a80', '#8fe3cf', '#e6c07b', '#7aa2f7', '#c792ea', '#4cc9b0', '#d3d8e2', '#8a93a6', '#ffb4ab', '#a8efdc', '#f2d28f', '#9db8fa', '#dcaaf2', '#7edcc6', '#f2f4f8'] },
  opslight: { name: 'Ops Deck (светлая)', dark: false, background: '#fbfbfa', foreground: '#1f2430', cursor: '#0b7a67', selectionBackground: '#cfe8e2', ansi: ['#4a5160', '#b3261e', '#146c5a', '#7a5a00', '#2a56b8', '#8a3fa8', '#0b6f7a', '#394050', '#5b6372', '#c6342b', '#18806b', '#8a6500', '#2f63cf', '#9b4bbd', '#0d808c', '#1f2430'] },
  dracula: { name: 'Dracula', dark: true, background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f2', selectionBackground: '#44475a', ansi: ['#6272a4', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2', '#7a88b8', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff'] },
  solarized: { name: 'Solarized Dark', dark: true, background: '#002b36', foreground: '#93a1a1', cursor: '#93a1a1', selectionBackground: '#073642', ansi: ['#657b83', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#839496', '#cb4b16', '#93a1a1', '#b5a57a', '#6c9ec9', '#6c71c4', '#4db8ad', '#fdf6e3'] },
  contrast: { name: 'Высокая контрастность', dark: true, background: '#000000', foreground: '#ffffff', cursor: '#ffff00', selectionBackground: '#1a4d8f', ansi: ['#9a9a9a', '#ff6b6b', '#4dff88', '#ffe066', '#7ab8ff', '#ff7ae0', '#4ff0ff', '#e6e6e6', '#b3b3b3', '#ff8f8f', '#7dffa6', '#fff08a', '#a3ccff', '#ff9eea', '#85f5ff', '#ffffff'] },
};
// Every colour is checked against the background and nudged when it is too dim: the same code runs for the app and for the test.
const PALETTES = {};
for (const [id, p] of Object.entries(RAW)) {
  const foreground = ensureContrast(p.foreground, p.background, 7);
  // Selection must not hide the text: keep the text colour inside the selection and make the highlight translucent.
  const theme = { background: p.background, foreground, cursor: p.cursor, selectionForeground: foreground, selectionBackground: p.selectionBackground + '80' };
  ANSI_KEYS.forEach((k, i) => { theme[k] = ensureContrast(p.ansi[i], p.background, 4.5); });
  PALETTES[id] = { id, name: p.name, dark: p.dark, theme };
}
const paletteFor = (id, themeDark) => PALETTES[id] || (themeDark === false ? PALETTES.opslight : PALETTES.opsdark);
const paletteIssues = (p) => ANSI_KEYS.filter((k) => contrast(p.theme[k], p.theme.background) < 4.5).concat(contrast(p.theme.foreground, p.theme.background) < 7 ? ['foreground'] : []);

/* ---------- application themes ---------- */
const THEMES = {
  dark: { '--bg': '#0d0f13', '--panel': '#12151b', '--raise': '#1b2029', '--box': '#161a21', '--term': '#0b0d11', '--line': '#232833', '--line2': '#2a303c', '--line3': '#343c4b', '--text': '#e6e9ef', '--muted': '#9aa3b5', '--faint': '#6b7385', '--accent': '#4cc9b0', '--accent2': '#63d9c1', '--ink': '#08110f', '--ctl': '#171b23', '--ctlh': '#1d222c', '--hover': '#171b22', '--sel': '#1c2b29', '--selline': '#2f7f70', '--ok': '#8fe3cf', '--okbg': '#16302b', '--okline': '#2f7f70', '--prod': '#ffb4ab', '--prodbg': '#3a1f1f', '--prodline': '#a8433a', '--err': '#ff8a80', '--warn': '#e6c07b', '--warnbg': '#3a3017', '--scrim': 'rgba(5,6,8,.62)', '--shadow': 'rgba(0,0,0,.5)', '--focus': 'rgba(76,201,176,.35)', '--thumb': '#2c3340', '--thumbh': '#3d4657' },
  light: { '--bg': '#f4f5f6', '--panel': '#ffffff', '--raise': '#eceef1', '--box': '#ffffff', '--term': '#fbfbfa', '--line': '#dde0e5', '--line2': '#cdd2d9', '--line3': '#b9c0ca', '--text': '#1b2029', '--muted': '#556070', '--faint': '#7a8494', '--accent': '#0b7a67', '--accent2': '#0e8f79', '--ink': '#ffffff', '--ctl': '#ffffff', '--ctlh': '#f1f3f5', '--hover': '#eef0f3', '--sel': '#dff0ec', '--selline': '#7bbfb2', '--ok': '#0b6a59', '--okbg': '#dff0ec', '--okline': '#7bbfb2', '--prod': '#9b1c13', '--prodbg': '#fde8e6', '--prodline': '#d9776f', '--err': '#b3261e', '--warn': '#7a5a00', '--warnbg': '#fff3d1', '--scrim': 'rgba(20,24,30,.38)', '--shadow': 'rgba(20,24,30,.2)', '--focus': 'rgba(11,122,103,.28)', '--thumb': '#c3c9d2', '--thumbh': '#aab2be' },
};
const themeIssues = (id) => { const t = THEMES[id]; const out = []; for (const [fg, bg] of [['--text', '--bg'], ['--text', '--panel'], ['--muted', '--panel'], ['--muted', '--bg'], ['--accent', '--panel'], ['--ink', '--accent'], ['--ok', '--okbg'], ['--prod', '--prodbg'], ['--err', '--panel'], ['--warn', '--panel']]) if (contrast(t[fg], t[bg]) < 4.5) out.push(fg + ' на ' + bg); return out; };
const resolveTheme = (pref, systemDark) => (pref === 'light' ? 'light' : pref === 'dark' ? 'dark' : systemDark === false ? 'light' : 'dark');

/* ---------- modes (what the switch shows) ---------- */
const MODES = [
  { id: 'hosts', title: 'Хосты', short: 'Хосты', icon: 'server', fixed: true },
  { id: 'claude', title: 'Claude', short: 'Claude', icon: 'sparkle', fixed: true },
  { id: 'docker', title: 'Docker', short: 'Docker', icon: 'box' },
  { id: 'ansible', title: 'Ansible', short: 'Ansible', icon: 'play' },
  { id: 'repos', title: 'Репозитории', short: 'Репо', icon: 'branch' },
  { id: 'files', title: 'Файлы', short: 'Файлы', icon: 'files' },
  { id: 'journal', title: 'Журнал', short: 'Журнал', icon: 'scroll' },
];
const DEFAULT_MODES = ['hosts', 'claude'];
const enabledModes = (list) => { const set = new Set([...(Array.isArray(list) ? list : DEFAULT_MODES)]); return MODES.filter((m) => m.fixed || set.has(m.id)); };
// How many modes fit before the rest goes to the "more" menu (width of the segment bar in CSS pixels).
const splitModes = (modes, barWidth, perMode = 112) => { const n = Math.max(2, Math.floor(Number(barWidth) / perMode)); return modes.length <= n ? { shown: modes, more: [] } : { shown: modes.slice(0, n - 1), more: modes.slice(n - 1) }; };

/* ---------- interface text lint ---------- */
const LONG_DASH = new RegExp('[' + String.fromCharCode(0x2014, 0x2013) + ']');
const FILLER = /бесшовн|интуитивн|революцион|инновацион|мощн(ый|ая|ое|ые|ого|ому|ым|ых)\b|в один клик|seamless|intuitive|powerful|robust|cutting-edge/i;
const EXCLAIM = /[А-Яа-яЁё]!(?=['"`\s<)\]])/;
const lintText = (text) => { const out = []; String(text).split('\n').forEach((l, i) => { if (LONG_DASH.test(l)) out.push({ line: i + 1, rule: 'long-dash', text: l.trim().slice(0, 100) }); if (FILLER.test(l)) out.push({ line: i + 1, rule: 'filler', text: l.trim().slice(0, 100) }); if (EXCLAIM.test(l)) out.push({ line: i + 1, rule: 'exclaim', text: l.trim().slice(0, 100) }); }); return out; };

module.exports = { SCALES, nearestScale, densityFor, suggestScale, UI_FONT, MONO, monoCss, clampSize, contrast, ensureContrast, ANSI_KEYS, PALETTES, paletteFor, paletteIssues, THEMES, themeIssues, resolveTheme, MODES, DEFAULT_MODES, enabledModes, splitModes, lintText };
