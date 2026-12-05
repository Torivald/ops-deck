'use strict';
// Jira actions Claude may request: READ ONLY. Writing worklogs, comments and transitions is not in this table on purpose;
// worklogs are published by the user's own button (workday.js). Executed by the app with the user's token.
const enc = encodeURIComponent;
const need = (a, ...k) => { for (const x of k) if (a[x] === undefined || a[x] === '') return 'нужен параметр ' + x; return null; };
const cut = (t, n) => { t = String(t == null ? '' : t); return t.length > n ? t.slice(0, n) + '…[обрезано]' : t; };
const issueShort = (i) => ({ key: i.key, summary: i.fields && i.fields.summary, status: i.fields && i.fields.status && i.fields.status.name, type: i.fields && i.fields.issuetype && i.fields.issuetype.name, assignee: i.fields && i.fields.assignee && (i.fields.assignee.name || i.fields.assignee.displayName), updated: i.fields && i.fields.updated });

const ACTIONS = {
  jira_issue: { policy: 'read', check: (a) => need(a, 'key'), req: (a) => ({ method: 'GET', path: '/issue/' + enc(a.key) + '?fields=summary,status,issuetype,assignee,reporter,description,updated,created,priority,labels,parent,issuelinks' }),
    shape: (j) => ({ ...issueShort(j), reporter: j.fields.reporter && (j.fields.reporter.name || j.fields.reporter.displayName), priority: j.fields.priority && j.fields.priority.name, labels: j.fields.labels, parent: j.fields.parent && j.fields.parent.key, description: cut(j.fields.description, 6000) }) },
  jira_comments: { policy: 'read', check: (a) => need(a, 'key'), req: (a) => ({ method: 'GET', path: '/issue/' + enc(a.key) + '/comment?maxResults=30&orderBy=-created' }), shape: (j) => ((j && j.comments) || []).map((c) => ({ author: c.author && (c.author.name || c.author.displayName), created: c.created, body: cut(c.body, 2000) })) },
  jira_search: { policy: 'read', check: (a) => need(a, 'jql'), req: (a) => ({ method: 'GET', path: '/search?maxResults=' + Math.min(Number(a.max) || 30, 50) + '&fields=summary,status,issuetype,assignee,updated&jql=' + enc(a.jql) }), shape: (j) => ({ total: j.total, issues: ((j && j.issues) || []).map(issueShort) }) },
};
function plan(action, args = {}) {
  const A = ACTIONS[action]; if (!A) return { error: 'неизвестное действие ' + action };
  const e = A.check(args); if (e) return { error: e };
  return { action, policy: A.policy, request: A.req(args), summary: action + ' ' + (args.key || args.jql || '') };
}
const shape = (action, json, args) => ACTIONS[action].shape(json, args || {});
module.exports = { ACTIONS, plan, shape, isRaw: () => false };
