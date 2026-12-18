'use strict';
const test = require('node:test');
const assert = require('node:assert');
const RV = require('../src/core/review');
const VAL = require('../src/core/validate');
const AN = require('../src/core/ansible');
const HD = require('../src/core/hostdiag');
const GL = require('../src/core/gitlab');

test('planLinters auto-detects standard linters by changed file types', () => {
  const plan = RV.planLinters({
    changedFiles: [
      'playbooks/deploy.yml',
      'Dockerfile.prod',
      'scripts/backup.sh',
      'docker-compose.yml',
    ],
    isAnsibleRepo: false,
  });
  const ids = plan.map((p) => p.id);
  assert.ok(ids.includes('ansible-lint'));
  assert.ok(ids.includes('yamllint'));
  assert.ok(ids.includes('hadolint'));
  assert.ok(ids.includes('shellcheck'));
  assert.ok(ids.includes('trivy-config'));

  const al = plan.find((p) => p.id === 'ansible-lint');
  assert.deepStrictEqual(al.matchedFiles, ['playbooks/deploy.yml']);
  const hd = plan.find((p) => p.id === 'hadolint');
  assert.deepStrictEqual(hd.matchedFiles, ['Dockerfile.prod']);
  const sc = plan.find((p) => p.id === 'shellcheck');
  assert.deepStrictEqual(sc.matchedFiles, ['scripts/backup.sh']);
});

test('custom project linters: repo config parsing, merging, {files} and runner wrapping', () => {
  const parsed = RV.parseRepoLintersConfig(JSON.stringify({
    linters: [
      { id: 'cmss-lint', name: 'cmss-lint', command: 'python3 tools/cmss_lint.py --strict {files}', mask: 'roles/**, playbooks/*.yml', runner: 'docker', image: 'registry.corp/cmss:latest' },
      { id: 'repo-wide', name: 'repo-wide', command: 'make check', mask: '*', runner: 'wsl', passFiles: false },
    ],
  }));
  assert.strictEqual(parsed.error, null);
  assert.strictEqual(parsed.linters.length, 2);

  const merged = RV.mergeCustomLinters(parsed.linters, [
    { id: 'cmss-lint', name: 'cmss-lint-override', command: 'python3 tools/cmss_lint.py {files}', patterns: ['roles/**'], runner: 'ansible' },
  ]);
  assert.strictEqual(merged.length, 2);
  const cmss = merged.find((x) => x.id === 'cmss-lint');
  assert.strictEqual(cmss.name, 'cmss-lint-override');
  assert.strictEqual(cmss.runner, 'ansible');

  const plan = RV.planLinters({
    changedFiles: ['roles/nginx/tasks/main.yml', 'README.md'],
    isAnsibleRepo: true,
    customLinters: merged,
  });
  const cmssPlan = plan.find((x) => x.id === 'cmss-lint');
  assert.ok(cmssPlan);
  assert.deepStrictEqual(cmssPlan.argv, ['python3', 'tools/cmss_lint.py', 'roles/nginx/tasks/main.yml']);

  const rwPlan = plan.find((x) => x.id === 'repo-wide');
  assert.ok(rwPlan);
  assert.deepStrictEqual(rwPlan.argv, ['make', 'check']);

  const wrappedDocker = AN.wrap(RV.runnerConfig({ runner: 'docker', image: 'alpine:3' }, { kind: 'local' }), cmssPlan.argv, '/repo');
  assert.strictEqual(wrappedDocker.file, 'docker');
  assert.ok(wrappedDocker.args.includes('alpine:3'));

  const wrappedWsl = AN.wrap(RV.runnerConfig(rwPlan, { kind: 'local' }), rwPlan.argv, 'C:\\repo');
  assert.strictEqual(wrappedWsl.file, 'wsl.exe');
});

