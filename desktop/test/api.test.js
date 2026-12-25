'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const A = require('../api.js');

test('expand ~', () => { assert.strictEqual(A.expand('~/x'), path.join(os.homedir(), 'x')); assert.strictEqual(A.expand('/a/b'), '/a/b'); });

test('fs round trip incl. binary, readdir entries, stat, rm', async () => {
  const d = path.join(os.tmpdir(), 'opsdeck-api-' + Date.now());
  await A.fsApi.mkdir(d, { recursive: true });
  await A.fsApi.writeFile(d + '/a.txt', 'привет', 'utf8');
  await A.fsApi.appendFile(d + '/a.txt', '!', 'utf8');
  assert.strictEqual(await A.fsApi.readFile(d + '/a.txt', 'utf8'), 'привет!');
  await A.fsApi.writeFile(d + '/b.bin', new Uint8Array([1, 2, 3]));
  assert.deepStrictEqual([...await A.fsApi.readFile(d + '/b.bin')], [1, 2, 3]);
  const list = await A.fsApi.readdir(d); assert.ok(list.every((e) => typeof e.isFile === 'boolean') && list.length === 2);
  const st = await A.fsApi.stat(d); assert.strictEqual(st.isDirectory, true);
  assert.strictEqual(await A.fsApi.exists(d + '/nope'), false);
  await A.fsApi.rm(d, { recursive: true, force: true });
  assert.strictEqual(await A.fsApi.exists(d), false);
});

test('childProcess reports failure instead of throwing', async () => {
  const ok = await A.childProcess.execFile(process.execPath, ['-e', 'console.log("hi")']);
  assert.strictEqual(ok.stdout.trim(), 'hi'); assert.strictEqual(ok.code, 0);
  const envMerge = await A.childProcess.execFile(process.execPath, ['-e', 'console.log(process.env.OPSDECK_EXTRA_TEST + "|" + Boolean(process.env.PATH || process.env.Path))'], { env: { OPSDECK_EXTRA_TEST: 'yes' } });
  assert.strictEqual(envMerge.stdout.trim(), 'yes|true'); assert.strictEqual(envMerge.code, 0);
  const direct = A.resolveDirectPathFile(path.basename(process.execPath, '.exe'), { PATH: process.execPath });
  assert.strictEqual(direct, process.execPath);
  const bad = await A.childProcess.execFile('definitely-not-a-command-xyz', []);
  assert.ok(bad.error && bad.code !== 0);
  const sh = await A.childProcess.exec(`"${process.execPath}" -e "process.stderr.write('e');process.exit(3)"`);
  assert.strictEqual(sh.code, 3); assert.strictEqual(sh.stderr, 'e');
});
