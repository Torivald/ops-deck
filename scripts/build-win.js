'use strict';
// Windows installers: the regular «Ops Deck» (NSIS + portable) and «Ops Deck Debug» (NSIS, writes the debug log).
// Usage from the repository root: node scripts/build-win.js [--only=regular|debug]
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const root = path.join(__dirname, '..');
const desk = path.join(root, 'desktop');
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7);
const run = (cmd, args, cwd) => { console.log('> ' + cmd + ' ' + args.join(' ')); const r = cp.spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: cmd === 'node' && process.platform === 'win32' }); if (r.status !== 0) throw new Error(cmd + ' failed: ' + r.status); };

run('node', ['scripts/build.js'], root);
run('node', ['scripts/build-desktop.js'], root);
const flag = path.join(desk, 'debug.flag');
const builder = path.join(desk, 'node_modules', 'electron-builder', 'cli.js');
try {
  if (only !== 'debug') {
    fs.rmSync(flag, { force: true });
    run(process.execPath, [builder, '--win', 'nsis', 'portable', '--publish', 'never'], desk);
  }
  if (only !== 'regular') {
    // Same code, a flag file that turns the log on, its own name and app id: installs next to the regular one.
    fs.writeFileSync(flag, 'debug log on\n');
    run(process.execPath, [builder, '--win', 'nsis', '--publish', 'never',
      '-c.appId=io.github.torivald.opsdeck.debug', '-c.productName=Ops Deck Debug', '-c.executableName=ops-deck-debug',
      '-c.nsis.artifactName=OpsDeck-Debug-Setup-${version}.${ext}', '-c.directories.output=release-debug'], desk);
  }
} finally { fs.rmSync(flag, { force: true }); }
