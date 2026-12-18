'use strict';
const test = require('node:test');
const assert = require('node:assert');
const CMDH = require('../src/core/cmdhistory.js');
const SL = require('../src/core/sessionlog.js');
const HD = require('../src/core/hostdiag.js');

const mask = (s) => HD.maskText(SL.mask(s));

test('line tracker captures commands, handles editing keys, and suppresses password prompts', () => {
  const got = [];
  let pw = false;
  const tr = CMDH.createLineTracker({ isSuppressed: () => pw, onCommand: (c) => got.push(c) });

  tr.feed('systemctl status ngix\x7fnx\r');
  assert.deepStrictEqual(got, ['systemctl status nginx']);

  // Password prompt suppresses input until Enter
  pw = true;
  tr.feed('SuperSecretPass123\r');
  pw = false;
  assert.strictEqual(got.length, 1);

  // Leading space is skipped (ignorespace)
  tr.feed(' export SECRET=abc\r');
  assert.strictEqual(got.length, 1);

  // Trivial commands & Ctrl+C aborted lines are skipped
  tr.feed('ls\r');
  tr.feed('rm -rf /\x03');
  tr.feed('\r');
  assert.strictEqual(got.length, 1);

  // Password prompt regex detects ssh/sudo prompts
  assert.strictEqual(CMDH.isPasswordPrompt("[sudo] password for admin: "), true);
  assert.strictEqual(CMDH.isPasswordPrompt("root@web-01's password: "), true);
  assert.strictEqual(CMDH.isPasswordPrompt("admin@web-01:~$ "), false);
});

test('addEntry masks secrets, deduplicates, increments frequency and prunes by age/count', () => {
  const now = 1000 * 86400e3;
  let list = [];
  list = CMDH.addEntry(list, { cmd: 'curl -H "Authorization: Bearer tok_secret1234567890" https://api', host: 'web-01', project: 'Core', ts: now }, { maskFn: mask, now });
  assert.strictEqual(list.length, 1);
  assert.ok(!list[0].cmd.includes('tok_secret1234567890'));

  // Same command on same host increments count
  list = CMDH.addEntry(list, { cmd: 'docker ps -a --format table', host: 'web-01', project: 'Core', ts: now - 1000 }, { maskFn: mask, now });
  list = CMDH.addEntry(list, { cmd: 'docker ps -a --format table', host: 'web-01', project: 'Core', ts: now }, { maskFn: mask, now });
  const dk = list.find((e) => e.cmd === 'docker ps -a --format table');
  assert.strictEqual(dk.count, 2);

  // Old entry pruned by maxDays
  list = CMDH.addEntry(list, { cmd: 'old command here', host: 'web-02', ts: now - 200 * 86400e3 }, { maxDays: 30, maskFn: mask, now });
  assert.ok(!list.some((e) => e.cmd === 'old command here'));
});

test('searchEntries filters by scope, performs fuzzy search and sorts by relevance or recency', () => {
  const now = Date.now();
  const list = [
    { id: '1', cmd: 'systemctl restart nginx', host: 'web-01', project: 'Web', ts: now - 60000, count: 5 },
    { id: '2', cmd: 'journalctl -u nginx -n 100', host: 'web-01', project: 'Web', ts: now - 1000, count: 1 },
    { id: '3', cmd: 'pg_dump mydb > /tmp/a.sql', host: 'db-01', project: 'DB', ts: now - 500, count: 10 },
  ];
  assert.strictEqual(CMDH.searchEntries(list, { scope: 'host', host: 'web-01' }).length, 2);
  assert.strictEqual(CMDH.searchEntries(list, { scope: 'project', project: 'DB' }).length, 1);
  const fz = CMDH.searchEntries(list, { q: 'sys ng', scope: 'all', now });
  assert.strictEqual(fz[0].id, '1');
  const rec = CMDH.searchEntries(list, { scope: 'all', sort: 'recent', now });
  assert.strictEqual(rec[0].id, '3');
});

test('parseAtuinTsv and mergeImported import Atuin records with secret masking', () => {
  const tsv = [
    '1766000000000000000\tdevbox:user\t/srv/app\tdocker compose logs -f api',
    '1766000001000000000\tdevbox:user\t/srv/app\texport API_KEY=verysecretkey123456',
    '1766000002000000000\tdevbox:user\t/srv/app\tls',
  ].join('\n');
  const parsed = CMDH.parseAtuinTsv(tsv);
  assert.strictEqual(parsed.length, 2);
  assert.strictEqual(parsed[0].host, 'devbox');
  const merged = CMDH.mergeImported([], parsed, { maskFn: mask, maxDays: 0 });
  assert.strictEqual(merged.added, 2);
  assert.ok(!JSON.stringify(merged.entries).includes('verysecretkey123456'));
});
