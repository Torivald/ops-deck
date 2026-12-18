'use strict';
// Cross-platform notification manager for Ops Deck desktop shell.
// Supports replacing notifications in-place by (group, tag) and forcefully removing them when resolved.
// On Windows, tagged notifications use WinRT ToastNotificationManager (explicit Tag/Group + History.Remove)
// serialized on a queue with generation checks, falling back to Electron Notification + close().
const cp = require('child_process');

const DEFAULT_GROUP = 'ops-deck';

const xmlEsc = (s) => String(s || '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

function sanitizeId(s, fallback = '') {
  const cleaned = String(s || '').trim().replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 64);
  return cleaned || fallback;
}

function encodePs(script) {
  return Buffer.from(String(script), 'utf16le').toString('base64');
}

function buildToastXml({ title, body, req, linkFor, silent, launchAction }) {
  const safeReq = req && /^[\w.-]{1,100}$/.test(req) ? req : '';
  const openUrl = xmlEsc(
    safeReq
      ? linkFor({ type: 'request', id: safeReq, act: 'open' })
      : linkFor(launchAction || { type: 'attention' }) || 'opsdeck://show'
  );
  const actions = safeReq
    ? '<action content="Открыть" activationType="protocol" arguments="' + openUrl + '"/>'
      + '<action content="Отклонить" activationType="protocol" arguments="' + xmlEsc(linkFor({ type: 'request', id: safeReq, act: 'deny' })) + '"/>'
    : '<action content="Открыть" activationType="protocol" arguments="' + openUrl + '"/>';
  const audio = silent ? '<audio silent="true"/>' : '';
  return '<toast activationType="protocol" launch="' + openUrl + '">'
    + '<visual><binding template="ToastGeneric"><text>' + xmlEsc(title || 'Ops Deck') + '</text><text>' + xmlEsc(body || '') + '</text></binding></visual>'
    + '<actions>' + actions + '</actions>' + audio + '</toast>';
}

function winShowScript({ appId, tag, group, xml, silent }) {
  const b64 = Buffer.from(String(xml), 'utf8').toString('base64');
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    '[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]',
    '[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]',
    '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
    "$xml.LoadXml([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64 + "')))",
    '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
    "$toast.Tag = '" + sanitizeId(tag, 'default') + "'",
    "$toast.Group = '" + sanitizeId(group, DEFAULT_GROUP) + "'",
    silent ? '$toast.SuppressPopup = $true' : '$toast.SuppressPopup = $false',
    "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('" + sanitizeId(appId, 'io.github.torivald.opsdeck') + "').Show($toast)",
  ];
  return lines.join('\n');
}

function winRemoveScript({ appId, tag, group }) {
  const safeApp = sanitizeId(appId, 'io.github.torivald.opsdeck');
  const safeGroup = sanitizeId(group, DEFAULT_GROUP);
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    '[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]',
  ];
  if (tag) {
    lines.push("[Windows.UI.Notifications.ToastNotificationManager]::History.Remove('" + sanitizeId(tag, 'default') + "', '" + safeGroup + "', '" + safeApp + "')");
  } else {
    lines.push("[Windows.UI.Notifications.ToastNotificationManager]::History.RemoveGroup('" + safeGroup + "', '" + safeApp + "')");
  }
  return lines.join('\n');
}

function defaultRunPs(script) {
  return new Promise((resolve, reject) => {
    cp.execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encodePs(script)],
      { windowsHide: true, timeout: 8000 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(String((stderr || err.message || err)).trim()));
        else resolve(String(stdout || ''));
      }
    );
  });
}

