'use strict';
// Bundles monaco-yaml for the Electron app: main-thread part (uses the already loaded AMD monaco as a global) and the language worker.
const path = require('path'); const fs = require('fs');
const nm = path.join(__dirname, '..', 'desktop', 'node_modules');
const out = path.join(__dirname, '..', 'desktop', 'app', 'vendor', 'monaco-yaml');
module.exports = async function buildYaml() {
  let esbuild; try { esbuild = require(path.join(nm, 'esbuild')); } catch (e) { console.log('build-yaml: esbuild not installed, skipped'); return; }
  if (!fs.existsSync(path.join(nm, 'monaco-yaml'))) { console.log('build-yaml: monaco-yaml not installed, skipped'); return; }
  fs.mkdirSync(out, { recursive: true });
  const shim = { name: 'monaco-shim', setup(b) {
    b.onResolve({ filter: /^monaco-editor(\/|$)/ }, (a) => ({ path: a.path, namespace: 'monaco-shim' }));
    b.onLoad({ filter: /.*/, namespace: 'monaco-shim' }, () => ({ contents: 'module.exports = window.monaco;', loader: 'js' }));
  } };
  await esbuild.build({ entryPoints: [path.join(nm, 'monaco-yaml', 'index.js')], bundle: true, format: 'iife', globalName: 'MonacoYaml', outfile: path.join(out, 'index.js'), plugins: [shim], minify: true, logLevel: 'warning', nodePaths: [nm] });
  await esbuild.build({ entryPoints: [path.join(nm, 'monaco-yaml', 'yaml.worker.js')], bundle: true, format: 'iife', outfile: path.join(out, 'yaml.worker.js'), minify: true, logLevel: 'warning', nodePaths: [nm], define: { 'process.env.NODE_ENV': '"production"' } });
  console.log('monaco-yaml bundled');
};
if (require.main === module) module.exports();
