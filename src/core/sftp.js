'use strict';
// File browser core: parse `ls -lA --time-style=long-iso`, remote path helpers, command builders, safety policy.
const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const LS_LIMIT = 4000;
function validPath(p) { return typeof p === 'string' && p !== '' && !/[\r\n\0]/.test(p); }

function parseLs(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([dl\-bcps])([rwxsStT\-]{9})[.+@]?\s+\d+\s+(\S+)\s+(\S+)\s+(\d+(?:,\s*\d+)?)\s+(\d{4}-\d\d-\d\d)\s+(\d\d:\d\d)\s+(.+)$/.exec(line);
    if (!m) continue;
    let name = m[8], link = '';
    if (m[1] === 'l') { const i = name.indexOf(' -> '); if (i > 0) { link = name.slice(i + 4); name = name.slice(0, i); } }
    if (name === '.' || name === '..') continue;
    out.push({ name, type: m[1] === 'd' ? 'dir' : m[1] === 'l' ? 'link' : m[1] === '-' ? 'file' : 'other', mode: m[1] + m[2], owner: m[3], group: m[4], size: parseInt(m[5], 10) || 0, mtime: m[6] + ' ' + m[7], link });
  }
  return out.sort((a, b) => (a.type === 'dir' ? 0 : 1) - (b.type === 'dir' ? 0 : 1) || a.name.localeCompare(b.name));
}
function joinRemote(dir, name) { return (dir === '/' ? '' : String(dir).replace(/\/+$/, '')) + '/' + name; }
function parentRemote(p) { const s = String(p).replace(/\/+$/, ''); const i = s.lastIndexOf('/'); return i <= 0 ? '/' : s.slice(0, i); }
function fmtSize(n) { if (n < 1024) return n + ' B'; const u = ['KB', 'MB', 'GB', 'TB']; let v = n / 1024, i = 0; while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; } return (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + ' ' + u[i]; }

// commands run on the host through ssh (one shell string)
function remoteCmd(kind, a) {
  if (!validPath(a.path) && kind !== 'pwd') throw new Error('bad path');
  switch (kind) {
    case 'ls': { // a huge folder must not hang the browser: at most 30 s and 4000 entries (unsorted, sorted here), run through sh so any login shell works
      const dir = q(a.path === '/' ? '/' : String(a.path).replace(/\/+$/, '') + '/'); const ls = 'ls -lAU --time-style=long-iso -- ' + dir + ' | head -n ' + (LS_LIMIT + 2);
      return 'sh -c ' + q('if command -v timeout >/dev/null 2>&1; then timeout 30 ' + ls.replace(/^ls /, 'ls ').replace(' | head', ' | head') + '; else ' + ls + '; fi'); }
    case 'pwd': return 'pwd';
    case 'mkdir': return 'mkdir -p -- ' + q(a.path);
    case 'rm': return 'rm -f -- ' + q(a.path);
    case 'rmdir': return 'rm -rf -- ' + q(a.path);
    case 'mv': if (!validPath(a.to)) throw new Error('bad target'); return 'mv -n -- ' + q(a.path) + ' ' + q(a.to);
    case 'head': return 'head -c 200000 -- ' + q(a.path);
    case 'cat': return 'test $(wc -c < ' + q(a.path) + ') -le 1048576 && cat -- ' + q(a.path) + ' || echo __TOO_BIG__';
    // swap in the uploaded copy, keeping a backup of the original next to it
    case 'replace': if (!validPath(a.from)) throw new Error('bad source'); return 'cp -p -- ' + q(a.path) + ' ' + q(a.path + '.opsdeck-bak-' + (a.stamp || 'x')) + ' 2>/dev/null; cat -- ' + q(a.from) + ' > ' + q(a.path) + ' && rm -f -- ' + q(a.from);
    case 'exists': return 'test -e ' + q(a.path) + ' && echo yes || echo no';
    default: throw new Error('unknown op ' + kind);
  }
}
// scp argv; remote side "alias:path" (scp handles the quoting of the remote path itself with -T off, so keep paths simple)
function scpArgs(alias, dir, local, remote, recursive) {
  if (!validPath(local) || !validPath(remote) || /^-/.test(alias)) throw new Error('bad path');
  const r = alias + ':' + remote;
  return ['scp', '-p'].concat(recursive ? ['-r'] : [], dir === 'up' ? [local, r] : [r, local]);
}
// level: free | confirm | strong
function policy(kind, host) {
  const prod = !!(host && (host.tags || []).includes('prod'));
  if (['ls', 'pwd', 'head', 'exists', 'download'].includes(kind)) return { level: 'free' };
  if (kind === 'rmdir') return { level: prod ? 'strong' : 'confirm' };
  if (kind === 'edit') return { level: prod ? 'confirm' : 'free' };
  if (['rm', 'mv', 'upload', 'mkdir'].includes(kind)) return { level: prod ? 'confirm' : (kind === 'rm' ? 'confirm' : 'free') };
  return { level: 'confirm' };
}
module.exports = { LS_LIMIT, validPath, parseLs, joinRemote, parentRemote, fmtSize, remoteCmd, scpArgs, policy };
