'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const L = require('../src/core/localmodels.js');

const tags = { models: [{ name: 'big:32b', size: 20e9 }, { name: 'mid:14b', size: 9e9 }, { name: 'small:3b', size: 2e9, details: { parameter_size: '3B', quantization_level: 'Q4' } }] };

test('parseTags sorts by size and parseOpenAiModels parses /v1/models', () => {
  const m = L.parseTags(tags);
  assert.deepStrictEqual(m.map((x) => x.name), ['small:3b', 'mid:14b', 'big:32b']);
  assert.strictEqual(m[0].gb, 2);

  const oa = L.parseOpenAiModels({ data: [{ id: 'qwen-32b', owned_by: 'vllm' }, { id: 'llama-8b' }, { id: 'qwen-32b' }] });
  assert.deepStrictEqual(oa.map((x) => x.name), ['llama-8b', 'qwen-32b']);

  const merged = L.mergeModels(oa, ['llama-8b', 'custom-model']);
  assert.deepStrictEqual(merged.map((x) => x.name), ['llama-8b', 'qwen-32b', 'custom-model']);
  assert.strictEqual(merged[2].manual, true);
});

test('normalizeConfig migrates legacy config and exports MCP config without secrets', () => {
  const nc = L.normalizeConfig({ baseUrl: 'http://10.0.0.5:11434/', light: 'qwen:3b', heavy: 'qwen:14b', minFreeMB: 4000 });
  assert.strictEqual(nc.activeId, 'ollama');
  assert.strictEqual(nc.profiles.length, 1);
  assert.strictEqual(nc.profiles[0].baseUrl, 'http://10.0.0.5:11434');
  assert.strictEqual(nc.profiles[0].vramGuard, true);
  assert.strictEqual(nc.profiles[0].minFreeMB, 4000);

  const exp = L.exportMcpConfig(nc);
  assert.strictEqual(exp.baseUrl, 'http://10.0.0.5:11434');
  assert.strictEqual(exp.light, 'qwen:3b');
  assert.strictEqual(exp.secretId, 'local-ollama');
  assert.strictEqual(exp.profiles[0].secretId, 'local-ollama');
});

test('modelsUrl, chatUrl, buildChatRequest, parseChatReply for ollama and openai', () => {
  const ol = L.normalizeProfile({ kind: 'ollama', baseUrl: 'http://localhost:11434/', temperature: 0.3, maxTokens: 1024, numCtx: 16384 });
  assert.strictEqual(L.modelsUrl(ol), 'http://localhost:11434/api/tags');
  assert.strictEqual(L.chatUrl(ol), 'http://localhost:11434/api/chat');
  const r1 = L.buildChatRequest(ol, { model: 'm1', prompt: 'hi', system: 'sys' });
  assert.strictEqual(r1.body.options.num_ctx, 16384);
  assert.strictEqual(L.parseChatReply('ollama', { message: { content: 'ok' } }), 'ok');

  const oa = L.normalizeProfile({ kind: 'openai', baseUrl: 'http://lan:8080/v1', temperature: 0.1, maxTokens: 512 });
  assert.strictEqual(L.modelsUrl(oa), 'http://lan:8080/v1/models');
  assert.strictEqual(L.chatUrl(oa), 'http://lan:8080/v1/chat/completions');
  const oa2 = L.normalizeProfile({ kind: 'openai', baseUrl: 'http://lan:8080' });
  assert.strictEqual(L.modelsUrl(oa2), 'http://lan:8080/v1/models');
  assert.strictEqual(L.chatUrl(oa2), 'http://lan:8080/v1/chat/completions');
  const r2 = L.buildChatRequest(oa, { model: 'm2', prompt: 'hi' });
  assert.strictEqual(r2.body.max_tokens, 512);
  assert.strictEqual(L.parseChatReply('openai', { choices: [{ message: { content: 'hello' } }] }), 'hello');
});

test('parseNvidiaSmi and verdict', () => {
  const g = L.parseNvidiaSmi('NVIDIA GeForce RTX 3070 Ti, 8192, 7000\n');
  assert.strictEqual(g[0].freeMB, 1192);
  const [s, , b] = L.parseTags(tags);
  assert.ok(!L.gpuVerdict(s, g).fits);
  assert.ok(L.gpuVerdict(s, L.parseNvidiaSmi('X, 8192, 500')).fits);
  assert.ok(!L.gpuVerdict(b, L.parseNvidiaSmi('X, 8192, 500')).fits);
  assert.strictEqual(L.gpuVerdict(s, []).mode, 'cpu');
  assert.strictEqual(L.gpuVerdict({ name: 'remote', bytes: 0 }, []).fits, true);
});

