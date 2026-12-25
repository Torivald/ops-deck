'use strict';
// electron-builder beforePack: NSIS, portable and Linux builds must not
// silently produce an installer without the isolated voice Python runtime.
const { execFileSync } = require('node:child_process');
const { copyFileSync, cpSync, existsSync } = require('node:fs');
const path = require('node:path');

module.exports = async function packVoice({ electronPlatformName }) {
  if (!['linux', 'win32'].includes(electronPlatformName)) return;
  if (process.platform !== electronPlatformName) throw new Error('Build voice on a native ' + electronPlatformName + ' runner');
  const python = process.env.OPSDECK_BUILD_PYTHON || (electronPlatformName === 'linux' ? 'python3' : 'python');
  const env = { ...process.env, PYTHONUTF8: '1' };
  const run = (exe, args) => execFileSync(exe, ['-I', '-B', '-X', 'utf8', ...args], { env, stdio: 'inherit', windowsHide: true });
  const runtime = path.join(__dirname, 'dist/voice-runtime');
  const runtimePy = path.join(runtime, electronPlatformName === 'linux' ? 'python/bin/python3.12' : 'python.exe');
  if (!(process.env.OPSDECK_REUSE_VOICE_RUNTIME === '1' && existsSync(runtimePy))) {
    run(python, [path.join(__dirname, '../scripts/build-voice-runtime.py')]);
  } else {
    copyFileSync(path.join(__dirname, '../scripts/voice-server.py'), path.join(runtime, 'voice-server.py'));
    copyFileSync(path.join(__dirname, '../scripts/install-f5-tts.py'), path.join(runtime, 'install-f5-tts.py'));
    const refsSrc = path.join(__dirname, '../scripts/voice-refs');
    if (existsSync(refsSrc)) cpSync(refsSrc, path.join(runtime, 'refs'), { recursive: true });
  }
  run(runtimePy, [path.join(__dirname, '../scripts/test-voice-runtime.py')]);
};
