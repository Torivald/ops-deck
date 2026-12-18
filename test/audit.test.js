'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const AUD = require('../src/core/audit');
const HD = require('../src/core/hostdiag');

test('audit: normalizeEntry masks secrets and round-trips through JSONL', () => {
  const line = AUD.serializeEntry({
    ts: 1700000000000,
    broker: 'ops-deck-broker',
    provider: 'claude',
    category: 'host',
    target: 'app-01',
    action: 'host_run',
    verdict: 'ask',
    status: 'ok',
    command: 'curl -H "Authorization: Bearer super_secret_token_999" http://x',
    detail: 'DB_PASSWORD=mysecretpass',
    result: '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
    durationMs: 120,
  }, HD.maskText);

  assert.ok(!line.includes('super_secret_token_999'));
  assert.ok(!line.includes('mysecretpass'));
  assert.ok(!line.includes('BEGIN RSA PRIVATE KEY'));

  const parsed = AUD.parseJsonl(line + '\nnot-valid-json\n');
  assert.strictEqual(parsed.length, 1);
  assert.strictEqual(parsed[0].verdict, 'ask');
  assert.strictEqual(parsed[0].target, 'app-01');
  assert.strictEqual(parsed[0].durationMs, 120);
});

test('audit: filterEntries, exportReport, expiredAuditFiles and countActiveGrants', () => {
  const now = Date.UTC(2026, 5, 20, 12, 0, 0);
  const items = [
    AUD.normalizeEntry({ ts: now - 3600e3, broker: 'ops-deck-broker', provider: 'claude', category: 'host', target: 'prod-1', action: 'host_run', verdict: 'deny', status: 'refused', command: 'reboot' }),
    AUD.normalizeEntry({ ts: now - 1000e3, broker: 'ops-deck-local', provider: 'local-llm', category: 'local_llm', target: 'ollama / qwen', action: 'local_llm:light', verdict: 'run', status: 'ok', command: 'summarize log' }),
    AUD.normalizeEntry({ ts: now - 90 * 86400e3, broker: 'ops-deck-broker', provider: 'agy', category: 'docker', target: 'dev-1', action: 'docker.restart', verdict: 'ask', status: 'ok', command: 'docker restart api' }),
  ];

  assert.strictEqual(AUD.filterEntries(items, { broker: 'ops-deck-local' }).length, 1);
  assert.strictEqual(AUD.filterEntries(items, { verdict: 'deny' }).length, 1);
  assert.strictEqual(AUD.filterEntries(items, { since: now - 7 * 86400e3 }).length, 2);
  assert.strictEqual(AUD.filterEntries(items, { q: 'prod-1' }).length, 1);

  assert.ok(AUD.exportReport(items, 'txt').includes('DENY/refused'));
  assert.strictEqual(JSON.parse(AUD.exportReport(items, 'json')).length, 3);
  assert.ok(AUD.exportReport(items, 'csv').split('\n').length === 4);

  const expired = AUD.expiredAuditFiles(
    ['audit-2026-06-19.jsonl', 'audit-2026-05-01.jsonl', 'audit-2026-06-01.jsonl', 'notes.txt'],
    30,
    now
  );
  assert.deepStrictEqual(expired, ['audit-2026-05-01.jsonl']);

  const grants = AUD.countActiveGrants({
    now,
    hostGrants: [{ pattern: 'web-*', expires: now + 60000 }, { pattern: 'old', expires: now - 1000 }, { pattern: 'db', expires: 0 }],
    rememberedGrants: [{ integration: 'gl', expires: now + 60000 }, { integration: 'gl', expires: now - 5 }],
  });
  assert.strictEqual(grants.hostCount, 2);
  assert.strictEqual(grants.rememberedCount, 1);
  assert.strictEqual(grants.total, 3);
});

test('ops-deck-local writes masked audit entry to OPS_DECK_AUDIT_DIR without leaking token', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-audit-llm-'));
  const localDir = path.join(dir, 'local');
  const secDir = path.join(dir, 'secrets');
  const auditDir = path.join(dir, 'audit');
  fs.mkdirSync(localDir, { recursive: true });
  fs.mkdirSync(secDir, { recursive: true });

  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok summary' } }] }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  try {
    fs.writeFileSync(path.join(secDir, 'local-lan.token'), 'sk-top-secret-audit-test-token', 'utf8');
    fs.writeFileSync(path.join(localDir, 'config.json'), JSON.stringify({
      activeId: 'lan',
      profiles: [{ id: 'lan', name: 'LAN', kind: 'openai', baseUrl: 'http://127.0.0.1:' + port, light: 'qwen-test', vramGuard: false, secretId: 'local-lan' }],
    }), 'utf8');

    const child = spawn(process.execPath, [path.join(__dirname, '../src/broker/llm-mcp.js')], {
      env: { ...process.env, OPS_DECK_LOCAL_DIR: localDir, OPS_DECK_SECRETS_DIR: secDir, OPS_DECK_AUDIT_DIR: auditDir },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out = await new Promise((resolve, reject) => {
      let buf = '';
      child.stdout.on('data', (c) => {
        buf += c.toString('utf8');
        if (buf.includes('\n')) resolve(buf.split('\n')[0]);
      });
      child.on('error', reject);
      child.stdin.write(JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'local_llm', arguments: { prompt: 'Check API_KEY=verysecret999', task: 'light' } },
      }) + '\n');
    });
    child.kill();
    assert.ok(out.includes('ok summary'));

    const files = fs.readdirSync(auditDir).filter((f) => AUD.AUDIT_FILE_RE.test(f));
    assert.strictEqual(files.length, 1);
    const raw = fs.readFileSync(path.join(auditDir, files[0]), 'utf8');
    assert.ok(!raw.includes('sk-top-secret-audit-test-token'));
    assert.ok(!raw.includes('verysecret999'));
    const entries = AUD.parseJsonl(raw);
    assert.strictEqual(entries.length, 1);
    assert.strictEqual(entries[0].broker, 'ops-deck-local');
    assert.strictEqual(entries[0].status, 'ok');
  } finally {
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
