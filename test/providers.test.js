'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/core/providers.js');

test('Codex uses local CLI credentials and accepts a per-session model', () => {
  const p = P.normalize({ kind: 'codex', name: 'Codex', model: ' custom ', token: 'ignored' });
  assert.deepStrictEqual(p, { kind: 'codex', id: 'codex', name: 'Codex', model: 'custom' });
  assert.equal(P.cliOf(p), 'codex');
  assert.equal(P.needsToken(p), false);
  assert.deepStrictEqual(P.launchSpec(p), { command: 'codex', prefix: [] });
  assert.deepStrictEqual(P.cliArgs(p, { model: 'other', sessionId: 'ignored', extraDirs: ['a b'], prompt: '-test' }),
    ['--model', 'other', '--add-dir', 'a b', '--', '-test']);
  assert.deepStrictEqual(P.cliArgs(p, { print: true, prompt: 'review' }),
    ['exec', '--skip-git-repo-check', '--model', 'custom', '--', 'review']);
  assert.deepStrictEqual(P.cliArgs({ kind: 'codex' }), []);
});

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

test('antigravity api provider: normalize, validate, agySettings, launcher and test script', () => {
  const agyApi = P.normalize({
    name: 'AGY Gemini',
    kind: 'agy-api',
    baseUrl: 'https://proxy.example.com/gemini/',
    model: 'gemini-2.5-pro',
    effort: 'high',
    extraModels: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    extraEnv: { GEMINI_API_KEY: 'leak', GOOGLE_GEMINI_BASE_URL: 'x', CUSTOM_FLAG: '1' },
  });
  assert.strictEqual(P.cliOf(agyApi), 'agy');
  assert.strictEqual(P.needsToken(agyApi), true);
  assert.strictEqual(agyApi.baseUrl, 'https://proxy.example.com/gemini');
  assert.deepStrictEqual(agyApi.extraEnv, { CUSTOM_FLAG: '1' });
  assert.deepStrictEqual(P.validate(agyApi), []);
  assert.deepStrictEqual(P.validate(P.normalize({ name: 'Official Gemini API', kind: 'agy-api' })), []);
  assert.ok(P.validate(P.normalize({ name: 'Bad http', kind: 'agy-api', baseUrl: 'http://remote.example.com' })).length > 0);

  const settings = JSON.parse(P.agySettings(agyApi));
  assert.strictEqual(settings.modelProvider, 'gemini');
  assert.strictEqual(settings.customModelsConfig.customModels.length, 2);

  const winScript = P.renderLauncher(agyApi, { platform: 'win32', secretPath: 'C:\\u\\a.dpapi', settingsPath: 'C:\\u\\a.settings.json' });
  assert.match(winScript, /\$env:GEMINI_API_KEY =/);
  assert.match(winScript, /\$env:GOOGLE_GEMINI_BASE_URL = 'https:\/\/proxy\.example\.com\/gemini'/);
  assert.match(winScript, /& 'agy' '--settings' 'C:\\u\\a\.settings\.json' '--model' 'gemini-2\.5-pro' '--effort' 'high' @args/);

  const overrideScript = P.renderLauncher(agyApi, { platform: 'win32', secretPath: 'C:\\u\\a.dpapi', settingsPath: 'C:\\u\\a.settings.json', modelOverride: 'gemini-2.5-flash' });
  assert.match(overrideScript, /'--model' 'gemini-2\.5-flash'/);
  assert.ok(!overrideScript.includes('gemini-2.5-pro'));
  const overrideSettings = JSON.parse(P.agySettings(agyApi, { modelOverride: 'gemini-2.5-flash-lite' }));
  assert.ok(overrideSettings.customModelsConfig.customModels.some((m) => m.label === 'gemini-2.5-flash-lite'));

  const shScript = P.renderLauncher(agyApi, { platform: 'linux', secretPath: '/h/.ops-deck/a.token', settingsPath: '/h/.ops-deck/a.settings.json' });
  assert.match(shScript, /export GEMINI_API_KEY/);
  assert.match(shScript, /exec 'agy' '--settings' '\/h\/\.ops-deck\/a\.settings\.json' '--model' 'gemini-2\.5-pro' '--effort' 'high' "\$@"/);

  const testWin = P.renderTest(agyApi, { platform: 'win32', secretPath: 's' });
  assert.match(testWin, /proxy\.example\.com\/gemini\/v1beta\/models/);
  assert.match(testWin, /'x-goog-api-key' = \$tok/);
  assert.match(P.interpretTest('HTTP 400\n{"error":{"status":"INVALID_ARGUMENT","message":"API key not valid"}}').text, /GEMINI_API_KEY/);
});

test('cliArgs builds right flags for claude vs agy', () => {
  const cl = P.defaultProviders().claude;
  const agy = P.defaultProviders().agy;
  assert.deepStrictEqual(P.cliArgs(cl, { sessionId: 'u1', extraDirs: ['/a'], prompt: 'hi' }), ['--add-dir', '/a', '--session-id', 'u1', 'hi']);
  assert.deepStrictEqual(P.cliArgs(agy, { sessionId: 'u1', extraDirs: ['/a'], prompt: 'hi', model: 'gemini-4-neon-high' }), ['--model', 'gemini-4-neon-high', '--add-dir', '/a', '-i', 'hi']);
  assert.deepStrictEqual(P.cliArgs(agy, { prompt: 'commit msg', print: true }), ['-p', 'commit msg']);
  assert.deepStrictEqual(P.cliArgs(agy, { resumeId: 'conv-1', model: 'gemini-4-carbon-high' }), ['--model', 'gemini-4-carbon-high', '--resume', 'conv-1']);
});

test('model parsers and merged modelsForProvider', () => {
  const agyList = P.parseAgyModels('Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n');
  assert.strictEqual(agyList.length, 2);
  assert.deepStrictEqual(agyList[0], { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' });

  const gemJson = JSON.stringify({ models: [{ name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] }, { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }] });
  assert.deepStrictEqual(P.parseGeminiModelsJson(gemJson), [{ id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' }]);

  const epModels = P.modelsForProvider(ep, [{ id: 'glm-4.6', label: 'GLM 4.6' }, { id: 'glm-4.7', label: 'GLM 4.7' }]);
  assert.ok(epModels.some((m) => m.id === 'glm-4.6'));
  assert.ok(epModels.some((m) => m.id === 'glm-4.7'));
  assert.ok(epModels.some((m) => m.id === 'sonnet'));
});

test('handoffBundle supports both Claude and Antigravity transcripts with full history', () => {
  const agyLog = [
    JSON.stringify({ type: 'USER_INPUT', created_at: '2026-12-10T07:00:00Z', content: '<USER_REQUEST>\nДобавь поддержку AGY\n</USER_REQUEST>\n<ADDITIONAL_METADATA>meta</ADDITIONAL_METADATA>' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', tool_calls: [{ name: 'edit_file', args: { Path: '"C:\\\\repo\\\\src\\\\providers.js"' } }] }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', content: 'Сделано в providers.js' }),
  ].join('\n');
  const b = P.handoffBundle(agyLog, { cli: 'agy', title: 'AGY integration', cwd: 'C:\\repo', branch: 'feat/agy', fullPath: 'C:\\h\\full.md' });
  assert.match(b.brief, /Antigravity CLI/);
  assert.match(b.brief, /Добавь поддержку AGY/);
  assert.match(b.brief, /providers\.js/);
  assert.match(b.brief, /Сделано в providers\.js/);
  assert.match(b.full, /Полная история сессии/);
  assert.strictEqual(b.turnsCount, 2);
  assert.strictEqual(b.filesCount, 1);
});
