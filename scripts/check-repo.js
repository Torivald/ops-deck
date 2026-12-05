#!/usr/bin/env node
'use strict';
// node scripts/check-repo.js <папка> [--strict]  — те же проверки, что в редакторе, по всем файлам репозитория. Значения секретов не печатаются.
const fs = require('fs'); const path = require('path'); const cp = require('child_process');
const ED = require('../src/core/editor.js'); let load = null; try { load = require(path.join(__dirname, '..', 'desktop', 'node_modules', 'js-yaml')).load; } catch (e) { try { load = require('js-yaml').load; } catch (e2) { console.error('нет js-yaml: проверка синтаксиса YAML пропущена'); } }
const root = path.resolve(process.argv[2] || '.'); const strict = process.argv.includes('--strict');
let list; try { list = cp.execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split(/\r?\n/).filter(Boolean); } catch (e) { console.error('не git-репозиторий: ' + root); process.exit(2); }
const files = [];
for (const rel of list) { if (!ED.SCANNABLE.test(rel)) continue; let t; try { const st = fs.statSync(path.join(root, rel)); if (st.size > 1.5e6) continue; t = fs.readFileSync(path.join(root, rel), 'utf8'); } catch (e) { continue; } if (t.includes('\0')) continue; files.push({ rel, issues: ED.scanFile(rel, t, load, { strict }) }); }
console.log(ED.scanReport(files));
if (process.argv.includes('--all')) for (const f of files) for (const i of f.issues) console.log(f.rel + ':' + i.line + ' [' + i.source + '] ' + i.msg);
