'use strict';
// Commit history: parsing of `git log` and the lane layout of the graph. Pure functions.

// git log --all --date-order --format=LOG_FORMAT
const LOG_FORMAT = '%H%x09%P%x09%an%x09%at%x09%D%x09%s';
function parseRefs(d) {
  const out = [];
  for (const raw of String(d || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    if (raw.startsWith('tag: ')) out.push({ name: raw.slice(5), kind: 'tag' });
    else if (raw.startsWith('HEAD -> ')) out.push({ name: raw.slice(8), kind: 'local', current: true });
    else if (raw === 'HEAD') out.push({ name: 'HEAD', kind: 'head' });
    else if (/\/HEAD$/.test(raw)) continue;
    else if (raw.startsWith('refs/')) continue;
    else out.push({ name: raw, kind: raw.includes('/') ? 'remote' : 'local' });
  }
  return out;
}
function parseLog(text) {
  const list = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line) continue; const f = line.split('\t'); if (!/^[0-9a-f]{40}$/.test(f[0])) continue;
    list.push({ hash: f[0], short: f[0].slice(0, 7), parents: f[1] ? f[1].split(' ') : [], author: f[2] || '', time: (+f[3] || 0) * 1000, refs: parseRefs(f[4]), subject: f.slice(5).join('\t') });
  }
  return list;
}
// Lanes: for every commit, its column, the lanes passing through, the lanes that end in it and the columns of its parents.
function layout(commits) {
  const lanes = []; const rows = []; let maxW = 1;
  for (const c of commits) {
    let col = lanes.indexOf(c.hash); const isNew = col < 0;
    if (isNew) { col = lanes.indexOf(null); if (col < 0) col = lanes.length; lanes[col] = c.hash; }
    const before = lanes.slice();
    const ends = []; lanes.forEach((h, i) => { if (h === c.hash && i !== col) { ends.push(i); lanes[i] = null; } });
    const parentCols = [];
    if (!c.parents.length) lanes[col] = null;
    else {
      c.parents.forEach((p, k) => {
        let at = lanes.indexOf(p);
        if (k === 0) { if (at < 0 || at === col) { lanes[col] = p; at = col; } else lanes[col] = null; }
        else if (at < 0) { at = lanes.indexOf(null); if (at < 0) at = lanes.length; lanes[at] = p; }
        parentCols.push(at);
      });
    }
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    const width = Math.max(before.length, lanes.length, col + 1, ...parentCols.map((x) => x + 1)); if (width > maxW) maxW = width;
    rows.push({ hash: c.hash, col, isNew, before, ends, parentCols, through: before.map((h, i) => (h !== null && i !== col && !ends.includes(i) ? i : -1)).filter((i) => i >= 0), width });
  }
  return { rows, width: maxW };
}
module.exports = { LOG_FORMAT, parseRefs, parseLog, layout };
