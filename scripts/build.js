'use strict';
// Builds dist/ops-deck.html: one self-contained page (core modules + app) for publishing as an artifact.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const wrap = (name, file) =>
  `(function(){var module={exports:{}};var require=function(p){return window.OpsCore[p.split('/').pop().replace(/\\.js$/,'')];};\n${fs.readFileSync(path.join(root, file), 'utf8')}\n;(window.OpsCore=window.OpsCore||{}).${name}=module.exports;})();`;
const mcpSrc = fs.readFileSync(path.join(root, 'src/broker/mcp.js'), 'utf8');
const core = [wrap('sshconfig', 'src/core/sshconfig.js'), wrap('tree', 'src/core/tree.js'), wrap('sessions', 'src/core/sessions.js'), wrap('inventory', 'src/core/inventory.js'), wrap('securecrt', 'src/core/securecrt.js'), wrap('broker', 'src/core/broker.js'), wrap('providers', 'src/core/providers.js'), wrap('claudecfg', 'src/core/claudecfg.js'), wrap('update', 'src/core/update.js'), wrap('localmodels', 'src/core/localmodels.js'), wrap('identity', 'src/core/identity.js'), wrap('importer', 'src/core/importer.js'), wrap('otherclients', 'src/core/otherclients.js'), wrap('usage', 'src/core/usage.js'), wrap('integrations', 'src/core/integrations.js'), wrap('gitlab', 'src/core/gitlab.js'), wrap('workday', 'src/core/workday.js'), wrap('jira', 'src/core/jira.js'), wrap('github', 'src/core/github.js'), wrap('snippets', 'src/core/snippets.js'), wrap('sessionlog', 'src/core/sessionlog.js'), wrap('components', 'src/core/components.js'), wrap('docker', 'src/core/docker.js'), wrap('ansible', 'src/core/ansible.js'), wrap('sftp', 'src/core/sftp.js'), wrap('validate', 'src/core/validate.js'), wrap('editor', 'src/core/editor.js'), wrap('worktree', 'src/core/worktree.js'), wrap('conflicts', 'src/core/conflicts.js'), wrap('gitops', 'src/core/gitops.js'), wrap('gitgraph', 'src/core/gitgraph.js'), wrap('activity', 'src/core/activity.js'), wrap('hostdiag', 'src/core/hostdiag.js'), wrap('design', 'src/core/design.js'), wrap('icons', 'src/core/icons.js'), wrap('whatsnew', 'src/core/whatsnew.js')].join('\n') + '\n;(window.OpsCore=window.OpsCore||{}).version=' + JSON.stringify(require('../package.json').version) + ';(window.OpsCore=window.OpsCore||{}).changelog=' + JSON.stringify(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')) + ';(window.OpsCore=window.OpsCore||{}).vsix=' + JSON.stringify((() => { const r = require('./pack-vsix.js').build(root); return { name: r.name, b64: r.buffer.toString('base64'), size: r.buffer.length }; })()) + ';(window.OpsCore=window.OpsCore||{}).llmMcpSource=' + JSON.stringify(fs.readFileSync(path.join(root, 'src/broker/llm-mcp.js'), 'utf8')) + ';(window.OpsCore=window.OpsCore||{}).brokerMcpSource=' + JSON.stringify(mcpSrc) + ';';
const app = fs.readFileSync(path.join(root, 'app/app.js'), 'utf8');
let html = fs.readFileSync(path.join(root, 'app/index.template.html'), 'utf8');
const DZ = require('../src/core/design.js');
const themeCss = ':root{' + Object.entries(DZ.THEMES.dark).map(([k, v]) => k + ':' + v).join(';') + ';color-scheme:dark}\n[data-theme=light]{' + Object.entries(DZ.THEMES.light).map(([k, v]) => k + ':' + v).join(';') + ';color-scheme:light}';
html = html.replace('/*THEME*/', () => themeCss);
html = html.replace('/*CORE*/', () => core.replace(/<\/script/gi, '<\\/script')).replace('/*APP*/', () => app.replace(/<\/script/gi, '<\\/script'));
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/ops-deck.html'), html);
console.log('dist/ops-deck.html', html.length, 'bytes');
