'use strict';
const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/core/activity.js');
const H = require('../src/core/hostdiag.js');

test('one completion across repeated redraws, missing polls, overview and hours of inactivity', () => {
  const poll = A.createTabNotifier();
  const tab = { id: 'a', kind: 'claude', cli: 'claude', alive: true, got: true,
    statusScreen: '✻ Worked for 10s\n❯', claudeSubmitAt: 1000 };
  const cycle = (at, duration = 10000) => {
    tab.lastOut = at;
    assert.deepEqual(poll([tab], at), []);
    tab.lastOut += duration - 4000;
    return poll([tab], at + duration).map(e => e.kind);
  };
  assert.deepEqual(cycle(1000), ['done']);
  for (let i = 1; i <= 100; i++) {
    const at = i * 300000;
    tab.lastInput = at;
    poll([], at);
    assert.deepEqual(cycle(at), []);
  }
  tab.claudeOverview = 'completed';
  poll([tab], 31000000);
  tab.claudeOverview = '';
  assert.deepEqual(cycle(32000000), []);
  tab.claudeSubmitAt = 33000000;
  assert.deepEqual(cycle(33000000, 5000), []);
  assert.deepEqual(cycle(34000000), []);
  tab.claudeSubmitAt = 35000000;
  assert.deepEqual(cycle(35000000), ['done']);
  delete tab.claudeSubmitAt;
  tab.lastInput = 36000000;
  assert.deepEqual(cycle(36000000), []);
});

test('Claude silence and an active review do not signal completion', () => {
  const prev = { t: { state: 'busy', busySince: 1000 } };
  const tab = { id: 't', kind: 'claude', cli: 'claude', alive: true, got: true, lastOut: 12000 };
  for (const [tail, statusScreen, state] of [
    ['Reviewing…', '', 'quiet'],
    ['❯', '', 'quiet'],
    ['✻ Worked for 1m\n❯', 'Reviewing… (esc to interrupt)', 'busy'],
  ]) {
    const r = A.transitions(prev, [{ ...tab, tail, statusScreen }], 40000);
    assert.deepStrictEqual(r.events, []);
    assert.equal(r.next.t.state, state);
  }
});