test('pickModel and route support light, heavy, docs', () => {
  const ms = L.parseTags(tags); const g = L.parseNvidiaSmi('X, 30000, 500');
  assert.strictEqual(L.pickModel(ms, g, 'light'), 'small:3b');
  assert.strictEqual(L.pickModel(ms, g, 'docs'), 'mid:14b');
  assert.strictEqual(L.pickModel(ms, g, 'heavy'), 'big:32b');
  assert.strictEqual(L.pickModel(ms, L.parseNvidiaSmi('X, 8192, 8000'), 'heavy'), null);
  assert.strictEqual(L.route('light', { light: 'a', heavy: 'b', docs: 'c' }), 'a');
  assert.strictEqual(L.route('docs', { light: 'a', heavy: 'b', docs: 'c' }), 'c');
  assert.strictEqual(L.route('docs', { light: 'a', heavy: 'b' }), 'b');
  assert.strictEqual(L.route('qwen', {}), 'qwen');
});

test('providerFromOllama maps every model slot', () => {
  const p = L.providerFromOllama('qwen3:8b');
  assert.strictEqual(p.baseUrl, 'http://localhost:11434');
  assert.strictEqual(p.sonnet, 'qwen3:8b');
});

test('llm-mcp talks to a fake ollama (legacy config)', async () => {
  const srv = http.createServer((req, res) => {
    let d = ''; req.on('data', (c) => { d += c; });
    req.on('end', () => { const b = JSON.parse(d); res.end(JSON.stringify({ message: { content: 'echo:' + b.model + ':' + b.messages.at(-1).content } })); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ baseUrl: 'http://127.0.0.1:' + srv.address().port, light: 'tiny' }));
  const p = spawn(process.execPath, [path.join(__dirname, '../src/broker/llm-mcp.js')], { env: { ...process.env, OPS_DECK_LOCAL_DIR: dir } });
  const out = await new Promise((resolve) => {
    let buf = ''; p.stdout.on('data', (d) => { buf += d; if (buf.includes('"id":2')) resolve(buf); });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'local_llm', arguments: { prompt: 'hi' } } }) + '\n');
  });
  assert.match(out, /echo:tiny:hi/);
  p.stdin.end(); p.kill(); srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('llm-mcp talks to OpenAI-compatible server with Bearer token from secret store and masks token on error', async () => {
  const secretTok = 'sk-local-super-secret-999999';
  let sawAuth = '';
  let sawPath = '';
  let sawTemp = null;
  let failNext = false;
  const srv = http.createServer((req, res) => {
    sawAuth = req.headers.authorization || '';
    sawPath = req.url;
    let d = ''; req.on('data', (c) => { d += c; });
    req.on('end', () => {
      if (failNext) {
        res.statusCode = 401;
        res.end('invalid token ' + secretTok);
        return;
      }
      const b = JSON.parse(d);
      sawTemp = b.temperature;
      res.end(JSON.stringify({ choices: [{ message: { content: 'oa:' + b.model + ':' + b.messages.at(-1).content } }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-oa-'));
  const secDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-sec-'));
  fs.writeFileSync(path.join(secDir, 'local-lan.token'), secretTok, 'utf8');
  const cfgObj = L.exportMcpConfig({
    activeId: 'lan',
    profiles: [{ id: 'lan', name: 'LAN vLLM', kind: 'openai', baseUrl: 'http://127.0.0.1:' + srv.address().port, docs: 'doc-model', light: 'fast-model', vramGuard: false, temperature: 0.15, maxTokens: 1024 }],
  });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfgObj));
  const p = spawn(process.execPath, [path.join(__dirname, '../src/broker/llm-mcp.js')], { env: { ...process.env, OPS_DECK_LOCAL_DIR: dir, OPS_DECK_SECRETS_DIR: secDir } });
  const waitId = (id) => new Promise((resolve) => {
    let buf = '';
    const onData = (d) => { buf += d; if (buf.includes('"id":' + id)) { p.stdout.off('data', onData); resolve(buf); } };
    p.stdout.on('data', onData);
  });
  const w1 = waitId(1);
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
  await w1;

  const w2 = waitId(2);
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'local_llm', arguments: { prompt: 'parse log', task: 'docs' } } }) + '\n');
  const out2 = await w2;
  assert.match(out2, /oa:doc-model:parse log/);
  assert.strictEqual(sawAuth, 'Bearer ' + secretTok);
  assert.strictEqual(sawPath, '/v1/chat/completions');
  assert.strictEqual(sawTemp, 0.15);

  failNext = true;
  const w3 = waitId(3);
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'local_llm', arguments: { prompt: 'x' } } }) + '\n');
  const out3 = await w3;
  assert.ok(!out3.includes(secretTok), 'token must never leak in error text');
  assert.match(out3, /\[hidden\]/);

  p.stdin.end(); p.kill(); srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(secDir, { recursive: true, force: true });
});
