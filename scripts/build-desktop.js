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
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log('desktop/app/index.html', html.length, 'bytes');
