'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../src/core/gitlab');
const I = require('../src/core/integrations');

test('gitlab: requests are built from a whitelist with encoded paths', () => {
  const p = G.plan('gl_file', { project: 'grp/sub/repo', path: 'ci/.gitlab-ci.yml', ref: 'main' });
  assert.strictEqual(p.request.path, '/projects/grp%2Fsub%2Frepo/repository/files/ci%2F.gitlab-ci.yml/raw?ref=main');
  assert.strictEqual(p.policy, 'read');
  assert.ok(G.plan('gl_file', { project: 'a/b' }).error);
  assert.ok(G.plan('rm_rf', {}).error);
  assert.strictEqual(G.plan('gl_pipeline_run', { project: 'a/b', ref: 'main', variables: { ENV: 'prod' } }).request.body.variables[0].key, 'ENV');
});

test('gitlab: every action maps to a known policy class and none can force-push or delete refs', () => {
  for (const [name, a] of Object.entries(G.ACTIONS)) {
    assert.ok(I.ACTIONS[a.policy], name + ' → ' + a.policy);
    assert.ok(!['force_push', 'delete_ref', 'runner_admin', 'ci_variables', 'jira_write'].includes(a.policy), name);
  }
  assert.ok(!Object.keys(G.ACTIONS).some((n) => /force|delete|runner|variable/.test(n)));
  assert.strictEqual(G.ACTIONS.gl_merge_mr.policy, 'merge_mr');
  assert.strictEqual(G.ACTIONS.gl_commit.commit, true);
});

test('gitlab: commit validation and summary', () => {
  assert.ok(G.plan('gl_commit', { project: 'a/b', branch: 'x', actions: [] }).error);
  assert.ok(G.plan('gl_commit', { project: 'a/b', branch: 'x', actions: [{ action: 'rewrite', file_path: 'f' }] }).error);
  const p = G.plan('gl_commit', { project: 'a/b', branch: 'x', message: 'm', actions: [{ action: 'update', file_path: 'f.yml', content: 'a' }] });
  assert.strictEqual(p.request.method, 'POST');
  assert.match(p.summary, /update f\.yml/);
});

test('gitlab: shaping, log tail and ansi stripping', () => {
  assert.deepStrictEqual(G.shape('gl_tree', [{ type: 'tree', path: 'src' }, { type: 'blob', path: 'a.md' }]), ['src/', 'a.md']);
  const log = G.shape('gl_job_log', '\x1b[0;32mok\x1b[0m\n' + 'x'.repeat(30000), { max_chars: 100 });
  assert.ok(log.length < 200 && log.startsWith('…'));
  assert.strictEqual(G.stripAnsi('\x1b[31mred\x1b[0m'), 'red');
  assert.strictEqual(G.shape('gl_mrs', [{ iid: 3, title: 't', state: 'opened', source_branch: 's', target_branch: 'm', author: { username: 'u' }, web_url: 'w' }])[0].author, 'u');
});

test('gitlab: runner management exists only for the user, never for Claude', () => {
  assert.ok(!G.ACTIONS.gl_runners && !G.ACTIONS.gl_runner_set);
  assert.ok(G.plan('gl_runner_set', { id: 1 }).error); // Claude's plan() does not know it
  assert.strictEqual(G.userPlan('gl_runner_set', { id: 5, paused: true }).request.body.paused, true);
  assert.strictEqual(G.userPlan('gl_runners', {}).request.path.startsWith('/runners/all'), true);
  assert.strictEqual(G.userPlan('gl_runners', { project: 'a/b' }).request.path.startsWith('/projects/a%2Fb/runners'), true);
  assert.deepStrictEqual(G.userShape('gl_runner_set', { id: 5, active: false }), { id: 5, paused: true });
});
