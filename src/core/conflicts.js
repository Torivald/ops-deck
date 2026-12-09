'use strict';
// Merge conflicts: parsing of conflict markers, resolving blocks, and the state of an unfinished operation.
// Pure functions, no I/O: the app reads files and runs git. Text is handled with "\n" only (the app converts line endings back on save).

// text -> [{type:'text', lines} | {type:'conflict', ours, theirs, base|null, oursLabel, theirsLabel, baseLabel, start}]
// `start` is the 0-based line of the opening marker. A broken block (no closing marker) stays plain text.
function parseConflicts(text) {
  const lines = String(text).split('\n'); const segs = []; let buf = []; let i = 0;
  const flush = () => { if (buf.length) { segs.push({ type: 'text', lines: buf }); buf = []; } };
  while (i < lines.length) {
    const l = lines[i];
    if (/^<{7}( |$)/.test(l)) {
      let mode = 'ours'; let j = i + 1; let ok = false; const ours = []; const base = []; const theirs = []; let hasBase = false; let baseLabel = ''; let theirsLabel = '';
      for (; j < lines.length; j++) {
        const x = lines[j];
        if (mode === 'ours' && /^\|{7}( |$)/.test(x)) { mode = 'base'; hasBase = true; baseLabel = x.slice(8); continue; }
        if (mode !== 'theirs' && /^={7}$/.test(x)) { mode = 'theirs'; continue; }
        if (mode === 'theirs' && /^>{7}( |$)/.test(x)) { theirsLabel = x.slice(8); ok = true; break; }
        (mode === 'ours' ? ours : mode === 'base' ? base : theirs).push(x);
      }
      if (!ok) { buf.push(l); i++; continue; }
      flush(); segs.push({ type: 'conflict', ours, theirs, base: hasBase ? base : null, oursLabel: l.slice(8), theirsLabel, baseLabel, start: i }); i = j + 1; continue;
    }
    buf.push(l); i++;
  }
  flush(); return segs;
}

const mark = (m, label) => (label ? m + ' ' + label : m);
// choice: 'ours' | 'theirs' | 'both' (ours, then theirs) | 'both-rev' | null (keep the markers)
function renderSegments(segs, choices) {
  const out = []; let n = 0;
  for (const s of segs) {
    if (s.type === 'text') { out.push(...s.lines); continue; }
    const c = choices ? choices[n] : null; n++;
    if (c === 'ours') out.push(...s.ours);
    else if (c === 'theirs') out.push(...s.theirs);
    else if (c === 'both') out.push(...s.ours, ...s.theirs);
    else if (c === 'both-rev') out.push(...s.theirs, ...s.ours);
    else { out.push(mark('<<<<<<<', s.oursLabel), ...s.ours); if (s.base) out.push(mark('|||||||', s.baseLabel), ...s.base); out.push('=======', ...s.theirs, mark('>>>>>>>', s.theirsLabel)); }
  }
  return out.join('\n');
}
const conflictsOf = (text) => parseConflicts(text).filter((s) => s.type === 'conflict');
const countConflicts = (text) => conflictsOf(text).length;
// Resolve the n-th remaining block (0-based) and keep every other block as it is.
function applyChoice(text, index, choice) {
  const segs = parseConflicts(text); const cs = segs.filter((s) => s.type === 'conflict');
  if (index < 0 || index >= cs.length) return String(text);
  return renderSegments(segs, cs.map((_, k) => (k === index ? choice : null)));
}
function applyAll(text, choice) { const segs = parseConflicts(text); return renderSegments(segs, segs.filter((s) => s.type === 'conflict').map(() => choice)); }

// What `git status` says about a conflicted file (XY): what happened and what has to be decided.
const KINDS = {
  UU: { text: 'изменён у обоих', markers: true }, AA: { text: 'добавлен у обоих', markers: true },
  AU: { text: 'добавлен у вас', markers: false }, UA: { text: 'добавлен на другой стороне', markers: false },
  DU: { text: 'удалён у вас, изменён на другой стороне', markers: false }, UD: { text: 'изменён у вас, удалён на другой стороне', markers: false },
  DD: { text: 'удалён у обоих', markers: false },
};
const isConflict = (xy) => Object.prototype.hasOwnProperty.call(KINDS, xy);
const conflictKind = (xy) => KINDS[xy] || { text: 'конфликт', markers: true };

// Unfinished operation: `has` says which of these exist in the git directory.
function opState(has) {
  const h = has || {};
  if (h['rebase-merge'] || h['rebase-apply']) return 'rebase';
  if (h.MERGE_HEAD) return 'merge';
  if (h.REVERT_HEAD) return 'revert';
  if (h.CHERRY_PICK_HEAD) return 'cherry-pick';
  return '';
}
const OP_FILES = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'];
// git arguments (without -C): abort and continue. The editor is switched off so nothing waits for input.
const OPS = {
  merge: { title: 'слияние', abort: ['merge', '--abort'], cont: ['-c', 'core.editor=true', 'commit', '--no-edit'] },
  rebase: { title: 'rebase', abort: ['rebase', '--abort'], cont: ['-c', 'core.editor=true', 'rebase', '--continue'] },
  'cherry-pick': { title: 'cherry-pick', abort: ['cherry-pick', '--abort'], cont: ['-c', 'core.editor=true', 'cherry-pick', '--continue'] },
  revert: { title: 'revert', abort: ['revert', '--abort'], cont: ['-c', 'core.editor=true', 'revert', '--continue'] },
};
// Pull that merges instead of failing when the branches have diverged.
const pullMergeArgs = () => ['pull', '--no-rebase', '--no-edit'];

module.exports = { parseConflicts, renderSegments, conflictsOf, countConflicts, applyChoice, applyAll, conflictKind, isConflict, opState, OP_FILES, OPS, pullMergeArgs };
