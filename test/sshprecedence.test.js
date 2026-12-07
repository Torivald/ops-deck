'use strict';
// The user's own ssh config wins: Ops Deck writes nothing for hosts their names, masks or Match host lines cover.
const test = require('node:test');
const assert = require('node:assert');
const X = require('../src/core/sshconfig');

const main = 'Match all\nInclude config.d/*\n\nHost *\n    User base\n    Port 22\n';
const own = 'Host *.lab.vm db.lab.example\n    HostName %h\n    User ops\n    ProxyCommand sh -c "knock -v %h 1 2 3; exec nc %h %p"\n';

test('Include position is recorded so included masks come before Host *', () => {
  const p = X.parseConfig(main, 'config');
  assert.deepEqual(p.includeAt, [{ at: 0, values: ['config.d/*'] }]);
  assert.equal(p.entries[0].patterns[0], '*');
});

test('a new inventory host under the user\'s mask gets no managed block, even with an address', () => {
  const ex = X.parseConfig(own, 'lab');
  const r = X.renderManaged({ rules: [], hosts: [{ alias: 'new-01.lab.vm', hostName: '10.1.1.1', user: 'root' }, { alias: 'db.lab.example', hostName: '10.1.1.2' }, { alias: 'other.example', hostName: '10.9.9.9', user: 'root' }], existing: ex.entries, matches: [] });
  assert.equal(r.text.includes('new-01.lab.vm'), false);
  assert.equal(r.text.includes('db.lab.example'), false);
  assert.ok(r.text.includes('Host other.example\n    HostName 10.9.9.9\n    User root'));
});

test('Match host lines of the user cover hosts too', () => {
  const ex = X.parseConfig('Match host *.knock.vm exec "knock %h 1 2"\n', 'm');
  assert.equal(X.userCovers('a.knock.vm', ex.entries, ex.matches), true);
  assert.equal(X.userCovers('a.other.vm', ex.entries, ex.matches), false);
  const r = X.renderManaged({ rules: [], hosts: [{ alias: 'a.knock.vm', hostName: '10.0.0.1' }, { alias: 'b.knock.vm' }], existing: ex.entries, matches: ex.matches });
  assert.equal(/knock\.vm/.test(r.text), false);
});

test('a rule keeps only the options the user\'s config does not already set', () => {
  const ex = X.parseConfig(own, 'lab');
  const r = X.renderManaged({ rules: X.parseRulesText('*.lab.vm | User=admin | ForwardAgent=yes'), hosts: [], existing: ex.entries, matches: [] });
  assert.ok(r.text.includes('Host *.lab.vm\n    ForwardAgent yes'));
  assert.equal(r.text.includes('User admin'), false);
  const r2 = X.renderManaged({ rules: X.parseRulesText('*.lab.vm | User=admin'), hosts: [], existing: ex.entries, matches: [] });
  assert.equal(r2.text.includes('Host *.lab.vm'), false);
});

test('a bare Host * does not count as the user covering a host', () => {
  const ex = X.parseConfig(main, 'config');
  assert.equal(X.userCovers('x.example', ex.entries, ex.matches), false);
});

test('Ops Deck ssh config: the user config first, ours after it, the system config last; ~/.ssh/config itself is only included', () => {
  const t = X.wrapperConfig({ managed: '~/.ops-deck/ssh/managed' });
  const lines = t.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.deepEqual(lines, ['Include ~/.ssh/config', 'Match all', 'Include ~/.ops-deck/ssh/managed', 'Match all', 'Include /etc/ssh/ssh_config']);
  assert.equal(X.wrapperConfig({ win: true }).includes('/etc/ssh'), false);
});

test('sshCommand quotes a -F path with spaces for rsync -e', () => {
  assert.equal(X.sshCommand(['-F', 'C:/Users/Ivan Petrov/.ops-deck/ssh/config', '-o', 'User=a']), 'ssh -F "C:/Users/Ivan Petrov/.ops-deck/ssh/config" -o User=a');
});

test('only files Ops Deck wrote are moved out of ~/.ssh/config.d', () => {
  assert.equal(X.isManagedText('# Managed by Ops Deck. Do not edit by hand\nHost a\n'), true);
  assert.equal(X.isManagedText('Host a\n  User me\n'), false);
});