test('parseChangedFilesFromDiff and GitLab gl_mr_changes format diff safely', () => {
  const p = GL.userPlan('gl_mr_changes', { project: 'ops/cmss', iid: 42 });
  assert.strictEqual(p.request.path, '/projects/ops%2Fcmss/merge_requests/42/changes');
  const shaped = GL.userShape('gl_mr_changes', {
    iid: 42, title: 'Fix nginx', source_branch: 'fix/nginx', target_branch: 'main',
    changes: [
      { old_path: 'roles/nginx/tasks/main.yml', new_path: 'roles/nginx/tasks/main.yml', diff: '@@ -1,2 +1,3 @@\n+  mode: "0777"\n' },
      { old_path: 'old.txt', new_path: 'old.txt', deleted_file: true, diff: '@@ -1 +0,0 @@\n-bye\n' },
    ],
  });
  const formatted = RV.formatGitLabChangesDiff(shaped.changes);
  assert.deepStrictEqual(formatted.files, ['roles/nginx/tasks/main.yml']);
  assert.deepStrictEqual(RV.parseChangedFilesFromDiff(formatted.diff), ['roles/nginx/tasks/main.yml']);
});

test('parseLinterOutput handles clean, issues, missing binary, and execution error; builtin validate works', () => {
  assert.strictEqual(RV.parseLinterOutput('yamllint', 0, '', '').status, 'clean');
  const miss = RV.parseLinterOutput('hadolint', 127, '', 'hadolint: command not found');
  assert.strictEqual(miss.status, 'missing');
  const iss = RV.parseLinterOutput('shellcheck', 1, 'scripts/a.sh:4:5: warning: Quote this [SC2086]\nscripts/a.sh:9:1: error: bad [SC1000]', '');
  assert.strictEqual(iss.status, 'issues');
  assert.strictEqual(iss.count, 2);
  const err = RV.parseLinterOutput('cmss', 1, '', 'Traceback (most recent call last):\nModuleNotFoundError: No module named foo');
  assert.strictEqual(err.status, 'error');

  const bi = RV.runBuiltinValidate({ 'bad.yml': 'a: 1\n\tb: 2\n' }, VAL.check);
  assert.strictEqual(bi.status, 'issues');
  assert.strictEqual(bi.count, 1);
});

test('quickSecurityScan and buildReviewBundle include findings, checklist, and mask secrets', () => {
  const diff = [
    'diff --git a/docker-compose.yml b/docker-compose.yml',
    '--- a/docker-compose.yml',
    '+++ b/docker-compose.yml',
    '@@ -1,2 +1,6 @@',
    '+    image: app:latest',
    '+    privileged: true',
    '+    ports: ["0.0.0.0:5432:5432"]',
    '+    environment:',
    '+      DB_PASSWORD=supersecretpassword123',
  ].join('\n');

  const hits = RV.quickSecurityScan(diff);
  const ids = hits.map((h) => h.id);
  assert.ok(ids.includes('priv'));
  assert.ok(ids.includes('bind0'));
  assert.ok(ids.includes('latest'));

  const bundle = RV.buildReviewBundle({
    title: 'MR !7',
    root: '/repo',
    changedFiles: ['docker-compose.yml'],
    diff,
    linterResults: [
      { id: 'yamllint', name: 'yamllint', status: 'issues', count: 1, output: 'docker-compose.yml:5: DB_PASSWORD=supersecretpassword123', note: 'Найдено замечаний: 1' },
      { id: 'hadolint', name: 'hadolint', status: 'missing', count: 0, output: '', note: 'Не установлен в текущем окружении' },
    ],
    securityAudit: true,
    maskFn: HD.maskText,
  });

  assert.ok(bundle.includes('## Результаты линтеров'));
  assert.ok(bundle.includes('НЕ УСТАНОВЛЕН'));
  assert.ok(bundle.includes('## Security-аудит: чеклист'));
  assert.ok(bundle.includes('privileged: true'));
  assert.ok(!bundle.includes('supersecretpassword123'), 'secret must be masked in both diff and linter output');
});
