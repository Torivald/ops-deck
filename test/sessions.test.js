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
