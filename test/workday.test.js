'use strict';
const test = require('node:test');
const assert = require('node:assert');
const W = require('../src/core/workday');

const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const min = (n) => n * 60000;
const T0 = Date.parse('2026-12-05T09:00:00Z');

test('workday: keys are found, false positives skipped', () => {
  assert.deepStrictEqual(W.findKeys('fix PROJ-2571 and PROJ-2571, utf-8 UTF-8 CVE-2025-1 SHA-256 tls-1'), { 'PROJ-2571': 2 });
  assert.deepStrictEqual(W.findKeys('ABC-1 PROJ-2', ['PROJ']), { 'PROJ-2': 1 });
});

test('workday: active time ignores long breaks and adds lead per burst', () => {
  const ts = [T0, T0 + min(5), T0 + min(10), T0 + min(60), T0 + min(70)];
  const r = W.activeByDay(ts, { gapMin: 15, leadMin: 3, dayOf: utcDay });
  assert.strictEqual(r['2026-12-05'], 3 + 5 + 5 + 3 + 10);
  assert.deepStrictEqual(W.activeByDay([], {}), {});
});

test('workday: session file parsing', () => {
  const lines = [
    JSON.stringify({ type: 'user', timestamp: '2026-12-05T09:00:00Z', cwd: '/p', gitBranch: 'feature/PROJ-2571-nginx', message: { content: 'update nginx, see PROJ-2571 and PROJ-2600' } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-05T09:04:00Z', message: { content: [{ type: 'text', text: 'done CVE-2025-1' }] } }),
    JSON.stringify({ type: 'ai-title', aiTitle: 'Nginx update', timestamp: '2026-12-05T09:05:00Z' }),
    'garbage',
  ].join('\n');
  const a = W.parseActivity(lines);
  assert.strictEqual(a.cwd, '/p'); assert.strictEqual(a.ts.length, 3);
  assert.strictEqual(a.keys['PROJ-2571'], 4); assert.strictEqual(a.keys['PROJ-2600'], 1);
  assert.deepStrictEqual(a.titles, ['Nginx update']);
});

test('workday: split by key weights, no key goes to the unsorted row', () => {
  const s1 = { ts: [T0, T0 + min(10), T0 + min(20)], keys: { 'PROJ-1': 3, 'PROJ-2': 1 }, titles: ['A'] };
  const s2 = { ts: [T0 + min(200), T0 + min(210)], keys: {}, titles: ['B'] };
  const sum = W.summarize([s1, s2], ['2026-12-05'], { dayOf: utcDay });
  assert.ok(Math.abs(sum.tasks['PROJ-1'].minutes - 23 * 0.75) < 1e-9);
  assert.ok(Math.abs(sum.tasks['PROJ-2'].minutes - 23 * 0.25) < 1e-9);
  assert.ok(Math.abs(sum.none.minutes - 13) < 1e-9);
  assert.ok(Math.abs(sum.total - 36) < 1e-9);
  const other = W.summarize([s1], ['2026-12-06'], { dayOf: utcDay }); assert.strictEqual(other.total, 0);
});

test('workday: rounding keeps the total on the step', () => {
  const r = W.roundTo({ a: 22.4, b: 22.4, c: 7 }, 15);
  assert.strictEqual(Object.values(r).reduce((x, y) => x + y, 0), 45);
  assert.ok(Object.values(r).every((v) => v % 15 === 0));
  assert.deepStrictEqual(W.roundTo({}, 15), {});
});

test('workday: draft rows are sorted with the unsorted row last and carry notes', () => {
  const sum = { tasks: { 'PROJ-1': { minutes: 62, notes: ['Nginx', 'MR'] }, 'PROJ-2': { minutes: 31, notes: [] } }, none: { minutes: 20, notes: ['misc'] }, total: 113 };
  const rows = W.draftRows(sum, 15, { 'PROJ-1': 'Update nginx' });
  assert.strictEqual(rows[0].key, 'PROJ-1'); assert.strictEqual(rows[rows.length - 1].key, '');
  assert.strictEqual(rows[0].desc, 'Nginx; MR'); assert.strictEqual(rows[0].summary, 'Update nginx');
  assert.strictEqual(W.fmtMin(95), '1 ч 35 мин'); assert.strictEqual(W.fmtMin(30), '30 мин');
});

test('workday: jira requests', () => {
  const w = W.jira.addWorklog('PROJ-1', 45, Date.parse('2026-12-05T09:00:00Z'), 'did x');
  assert.strictEqual(w.method, 'POST'); assert.strictEqual(w.path, '/issue/PROJ-1/worklog');
  assert.strictEqual(w.body.timeSpentSeconds, 2700); assert.match(w.body.started, /^2026-12-05T\d\d:\d\d:00\.000[+-]\d{4}$/);
  assert.strictEqual(W.jira.deleteWorklog('PROJ-1', 77).path, '/issue/PROJ-1/worklog/77');
  assert.match(W.jira.search('project = X').path, /jql=project%20%3D%20X/);
  assert.match(W.backlogJql('PR"OJ', '2026-10-01', '2026-11-01').created, /project = "PROJ"/);
});