test('notifications: ask once, done after a long busy spell, exit', () => {
  const tab = { id: 't', kind: 'claude', title: 'claude · x', alive: true, got: true };
  let mem = {};
  let r = A.transitions(mem, [Object.assign({}, tab, { lastOut: 1000 })], 1500); mem = r.next; assert.deepStrictEqual(r.events, []);
  r = A.transitions(mem, [Object.assign({}, tab, { lastOut: 9000 })], 9500); mem = r.next; assert.deepStrictEqual(r.events, []);
  r = A.transitions(mem, [Object.assign({}, tab, { lastOut: 9000, tail: '✻ Worked for 10s\n❯' })], 15000); mem = r.next; assert.strictEqual(r.events[0].kind, 'done');
  r = A.transitions(mem, [Object.assign({}, tab, { lastOut: 20000, tail: 'Do you want to proceed?' })], 23000); assert.strictEqual(r.events[0].kind, 'ask'); mem = r.next;
  r = A.transitions(mem, [Object.assign({}, tab, { lastOut: 20000, tail: 'Do you want to proceed?' })], 24000); assert.deepStrictEqual(r.events, []);
  r = A.transitions(mem, [Object.assign({}, tab, { alive: false })], 30000); assert.strictEqual(r.events[0].kind, 'exit');
  r = A.transitions({}, [{ id: 's', kind: 'ssh', alive: false }], 1); assert.deepStrictEqual(r.events, []);
  assert.strictEqual(A.badge([Object.assign({}, tab, { lastOut: 1, tail: 'Allow once? (y/n)' })], 9000), '(1) ');
});
test('a short busy spell does not notify', () => {
  const tab = { id: 't', kind: 'claude', alive: true, got: true };
  let r = A.transitions({}, [Object.assign({}, tab, { lastOut: 1000 })], 1500);
  r = A.transitions(r.next, [Object.assign({}, tab, { lastOut: 1000 })], 6000); assert.deepStrictEqual(r.events, []);
});
test('journal parsing, who and outcome', () => {
  const t = [
    '2026-12-05T10:00:00.000Z RUN dev-services: df -h',
    '2026-12-05T10:01:00.000Z DENY prod-1: rm -rf / — запрещено',
    '2026-12-05T10:02:00.000Z USER-REFUSED pg-01: systemctl restart pg',
    '2026-12-05T10:03:00.000Z DOCKER dev-services docker ps',
    '2026-12-05T10:04:00.000Z ANSIBLE check ansible-playbook a.yml --check',
    '2026-12-05T10:05:00.000Z USER-ANSIBLE run ansible-playbook a.yml',
    'garbage line',
  ].join('\n');
  const e = A.parseJournal(t); assert.strictEqual(e.length, 6);
  assert.deepStrictEqual([e[0].by, e[0].host, e[0].outcome, e[0].text], ['Claude', 'dev-services', 'выполнено', 'df -h']);
  assert.deepStrictEqual([e[1].outcome, e[2].outcome, e[2].by], ['запрещено правилами', 'отклонено вами', 'Claude']);
  assert.strictEqual(e[3].host, 'dev-services'); assert.strictEqual(e[5].by, 'вы');
  assert.strictEqual(A.filterJournal(e, { by: 'вы' }).length, 1);
  assert.strictEqual(A.filterJournal(e, { q: 'prod-1' }).length, 1);
  assert.strictEqual(A.filterJournal(e, { since: Date.parse('2026-12-05T10:03:30Z') }).length, 2);
  assert.ok(A.journalReport(e).split('\n').length === 6);
});
test('preflight: prod without check is danger, secrets values hidden', () => {
  const p = { mode: 'run', limit: 'proxy', playbook: 'a.yml', extraVars: { token: 'S3CR3T', ver: '1' } };
  const hosts = [{ name: 'p1', tags: ['prod'], known: true }, { name: 'p2', tags: [], known: false }];
  const r = A.preflight(p, hosts, { needs: ['check-or-type-prod'] }, null, 'ansible-playbook a.yml', 1e6);
  assert.strictEqual(r.level, 'danger'); assert.ok(r.needsCheckWord); assert.deepStrictEqual(r.prod, ['p1']);
  const txt = r.lines.join('\n'); assert.ok(!/S3CR3T/.test(txt)); assert.ok(/token, ver/.test(txt)); assert.ok(/не из вашего списка SSH: 1/.test(txt));
  const ok = A.preflight(Object.assign({}, p, { mode: 'run' }), hosts, {}, { ok: true, at: 1e6 - 120000, params: Object.assign({}, p, { mode: 'check' }) }, 'x', 1e6);
  assert.ok(/Check с теми же параметрами прошёл 2 мин/.test(ok.lines.join('\n'))); assert.strictEqual(ok.level, 'warn');
  assert.strictEqual(A.preflight({ mode: 'run' }, [], {}, null, 'x').level, 'warn');
});
test('host notes', () => {
  assert.deepStrictEqual(A.noteSummary({ text: 'a', items: [{ t: 'x', done: true }, { t: 'y' }] }), { has: true, open: 1, total: 2 });
  assert.ok(!A.noteSummary(null).has);
  const c = A.cleanNotes({ text: 't', items: [{ t: ' ' }, { t: ' ok ', done: 1 }] }); assert.deepStrictEqual(c.items, [{ t: 'ok', done: true }]);
  assert.deepStrictEqual(A.searchNotes({ a: { notes: { text: 'Перезапуск по пятницам' } }, b: {} }, 'пятниц'), ['a']);
});

