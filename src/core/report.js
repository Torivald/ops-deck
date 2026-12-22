'use strict';
// Incident / diagnostics report generator:
// 3 detail levels (detailed / short / brief), Jira Server/DC REST v2 helpers (user-only),
// Markdown -> Jira Wiki converter, self-contained printable HTML export, and duration parser.

const enc = encodeURIComponent;

const DETAIL_LEVELS = [
  { id: 'detailed', title: 'Подробно', hint: 'Симптомы, таймлайн, метрики/логи, первопричина, действия, рекомендации' },
  { id: 'short', title: 'Кратко', hint: 'Причина, что сделали, итог' },
  { id: 'brief', title: 'Очень кратко и по существу', hint: '2-5 ёмких пунктов для чата или руководства' },
];

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function fmtDate(ms) {
  const d = new Date(Number(ms) || Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function parseDurationMinutes(input) {
  const s = String(input || '').trim().toLowerCase().replace(',', '.');
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Math.max(0, parseInt(s, 10));
  let total = 0;
  let matched = false;
  const hM = /(\d+(?:\.\d+)?)\s*(?:hrs?|h|час[а-яё]*|ч(?![а-яё]))/.exec(s);
  if (hM) { total += Math.round(parseFloat(hM[1]) * 60); matched = true; }
  const mM = /(\d+)\s*(?:mins?|m|мин[а-яё]*|м(?![а-яё]))/.exec(s);
  if (mM) { total += parseInt(mM[1], 10); matched = true; }
  return matched ? Math.max(0, total) : 0;
}

function extractBullets(text, max) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.replace(/^[-*•]\s*/, '').trim();
    if (!l || l.startsWith('#') || l.startsWith('```')) continue;
    out.push(l.slice(0, 220));
    if (out.length >= (max || 5)) break;
  }
  return out;
}

function buildDraft(ctx, level, maskFn) {
  const c = ctx || {};
  const mask = typeof maskFn === 'function' ? maskFn : (x) => String(x == null ? '' : x);
  const lv = ['detailed', 'short', 'brief'].includes(level) ? level : 'detailed';
  const title = String(c.title || (c.host ? ('Инцидент / диагностика: ' + c.host) : 'Отчёт по инциденту')).trim();
  const host = String(c.host || '').trim();
  const when = fmtDate(c.createdAt || Date.now());
  const diag = mask(c.hostDiag || '').trim();
  const cont = mask(c.containerDiag || '').trim();
  const alerts = (Array.isArray(c.alerts) ? c.alerts : []).map((a) => mask(typeof a === 'string' ? a : (a.title || a.name || JSON.stringify(a))));
  const logs = mask(c.logExcerpts || '').trim();
  const ssh = mask(c.sshLogs || '').trim();
  const ai = mask(c.aiSummary || '').trim();
  const actions = mask(c.actionsTaken || '').trim();
  const rootCause = mask(c.rootCause || '').trim();

  if (lv === 'brief') {
    const pts = [];
    pts.push('- Объект: ' + (host || title) + (c.isProd ? ' (prod)' : '') + ', время: ' + when + '.');
    if (alerts.length) pts.push('- Алерты (' + alerts.length + '): ' + alerts.slice(0, 2).join('; ') + '.');
    if (rootCause) pts.push('- Причина: ' + rootCause.split(/\r?\n/)[0].slice(0, 200));
    else if (diag || cont) {
      const top = extractBullets(diag || cont, 2);
      if (top.length) pts.push('- Симптомы: ' + top.join('; '));
    }
    if (actions) pts.push('- Сделано: ' + actions.split(/\r?\n/)[0].slice(0, 200));
    else if (ai) pts.push('- Вывод анализа: ' + extractBullets(ai, 1)[0]);
    if (pts.length < 3) pts.push('- Статус: требуется уточнение или подтверждение после проверки.');
    return pts.slice(0, 5).join('\n');
  }

  if (lv === 'short') {
    const lines = ['# ' + title, ''];
    if (host) lines.push('- Хост: `' + host + '`' + (c.isProd ? ' (`prod`)' : '') + ' · ' + when);
    lines.push('');
    lines.push('## Причина');
    lines.push(rootCause || (alerts.length ? alerts.join('\n') : (extractBullets(diag || cont || logs, 3).map((x) => '- ' + x).join('\n') || 'Уточните первопричину по результатам диагностики.')));
    lines.push('');
    lines.push('## Что сделали');
    lines.push(actions || (ssh ? 'Проверены сессии SSH и собрана диагностика.' : 'Собрана диагностика и проверены логи.'));
    lines.push('');
    lines.push('## Итог');
    lines.push(ai ? extractBullets(ai, 3).map((x) => '- ' + x).join('\n') : 'Сервис проверен; при необходимости приложите рекомендации.');
    return lines.join('\n');
  }

  // detailed
  const lines = ['# ' + title, ''];
  lines.push('## Общие сведения');
  lines.push('- Дата и время: ' + when);
  if (host) lines.push('- Хост: `' + host + '`' + (c.isProd ? ' (`prod`)' : ''));
  if (alerts.length) lines.push('- Активные алерты (' + alerts.length + '): ' + alerts.join('; '));
  lines.push('');

  lines.push('## Симптомы и таймлайн');
  if (alerts.length) {
    for (const a of alerts) lines.push('- Алерт: ' + a);
  }
  if (diag) {
    lines.push('### Диагностика хоста');
    lines.push('```text');
    lines.push(diag.slice(0, 6000));
    lines.push('```');
  }
  if (cont) {
    lines.push('### Диагностика контейнеров');
    lines.push('```text');
    lines.push(cont.slice(0, 6000));
    lines.push('```');
  }
  if (!alerts.length && !diag && !cont) lines.push('- Опишите наблюдаемые симптомы и время начала.');
  lines.push('');

  if (logs) {
    lines.push('## Выдержки из логов');
    lines.push('```text');
    lines.push(logs.slice(0, 6000));
    lines.push('```');
    lines.push('');
  }

  lines.push('## Первопричина');
  lines.push(rootCause || (ai ? ai.slice(0, 3000) : 'Опишите установленную первопричину.'));
  lines.push('');

  lines.push('## Выполненные действия');
  lines.push(actions || 'Перечислите предпринятые шаги по диагностике и восстановлению.');
  if (ssh) {
    lines.push('');
    lines.push('### Фрагменты SSH-журналов (секреты скрыты)');
    lines.push('```text');
    lines.push(ssh.slice(0, 4000));
    lines.push('```');
  }
  lines.push('');

  lines.push('## Рекомендации');
  lines.push('- Укажите меры для предотвращения повторения инцидента.');
  return lines.join('\n');
}

