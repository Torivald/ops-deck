'use strict';
// Ops Deck companion for VS Code. It holds no tokens: every call goes to the Ops Deck app through the broker folder,
// so the same integrations, bindings, approvals and the permanent force-push ban apply as in the app.
const vscode = require('vscode');
const cp = require('child_process');
const L = require('./lib.js');

const out = vscode.window.createOutputChannel('Ops Deck');
const cfg = () => vscode.workspace.getConfiguration('opsDeck');
const dir = () => L.brokerDir(cfg().get('brokerDir') || '');
const prefixes = () => (cfg().get('jiraPrefixes') || []).map((x) => String(x).toUpperCase());
const root = () => (vscode.workspace.workspaceFolders || [])[0]?.uri.fsPath;
const sh = (cmd) => new Promise((ok) => cp.exec(cmd, { cwd: root(), timeout: 8000 }, (e, so) => ok(e ? '' : String(so).trim())));

async function repoInfo() {
  const remote = L.parseRemote(await sh('git remote get-url origin')); const branch = await sh('git rev-parse --abbrev-ref HEAD');
  if (!remote) { vscode.window.showWarningMessage('Ops Deck: у репозитория нет origin или адрес не распознан.'); return null; }
  return { ...remote, branch };
}
function pick(kind, host) {
  const list = L.readIntegrations(dir()); const i = L.integrationFor(list, kind, host);
  if (!i) vscode.window.showWarningMessage('Ops Deck: нет подходящей интеграции ' + kind + (host ? ' для ' + host : '') + '. Добавьте её в приложении: Интеграции.');
  return i;
}
async function ask(provider, action, integration, args, title) {
  return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: title || 'Ops Deck…', cancellable: false }, async () => {
    const r = await L.call(dir(), { provider, action, integration: integration.name, args }, { cwd: root() });
    if (r.status !== 'ok') { vscode.window.showWarningMessage('Ops Deck: ' + r.status + (r.reason ? ' — ' + r.reason : '')); return null; }
    return r.stdout;
  });
}
const show = (title, text) => { out.clear(); out.appendLine('# ' + title + '\n'); out.appendLine(text); out.show(true); };

async function jiraIssue(key) {
  const jira = pick('jira'); if (!jira) return;
  if (!key) key = await vscode.window.showInputBox({ prompt: 'Ключ задачи Jira', value: L.keyFromText((await repoInfo())?.branch, prefixes()) });
  if (!key) return;
  const t = await ask('jira', 'jira_issue', jira, { key: key.trim().toUpperCase() }, 'Jira ' + key); if (t) show('Jira ' + key, t);
}
async function gitlabList(action, title, extra) {
  const r = await repoInfo(); if (!r) return; const gl = pick('gitlab', r.host); if (!gl) return;
  const t = await ask('gitlab', action, gl, { project: r.project, ...(extra ? extra(r) : {}) }, title); if (t) show(title + ' — ' + r.project, t);
}
async function createMr() {
  const r = await repoInfo(); if (!r) return; const gl = pick('gitlab', r.host); if (!gl) return;
  const key = L.keyFromText(r.branch, prefixes());
  const title = await vscode.window.showInputBox({ prompt: 'Название merge request', value: key ? key + ': ' : '' }); if (!title) return;
  const target = await vscode.window.showInputBox({ prompt: 'В какую ветку', value: 'main' }); if (!target) return;
  const t = await ask('gitlab', 'gl_create_mr', gl, { project: r.project, source: r.branch, target, title }, 'Создаю merge request'); if (t) show('Merge request создан', t);
}
async function runPipeline() {
  const r = await repoInfo(); if (!r) return; const gl = pick('gitlab', r.host); if (!gl) return;
  const t = await ask('gitlab', 'gl_pipeline_run', gl, { project: r.project, ref: r.branch }, 'Запрос на запуск пайплайна (подтвердите в Ops Deck)'); if (t) show('Пайплайн', t);
}
// Puts the Jira key of the branch into the commit message box; the message itself stays yours (a key is not mandatory).
async function commitKey() {
  const r = await repoInfo(); const key = L.keyFromText(r?.branch, prefixes());
  const git = vscode.extensions.getExtension('vscode.git')?.exports?.getAPI(1); const repo = git?.repositories?.[0];
  if (!repo) return vscode.window.showWarningMessage('Ops Deck: расширение Git недоступно.');
  if (!key) return vscode.window.showInformationMessage('Ops Deck: в имени ветки нет ключа задачи.');
  if (!repo.inputBox.value.includes(key)) repo.inputBox.value = key + ': ' + repo.inputBox.value;
}
function activate(ctx) {
  const reg = (id, f) => ctx.subscriptions.push(vscode.commands.registerCommand('opsDeck.' + id, f));
  reg('jiraIssue', () => jiraIssue());
  reg('mergeRequests', () => gitlabList('gl_mrs', 'Merge requests', () => ({ state: 'opened' })));
  reg('pipelines', () => gitlabList('gl_pipelines', 'Пайплайны'));
  reg('createMr', createMr);
  reg('runPipeline', runPipeline);
  reg('commitKey', commitKey);
  const sb = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0); sb.text = '$(server-process) Ops Deck'; sb.tooltip = 'Jira, GitLab: через приложение Ops Deck'; sb.command = 'opsDeck.menu'; sb.show(); ctx.subscriptions.push(sb);
  reg('menu', async () => {
    const items = [['Задача Jira…', 'opsDeck.jiraIssue'], ['Merge requests репозитория', 'opsDeck.mergeRequests'], ['Пайплайны репозитория', 'opsDeck.pipelines'], ['Создать merge request из этой ветки…', 'opsDeck.createMr'], ['Запустить пайплайн этой ветки…', 'opsDeck.runPipeline'], ['Вставить ключ задачи в сообщение коммита', 'opsDeck.commitKey']];
    const p = await vscode.window.showQuickPick(items.map(([label, id]) => ({ label, id }))); if (p) vscode.commands.executeCommand(p.id);
  });
}
function deactivate() {}
module.exports = { activate, deactivate };
