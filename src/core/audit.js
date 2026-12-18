'use strict';
// Unified AI broker audit log (ops-deck-broker + ops-deck-local):
// structured JSONL entries with secret masking, filtering, export, daily rotation,
// and active grants counting for the revoke-all control.

const DEFAULT_RETENTION_DAYS = 30;
const MAX_DETAIL = 2000;
const MAX_RESULT = 4000;
const AUDIT_FILE_RE = /^audit-(\d{4}-\d{2}-\d{2})\.jsonl$/;

function pad2(n) { return String(n).padStart(2, '0'); }

function dayBucket(ts) {
  const d = new Date(Number(ts) || Date.now());
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function auditFileName(ts) {
  return 'audit-' + dayBucket(ts) + '.jsonl';
}

function defaultMask(s) {
  return String(s == null ? '' : s)
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [скрыто]')
    .replace(/((?:^|[\s,;'"`])(?:[A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|private[_-]?key))\s*[:=]\s*)([^\s'"`,;]+)/gi, '$1[скрыто]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[скрыт приватный ключ]');
}

function clip(s, max) {
  const t = String(s == null ? '' : s);
  return t.length > max ? t.slice(0, max) + '\n...[обрезано]' : t;
}

function normalizeVerdict(v, status) {
  const s = String(v || '').toLowerCase();
  if (s === 'run' || s === 'ask' || s === 'deny') return s;
  const st = String(status || '').toLowerCase();
  if (st === 'denied' || st === 'refused') return 'deny';
  return 'run';
}

function normalizeEntry(raw, maskFn) {
  const r = raw || {};
  const mask = typeof maskFn === 'function' ? (v) => defaultMask(maskFn(String(v == null ? '' : v))) : defaultMask;
  const ts = Number(r.ts) || Date.now();
  const status = ['ok', 'denied', 'refused', 'error'].includes(r.status) ? r.status : 'ok';
  const verdict = normalizeVerdict(r.verdict, status);
  return {
    id: String(r.id || (ts + '-' + Math.random().toString(36).slice(2, 8))),
    ts,
    broker: r.broker === 'ops-deck-local' ? 'ops-deck-local' : 'ops-deck-broker',
    provider: String(r.provider || (r.broker === 'ops-deck-local' ? 'local-llm' : 'ai')).slice(0, 48),
    session: String(r.session || '').slice(0, 120),
    category: String(r.category || 'host').slice(0, 32),
    target: String(r.target || '').slice(0, 160),
    action: String(r.action || '').slice(0, 80),
    verdict,
    status,
    command: clip(mask(r.command || ''), MAX_DETAIL),
    detail: clip(mask(r.detail || ''), MAX_DETAIL),
    result: clip(mask(r.result || ''), MAX_RESULT),
    durationMs: Math.max(0, Math.round(Number(r.durationMs) || 0)),
  };
}

function serializeEntry(raw, maskFn) {
  return JSON.stringify(normalizeEntry(raw, maskFn));
}

function parseJsonl(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object') out.push(normalizeEntry(obj));
    } catch (e) { /* skip malformed line */ }
  }
  return out;
}

function filterEntries(entries, f) {
  const fl = f || {};
  const q = String(fl.q || '').trim().toLowerCase();
  const since = Number(fl.since) || 0;
  const until = Number(fl.until) || 0;
  const broker = String(fl.broker || '').trim().toLowerCase();
  const provider = String(fl.provider || '').trim().toLowerCase();
  const category = String(fl.category || '').trim().toLowerCase();
  const target = String(fl.target || '').trim().toLowerCase();
  const verdict = String(fl.verdict || '').trim().toLowerCase();

  return (entries || []).filter((e) => {
    if (since && e.ts < since) return false;
    if (until && e.ts > until) return false;
    if (broker && String(e.broker || '').toLowerCase() !== broker) return false;
    if (provider && String(e.provider || '').toLowerCase() !== provider) return false;
    if (category && String(e.category || '').toLowerCase() !== category) return false;
    if (target && !String(e.target || '').toLowerCase().includes(target)) return false;
    if (verdict && String(e.verdict || '').toLowerCase() !== verdict) return false;
    if (q) {
      const hay = [e.broker, e.provider, e.session, e.category, e.target, e.action, e.verdict, e.status, e.command, e.detail, e.result]
        .join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function expiredAuditFiles(filenames, retentionDays, now) {
  const days = Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS);
  const cutoff = (Number(now) || Date.now()) - days * 86400e3;
  const out = [];
  for (const name of (filenames || [])) {
    const m = AUDIT_FILE_RE.exec(String(name || ''));
    if (!m) continue;
    const ms = Date.parse(m[1] + 'T23:59:59Z');
    if (!isNaN(ms) && ms < cutoff) out.push(name);
  }
  return out;
}

function verdictLabel(v, status) {
  if (v === 'deny') return status === 'refused' ? 'отклонено (deny)' : 'запрещено (deny)';
  if (v === 'ask') return 'подтверждено (ask)';
  return 'выполнено (run)';
}

function exportReport(entries, format) {
  const list = entries || [];
  if (format === 'json') return JSON.stringify(list, null, 2);
  if (format === 'csv') {
    const escCsv = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""').replace(/\r?\n/g, ' ') + '"';
    const header = ['timestamp', 'broker', 'provider', 'session', 'category', 'target', 'action', 'verdict', 'status', 'durationMs', 'command', 'detail'].join(',');
    const rows = list.map((e) => [
      new Date(e.ts).toISOString(), e.broker, e.provider, e.session, e.category, e.target, e.action, e.verdict, e.status, e.durationMs, e.command, e.detail,
    ].map(escCsv).join(','));
    return [header, ...rows].join('\n');
  }
  return list.map((e) => {
    const dt = new Date(e.ts).toISOString().replace('T', ' ').slice(0, 19);
    const parts = [dt, e.broker, e.provider, e.verdict.toUpperCase() + '/' + e.status, e.category, e.target || '-', e.action || '-', e.command || e.detail || ''];
    return parts.join('  ');
  }).join('\n');
}

function countActiveGrants(opts) {
  const o = opts || {};
  const now = Number(o.now) || Date.now();
  const hostGrants = (o.hostGrants || []).filter((g) => g && (!g.expires || g.expires > now));
  const rememberedGrants = (o.rememberedGrants || []).filter((g) => g && (!g.expires || g.expires > now));
  return {
    hostCount: hostGrants.length,
    rememberedCount: rememberedGrants.length,
    total: hostGrants.length + rememberedGrants.length,
    hostGrants,
    rememberedGrants,
  };
}

module.exports = {
  DEFAULT_RETENTION_DAYS,
  AUDIT_FILE_RE,
  dayBucket,
  auditFileName,
  defaultMask,
  normalizeEntry,
  serializeEntry,
  parseJsonl,
  filterEntries,
  expiredAuditFiles,
  verdictLabel,
  exportReport,
  countActiveGrants,
};
