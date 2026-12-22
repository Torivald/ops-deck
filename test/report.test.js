'use strict';
const test = require('node:test');
const assert = require('node:assert');
const RPT = require('../src/core/report');
const HD = require('../src/core/hostdiag');
const JR = require('../src/core/jira');

test('file preview formats Markdown and escapes embedded HTML', () => {
  const html = RPT.renderMarkdownAsHtmlBody('# Notes\n- **item**\n<img src=x>\n```\n<script>\n```');
  assert.match(html, /<h1>Notes<\/h1>/);
  assert.match(html, /<strong>item<\/strong>/);
  assert.doesNotMatch(html, /<(img|script)/i);
  assert.match(html, /&lt;script&gt;/);
});

test('report: parseDurationMinutes handles minutes, hours, and Russian units', () => {
  assert.strictEqual(RPT.parseDurationMinutes('45'), 45);
  assert.strictEqual(RPT.parseDurationMinutes('30m'), 30);
  assert.strictEqual(RPT.parseDurationMinutes('1h 15m'), 75);
  assert.strictEqual(RPT.parseDurationMinutes('1.5h'), 90);
  assert.strictEqual(RPT.parseDurationMinutes('2ч 20м'), 140);
  assert.strictEqual(RPT.parseDurationMinutes('bad'), 0);
});

test('report: buildDraft produces 3 detail levels and masks secrets', () => {
  const ctx = {
    title: 'Падение API',
    host: 'app-prod-01',
    isProd: true,
    createdAt: Date.UTC(2026, 5, 1, 10, 0, 0),
    hostDiag: 'Disk /var 96%\nDB_PASSWORD=topsecretpass',
    alerts: ['HighDiskUsage (>95%)'],
    logExcerpts: 'ERROR Out of disk space token=Bearer abcdef123456',
    rootCause: 'Логи переполнили раздел /var',
    actionsTaken: 'Очищены старые архивы и настроена ротация',
  };

  const det = RPT.buildDraft(ctx, 'detailed', HD.maskText);
  assert.ok(det.includes('## Симптомы и таймлайн'));
  assert.ok(det.includes('## Первопричина'));
  assert.ok(det.includes('## Рекомендации'));
  assert.ok(!det.includes('topsecretpass'));
  assert.ok(!det.includes('abcdef123456'));

  const sh = RPT.buildDraft(ctx, 'short', HD.maskText);
  assert.ok(sh.includes('## Причина'));
  assert.ok(sh.includes('## Что сделали'));
  assert.ok(sh.includes('## Итог'));

  const br = RPT.buildDraft(ctx, 'brief', HD.maskText);
  const lines = br.split('\n').filter(Boolean);
  assert.ok(lines.length >= 2 && lines.length <= 5);
  assert.ok(br.includes('app-prod-01'));
});

test('report: markdownToJiraWiki, jiraRequests (user-only) and renderHtmlReport', () => {
  const md = '# Заголовок\n## Причина\n- **Ошибка** в `nginx.conf`\n```bash\nnginx -t\n```';
  const wiki = RPT.markdownToJiraWiki(md);
  assert.ok(wiki.includes('h1. Заголовок'));
  assert.ok(wiki.includes('h2. Причина'));
  assert.ok(wiki.includes('* *Ошибка* в {{nginx.conf}}'));
  assert.ok(wiki.includes('{code:bash}\nnginx -t\n{code}'));

  const cm = RPT.jiraRequests.addComment('ops-42', wiki);
  assert.strictEqual(cm.method, 'POST');
  assert.strictEqual(cm.path, '/issue/OPS-42/comment');

  const cr = RPT.jiraRequests.createIssue({ projectKey: 'ops', issueType: 'Incident', priority: 'High', summary: 'Outage', description: wiki });
  assert.strictEqual(cr.method, 'POST');
  assert.strictEqual(cr.body.fields.project.key, 'OPS');
  assert.strictEqual(cr.body.fields.issuetype.name, 'Incident');
  // Ensure AI broker jira.js stays strictly read-only
  assert.strictEqual(JR.ACTIONS.jira_add_comment, undefined);
  assert.strictEqual(JR.ACTIONS.jira_create_issue, undefined);

  const html = RPT.renderHtmlReport({ title: '<script>x</script> Отчёт', host: 'app-01', isProd: true, level: 'detailed', markdown: md + '\nDB_PASSWORD=hide_me', maskFn: HD.maskText });
  assert.ok(html.includes('<!doctype html>'));
  assert.ok(!html.includes('<script>x</script>'));
  assert.ok(!html.includes('hide_me'));
  assert.ok(html.includes('<details open>'));
});
