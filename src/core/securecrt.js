'use strict';
// SecureCRT session files (Config/Sessions/*.ini): flat INI lines like  S:"Hostname"=10.0.0.1  D:"[SSH2] Port"=00000016

function parseSession(text, fileName) {
  const get = (re) => { const m = re.exec(text); return m ? m[1].replace(/\r$/, '').trim() : ''; };
  const host = get(/^S:"Hostname"=(.*)$/m);
  const proto = get(/^S:"Protocol Name"=(.*)$/m);
  const portHex = get(/^D:"\[SSH2\] Port"=([0-9a-fA-F]+)$/m);
  const user = get(/^S:"Username"=(.*)$/m);
  const key = get(/^S:"Identity Filename V2"=(.*)$/m);
  const name = String(fileName).replace(/\.ini$/i, '');
  if (!host || (proto && !/ssh/i.test(proto))) return null;
  return { name, alias: name.trim().replace(/\s+/g, '-'), hostName: host, port: portHex ? parseInt(portHex, 16) : 22, user: user || undefined, keyFile: key && !/^<.*>$/.test(key) ? key : undefined };
}

function isSessionFile(fileName) { return /\.ini$/i.test(fileName) && !/^(__|Default\.ini$)/i.test(fileName); }

// existing: {alias: {hostName}} (inventory hosts). Returns {matched:[{session, alias}], fresh:[session]}
function matchExisting(sessions, existing) {
  const byAlias = new Map(Object.keys(existing).map((a) => [a.toLowerCase(), a]));
  const byAddr = new Map();
  for (const [a, h] of Object.entries(existing)) if (h.hostName) byAddr.set(h.hostName.toLowerCase(), a);
  const matched = []; const fresh = [];
  for (const s of sessions) {
    const hit = byAlias.get(s.alias.toLowerCase()) || byAlias.get(s.hostName.toLowerCase()) || byAddr.get(s.hostName.toLowerCase());
    if (hit) matched.push({ session: s, alias: hit }); else fresh.push(s);
  }
  return { matched, fresh };
}

module.exports = { parseSession, isSessionFile, matchExisting };
