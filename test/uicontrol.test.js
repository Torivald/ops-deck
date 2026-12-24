'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const UC = require('../src/core/uicontrol');
const DZ = require('../src/core/design');

test('matchThemeQuery resolves exact IDs, Russian/English aliases, and character variants', () => {
  assert.equal(UC.matchThemeQuery('dark', DZ.THEME_LIST, DZ.CHARACTERS).id, 'dark');
  assert.equal(UC.matchThemeQuery('авто', DZ.THEME_LIST, DZ.CHARACTERS).id, 'auto');
  assert.equal(UC.matchThemeQuery('Макима', DZ.THEME_LIST, DZ.CHARACTERS).id, 'makima-2');
  assert.equal(UC.matchThemeQuery('Фам', DZ.THEME_LIST, DZ.CHARACTERS).id, 'pukey-2');
  assert.equal(UC.matchThemeQuery('Ехидна', DZ.THEME_LIST, DZ.CHARACTERS).id, 'echidna-3');
  assert.equal(UC.matchThemeQuery('киберпанк', DZ.THEME_LIST, DZ.CHARACTERS).id, 'cp2077');
  assert.equal(UC.matchThemeQuery('Кафе у станции', DZ.THEME_LIST, DZ.CHARACTERS).id, 'reze-1');
  assert.equal(UC.matchThemeQuery('несуществующая-тема-xyz', DZ.THEME_LIST, DZ.CHARACTERS).ok, false);
});

test('isBlockedFilePath protects SSH keys, Ops Deck secrets/broker/audit, git hooks, and traversal', () => {
  assert.equal(UC.isBlockedFilePath('C:\\Users\\u\\.ssh\\id_rsa').blocked, true);
  assert.equal(UC.isBlockedFilePath('/home/u/.ops-deck/secrets/tok').blocked, true);
  assert.equal(UC.isBlockedFilePath('/home/u/.ops-deck/broker/hosts.json').blocked, true);
  assert.equal(UC.isBlockedFilePath('/home/u/.ops-deck/audit/2026-12-24.jsonl').blocked, true);
  assert.equal(UC.isBlockedFilePath('/repo/.git/hooks/pre-commit').blocked, true);
  assert.equal(UC.isBlockedFilePath('/repo/../secret.txt').blocked, true);
  assert.equal(UC.isBlockedFilePath('C:\\Windows\\System32\\drivers\\etc\\hosts').blocked, true);
  assert.equal(UC.isBlockedFilePath('C:\\Users\\u\\Documents\\notes.md').blocked, false);
  assert.equal(UC.isBlockedFilePath('/home/u/repo/playbooks/deploy.yml').blocked, false);
});

test('filterAuditEntries filters by query, category, status, target and masks sensitive text', () => {
  const sample = [
    { ts: 1700000003000, category: 'host', provider: 'claude', target: 'prod-web-01', action: 'host.run', status: 'ok', verdict: 'ask', command: 'systemctl status nginx', result: 'token=SECRET123 active' },
    { ts: 1700000002000, category: 'ui_control', provider: 'agy', target: 'makima-2', action: 'ui.set_theme', status: 'ok', verdict: 'run', detail: 'theme updated' },
    { ts: 1700000001000, category: 'docker', provider: 'claude', target: 'dev-01', action: 'docker.restart', status: 'refused', verdict: 'refused', command: 'docker restart api' },
  ];
  const mask = (s) => s.replace(/SECRET123/g, '***');
  const byQuery = UC.filterAuditEntries(sample, { query: 'nginx' }, mask);
  assert.equal(byQuery.length, 1);
  assert.equal(byQuery[0].target, 'prod-web-01');
  assert.ok(!byQuery[0].result.includes('SECRET123'));
  assert.ok(byQuery[0].result.includes('***'));

  const refused = UC.filterAuditEntries(sample, { status: 'refused' }, mask);
  assert.equal(refused.length, 1);
  assert.equal(refused[0].category, 'docker');
});

test('validateSettingsPatch allows safe settings and rejects unknown keys', () => {
  const r = UC.validateSettingsPatch({ notify: false, secretsBlock: 1, defaultProvider: 'agy', evilKey: 'x' });
  assert.deepEqual(r.patch, { notify: false, secretsBlock: true, defaultProvider: 'agy' });
  assert.deepEqual(r.rejected, ['evilKey']);
});
