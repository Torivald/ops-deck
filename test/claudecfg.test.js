'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core/claudecfg.js');

test('parseMcpList', () => {
  const r = C.parseMcpList('Checking MCP server health...\n\nops-deck-broker: node C:\\x\\mcp.js - ✓ Connected\ngithub: https://api.x/mcp (HTTP) - ✗ Failed to connect\natlassian: https://mcp.atlassian.com/v1/sse (SSE) - ! Needs authentication\n');
  assert.deepStrictEqual(r.map((x) => [x.name, x.status]), [['ops-deck-broker', 'ok'], ['github', 'fail'], ['atlassian', 'auth']]);
  assert.match(r[0].target, /mcp\.js/);
});

test('skillInfo reads frontmatter, folded descriptions included', () => {
  const s = C.skillInfo('d', '---\nname: worklog-day\ndescription: >\n  Пишет ворклог\n  за день\n---\nbody');
  assert.strictEqual(s.name, 'worklog-day');
  assert.match(s.description, /Пишет ворклог за день/);
  assert.strictEqual(C.skillInfo('x', 'no fm').name, 'x');
});

test('settings: plugins toggle keeps other keys', () => {
  const t = JSON.stringify({ model: 'opus', enabledPlugins: { 'a@m': true }, hooks: { Stop: [{}, {}] } });
  const p = C.parseSettings(t);
  assert.deepStrictEqual(p.plugins, [{ id: 'a@m', enabled: true }]);
  assert.strictEqual(p.hooks, 2);
  const j = JSON.parse(C.setPluginEnabled(t, 'a@m', false));
  assert.strictEqual(j.enabledPlugins['a@m'], false); assert.strictEqual(j.model, 'opus');
  assert.strictEqual(C.parseSettings('{bad').ok, false);
});

test('mcpAddArgs', () => {
  assert.deepStrictEqual(C.mcpAddArgs({ name: 'x', target: 'node a.js --p 1' }), ['mcp', 'add', '--scope', 'user', 'x', '--', 'node', 'a.js', '--p', '1']);
  assert.deepStrictEqual(C.mcpAddArgs({ name: 'g', transport: 'http', target: 'https://u', headers: { Authorization: 'Bearer t' } }), ['mcp', 'add', '--scope', 'user', '--transport', 'http', '-H', 'Authorization: Bearer t', 'g', 'https://u']);
  assert.throws(() => C.mcpAddArgs({ name: 'bad name', target: 'x' }));
});

test('agyMcpAddArgs', () => {
  assert.deepStrictEqual(C.agyMcpAddArgs({ name: 'ops-deck-broker', target: 'node mcp.js' }), ['mcp', 'add', 'ops-deck-broker', '--', 'node', 'mcp.js']);
  assert.deepStrictEqual(C.agyMcpAddArgs({ name: 'api', transport: 'http', target: 'https://example.com/mcp', headers: { Authorization: 'Bearer t' } }), ['mcp', 'add', '--type', 'http', '-H', 'Authorization: Bearer t', 'api', 'https://example.com/mcp']);
  assert.throws(() => C.agyMcpAddArgs({ name: 'bad name', target: 'x' }));
});

test('lineDiff and foldDiff', () => {
  const d = C.lineDiff('a\nb\nc\nd\ne\nf\ng\nh', 'a\nb\nX\nd\ne\nf\ng\nh');
  assert.strictEqual(d.added, 1); assert.strictEqual(d.removed, 1);
  const f = C.foldDiff(d, 1);
  assert.ok(f.some((l) => l.t === '…'));
  assert.ok(f.some((l) => l.t === '+' && l.s === 'X'));
});
