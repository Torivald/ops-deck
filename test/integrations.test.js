'use strict';
const test = require('node:test');
const assert = require('node:assert');
const I = require('../src/core/integrations');

test('integrations: add, urls, duplicate names, api bases', () => {
  const s = {};
  const a = I.addIntegration(s, { kind: 'gitlab', name: 'GitLab prod', url: 'gitlab.corp.ru/' });
  assert.strictEqual(a.integration.url, 'https://gitlab.corp.ru');
  assert.strictEqual(I.apiBase(a.integration), 'https://gitlab.corp.ru/api/v4');
  assert.ok(I.addIntegration(s, { kind: 'gitlab', name: 'gitlab PROD', url: 'x.ru' }).error);
  const j = I.addIntegration(s, { kind: 'jira', name: 'Jira', url: 'http://jira.corp.ru/jira' });
  assert.strictEqual(j.integration.insecure, true);
  assert.strictEqual(I.apiBase(j.integration), 'http://jira.corp.ru/jira/rest/api/2');
  const g = I.addIntegration(s, { kind: 'github', name: 'GitHub', url: '' });
  assert.strictEqual(I.apiBase(g.integration), 'https://api.github.com');
  assert.ok(I.addIntegration(s, { kind: 'jira', name: 'Bad', url: '' }).error);
  assert.deepStrictEqual(I.authHeaders('gitlab', 't'), { 'PRIVATE-TOKEN': 't' });
  assert.deepStrictEqual(I.authHeaders('jira', 't'), { Authorization: 'Bearer t' });
});

test('integrations: revoke keeps bindings, remove clears them and grants', () => {
  const s = { projects: { p: { name: 'p' } }, hosts: { h: {} }, ui: {} };
  const id = I.addIntegration(s, { kind: 'gitlab', name: 'A', url: 'a.ru' }).id;
  I.bind(s.projects.p, 'gitlab', id); I.bind(s.hosts.h, 'gitlab', id);
  s.ui.pushGrants = [I.grantFor(id, 'g/r', 'main', 'day')];
  I.revokeIntegration(s, id);
  assert.strictEqual(s.integrations[id].revoked, true);
  assert.strictEqual(s.projects.p.integrations.gitlab, id);
  I.removeIntegration(s, id);
  assert.strictEqual(s.projects.p.integrations, undefined);
  assert.strictEqual(s.hosts.h.integrations, undefined);
  assert.strictEqual(s.ui.pushGrants.length, 0);
});

test('integrations: resolve by binding, single, several', () => {
  const s = {};
  const a = I.addIntegration(s, { kind: 'jira', name: 'A', url: 'a.ru' }).id;
  assert.deepStrictEqual(I.resolve(s, 'jira'), { id: a, why: 'single' });
  const b = I.addIntegration(s, { kind: 'jira', name: 'B', url: 'b.ru' }).id;
  assert.deepStrictEqual(I.resolve(s, 'jira').choose.sort(), [a, b].sort());
  const proj = {}; I.bind(proj, 'jira', b);
  assert.deepStrictEqual(I.resolve(s, 'jira', { project: proj }), { id: b, why: 'bound' });
  assert.deepStrictEqual(I.resolve(s, 'gitlab'), { none: true });
  I.revokeIntegration(s, a); I.revokeIntegration(s, b);
  assert.deepStrictEqual(I.resolve(s, 'jira'), { none: true });
});

// Any --force*/--mirror in the text counts, even outside `push`: over-blocking is the safe direction.
test('policy: force push is denied in every spelling and nothing overrides it', () => {
  const forced = ['git push --force origin main', 'git push -f origin main', 'git push origin +main', 'git push origin +HEAD:main', 'git push --force-with-lease', 'git push -uf origin x', 'git push origin :main', 'git push --mirror', 'git push --force-if-includes origin a'];
  for (const c of forced) assert.strictEqual(I.isForcePush(c), true, c);
  for (const c of ['git push origin main', 'git push -u origin feature/x', 'git commit -m "fix: c++ x"']) assert.strictEqual(I.isForcePush(c), false, c);
  const grant = I.grantFor('i', 'g/r', 'main', 'forever');
  for (const action of ['push_existing', 'push_new_branch', 'force_push']) {
    assert.strictEqual(I.policy(action, { integration: 'i', repo: 'g/r', branch: 'main', args: 'git push --force origin main', grants: [grant] }).verdict, 'deny');
  }
  assert.strictEqual(I.policy('force_push', { grants: [grant] }).verdict, 'deny');
  assert.strictEqual(I.policy('delete_ref').verdict, 'deny');
});

