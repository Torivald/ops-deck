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
  const body = '{"type":"ai-title","aiTitle":"Старое"}\n{"type":"ai-title","aiTitle":"Обновление \\"Nginx\\" из-за CVE"}\n';
  assert.equal(S.lastAiTitle(body), 'Обновление "Nginx" из-за CVE');
  const head = [JSON.stringify({ type: 'user', message: { content: '/clear clear' }, cwd: '/p', timestamp: '2026-12-01T10:00:00Z' }), JSON.stringify({ type: 'user', message: { content: 'Почини сборку CI в репозитории' } })].join('\n');
  assert.equal(S.parseSessionHead(head, 'a.jsonl').title, 'Почини сборку CI в репозитории');
  assert.equal(S.parseSession(head + '\n' + body, 'a.jsonl').title, 'Обновление "Nginx" из-за CVE');
  assert.equal(S.parseSessionHead(JSON.stringify({ type: 'user', message: { content: '/model sonnet' } }), 'b.jsonl').title, '/model sonnet');
});
test('projectKey normalizes slashes, case, trailing slash', () => {
  assert.equal(S.projectKey('C:\\Users\\Me\\Proj\\'), 'c:/users/me/proj');
  assert.equal(S.projectKey('c:/Users/me/proj'), 'c:/users/me/proj');
  assert.equal(S.projectKey(''), '~');
});

test('parseAgyConversations, annotation title, history and parseAgySession', () => {
  const listOut = 'Saved conversations: 1 (total 2.4 MB)\n\nID                                    SIZE    MODIFIED          STATUS  TITLE\n546c064e-cb9d-47a5-81da-ac8d6b427776  2.4 MB  2026-12-10 12:44  active  Integrating API Keys Into Project\n';
  const rows = S.parseAgyConversations(listOut);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, '546c064e-cb9d-47a5-81da-ac8d6b427776');
  assert.equal(rows[0].cli, 'agy');
  assert.equal(rows[0].title, 'Integrating API Keys Into Project');
  assert.ok(rows[0].size > 2000000);

  assert.equal(S.parseAgyAnnotationTitle('title:"My Session \\"Test\\""\n'), 'My Session "Test"');

  const hist = S.parseAgyHistory(JSON.stringify({ display: 'Изучи проект и добавь ключ', timestamp: 12345, workspace: 'C:\\work\\ops-deck' }) + '\n');
  const transcript = [
    JSON.stringify({ type: 'USER_INPUT', created_at: '2026-12-10T07:37:39Z', content: '<USER_REQUEST>\nИзучи проект и добавь ключ\n</USER_REQUEST>' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', content: 'Готово' }),
  ].join('\n');
  const sess = S.parseAgySession(transcript, { id: rows[0].id, title: rows[0].title, size: 100, mtimeMs: 999, history: hist });
  assert.equal(sess.cli, 'agy');
  assert.equal(sess.cwd, 'C:\\work\\ops-deck');
  assert.equal(sess.model, 'gemini-4-neon-high');
  assert.equal(sess.title, 'Integrating API Keys Into Project');
});
