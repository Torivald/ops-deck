'use strict';
// Downloads a curated set of JSON schemas from the SchemaStore catalog into desktop/schemas (committed, so the app works offline).
const fs = require('fs'); const path = require('path');
const out = path.join(__dirname, '..', 'desktop', 'schemas');
const WANT = [
  ['gitlab-ci', 'gitlab-ci', 'always'], ['docker-compose.yml', 'docker-compose', 'always'], ['GitHub Workflow', 'github-workflow', 'always'], ['GitHub Action', 'github-action', 'always'],
  ['prometheus.json', 'prometheus', 'always'], ['prometheus.rules.json', 'prometheus-rules', 'always'], ['prometheus-alertmanager.json', 'alertmanager', 'always'], ['.pre-commit-config.yml', 'pre-commit', 'always'], ['yamllint', 'yamllint', 'always'], ['Helm Chart.yaml', 'helm-chart', 'always'], ['openapi.json', 'openapi', 'always'],
  ['Ansible Playbook', 'ansible-playbook', 'ansible'], ['Ansible Tasks File', 'ansible-tasks', 'ansible'], ['Ansible Vars File', 'ansible-vars', 'ansible'], ['Ansible Meta', 'ansible-meta', 'ansible'], ['Ansible Requirements', 'ansible-requirements', 'ansible'], ['Ansible Inventory', 'ansible-inventory', 'ansible'],
];
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const cat = await (await fetch('https://www.schemastore.org/api/json/catalog.json')).json(); const index = []; const cache = {};
  for (const [name, id, group] of WANT) {
    const e = cat.schemas.find((s) => s.name === name); if (!e) { console.log('no catalog entry', name); continue; }
    const [url, frag] = e.url.split('#'); try { if (!cache[url]) { const r = await fetch(url); if (!r.ok) throw new Error(r.status); cache[url] = await r.text(); } } catch (x) { console.log('fail', id, x.message); continue; }
    fs.writeFileSync(path.join(out, id + '.json'), cache[url]); index.push({ id, name, group, fileMatch: e.fileMatch || [], ref: frag || '', source: e.url });
  }
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(index, null, 1)); console.log(index.length + ' schemas', fs.readdirSync(out).length);
})();
