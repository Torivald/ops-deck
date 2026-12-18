'use strict';
// Pure logic for systemd units, timers, crontab inspection, safe unit actions, and sudo wrapping.

const UNIT_RE = /^[A-Za-z0-9@._:-]{1,180}$/;
const ACTIONS = ['start', 'stop', 'restart', 'reload'];

function q(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

const SUDO_CHECK_CMD = "echo \"UID=$(id -u)\"; (sudo -n true 2>/dev/null && echo 'SUDO=NOPASS') || (id -nG 2>/dev/null | grep -Eq '(^| )(sudo|wheel|admin)( |$)' && echo 'SUDO=GROUP' || (command -v sudo >/dev/null 2>&1 && echo 'SUDO=MAYBE' || echo 'SUDO=NONE'))";

function parseSudoCheck(stdout) {
  const txt = String(stdout || '');
  const uidM = /UID=(\d+)/.exec(txt);
  const sudoM = /SUDO=(NOPASS|GROUP|MAYBE|NONE)/.exec(txt);
  const isRoot = !!(uidM && uidM[1] === '0');
  const mode = sudoM ? sudoM[1] : 'NONE';
  return {
    isRoot,
    nopass: isRoot || mode === 'NOPASS',
    hasGroup: mode === 'GROUP',
    canSudo: isRoot || mode === 'NOPASS' || mode === 'GROUP' || mode === 'MAYBE',
    mode: isRoot ? 'ROOT' : mode,
  };
}

function wrapSudo(cmd, opts) {
  const o = opts || {};
  const raw = String(cmd || '').trim();
  if (!o.useSudo || o.isRoot) return raw;
  if (o.withPassword) return "sudo -S -p '' -- sh -c " + q(raw);
  return 'sudo -n -- sh -c ' + q(raw);
}

function validateUnit(unit) {
  const u = String(unit || '').trim();
  if (!UNIT_RE.test(u) || u.startsWith('-')) throw new Error('недопустимое имя юнита: ' + u);
  return u;
}

function listUnitsCmd() {
  return 'systemctl list-units --type=service --all --no-pager --no-legend --plain 2>&1';
}

function parseUnits(stdout) {
  const out = [];
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.replace(/^[\s●*]+/, '').trim();
    if (!line) continue;
    const m = /^(\S+\.service)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(line);
    if (!m) continue;
    out.push({
      unit: m[1],
      load: m[2],
      active: m[3],
      sub: m[4],
      description: (m[5] || '').trim(),
      failed: m[3] === 'failed' || m[4] === 'failed',
    });
  }
  out.sort((a, b) => (b.failed - a.failed) || a.unit.localeCompare(b.unit));
  return out;
}

function filterUnits(units, opts) {
  const o = opts || {};
  const st = String(o.state || 'all');
  const qText = String(o.query || '').trim().toLowerCase();
  return (units || []).filter((u) => {
    if (st === 'failed' && !u.failed) return false;
    if (st === 'active' && u.active !== 'active') return false;
    if (qText && !(u.unit + ' ' + u.description + ' ' + u.sub + ' ' + u.active).toLowerCase().includes(qText)) return false;
    return true;
  });
}

function catUnitCmd(unit) {
  return 'systemctl cat --no-pager ' + q(validateUnit(unit)) + ' 2>&1';
}

function unitActionCmd(unit, action) {
  const act = String(action || '').trim().toLowerCase();
  if (!ACTIONS.includes(act)) throw new Error('недопустимое действие systemd: ' + act);
  return 'systemctl ' + act + ' ' + q(validateUnit(unit)) + ' 2>&1';
}

function listTimersCmd() {
  return 'systemctl list-timers --all --no-pager --no-legend 2>&1';
}

function parseTimers(stdout) {
  const out = [];
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^\d+\s+timers listed/i.test(line)) continue;
    // Columns separated by 2+ spaces: NEXT, LEFT, LAST, PASSED, UNIT, ACTIVATES
    const cols = line.split(/\s{2,}/).map((c) => c.trim());
    if (cols.length >= 5) {
      const unitCol = cols.find((c) => /\.timer$/i.test(c)) || cols[cols.length - 2] || '';
      const actCol = cols[cols.length - 1] !== unitCol ? cols[cols.length - 1] : '';
      out.push({
        next: cols[0] || 'n/a',
        left: cols[1] || '',
        last: cols[2] || '',
        passed: cols[3] || '',
        unit: unitCol,
        activates: actCol,
      });
    }
  }
  return out;
}

function crontabCmd() {
  return 'echo "===USER==="; crontab -l 2>/dev/null; echo "===ETC==="; cat /etc/crontab 2>/dev/null; echo "===CROND==="; head -n 40 /etc/cron.d/* 2>/dev/null';
}

function parseCrontab(stdout) {
  const out = [];
  let source = 'user';
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line === '===USER===') { source = 'crontab (user)'; continue; }
    if (line === '===ETC===') { source = '/etc/crontab'; continue; }
    if (line === '===CROND===') { source = '/etc/cron.d'; continue; }
    const hdr = /^==> (.+) <==$/.exec(line);
    if (hdr) { source = hdr[1]; continue; }
    if (line.startsWith('#') || /^[A-Za-z_]\w*\s*=/.test(line)) continue;
    const m = /^(@\w+|\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/.exec(line);
    if (m) out.push({ schedule: m[1], command: m[2].trim(), source });
  }
  return out;
}

module.exports = {
  ACTIONS,
  SUDO_CHECK_CMD,
  q,
  parseSudoCheck,
  wrapSudo,
  validateUnit,
  listUnitsCmd,
  parseUnits,
  filterUnits,
  catUnitCmd,
  unitActionCmd,
  listTimersCmd,
  parseTimers,
  crontabCmd,
  parseCrontab,
};
