'use strict';
// GitLab actions Claude may request through the app. A fixed whitelist (no raw API passthrough): every action maps to one
// request, one policy class (see integrations.policy) and a compact result. The app executes it with the user's token.

const enc = encodeURIComponent;
const pid = (p) => enc(String(p || '').replace(/^\/+|\/+$/g, ''));
const qs = (o) => { const e = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''); return e.length ? '?' + e.map(([k, v]) => enc(k) + '=' + enc(v)).join('&') : ''; };
const need = (args, ...keys) => { for (const k of keys) if (args[k] === undefined || args[k] === '') return 'нужен параметр ' + k; return null; };

// Each: { policy, req(args) -> {method, path, body?}, shape(json, args) -> any, check?(args) -> error }
const ACTIONS = {
  gl_projects: { policy: 'read', req: (a) => ({ method: 'GET', path: '/projects' + qs({ search: a.q, membership: 'true', simple: 'true', per_page: 20, order_by: 'last_activity_at' }) }), shape: (j) => (j || []).map((p) => ({ id: p.id, path: p.path_with_namespace, default_branch: p.default_branch, url: p.web_url })) },
  gl_tree: { policy: 'read', check: (a) => need(a, 'project'), req: (a) => ({ method: 'GET', path: `/projects/${pid(a.project)}/repository/tree` + qs({ path: a.path, ref: a.ref, per_page: 100 }) }), shape: (j) => (j || []).map((x) => (x.type === 'tree' ? x.path + '/' : x.path)) },
  gl_file: { policy: 'read', check: (a) => need(a, 'project', 'path'), req: (a) => ({ method: 'GET', path: `/projects/${pid(a.project)}/repository/files/${enc(a.path)}/raw` + qs({ ref: a.ref || 'HEAD' }), raw: true }), shape: (t) => cut(t, 60000) },
  gl_branches: { policy: 'read', check: (a) => need(a, 'project'), req: (a) => ({ method: 'GET', path: `/projects/${pid(a.project)}/repository/branches` + qs({ search: a.search, per_page: 50 }) }), shape: (j) => (j || []).map((b) => ({ name: b.name, protected: b.protected, default: b.default, commit: b.commit && b.commit.short_id })) },
  gl_mrs: { policy: 'read', check: (a) => need(a, 'project'), req: (a) => ({ method: 'GET', path: `/projects/${pid(a.project)}/merge_requests` + qs({ state: a.state || 'opened', per_page: 30 }) }), shape: (j) => (j || []).map(mrShort) },
  gl_mr: { policy: 'read', check: (a) => need(a, 'project', 'iid'), req: (a) => ({ method: 'GET', path: `/projects/${pid(a.project)}/merge_requests/${enc(a.iid)}` }), shape: (j) => ({ ...mrShort(j), description: cut(j.description || '', 4000), has_conflicts: j.has_conflicts, pipeline: j.head_pipeline && { id: j.head_pipeline.id, status: j.head_pipeline.status } }) },
  gl_pipelines: { policy: 'read', check: (a) => need(a, 'project'), req: (a) => ({ method: 'GET', path: `/projects/${pid(a.project)}/pipelines` + qs({ ref: a.ref, status: a.status, per_page: 20 }) }), shape: (j) => (j || []).map((p) => ({ id: p.id, status: p.status, ref: p.ref, created: p.created_at, url: p.web_url })) },
  gl_jobs: { policy: 'read', check: (a) => need(a, 'project', 'pipeline'), req: (a) => ({ method: 'GET', path: `/projects/${pid(a.project)}/pipelines/${enc(a.pipeline)}/jobs` + qs({ per_page: 100 }) }), shape: (j) => (j || []).map((x) => ({ id: x.id, name: x.name, stage: x.stage, status: x.status, duration: x.duration && Math.round(x.duration), runner: x.runner && x.runner.description })) },
  gl_job_log: { policy: 'read', check: (a) => need(a, 'project', 'job'), req: (a) => ({ method: 'GET', path: `/projects/${pid(a.project)}/jobs/${enc(a.job)}/trace`, raw: true }), shape: (t, a) => tail(stripAnsi(t), Number(a.max_chars) || 20000) },
  gl_create_branch: { policy: 'create_branch', check: (a) => need(a, 'project', 'branch', 'ref'), req: (a) => ({ method: 'POST', path: `/projects/${pid(a.project)}/repository/branches` + qs({ branch: a.branch, ref: a.ref }) }), shape: (j) => ({ branch: j.name, commit: j.commit && j.commit.short_id }) },
  // The commit message is always confirmed (and may be edited) by the user in the app. The app decides push_new_branch vs push_existing
  // by whether the branch exists and was created by Claude in this session.
  gl_commit: { policy: 'push_new_branch', commit: true, check: (a) => need(a, 'project', 'branch', 'actions'), req: (a) => ({ method: 'POST', path: `/projects/${pid(a.project)}/repository/commits`, body: { branch: a.branch, commit_message: a.message, actions: (a.actions || []).map((x) => ({ action: x.action, file_path: x.file_path, content: x.content, previous_path: x.previous_path })) } }), shape: (j) => ({ commit: j.short_id, title: j.title, url: j.web_url }) },
  gl_create_mr: { policy: 'create_mr', check: (a) => need(a, 'project', 'source', 'title'), req: (a) => ({ method: 'POST', path: `/projects/${pid(a.project)}/merge_requests`, body: { source_branch: a.source, target_branch: a.target, title: a.title, description: a.description || '', remove_source_branch: false, squash: false } }), shape: (j) => mrShort(j) },
  gl_merge_mr: { policy: 'merge_mr', check: (a) => need(a, 'project', 'iid'), req: (a) => ({ method: 'PUT', path: `/projects/${pid(a.project)}/merge_requests/${enc(a.iid)}/merge`, body: {} }), shape: (j) => mrShort(j) },
  gl_pipeline_run: { policy: 'pipeline_run', check: (a) => need(a, 'project', 'ref'), req: (a) => ({ method: 'POST', path: `/projects/${pid(a.project)}/pipeline`, body: { ref: a.ref, variables: Object.entries(a.variables || {}).map(([key, value]) => ({ key, value: String(value) })) } }), shape: (j) => ({ id: j.id, status: j.status, url: j.web_url }) },
  gl_pipeline_retry: { policy: 'pipeline_run', check: (a) => need(a, 'project', 'pipeline'), req: (a) => ({ method: 'POST', path: `/projects/${pid(a.project)}/pipelines/${enc(a.pipeline)}/retry`, body: {} }), shape: (j) => ({ id: j.id, status: j.status }) },
  gl_pipeline_cancel: { policy: 'pipeline_cancel', check: (a) => need(a, 'project', 'pipeline'), req: (a) => ({ method: 'POST', path: `/projects/${pid(a.project)}/pipelines/${enc(a.pipeline)}/cancel`, body: {} }), shape: (j) => ({ id: j.id, status: j.status }) },
};

