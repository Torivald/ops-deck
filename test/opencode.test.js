'use strict';
const test = require('node:test');
const assert = require('node:assert');
const PV = require('../src/core/providers.js');
const S = require('../src/core/sessions.js');
const LM = require('../src/core/localmodels.js');
const CMP = require('../src/core/components.js');

test('opencode component exists in catalog', () => {
  assert.ok(CMP.CATALOG.opencode);
  assert.strictEqual(CMP.status('opencode', { ran: true, out: 'opencode 0.5.0' }).state, 'ok');
});

test('opencode provider normalize, config, launcher and cliArgs', () => {
  const p = PV.normalize({
    name: 'Local Qwen',
    kind: 'opencode',
    baseUrl: 'https://llm.lan:8080',
    providerKey: 'vllm',
    model: 'qwen2.5-coder:14b',
    extraModels: ['deepseek-r1:14b'],
    useApiKey: true,
    extraEnv: { FOO: 'bar', OPENCODE_CONFIG: 'blocked' },
  });
  assert.strictEqual(PV.cliOf(p), 'opencode');
  assert.strictEqual(PV.needsToken(p), true);
  assert.strictEqual(p.extraEnv.FOO, 'bar');
  assert.strictEqual(p.extraEnv.OPENCODE_CONFIG, undefined);
  assert.deepStrictEqual(PV.validate(p), []);
  // LAN http without API key is allowed; with API key it is rejected
  assert.deepStrictEqual(PV.validate(PV.normalize({ name: 'LAN', kind: 'opencode', baseUrl: 'http://10.0.0.5:8080', useApiKey: false })), []);
  assert.ok(PV.validate(PV.normalize({ name: 'LAN', kind: 'opencode', baseUrl: 'http://10.0.0.5:8080', useApiKey: true })).length > 0);

  const cfgJson = JSON.parse(PV.opencodeConfig(p, { modelOverride: 'deepseek-r1:14b' }));
  assert.strictEqual(cfgJson.provider.vllm.options.baseURL, 'https://llm.lan:8080/v1');
  assert.strictEqual(cfgJson.provider.vllm.options.apiKey, '{env:OPENCODE_OPSDECK_API_KEY}');
  assert.strictEqual(cfgJson.model, 'vllm/deepseek-r1:14b');
  assert.ok(cfgJson.provider.vllm.models['qwen2.5-coder:14b']);
  assert.ok(cfgJson.provider.vllm.models['deepseek-r1:14b']);

  const winScript = PV.renderLauncher(p, { platform: 'win32', secretPath: 'C:\\s\\p.dpapi', settingsPath: 'C:\\r\\p.opencode.json' });
  assert.match(winScript, /OPENCODE_OPSDECK_API_KEY/);
  assert.match(winScript, /OPENCODE_CONFIG/);
  assert.match(winScript, /'--model' 'vllm\/qwen2\.5-coder:14b'/);

  const shScript = PV.renderLauncher(p, { platform: 'linux', secretPath: '/s/p.token', settingsPath: '/r/p.opencode.json' });
  assert.match(shScript, /export OPENCODE_OPSDECK_API_KEY/);
  assert.match(shScript, /export OPENCODE_CONFIG/);

  assert.deepStrictEqual(PV.cliArgs(p, { resumeId: 'ses_123', prompt: 'hello' }), ['--session', 'ses_123', '--prompt', 'hello']);
  assert.deepStrictEqual(PV.cliArgs(p, { prompt: 'summarize', print: true }), ['run', 'summarize']);

  const launcher = PV.normalize({ name: 'My OC', kind: 'launcher', cmd: '/bin/oc', cli: 'opencode' });
  assert.strictEqual(PV.cliOf(launcher), 'opencode');
});

test('providerFromLocalOpenCode bridges localmodels profile to opencode provider', () => {
  const prof = LM.normalizeProfile({ id: 'lan', name: 'LAN vLLM', kind: 'openai', baseUrl: 'http://10.0.0.8:8000', manualModels: ['m1', 'm2'] });
  const oc = PV.normalize(LM.providerFromLocalOpenCode(prof, 'm1', { useApiKey: true }));
  assert.strictEqual(oc.kind, 'opencode');
  assert.strictEqual(oc.baseUrl, 'http://10.0.0.8:8000/v1');
  assert.strictEqual(oc.model, 'm1');
  assert.strictEqual(oc.useApiKey, true);
  assert.deepStrictEqual(oc.extraModels, ['m2']);
});

test('parseOpencodeModels, parseOpencodeSessions and 3-way handoffBundle', () => {
  const ms = PV.parseOpencodeModels('ollama/qwen3:8b\nanthropic/claude-sonnet-4-5\nnot a model\n');
  assert.deepStrictEqual(ms.map((m) => m.id), ['ollama/qwen3:8b', 'anthropic/claude-sonnet-4-5']);

  const sessions = S.parseOpencodeSessions(JSON.stringify([
    { id: 'ses_abc', title: 'Fix nginx', directory: '/srv/app', time: { created: 1000, updated: 2000 } },
  ]));
  assert.strictEqual(sessions.length, 1);
  assert.strictEqual(sessions[0].cli, 'opencode');
  assert.strictEqual(sessions[0].cwd, '/srv/app');
  assert.strictEqual(sessions[0].title, 'Fix nginx');

  const exported = JSON.stringify({
    info: { id: 'ses_abc', title: 'Fix nginx', directory: '/srv/app' },
    messages: [
      { info: { role: 'user' }, parts: [{ type: 'text', text: 'Проверь конфиг nginx' }] },
      { info: { role: 'assistant', modelID: 'qwen3:8b' }, parts: [{ type: 'tool', tool: 'edit', state: { input: { filePath: '/etc/nginx/site.conf' } } }, { type: 'text', text: 'Поправил upstream.' }] },
    ],
  });
  const bundle = PV.handoffBundle(exported, { cli: 'opencode', sessionId: 'ses_abc' });
  assert.match(bundle.brief, /OpenCode/);
  assert.match(bundle.brief, /Проверь конфиг nginx/);
  assert.match(bundle.brief, /\/etc\/nginx\/site\.conf/);
  assert.strictEqual(bundle.turnsCount, 2);
});