function buildAiPolishPrompt(draftMarkdown, level) {
  const lvInfo = DETAIL_LEVELS.find((x) => x.id === level) || DETAIL_LEVELS[0];
  return [
    'Перепиши и структурируй черновик отчёта по инциденту на русском языке.',
    'Требуемый уровень детализации: «' + lvInfo.title + '» (' + lvInfo.hint + ').',
    'Правила: не выдумывай факты, которых нет в исходных данных; сохраняй конкретные имена хостов, сервисов, контейнеров и ошибки; не раскрывай секреты; ответь только итоговым текстом отчёта в Markdown без вводных фраз.',
    '',
    draftMarkdown,
  ].join('\n');
}

function markdownToJiraWiki(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inCode = false;
  for (const raw of lines) {
    const fm = /^```(\w*)\s*$/.exec(raw.trim());
    if (fm) {
      if (!inCode) {
        inCode = true;
        out.push(fm[1] && fm[1] !== 'text' ? '{code:' + fm[1] + '}' : '{code}');
      } else {
        inCode = false;
        out.push('{code}');
      }
      continue;
    }
    if (inCode) { out.push(raw); continue; }
    let line = raw;
    const hm = /^(#{1,4})\s+(.+)$/.exec(line);
    if (hm) {
      out.push('h' + hm[1].length + '. ' + hm[2].trim());
      continue;
    }
    if (/^\s*-\s+/.test(line)) {
      line = line.replace(/^(\s*)-\s+/, (_, sp) => '*'.repeat(Math.floor(sp.length / 2) + 1) + ' ');
    }
    line = line
      .replace(/`([^`]+)`/g, '{{$1}}')
      .replace(/\*\*([^*]+)\*\*/g, '*$1*');
    out.push(line);
  }
  if (inCode) out.push('{code}');
  return out.join('\n');
}

// User-only Jira Server / Data Center REST API v2 requests (never exposed to AI broker).
const jiraRequests = {
  projects: () => ({ method: 'GET', path: '/project' }),
  issueTypes: () => ({ method: 'GET', path: '/issuetype' }),
  priorities: () => ({ method: 'GET', path: '/priority' }),
  issue: (key) => ({ method: 'GET', path: '/issue/' + enc(String(key || '').trim().toUpperCase()) + '?fields=summary,status,issuetype,priority,project' }),
  addComment: (key, body) => ({
    method: 'POST',
    path: '/issue/' + enc(String(key || '').trim().toUpperCase()) + '/comment',
    body: { body: String(body || '') },
  }),
  createIssue: (opts) => {
    const o = opts || {};
    const projectKey = String(o.projectKey || '').trim().toUpperCase();
    const summary = String(o.summary || '').trim();
    if (!projectKey || !summary) throw new Error('укажите проект и заголовок задачи');
    const fields = {
      project: { key: projectKey },
      summary,
      description: String(o.description || ''),
      issuetype: { name: String(o.issueType || 'Task') },
    };
    if (o.priority) fields.priority = { name: String(o.priority) };
    if (Array.isArray(o.labels) && o.labels.length) fields.labels = o.labels.map(String);
    return { method: 'POST', path: '/issue', body: { fields } };
  },
};

function renderMarkdownAsHtmlBody(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let inCode = false;
  let inList = false;
  let codeBuf = [];
  const closeList = () => { if (inList) { html.push('</ul>'); inList = false; } };
  const inline = (s) => escHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  for (const raw of lines) {
    if (/^```/.test(raw.trim())) {
      closeList();
      if (!inCode) { inCode = true; codeBuf = []; }
      else {
        inCode = false;
        html.push('<details open><summary>Фрагмент вывода (' + codeBuf.length + ' строк)</summary><pre>' + escHtml(codeBuf.join('\n')) + '</pre></details>');
      }
      continue;
    }
    if (inCode) { codeBuf.push(raw); continue; }
    const hm = /^(#{1,4})\s+(.+)$/.exec(raw);
    if (hm) { closeList(); html.push('<h' + hm[1].length + '>' + inline(hm[2]) + '</h' + hm[1].length + '>'); continue; }
    const lm = /^\s*[-*]\s+(.+)$/.exec(raw);
    if (lm) { if (!inList) { html.push('<ul>'); inList = true; } html.push('<li>' + inline(lm[1]) + '</li>'); continue; }
    if (!raw.trim()) { closeList(); continue; }
    closeList();
    html.push('<p>' + inline(raw) + '</p>');
  }
  closeList();
  if (inCode) html.push('<pre>' + escHtml(codeBuf.join('\n')) + '</pre>');
  return html.join('\n');
}

function renderHtmlReport(opts) {
  const o = opts || {};
  const mask = typeof o.maskFn === 'function' ? o.maskFn : (x) => String(x == null ? '' : x);
  const title = String(o.title || 'Отчёт по инциденту');
  const host = String(o.host || '');
  const when = fmtDate(o.createdAt || Date.now());
  const levelInfo = DETAIL_LEVELS.find((x) => x.id === o.level) || DETAIL_LEVELS[0];
  const bodyHtml = renderMarkdownAsHtmlBody(mask(o.markdown || ''));

  return [
    '<!doctype html>',
    '<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>' + escHtml(title) + '</title>',
    '<style>',
    'body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:980px;margin:28px auto;padding:0 20px;color:#1b2028;background:#f8fafc;line-height:1.55}',
    '.card{background:#fff;border:1px solid #d8e0ea;border-radius:10px;padding:24px 28px;box-shadow:0 2px 10px rgba(15,23,42,.05)}',
    '.meta{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px;font-size:13px;color:#475569}',
    '.pill{background:#eef2f6;border:1px solid #cbd5e1;border-radius:999px;padding:2px 10px}',
    '.pill.prod{background:#fee2e2;border-color:#fca5a5;color:#991b1b;font-weight:600}',
    'h1{margin-top:0;font-size:22px;border-bottom:1px solid #e2e8f0;padding-bottom:10px}',
    'h2{font-size:17px;margin:20px 0 8px;color:#0f172a}',
    'h3{font-size:14.5px;margin:14px 0 6px;color:#334155}',
    'code{font-family:ui-monospace,Consolas,monospace;background:#f1f5f9;padding:1px 5px;border-radius:4px;font-size:12.5px}',
    'pre{background:#0f172a;color:#e2e8f0;padding:12px 14px;border-radius:8px;overflow:auto;font-size:12px;line-height:1.45;white-space:pre-wrap;word-break:break-word}',
    'details{margin:10px 0;border:1px solid #e2e8f0;border-radius:8px;padding:8px 12px;background:#f8fafc}',
    'summary{cursor:pointer;font-weight:600;font-size:13px;color:#334155}',
    'footer{margin-top:18px;font-size:12px;color:#64748b;text-align:right}',
    '@media print{body{background:#fff;margin:0;max-width:none}.card{box-shadow:none;border:none;padding:0}pre{background:#f8fafc;color:#111;border:1px solid #cbd5e1}}',
    '</style></head><body><div class="card">',
    '<div class="meta">',
    '<span class="pill">Сформировано: ' + escHtml(when) + '</span>',
    ...(host ? ['<span class="pill">Хост: ' + escHtml(host) + '</span>'] : []),
    ...(o.isProd ? ['<span class="pill prod">prod</span>'] : []),
    '<span class="pill">Детализация: ' + escHtml(levelInfo.title) + '</span>',
    '</div>',
    bodyHtml,
    '<footer>Сформировано в Ops Deck (секреты скрыты)</footer>',
    '</div></body></html>',
  ].join('\n');
}

module.exports = {
  DETAIL_LEVELS,
  parseDurationMinutes,
  buildDraft,
  buildAiPolishPrompt,
  markdownToJiraWiki,
  jiraRequests,
  renderMarkdownAsHtmlBody,
  renderHtmlReport,
};
