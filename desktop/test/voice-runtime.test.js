'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { join } = path;
const { privateRuntime, f5VenvPython, createComponents, FLAGS } = require('../voice-runtime');
const { resolvePython } = require('../voice-manager');

function fixture(t, platform) {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'ops-voice-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = platform === 'win32' ? ['python.exe', 'python312._pth'] : ['python/bin/python3.12'];
  for (const f of [...files, 'voice-server.py', 'install-f5-tts.py']) {
    const target = join(dir, 'voice', f);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '');
  }
  return dir;
}

for (const platform of ['linux', 'win32']) {
  test(platform + ': resolvePython priority is manual > f5-venv > bundled > legacy venv', t => {
    const root = fixture(t, platform);
    const bundle = privateRuntime(root, platform);
    assert.ok(bundle && bundle.f5Script);
    const rel = platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
    const old = join(root, '.ops-deck/voice/venv', rel);
    fs.mkdirSync(path.dirname(old), { recursive: true });
    fs.writeFileSync(old, '');

    // Without ready f5-venv: prefer bundled over legacy venv, respect manual path
    assert.equal(resolvePython('', root, platform, bundle), bundle.python);
    assert.equal(resolvePython(old, root, platform, bundle), old);

    // With ready f5-venv: prefer f5-venv over bundled, still respect manual path
    const f5Py = join(root, '.ops-deck/voice/f5-venv', rel);
    fs.mkdirSync(path.dirname(f5Py), { recursive: true });
    fs.writeFileSync(f5Py, '');
    fs.writeFileSync(join(root, '.ops-deck/voice/f5-venv/opsdeck-f5.json'), JSON.stringify({ ok: true, mode: 'cuda' }));
    assert.equal(f5VenvPython(root, platform), f5Py);
    assert.equal(resolvePython('', root, platform, bundle), f5Py);
    assert.equal(resolvePython(old, root, platform, bundle), old);

    // Invalid marker ignored
    fs.writeFileSync(join(root, '.ops-deck/voice/f5-venv/opsdeck-f5.json'), '{}');
    assert.equal(f5VenvPython(root, platform), null);
    assert.equal(resolvePython('', root, platform, bundle), bundle.python);

    assert.equal(privateRuntime(root, 'darwin'), null);
    fs.unlinkSync(join(bundle.dir, platform === 'win32' ? 'python312._pth' : 'voice-server.py'));
    assert.equal(privateRuntime(root, platform), null);
  });
}

test('component IPC handles Whisper models (incl. small), remove, F5-TTS install/remove, validation and serialization', async t => {
  const root = fixture(t, process.platform);
  const bundle = privateRuntime(root);
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const commands = [];
  const components = createComponents(root, async (exe, args, opts) => {
    assert.equal(exe, bundle.python);
    assert.equal(opts.cwd, bundle.dir);
    assert.ok(!opts.shell);
    assert.deepEqual(args.slice(0, 4), FLAGS);
    const scriptName = path.basename(args[4]);
    const tail = args.slice(5);
    commands.push([scriptName, ...tail]);
    if (tail.includes('medium')) await wait;
    if (scriptName === 'install-f5-tts.py') {
      return { stdout: JSON.stringify({ installed: tail[0] === '--install', mode: 'cuda', gpu: { available: true, name: 'RTX' } }) };
    }
    return { stdout: JSON.stringify({ python: '3.12.10', missing: [], edge: true, models: ['small'], owned_models: ['small'] }) };
  });

  for (const id of ['unknown', '../model', '--help', 123]) {
    await assert.rejects(components(id));
  }
  await assert.rejects(components({ action: 'install-f5', mode: 'bad' }));
  await assert.rejects(components({ action: 'remove-model', model: '../etc' }));

  // small is now installable on demand (Option B)
  const smallRes = await components({ action: 'install-model', model: 'small' });
  assert.equal(smallRes.bundled, true);
  assert.deepEqual(smallRes.models, ['small']);

  // Serialization during active install
  const pending = components('medium');
  await assert.rejects(components('base'));
  await assert.rejects(components({ action: 'install-f5', mode: 'cuda' }));
  const during = await components();
  assert.equal(during.installing, 'medium');
  assert.equal(during.installingOp.kind, 'model');
  release();
  assert.equal((await pending).installing, '');

  // Remove model & install/remove F5-TTS
  await components({ action: 'remove-model', model: 'small' });
  const f5Installed = await components({ action: 'install-f5', mode: 'cuda' });
  assert.equal(f5Installed.f5Info.installed, true);
  const f5Removed = await components({ action: 'remove-f5' });
  assert.equal(f5Removed.f5Info.installed, false);

  assert.deepEqual(commands, [
    ['voice-server.py', '--install-model', 'small'],
    ['install-f5-tts.py', '--status'],
    ['voice-server.py', '--install-model', 'medium'],
    ['voice-server.py', '--components'],
    ['install-f5-tts.py', '--status'],
    ['install-f5-tts.py', '--status'],
    ['voice-server.py', '--remove-model', 'small'],
    ['install-f5-tts.py', '--status'],
    ['install-f5-tts.py', '--install', 'cuda'],
    ['install-f5-tts.py', '--remove'],
  ]);
  assert.deepEqual(await createComponents(undefined, { homeDir: root })(), { bundled: false, f5Active: false });
});
