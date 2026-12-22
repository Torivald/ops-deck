'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const D = require('../src/core/design.js');
const I = require('../src/core/icons.js');

test('scales are 25 percent steps and snap to the nearest', () => {
  assert.deepStrictEqual(D.SCALES, [90, 100, 125, 150, 175]);
  assert.strictEqual(D.nearestScale(130), 125); assert.strictEqual(D.nearestScale(300), 175); assert.strictEqual(D.nearestScale('x'), 100); assert.strictEqual(D.nearestScale(80), 90);
});
test('density and suggested scale follow the logical work area width', () => {
  assert.strictEqual(D.densityFor(1920), 'compact'); assert.strictEqual(D.densityFor(2560), 'spacious');
  assert.strictEqual(D.suggestScale(1920), 100); assert.strictEqual(D.suggestScale(2560), 100); assert.strictEqual(D.suggestScale(3840), 150);
});
test('font sizes are clamped and unknown fonts fall back', () => {
  assert.strictEqual(D.clampSize(5), 9); assert.strictEqual(D.clampSize(99), 26); assert.strictEqual(D.clampSize('abc', 13), 13); assert.strictEqual(D.clampSize(14.4), 14);
  assert.match(D.monoCss('nope'), /JetBrains Mono/); assert.match(D.monoCss('fira'), /Fira Code/);
});
test('every console palette keeps all 16 colours readable on its background (4.5 to 1)', () => {
  for (const p of Object.values(D.PALETTES)) assert.deepStrictEqual(D.paletteIssues(p), [], p.id);
  assert.ok(Object.keys(D.PALETTES).length >= 5);
});
test('application themes keep text, accent, status colours readable', () => {
  const baseKeys = Object.keys(D.THEMES.dark).sort();
  assert.ok(Object.keys(D.THEMES).length >= 14);
  for (const id of Object.keys(D.THEMES)) {
    assert.deepStrictEqual(D.themeIssues(id), [], id);
    assert.deepStrictEqual(Object.keys(D.THEMES[id]).sort(), baseKeys, id + ' keys');
  }
  assert.strictEqual(D.isThemeDark('dark'), true);
  assert.strictEqual(D.isThemeDark('light'), false);
  assert.strictEqual(D.isThemeDark('sakura'), false);
  assert.strictEqual(D.isThemeDark('cp2077'), true);
});
test('theme preference resolves, auto follows the system, custom themes pass through', () => {
  assert.strictEqual(D.resolveTheme('dark', false), 'dark'); assert.strictEqual(D.resolveTheme('light', true), 'light'); assert.strictEqual(D.resolveTheme('auto', false), 'light'); assert.strictEqual(D.resolveTheme('auto', true), 'dark'); assert.strictEqual(D.resolveTheme(undefined, undefined), 'dark');
  assert.strictEqual(D.resolveTheme('cp2077', false), 'cp2077');
  assert.strictEqual(D.resolveTheme('liquid-glass', true), 'liquid-glass');
  assert.strictEqual(D.resolveTheme('nonexistent', true), 'dark');
});
test('accent overrides keep contrast readable on both dark and light themes', () => {
  assert.strictEqual(D.accentVars('theme', 'dark'), null);
  for (const tid of ['dark', 'light', 'cp2077', 'sakura']) {
    for (const a of D.ACCENTS.filter((x) => x.color)) {
      const av = D.accentVars(a.id, tid);
      assert.ok(D.contrast(av['--accent'], D.THEMES[tid]['--panel']) >= 4.5, tid + '/' + a.id);
      assert.ok(D.contrast(av['--ink'], av['--accent']) >= 4.5, tid + '/' + a.id + ' ink');
    }
  }
});
test('Anime exposes only the approved themes and preserves legacy preferences', () => {
  const { LEGACY_THEMES } = require('../src/core/anime');
  const approved = { echidna: 'echidna-3', ram: 'ram-2', rem: 'rem-2' };
  for (const character of Object.keys(D.CHARACTERS)) {
    const themes = D.THEME_LIST.filter(theme => theme.character === character);
    if (approved[character]) {
      assert.deepStrictEqual(themes.map(theme => theme.id), [approved[character]]);
    } else {
      assert.strictEqual(themes.length, 3);
      assert.strictEqual(D.resolveTheme(character, true), LEGACY_THEMES[character]);
    }
    for (const theme of themes) {
      assert.strictEqual(D.resolveTheme(theme.id, false), theme.id);
      assert.strictEqual(D.themePaletteId(theme.id), theme.id);
      assert.ok(fs.existsSync(path.join(__dirname, '../app', theme.artFile)));
    }
  }
});
test('Anime assistant uses separate character prompts and optional host context', () => {
  const { assistantPrompt, CHARACTERS } = require('../src/core/anime');
  const prompts = Object.keys(CHARACTERS).map(character => assistantPrompt(character));
  assert.ok(prompts.every(Boolean));
  assert.strictEqual(new Set(prompts).size, prompts.length);
  assert.strictEqual(assistantPrompt('dark'), '');
  assert.ok(assistantPrompt('makima', { host: 'server-42' }).includes('server-42'));
  assert.ok(prompts.every(prompt => !prompt.includes('server-42')));
});
test('palette for auto follows the theme', () => {
  assert.strictEqual(D.paletteFor('opslight').id, 'opslight'); assert.strictEqual(D.paletteFor('zzz', false).id, 'opslight'); assert.strictEqual(D.paletteFor('zzz', true).id, 'opsdark');
});
test('hosts and claude are always on; extra sections come from the list', () => {
  assert.deepStrictEqual(D.enabledModes([]).map((m) => m.id), ['hosts', 'claude']);
  assert.deepStrictEqual(D.enabledModes(['journal', 'docker']).map((m) => m.id), ['hosts', 'claude', 'docker', 'journal']);
  assert.deepStrictEqual(D.enabledModes(undefined).map((m) => m.id), ['hosts', 'claude']);
});
test('modes that do not fit go to the more menu', () => {
  const all = D.enabledModes(['docker', 'ansible', 'repos', 'files', 'journal']);
  const wide = D.splitModes(all, 1000); assert.strictEqual(wide.more.length, 0);
  const narrow = D.splitModes(all, 450); assert.ok(narrow.more.length >= 2); assert.strictEqual(narrow.shown.length + narrow.more.length, all.length);
});
test('every mode has an existing icon', () => { for (const m of D.MODES) assert.ok(I.NAMES.includes(m.icon), m.id); assert.throws(() => I.svg('nope')); assert.match(I.svg('check', 20), /^<svg/); });
test('lint finds long dashes, filler words and exclamation marks', () => {
  assert.strictEqual(D.lintText('Готово — всё').length, 1);
  assert.strictEqual(D.lintText('Q1' + String.fromCharCode(0x2013) + 'Q6').length, 1);
  assert.strictEqual(D.lintText('Мощный и интуитивный редактор').length, 1);
  assert.strictEqual(D.lintText("note('Готово!')").length, 1);
  assert.strictEqual(D.lintText('a !== b; x != y; готово.').length, 0);
});

// The interface text must not bring back long dashes, filler words or exclamation marks.
test('interface sources and docs are free of long dashes, filler words and exclamation marks', () => {
  const root = path.join(__dirname, '..');
  const files = ['app/app.js', 'app/index.template.html', 'desktop/main.js', 'README.md', 'CHANGELOG.md'];
  for (const dir of ['src/core', 'docs']) for (const f of fs.readdirSync(path.join(root, dir))) if (/\.(js|md)$/.test(f) && f !== 'design.js') files.push(dir + '/' + f);
  const bad = [];
  for (const f of files) for (const v of D.lintText(fs.readFileSync(path.join(root, f), 'utf8'))) bad.push(f + ':' + v.line + ' ' + v.rule + ' ' + v.text);
  assert.deepStrictEqual(bad, []);
});