// Actions only the user can trigger from the app's own GitLab panel. They are NOT reachable through ACTIONS, so Claude cannot call them.
const USER_ACTIONS = {
  gl_runners: { req: (a) => ({ method: 'GET', path: a.project ? `/projects/${pid(a.project)}/runners` + qs({ per_page: 100 }) : '/runners/all' + qs({ per_page: 100 }) }), shape: (j) => (j || []).map((r) => ({ id: r.id, name: r.description || r.name, status: r.status, online: r.online, paused: r.paused === true || r.active === false, tags: r.tag_list, type: r.runner_type, version: r.version })) },
  // the user's own push events (for the worklog summary); Claude has no access
  gl_events: { req: (a) => ({ method: 'GET', path: '/events' + qs({ action: 'pushed', after: a.after, before: a.before, per_page: 100 }) }), shape: (j) => (j || []).map((e) => ({ title: e.push_data && e.push_data.commit_title, ref: e.push_data && e.push_data.ref, project: e.project_id, at: e.created_at })) },
  gl_runner_set: { req: (a) => ({ method: 'PUT', path: `/runners/${enc(a.id)}`, body: { paused: !!a.paused } }), shape: (j) => ({ id: j.id, paused: j.paused === true || j.active === false }) },
  gl_mr_changes: { req: (a) => ({ method: 'GET', path: `/projects/${pid(a.project)}/merge_requests/${enc(a.iid)}/changes` }), shape: (j) => ({ ...mrShort(j), description: cut(j.description || '', 4000), changes: (j.changes || []).map((c) => ({ old_path: c.old_path, new_path: c.new_path, new_file: !!c.new_file, deleted_file: !!c.deleted_file, renamed_file: !!c.renamed_file, diff: cut(c.diff || '', 25000) })) }) },
};
// Same as plan(), plus USER_ACTIONS and without policy: the user acts directly.
function userPlan(action, args = {}) {
  const U = USER_ACTIONS[action];
  if (U) {
    if (action === 'gl_runner_set' && args.id === undefined) return { error: 'нужен параметр id' };
    if (action === 'gl_mr_changes') { const e = need(args, 'project', 'iid'); if (e) return { error: e }; }
    return { action, request: U.req(args), summary: action };
  }
  return plan(action, args);
}
const userShape = (action, json, args) => (USER_ACTIONS[action] ? USER_ACTIONS[action].shape(json, args || {}) : shape(action, json, args));

