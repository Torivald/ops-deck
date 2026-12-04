'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/core/sessions');

const head = [
  JSON.stringify({ type: 'user', isMeta: true, message: { content: 'Caveat: ignore' }, cwd: 'C:\\p', sessionId: 'abc', timestamp: '2026-12-01T10:00:00Z' }),
  JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: '  Почини   сборку <b>CI</b>  ' }] }, cwd: 'C:\\p', timestamp: '2026-12-01T10:01:00Z' }),
  '{"type":"assis',
].join('\n');

test('parseSessionHead takes first real prompt and tolerates a cut line', () => {
  const s = S.parseSessionHead(head, 'abc.jsonl', 10, 5);
  assert.equal(s.id, 'abc'); assert.equal(s.cwd, 'C:\\p'); assert.equal(s.title, 'Почини сборку CI');
  assert.ok(s.started > 0);
});
test('parseSessionHead returns placeholder title and null without id', () => {
  assert.equal(S.parseSessionHead('{}', 'x.jsonl').title, '(без названия)');
  assert.equal(S.parseSessionHead('', ''), null);
});
test('group and search', () => {
  const a = { id: '1', cwd: '/a', title: 'deploy', mtime: 2 }, b = { id: '2', cwd: '/b', title: 'bug', mtime: 5 }, c = { id: '3', cwd: '/a', title: 'logs', mtime: 9 };
  const g = S.groupByProject([a, b, c]);
  assert.equal(g[0].cwd, '/a'); assert.equal(g[0].sessions[0].id, '3');
  assert.deepEqual(S.searchSessions([a, b, c], 'bug').map((x) => x.id), ['2']);
  assert.equal(S.searchSessions([a, b, c], '', { 1: true })[0].id, '1');
});
test('projects and args', () => {
  const st = {}; const id = S.addProject(st, { name: 'P', dir: '/p', extraDirs: ['/x', '/x', ''] });
  assert.deepEqual(st.projects[id].extraDirs, ['/x']);
  assert.deepEqual(S.claudeArgs(st.projects[id], 'sid'), ['--resume', 'sid', '--add-dir', '/x']);
});

test('ai-title: last record wins; slash-only first prompts are skipped', () => {
  const body = '{"type":"ai-title","aiTitle":"Старое"}\n{"type":"ai-title","aiTitle":"Обновление \\"Tengine\\" из-за CVE"}\n';
  assert.equal(S.lastAiTitle(body), 'Обновление "Tengine" из-за CVE');
  const head = [JSON.stringify({ type: 'user', message: { content: '/clear clear' }, cwd: '/p', timestamp: '2026-12-01T10:00:00Z' }), JSON.stringify({ type: 'user', message: { content: 'Почини сборку CI в репозитории' } })].join('\n');
  assert.equal(S.parseSessionHead(head, 'a.jsonl').title, 'Почини сборку CI в репозитории');
  assert.equal(S.parseSession(head + '\n' + body, 'a.jsonl').title, 'Обновление "Tengine" из-за CVE');
  assert.equal(S.parseSessionHead(JSON.stringify({ type: 'user', message: { content: '/model sonnet' } }), 'b.jsonl').title, '/model sonnet');
});
test('projectKey normalizes slashes, case, trailing slash', () => {
  assert.equal(S.projectKey('C:\\Users\\Me\\Proj\\'), 'c:/users/me/proj');
  assert.equal(S.projectKey('c:/Users/me/proj'), 'c:/users/me/proj');
  assert.equal(S.projectKey(''), '~');
});