test('policy: read and MR free, existing branch and merge ask, remembered per repo+branch with expiry', () => {
  assert.strictEqual(I.policy('read').verdict, 'allow');
  assert.strictEqual(I.policy('create_mr').verdict, 'allow');
  assert.strictEqual(I.policy('create_branch').verdict, 'allow');
  assert.strictEqual(I.policy('push_existing', { integration: 'i', repo: 'g/r', branch: 'main', grants: [] }).verdict, 'ask');
  assert.strictEqual(I.policy('merge_mr', { grants: [] }).verdict, 'ask');
  assert.strictEqual(I.policy('pipeline_run').verdict, 'ask');
  assert.strictEqual(I.policy('jira_write').verdict, 'deny');
  const now = 1e12;
  const g = I.grantFor('i', 'G/R', 'main', 'hour', now);
  const ctx = { integration: 'i', repo: 'g/r', branch: 'main', grants: [g] };
  assert.strictEqual(I.policy('push_existing', { ...ctx, now: now + 1000 }).verdict, 'allow');
  assert.strictEqual(I.policy('push_existing', { ...ctx, now: now + 3600e3 + 1 }).verdict, 'ask');
  assert.strictEqual(I.policy('push_existing', { ...ctx, branch: 'other', now: now + 1000 }).verdict, 'ask');
  assert.strictEqual(I.policy('merge_mr', { ...ctx, now: now + 1000 }).verdict, 'ask'); // a push grant never covers a merge
  // other actions are remembered the same way, one kind at a time
  const pg = I.grantFor('i', 'g/r', 'main', 'day', now, 'pipeline_run');
  assert.strictEqual(I.policy('pipeline_run', { integration: 'i', repo: 'g/r', branch: 'main', grants: [pg], now: now + 1 }).verdict, 'allow');
  assert.strictEqual(I.policy('pipeline_run', { integration: 'i', repo: 'g/r', branch: 'dev', grants: [pg], now: now + 1 }).verdict, 'ask');
  assert.strictEqual(I.policy('push_existing', { integration: 'i', repo: 'g/r', branch: 'main', grants: [pg], now: now + 1 }).verdict, 'ask');
  const mg = I.grantFor('i', 'g/r', 'mr!7', 'hour', now, 'merge_mr');
  assert.strictEqual(I.policy('merge_mr', { integration: 'i', repo: 'g/r', branch: 'mr!7', grants: [mg], now: now + 1 }).verdict, 'allow');
  assert.strictEqual(I.policy('merge_mr', { integration: 'i', repo: 'g/r', branch: 'mr!8', grants: [mg], now: now + 1 }).verdict, 'ask');
  assert.strictEqual(I.policy('merge_mr', { integration: 'i', repo: 'g/r', branch: 'mr!7', grants: [I.grantFor('i', 'g/r', '*', 'day', now, 'merge_mr')], now: now + 1 }).verdict, 'ask'); // a wildcard never covers merges
  const cg = I.grantFor('i', 'g/r', '*', 'day', now, 'pipeline_cancel');
  assert.strictEqual(I.policy('pipeline_cancel', { integration: 'i', repo: 'g/r', branch: '*', grants: [cg], now: now + 1 }).verdict, 'allow');
  assert.throws(() => I.grantFor('i', 'r', 'b', 'day', now, 'jira_write'));
  assert.strictEqual(I.policy('force_push', { grants: [pg, mg, cg] }).verdict, 'deny');
  assert.strictEqual(I.grantFor('i', 'r', 'b', 'forever').expires, 0);
  assert.throws(() => I.grantFor('i', 'r', 'b', 'year'));
});

test('docker/ansible actions are remembered per scope and never cover other kinds', () => {
  const IGm = require('../src/core/integrations.js');
  for (const a of ['docker_mutate', 'ansible_check', 'ansible_run']) assert.ok(IGm.REMEMBERABLE.has(a));
  const g = IGm.grantFor('docker', 'h1', 'web-1', 'hour', 1000, 'docker_mutate');
  assert.strictEqual(IGm.policy('docker_mutate', { integration: 'docker', repo: 'h1', branch: 'web-1', grants: [g], now: 2000 }).verdict, 'allow');
  assert.strictEqual(IGm.policy('docker_mutate', { integration: 'docker', repo: 'h1', branch: 'db-1', grants: [g], now: 2000 }).verdict, 'ask');
  assert.strictEqual(IGm.policy('ansible_run', { integration: 'docker', repo: 'h1', branch: 'web-1', grants: [g], now: 2000 }).verdict, 'ask');
});

test('isForcePush: quoted, delete and short flags are caught', () => {
  const { isForcePush: f } = require('../src/core/integrations.js');
  for (const c of ['git push origin --delete main', 'git push origin -d main', 'git push --delete origin x', 'git push "--force"', "git push origin '+main'", 'git push -uf origin x', 'git push origin :main', 'git push origin +HEAD:main']) assert.ok(f(c), c);
  for (const c of ['git push origin main', 'git push -u origin feature/x', 'git push origin HEAD', 'git status']) assert.ok(!f(c), c);
});
