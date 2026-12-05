'use strict';
// Public GitHub (github.com): READ ONLY for Claude. No write actions exist. The token is optional and only lifts rate limits.
const enc = encodeURIComponent;
const need = (a, ...k) => { for (const x of k) if (a[x] === undefined || a[x] === '') return 'нужен параметр ' + x; return null; };
const repo = (a) => { const m = /^([\w.-]+)\/([\w.-]+)$/.exec(String(a.repo || '')); return m && m[1] !== '.' && m[1] !== '..' && m[2] !== '.' && m[2] !== '..' ? m[1] + '/' + m[2] : ''; };
const cut = (t, n) => { t = String(t == null ? '' : t); return t.length > n ? t.slice(0, n) + '\n…[обрезано, всего ' + t.length + ' символов]' : t; };
const safePath = (p) => String(p || '').split('/').filter((x) => x !== '..' && x !== '.').map(enc).join('/');
const ACTIONS = {
  gh_repo: { policy: 'read', check: (a) => (repo(a) ? null : 'repo: нужен вид owner/name'), req: (a) => ({ method: 'GET', path: '/repos/' + repo(a) }), shape: (j) => ({ name: j.full_name, description: j.description, default_branch: j.default_branch, stars: j.stargazers_count, updated: j.pushed_at, url: j.html_url, archived: j.archived }) },
  gh_tree: { policy: 'read', check: (a) => (repo(a) ? null : 'repo: нужен вид owner/name'), req: (a) => ({ method: 'GET', path: '/repos/' + repo(a) + '/contents/' + safePath(a.path) + (a.ref ? '?ref=' + enc(a.ref) : '') }), shape: (j) => (Array.isArray(j) ? j.map((x) => (x.type === 'dir' ? x.path + '/' : x.path)) : { path: j.path, type: j.type, size: j.size }) },
  gh_file: { policy: 'read', check: (a) => (repo(a) ? need(a, 'path') : 'repo: нужен вид owner/name'), req: (a) => ({ method: 'GET', path: '/repos/' + repo(a) + '/contents/' + safePath(a.path) + (a.ref ? '?ref=' + enc(a.ref) : ''), raw: true, accept: 'application/vnd.github.raw+json' }), shape: (t) => cut(t, 60000) },
  gh_issues: { policy: 'read', check: (a) => (repo(a) ? null : 'repo: нужен вид owner/name'), req: (a) => ({ method: 'GET', path: '/repos/' + repo(a) + '/issues?per_page=30&state=' + enc(a.state || 'open') }), shape: (j) => (j || []).map((i) => ({ number: i.number, title: i.title, state: i.state, pr: !!i.pull_request, author: i.user && i.user.login, url: i.html_url })) },
  gh_releases: { policy: 'read', check: (a) => (repo(a) ? null : 'repo: нужен вид owner/name'), req: (a) => ({ method: 'GET', path: '/repos/' + repo(a) + '/releases?per_page=10' }), shape: (j) => (j || []).map((r) => ({ tag: r.tag_name, name: r.name, date: r.published_at, url: r.html_url })) },
};
function plan(action, args = {}) {
  const A = ACTIONS[action]; if (!A) return { error: 'неизвестное действие ' + action };
  const e = A.check(args); if (e) return { error: e };
  return { action, policy: A.policy, request: A.req(args), summary: action + ' ' + (args.repo || '') };
}
const shape = (action, data, args) => ACTIONS[action].shape(data, args || {});
const isRaw = (action) => !!ACTIONS[action].req({ repo: 'a/b', path: 'x' }).raw;
module.exports = { ACTIONS, plan, shape, isRaw };
