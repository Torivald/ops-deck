'use strict';
// Update check against GitHub releases. Pure functions.
const REPO = 'Torivald/ops-deck';

function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-.]?([0-9A-Za-z.-]+))?/.exec(String(v || '').trim());
  return m ? { n: [+m[1], +m[2], +m[3]], pre: m[4] || '' } : null;
}
// -1, 0, 1; null if either is not a version. A pre-release is older than the same release.
function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] < y.n[i] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1; if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}
// `release` is the JSON of GET /repos/<repo>/releases/latest
function evaluate(current, release) {
  if (!release || !release.tag_name) return { state: 'none', text: 'На GitHub пока нет опубликованных релизов.' };
  const c = compareVersions(current, release.tag_name);
  if (c === null) return { state: 'unknown', text: 'Не удалось сравнить версии (' + current + ' и ' + release.tag_name + ').' };
  if (c < 0) return { state: 'newer', tag: release.tag_name, url: release.html_url, text: 'Доступна версия ' + release.tag_name + ' (у вас ' + current + ').' };
  return { state: 'current', text: 'Установлена актуальная версия ' + current + '.' };
}
const shouldCheck = (lastMs, now, hours = 24) => !lastMs || now - lastMs >= hours * 3600e3;
const releaseUrl = () => 'https://api.github.com/repos/' + REPO + '/releases/latest';

module.exports = { REPO, parseVersion, compareVersions, evaluate, shouldCheck, releaseUrl };
