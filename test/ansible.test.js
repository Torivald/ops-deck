'use strict';
const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/core/ansible.js');

const INV = `[pg]
pg-1 ansible_ssh_host=pg-1.vm vm_ports=[5432,7000] # comment
pg-2 ansible_ssh_host=pg-2.vm

[app:children]
pg

[app:vars]
env=prod
`;
test('inventory parse, children and graph', () => {
  const i = A.parseInventory(INV);
  assert.deepStrictEqual(i.groups.pg.hosts, ['pg-1', 'pg-2']);
  assert.strictEqual(i.hostVars['pg-1'].vm_ports, '[5432,7000]');
  assert.deepStrictEqual(A.groupHosts(i, 'app'), ['pg-1', 'pg-2']);
  assert.strictEqual(i.groupVars.app.env, 'prod');
  assert.ok(A.graph(i).includes('|--@pg:'));
  const q = A.parseInventory('[runners]\ngitrunner-1 ansible_ssh_host="\'gitrunner-1.infra.uni.vm\'"\n[runners:vars]\nuser="\'staff\'"\n');
  assert.strictEqual(q.hostVars['gitrunner-1'].ansible_ssh_host, 'gitrunner-1.infra.uni.vm');
  assert.strictEqual(q.groupVars.runners.user, 'staff');
});
test('scan tags, required vars, howto', () => {
  const t = `- hosts: '{{ hosts_target | default([]) }}'\n  roles:\n    - {role: "proxy", tags: "cfg, update"}\n    - {role: v, tags: [vault-cert]}\n# ansible-playbook a.yml --tags x\n`;
  assert.deepStrictEqual(A.scanTags(t), ['cfg', 'update', 'vault-cert']);
  assert.deepStrictEqual(A.requiredVars(t), ['hosts_target']);
  assert.strictEqual(A.howtoLines(t).length, 1);
});
test('buildArgv and secrets handling', () => {
  const a = A.buildArgv({ playbook: 'p.yml', inventory: 'inv', limit: 'pg', tags: ['a', 'b'], mode: 'checkdiff', verbosity: 2, extraVars: { hosts_target: 'x' }, forks: 5, become: true, askVault: true });
  assert.deepStrictEqual(a.slice(0, 3), ['ansible-playbook', 'p.yml', '-i']);
  for (const f of ['--check', '--diff', '-vv', '--ask-vault-pass', '--become', '--tags']) assert.ok(a.includes(f), f);
  assert.throws(() => A.buildArgv({ playbook: 'p.yml', extraVars: { 'a;b': 1 } }));
  assert.throws(() => A.buildArgv({ playbook: 'p\n.yml' }));
  assert.strictEqual(A.shellLine(['a', 'b c']), "a 'b c'");
});
test('runner wrappers', () => {
  const argv = ['ansible-playbook', 'p.yml'];
  assert.strictEqual(A.wrap({ kind: 'docker', image: 'img:1' }, argv, '/w').args.includes('img:1'), true);
  assert.throws(() => A.wrap({ kind: 'docker' }, argv, '/w'));
  assert.strictEqual(A.wrap({ kind: 'wsl' }, argv, '/w').file, 'wsl.exe');
  assert.ok(A.wrap({ kind: 'ssh', host: 'h' }, argv, '/w').args[2].includes("cd '/w'"));
});
test('prod protection', () => {
  const p = { playbook: 'p', limit: 'pg', mode: 'run' };
  const prod = [{ name: 'a', tags: ['prod'] }];
  assert.deepStrictEqual(A.runPolicy(p, prod, null).needs, ['check-or-type-prod']);
  const chk = { params: Object.assign({}, p, { mode: 'check' }), ok: true, at: 1000 };
  assert.deepStrictEqual(A.runPolicy(p, prod, chk, 2000).needs, []);
  assert.deepStrictEqual(A.runPolicy(Object.assign({}, p, { limit: 'x' }), prod, chk, 2000).needs, ['check-or-type-prod']);
  assert.deepStrictEqual(A.runPolicy({ playbook: 'p', mode: 'run' }, [], null).needs, ['nolimit']);
  assert.deepStrictEqual(A.runPolicy({ playbook: 'p', mode: 'check' }, prod, null).needs, []);
});
test('claude policy', () => {
  assert.strictEqual(A.claudePolicy('tags').allow, true);
  assert.strictEqual(A.claudePolicy('check').rememberable, true);
  assert.strictEqual(A.claudePolicy('run', { prod: true }).rememberable, false);
});
test('output parser and history masking', () => {
  const out = `PLAY [x] ****\nTASK [do] ****\nok: [a]\nchanged: [b]\nfatal: [c]: FAILED! => {"msg":"no"}\nPLAY RECAP ****\na : ok=1 changed=0 unreachable=0 failed=0 skipped=0 rescued=0 ignored=0\nc : ok=0 changed=0 unreachable=0 failed=1 skipped=0\n`;
  const r = A.parseOutput(out);
  assert.strictEqual(r.errors.length, 1); assert.ok(r.errors[0].detail.includes('no')); assert.strictEqual(r.failed, true); assert.strictEqual(r.recap.c.failed, 1);
  const h = A.historyEntry({ playbook: 'p', extraVars: { TOKEN: 'abc', x: '1' }, vaultPassword: 's' }, ['a'], r, out, 5);
  assert.strictEqual(h.params.extraVars.TOKEN, '***'); assert.strictEqual(h.params.vaultPassword, undefined);
  assert.strictEqual(A.pruneHistory([{ at: 0 }, { at: 40 * 86400e3 }], 41 * 86400e3, 30).length, 1);
});

