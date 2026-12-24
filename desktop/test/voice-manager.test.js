'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const VM = require('../voice-manager');

test('parseUrlParts extracts host, port, and base URL cleanly', () => {
  assert.deepEqual(VM.parseUrlParts('http://127.0.0.1:8880/v1/audio/speech'), {
    host: '127.0.0.1',
    port: 8880,
    base: 'http://127.0.0.1:8880',
  });
  assert.equal(VM.isLocalHost('127.0.0.1'), true);
  assert.equal(VM.isLocalHost('localhost'), true);
  assert.equal(VM.isLocalHost('192.168.1.5'), false);
});

test('resolvePython prefers explicit custom path, then ~/.ops-deck/voice/venv, then fallback', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'od-vm-'));
  try {
    const venvPy = path.join(tmp, '.ops-deck', 'voice', 'venv', 'Scripts', 'python.exe');
    fs.mkdirSync(path.dirname(venvPy), { recursive: true });
    fs.writeFileSync(venvPy, '');
    assert.equal(VM.resolvePython('', tmp, 'win32'), venvPy);

    const customPy = path.join(tmp, 'custom-py.exe');
    fs.writeFileSync(customPy, '');
    assert.equal(VM.resolvePython(customPy, tmp, 'win32'), customPy);

    const emptyHome = path.join(tmp, 'empty');
    fs.mkdirSync(emptyHome, { recursive: true });
    assert.equal(VM.resolvePython('', emptyHome, 'linux'), 'python3');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('createVoiceManager rejects non-local host auto-start', async () => {
  const mgr = VM.createVoiceManager();
  const r = await mgr.start({ url: 'http://10.0.0.5:8880' });
  assert.equal(r.ok, false);
  assert.ok(r.error.includes('локального'));
});