const DIAG = ['@@OPSDECK@@os', 'Debian GNU/Linux 12', '6.1.0-18-amd64', ' 10:00:01 up 12 days,  3:04,  1 user,  load average: 0.5', '@@OPSDECK@@cpu', '4', '7.50 3.00 1.00 1/200 123',
  '@@OPSDECK@@mem', '              total        used        free      shared  buff/cache   available', 'Mem:           8000        7500          50          10         450         300', 'Swap:          2048        1024        1024',
  '@@OPSDECK@@disk', 'Filesystem Type 1024-blocks Used Available Capacity Mounted on', '/dev/sda1 ext4 100000 97000 3000 97% /', '/dev/sdb1 xfs 100000 50000 50000 50% /data',
  '@@OPSDECK@@inodes', 'Filesystem Inodes IUsed IFree IUse% Mounted on', '/dev/sda1 1000 950 50 95% /',
  '@@OPSDECK@@failed', 'nginx.service loaded failed failed A high performance web server', '@@OPSDECK@@errors', 'Dec 05 sshd: error x', '@@OPSDECK@@ports', 'LISTEN 0 128 0.0.0.0:22 0.0.0.0:*', 'LISTEN 0 128 *:8080 *:*',
  '@@OPSDECK@@docker', 'web\tUp 2 hours', 'db\tExited (1) 3 minutes ago', '@@OPSDECK@@end'].join('\n');
