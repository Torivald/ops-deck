'use strict';
// opsdeck:// links (from Jira, a wiki, a chat) and command-line actions (jump list, tray, dock menu) -> one action object.
// Links come from outside the app: they only open things (a tab, a dialog), never run a command, and are validated here.
//
//   opsdeck://ssh/<alias>               SSH tab to a host from «Хосты» (unknown names are refused by the app)
//   opsdeck://claude?dir=<path>         new claude in a folder (the app asks before starting it)
//   opsdeck://session/<uuid>            continue a claude session
//   opsdeck://terminal                  local terminal
//   opsdeck://new-claude                «Новый Claude» dialog
//   opsdeck://show                      bring the window up
//   opsdeck://request/<id>/open|deny    a pending Claude request: show it, or refuse it (approving needs the app window)
//   --action=<same path>                the same from the command line, e.g. --action=ssh/web-01

const ALIAS = /^[\w.@:+-]{1,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQ = /^[\w.-]{1,100}$/;

function parsePath(rest) {
  const s = String(rest || '').replace(/^\/+/, '');
  const q = s.indexOf('?'); const pathPart = q < 0 ? s : s.slice(0, q); const query = q < 0 ? '' : s.slice(q + 1);
  const seg = pathPart.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch (e) { return null; } });
  if (seg.some((x) => x === null)) return null;
  const params = {}; for (const kv of query.split('&').filter(Boolean)) { const i = kv.indexOf('='); const k = i < 0 ? kv : kv.slice(0, i); let v = i < 0 ? '' : kv.slice(i + 1); try { v = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { return null; } params[k] = v; }
  const [what, a, b] = seg;
  switch (what) {
    case 'ssh': return a && ALIAS.test(a) && seg.length === 2 ? { type: 'ssh', alias: a } : null;
    case 'claude': { const dir = params.dir || ''; return dir && dir.length <= 1000 && !/[\0\r\n]/.test(dir) ? { type: 'claude', dir } : null; }
    case 'session': return a && UUID.test(a) ? { type: 'session', id: a.toLowerCase() } : null;
    case 'terminal': return { type: 'terminal' };
    case 'new-claude': return { type: 'new-claude' };
    case 'show': return { type: 'show' };
    case 'attention': return { type: 'attention' };
    case 'request': return a && REQ.test(a) && (b === 'open' || b === 'deny') ? { type: 'request', id: a, act: b } : null;
    default: return null;
  }
}

function parseLink(url) {
  const m = /^opsdeck:(?:\/\/)?(.*)$/i.exec(String(url || '').trim());
  return m ? parsePath(m[1]) : null;
}

// argv of a start or of a second instance: an opsdeck:// link (Windows/Linux pass it as an argument) or --action=...
function fromArgv(argv) {
  for (const a of argv || []) {
    const s = String(a);
    if (/^opsdeck:/i.test(s)) return parseLink(s);
    const m = /^--action=(.+)$/.exec(s); if (m) return parsePath(m[1]);
  }
  return null;
}

// A link for an action (copy «ссылка на хост» etc.).
function linkFor(action) {
  const e = encodeURIComponent;
  switch (action && action.type) {
    case 'ssh': return 'opsdeck://ssh/' + e(action.alias);
    case 'claude': return 'opsdeck://claude?dir=' + e(action.dir);
    case 'session': return 'opsdeck://session/' + e(action.id);
    case 'terminal': case 'new-claude': case 'show': case 'attention': return 'opsdeck://' + action.type;
    case 'request': return 'opsdeck://request/' + e(action.id) + '/' + action.act;
    default: return '';
  }
}

module.exports = { parseLink, fromArgv, linkFor };
