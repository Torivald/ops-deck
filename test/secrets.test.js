'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const SEC = require('../src/core/secrets');
const KP = require('../src/core/keepass');
const VLT = require('../src/core/vault');
const PWK = require('../src/core/passwork');
const DVLS = require('../src/core/dvls');
const SSH = require('../src/core/sshconfig');
const KH = require('../desktop/kdbx-helper');

test('secrets: storage CRUD and Secret Bindings never store raw secret values', () => {
  const st = { ui: {} };
  const a = SEC.addStorage(st, { kind: 'vault', name: 'Corp Vault', url: 'vault.example.internal' });
  assert.strictEqual(a.storage.url, 'https://vault.example.internal');
  assert.ok(SEC.addStorage(st, { kind: 'vault', name: 'corp vault', url: 'x' }).error);

  const b = SEC.setBinding(st, {
    storageId: a.id,
    storageType: 'vault',
    storageName: 'Corp Vault',
    entryId: 'ansible-pass',
    path: 'secret/ansible',
    field: 'password',
    label: 'ansible-pass',
    purpose: 'ansible_vault',
    targetId: 'infra-repo',
    password: 'MUST_BE_STRIPPED_SECRET',
    token: 'MUST_BE_STRIPPED_TOKEN',
  });
  assert.ok(b.binding);
  const raw = JSON.stringify(st);
  assert.ok(!raw.includes('MUST_BE_STRIPPED_SECRET'));
  assert.ok(!raw.includes('MUST_BE_STRIPPED_TOKEN'));
  assert.strictEqual(SEC.findBinding(st, 'ansible_vault', 'infra-repo').entryId, 'ansible-pass');
  assert.ok(SEC.bindingSummary(b.binding).includes('из Corp Vault: ansible-pass'));

  SEC.removeStorage(st, a.id);
  assert.strictEqual(SEC.listStorages(st).length, 0);
  assert.strictEqual(SEC.listBindings(st).length, 0);
});

test('keepass: CLI arg builder and output parsers', () => {
  const args = KP.buildCliArgs('show', { dbPath: '/tmp/a.kdbx', keyFile: '/tmp/a.key', entryPath: 'Ops/Prod' });
  assert.deepStrictEqual(args, ['show', '-q', '-s', '--show-attachments', '-k', '/tmp/a.key', '/tmp/a.kdbx', 'Ops/Prod']);
  const hits = KP.parseCliSearch('Enter password:\nOps/\nOps/Prod\nOps/Stage\n');
  assert.deepStrictEqual(hits, ['Ops/Prod', 'Ops/Stage']);
  const parsed = KP.parseCliShow('Title: Prod DB\nUserName: dba\nPassword: s3c\nURL: https://db\nTags: prod, db\nAttachments:\n  - id_rsa (1679 B)\n');
  assert.strictEqual(parsed.title, 'Prod DB');
  assert.strictEqual(parsed.username, 'dba');
  assert.strictEqual(parsed.password, 's3c');
  assert.deepStrictEqual(parsed.attachments, ['id_rsa']);
});

test('vault: OIDC, DB creds, SSH certs renewal check, and KV v1/v2', () => {
  const cfg = { url: 'vault.example.internal', sshMount: 'ssh-client-signer', dbMount: 'database', kvMount: 'secret' };
  const authReq = VLT.oidcAuthUrlReq({ mount: 'oidc', role: 'devops', port: 8250 });
  assert.strictEqual(authReq.method, 'POST');
  assert.strictEqual(authReq.body.redirect_uri, 'http://localhost:8250/oidc/callback');
  assert.strictEqual(VLT.apiUrl(cfg, authReq.path), 'https://vault.example.internal/v1/auth/oidc/oidc/auth_url');

  const creds = VLT.parseDbCreds({ lease_id: 'database/creds/ro/abc', lease_duration: 3600, renewable: true, data: { username: 'v-ro-1', password: 'pw1' } }, 'ro', 1000000);
  assert.strictEqual(creds.username, 'v-ro-1');
  assert.ok(VLT.dbConnectionString(creds, { dialect: 'psql', host: 'db.local', database: 'app' }).includes("PGPASSWORD='pw1'"));

  // ssh-keygen -Lf prints local wall-clock ISO timestamps without Z suffix
  const now = Date.parse('2026-06-01T12:00:00');
  const lfOk = [
    '/tmp/cert.pub:',
    '        Type: ssh-ed25519-cert-v01@openssh.com user certificate',
    '        Key ID: "vault-oidc-user"',
    '        Serial: 42',
    '        Valid: from 2026-06-01T08:00:00 to 2026-06-01T16:00:00',
    '        Principals:',
    '                ops',
    '                ubuntu',
    '        Critical Options: (none)',
  ].join('\n');
  const certOk = VLT.parseSshKeygenLf(lfOk, now);
  assert.deepStrictEqual(certOk.principals, ['ops', 'ubuntu']);
  assert.strictEqual(VLT.certNeedsRenewal(certOk, 300, now), false);
  const nearExpiry = Date.parse('2026-06-01T15:57:00');
  assert.strictEqual(VLT.certNeedsRenewal(certOk, 300, nearExpiry), true);

  const kv2 = VLT.parseKvRead({ data: { data: { token: 'abc' }, metadata: { version: 3 } } }, 2);
  assert.strictEqual(kv2.data.token, 'abc');
  const kv1 = VLT.parseKvRead({ data: { token: 'xyz' } }, 1);
  assert.strictEqual(kv1.data.token, 'xyz');
});

