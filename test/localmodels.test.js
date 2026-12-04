'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const L = require('../src/core/localmodels.js');

const tags = { models: [{ name: 'big:32b', size: 20e9 }, { name: 'small:3b', size: 2e9, details: { parameter_size: '3B', quantization_level: 'Q4' } }] };
test('parseTags sorts by size', () => { const m = L.parseTags(tags); assert.deepStrictEqual(m.map((x) => x.name), ['small:3b', 'big:32b']); assert.strictEqual(m[0].gb, 2); });
test('parseNvidiaSmi and verdict', () => {
  const g = L.parseNvidiaSmi('NVIDIA GeForce RTX 3070 Ti, 8192, 7000\n');
  assert.strictEqual(g[0].freeMB, 1192);
  const [s, b] = L.parseTags(tags);
  assert.ok(!L.gpuVerdict(s, g).fits);
  assert.ok(L.gpuVerdict(s, L.parseNvidiaSmi('X, 8192, 500')).fits);
  assert.ok(!L.gpuVerdict(b, L.parseNvidiaSmi('X, 8192, 500')).fits);
  assert.strictEqual(L.gpuVerdict(s, []).mode, 'cpu');
});
test('pickModel and route', () => {
  const ms = L.parseTags(tags); const g = L.parseNvidiaSmi('X, 30000, 500');
  assert.strictEqual(L.pickModel(ms, g, 'light'), 'small:3b'); assert.strictEqual(L.pickModel(ms, g, 'heavy'), 'big:32b');
  assert.strictEqual(L.pickModel(ms, L.parseNvidiaSmi('X, 8192, 8000'), 'heavy'), null);
  assert.strictEqual(L.route('light', { light: 'a', heavy: 'b' }), 'a'); assert.strictEqual(L.route('qwen', {}), 'qwen');
});
test('providerFromOllama maps every model slot', () => { const p = L.providerFromOllama('qwen3:8b'); assert.strictEqual(p.baseUrl, 'http://localhost:11434'); assert.strictEqual(p.sonnet, 'qwen3:8b'); });

test('llm-mcp talks to a fake ollama', async () => {
  const srv = http.createServer((req, res) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => { const b = JSON.parse(d); res.end(JSON.stringify({ message: { content: 'echo:' + b.model + ':' + b.messages.at(-1).content } })); }); });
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
});
