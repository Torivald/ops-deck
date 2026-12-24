'use strict';
// Prepares desktop/app for the Electron shell: the same page, but scripts are bundled (no CDN, no Google Fonts request).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const nm = path.join(root, 'desktop', 'node_modules');
const src = path.join(root, 'dist', 'ops-deck.html');
if (!fs.existsSync(src)) throw new Error('run `node scripts/build.js` first');
const vendor = [
  ['https://cdn.jsdelivr.net/npm/js-yaml@4.1.0/dist/js-yaml.min.js', 'js-yaml/dist/js-yaml.min.js', 'js-yaml.min.js'],
  ['https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js', '@xterm/xterm/lib/xterm.js', 'xterm.js'],
  ['https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js', '@xterm/addon-fit/lib/addon-fit.js', 'addon-fit.js'],
];
let html = fs.readFileSync(src, 'utf8');
const out = path.join(root, 'desktop', 'app');
fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });
for (const [url, from, to] of vendor) {
  if (!html.includes(url)) throw new Error('script tag not found in page: ' + url);
  fs.copyFileSync(path.join(nm, from), path.join(out, 'vendor', to));
  html = html.replace(url, 'vendor/' + to);
}
html = html.replace(/<link href="https:\/\/fonts\.googleapis\.com[^>]*>\s*/, '');
// Bundled fonts (latin + cyrillic subsets): the desktop app does not ask Google Fonts for anything and works offline.
{
  const fontDir = path.join(out, 'vendor', 'fonts'); fs.mkdirSync(fontDir, { recursive: true });
  const RANGE = { latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD', cyrillic: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116' };
  let faces = '';
  const add = (family, pkg, fileFor, weights, variable) => {
    for (const subset of ['latin', 'cyrillic']) for (const w of weights) {
      const f = fileFor(subset, w); const from = path.join(nm, pkg, 'files', f);
      if (!fs.existsSync(from)) throw new Error('нет шрифта ' + from);
      fs.copyFileSync(from, path.join(fontDir, f));
      faces += `@font-face{font-family:'${family}';font-style:normal;font-display:swap;font-weight:${variable ? '100 900' : w};src:url(vendor/fonts/${f}) format('woff2');unicode-range:${RANGE[subset]}}\n`;
    }
  };
  add('Inter', '@fontsource-variable/inter', (sub) => `inter-${sub}-wght-normal.woff2`, [400], true);
  add('JetBrains Mono', '@fontsource/jetbrains-mono', (sub, w) => `jetbrains-mono-${sub}-${w}-normal.woff2`, [400, 500, 700]);
  add('Fira Code', '@fontsource/fira-code', (sub, w) => `fira-code-${sub}-${w}-normal.woff2`, [400, 500]);
  add('Cascadia Code', '@fontsource/cascadia-code', (sub, w) => `cascadia-code-${sub}-${w}-normal.woff2`, [400, 500]);
  html = html.replace('<style>', () => '<style>\n' + faces);
}

// Monaco editor (repository editor): copied without the heavy TypeScript/CSS/HTML language workers and the translations
const skip = (rel) => /^language\/(typescript|css|html)(\/|$)/.test(rel) || /^nls\.messages\./.test(rel);
const copyDir = (from, to, rel) => { fs.mkdirSync(to, { recursive: true }); for (const e of fs.readdirSync(from, { withFileTypes: true })) { const r = rel ? rel + '/' + e.name : e.name; if (skip(r)) continue; if (e.isDirectory()) copyDir(path.join(from, e.name), path.join(to, e.name), r); else fs.copyFileSync(path.join(from, e.name), path.join(to, e.name)); } };
const monaco = path.join(nm, 'monaco-editor', 'min', 'vs');
if (fs.existsSync(monaco)) { fs.rmSync(path.join(out, 'vendor', 'monaco'), { recursive: true, force: true }); copyDir(monaco, path.join(out, 'vendor', 'monaco', 'vs'), ''); }
// YAML language service (monaco-yaml bundle) and the schemas as one script (no file:// fetch needed)
try { require('./build-yaml.js')().catch((e) => console.log('build-yaml failed:', e.message)); } catch (e) { console.log('build-yaml failed:', e.message); }
const sd = path.join(__dirname, '..', 'desktop', 'schemas');
if (fs.existsSync(path.join(sd, 'index.json'))) { const index = JSON.parse(fs.readFileSync(path.join(sd, 'index.json'), 'utf8')); const files = {}; for (const e of index) files[e.id] = JSON.parse(fs.readFileSync(path.join(sd, e.id + '.json'), 'utf8')); fs.mkdirSync(path.join(out, 'vendor'), { recursive: true }); fs.writeFileSync(path.join(out, 'vendor', 'schemas.js'), 'window.__schemas=' + JSON.stringify({ index, files }) + ';'); }
// opsdeck:// links are parsed in the main process too (desktop/shell.js): one source, src/core/deeplink.js
fs.copyFileSync(path.join(root, 'src', 'core', 'deeplink.js'), path.join(out, 'deeplink.js'));
if (fs.existsSync(path.join(root, 'scripts', 'voice-server.py'))) {
  fs.copyFileSync(path.join(root, 'scripts', 'voice-server.py'), path.join(out, 'voice-server.py'));
}
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log('desktop/app/index.html', html.length, 'bytes');
