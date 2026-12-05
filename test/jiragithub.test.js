'use strict';
const test = require('node:test');
const assert = require('node:assert');
const J = require('../src/core/jira');
const H = require('../src/core/github');
const G = require('../src/core/gitlab');
const I = require('../src/core/integrations');

test('jira and github tables for Claude contain read actions only', () => {
  for (const M of [J, H]) for (const [n, a] of Object.entries(M.ACTIONS)) { assert.strictEqual(a.policy, 'read', n); assert.ok(I.ACTIONS[a.policy]); assert.strictEqual(a.req({ repo: 'a/b', path: 'p', key: 'K-1', jql: 'x' }).method, 'GET', n); }
  assert.ok(!Object.keys(J.ACTIONS).some((n) => /worklog|comment_add|transition|create|update|delete/.test(n)));
});

test('jira: requests and shaping', () => {
  assert.match(J.plan('jira_search', { jql: 'project = SCUNI AND status = Open' }).request.path, /jql=project%20%3D%20SCUNI/);
  assert.ok(J.plan('jira_issue', {}).error);
  const s = J.shape('jira_issue', { key: 'SCUNI-1', fields: { summary: 's', status: { name: 'Open' }, reporter: { name: 'r' }, description: 'd'.repeat(7000) } });
  assert.strictEqual(s.status, 'Open'); assert.ok(s.description.length < 6100);
  assert.strictEqual(J.shape('jira_search', { total: 1, issues: [{ key: 'A-1', fields: { summary: 'x' } }] }).issues[0].key, 'A-1');
});

test('github: owner/name is validated and paths encoded', () => {
  assert.ok(H.plan('gh_repo', { repo: '../x' }).error);
  assert.ok(H.plan('gh_repo', { repo: 'a b/c' }).error);
  assert.ok(H.plan('gh_repo', { repo: 'o/..' }).error); assert.ok(H.plan('gh_repo', { repo: '../..' }).error);
  assert.ok(!H.plan('gh_tree', { repo: 'o/r', path: '../../user' }).request.path.includes('..'));
  assert.strictEqual(H.plan('gh_file', { repo: 'o/r', path: 'dir/a b.md', ref: 'main' }).request.path, '/repos/o/r/contents/dir/a%20b.md?ref=main');
  assert.strictEqual(H.isRaw('gh_file'), true); assert.strictEqual(H.isRaw('gh_repo'), false);
  assert.deepStrictEqual(H.shape('gh_tree', [{ type: 'dir', path: 'src' }, { type: 'file', path: 'a' }]), ['src/', 'a']);
});

test('gitlab plan() does not know jira or github actions', () => {
  assert.ok(G.plan('jira_issue', { key: 'A-1' }).error); assert.ok(G.plan('gh_repo', { repo: 'a/b' }).error);
});
