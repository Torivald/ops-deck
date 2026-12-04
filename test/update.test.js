'use strict';
const test = require('node:test');
const assert = require('node:assert');
const U = require('../src/core/update.js');
test('compareVersions', () => {
  assert.strictEqual(U.compareVersions('0.0.1', 'v0.1.0'), -1);
  assert.strictEqual(U.compareVersions('1.2.3', '1.2.3'), 0);
  assert.strictEqual(U.compareVersions('1.0.0', '1.0.0-beta'), 1);
  assert.strictEqual(U.compareVersions('x', '1.0.0'), null);
});
test('evaluate', () => {
  assert.strictEqual(U.evaluate('0.0.1', null).state, 'none');
  assert.strictEqual(U.evaluate('0.0.1', { tag_name: 'v0.0.2', html_url: 'u' }).state, 'newer');
  assert.strictEqual(U.evaluate('0.0.2', { tag_name: 'v0.0.2' }).state, 'current');
});
test('shouldCheck', () => {
  assert.ok(U.shouldCheck(0, 1e9)); assert.ok(!U.shouldCheck(1e9, 1e9 + 1000)); assert.ok(U.shouldCheck(1e9, 1e9 + 25 * 3600e3));
});
