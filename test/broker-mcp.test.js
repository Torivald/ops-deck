'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

test('mcp: tools/list, and host_run round trip through request/response files', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'broker-'));
  const p = spawn(process.execPath, [path.join(__dirname, '../src/broker/mcp.js')], { env: { ...process.env, OPS_DECK_BROKER_DIR: dir, OPS_DECK_BROKER_WAIT_MS: '5000' } });
  t.after(() => { try { p.kill(); } catch { /* exited */ } });
  const lines = []; let buf = '';
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const send = (o) => p.stdin.write(JSON.stringify(o) + '\n');
  const waitFor = async (id) => { for (let i = 0; i < 100; i++) { const r = lines.find((l) => l.id === id); if (r) return r; await new Promise((r2) => setTimeout(r2, 50)); } throw new Error('no reply ' + id); };
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
  assert.equal((await waitFor(1)).result.serverInfo.name, 'ops-deck-broker');
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const tools = (await waitFor(2)).result.tools;
  assert.deepEqual(tools.map((t) => t.name), ['host_list', 'host_run', 'integration_list', 'gitlab', 'jira', 'github', 'docker', 'ansible', 'trivy_scan', 'active_context', 'ui_control']);
  const uiTool = tools.find((t) => t.name === 'ui_control');
  for (const act of ['get_app_state', 'terminal_send', 'open_assistant', 'open_file', 'edit_repo_file', 'set_theme', 'set_setting', 'read_journal', 'list_hosts', 'grant_host', 'manage_integration', 'write_file', 'read_file']) {
    assert.ok(uiTool.inputSchema.properties.action.enum.includes(act), 'missing ui_control action: ' + act);
  }
  const hostRunTool = tools.find((t) => t.name === 'host_run');
  assert.equal(hostRunTool.inputSchema.properties.description.type, 'string');
  assert.deepEqual(hostRunTool.inputSchema.required, ['host', 'command', 'description']);
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'host_run', arguments: { host: 'a.vm', command: 'uptime', description: 'Проверить аптайм сервера' } } });
  // play the app: pick up the request, answer it
  let req;
  for (let i = 0; i < 100 && !req; i++) { const f = fs.readdirSync(path.join(dir, 'requests')).find((x) => x.endsWith('.json')); if (f) req = JSON.parse(fs.readFileSync(path.join(dir, 'requests', f), 'utf8')); else await new Promise((r) => setTimeout(r, 50)); }
  assert.equal(req.host, 'a.vm'); assert.equal(req.command, 'uptime'); assert.equal(req.description, 'Проверить аптайм сервера');
  fs.writeFileSync(path.join(dir, 'responses', req.id + '.json'), JSON.stringify({ id: req.id, status: 'ok', code: 0, stdout: 'up 3 days', stderr: '' }));
  const r = await waitFor(3);
  assert.ok(r.result.content[0].text.includes('up 3 days')); assert.equal(r.result.isError, false);
  send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'host_run', arguments: { host: 'a.vm', command: 'rm x' } } });
  let req2;
  for (let i = 0; i < 100 && !req2; i++) { const f = fs.readdirSync(path.join(dir, 'requests')).find((x) => x.endsWith('.json')); if (f) req2 = JSON.parse(fs.readFileSync(path.join(dir, 'requests', f), 'utf8')); else await new Promise((r2) => setTimeout(r2, 50)); }
  assert.equal(req2.description, undefined);
  fs.writeFileSync(path.join(dir, 'responses', req2.id + '.json'), JSON.stringify({ id: req2.id, status: 'denied', reason: 'нет разрешения' }));
  const d = await waitFor(4);
  assert.equal(d.result.isError, true); assert.ok(d.result.content[0].text.startsWith('denied'));
  p.stdin.end(); p.stdout.destroy(); p.stderr.destroy(); p.kill();
});

test('mcp: gitlab tool writes an integration request and returns the app answer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'broker-'));
  const p = spawn(process.execPath, [path.join(__dirname, '../src/broker/mcp.js')], { env: { ...process.env, OPS_DECK_BROKER_DIR: dir, OPS_DECK_BROKER_WAIT_MS: '5000' } });
  const lines = []; let buf = '';
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const send = (o) => p.stdin.write(JSON.stringify(o) + '\n');
  const waitFor = async (id) => { for (let i = 0; i < 100; i++) { const r = lines.find((l) => l.id === id); if (r) return r; await new Promise((r2) => setTimeout(r2, 50)); } throw new Error('no reply ' + id); };
  send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'integration_list', arguments: {} } });
  assert.ok((await waitFor(1)).result.content[0].text.includes('No integrations'));
  send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'gitlab', arguments: { action: 'gl_tree', args: { project: 'g/r' } } } });
  let req;
  for (let i = 0; i < 100 && !req; i++) { const f = fs.readdirSync(path.join(dir, 'requests')).find((x) => x.endsWith('.json')); if (f) req = JSON.parse(fs.readFileSync(path.join(dir, 'requests', f), 'utf8')); else await new Promise((r) => setTimeout(r, 50)); }
  assert.equal(req.kind, 'integration'); assert.equal(req.action, 'gl_tree'); assert.equal(req.args.project, 'g/r');
  assert.ok(!JSON.stringify(req).toLowerCase().includes('token'));
  fs.writeFileSync(path.join(dir, 'responses', req.id + '.json'), JSON.stringify({ id: req.id, status: 'ok', stdout: '["src/"]' }));
  assert.equal((await waitFor(2)).result.content[0].text, '["src/"]');
  p.kill();
});
