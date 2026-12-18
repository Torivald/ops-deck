'use strict';
// Unified log viewer pure logic (host journalctl / files + Docker containers):
// log auto-discovery with secret-path guard, command builders, level/timestamp/HTTP parsing,
// text/regex/inverse filtering, match navigation, and safe highlight segmentation.

const SECRET_PATH = /(\/etc\/shadow|\/etc\/gshadow|id_rsa|id_ed25519|\.ssh\/|\.pem\b|\.key\b|\.kdbx|\.gnupg|\.env\b|secrets?\.ya?ml|vault.*pass|\.git-credentials|\.netrc|\/proc\/\d+\/environ)/i;
const UNIT_RE = /^[A-Za-z0-9@._:-]{1,180}$/;
const CONTAINER_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const SINCE_RE = /^[A-Za-z0-9 .:_+-]{1,40}$/;

function q(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function isForbiddenLogPath(p) {
  const s = String(p || '').trim();
  if (!s) return true;
  if (/[;&|`$<>\n\r]/.test(s) || /(^|\/)\.\.(\/|$)/.test(s)) return true;
  return SECRET_PATH.test(s);
}

const DISCOVER_CMD = [
  'echo "===UNITS==="',
  'systemctl list-units --type=service --all --no-pager --no-legend --plain 2>/dev/null | awk \'{print $1 "|" $3 "|" $4}\' | head -n 80',
  'echo "===VARLOG==="',
  'find /var/log -maxdepth 3 -type f ! -name "*.gz" ! -name "*.xz" ! -name "*.bz2" ! -name "*.zip" ! -name "*.journal" -printf "%p|%s\\n" 2>/dev/null | head -n 140',
  'echo "===CONFIGS==="',
  'grep -RhoE "(access_log|error_log|StandardOutput|StandardError)[= ]+[^;\\s]+" /etc/nginx /etc/apache2 /etc/httpd /etc/systemd/system 2>/dev/null | head -n 80',
].join('; ');

function groupForPath(p) {
  const s = String(p || '').toLowerCase();
  if (/nginx/.test(s)) return 'nginx';
  if (/apache|httpd/.test(s)) return 'apache';
  if (/postgres|pg_log/.test(s)) return 'postgresql';
  if (/mysql|mariadb/.test(s)) return 'mysql';
  if (/redis/.test(s)) return 'redis';
  if (/docker|containerd/.test(s)) return 'docker';
  if (/auth|secure|syslog|messages|kern|daemon|dmesg/.test(s)) return 'system';
  return 'other';
}

function parseDiscovery(stdout) {
  const units = [];
  const fileMap = new Map();
  let sec = '';
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line === '===UNITS===') { sec = 'u'; continue; }
    if (line === '===VARLOG===') { sec = 'v'; continue; }
    if (line === '===CONFIGS===') { sec = 'c'; continue; }
    if (sec === 'u') {
      const [unit, active, sub] = line.split('|');
      if (unit && UNIT_RE.test(unit)) units.push({ unit, active: active || '', sub: sub || '', failed: active === 'failed' || sub === 'failed' });
    } else if (sec === 'v') {
      const [fp, sz] = line.split('|');
      if (fp && fp.startsWith('/') && !isForbiddenLogPath(fp)) {
        fileMap.set(fp, { path: fp, size: Number(sz) || 0, group: groupForPath(fp) });
      }
    } else if (sec === 'c') {
      const m = /(?:file:|append:)?(\/[^\s;'"`]+)/.exec(line);
      if (m && m[1] && !isForbiddenLogPath(m[1]) && !fileMap.has(m[1]) && !/^\/dev\/(null|std)/.test(m[1])) {
        fileMap.set(m[1], { path: m[1], size: 0, group: groupForPath(m[1]), fromConfig: true });
      }
    }
  }
  units.sort((a, b) => (b.failed - a.failed) || a.unit.localeCompare(b.unit));
  const files = [...fileMap.values()].sort((a, b) => a.group.localeCompare(b.group) || a.path.localeCompare(b.path));
  return { units, files };
}

function buildSourceCmd(source, opts) {
  const s = source || {};
  const o = opts || {};
  const tail = Math.max(10, Math.min(10000, Number(o.tail) || 300));
  const follow = !!o.follow;
  const since = String(o.since || '').trim();
  if (since && !SINCE_RE.test(since)) throw new Error('недопустимый параметр since');

  if (s.kind === 'journal' || s.kind === 'journal-all') {
    const parts = ['journalctl', '--no-pager', '-n', String(tail)];
    if (s.kind === 'journal') {
      const u = String(s.unit || '').trim();
      if (!UNIT_RE.test(u) || u.startsWith('-')) throw new Error('недопустимое имя юнита');
      parts.push('-u', q(u));
    }
    if (since && !follow) parts.push('--since', q(since));
    if (follow) parts.push('-f');
    return parts.join(' ');
  }
  if (s.kind === 'file') {
    const fp = String(s.path || '').trim();
    if (!fp.startsWith('/') || isForbiddenLogPath(fp)) throw new Error('путь запрещён политикой безопасности');
    return follow ? ('tail -n ' + tail + ' -F ' + q(fp)) : ('tail -n ' + tail + ' ' + q(fp));
  }
  if (s.kind === 'docker') {
    const c = String(s.container || '').trim();
    if (!CONTAINER_RE.test(c)) throw new Error('недопустимое имя контейнера');
    const parts = ['docker', 'logs', '--timestamps', '--tail', String(tail)];
    if (since && !follow) parts.push('--since', q(since));
    if (follow) parts.push('-f');
    parts.push(q(c));
    return parts.join(' ') + ' 2>&1';
  }
  throw new Error('неизвестный тип источника логов: ' + s.kind);
}

