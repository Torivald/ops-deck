'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/core/providers.js');

const ep = P.normalize({ name: 'GLM', kind: 'endpoint', baseUrl: 'https://api.example.com/anthropic/', model: 'glm-4.6', haiku: 'glm-air', extraEnv: { API_TIMEOUT_MS: '3000000', ANTHROPIC_AUTH_TOKEN: 'x', bad: '1' } });

test('normalize trims url, keeps safe extra env only', () => {
  assert.strictEqual(ep.baseUrl, 'https://api.example.com/anthropic');
  assert.deepStrictEqual(ep.extraEnv, { API_TIMEOUT_MS: '3000000' });
  assert.strictEqual(ep.authVar, 'ANTHROPIC_AUTH_TOKEN');
});

test('validate flags plain http for remote hosts but allows localhost', () => {
  assert.ok(P.validate({ ...ep, baseUrl: 'http://example.com' }).length);
  assert.deepStrictEqual(P.validate({ ...ep, baseUrl: 'http://localhost:11434' }), []);
  assert.ok(P.validate({ name: '', kind: 'launcher', cmd: '' }).length === 2);
});

test('envFor maps models and never carries the token', () => {
  const env = P.envFor(ep);
  assert.strictEqual(env.ANTHROPIC_BASE_URL, 'https://api.example.com/anthropic');
  assert.strictEqual(env.ANTHROPIC_MODEL, 'glm-4.6');
  assert.strictEqual(env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'glm-air');
  assert.ok(!('ANTHROPIC_AUTH_TOKEN' in env));
  assert.deepStrictEqual(P.envFor({ kind: 'official' }), {});
});

test('launcher scripts read the secret file and quote values', () => {
  const w = P.renderLauncher({ ...ep, baseUrl: "https://a.b/it's" }, { platform: 'win32', secretPath: 'C:\\u\\s.dpapi' });
  assert.match(w, /ConvertTo-SecureString/);
  assert.match(w, /\$env:ANTHROPIC_BASE_URL = 'https:\/\/a\.b\/it''s'/);
  assert.match(w, /Remove-Item Env:ANTHROPIC_API_KEY/);
  assert.ok(!/glm-secret/.test(w));
  const l = P.renderLauncher(ep, { platform: 'linux', secretPath: '/h/.ops-deck/s.token' });
  // encrypted store: the app writes s.once just before the start, the launcher reads and deletes it; else the plain s.token
  assert.ok(l.includes(`if [ -f '/h/.ops-deck/s.once' ]; then ANTHROPIC_AUTH_TOKEN="$(cat '/h/.ops-deck/s.once')"; rm -f '/h/.ops-deck/s.once'; else ANTHROPIC_AUTH_TOKEN="$(cat '/h/.ops-deck/s.token' 2>/dev/null)"; fi; export ANTHROPIC_AUTH_TOKEN`), l);
  assert.match(l, /exec 'claude' "\$@"/);
});

test('launchSpec by kind and platform', () => {
  assert.deepStrictEqual(P.launchSpec({ kind: 'official' }, { platform: 'win32' }), { command: 'claude', prefix: [] });
  assert.strictEqual(P.launchSpec({ kind: 'launcher', cmd: 'C:\\n.cmd' }, { platform: 'win32' }).command, 'C:\\n.cmd');
  assert.deepStrictEqual(P.launchSpec(ep, { platform: 'win32', scriptPath: 'a.ps1' }).prefix.slice(-2), ['-File', 'a.ps1']);
  assert.deepStrictEqual(P.launchSpec(ep, { platform: 'linux', scriptPath: 'a.sh' }), { command: 'sh', prefix: ['a.sh'] });
});

test('test script targets /v1/messages with the right header', () => {
  const w = P.renderTest(ep, { platform: 'win32', secretPath: 's' });
  assert.match(w, /api\.example\.com\/anthropic\/v1\/messages/);
  assert.match(w, /'Authorization' = 'Bearer '/);
  const k = P.renderTest({ ...ep, authVar: 'ANTHROPIC_API_KEY' }, { platform: 'linux', secretPath: 's' });
  assert.match(k, /header = "x-api-key: \$TOK"/);
});

test('interpretTest', () => {
  assert.ok(P.interpretTest('HTTP 200\n{}').ok);
  assert.match(P.interpretTest('HTTP 401').text, /Токен не принят/);
  assert.match(P.interpretTest('HTTP 404').text, /базовый URL/);
  assert.ok(!P.interpretTest('ERR boom').ok);
});

test('handoffBrief keeps task, files and last turns, drops noise', () => {
  const rec = (o) => JSON.stringify(o);
  const jsonl = [
    rec({ type: 'user', message: { content: 'Почини деплой my-pipes' } }),
    rec({ type: 'user', message: { content: '<system-reminder>шум</system-reminder>' } }),
    rec({ type: 'assistant', message: { content: [{ type: 'text', text: 'Смотрю пайплайн' }, { type: 'tool_use', name: 'Edit', input: { file_path: '/r/.gitlab-ci.yml' } }] } }),
    rec({ type: 'ai-title', aiTitle: 'Починка деплоя' }),
    rec({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } }),
    rec({ type: 'assistant', message: { content: [{ type: 'text', text: 'Готово, осталось прогнать job' }] } }),
  ].join('\n');
  const b = P.handoffBrief(jsonl);
  assert.match(b, /Починка деплоя/);
  assert.match(b, /Почини деплой/);
  assert.match(b, /\.gitlab-ci\.yml/);
  assert.match(b, /осталось прогнать job/);
  assert.ok(!/шум/.test(b));
});
