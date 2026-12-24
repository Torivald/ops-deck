'use strict';
// Ops Deck host broker: a tiny MCP server (stdio, no dependencies) that Claude Code starts.
// It never touches ssh itself: it hands requests to the Ops Deck app through files and waits for the app's answer.
// The app decides (grants set by the user in the UI), asks the user when needed, runs the command and writes the result.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DIR = process.env.OPS_DECK_BROKER_DIR || path.join(os.homedir(), '.ops-deck', 'broker');
const REQ = path.join(DIR, 'requests');
const REQ_UI = path.join(DIR, 'requests-ui');
const RES = path.join(DIR, 'responses');
const WAIT_MS = Number(process.env.OPS_DECK_BROKER_WAIT_MS || 300000);
fs.mkdirSync(REQ, { recursive: true });
fs.mkdirSync(REQ_UI, { recursive: true });
fs.mkdirSync(RES, { recursive: true });

const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const text = (t, isError) => ({ content: [{ type: 'text', text: t }], isError: !!isError });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForResponse(resFile, reqFile, until) {
  const tryRead = () => {
    if (!fs.existsSync(resFile)) return null;
    try { return JSON.parse(fs.readFileSync(resFile, 'utf8')); } catch (e) { return null; }
  };
  let r = tryRead();
  if (r) {
    try { fs.unlinkSync(resFile); } catch (e) { /* ignore */ }
    try { fs.unlinkSync(reqFile); } catch (e) { /* ignore */ }
    return r;
  }
  return new Promise((resolve) => {
    let done = false;
    let watcher = null;
    let timer = null;
    const finish = (val) => {
      if (done) return;
      done = true;
      if (watcher) { try { watcher.close(); } catch (e) { /* ignore */ } }
      if (timer) clearInterval(timer);
      try { fs.unlinkSync(resFile); } catch (e) { /* ignore */ }
      try { fs.unlinkSync(reqFile); } catch (e) { /* ignore */ }
      resolve(val);
    };
    const check = () => {
      const parsed = tryRead();
      if (parsed) return finish(parsed);
      if (Date.now() >= until) return finish(null);
    };
    try {
      watcher = fs.watch(RES, () => check());
    } catch (e) { /* fallback to fast interval */ }
    timer = setInterval(check, 40);
    check();
  });
}

