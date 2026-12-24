'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { installPlan, installLinuxPackage } = require('../linux-update');

const packaged = (extension) => path.resolve('Test Downloads', 'Ops Deck.' + extension);
const resolver = (...available) => (name) => available.includes(name) ? '/usr/bin/' + name : '';

test('Linux updates pass the package path as one argument to a trusted package manager', () => {
  const file = packaged('deb');
  assert.deepEqual(installPlan('deb', file, { resolve: resolver('apt-get', 'pkexec'), uid: 1000 }), {
    command: '/usr/bin/pkexec',
    args: ['--disable-internal-agent', '/usr/bin/apt-get', 'install', '-y', '--', file],
  });
  assert.deepEqual(installPlan('rpm', packaged('rpm'), { resolve: resolver('zypper'), uid: 0 }), {
    command: '/usr/bin/zypper',
    args: ['--non-interactive', 'install', '--', packaged('rpm')],
  });
});

test('Linux update fails if polkit is missing or the cached package is invalid', () => {
  assert.throws(() => installPlan('deb', packaged('deb'), { resolve: resolver('apt-get'), uid: 1000 }), /pkexec/);
  assert.throws(() => installPlan('deb', packaged('rpm'), { resolve: resolver('apt-get'), uid: 0 }), /Сначала скачайте/);
});

test('pkexec failure is reported and never followed by a dependency repair command', async () => {
  let executions = 0;
  for (const [code, message] of [[126, /отменён/], [127, /графический агент/]]) {
    const run = async () => { executions++; throw Object.assign(new Error('pkexec failed'), { code }); };
    await assert.rejects(installLinuxPackage('deb', packaged('deb'), {
      run, resolve: resolver('apt-get', 'pkexec'), uid: 1000,
    }), message);
  }
  assert.equal(executions, 2);
});
