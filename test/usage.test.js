'use strict';
const test = require('node:test');
const assert = require('node:assert');
const U = require('../src/core/usage');

const line = (id, ts, model, u) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { id, model, usage: u } });

test('usage: counts each message once, per day and model', () => {
  const text = [
    line('m1', '2026-12-01T10:00:00Z', 'claude-sonnet-5-5', { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }),
    line('m1', '2026-12-01T10:00:01Z', 'claude-sonnet-5-5', { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }),
    line('m2', '2026-12-02T09:00:00Z', 'claude-opus-5-5', { input_tokens: 1, output_tokens: 2 }),
    '{"type":"user","message":{"content":"hi"}}', 'not json "usage"',
  ].join('\n');
  const d = U.parseUsage(text);
  assert.deepStrictEqual(d['2026-12-01']['claude-sonnet-5-5'], { input: 10, output: 5, cacheRead: 100, cacheWrite: 20, messages: 1 });
  assert.strictEqual(d['2026-12-02']['claude-opus-5-5'].output, 2);
});

test('usage: aggregate by day, project, model with a start day', () => {
  const a = U.parseUsage(line('a', '2026-11-01T00:00:00Z', 'x', { input_tokens: 1, output_tokens: 1 }) + '\n' + line('b', '2026-12-01T00:00:00Z', 'x', { input_tokens: 5, output_tokens: 5 }));
  const b = U.parseUsage(line('c', '2026-12-01T00:00:00Z', 'y', { input_tokens: 7, output_tokens: 1 }));
  const r = U.aggregate([{ project: 'p1', days: a }, { project: 'p2', days: b }], '2026-12-01');
  assert.strictEqual(r.total.input, 12);
  assert.deepStrictEqual(r.byProject.map((x) => x.project), ['p1', 'p2']);
  assert.strictEqual(r.byDay.length, 1);
  assert.strictEqual(r.byModel.length, 2);
});

test('usage: fmt', () => { assert.strictEqual(U.fmt(1500), '1.5 тыс'); assert.strictEqual(U.fmt(2.5e6), '2.5 млн'); assert.strictEqual(U.fmt(12), '12'); });

test('usage: cwdOf', () => { assert.strictEqual(U.cwdOf('{"cwd":"C:\\\\Users\\\\me\\\\proj","x":1}'), 'C:\\Users\\me\\proj'); assert.strictEqual(U.cwdOf('{}'), ''); });