test('diagnostics parse and problems', () => {
  const d = H.parseDiag(DIAG);
  assert.strictEqual(d.os, 'Debian GNU/Linux 12'); assert.strictEqual(d.cores, 4); assert.deepStrictEqual(d.load, [7.5, 3, 1]);
  assert.strictEqual(d.memAvail, 300); assert.strictEqual(d.disks[0].usedPct, 97); assert.deepStrictEqual(d.failed, ['nginx.service']); assert.deepStrictEqual(d.ports, ['0.0.0.0:22', '*:8080']);
  const p = H.problems(d).map((x) => x.text).join('|');
  assert.ok(/Диск \/ заполнен на 97%/.test(p) && /Упавшие юниты: nginx/.test(p) && /Нагрузка 7.5/.test(p) && /Свободной памяти 4%/.test(p) && /Контейнеры не в порядке: db/.test(p));
  assert.strictEqual(H.problems(d)[0].level, 'error');
  assert.strictEqual(H.problems(H.parseDiag('')).length, 1);
  assert.ok(H.DIAG_CMD.split(';').every((c) => !/\b(rm|mv|dd|mkfs|chmod|chown|kill|tee|>\s*\/)/.test(c.replace(/2>\/dev\/null|2>&1/g, ''))));
  assert.ok(!/\bsudo\b(?!\s+-n\b)/.test(H.DIAG_CMD));
});
test('extended diagnostics: EOL, NTP, kernel reboot, network, sessions and top memory', () => {
  const full = [
    '@@OPSDECK@@os', 'Debian GNU/Linux 11 (bullseye)', '5.10.0-33-amd64', ' 17:33:34 up 660 days, 13:00,  0 users,  load average: 0.00, 0.00, 0.00',
    '@@OPSDECK@@meta', 'id=debian', 'ver=11', 'arch=x86_64', 'host=gate3', 'virt=kvm', 'boot=2025-02-18 06:49:48', 'upsec=57070800', 'reboot=0', 'logperm=restricted', 'model=Intel Core Processor (Haswell)', 'latestk=5.10.0-46-amd64',
    '@@OPSDECK@@cpu', '2', '0.00 0.00 0.00 1/120 50',
    '@@OPSDECK@@mem', '              total        used        free      shared  buff/cache   available', 'Mem:           1945         800         400          10         745        1145', 'Swap:             0           0           0',
    '@@OPSDECK@@disk', 'Filesystem Type 1024-blocks Used Available Capacity Mounted on', '/dev/vda1 ext4 49073356 11010048 35966156 24% /',
    '@@OPSDECK@@net', 'eth0\t192.168.0.10/21', 'eth1\t188.42.54.67/27', 'GW\t188.42.54.65',
    '@@OPSDECK@@time', 'Timezone=Etc/UTC', 'NTPSynchronized=no', 'NTP=no',
    '@@OPSDECK@@who', 'root     pts/0        2026-12-15 10:00 (10.0.0.5)',
    '@@OPSDECK@@topmem', 'squid 473088', 'systemd-journal 70656',
    '@@OPSDECK@@failed', 'ntp.service loaded failed failed Network Time Service',
    '@@OPSDECK@@faillogs', 'UNIT\tntp.service', 'Dec 15 10:00:00 gate3 ntpd[123]: fatal error binding socket',
    '@@OPSDECK@@syserr', '[12345.0] Out of memory: Killed process 999 (java)',
    '@@OPSDECK@@errors', '2026-12-15T10:01:00+0000 gate3 nginx[45]: open() failed (24: Too many open files)',
    '@@OPSDECK@@docker', 'fo-checks\tUp 42 days',
    '@@OPSDECK@@dockerstat', '/fo-checks|running|true|3|0|2026-11-02T12:55:43Z',
    '@@OPSDECK@@end',
  ].join('\n');
  const d = H.parseDiag(full, Date.parse('2026-12-15T00:00:00Z'));
  assert.strictEqual(d.osEol.eol, true);
  assert.strictEqual(d.arch, 'x86_64'); assert.strictEqual(d.virt, 'kvm');
  assert.strictEqual(d.latestKernel, '5.10.0-46-amd64');
  assert.strictEqual(d.logsRestricted, true);
  assert.strictEqual(d.ifaces.length, 2); assert.strictEqual(d.gateway, '188.42.54.65');
  assert.strictEqual(d.tz, 'Etc/UTC'); assert.strictEqual(d.ntpSynced, false);
  assert.deepStrictEqual(d.sessions, [{ user: 'root', from: '10.0.0.5' }]);
  assert.deepStrictEqual(d.topMem, [{ name: 'squid', rssMb: 462 }, { name: 'systemd-journal', rssMb: 69 }]);
  assert.strictEqual(d.memUsedPct, 41);
  assert.strictEqual(d.failLogs.length, 1); assert.strictEqual(d.failLogs[0].unit, 'ntp.service');
  assert.strictEqual(d.critLogs.length, 2);
  assert.ok(d.critLogs.some((c) => c.unit === 'kernel' && c.reason === 'OOM'));
  assert.ok(d.critLogs.some((c) => c.unit === 'nginx' && c.reason === 'ресурсы'));
  assert.strictEqual(d.containers[0].oomKilled, true); assert.strictEqual(d.containers[0].restarts, 3);
  const ps = H.problems(d);
  assert.ok(ps.some((p) => p.level === 'error' && /Docker OOM.*fo-checks/.test(p.text)));
  assert.ok(ps.some((p) => p.level === 'warn' && /Перезапуски Docker: fo-checks \(3\)/.test(p.text)));
  assert.ok(ps.some((p) => p.level === 'error' && /Критичные ошибки в логах \(2\)/.test(p.text)));
  assert.ok(ps.some((p) => p.level === 'error' && /ntp\.service/.test(p.text)));
  assert.ok(ps.some((p) => p.level === 'warn' && /без поддержки/.test(p.text)));
  assert.ok(ps.some((p) => p.level === 'warn' && /не синхронизировано/.test(p.text)));
  assert.ok(ps.some((p) => p.level === 'info' && /5\.10\.0-46-amd64/.test(p.text)));
  assert.strictEqual(H.checkOsEol('debian', '12', Date.parse('2026-12-15T00:00:00Z')).eol, false);
});
test('comparison helpers', () => {
  const a = H.parseKv('nginx\t1.24\ncurl\t7.88\nvim\t9'); const b = H.parseKv('nginx\t1.26\ncurl\t7.88\nhtop\t3');
  assert.deepStrictEqual(H.diffMaps(a, b), { onlyA: ['vim'], onlyB: ['htop'], differ: [{ k: 'nginx', a: '1.24', b: '1.26' }], same: 1 });
  const d = H.lineDiff('a\nb\nc\nd\ne', 'a\nB\nc\nd\ne\nf'); assert.deepStrictEqual(d.filter((x) => x[0] !== ' '), ['- b', '+ B', '+ f']);
  assert.strictEqual(H.lineDiff(new Array(2000).fill('x').join('\n'), 'y'), null);
  assert.ok(H.diffHunks(['  a', '  b', '  c', '  d', '  e', '  f', '- g', '+ G'], 1).join('|') === '…|  f|- g|+ G');
  assert.ok(H.fileHashCmd(['/etc/nginx/nginx.conf', '../x', '/a b', '/etc/x;rm']).includes("'/etc/nginx/nginx.conf'") && !/rm|\.\./.test(H.fileHashCmd(['/etc/nginx/nginx.conf', '../x', '/etc/x;rm'])));
  assert.strictEqual(H.fileCatCmd('/etc/a;b'), ''); assert.ok(H.fileCatCmd('/etc/hosts').startsWith('head -c'));
});
test('ansible history filters and replay never reuse masked secrets', () => {
  const AN = require('../src/core/ansible.js');
  const e1 = AN.historyEntry({ playbook: 'a.yml', mode: 'run', limit: 'web', extraVars: { api_token: 'x', ver: '2' } }, ['w1'], { failed: true, changed: 1 }, 'log', 1000, 'Claude');
  const e2 = AN.historyEntry({ playbook: 'b.yml', mode: 'check', extraVars: {} }, ['db1'], { failed: false, changed: 0 }, 'log', 2000);
  assert.strictEqual(e1.by, 'Claude'); assert.strictEqual(e2.by, 'вы'); assert.strictEqual(e1.params.extraVars.api_token, '***');
  assert.strictEqual(AN.replayParams(e1.params).extraVars.api_token, ''); assert.strictEqual(AN.replayParams(e1.params).extraVars.ver, '2');
  assert.deepStrictEqual(AN.filterHistory([e1, e2], { onlyFailed: true }).map((x) => x.params.playbook), ['a.yml']);
  assert.deepStrictEqual(AN.filterHistory([e1, e2], { by: 'вы' }).map((x) => x.params.playbook), ['b.yml']);
  assert.deepStrictEqual(AN.filterHistory([e1, e2], { q: 'db1' }).map((x) => x.params.playbook), ['b.yml']);
});
test('host notes are searched by the host filter', () => {
  const T = require('../src/core/tree.js');
  const st = (notes) => ({ hosts: { a: { alias: 'a', tags: [], notes } }, folders: {}, root: [], ui: {} });
  const find = (notes, q) => T.flatten(Object.assign(T.emptyState(), { hosts: { a: { alias: 'a', hostName: '', tags: [], notes } } }), { q, tags: [], fav: false }).filter((r) => r.kind === 'host').length;
  assert.strictEqual(find({ text: 'перезапуск по пятницам', items: [{ t: 'проверить бэкап' }] }, 'бэкап'), 1);
  assert.strictEqual(find(undefined, 'бэкап'), 0);
});
test('free-text masking for host output', () => {
  const m = H.maskText('app: token=ABCDEFGHIJKLMNOP12345678 failed\nurl https://u:hunter2@git.example.com/x\nAuthorization: Bearer abcdefgh12345678\npassword: "p w"\nid 0123456789abcdef0123456789abcdef01234567x9 ok\nsha ' + 'a'.repeat(64) + '\n-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----\nplain line /var/lib/docker/overlay2/x');
  assert.ok(!/ABCDEFGHIJKLMNOP|hunter2|abcdefgh12345678|p w|MIIE|0123456789abcdef0123456789abcdef01234567x9/.test(m), m);
  assert.ok(/plain line \/var\/lib\/docker\/overlay2\/x/.test(m) && m.includes('a'.repeat(64)) && /failed/.test(m));
});
test('secret paths on hosts are never read or hashed', () => {
  for (const s of ['/etc/shadow', '/etc/gshadow-', '/root/.ssh/id_rsa', '/home/u/.ssh/id_ed25519', '/etc/ssl/private/a.pem', '/srv/app/.env', '/srv/app/.env.prod', '/etc/app/vault.yml', '/etc/x/api_token', '/root/.pgpass', '/etc/app/credentials.json', '/etc/nginx/.htpasswd']) { assert.ok(H.isSecretPath(s), s); assert.strictEqual(H.fileHashCmd([s]), '', s); assert.strictEqual(H.fileCatCmd(s), '', s); }
  for (const s of ['/etc/hosts', '/etc/nginx/nginx.conf', '/root/.ssh/authorized_keys', '/etc/ssh/sshd_config', '/etc/passwd']) assert.ok(!H.isSecretPath(s), s);
});

