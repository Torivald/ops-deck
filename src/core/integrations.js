'use strict';
// Integrations (Jira / GitLab / GitHub): records without secrets, bindings, and the policy for what Claude may do.
// Tokens live only in the OS-encrypted secret store under secretId(). Claude never gets a token: it calls app tools,
// the app checks policy() and talks to the server itself.

const KINDS = {
  gitlab: { title: 'GitLab', tokenRequired: true, defaultUrl: '', test: '/api/v4/user' },
  jira: { title: 'Jira', tokenRequired: true, defaultUrl: '', test: '/rest/api/2/myself' },
  github: { title: 'GitHub', tokenRequired: false, defaultUrl: 'https://github.com', test: '/user' },
};

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-+|-+$/g, '') || 'int';
const secretId = (id) => 'int-' + String(id).replace(/[^a-z0-9._-]/gi, '_');

function normalizeUrl(u, kind) {
  let s = String(u || '').trim() || (KINDS[kind] || {}).defaultUrl || '';
  if (!s) return { error: 'Укажите адрес сервера' };
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let url; try { url = new URL(s); } catch (e) { return { error: 'Неверный адрес: ' + s }; }
  const base = (url.origin + url.pathname).replace(/\/+$/, '');
  return { url: base, insecure: url.protocol === 'http:' };
}

// GitHub is public github.com only (API on api.github.com); enterprise hosts are accepted but marked as such.
function apiBase(i) {
  const u = String(i.url || '').replace(/\/+$/, '');
  if (i.kind === 'gitlab') return u + '/api/v4';
  if (i.kind === 'jira') return u + '/rest/api/2';
  if (i.kind === 'github') return /^https:\/\/(www\.)?github\.com$/i.test(u) ? 'https://api.github.com' : u + '/api/v3';
  return u;
}
function authHeaders(kind, token) {
  if (!token) return {};
  if (kind === 'gitlab') return { 'PRIVATE-TOKEN': token };
  return { Authorization: 'Bearer ' + token };
}
const testPath = (i) => (i.kind === 'github' ? '/user' : i.kind === 'gitlab' ? '/user' : '/myself');

// state.integrations = { [id]: { id, kind, name, url, insecure?, certPem?, certFp?, revoked?, added } }
function addIntegration(state, { kind, name, url }) {
  if (!KINDS[kind]) return { error: 'Неизвестный тип: ' + kind };
  const u = normalizeUrl(url, kind); if (u.error) return u;
  state.integrations = state.integrations || {};
  const nm = String(name || '').trim() || KINDS[kind].title + ' ' + new URL(u.url).host;
  if (Object.values(state.integrations).some((x) => x.name.toLowerCase() === nm.toLowerCase())) return { error: 'Интеграция с именем «' + nm + '» уже есть' };
  let id = kind + '-' + slug(nm), n = 1; while (state.integrations[id]) id = kind + '-' + slug(nm) + '-' + (++n);
  state.integrations[id] = { id, kind, name: nm, url: u.url, insecure: u.insecure || undefined, added: Date.now() };
  return { id, integration: state.integrations[id] };
}
function updateIntegration(state, id, patch) {
  const i = (state.integrations || {})[id]; if (!i) return { error: 'Нет такой интеграции' };
  if (patch.url !== undefined) { const u = normalizeUrl(patch.url, i.kind); if (u.error) return u; if (u.url !== i.url) { delete i.certPem; delete i.certFp; } i.url = u.url; i.insecure = u.insecure || undefined; }
  if (patch.name !== undefined && String(patch.name).trim()) i.name = String(patch.name).trim();
  for (const k of ['certPem', 'certFp', 'revoked']) if (k in patch) { if (patch[k] === undefined || patch[k] === null) delete i[k]; else i[k] = patch[k]; }
  return { integration: i };
}
// Revoke: the token is gone locally, the entry and its bindings stay. Remove: entry, bindings and grants go.
function revokeIntegration(state, id) { return updateIntegration(state, id, { revoked: true }); }
function removeIntegration(state, id) {
  if (!(state.integrations || {})[id]) return { error: 'Нет такой интеграции' };
  delete state.integrations[id];
  const strip = (o) => { if (o && o.integrations) { for (const k of Object.keys(o.integrations)) if (o.integrations[k] === id) delete o.integrations[k]; if (!Object.keys(o.integrations).length) delete o.integrations; } };
  for (const p of Object.values(state.projects || {})) strip(p);
  for (const h of Object.values(state.hosts || {})) strip(h);
  state.ui = state.ui || {}; state.ui.pushGrants = (state.ui.pushGrants || []).filter((g) => g.integration !== id);
  return { ok: true };
}

// Bindings are defaults per kind on a project or a host: obj.integrations = { gitlab: id, jira: id }.
function bind(obj, kind, id) { obj.integrations = obj.integrations || {}; if (id) obj.integrations[kind] = id; else delete obj.integrations[kind]; if (!Object.keys(obj.integrations).length) delete obj.integrations; }
function list(state, kind) { return Object.values(state.integrations || {}).filter((i) => !kind || i.kind === kind).sort((a, b) => a.name.localeCompare(b.name)); }
// -> { id, why } | { choose:[ids] } | { none:true }. A binding wins; a single integration of the kind is used; several → the caller asks once and binds.
function resolve(state, kind, { project, host } = {}) {
  const live = list(state, kind).filter((i) => !i.revoked);
  for (const o of [project, host]) { const id = o && o.integrations && o.integrations[kind]; if (id && (state.integrations || {})[id]) return { id, why: 'bound' }; }
  if (live.length === 1) return { id: live[0].id, why: 'single' };
  if (live.length > 1) return { choose: live.map((i) => i.id) };
  return { none: true };
}