test('prod detection by tag, name token, group token and custom markers', () => {
  assert.strictEqual(A.isProd({ name: 'x', tags: ['prod'] }, []), true);
  assert.strictEqual(A.isProd({ name: 'app-prd-1.vm', tags: [] }, []), true);
  assert.strictEqual(A.isProd({ name: 'pg-1', tags: [] }, ['app_prod']), true);
  assert.strictEqual(A.isProd({ name: 'product-1', tags: [] }, []), false);
  assert.strictEqual(A.isProd({ name: 'live-1', tags: [] }, [], ['live']), true);
  const inv = A.parseInventory('[prd_pg]\npg-1\n[dev]\nd-1\n');
  const hs = A.hostsForPolicy(inv, '', (n) => (n === 'd-1' ? { tags: ['dev'] } : null), null);
  assert.deepStrictEqual(hs.map((h) => [h.name, h.tags.includes('prod'), h.known]), [['pg-1', true, false], ['d-1', false, true]]);
});

test('terminal codes are stripped and common failures are explained', () => {
  const raw = '\x1b[?25l\x1b[2J\x1b[m\x1b[H[WARNING]: Ansible is being run in a world writable directory (/app), ignoring it\n\x1b]0;C:\\docker.exe\x07\x1b[?25hTASK [x] ***\x1b[6;1Hfatal: [localhost]: FAILED! => {"msg":"The lookup plugin \'ara_api\' was not found."}\n\nWhat\'s next:\n    Debug this container error with Gordon → docker ai "help me fix this container error"\n';
  const clean = A.stripTerminal(raw);
  assert.ok(!/[\x1b\x07]/.test(clean) && !/\[\?25|\[2J/.test(clean));
  assert.ok(!/What's next/.test(clean) && /fatal: \[localhost\]/.test(clean));
  const hints = A.explainFailure(raw);
  assert.ok(hints.some((h) => /ARA/.test(h)) && hints.some((h) => /ansible\.cfg/.test(h)));
  assert.deepStrictEqual(A.explainFailure('PLAY RECAP ok=1'), []);
  const err = A.parseOutput(raw).errors; assert.strictEqual(err.length, 1);
});
test('docker runner names ansible.cfg, switches colour off and keeps the mounts', () => {
  const w = A.wrap({ kind: 'docker', image: 'img', cfg: true, mounts: ['k:/k:ro'] }, ['ansible-playbook', 'p.yml'], 'C:\\r');
  const j = w.args.join(' ');
  assert.ok(j.includes('-e ANSIBLE_CONFIG=/app/ansible.cfg') && j.includes('-e ANSIBLE_NOCOLOR=1') && j.includes('-v k:/k:ro'));
  assert.ok(j.indexOf('img') > j.indexOf('ANSIBLE_CONFIG') && j.endsWith('img ansible-playbook p.yml'));
  assert.ok(!A.wrap({ kind: 'docker', image: 'img' }, ['x'], 'w').args.join(' ').includes('ANSIBLE_CONFIG'));
});

test('docker runner passes the ssh key aside and fixes its rights before the command', () => {
  const w = A.wrap({ kind: 'docker', image: 'img', sshKey: 'C:\\k\\id_rsa', knownHosts: 'C:\\k\\known_hosts', cfg: false }, ['ansible-galaxy', 'install', '-r', 'requirements.yml'], 'C:\\r');
  const j = w.args.join(' ');
  assert.ok(j.includes('-v C:\\k\\id_rsa:/tmp/.opsdeck/id_key:ro') && j.includes('known_hosts:/tmp/.opsdeck/known_hosts:ro'));
  assert.ok(!j.includes('~'));
  const i = w.args.indexOf('img'); assert.deepStrictEqual(w.args.slice(i + 1, i + 3), ['sh', '-c']); assert.ok(/chmod 600/.test(w.args[i + 3]) && /GIT_SSH_COMMAND/.test(w.args[i + 3]) && /ansible_ssh_private_key_file=/.test(w.args[i + 3]));
  assert.deepStrictEqual(w.args.slice(-4), ['ansible-galaxy', 'install', '-r', 'requirements.yml']); assert.strictEqual(w.args[i + 4], 'sh');
  assert.ok(A.explainFailure("fatal: Could not read from remote repository.\ncommand /usr/bin/git clone git@gitlab:x.git failed").some((h) => /SSH/.test(h)));
  assert.ok(A.explainFailure("[ERROR]: The role 'proxy' was not found in: /app/roles").some((h) => /galaxy install/.test(h)));
  assert.ok(A.explainFailure('Task failed: Data could not be sent to remote host "h". Make sure this host can be reached over ssh:').some((h) => /SSH-ключ/.test(h)));
});

test('no inventory found: prod in --limit is still detected', () => {
  const lookup = (n) => (n === 'db-1' ? { tags: ['prod'] } : null);
  const hs = A.hostsForPolicy(null, 'db_prod,db-1,web-1', lookup, null);
  assert.deepStrictEqual(hs.map((h) => [h.name, h.tags.includes('prod')]), [['db_prod', true], ['db-1', true], ['web-1', false]]);
  assert.ok(A.runPolicy({ mode: 'run', limit: 'db_prod' }, A.hostsForPolicy(null, 'db_prod', lookup, null), null).needs.includes('check-or-type-prod'));
  assert.deepStrictEqual(A.hostsForPolicy(null, '', lookup, null), []);
});

test('localOnly, cfgInventory, merged inventories', () => {
  assert.strictEqual(A.localOnly('- name: Local\n  hosts: localhost\n  gather_facts: false\n'), true);
  assert.strictEqual(A.localOnly('- hosts: localhost\n- hosts: "{{ target }}"\n'), false);
  assert.strictEqual(A.localOnly('- hosts: all\n'), false);
  assert.strictEqual(A.cfgInventory('[defaults]\ninventory          = ./inventories\n[ssh]\ninventory = x\n'), './inventories');
  const m = A.mergeInventories([A.parseInventory('[pg]\na\n[web]\nw1\n'), A.parseInventory('[pg]\nb\n')]);
  assert.deepStrictEqual(m.groups.pg.hosts, ['a', 'b']);
  assert.deepStrictEqual(A.topGroups(A.parseInventory(INV)), ['app']);
});
test('tag descriptions from tasks, roles and comments; --list-tags output', () => {
  const pb = `- name: Web
  hosts: web
  roles:
    - { role: nginx, tags: [nginx, web] }
  tasks:
    - name: Install packages
      apt: name=x
      tags: pkg   # только пакеты
    - name: "Deploy app"
      copy: src=a dest=b
      tags:
        - deploy
`;
  const t = A.tagInfo(pb);
  assert.ok(t.nginx.includes('роль nginx'));
  assert.ok(t.pkg.includes('только пакеты'));
  assert.ok(t.pkg.includes('«Install packages»'));
  assert.deepStrictEqual(A.parseListTags('  play #1 (web): Web\tTAGS: []\n      TASK TAGS: [deploy, nginx, pkg]\n'), ['deploy', 'nginx', 'pkg']);
});
test('several inventories and limits; local playbook needs no --limit', () => {
  const a = A.buildArgv({ playbook: 'p.yml', inventory: ['inv/a', 'inv/b'], limit: ['pg', 'w1'], mode: 'check' });
  assert.deepStrictEqual(a, ['ansible-playbook', 'p.yml', '-i', 'inv/a', '-i', 'inv/b', '--limit', 'pg,w1', '--check']);
  assert.ok(!A.runPolicy({ mode: 'run', localOnly: true }, [], null).needs.includes('nolimit'));
  assert.ok(A.runPolicy({ mode: 'run' }, [], null).needs.includes('nolimit'));
});
test('vault password file: copied with mode 600 for docker/wsl, env for local', () => {
  const d = A.wrap({ kind: 'docker', image: 'img', vaultFile: '.opsdeck-vault-ab12' }, ['ansible-playbook', 'p.yml'], 'C:\\r');
  const i = d.args.indexOf('-c'); assert.ok(i > 0);
  assert.match(d.args[i + 1], /cp '\/app\/\.opsdeck-vault-ab12' \/tmp\/\.opsdeck-vault && chmod 600/);
  assert.match(d.args[i + 1], /export ANSIBLE_VAULT_PASSWORD_FILE=\/tmp\/\.opsdeck-vault; exec "\$@"$/);
  assert.deepStrictEqual(d.args.slice(-2), ['ansible-playbook', 'p.yml']);
  const w = A.wrap({ kind: 'wsl', vaultFile: '.opsdeck-vault-ab12' }, ['ansible-playbook', 'p.yml'], 'C:\\r');
  assert.strictEqual(w.args[3], 'sh');
  const l = A.wrap({ kind: 'local', vaultFile: '.opsdeck-vault-ab12', vaultPath: '/r/.opsdeck-vault-ab12' }, ['ansible-playbook', 'p.yml'], '/r');
  assert.strictEqual(l.env.ANSIBLE_VAULT_PASSWORD_FILE, '/r/.opsdeck-vault-ab12');
  assert.ok(A.explainFailure('[ERROR]: The vault password file /app/.vault was not found')[0].includes('«.vault»'));
});
test('hostsVar scopes runPolicy without --limit and no-hosts-matched is explained', () => {
  assert.deepStrictEqual(A.runPolicy({ playbook: 'p', mode: 'run', hostsVar: 'hosts_target', extraVars: { hosts_target: 'proxy.infra.it.vm' } }, [], null).needs, []);
  assert.deepStrictEqual(A.runPolicy({ playbook: 'p', mode: 'run', hostsVar: 'hosts_target', extraVars: {} }, [], null).needs, ['nolimit']);
  assert.deepStrictEqual(A.runPolicy({ playbook: 'p', mode: 'run', hostsVar: 'hosts_target', extraVars: { hosts_target: 'all' } }, [], null).needs, ['nolimit']);
  const prod = [{ name: 'proxy-prod', tags: ['prod'] }];
  const p = { playbook: 'p', mode: 'run', hostsVar: 'hosts_target', extraVars: { hosts_target: 'proxy-prod' } };
  assert.deepStrictEqual(A.runPolicy(p, prod, null).needs, ['check-or-type-prod']);
  const chk = { params: Object.assign({}, p, { mode: 'check' }), ok: true, at: 1000 };
  assert.deepStrictEqual(A.runPolicy(p, prod, chk, 2000).needs, []);
  assert.ok(A.explainFailure('PLAY [Proxy]\nskipping: no hosts matched\n').some((h) => /no hosts matched/.test(h)));
});

test('playbook repos: dedupe, add without duplicates, remove and disambiguate same names', () => {
  assert.strictEqual(A.sameRepoPath('C:\\Work\\cmss\\', 'c:/work/cmss'), true);
  assert.strictEqual(A.sameRepoPath('/srv/cmss/', '/srv/cmss'), true);
  assert.strictEqual(A.sameRepoPath('C:\\Work\\cmss', 'D:\\Old\\cmss'), false);

  const dup = [
    { name: 'cmss', path: 'C:\\Work\\cmss' },
    { name: 'cmss', path: 'c:/work/cmss/' },
    { name: 'cmss', path: 'D:\\Old\\cmss' },
    { name: 'cmss', path: 'D:\\Old\\cmss\\' },
  ];
  const clean = A.dedupeRepos(dup);
  assert.strictEqual(clean.length, 2);
  assert.strictEqual(clean[0].path, 'C:\\Work\\cmss');
  assert.strictEqual(clean[1].path, 'D:\\Old\\cmss');

  const again = A.addRepo(clean, 'c:\\work\\cmss\\');
  assert.strictEqual(again.added, false);
  assert.strictEqual(again.repos.length, 2);
  assert.strictEqual(again.repo.path, 'C:\\Work\\cmss');

  const fresh = A.addRepo(clean, 'E:\\Third\\infra');
  assert.strictEqual(fresh.added, true);
  assert.strictEqual(fresh.repos.length, 3);
  assert.strictEqual(fresh.repo.name, 'infra');

  assert.deepStrictEqual(A.repoLabels(fresh.repos), ['Work/cmss', 'Old/cmss', 'infra']);

  const afterDel = A.removeRepo(fresh.repos, 'c:/work/cmss');
  assert.strictEqual(afterDel.length, 2);
  assert.deepStrictEqual(A.repoLabels(afterDel), ['cmss', 'infra']);
});

test('extraVars JSON arrays/objects, @files, parseExtraVarsText, parseHowtoLine and scanVarHints', () => {
  const p = A.parseExtraVarsText('DOMAINS=["nau.im","nau.team"]\nANSIBLE_HASHI_VAULT_TOKEN=hvs.123\n@roles/elasticsearch/defaults/nkc-cluster.yml\n{"extra_flag":true}\n');
  assert.deepStrictEqual(p.errors, []);
  assert.deepStrictEqual(p.vars, { DOMAINS: '["nau.im","nau.team"]', ANSIBLE_HASHI_VAULT_TOKEN: 'hvs.123', extra_flag: 'true' });
  assert.deepStrictEqual(p.files, ['roles/elasticsearch/defaults/nkc-cluster.yml']);

  const argv = A.buildArgv({ playbook: 'playbook_proxy.yml', extraVars: { hosts_target: 'proxy-01.ext.uni.vm', DOMAINS: '["nau.im"]' }, extraVarsFiles: p.files, askPass: true });
  assert.deepStrictEqual(argv, ['ansible-playbook', 'playbook_proxy.yml', '-e', 'hosts_target=proxy-01.ext.uni.vm', '-e', '{"DOMAINS":["nau.im"]}', '-e', '@roles/elasticsearch/defaults/nkc-cluster.yml', '--ask-pass']);

  const h = A.parseHowtoLine('ansible-playbook -i inventories/uni/hosts playbook_proxy.yml --extra-vars "hosts_target=proxy-01.ext.uni.vm" --tags "vault-cert" --extra-vars \'DOMAINS=["nau.im"]\' --extra-vars=@roles/kibana/defaults/str-cluster.yml -b -kK --ask-vault-pass');
  assert.deepStrictEqual(h.tags, ['vault-cert']);
  assert.deepStrictEqual(h.extraVars, { hosts_target: 'proxy-01.ext.uni.vm', DOMAINS: '["nau.im"]' });
  assert.deepStrictEqual(h.extraVarsFiles, ['roles/kibana/defaults/str-cluster.yml']);
  assert.strictEqual(h.become, true); assert.strictEqual(h.askPass, true); assert.strictEqual(h.askBecome, true); assert.strictEqual(h.askVault, true);

  const ml = A.howtoLines('# ansible-playbook playbook_server.yml \\\n#   --extra-vars "hosts_target=a" \\\n#   --extra-vars \'{"nameservers":["10.0.0.1"]}\'\n');
  assert.strictEqual(ml.length, 1);
  assert.match(ml[0], /nameservers/);

  const hints = A.scanVarHints('- {role: "prometheus", tags: "prometheus"} # --extra-vars "prometheus_install=true"\n  when: (nginx_cfg is defined and nginx_cfg|bool)\n# ansible-playbook p.yml --extra-vars "hosts_target=x" --extra-vars=@roles/a.yml\n', ['hosts_target']);
  assert.ok(hints.includes('@roles/a.yml'));
  assert.ok(hints.includes('prometheus_install=true'));
  assert.ok(hints.includes('nginx_cfg=true'));
  assert.ok(!hints.some((x) => x.startsWith('hosts_target=')));
});