test('preflight: no inventory read means the host list is unknown, not «all of inventory»', () => {
  const r = A.preflight({ mode: 'run' }, [], {}, null, 'x', 1e6, { inventoryRead: false });
  assert.ok(r.lines.some((l) => /Хостов: неизвестно/.test(l)), r.lines.join('\n'));
  assert.ok(!r.lines.some((l) => /все из inventory/.test(l)));
  assert.ok(A.preflight({ mode: 'run' }, [], {}, null, 'x', 1e6).lines.some((l) => /Хостов: все из inventory/.test(l)));
});

test('notifications: do not spam done/ask on TUI redraws while waiting for user input, re-arm after lastInput', () => {
  const base = { id: 'c1', kind: 'claude', title: 'claude · proj', alive: true, got: true, lastInput: 0 };
  let mem = {};
  // Busy for 10s, then idle -> single "done" notification
  let r = A.transitions(mem, [{ ...base, lastOut: 1000 }], 1500); mem = r.next; assert.deepStrictEqual(r.events, []);
  r = A.transitions(mem, [{ ...base, lastOut: 10000 }], 10500); mem = r.next; assert.deepStrictEqual(r.events, []);
  r = A.transitions(mem, [{ ...base, lastOut: 10000, tail: '✻ Cooked for 10s\n❯' }], 15000); mem = r.next; assert.strictEqual(r.events.length, 1); assert.strictEqual(r.events[0].kind, 'done');

  // TUI emits periodic redraws making busy->idle repeat without user input -> NO spam
  r = A.transitions(mem, [{ ...base, lastOut: 20000 }], 21000); mem = r.next; assert.deepStrictEqual(r.events, []);
  r = A.transitions(mem, [{ ...base, lastOut: 29000 }], 30000); mem = r.next; assert.deepStrictEqual(r.events, []);
  r = A.transitions(mem, [{ ...base, lastOut: 29000 }], 35000); mem = r.next; assert.deepStrictEqual(r.events, []);

  // Same for ask: fires once, flickering busy->ask without user input must NOT spam
  r = A.transitions(mem, [{ ...base, lastOut: 40000, tail: 'Do you want to proceed?' }], 42000); mem = r.next;
  assert.strictEqual(r.events.length, 1); assert.strictEqual(r.events[0].kind, 'ask');
  r = A.transitions(mem, [{ ...base, lastOut: 45000, tail: 'Do you want to proceed?' }], 46000); mem = r.next; assert.deepStrictEqual(r.events, []);
  r = A.transitions(mem, [{ ...base, lastOut: 45000, tail: 'Do you want to proceed?' }], 48000); mem = r.next; assert.deepStrictEqual(r.events, []);

  // User sends input -> re-arms notifications for the next turn
  const turn2 = { ...base, lastInput: 50000 };
  r = A.transitions(mem, [{ ...turn2, lastOut: 50500, tail: 'Working...' }], 51000); mem = r.next; assert.deepStrictEqual(r.events, []);
  r = A.transitions(mem, [{ ...turn2, lastOut: 59500, tail: 'Done.' }], 60000); mem = r.next; assert.deepStrictEqual(r.events, []);
  r = A.transitions(mem, [{ ...turn2, lastOut: 59500, tail: '✻ Worked for 1m 20s\n❯' }], 65000); mem = r.next;
  assert.strictEqual(r.events.length, 1); assert.strictEqual(r.events[0].kind, 'done');
});

