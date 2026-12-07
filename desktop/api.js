'use strict';
// Node-side implementation of the `desktop` API that the Ops Deck page expects
// (the same surface Claude's installed-app runtime provides). No Electron imports: testable with plain node.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const expand = (p) => {
  const s = String(p);
  if (s === '~') return os.homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(os.homedir(), s.slice(2));
  return s;
};

const entry = (d) => ({ name: d.name, isFile: d.isFile(), isDirectory: d.isDirectory(), isSymbolicLink: d.isSymbolicLink() });
const statOf = (st) => ({ size: st.size, mtimeMs: st.mtimeMs, isFile: st.isFile(), isDirectory: st.isDirectory() });
const toBuf = (data) => (typeof data === 'string' ? data : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data));

const fsApi = {
  async readFile(p, enc) { const b = await fs.promises.readFile(expand(p)); return enc ? b.toString(enc === true ? 'utf8' : enc) : new Uint8Array(b); },
  async writeFile(p, data, enc) { await fs.promises.writeFile(expand(p), toBuf(data), typeof data === 'string' ? (enc || 'utf8') : undefined); },
  async appendFile(p, data, enc) { await fs.promises.appendFile(expand(p), toBuf(data), typeof data === 'string' ? (enc || 'utf8') : undefined); },
  async readdir(p) { return (await fs.promises.readdir(expand(p), { withFileTypes: true })).map(entry); },
  async stat(p) { return statOf(await fs.promises.stat(expand(p))); },
  async lstat(p) { return statOf(await fs.promises.lstat(expand(p))); },
  async exists(p) { try { await fs.promises.access(expand(p)); return true; } catch (e) { return false; } },
  async mkdir(p, opts) { await fs.promises.mkdir(expand(p), opts); },
  async rm(p, opts) { await fs.promises.rm(expand(p), opts); },
  async rename(from, to) { await fs.promises.rename(expand(from), expand(to)); },
};

const osApi = {
  platform: () => process.platform,
  homedir: () => os.homedir(),
  hostname: () => os.hostname(),
  tmpdir: () => os.tmpdir(),
  release: () => os.release(),
  arch: () => process.arch,
};

// Never throws: a failed command resolves with stdout/stderr/code/error so the page can show the real message.
const result = (err, stdout, stderr) => ({
  stdout: String(stdout || ''),
  stderr: String(stderr || ''),
  code: err ? (typeof err.code === 'number' ? err.code : err.code === 'ENOENT' ? 127 : 1) : 0,
  error: err ? { message: String(err.message || err), code: err.code } : null,
});
const childProcess = {
  execFile: (cmd, args, opts) => new Promise((resolve) => {
    cp.execFile(cmd, args || [], { maxBuffer: 64e6, windowsHide: true, encoding: 'utf8', ...(opts || {}) }, (err, stdout, stderr) => resolve(result(err, stdout, stderr)));
  }),
  exec: (cmd, opts) => new Promise((resolve) => {
    cp.exec(cmd, { maxBuffer: 64e6, windowsHide: true, encoding: 'utf8', ...(opts || {}) }, (err, stdout, stderr) => resolve(result(err, stdout, stderr)));
  }),
};

module.exports = { expand, fsApi, osApi, childProcess };
