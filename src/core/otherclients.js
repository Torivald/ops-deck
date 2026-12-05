'use strict';
// Host lists of other SSH clients, for people who do not use SecureCRT. Written from the documented formats and covered by tests on samples;
// not verified on real data (the author has neither PuTTY nor MobaXterm).

const dec = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };

// Output of: reg query "HKCU\Software\SimonTatham\PuTTY\Sessions" /s
function parsePuttyRegQuery(text) {
  const out = []; let cur = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const m = /^HKEY_[A-Z_]+\\.*\\PuTTY\\Sessions\\(.+)$/i.exec(raw.trim());
    if (m) { cur = { name: dec(m[1]), v: {} }; out.push(cur); continue; }
    const kv = /^\s+(\w+)\s+REG_(?:SZ|DWORD|EXPAND_SZ)\s*(.*)$/.exec(raw);
    if (kv && cur) cur.v[kv[1]] = kv[2].trim();
  }
  return out.filter((x) => x.v.HostName && (!x.v.Protocol || /^ssh$/i.test(x.v.Protocol))).map((x) => {
    const key = x.v.PublicKeyFile || undefined;
    const port = x.v.PortNumber ? (/^0x/i.test(x.v.PortNumber) ? parseInt(x.v.PortNumber, 16) : parseInt(x.v.PortNumber, 10)) : 22;
    const hn = x.v.HostName.includes('@') ? x.v.HostName.split('@')[1] : x.v.HostName;
    const user = x.v.UserName || (x.v.HostName.includes('@') ? x.v.HostName.split('@')[0] : undefined);
    const proxy = x.v.ProxyHost && x.v.ProxyMethod && x.v.ProxyMethod !== '0' ? undefined : undefined; // jump hosts are configured differently in PuTTY; not imported
    return { name: x.name, alias: x.name.trim().replace(/\s+/g, '-'), hostName: hn, port, user, keyFile: key, proxyJump: proxy };
  });
}

// MobaXterm.ini: [Bookmarks] / [Bookmarks_N] sections; SubRep=<folder>; lines  Name=#109#0%host%port%user%...%[key path]%...
function parseMobaXtermIni(text) {
  const out = []; let section = '', folder = '';
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    const sec = /^\[(.+)\]$/.exec(line);
    if (sec) { section = sec[1]; folder = ''; continue; }
    if (!/^Bookmarks/i.test(section) || !line || line[0] === ';') continue;
    const eq = line.indexOf('='); if (eq < 0) continue;
    const k = line.slice(0, eq).trim(), v = line.slice(eq + 1).trim();
    if (k === 'SubRep') { folder = v.replace(/\\/g, '/'); continue; }
    if (k === 'ImgNum') continue;
    if (!/^#109#/.test(v)) continue; // 109 = SSH session
    const f = v.replace(/^#109#\d+%/, '').split('%');
    const host = f[0]; if (!host) continue;
    const key = f.find((x) => /\.(ppk|pem|key)$|id_(rsa|ed25519|ecdsa)/i.test(x));
    out.push({ name: k, alias: k.trim().replace(/\s+/g, '-'), hostName: host, port: f[1] && /^\d+$/.test(f[1]) ? +f[1] : 22, user: f[2] || undefined, keyFile: key || undefined, folder });
  }
  return out;
}

module.exports = { parsePuttyRegQuery, parseMobaXtermIni };