test('isVisibleOutput and isUserInput filter ANSI noise and terminal query replies', () => {
  assert.strictEqual(A.isVisibleOutput('\x1b[?25h\x1b[0m\r\n'), false);
  assert.strictEqual(A.isVisibleOutput('\x1b]0;Claude Code\x07'), false);
  assert.strictEqual(A.isVisibleOutput('\x1b[32mOK\x1b[0m'), true);
  assert.strictEqual(A.isUserInput('\x1b[12;40R'), false);
  assert.strictEqual(A.isUserInput('\x1b[I'), false);
  assert.strictEqual(A.isUserInput('\x1b[?1;2c'), false);
  assert.strictEqual(A.isUserInput('\x1b[<64;10;20M'), false);
  assert.strictEqual(A.isUserInput('\x1bP>|kitty\x1b\\'), false);
  assert.strictEqual(A.isUserInput('y\r'), true);
});

test('Claude completion ignores stale output from before the submitted turn', () => {
  const tab = {
    id: 'stale', kind: 'claude', cli: 'claude', alive: true, got: true,
    claudeSubmitAt: 5000, lastOut: 4000,
    statusScreen: '✻ Worked for 9s\n─────────────────\n❯\n─────────────────',
  };
  const busy = { stale: { state: 'busy', busySince: 1000 } };
  assert.deepStrictEqual(A.transitions(busy, [tab], 15000).events, []);
  const fresh = { ...tab, lastOut: 9000 };
  assert.strictEqual(A.transitions(busy, [fresh], 15000).events[0].kind, 'done');
});

