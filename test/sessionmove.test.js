'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/core/sessions.js');

test('claudeSlug: the folder name Claude Code uses under ~/.claude/projects', () => {
  assert.strictEqual(S.claudeSlug('C:\\Users\\Torivald\\Documents\\Devops\\ops-deck'), 'C--Users-Torivald-Documents-Devops-ops-deck');
  assert.strictEqual(S.claudeSlug('/home/me/my repo/'), '-home-me-my-repo');
});

test('moveTranscript: cwd of the old folder and its subfolders points to the new one, other lines untouched', () => {
  const lines = [
    JSON.stringify({ type: 'user', cwd: 'C:\\repo\\old', message: 'hi' }),
    JSON.stringify({ type: 'assistant', cwd: 'C:\\repo\\old\\sub\\x' }),
    JSON.stringify({ type: 'user', cwd: 'C:\\repo\\older' }),
    JSON.stringify({ type: 'summary' }),
    'not json',
    '',
  ].join('\n');
  const r = S.moveTranscript(lines, 'C:/repo/old/', 'D:\\work\\new');
  const out = r.text.split('\n');
  assert.strictEqual(r.changed, 2);
  assert.strictEqual(JSON.parse(out[0]).cwd, 'D:\\work\\new');
  assert.strictEqual(JSON.parse(out[0]).message, 'hi');
  assert.strictEqual(JSON.parse(out[1]).cwd, 'D:\\work\\new\\sub\\x');
  assert.strictEqual(out[2], lines.split('\n')[2], 'a sibling folder with the same prefix is not moved');
  assert.strictEqual(out[4], 'not json');
  assert.strictEqual(S.moveTranscript(JSON.stringify({ cwd: '/home/a' }), '/home/a', '/srv/b/').text, JSON.stringify({ cwd: '/srv/b' }));
});