test('passwork and dvls request builders and response parsers', () => {
  assert.strictEqual(PWK.apiUrl({ url: 'https://pw.example.internal/' }, '/vaults/list'), 'https://pw.example.internal/api/v4/vaults/list');
  const pItem = PWK.parseItem({ data: { id: '1', name: 'Root', login: 'admin', cryptedPassword: Buffer.from('p@ss', 'utf8').toString('base64'), attachments: [{ id: 'a1', name: 'key.pem' }] } });
  assert.strictEqual(pItem.password, 'p@ss');
  assert.strictEqual(pItem.attachments[0].name, 'key.pem');
  const pEnc = PWK.parseItem({ data: { id: '2', name: 'Enc', cryptedPassword: 'AAA' } }, { clientEncryption: true });
  assert.strictEqual(pEnc.encrypted, true);
  assert.strictEqual(pEnc.password, '');

  const dl = DVLS.parseLogin({ tokenId: 'tok-123', expiresIn: 900 }, 10000);
  assert.strictEqual(dl.token, 'tok-123');
  assert.strictEqual(dl.expiresAt, 910000);
  const de = DVLS.parseEntry({ data: { id: 'e1', name: 'Jump', data: { username: 'ops', password: 'pw2', privateKeyData: 'KEY' } } });
  assert.strictEqual(de.username, 'ops');
  assert.strictEqual(de.password, 'pw2');
  assert.strictEqual(de.privateKey, 'KEY');
});

test('sshconfig: CertificateFile emitted in render, renderManaged, and targetOpts', () => {
  const txt = SSH.render([{ alias: 'app-1', hostName: '10.0.0.5', user: 'ops', keyFile: '~/.ssh/id_ed25519', certFile: '~/.ops-deck/ssh/certs/v1-ops-cert.pub' }]);
  assert.ok(txt.includes('IdentityFile ~/.ssh/id_ed25519'));
  assert.ok(txt.includes('CertificateFile ~/.ops-deck/ssh/certs/v1-ops-cert.pub'));

  const opts = SSH.targetOpts('app-1', {}, { user: 'ops', keyFile: '/k', certFile: '/c-cert.pub' });
  assert.ok(opts.includes('CertificateFile=/c-cert.pub'));
  assert.ok(opts.includes('IdentityFile=/k'));
});

test('desktop kdbx-helper: KDBX4 create, add entry + attachment, lock/unlock, search, and OIDC callback', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-kdbx-'));
  const dbFile = path.join(dir, 'test.kdbx');
  try {
    await KH.createDb({ id: 'kp1', filePath: dbFile, password: 'master-pass-123', name: 'TestDB', autoLockMin: 15 });
    const created = await KH.createEntry({
      id: 'kp1', group: 'Servers', title: 'Prod Bastion', username: 'ops', password: 'super-secret-value',
      url: 'ssh://bastion', tags: ['prod'], attachmentName: 'id_test', attachmentBase64: Buffer.from('PRIVATE-KEY-DATA').toString('base64'),
    });
    assert.ok(created.uuid);
    KH.lock('kp1');
    assert.deepStrictEqual(KH.status().unlockedIds, []);
    assert.throws(() => KH.search({ id: 'kp1', query: 'Prod' }));

    const ul = await KH.unlock({ id: 'kp1', filePath: dbFile, password: 'master-pass-123', autoLockMin: 15 });
    assert.strictEqual(ul.ok, true);
    assert.strictEqual(ul.entryCount, 1);

    const hits = KH.search({ id: 'kp1', query: 'bastion' });
    assert.strictEqual(hits.length, 1);
    assert.strictEqual(hits[0].title, 'Prod Bastion');
    assert.strictEqual(hits[0].password, undefined, 'search must not bulk-expose passwords');

    const pw = KH.getEntry({ id: 'kp1', uuid: hits[0].uuid, field: 'password' });
    assert.strictEqual(pw.value, 'super-secret-value');
    const att = KH.getEntry({ id: 'kp1', uuid: hits[0].uuid, attachment: 'id_test' });
    assert.strictEqual(att.text, 'PRIVATE-KEY-DATA');
    KH.lockAll();

    // Test OIDC localhost callback listener on ephemeral high port
    const port = 18250 + Math.floor(Math.random() * 500);
    const cbRes = await KH.oidcWait({
      port,
      callbackPath: '/oidc/callback',
      timeoutMs: 10000,
      onReady: () => {
        http.get('http://127.0.0.1:' + port + '/oidc/callback?state=st1&code=cd2').on('error', () => {});
      },
    });
    assert.deepStrictEqual(cbRes, { state: 'st1', code: 'cd2' });
  } finally {
    KH.lockAll();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
