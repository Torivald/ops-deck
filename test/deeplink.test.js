'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/core/deeplink.js');

test('parseLink: known actions', () => {
  assert.deepStrictEqual(L.parseLink('opsdeck://ssh/web-01'), { type: 'ssh', alias: 'web-01' });
  assert.deepStrictEqual(L.parseLink('opsdeck://ssh/db.prod.example.com/'), { type: 'ssh', alias: 'db.prod.example.com' });
  assert.deepStrictEqual(L.parseLink('opsdeck://claude?dir=C%3A%5Crepo%5Cops'), { type: 'claude', dir: 'C:\\repo\\ops' });
  assert.deepStrictEqual(L.parseLink('OPSDECK://session/024898DC-C474-4D4F-A7D2-957318C275EC'), { type: 'session', id: '024898dc-c474-4d4f-a7d2-957318c275ec' });
  assert.deepStrictEqual(L.parseLink('opsdeck://terminal'), { type: 'terminal' });
  assert.deepStrictEqual(L.parseLink('opsdeck://attention'), { type: 'attention' });
  assert.deepStrictEqual(L.parseLink('opsdeck://request/r-17/deny'), { type: 'request', id: 'r-17', act: 'deny' });
});

test('parseLink: anything else is refused, nothing to run', () => {
  for (const bad of ['opsdeck://ssh/a b', 'opsdeck://ssh/x;rm -rf ~', 'opsdeck://ssh/', 'opsdeck://ssh/a/b', 'opsdeck://claude?dir=', 'opsdeck://claude?dir=a%0Ab',
    'opsdeck://session/not-a-uuid', 'opsdeck://request/x/approve', 'opsdeck://run?cmd=ls', 'opsdeck://ssh/%E0%A4%A', 'https://example.com', '']) assert.strictEqual(L.parseLink(bad), null, bad);
});

test('fromArgv: a link or --action among the arguments', () => {
  assert.deepStrictEqual(L.fromArgv(['C:\\app\\ops-deck.exe', '--allow-file-access', 'opsdeck://ssh/web-02']), { type: 'ssh', alias: 'web-02' });
  assert.deepStrictEqual(L.fromArgv(['ops-deck', '--action=new-claude']), { type: 'new-claude' });
  assert.deepStrictEqual(L.fromArgv(['ops-deck', '--action=ssh/web-01']), { type: 'ssh', alias: 'web-01' });
  assert.strictEqual(L.fromArgv(['ops-deck', '--no-sandbox']), null);
});

test('linkFor round-trips through parseLink', () => {
  for (const a of [{ type: 'ssh', alias: 'web-01' }, { type: 'claude', dir: '/home/me/my repo' }, { type: 'session', id: '024898dc-c474-4d4f-a7d2-957318c275ec' }, { type: 'terminal' }, { type: 'attention' }, { type: 'request', id: 'q1', act: 'open' }])
    assert.deepStrictEqual(L.parseLink(L.linkFor(a)), a);
});
