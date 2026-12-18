'use strict';
const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('events');
const N = require('../notify.js');
const DL = require('../../src/core/deeplink.js');

function makeFakeNotification() {
  const instances = [];
  class FakeNotification extends EventEmitter {
    static isSupported() { return true; }
    constructor(opts) {
      super();
      this.opts = opts;
      this.shown = 0;
      this.closed = 0;
      instances.push(this);
    }
    show() { this.shown++; }
    close() { this.closed++; }
  }
  return { FakeNotification, instances };
}

test('buildToastXml creates single-request and grouped-batch XML without reminder scenario', () => {
  const single = N.buildToastXml({ title: 'Ops Deck', body: 'Ждёт <prod> & "test"', req: 'q1', linkFor: DL.linkFor, silent: false });
  assert.ok(!single.includes('scenario="reminder"'));
  assert.ok(single.includes('Ждёт &lt;prod&gt; &amp; &quot;test&quot;'));
  assert.ok(single.includes('opsdeck://request/q1/open'));
  assert.ok(single.includes('opsdeck://request/q1/deny'));
  assert.ok(!single.includes('silent="true"'));

  const batch = N.buildToastXml({ title: 'Ops Deck', body: '3 команды ждут подтверждения', req: '', linkFor: DL.linkFor, silent: true, launchAction: { type: 'attention' } });
  assert.ok(batch.includes('opsdeck://attention'));
  assert.ok(!batch.includes('Отклонить'));
  assert.ok(batch.includes('<audio silent="true"/>'));
});

test('winShowScript and winRemoveScript include tag, group, appId and History.Remove', () => {
  const show = N.winShowScript({ appId: 'io.github.torivald.opsdeck', tag: 'broker-ask', group: 'ops-deck-broker', xml: '<toast/>', silent: true });
  assert.ok(show.includes("$toast.Tag = 'broker-ask'"));
  assert.ok(show.includes("$toast.Group = 'ops-deck-broker'"));
  assert.ok(show.includes('$toast.SuppressPopup = $true'));
  assert.ok(show.includes("CreateToastNotifier('io.github.torivald.opsdeck').Show($toast)"));

  const rem = N.winRemoveScript({ appId: 'io.github.torivald.opsdeck', tag: 'broker-ask', group: 'ops-deck-broker' });
  assert.ok(rem.includes("History.Remove('broker-ask', 'ops-deck-broker', 'io.github.torivald.opsdeck')"));

  const remGroup = N.winRemoveScript({ appId: 'io.github.torivald.opsdeck', tag: '', group: 'ops-deck-broker' });
  assert.ok(remGroup.includes("History.RemoveGroup('ops-deck-broker', 'io.github.torivald.opsdeck')"));
});

test('win32 notifier serializes WinRT show/remove, skips stale queued shows, and avoids remove when inactive', async () => {
  const { FakeNotification } = makeFakeNotification();
  const scripts = [];
  let releaseFirst;
  const firstDone = new Promise((r) => { releaseFirst = r; });
  const runPs = async (script) => {
    scripts.push(script);
    if (scripts.length === 1) await firstDone;
    return '';
  };
  const notifier = N.createNotifier({ Notification: FakeNotification, platform: 'win32', linkFor: DL.linkFor, runPs });

  // Closing before anything is shown does not spawn PowerShell
  await notifier.close({ tag: 'broker-ask', group: 'ops-deck-broker' });
  assert.equal(scripts.length, 0);

  // Start first show and let it become in-flight, then queue a second show and close before second starts
  const p1 = notifier.show({ title: 'Ops Deck', body: 'first', tag: 'broker-ask', group: 'ops-deck-broker', request: 'q1' });
  await Promise.resolve();
  assert.equal(scripts.length, 1);
  const p2 = notifier.show({ title: 'Ops Deck', body: 'second', tag: 'broker-ask', group: 'ops-deck-broker', request: 'q2', silent: true });
  const pClose = notifier.close({ tag: 'broker-ask', group: 'ops-deck-broker' });

  releaseFirst();
  await Promise.all([p1, p2, pClose]);

  // First show ran, second was skipped as stale, then History.Remove ran after first finished
  assert.equal(scripts.length, 2);
  assert.ok(scripts[0].includes('.Show($toast)'));
  assert.ok(scripts[1].includes("History.Remove('broker-ask', 'ops-deck-broker'"));
  assert.deepStrictEqual(notifier._state(), { electron: 0, winrt: 0 });
});

test('win32 notifier falls back to Electron Notification and closes it on dismiss', async () => {
  const { FakeNotification, instances } = makeFakeNotification();
  const notifier = N.createNotifier({
    Notification: FakeNotification,
    platform: 'win32',
    linkFor: DL.linkFor,
    runPs: async () => { throw new Error('powershell blocked'); },
  });

  await notifier.show({ title: 'Ops Deck', body: 'fallback', tag: 'broker-ask', group: 'ops-deck-broker', request: 'q1' });
  assert.equal(instances.length, 1);
  assert.equal(instances[0].shown, 1);
  assert.equal(instances[0].closed, 0);

  await notifier.close({ tag: 'broker-ask', group: 'ops-deck-broker' });
  assert.equal(instances[0].closed, 1);
});

test('non-win32 notifier replaces existing notification by (group, tag) and closes on dismiss', async () => {
  const { FakeNotification, instances } = makeFakeNotification();
  const notifier = N.createNotifier({ Notification: FakeNotification, platform: 'linux', linkFor: DL.linkFor });

  await notifier.show({ title: 'Ops Deck', body: '1', tag: 'broker-ask', group: 'ops-deck-broker', request: 'q1' });
  assert.equal(instances.length, 1);
  assert.equal(instances[0].shown, 1);
  assert.equal(instances[0].closed, 0);

  await notifier.show({ title: 'Ops Deck', body: '2', tag: 'broker-ask', group: 'ops-deck-broker', silent: true });
  assert.equal(instances.length, 2);
  assert.equal(instances[0].closed, 1);
  assert.equal(instances[1].shown, 1);
  assert.equal(instances[1].closed, 0);

  await notifier.close({ tag: 'broker-ask', group: 'ops-deck-broker' });
  assert.equal(instances[1].closed, 1);
  assert.deepStrictEqual(notifier._state(), { electron: 0, winrt: 0 });
});

test('linux notifier passes timeoutType never when persist is set and clears state on user close', async () => {
  const { FakeNotification, instances } = makeFakeNotification();
  const notifier = N.createNotifier({ Notification: FakeNotification, platform: 'linux', linkFor: DL.linkFor });

  await notifier.show({ title: 'Ops Deck · claude', body: 'Claude закончил и ждёт ввода', tag: 'tab-1', group: 'claude-tab', persist: true });
  assert.equal(instances.length, 1);
  assert.equal(instances[0].opts.timeoutType, 'never');
  assert.deepStrictEqual(notifier._state(), { electron: 1, winrt: 0 });

  instances[0].emit('close');
  assert.deepStrictEqual(notifier._state(), { electron: 0, winrt: 0 });
});