// ---- What Claude may do through the app ----
// allow = no question; ask = the user confirms each time (can be remembered for repo+branch for an hour/day/week/forever);
// deny = never, and there is no override of any kind.
const ACTIONS = {
  docker_mutate: 'ask',     // start/stop/restart/pause of a container on a host (remembered per host + container)
  ansible_check: 'ask',     // ansible check run (remembered per playbook)
  ansible_run: 'ask',       // real ansible run (remembered per playbook + limit, never on prod hosts)
  read: 'allow',            // repository, files, MRs, jobs and logs, pipelines, issues, worklogs
  create_branch: 'allow',   // a NEW branch
  push_new_branch: 'allow', // commits to a branch Claude created in this session
  create_mr: 'allow',
  push_existing: 'ask',     // commits to a branch that already exists
  merge_mr: 'ask',
  pipeline_run: 'ask',      // run, retry, with variables
  pipeline_cancel: 'ask',
  jira_write: 'deny',       // worklogs are published by the user's own button, not by Claude
  runner_admin: 'deny', ci_variables: 'deny', delete_ref: 'deny', force_push: 'deny',
};
const HARD_DENY = new Set(['force_push', 'delete_ref']);

// Detects a force push in any spelling of a git command or refspec. Used before ANY git write on Claude's behalf.
function isForcePush(argsOrText) {
  const t = (Array.isArray(argsOrText) ? argsOrText.join(' ') : String(argsOrText || '')).replace(/["'`]/g, '');
  if (/\bpush\b/i.test(t) && /(^|\s)(--delete|-d)(?=\s|$)/.test(t)) return true; // deleting a remote ref is as destructive as a force push
  if (/(^|\s)(--force(?:-with-lease|-if-includes)?|--mirror|--prune)(=\S*)?(?=\s|$)/i.test(t)) return true;
  if (/(^|\s)-[a-zA-Z]*f[a-zA-Z]*(?=\s|$)/.test(t.replace(/(^|\s)-{2}\S+/g, ' '))) return /\bpush\b/.test(t);
  if (/(^|\s)\+[^\s:]*[:\S]/.test(t.replace(/^.*?\bpush\b/i, ''))) return /\bpush\b/i.test(t);
  if (/(^|\s):[^\s:]+(?=\s|$)/.test(t.replace(/^.*?\bpush\b/i, ''))) return /\bpush\b/i.test(t); // `git push origin :branch` deletes a ref
  return false;
}

const DURATIONS = { hour: 3600e3, day: 864e5, week: 7 * 864e5, forever: 0 };
// What can be remembered. A grant covers exactly one kind of action (a push grant never covers a merge) in one repository and one scope:
// push_existing: the branch; pipeline_run: the ref ('*' for a retry); pipeline_cancel: '*'; merge_mr: 'mr!<iid>' (one merge request).
const REMEMBERABLE = new Set(['push_existing', 'pipeline_run', 'pipeline_cancel', 'merge_mr', 'docker_mutate', 'ansible_check', 'ansible_run']);
function grantFor(integration, repo, branch, duration, now = Date.now(), action = 'push_existing') {
  if (!(duration in DURATIONS)) throw new Error('duration: hour|day|week|forever');
  if (!REMEMBERABLE.has(action)) throw new Error('this action cannot be remembered: ' + action);
  return { integration, action, repo: String(repo).toLowerCase(), branch: String(branch), expires: DURATIONS[duration] ? now + DURATIONS[duration] : 0, created: now };
}
const liveGrants = (grants, now = Date.now()) => (grants || []).filter((g) => !g.expires || g.expires > now);

// action: key of ACTIONS; ctx: { integration, repo, branch, args, grants, now }
function policy(action, ctx = {}) {
  if (action === 'push_existing' || action === 'push_new_branch' || action === 'force_push') { if (ctx.args && isForcePush(ctx.args)) return { verdict: 'deny', reason: 'force-push запрещён без исключений' }; }
  if (HARD_DENY.has(action)) return { verdict: 'deny', reason: action === 'force_push' ? 'force-push запрещён без исключений' : 'удаление веток и тегов для Claude запрещено' };
  const base = ACTIONS[action]; if (!base) return { verdict: 'deny', reason: 'неизвестное действие' };
  if (base === 'ask' && REMEMBERABLE.has(action)) {
    const g = liveGrants(ctx.grants, ctx.now).find((x) => x.integration === ctx.integration && (x.action || 'push_existing') === action && x.repo === String(ctx.repo || '').toLowerCase() && x.branch === String(ctx.branch || ''));
    if (g) return { verdict: 'allow', reason: 'разрешено ранее', grant: g };
  }
  return { verdict: base, reason: base === 'deny' ? 'для Claude недоступно, только вручную' : undefined };
}

module.exports = { REMEMBERABLE, KINDS, ACTIONS, DURATIONS, secretId, normalizeUrl, apiBase, authHeaders, testPath, addIntegration, updateIntegration, revokeIntegration, removeIntegration, bind, list, resolve, isForcePush, grantFor, liveGrants, policy };