function createNotifier({
  Notification,
  platform = process.platform,
  appId = 'io.github.torivald.opsdeck',
  linkFor = () => 'opsdeck://show',
  dispatch = () => {},
  dlog = () => {},
  isTest = () => false,
  runPs = defaultRunPs,
} = {}) {
  const activeElectron = new Map(); // key -> Notification
  const activeWinRt = new Map();    // key -> { tag, group }
  const gen = new Map();            // key -> monotonic counter
  let winChain = Promise.resolve();

  const keyOf = (group, tag) => group + ':' + tag;
  const enqueueWin = (fn) => {
    const p = winChain.then(fn, fn);
    winChain = p.catch(() => {});
    return p;
  };

  function closeElectronKey(key) {
    const prev = activeElectron.get(key);
    if (!prev) return;
    activeElectron.delete(key);
    try { prev.close(); } catch (e) { /* already closed */ }
  }

  function showElectron(n, key, xml) {
    if (!Notification || !Notification.isSupported()) throw new Error('уведомления не поддерживаются системой');
    if (key) closeElectronKey(key);
    const title = String((n && n.title) || 'Ops Deck');
    const body = String((n && n.body) || '');
    const req = n && n.request && /^[\w.-]{1,100}$/.test(n.request) ? n.request : '';
    const action = n && n.action ? n.action : req ? { type: 'request', id: req, act: 'open' } : null;
    const silent = !!(n && n.silent);
    let note;
    if (platform === 'win32' && xml) {
      note = new Notification({ toastXml: xml });
    } else if (req && platform === 'darwin') {
      note = new Notification({ title, body, silent, actions: [{ type: 'button', text: 'Отклонить' }], closeButtonText: 'Позже' });
      note.on('action', () => dispatch({ type: 'request', id: req, act: 'deny' }));
    } else {
      const opts = { title, body, silent, urgency: req ? 'critical' : 'normal' };
      if (platform === 'linux' && n && n.persist) opts.timeoutType = 'never';
      note = new Notification(opts);
    }
    note.on('click', () => dispatch(action || { type: 'show' }));
    if (key) {
      note.on('close', () => { if (activeElectron.get(key) === note) activeElectron.delete(key); });
      activeElectron.set(key, note);
    }
    note.show();
    return note;
  }

  function show(n) {
    if (!Notification || !Notification.isSupported()) throw new Error('уведомления не поддерживаются системой');
    const title = String((n && n.title) || 'Ops Deck');
    const body = String((n && n.body) || '');
    const req = n && n.request && /^[\w.-]{1,100}$/.test(n.request) ? n.request : '';
    const tag = sanitizeId(n && n.tag, '');
    const group = sanitizeId(n && n.group, DEFAULT_GROUP);
    const key = tag ? keyOf(group, tag) : '';
    const silent = !!(n && n.silent);
    const xml = platform === 'win32' && (req || tag)
      ? buildToastXml({ title, body, req, linkFor, silent, launchAction: n && n.action })
      : '';

    if (key) {
      const nextGen = (gen.get(key) || 0) + 1;
      gen.set(key, nextGen);
      if (platform === 'win32' && !isTest()) {
        closeElectronKey(key);
        activeWinRt.set(key, { tag, group });
        return enqueueWin(async () => {
          if (gen.get(key) !== nextGen) return;
          try {
            await runPs(winShowScript({ appId, tag, group, xml, silent }));
          } catch (e) {
            dlog('notify', 'WinRT toast fallback: ' + e.message);
            activeWinRt.delete(key);
            if (gen.get(key) !== nextGen) return;
            try { showElectron(n, key, xml); } catch (e2) { dlog('notify', 'fallback error: ' + e2.message); }
          }
        });
      }
    }
    showElectron(n, key, xml);
    return Promise.resolve();
  }

  function close(opts) {
    const tag = sanitizeId(opts && opts.tag, '');
    const group = sanitizeId(opts && opts.group, DEFAULT_GROUP);
    const tasks = [];

    if (tag) {
      const key = keyOf(group, tag);
      gen.set(key, (gen.get(key) || 0) + 1);
      closeElectronKey(key);
      const hadWinRt = activeWinRt.delete(key);
      if (platform === 'win32' && !isTest() && (hadWinRt || (opts && opts.force))) {
        tasks.push(enqueueWin(() => runPs(winRemoveScript({ appId, tag, group })).catch((e) => dlog('notify', 'WinRT remove: ' + e.message))));
      }
      return Promise.all(tasks);
    }

    // No tag: close all in the specified group (or everything if opts omitted)
    const filterGroup = opts && opts.group ? group : '';
    for (const key of [...activeElectron.keys()]) {
      if (!filterGroup || key.startsWith(filterGroup + ':')) {
        gen.set(key, (gen.get(key) || 0) + 1);
        closeElectronKey(key);
      }
    }
    const groupsToClear = new Set();
    for (const [key, meta] of [...activeWinRt.entries()]) {
      if (!filterGroup || meta.group === filterGroup) {
        gen.set(key, (gen.get(key) || 0) + 1);
        activeWinRt.delete(key);
        groupsToClear.add(meta.group);
      }
    }
    if (platform === 'win32' && !isTest()) {
      for (const g of groupsToClear) {
        tasks.push(enqueueWin(() => runPs(winRemoveScript({ appId, tag: '', group: g })).catch((e) => dlog('notify', 'WinRT removeGroup: ' + e.message))));
      }
    }
    return Promise.all(tasks);
  }

  function closeAll() { return close(); }

  return { show, close, closeAll, _state: () => ({ electron: activeElectron.size, winrt: activeWinRt.size }) };
}

module.exports = { DEFAULT_GROUP, xmlEsc, sanitizeId, encodePs, buildToastXml, winShowScript, winRemoveScript, createNotifier };
