'use strict';
// Design tokens that do not depend on the DOM: UI scale, density, fonts, console palettes (with a contrast check),
// application themes, accent/shape/background customization, the mode list and the lint rules that keep long dashes
// and filler words out of the interface text.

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
const mixHex = (a, b, t) => { const x = hex2rgb(a), y = hex2rgb(b); return rgb2hex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]); };
const rgbaHex = (h, alpha) => { const [r, g, b] = hex2rgb(h); return `rgba(${r},${g},${b},${alpha})`; };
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
  cp2077: { name: 'Cyberpunk 2077', dark: true, background: '#08060c', foreground: '#e6fbff', cursor: '#fcee0a', selectionBackground: '#5e1432', ansi: ['#7c6f94', '#ff2a6d', '#05ffa1', '#fcee0a', '#00f0ff', '#ff6ac1', '#00f0ff', '#e6fbff', '#9c8db8', '#ff5c93', '#52ffbe', '#fff35c', '#5cf6ff', '#ff94d4', '#66f7ff', '#ffffff'] },
  matrix: { name: 'Матрица', dark: true, background: '#010602', foreground: '#b8ffc2', cursor: '#00ff41', selectionBackground: '#0e471a', ansi: ['#4f965c', '#ff5975', '#00ff41', '#c7ff47', '#4ae3b5', '#9bff8f', '#24ff9c', '#b8ffc2', '#6bb578', '#ff7d93', '#5cff85', '#dcff85', '#7ef0ce', '#c4ffbc', '#70ffbd', '#e8ffeb'] },
  amber: { name: 'Ретро-янтарь', dark: true, background: '#090704', foreground: '#ffe4b0', cursor: '#ffb000', selectionBackground: '#4d330c', ansi: ['#9c7c48', '#ff6b57', '#9ee37d', '#ffb000', '#e8b95b', '#f5986e', '#ffd166', '#ffe4b0', '#ba965c', '#ff8b7a', '#b9ed9f', '#ffc94d', '#f2cf83', '#fab496', '#ffe094', '#fff5de'] },
  catppuccin: { name: 'Catppuccin Mocha', dark: true, background: '#11111b', foreground: '#cdd6f4', cursor: '#cba6f7', selectionBackground: '#3b3754', ansi: ['#7f849c', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#cba6f7', '#94e2d5', '#cdd6f4', '#9399b2', '#f7a6bd', '#bcecb8', '#fbecc8', '#a6c6fc', '#d9bdf9', '#b0ebe1', '#ffffff'] },
  dnd: { name: 'D&D Tabletop', dark: true, background: '#120e0b', foreground: '#f3e5c8', cursor: '#d9a84e', selectionBackground: '#4f211c', ansi: ['#968167', '#e05a52', '#7cc476', '#e0b354', '#7aa4d6', '#c988b8', '#6fbcb3', '#f3e5c8', '#b09a7e', '#eb7c75', '#99d494', '#ebc878', '#99bce3', '#d9a5cb', '#90cfc8', '#fff6e3'] },
  blueprint: { name: 'Blueprint CAD', dark: true, background: '#071b33', foreground: '#e8f6ff', cursor: '#58c4ff', selectionBackground: '#184b82', ansi: ['#7ea8d1', '#ff7b93', '#6ee7b7', '#fde047', '#60a5fa', '#c084fc', '#58c4ff', '#e8f6ff', '#9ec0e0', '#ff9cad', '#93f0cb', '#fef08a', '#93c5fd', '#d8b4fe', '#8cd8ff', '#ffffff'] },
  sakura: { name: 'Сакура (светлая)', dark: false, background: '#fffafc', foreground: '#2c1922', cursor: '#b8295c', selectionBackground: '#f7d4e2', ansi: ['#634856', '#b82348', '#1b6e4e', '#855500', '#2d53a8', '#8c2d8a', '#0c6b78', '#3d2732', '#7a5d6c', '#cc2d55', '#21825d', '#996200', '#3863c4', '#a1389e', '#107e8c', '#2c1922'] },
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
  cp2077: { '--bg': '#0b0910', '--panel': '#130e1a', '--raise': '#1d1428', '--box': '#161020', '--term': '#08060c', '--line': '#3d1930', '--line2': '#59203f', '--line3': '#ff2a6d', '--text': '#f2f6ff', '--muted': '#b5a3c9', '--faint': '#857099', '--accent': '#fcee0a', '--accent2': '#fff352', '--ink': '#09080d', '--ctl': '#1b1224', '--ctlh': '#271834', '--hover': '#22152e', '--sel': '#2d2410', '--selline': '#fcee0a', '--ok': '#52f6ff', '--okbg': '#0b2d36', '--okline': '#00d9e8', '--prod': '#ff8fb3', '--prodbg': '#3d1022', '--prodline': '#ff2a6d', '--err': '#ff6696', '--warn': '#fcee0a', '--warnbg': '#362e08', '--scrim': 'rgba(6,4,10,.72)', '--shadow': 'rgba(0,0,0,.7)', '--focus': 'rgba(252,238,10,.38)', '--thumb': '#4a1d3a', '--thumbh': '#ff2a6d' },
  'liquid-glass': { '--bg': '#0e1629', '--panel': '#152038', '--raise': '#1e2c4a', '--box': '#17233d', '--term': '#0b1120', '--line': '#2d3f63', '--line2': '#3a507a', '--line3': '#526fa3', '--text': '#f1f5f9', '--muted': '#a9bdd9', '--faint': '#7a91b3', '--accent': '#56ccf2', '--accent2': '#7dd9f7', '--ink': '#061724', '--ctl': '#1c2a47', '--ctlh': '#25375c', '--hover': '#1f2f4f', '--sel': '#183754', '--selline': '#56ccf2', '--ok': '#7ef2a9', '--okbg': '#113327', '--okline': '#34b878', '--prod': '#ffa8b8', '--prodbg': '#3d1927', '--prodline': '#e05878', '--err': '#ff8ca0', '--warn': '#fcd368', '--warnbg': '#3b2e12', '--scrim': 'rgba(7,12,24,.56)', '--shadow': 'rgba(0,0,0,.55)', '--focus': 'rgba(86,204,242,.38)', '--thumb': '#344970', '--thumbh': '#4d6a9e' },
  vscode: { '--bg': '#1f1f1f', '--panel': '#181818', '--raise': '#252526', '--box': '#1e1e1e', '--term': '#181818', '--line': '#2b2b2b', '--line2': '#383838', '--line3': '#4c4c4c', '--text': '#d4d4d4', '--muted': '#9d9d9d', '--faint': '#787878', '--accent': '#3794ff', '--accent2': '#5aa7ff', '--ink': '#091524', '--ctl': '#252526', '--ctlh': '#2e2e30', '--hover': '#2a2d2e', '--sel': '#093457', '--selline': '#3794ff', '--ok': '#89d185', '--okbg': '#173018', '--okline': '#4b8f48', '--prod': '#ff9e9e', '--prodbg': '#3d1b1b', '--prodline': '#d14c4c', '--err': '#f48771', '--warn': '#e5c07b', '--warnbg': '#382d14', '--scrim': 'rgba(0,0,0,.58)', '--shadow': 'rgba(0,0,0,.55)', '--focus': 'rgba(55,148,255,.38)', '--thumb': '#3c3c3c', '--thumbh': '#525252' },
  telegram: { '--bg': '#0e1621', '--panel': '#17212b', '--raise': '#202e3d', '--box': '#182430', '--term': '#0c131c', '--line': '#233242', '--line2': '#2d4054', '--line3': '#3c556e', '--text': '#eef4fa', '--muted': '#96acc2', '--faint': '#6d8296', '--accent': '#68aae8', '--accent2': '#85bcf0', '--ink': '#091521', '--ctl': '#1d2b38', '--ctlh': '#243546', '--hover': '#1e2c3a', '--sel': '#223e5c', '--selline': '#68aae8', '--ok': '#7de088', '--okbg': '#153320', '--okline': '#3c994a', '--prod': '#ff9ea3', '--prodbg': '#3d1c22', '--prodline': '#d15660', '--err': '#ff858c', '--warn': '#f0c45d', '--warnbg': '#382c12', '--scrim': 'rgba(6,10,16,.62)', '--shadow': 'rgba(0,0,0,.52)', '--focus': 'rgba(104,170,232,.36)', '--thumb': '#2c3f52', '--thumbh': '#3d566e' },
  discord: { '--bg': '#313338', '--panel': '#2b2d31', '--raise': '#383a40', '--box': '#2b2d31', '--term': '#1e1f22', '--line': '#3f4147', '--line2': '#4a4d54', '--line3': '#5c6069', '--text': '#f2f3f5', '--muted': '#b5bac1', '--faint': '#8e939c', '--accent': '#8ea1ff', '--accent2': '#a6b5ff', '--ink': '#0d1129', '--ctl': '#35373c', '--ctlh': '#404249', '--hover': '#36383e', '--sel': '#3b3f5c', '--selline': '#7b8ff7', '--ok': '#6ee7a0', '--okbg': '#173824', '--okline': '#2ea85d', '--prod': '#ffa3a5', '--prodbg': '#451d20', '--prodline': '#e0484c', '--err': '#ff8a8c', '--warn': '#f5c75d', '--warnbg': '#3f3214', '--scrim': 'rgba(15,16,19,.64)', '--shadow': 'rgba(0,0,0,.55)', '--focus': 'rgba(142,161,255,.4)', '--thumb': '#43464d', '--thumbh': '#585c66' },
  dnd: { '--bg': '#19130f', '--panel': '#241a14', '--raise': '#30221a', '--box': '#261b15', '--term': '#120e0b', '--line': '#473424', '--line2': '#664b30', '--line3': '#9e7844', '--text': '#f5e7cc', '--muted': '#c4ae8c', '--faint': '#947e60', '--accent': '#e0b050', '--accent2': '#edc46d', '--ink': '#1a120a', '--ctl': '#2c2018', '--ctlh': '#38291f', '--hover': '#302219', '--sel': '#45221d', '--selline': '#c99738', '--ok': '#8ee089', '--okbg': '#1c331b', '--okline': '#4e994a', '--prod': '#ffaba6', '--prodbg': '#471b19', '--prodline': '#c94038', '--err': '#ff8c85', '--warn': '#f0c05a', '--warnbg': '#3d2e11', '--scrim': 'rgba(12,8,6,.68)', '--shadow': 'rgba(0,0,0,.62)', '--focus': 'rgba(224,176,80,.38)', '--thumb': '#573f29', '--thumbh': '#85623d' },
  matrix: { '--bg': '#020803', '--panel': '#051107', '--raise': '#091d0c', '--box': '#061408', '--term': '#010602', '--line': '#12401b', '--line2': '#1a5c27', '--line3': '#288a3b', '--text': '#c8ffcf', '--muted': '#6bc97b', '--faint': '#3f8a4d', '--accent': '#00ff41', '--accent2': '#4dff7a', '--ink': '#020d04', '--ctl': '#081a0b', '--ctlh': '#0e2913', '--hover': '#0a210e', '--sel': '#0c3314', '--selline': '#00ff41', '--ok': '#4dff7a', '--okbg': '#082b10', '--okline': '#00cc33', '--prod': '#ff94a8', '--prodbg': '#380f18', '--prodline': '#e03655', '--err': '#ff758f', '--warn': '#d4ff47', '--warnbg': '#243008', '--scrim': 'rgba(1,5,2,.72)', '--shadow': 'rgba(0,0,0,.7)', '--focus': 'rgba(0,255,65,.35)', '--thumb': '#164d21', '--thumbh': '#247a35' },
  amber: { '--bg': '#0d0a06', '--panel': '#16110a', '--raise': '#21190e', '--box': '#1a130b', '--term': '#090704', '--line': '#3d2c15', '--line2': '#573e1c', '--line3': '#855e28', '--text': '#ffe6b8', '--muted': '#c49d62', '--faint': '#8f6f40', '--accent': '#ffb000', '--accent2': '#ffc43d', '--ink': '#140e04', '--ctl': '#1f170d', '--ctlh': '#2b2012', '--hover': '#241b0f', '--sel': '#38280d', '--selline': '#ffb000', '--ok': '#a5e884', '--okbg': '#1e3015', '--okline': '#5a993d', '--prod': '#ffa599', '--prodbg': '#3d1914', '--prodline': '#d95343', '--err': '#ff8778', '--warn': '#ffc43d', '--warnbg': '#3b2b0a', '--scrim': 'rgba(8,6,3,.68)', '--shadow': 'rgba(0,0,0,.65)', '--focus': 'rgba(255,176,0,.36)', '--thumb': '#4a3518', '--thumbh': '#735224' },
  catppuccin: { '--bg': '#1e1e2e', '--panel': '#181825', '--raise': '#262638', '--box': '#1c1c2b', '--term': '#11111b', '--line': '#313244', '--line2': '#404259', '--line3': '#555875', '--text': '#cdd6f4', '--muted': '#a6adc8', '--faint': '#7f849c', '--accent': '#cba6f7', '--accent2': '#dbc0fa', '--ink': '#11111b', '--ctl': '#242436', '--ctlh': '#2f2f45', '--hover': '#26263a', '--sel': '#322b47', '--selline': '#cba6f7', '--ok': '#a6e3a1', '--okbg': '#1b3322', '--okline': '#57a85d', '--prod': '#f7a6bd', '--prodbg': '#3d1d29', '--prodline': '#e06386', '--err': '#f38ba8', '--warn': '#f9e2af', '--warnbg': '#382f1b', '--scrim': 'rgba(12,12,20,.62)', '--shadow': 'rgba(0,0,0,.55)', '--focus': 'rgba(203,166,247,.36)', '--thumb': '#3d3f57', '--thumbh': '#545778' },
  nothing: { '--bg': '#000000', '--panel': '#0a0a0a', '--raise': '#171717', '--box': '#0d0d0d', '--term': '#000000', '--line': '#242424', '--line2': '#333333', '--line3': '#4d4d4d', '--text': '#ffffff', '--muted': '#a3a3a3', '--faint': '#737373', '--accent': '#ff5252', '--accent2': '#ff7575', '--ink': '#0d0404', '--ctl': '#141414', '--ctlh': '#1f1f1f', '--hover': '#171717', '--sel': '#2e1010', '--selline': '#ff5252', '--ok': '#e5e5e5', '--okbg': '#242424', '--okline': '#737373', '--prod': '#ff9c9c', '--prodbg': '#3b1111', '--prodline': '#ff3b3b', '--err': '#ff6b6b', '--warn': '#ffcc4d', '--warnbg': '#332608', '--scrim': 'rgba(0,0,0,.74)', '--shadow': 'rgba(0,0,0,.75)', '--focus': 'rgba(255,82,82,.38)', '--thumb': '#2e2e2e', '--thumbh': '#4d4d4d' },
  blueprint: { '--bg': '#0a2342', '--panel': '#0d2b52', '--raise': '#143a6b', '--box': '#0f305c', '--term': '#071b33', '--line': '#1d487d', '--line2': '#295d9c', '--line3': '#3f7cc4', '--text': '#f0f9ff', '--muted': '#a3ccf5', '--faint': '#73a3d4', '--accent': '#5cc8ff', '--accent2': '#85d7ff', '--ink': '#051529', '--ctl': '#113563', '--ctlh': '#18447d', '--hover': '#143c70', '--sel': '#16497d', '--selline': '#5cc8ff', '--ok': '#7ef0e8', '--okbg': '#0e3b47', '--okline': '#34b5b0', '--prod': '#ffa6b8', '--prodbg': '#42192b', '--prodline': '#e05878', '--err': '#ff8ca3', '--warn': '#fde05c', '--warnbg': '#3b3311', '--scrim': 'rgba(4,14,28,.65)', '--shadow': 'rgba(0,0,0,.55)', '--focus': 'rgba(92,200,255,.38)', '--thumb': '#23538c', '--thumbh': '#3672b8' },
  sakura: { '--bg': '#fbf3f6', '--panel': '#ffffff', '--raise': '#f5e6ec', '--box': '#ffffff', '--term': '#fffafc', '--line': '#ead4de', '--line2': '#dcbfd0', '--line3': '#c79fb5', '--text': '#2a1822', '--muted': '#694a5a', '--faint': '#8c6d7d', '--accent': '#b8295c', '--accent2': '#cf346b', '--ink': '#ffffff', '--ctl': '#ffffff', '--ctlh': '#f7ebf0', '--hover': '#f5e8ee', '--sel': '#fae0eb', '--selline': '#d46a92', '--ok': '#146b4b', '--okbg': '#dff2ea', '--okline': '#68b596', '--prod': '#9c1931', '--prodbg': '#fce3e8', '--prodline': '#d9667c', '--err': '#b01e3c', '--warn': '#7d5100', '--warnbg': '#fff0cf', '--scrim': 'rgba(42,24,34,.36)', '--shadow': 'rgba(42,24,34,.18)', '--focus': 'rgba(184,41,92,.26)', '--thumb': '#d9bac8', '--thumbh': '#c299ac' },
};

const THEME_LIST = [
  { id: 'dark', name: 'Ops Deck Тёмная', hint: 'по умолчанию', dark: true, palette: 'opsdark' },
  { id: 'light', name: 'Ops Deck Светлая', hint: 'для яркого освещения', dark: false, palette: 'opslight' },
  { id: 'cp2077', name: 'Cyberpunk 2077', hint: 'жёлтый неон, срезанные углы, HUD', dark: true, palette: 'cp2077' },
  { id: 'liquid-glass', name: 'macOS Liquid Glass', hint: 'матовое стекло и градиент', dark: true, palette: 'opsdark' },
  { id: 'vscode', name: 'VS Code Modern', hint: 'тёмный графит и синий статусбар', dark: true, palette: 'opsdark' },
  { id: 'telegram', name: 'Telegram Night', hint: 'сине-сланцевая, мягкие панели', dark: true, palette: 'opsdark' },
  { id: 'discord', name: 'Discord Ash', hint: 'пепельный фон и индиго', dark: true, palette: 'opsdark' },
  { id: 'dnd', name: 'D&D Tabletop', hint: 'тёмный дуб, латунь и пергамент', dark: true, palette: 'dnd' },
  { id: 'matrix', name: 'Матрица', hint: 'фосфорный зелёный терминал', dark: true, palette: 'matrix' },
  { id: 'amber', name: 'Ретро-янтарь', hint: 'тёплый янтарный CRT', dark: true, palette: 'amber' },
  { id: 'catppuccin', name: 'Catppuccin Mocha', hint: 'мягкая пастельно-тёмная', dark: true, palette: 'catppuccin' },
  { id: 'nothing', name: 'Nothing OLED', hint: 'чистый чёрный и точечный стиль', dark: true, palette: 'contrast' },
  { id: 'blueprint', name: 'Blueprint CAD', hint: 'инженерный чертёж с сеткой', dark: true, palette: 'blueprint' },
  { id: 'sakura', name: 'Сакура', hint: 'светлая дневная, мягкий розовый', dark: false, palette: 'sakura' },
];
const { CHARACTERS, LEGACY_THEMES, variants } = require('./anime');
for (const variant of variants) {
  const { key, title, sub, id, bg, panel, fg, a, b, dark } = variant;
  const foundation = dark ? THEMES.dark : THEMES.light;
  const tint = amount => mixHex(panel, a, amount);
  const accent = ensureContrast(a, panel);
  const vars = THEMES[key] = { ...foundation, '--bg': bg, '--panel': panel, '--text': fg,
    '--accent': accent, '--accent2': b, '--ink': ensureContrast(panel, accent),
    '--term': panel, '--focus': rgbaHex(accent, 0.38) };
  for (const [amount, keys] of [
    [0.03, ['box', 'ctl']], [0.08, ['raise', 'hover', 'ctlh']], [0.16, ['line']],
    [0.22, ['sel', 'line2', 'thumb']], [0.32, ['line3', 'thumbh']], [0.63, ['selline']],
  ]) for (const key of keys) vars['--' + key] = tint(amount);
  vars['--muted'] = ensureContrast(ensureContrast(foundation['--muted'], bg), panel);
  for (const status of ['err', 'warn']) vars['--' + status] = ensureContrast(vars['--' + status], panel);
  const base = PALETTES[dark ? 'opsdark' : 'opslight'].theme;
  const foreground = ensureContrast(fg, panel, 7);
  const theme = { ...base, background: panel, foreground, cursor: accent,
    cursorAccent: vars['--ink'], selectionForeground: foreground, selectionBackground: tint(0.35) + '80',
    magenta: accent, cyan: b };
  for (const ansi of ANSI_KEYS) theme[ansi] = ensureContrast(theme[ansi], panel, 5);
  PALETTES[key] = { id: key, name: CHARACTERS[id] + ' · ' + title, dark, theme };
  THEME_LIST.push({ ...variant, id: key, character: id, name: title, hint: sub, palette: key,
    art: 'center ' + variant.position + '%' });
}
const THEME_META = Object.fromEntries(THEME_LIST.map((t) => [t.id, t]));
const isThemeDark = (id) => (THEME_META[id] ? THEME_META[id].dark : true);
const themePaletteId = (id) => (THEME_META[id] ? THEME_META[id].palette : 'opsdark');
const themeIssues = (id) => { const t = THEMES[id]; const out = []; for (const [fg, bg] of [['--text', '--bg'], ['--text', '--panel'], ['--muted', '--panel'], ['--muted', '--bg'], ['--accent', '--panel'], ['--ink', '--accent'], ['--ok', '--okbg'], ['--prod', '--prodbg'], ['--err', '--panel'], ['--warn', '--panel']]) if (contrast(t[fg], t[bg]) < 4.5) out.push(fg + ' на ' + bg); return out; };
const resolveTheme = (pref, systemDark) => {
  if (pref === 'auto') return systemDark === false ? 'light' : 'dark';
  if (Object.hasOwn(LEGACY_THEMES, pref)) return LEGACY_THEMES[pref];
  if (Object.hasOwn(THEMES, pref)) return pref;
  return systemDark === false && pref !== 'dark' && !pref ? 'dark' : 'dark';
};

/* ---------- appearance customizers (accent, shapes, backgrounds) ---------- */
const ACCENTS = [
  { id: 'theme', name: 'По теме', color: null },
  { id: 'teal', name: 'Бирюзовый', color: '#4cc9b0' },
  { id: 'yellow', name: 'Кибер-жёлтый', color: '#fcee0a' },
  { id: 'cyan', name: 'Неон-циан', color: '#00e5ff' },
  { id: 'pink', name: 'Неон-розовый', color: '#ff3b7f' },
  { id: 'blue', name: 'Синий', color: '#3b82f6' },
  { id: 'blurple', name: 'Индиго', color: '#6b7cff' },
  { id: 'purple', name: 'Фиолетовый', color: '#b388ff' },
  { id: 'green', name: 'Зелёный', color: '#22c55e' },
  { id: 'amber', name: 'Янтарный', color: '#ffb000' },
  { id: 'red', name: 'Красный', color: '#ff5252' },
];
const ACCENT_MAP = Object.fromEntries(ACCENTS.map((a) => [a.id, a]));
function accentVars(accentId, themeId) {
  const entry = ACCENT_MAP[accentId];
  if (!entry || !entry.color) return null;
  const t = THEMES[themeId] || THEMES.dark;
  const dark = isThemeDark(themeId);
  const accent = ensureContrast(entry.color, t['--panel'], 4.5);
  const accent2 = mixHex(accent, dark ? '#ffffff' : '#000000', 0.14);
  const ink = contrast('#090b0f', accent) >= contrast('#ffffff', accent) ? '#090b0f' : '#ffffff';
  const sel = mixHex(t['--panel'], accent, dark ? 0.2 : 0.14);
  const selline = mixHex(t['--panel'], accent, 0.58);
  return { '--accent': accent, '--accent2': accent2, '--ink': ink, '--sel': sel, '--selline': selline, '--focus': rgbaHex(accent, 0.36) };
}

const SHAPES = [
  { id: 'theme', name: 'По теме', hint: 'стиль выбранного скина' },
  { id: 'sharp', name: 'Острые', hint: 'строгие прямые углы' },
  { id: 'soft', name: 'Мягкие', hint: 'увеличенное скругление' },
  { id: 'pill', name: 'Пилюли', hint: 'округлые кнопки и вкладки' },
];
const BACKGROUNDS = [
  { id: 'theme', name: 'По теме', hint: 'фон выбранного скина' },
  { id: 'solid', name: 'Сплошной', hint: 'без текстур и узоров' },
  { id: 'grid', name: 'Сетка', hint: 'тонкая инженерная сетка' },
  { id: 'dots', name: 'Точки', hint: 'лёгкий точечный паттерн' },
  { id: 'aurora', name: 'Градиент', hint: 'мягкое свечение на фоне' },
  { id: 'scanlines', name: 'CRT-линии', hint: 'ретро-сканлайны экрана' },
];

/* ---------- modes (what the switch shows) ---------- */
const MODES = [
  { id: 'hosts', title: 'Хосты', short: 'Хосты', icon: 'server', fixed: true },
  { id: 'claude', title: 'AI', short: 'AI', icon: 'sparkle', fixed: true },
  { id: 'docker', title: 'Docker', short: 'Docker', icon: 'box' },
  { id: 'ansible', title: 'Ansible', short: 'Ansible', icon: 'play' },
  { id: 'repos', title: 'Репозитории', short: 'Репо', icon: 'branch' },
  { id: 'monitoring', title: 'Мониторинг', short: 'Монит.', icon: 'monitor' },
  { id: 'logs', title: 'Сервисы и логи', short: 'Логи', icon: 'terminal' },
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

module.exports = { SCALES, nearestScale, densityFor, suggestScale, UI_FONT, MONO, monoCss, clampSize, contrast, ensureContrast, ANSI_KEYS, PALETTES, paletteFor, paletteIssues, THEMES, THEME_LIST, THEME_META, CHARACTERS, isThemeDark, themePaletteId, themeIssues, resolveTheme, ACCENTS, accentVars, SHAPES, BACKGROUNDS, MODES, DEFAULT_MODES, enabledModes, splitModes, lintText };