const TOOLS = [
  {
    name: 'host_list',
    description: 'List hosts the user has granted you access to (name or mask, mode ro/rw, expiry). Hosts not listed are not accessible. Access is granted only by the user in the Ops Deck app.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'host_run',
    description: 'Run one shell command on a granted host through the Ops Deck app (it holds the ssh keys; you never see them). Read-only grants allow only diagnostic commands without ; & > < ` $( ). Always pass a short human-readable description explaining what the command does so the user sees it in the confirmation dialog. The user may be asked to confirm the command, so it can take a while. Never try to bypass a denial.',
    inputSchema: {
      type: 'object',
      properties: {
        host: { type: 'string', description: 'Host name exactly as listed in the Ops Deck inventory' },
        command: { type: 'string', description: 'One command (pipes into grep/head/tail/wc allowed in read-only mode)' },
        description: { type: 'string', description: 'Required short human-readable explanation (in the user\'s language) of what the command does, shown above the shell command in the confirmation dialog' },
      },
      required: ['host', 'command', 'description'],
      additionalProperties: false,
    },
  },
  {
    name: 'integration_list',
    description: 'List the Jira/GitLab/GitHub integrations the user connected in Ops Deck (name, kind, address, whether the current folder has a default). No tokens: the app holds them and talks to the servers for you.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'gitlab',
    description: 'Work with GitLab through the Ops Deck app (it holds the token; you never see it). Reading is free: gl_projects{q}, gl_tree{project,path?,ref?}, gl_file{project,path,ref?}, gl_branches{project,search?}, gl_mrs{project,state?}, gl_mr{project,iid}, gl_pipelines{project,ref?,status?}, gl_jobs{project,pipeline}, gl_job_log{project,job,max_chars?}. Writing: gl_create_branch{project,branch,ref}, gl_commit{project,branch,message,actions:[{action:create|update|delete|move,file_path,content?,previous_path?}]}, gl_create_mr{project,source,target?,title,description?} are allowed on NEW branches you created; a commit to an EXISTING branch, gl_merge_mr{project,iid}, gl_pipeline_run{project,ref,variables?}, gl_pipeline_retry/gl_pipeline_cancel{project,pipeline} make the app ask the user each time. The user always sees and may edit the commit message. Force-push, deleting branches/tags, runners, CI variables are impossible. project = path like group/repo.',
    inputSchema: { type: 'object', properties: { action: { type: 'string' }, integration: { type: 'string', description: 'Integration name from integration_list; optional when there is one GitLab or a default for this folder' }, args: { type: 'object' } }, required: ['action'], additionalProperties: true },
  },
  {
    name: 'jira',
    description: 'Read Jira through the Ops Deck app (read only; it holds the token). jira_issue{key}, jira_comments{key}, jira_search{jql,max?}. You cannot write to Jira: worklogs are published by the user with their own button.',
    inputSchema: { type: 'object', properties: { action: { type: 'string' }, integration: { type: 'string', description: 'Integration name from integration_list; optional when there is one Jira or a default for this folder' }, args: { type: 'object' } }, required: ['action'], additionalProperties: true },
  },
  {
    name: 'github',
    description: 'Read PUBLIC github.com repositories through the Ops Deck app (read only): gh_repo{repo}, gh_tree{repo,path?,ref?}, gh_file{repo,path,ref?}, gh_issues{repo,state?}, gh_releases{repo}. repo = owner/name.',
    inputSchema: { type: 'object', properties: { action: { type: 'string' }, integration: { type: 'string' }, args: { type: 'object' } }, required: ['action'], additionalProperties: true },
  },
  {
    name: 'docker',
    description: 'Docker on a host you were granted (host_list), through Ops Deck. Reading is immediate: ps{}, logs{container,tail?,since?}, stats{}, inspect{container}, images{}. Changes ask the user: start/stop/restart/pause/unpause{container} (can be remembered by the user); exec{container,command}, rm{container}, prune and compose down always ask every time. On prod hosts everything except reading asks.',
    inputSchema: { type: 'object', properties: { host: { type: 'string' }, action: { type: 'string' }, args: { type: 'object' } }, required: ['action'], additionalProperties: true },
  },
  {
    name: 'ansible',
    description: 'Ansible repos the user connected in Ops Deck. Reading is immediate: repos{}, playbooks{repo}, tags{repo,playbook}, inventory{repo,inventory?} (hosts and groups), file{repo,path}. check{repo,playbook,inventory?,limit?,tags?,extra_vars?} runs --check --diff and asks the user (can be remembered). run{...same} is a real run: asks every time; on prod hosts only after a successful check with the same parameters. Never tries to bypass a refusal.',
    inputSchema: { type: 'object', properties: { action: { type: 'string' }, args: { type: 'object' } }, required: ['action'], additionalProperties: true },
  },
  {
    name: 'trivy_scan',
    description: 'Run a read-only Trivy security scan through Ops Deck (image CVE scan, fs dependency/misconfig/secret scan, or IaC config scan). Returns structured vulnerability counts and top findings (raw secret values are never returned). For remote Docker hosts pass host (must be granted in host_list).',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['image', 'fs', 'config'], description: 'image (Docker image), fs (repository/folder), or config (Dockerfile/compose/Terraform/CI)' },
        target: { type: 'string', description: 'Image name (e.g. nginx:1.27) or relative path inside repo (default ".")' },
        host: { type: 'string', description: 'Optional granted SSH host for remote image scan (omit or "local" for this computer)' },
        severity: { type: 'string', description: 'Optional comma-separated severities, e.g. CRITICAL,HIGH' },
        ignore_unfixed: { type: 'boolean', description: 'Show only vulnerabilities with a fixed version' },
      },
      required: ['kind'],
      additionalProperties: false,
    },
  },
  {
    name: 'active_context',
    description: 'Read-only snapshot of what is currently open on the user\'s main Ops Deck screen: active terminal (SSH/shell/AI) screen buffer, open Repo editor file, or Ansible dialog and its last log output. Secret values are masked. Use this when the user asks you to look at what is currently on their screen.',
    inputSchema: {
      type: 'object',
      properties: {
        lines: { type: 'integer', minimum: 20, maximum: 500, description: 'Max terminal/log lines to include (default 200)' },
        focus: { type: 'string', enum: ['auto', 'terminal', 'repo', 'ansible'], description: 'Which active view to prioritize (default auto)' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ui_control',
    description: 'Full control over the Ops Deck desktop app on behalf of the user. Safe reads & UI changes apply immediately; sensitive actions (write_file, edit_repo_file with save, grant_host, manage_integration add/remove, any non-readonly or prod terminal_send, ansible run) ask the user in an Ops Deck confirmation dialog. Actions: get_app_state{}, open_ssh{host}, terminal_send{host?,text?,ctrlC?,enter?,description?} (sends ANY command or interactive input directly into an open SSH or local terminal tab), open_assistant{character?,dock?,cwd?}, open_section{section,tab?}, open_files{host?,path?,preview?} (opens Files at local folder/file or host), open_file{path,repo?,preview?} (opens any local or repo file in Ops Deck Monaco editor or Markdown preview), open_repo_file{repo?,path,line?}, edit_repo_file{repo?,path,content?,edits?:[{find,replace}],save?,line?} (opens file in Monaco Repo editor and applies live edits on screen), prepare_ansible{repo?,playbook?,inventory?,limit?,tags?,skip_tags?,extra_vars?,mode?,autoStart?:check|checkdiff|run}, set_theme{theme?,accent?,shape?,bgfx?,density?,nav?,scale?,panelOpacity?,characterSound?,characterBackground?,modes?}, set_setting{settings:{notify?,notifyCompletion?,secretsBlock?,logMask?,updateCheck?,worktreeAlways?,claudeLocalDocker?,strictAnsible?,trimOnSave?,defaultProvider?}}, get_voice{}, set_voice{enabled?,ttsAutoSpeak?,ttsCloudMode?,ttsEngine?,sttEngine?,defaultGender?,wakeWordEnabled?,wakeWord?,silenceMs?,autoSubmit?,ttsRate?,ttsVolume?,ttsMaxChars?}, read_journal{query?,category?,target?,status?,limit?}, list_hosts{query?,limit?}, grant_host{host,mode?,minutes?,confirmEach?,revoke?}, manage_integration{op:list|test|add|remove|open,kind?,name?,url?,id?}, write_file{path,content,repo?,createDirs?,openInEditor?}, read_file{path,repo?,maxChars?}.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'get_app_state',
            'open_ssh',
            'terminal_send',
            'open_assistant',
            'open_section',
            'open_files',
            'open_file',
            'open_repo_file',
            'edit_repo_file',
            'prepare_ansible',
            'set_theme',
            'set_setting',
            'get_voice',
            'set_voice',
            'read_journal',
            'list_hosts',
            'grant_host',
            'manage_integration',
            'write_file',
            'read_file',
          ],
        },
        args: { type: 'object', additionalProperties: true },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
];

async function integrationCall(params, provider = 'gitlab', kind = 'integration') {
  const id = crypto.randomUUID();
  const reqDir = (kind === 'ui_control' || kind === 'active_context') ? REQ_UI : REQ;
  const tmp = path.join(reqDir, id + '.tmp');
  const reqFile = path.join(reqDir, id + '.json');
  fs.writeFileSync(tmp, JSON.stringify({ id, kind, provider, host: params.host, action: params.action, integration: params.integration, args: params.args || {}, cwd: process.cwd(), aiProvider: process.env.OPS_DECK_PROVIDER || '', session: process.env.OPS_DECK_SESSION || '', ts: Date.now() }));
  fs.renameSync(tmp, reqFile);
  const resFile = path.join(RES, id + '.json');
  const r = await waitForResponse(resFile, reqFile, Date.now() + WAIT_MS);
  if (r) return r.status === 'ok' ? text(r.stdout || '') : text(`${r.status}: ${r.reason || ''}`, true);
  return text('timeout: the Ops Deck app did not answer (is it open? did the user confirm?)', true);
}
function integrationList() {
  try { return text(fs.readFileSync(path.join(DIR, 'integrations.json'), 'utf8')); } catch (e) { return text('No integrations yet. The user adds them in Ops Deck → Интеграции.'); }
}

async function hostRun(args) {
  const host = String((args && args.host) || '').trim();
  const command = String((args && args.command) || '').trim();
  const description = args && typeof args.description === 'string' ? args.description.trim().slice(0, 500) : '';
  if (!host || !command) return text('host and command are required', true);
  const id = crypto.randomUUID();
  const tmp = path.join(REQ, id + '.tmp');
  const reqFile = path.join(REQ, id + '.json');
  const payload = { id, host, command, cwd: process.cwd(), aiProvider: process.env.OPS_DECK_PROVIDER || '', session: process.env.OPS_DECK_SESSION || '', ts: Date.now() };
  if (description) payload.description = description;
  fs.writeFileSync(tmp, JSON.stringify(payload));
  fs.renameSync(tmp, reqFile);
  const resFile = path.join(RES, id + '.json');
  const r = await waitForResponse(resFile, reqFile, Date.now() + WAIT_MS);
  if (r) {
    if (r.status === 'ok') return text(`exit ${r.code}\n--- stdout ---\n${r.stdout || ''}\n--- stderr ---\n${r.stderr || ''}`, r.code !== 0);
    return text(`${r.status}: ${r.reason || ''}`, true);
  }
  return text('timeout: the Ops Deck app did not answer (is it open? did the user confirm?)', true);
}

function hostList() {
  try { return text(fs.readFileSync(path.join(DIR, 'hosts.json'), 'utf8')); } catch (e) { return text('No hosts granted yet (or the Ops Deck app has not published the list).'); }
}

async function handle(m) {
  const { id, method, params } = m;
  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: (params && params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'ops-deck-broker', version: '0.1.0' } } });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  if (method === 'tools/call') {
    const name = params && params.name;
    const out = name === 'host_list' ? hostList() : name === 'host_run' ? await hostRun(params.arguments) : name === 'integration_list' ? integrationList() : name === 'gitlab' || name === 'jira' || name === 'github' ? await integrationCall(params.arguments || {}, name) : name === 'docker' || name === 'ansible' ? await integrationCall(params.arguments || {}, name, name) : name === 'trivy_scan' ? await integrationCall({ host: params.arguments && params.arguments.host, action: params.arguments && params.arguments.kind, args: params.arguments || {} }, 'trivy', 'trivy') : name === 'active_context' ? await integrationCall({ action: 'read', args: params.arguments || {} }, 'active_context', 'active_context') : name === 'ui_control' ? await integrationCall({ action: params.arguments && params.arguments.action, args: (params.arguments && params.arguments.args) || {} }, 'ui_control', 'ui_control') : text('unknown tool', true);
    return send({ jsonrpc: '2.0', id, result: out });
  }
  if (id !== undefined && id !== null) send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found' } });
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch (e) { continue; }
    handle(m).catch((e) => { if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: String(e.message || e) } }); });
  }
});