const TS_RE = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?|[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})\s+(.*)$/;
const HTTP_RE = /(?:HTTP\/\d\.\d["']?\s+|\s(?:status|code)[=:]\s*)([1-5]\d{2})\b/;

function detectLevel(text) {
  const s = String(text || '');
  if (/\b(?:FATAL|CRIT(?:ICAL)?|EMERG|ALERT|PANIC|ERR(?:OR)?|EXCEPTION|TRACEBACK|SEGFAULT|OOM)\b/i.test(s)) return 'error';
  if (/\b(?:WARN(?:ING)?|DEPRECAT(?:ED)?|TIMEOUT|RETRY)\b/i.test(s)) return 'warn';
  if (/\b(?:DEBUG|TRACE|VERBOSE)\b/i.test(s)) return 'debug';
  if (/\b(?:INFO|NOTICE|STARTED|LISTENING|READY)\b/i.test(s)) return 'info';
  return 'other';
}

function parseLogLine(raw, idx) {
  const clean = String(raw || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r$/, '');
  const m = TS_RE.exec(clean);
  const ts = m ? m[1] : '';
  const body = m ? m[2] : clean;
  let level = detectLevel(body);
  const hm = HTTP_RE.exec(body);
  const httpStatus = hm ? Number(hm[1]) : 0;
  if (level === 'other' && httpStatus >= 500) level = 'error';
  else if (level === 'other' && httpStatus >= 400) level = 'warn';
  return { idx: idx || 0, raw: clean, ts, body, level, httpStatus };
}

function compilePattern(query, isRegex) {
  const qStr = String(query || '').trim();
  if (!qStr) return { re: null, error: null };
  if (isRegex) {
    try { return { re: new RegExp(qStr, 'gi'), error: null }; }
    catch (e) { return { re: null, error: 'Некорректное регулярное выражение: ' + e.message }; }
  }
  const escRe = qStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { re: new RegExp(escRe, 'gi'), error: null };
}

function filterLines(lines, opts) {
  const o = opts || {};
  const lvSet = Array.isArray(o.levels) && o.levels.length ? new Set(o.levels) : null;
  const search = compilePattern(o.query, !!o.regex);
  const inv = compilePattern(o.invert, !!o.invertRegex);
  const out = [];
  for (const l of (lines || [])) {
    if (lvSet && !lvSet.has(l.level)) continue;
    if (inv.re) {
      inv.re.lastIndex = 0;
      if (inv.re.test(l.raw)) continue;
    }
    if (search.re && o.onlyMatching) {
      search.re.lastIndex = 0;
      if (!search.re.test(l.raw)) continue;
    }
    out.push(l);
  }
  return { lines: out, error: search.error || inv.error };
}

function findMatchIndices(lines, opts) {
  const o = opts || {};
  const search = compilePattern(o.query, !!o.regex);
  if (!search.re) return { indices: [], error: search.error };
  const indices = [];
  (lines || []).forEach((l, i) => {
    search.re.lastIndex = 0;
    if (search.re.test(l.raw)) indices.push(i);
  });
  return { indices, error: null };
}

function highlightSegments(text, opts) {
  const s = String(text || '');
  const o = opts || {};
  const search = compilePattern(o.query, !!o.regex);
  if (!search.re) return [{ kind: 'plain', text: s }];
  const segs = [];
  let last = 0;
  let m;
  search.re.lastIndex = 0;
  while ((m = search.re.exec(s)) !== null) {
    if (m[0].length === 0) { search.re.lastIndex++; continue; }
    if (m.index > last) segs.push({ kind: 'plain', text: s.slice(last, m.index) });
    segs.push({ kind: 'match', text: m[0] });
    last = m.index + m[0].length;
    if (segs.length > 80) break;
  }
  if (last < s.length) segs.push({ kind: 'plain', text: s.slice(last) });
  return segs.length ? segs : [{ kind: 'plain', text: s }];
}

module.exports = {
  SECRET_PATH,
  DISCOVER_CMD,
  isForbiddenLogPath,
  parseDiscovery,
  buildSourceCmd,
  detectLevel,
  parseLogLine,
  compilePattern,
  filterLines,
  findMatchIndices,
  highlightSegments,
};
