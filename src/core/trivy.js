'use strict';
// Trivy CVE and misconfiguration scanner helpers: safe argv builders, JSON output parser,
// severity/fixable filters, and Markdown/broker summaries (never exposing raw secret matches).

const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];
const SEVERITY_RANK = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1, UNKNOWN: 0 };

function q(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function shellLine(argv) {
  return (argv || []).map((x) => (/^[\w@%+=:,./-]+$/.test(x) ? x : q(x))).join(' ');
}

function validateTarget(kind, target) {
  const k = String(kind || '').trim().toLowerCase();
  if (!['image', 'fs', 'config'].includes(k)) return { ok: false, error: 'неизвестный тип сканирования: ' + k };
  const t = String(target || '').trim();
  if (k === 'image') {
    if (!t) return { ok: false, error: 'укажите имя образа Docker' };
    if (t.startsWith('-') || /[;&|`$<>\n\r]/.test(t) || /\s/.test(t)) return { ok: false, error: 'недопустимое имя образа' };
    return { ok: true, target: t };
  }
  const p = t || '.';
  if (p.startsWith('-') || /[;&|`$<>\n\r]/.test(p)) return { ok: false, error: 'недопустимый путь сканирования' };
  return { ok: true, target: p };
}

function buildArgv(kind, target, opts) {
  const o = opts || {};
  const v = validateTarget(kind, target);
  if (!v.ok) throw new Error(v.error);
  const k = String(kind).toLowerCase();
  const argv = ['trivy', k, '--format', 'json', '--quiet'];
  if (k === 'fs') {
    const scanners = o.scanners || 'vuln,misconfig,secret';
    argv.push('--scanners', scanners);
  }
  if (Array.isArray(o.severities) && o.severities.length) {
    const clean = o.severities.map((s) => String(s).toUpperCase()).filter((s) => SEVERITIES.includes(s));
    if (clean.length) argv.push('--severity', clean.join(','));
  }
  if (o.ignoreUnfixed) argv.push('--ignore-unfixed');
  argv.push(v.target);
  return argv;
}

function extractJson(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return null;
  try { return JSON.parse(s); } catch (e) { /* try locating first JSON object */ }
  const idx = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (idx >= 0 && last > idx) {
    try { return JSON.parse(s.slice(idx, last + 1)); } catch (e) { return null; }
  }
  return null;
}

function normSev(s) {
  const u = String(s || 'UNKNOWN').toUpperCase();
  return SEVERITIES.includes(u) ? u : 'UNKNOWN';
}

function parseJson(rawText) {
  const data = typeof rawText === 'object' && rawText !== null ? rawText : extractJson(rawText);
  if (!data || typeof data !== 'object') {
    return {
      ok: false,
      error: 'не удалось разобрать JSON-вывод Trivy',
      artifact: '',
      artifactType: '',
      vulnerabilities: [],
      misconfigs: [],
      secrets: [],
      counts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, UNKNOWN: 0, totalVulns: 0, fixableVulns: 0, totalMisconfigs: 0, totalSecrets: 0 },
    };
  }
  const vulns = [];
  const misconfigs = [];
  const secrets = [];
  const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, UNKNOWN: 0, totalVulns: 0, fixableVulns: 0, totalMisconfigs: 0, totalSecrets: 0 };

  for (const r of (data.Results || [])) {
    const tgt = String(r.Target || '');
    const typ = String(r.Type || '');
    for (const v of (r.Vulnerabilities || [])) {
      const sev = normSev(v.Severity);
      const fixed = String(v.FixedVersion || '').trim();
      const item = {
        kind: 'vuln',
        target: tgt,
        type: typ,
        id: String(v.VulnerabilityID || ''),
        pkg: String(v.PkgName || ''),
        installed: String(v.InstalledVersion || ''),
        fixed,
        hasFix: !!fixed,
        severity: sev,
        title: String(v.Title || v.Description || '').slice(0, 240),
        url: String(v.PrimaryURL || ''),
      };
      vulns.push(item);
      counts[sev]++;
      counts.totalVulns++;
      if (item.hasFix) counts.fixableVulns++;
    }
    for (const m of (r.Misconfigurations || [])) {
      if (m.Status && String(m.Status).toUpperCase() !== 'FAIL') continue;
      const sev = normSev(m.Severity);
      const item = {
        kind: 'misconfig',
        target: tgt,
        type: typ,
        id: String(m.ID || m.AVDID || ''),
        avdId: String(m.AVDID || ''),
        severity: sev,
        title: String(m.Title || '').slice(0, 240),
        message: String(m.Message || '').slice(0, 300),
        resolution: String(m.Resolution || '').slice(0, 300),
        line: m.CauseMetadata && m.CauseMetadata.StartLine ? Number(m.CauseMetadata.StartLine) : 0,
      };
      misconfigs.push(item);
      counts[sev]++;
      counts.totalMisconfigs++;
    }
    for (const sc of (r.Secrets || [])) {
      const sev = normSev(sc.Severity);
      // Never copy raw secret text (sc.Match / sc.Code)
      secrets.push({
        kind: 'secret',
        target: tgt,
        id: String(sc.RuleID || 'secret'),
        category: String(sc.Category || ''),
        severity: sev,
        title: String(sc.Title || 'Найден потенциальный секрет').slice(0, 200),
        line: Number(sc.StartLine || 0),
      });
      counts[sev]++;
      counts.totalSecrets++;
    }
  }

  const bySev = (a, b) => (SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]) || a.id.localeCompare(b.id);
  vulns.sort(bySev);
  misconfigs.sort(bySev);
  secrets.sort(bySev);

  return {
    ok: true,
    error: null,
    artifact: String(data.ArtifactName || ''),
    artifactType: String(data.ArtifactType || ''),
    vulnerabilities: vulns,
    misconfigs,
    secrets,
    counts,
  };
}