test('Claude overview does not silently skip non-ASCII state labels', () => {
  const W = require('../src/core/worktree');
  const banner = ['     Claude Code v2.1.348', '     1 ожидание', '',
    'enter to open · esc to return · ctrl+c twice to exit'];
  assert.strictEqual(W.claudeOverview(banner), 'active');
});

test('Claude session list with only completed conversations does not warn or notify', () => {
  const W = require('../src/core/worktree');
  const banner = ['     Claude Code v2.1.348', '     New sessions: model · ~/project',
    '     78 completed', '', 'Your session moved to the background · enter to open · esc to return · ctrl+c twice to exit',
    '', 'Completed', '  A saved conversation mentions Esc to cancel'];
  assert.strictEqual(W.claudeOverview(banner), 'completed');
  assert.strictEqual(W.claudeOverview(banner.map(line => line.replace('78 completed', '1 running · 78 completed'))), 'active');
  assert.strictEqual(W.claudeOverview(banner.slice(6)), null);
  const tab = {
    id: 'manager', kind: 'claude', cli: 'claude', title: 'Claude', pty: {}, alive: true, got: true,
    lastOut: 20000, statusScreen: '✻ Worked for 20s\n❯', claudeOverview: 'completed', claudeSubmitAt: 0,
  };
  assert.strictEqual(W.sessionState(tab, 20001).id, 'overview');
  assert.strictEqual(W.tabNeedsCloseWarning(tab, 20001), false);
  assert.strictEqual(W.tabNeedsCloseWarning({ ...tab, claudeOverview: 'active' }, 20001), true);
  const result = A.transitions({ manager: { state: 'busy', busySince: 1000 } }, [tab], 26000);
  assert.deepStrictEqual(result.events, []);
  const redrawn = { ...tab, claudeOverview: null, lastOut: 30000 };
  const busy = A.transitions(result.next, [redrawn], 30100);
  assert.deepStrictEqual(A.transitions(busy.next, [redrawn], 40000).events, []);
});