function mrShort(m) { return { iid: m.iid, title: m.title, state: m.state, source: m.source_branch, target: m.target_branch, author: m.author && m.author.username, url: m.web_url, merge_status: m.detailed_merge_status || m.merge_status }; }
function cut(t, n) { t = String(t == null ? '' : t); return t.length > n ? t.slice(0, n) + '\n…[обрезано, всего ' + t.length + ' символов]' : t; }
function tail(t, n) { t = String(t || ''); return t.length > n ? '…[показан конец лога, всего ' + t.length + ' символов]\n' + t.slice(-n) : t; }
function stripAnsi(t) { return String(t).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r(?!\n)/g, '\n'); }

// -> { error } | { action, policy, commit, request, summary }
function plan(action, args = {}) {
  const A = ACTIONS[action]; if (!A) return { error: 'неизвестное действие ' + action };
  const e = A.check && A.check(args); if (e) return { error: e };
  if (action === 'gl_commit') {
    if (!Array.isArray(args.actions) || !args.actions.length) return { error: 'actions: нужен хотя бы один файл' };
    for (const x of args.actions) if (!['create', 'update', 'delete', 'move', 'chmod'].includes(x.action) || !x.file_path) return { error: 'actions: у каждого нужны action и file_path' };
  }
  return { action, policy: A.policy, commit: !!A.commit, request: A.req(args), summary: describe(action, args) };
}
function describe(action, a) {
  const p = a.project || '';
  return ({
    gl_commit: `Коммит в ${p}, ветка ${a.branch}: ${(a.actions || []).map((x) => x.action + ' ' + x.file_path).join(', ')}`,
    gl_create_branch: `Новая ветка ${a.branch} от ${a.ref} в ${p}`,
    gl_create_mr: `Merge request в ${p}: ${a.source} → ${a.target || 'ветка по умолчанию'}, «${a.title}»`,
    gl_merge_mr: `Слить MR !${a.iid} в ${p}`,
    gl_pipeline_run: `Запустить пайплайн в ${p} на ${a.ref}` + (a.variables && Object.keys(a.variables).length ? ' с переменными: ' + Object.entries(a.variables).map(([k, v]) => k + '=' + v).join(', ') : ''),
    gl_pipeline_retry: `Повторить пайплайн ${a.pipeline} в ${p}`,
    gl_pipeline_cancel: `Остановить пайплайн ${a.pipeline} в ${p}`,
  })[action] || action + ' ' + p;
}
const shape = (action, json, args) => ACTIONS[action].shape(json, args || {});
const isRaw = (action) => !!ACTIONS[action].req({}).raw;

module.exports = { ACTIONS, USER_ACTIONS, userPlan, userShape, plan, shape, isRaw, stripAnsi, describe };