function filterFindings(parsed, opts) {
  const p = parsed || {};
  const o = opts || {};
  const allowedSev = Array.isArray(o.severities) && o.severities.length
    ? new Set(o.severities.map((x) => String(x).toUpperCase()))
    : null;
  const onlyFixable = !!o.onlyFixable;
  const qText = String(o.query || '').trim().toLowerCase();
  const kind = String(o.kind || 'all');

  const match = (it) => {
    if (allowedSev && !allowedSev.has(it.severity)) return false;
    if (onlyFixable && it.kind === 'vuln' && !it.hasFix) return false;
    if (qText) {
      const hay = [it.id, it.pkg, it.installed, it.fixed, it.target, it.title, it.message, it.category].join(' ').toLowerCase();
      if (!hay.includes(qText)) return false;
    }
    return true;
  };

  return {
    vulnerabilities: (kind === 'all' || kind === 'vuln') ? (p.vulnerabilities || []).filter(match) : [],
    misconfigs: (kind === 'all' || kind === 'misconfig') ? (p.misconfigs || []).filter(match) : [],
    secrets: (kind === 'all' || kind === 'secret') ? (p.secrets || []).filter(match) : [],
  };
}

function toMarkdown(parsed, opts) {
  const p = parsed || {};
  const o = opts || {};
  const c = p.counts || {};
  const lines = [];
  lines.push('# Отчёт Trivy: ' + (o.label || p.artifact || 'сканирование'));
  if (o.host) lines.push('- Хост: `' + o.host + '`');
  if (o.kind) lines.push('- Режим: `trivy ' + o.kind + '`');
  lines.push('- Сводка: CRITICAL ' + (c.CRITICAL || 0) + ', HIGH ' + (c.HIGH || 0) + ', MEDIUM ' + (c.MEDIUM || 0) + ', LOW ' + (c.LOW || 0));
  lines.push('- Всего CVE: ' + (c.totalVulns || 0) + ' (с фикс-версией: ' + (c.fixableVulns || 0) + '), мисконфигураций: ' + (c.totalMisconfigs || 0) + ', секретов: ' + (c.totalSecrets || 0));
  lines.push('');

  const f = filterFindings(p, o.filter || {});
  if (f.vulnerabilities.length) {
    lines.push('## Уязвимости (CVE)');
    for (const v of f.vulnerabilities.slice(0, 60)) {
      lines.push('- [' + v.severity + '] `' + v.id + '` · `' + v.pkg + '` `' + v.installed + '` -> ' + (v.hasFix ? 'фикс `' + v.fixed + '`' : 'фикс не указан') + (v.title ? ' (' + v.title + ')' : ''));
    }
    if (f.vulnerabilities.length > 60) lines.push('- ... ещё ' + (f.vulnerabilities.length - 60) + ' CVE');
    lines.push('');
  }
  if (f.misconfigs.length) {
    lines.push('## Ошибки конфигурации (IaC / Docker)');
    for (const m of f.misconfigs.slice(0, 40)) {
      lines.push('- [' + m.severity + '] `' + m.id + '` `' + m.target + (m.line ? ':' + m.line : '') + '`: ' + m.title + (m.resolution ? ' (решение: ' + m.resolution + ')' : ''));
    }
    lines.push('');
  }
  if (f.secrets.length) {
    lines.push('## Потенциальные секреты (значения скрыты)');
    for (const s of f.secrets.slice(0, 20)) {
      lines.push('- [' + s.severity + '] `' + s.target + (s.line ? ':' + s.line : '') + '`: ' + s.title + ' (' + s.id + ')');
    }
    lines.push('');
  }
  return lines.join('\n');
}

function brokerSummary(parsed, limit) {
  const max = Math.max(5, Number(limit) || 30);
  const p = parsed || {};
  return {
    artifact: p.artifact,
    artifactType: p.artifactType,
    counts: p.counts,
    topVulnerabilities: (p.vulnerabilities || []).slice(0, max).map((v) => ({
      id: v.id, severity: v.severity, pkg: v.pkg, installed: v.installed, fixed: v.fixed, target: v.target, title: v.title,
    })),
    topMisconfigs: (p.misconfigs || []).slice(0, max).map((m) => ({
      id: m.id, severity: m.severity, target: m.target, line: m.line, title: m.title, resolution: m.resolution,
    })),
    secretsDetected: (p.secrets || []).slice(0, 20).map((s) => ({
      id: s.id, severity: s.severity, target: s.target, line: s.line, title: s.title,
    })),
  };
}

module.exports = {
  SEVERITIES,
  SEVERITY_RANK,
  shellLine,
  validateTarget,
  buildArgv,
  parseJson,
  filterFindings,
  toMarkdown,
  brokerSummary,
};