test('Claude completion needs a current footer and one submitted turn per notification', () => {
  const tab = {
    id: 'claude', kind: 'claude', cli: 'claude', alive: true, got: true,
    lastInput: 2000, claudeSubmitAt: 2000, lastOut: 11500,
    tail: '✻ Worked for 9s\n❯', statusScreen: 'An old transcript without a prompt',
  };
  const busy = { claude: { state: 'busy', busySince: 2500 } };
  assert.deepStrictEqual(A.transitions(busy, [tab], 17000).events, []);
  const ready = { ...tab, statusScreen: '✻ Worked for 9s\n─────────────────\n❯\n─────────────────' };
  const first = A.transitions(busy, [ready], 17000);
  assert.equal(first.events[0].kind, 'done');
  const redraw = { ...ready, lastInput: 17500, lastOut: 18000 };
  const again = A.transitions(first.next, [redraw], 18100);
  assert.deepStrictEqual(A.transitions(again.next, [redraw], 30000).events, []);
});

test('Claude overview ignores Needs input placeholders only when every advertised request is accounted for', () => {
  const W = require('../src/core/worktree');
  const banner = ['     Claude Code v2.1.348', '     New sessions: model · ~/project',
    '     1 awaiting input · 75 completed', '',
    'Your session moved to the background · enter to open · esc to return · ctrl+c twice to exit and keep it running',
    '', 'Needs input', '❯ ✻ Storage check          No response requested.           8s',
    '', 'Completed', '  An older conversation'];
  assert.equal(W.claudeOverview(banner), 'no-request');
  const claude = { id: 'c', kind: 'claude', cli: 'claude', alive: true, got: true, pty: {}, claudeOverview: 'no-request' };
  assert.equal(W.tabNeedsCloseWarning(claude), false);
  assert.deepEqual(A.transitions({}, [claude]).events, []);
  assert.equal(W.claudeOverview(banner.map(line => line.replace('No response requested.', 'Allow this command?'))), 'active');
  assert.equal(W.claudeOverview(banner.map(line => line.replace('1 awaiting input', '2 awaiting input'))), 'active');
  assert.equal(W.claudeOverview(banner.map(line => line.replace('1 awaiting input', '1 running · 1 awaiting input'))), 'active');
  assert.equal(W.claudeOverview(banner.slice(0, 7)), 'active');
});

test('opening the Claude overview and typing do not rearm an already notified request', () => {
  const tab = { id: 'c', kind: 'claude', cli: 'claude', alive: true, got: true, lastOut: 500,
    statusScreen: 'Do you want to proceed?', claudeSubmitAt: 200, lastInput: 200 };
  const first = A.transitions({}, [tab], 3000);
  assert.equal(first.events[0].kind, 'ask');
  const overview = A.transitions(first.next, [{ ...tab, claudeSubmitAt: 0, claudeOverview: 'no-request' }], 4000);
  const back = A.transitions(overview.next, [{ ...tab, claudeSubmitAt: 0, lastInput: 4500 }], 5000);
  assert.deepEqual(back.events, []);
  const submitted = { ...tab, claudeSubmitAt: 6000, lastInput: 6000, lastOut: 6200 };
  const busy = A.transitions(back.next, [{ ...submitted, statusScreen: 'Esc to interrupt' }], 6300);
  const next = A.transitions(busy.next, [submitted], 9000);
  assert.equal(next.events[0].kind, 'ask');
});
