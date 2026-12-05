# Plan v0.0.1 Init

## Principles
- Embed the real `claude` CLI; no custom API client.
- No secrets, hosts or personal data in the code or repo. User data lives in a local profile.
- Windows and Linux from the start: no hard-coded paths, direct process launch, per-OS terminal profiles, OS secret storage.
- Everything is a module that the user enables in a first-run wizard and in Settings.

## Modules
1. Terminals: claude profiles per project/provider, docker, WSL, ansible.
2. SSH: tabs, search, keys + ssh-agent, manual password entry, ProxyJump, SFTP, tunnels, macros. Later: session logs, broadcast.
3. Inventory: groups from ansible inventories, tags (prod/dev/personal), managed `~/.ssh/config.d/` file included from `~/.ssh/config`, refresh button. A host already covered by an existing `Host` pattern in the user's config or its Includes (exact name or wildcard like `*.lab.test`) is not added again; a bare `Host *` does not count as coverage; the report lists what was skipped and why (`src/core/sshconfig.js`, tested).
   Inventory UI: quick search (hotkey `/`) and filter chips (tag, favorites, behind jump host, status); collapsible tree with remembered state; user-made folders, lists and sub-lists via right-click (new folder, new sub-list, rename, add host, collapse all, delete); drag and drop of hosts between lists (a host may live in several lists as a reference, the source inventory is never modified); everything also reachable through Ctrl+K.
4. Host access broker: Claude gets no keys. The user grants access per host/group (read-only or read-write); revocable; read-only is an allow-list of commands.
5. Claude manager: browse/search/install MCP, plugins, skills, hooks; edit CLAUDE.md/AGENTS.md with diff and backup; show context cost. Installs always need explicit confirmation.
6. Workday: worklog drafts for Jira (write only after approval, local journal for rollback), handoff queue, usage dashboard.
7. Settings and profiles: module toggles, export/import of a profile without secrets.
8. Updates: check GitHub releases, show changes, install on click, verify checksum.
9. Providers: built-in Anthropic subscription plus user-defined Anthropic-compatible endpoints (name, base URL, token, model mapping with context-size flags). Applied as per-tab environment variables only; tokens in the OS secret store; per-project default provider; connection test; "continue on another provider" button (handoff + new tab). Profiles export providers without tokens.
10. Local models: manage local runtimes (Ollama first): status, installed models, load/unload, start/stop, GPU memory guard (for example unload before image generation). Routing policy editor: what is delegated to the local model (bulk reading, drafts, logs) and what stays with Claude (decisions, security, money). The app exposes a local-model tool to Claude sessions (MCP) so Claude can delegate and then verify the draft. Usage stats per project.
11. Projects and sessions (Claude side, organized like hosts): projects with a main folder, extra folders Claude may access (`--add-dir`), default provider and notes; folders/lists/sub-lists with drag and drop and search, same as the host tree. Session history read locally from `~/.claude/projects` (title from the first prompt, date, size, project), searchable across all projects, resume with `claude --resume <id>`, pin/archive, new session in a project with its folders and provider. Nothing leaves the computer.
12. VS Code (native editor next to terminals, with the app's integrations). Stage 1 (done in the app): open a project folder, a session folder or a host (Remote-SSH, using the same `~/.ssh/config` the app maintains) in the installed VS Code; clone a project's repository first when the folder is missing; one-click preparation of VS Code (Remote-SSH and Claude Code extensions, only after confirmation). Stage 2: an Ops Deck VS Code extension that shares projects, providers, host grants and the session list with the app, so a file or repository opened in VS Code is the same context Claude tabs use. Stage 3 (optional): an embedded editor tab (code-server) for machines without VS Code. The editor itself is never reimplemented.

## Order
1. Launchers, provider cleanup, hooks, secrets plan.
2. Slim CLAUDE.md / AGENTS.md (AGENTS.md as the single source).
3. Personal plugin with shared agents and skills and a handoff command.
4. Worklog skill.
5. App: mockups and design system first, then MVP-1 (inventory, SSH, claude tabs, Claude manager, broker).
6. App MVP-2 (dashboards, worklog panel, handoff queue, web tabs).
7. Cleanup of plugins/skills and connectors.
8. VS Code stage 2 (extension) and stage 3 (embedded editor). Both must take over the integrations (Jira, GitLab, GitHub: same tokens, bindings and Claude permissions as in the app, see INTEGRATIONS.md), commits and repository work done inside VS Code, so the worklog summary and the GitLab panel see them too.
9. Done in MVP-2 so far: token usage dashboard, integrations with Claude policy, GitLab panel, worklog summary with Jira publishing and rollback, backlog dynamics, handoff queue. Claude dock now resizable with bottom/right placement. Saved commands and SSH broadcast done. Web tabs done in the shell (webview, per-integration partition). Domain masks for hosts outside the user's ssh config are done («Дополнить ssh-конфиг…»). File browser with drag and drop is done (drops from the OS are untested on real systems).

10. Near the end: a full two-pane file browser (SFTP) with drag and drop; until then scp and rsync dialogs.
11. VS Code stage 3: the editor inside the app with the same integrations.

## Decisions (user answers, 2026-12-05)
- The product is a standalone desktop app, not only an artifact: embedded web tabs (Jira, GitLab, GitHub) are wanted and go into the roadmap (Electron webview, same tokens and bindings).
- Every approval Claude asks for can be remembered (hour, day, week, forever), each kind separately; force-push is never allowed.
- Claude dock: send a selection from the host terminal into Claude and back (Ctrl+Shift+L, menu items, button).
- Saved commands: folders, tags, "only for tag/group", variables ($NAME, {{name}}) filled in a form or taken from an .env file, quick copy/paste/run on the active host. Open: shared sets, export/import done.
- File exchange: scp and rsync for now; a full two-pane file browser (SFTP) goes near the end of the roadmap.
- Session log: user's version (retention and token masking).
- Jira project keys are filled in by each user in Settings (different people, different projects).
- Do not depend on tool versions: when a component is missing or too old (curl, python, docker, ansible, other packages), the app offers to install it and installs it after confirmation. Applies to every component.
- Reminder tomorrow: check Jira on Windows, full v0.0.2 release.
- VS Code stage 2 started: `vscode/` companion extension (Jira issue, MRs, pipelines, create MR, run pipeline, commit key helper) talks to the app through the broker folder, so tokens, bindings, approvals and the force-push ban are the same. Stage 3 (embedded editor) later.
- Ansible runner (user, 2026-12-05 15:10): the app detects the OS. On Linux it uses the locally installed ansible. If ansible is missing it offers to bring it up: (1) in Docker from the team image with ansible already set up (image name filled in by the user in Settings), (2) on a remote host over SSH, (3) install locally. On Windows the options are Docker (same image), WSL, or a remote host. "WSL" on Linux is replaced by "local".
- Ansible repository study (read-only): inventories are ini `hosts` files (groups, `ansible_ssh_host=`, `vm_ports=[..]`, inline comments), some with group_vars/host_vars; playbooks take `hosts` from a variable. Used to shape the inventory reader and structural checks.
- Answers 15:19: command repos update by button only; no "commit and push my commands" button; the Ansible docker image is a user setting (not hardcoded).
- Stage 3 of the editor (decided by me, to be confirmed): a light built-in editor first (edit host files with backup), full Monaco later because it needs a bundled library and an Electron-only build.
- Test plan rule (user, 2026-12-05): after every new feature or task a section «что, где, как проверять» is added to docs/TESTPLAN.md, and the whole plan is kept current.
- Answers 16:58: Docker via CLI; editor: both light now and Monaco later, with a git blame view (who changed which line, when) and config validation (YAML, JSON, lint) before saving; vault/sudo passwords asked at each run with an encrypted-save checkbox; live Ansible output with stop; only the chosen ssh key mounted read-only into the Ansible container; prod markers `prod`, `prd` plus group/name matching, unknown hosts warned; Claude may read local Docker (on by default).

## Design
Mockups and a design system before code; dark and light themes; prod hosts clearly highlighted; accessibility checked.

## Редактор: решения Q1-Q6 (17:35, «давай всё»)
- Q1: схемы gitlab-ci и compose встроены списком ключей (без сети, без SchemaStore и monaco-yaml): ловят неизвестные ключи и неверный stage, дают подсказки ключей. Полная JSON Schema (SchemaStore), возможный следующий шаг, **вопрос на подтверждение**. «Строгая проверка Ansible», отдельная кнопка, по умолчанию выкл.
- Q2: diff с HEAD, история файла, откат блока; кнопок commit/push нет.
- Q3: «Проверить этот плейбук», «Терминал здесь» (окно сворачивается), структура плейбука.
- Q4: подсказки путей и `.editorconfig` (отступы, хвостовые пробелы, перевод строки в конце); орфография не включена.
- Q5: секреты по шаблонам (ключи, токены GitLab/GitHub/AWS/Slack, JWT, пароль в адресе, `password:` и т. п.), значения не показываются; секретные файлы 🔒 недоступны Claude.
- Q6: «В Claude» пишет запрос в `~/.ops-deck/handoff/ask-*.md` и открывает новый claude с просьбой только предложить правки.

## Ответы 18:05
- Q1: подключён полный monaco-yaml со схемами SchemaStore (встроены в приложение, офлайн). Ansible-схемы только при включённой «строгой проверке».
- Секреты: по умолчанию предупреждение, блокировка сохранения включается в настройках.

## Worktree и экран сессий (19:00)
Решения без подтверждения (вернуться при тесте): worktree лежат в `~/.ops-deck/worktrees/<репо>/<имя>`, а не рядом с репозиторием (не нужно править .gitignore); ветка всегда новая `claude/…` от текущей; удаление ветки только `-d`; статус «ждёт ответа» определяется по тексту вопроса в терминале (эвристика, возможны промахи); по умолчанию выключено.

## Идеи 1-7 (19:16, «все по порядку»)
Сделано: уведомления, проверка перед запуском, журнал действий, диагностика, каталог прогонов Ansible, заметки/чек-листы, сравнение хостов. Решения без подтверждения: уведомления включены по умолчанию; диагностика и сравнение идут через ваш ssh с BatchMode (нужен вход по ключу), в брокер Claude они не входят; Claude получает только файл с замаскированным текстом и ничего не запускает; секретные пути на хостах (shadow, ключи, .env, vault…) не читаются и не сравниваются; проверка перед запуском дополняет прежние защиты (check на prod, слово prod), а не заменяет их. Эвристики маскировки текста (token=, Bearer, пароль в URL, длинные токены) могут пропустить нестандартный формат: проверить на реальных логах.

## Дизайн: решения (05.12, 20:20)
- Масштаб сделан через zoom окна Electron (как в VS Code), а не через rem: покрывает инлайн-стили, Monaco и xterm без переписывания 300 мест. В артефакте запасной путь через CSS zoom.
- Размеры окон и палитры собраны в src/core/design.js (чистый модуль с тестами).
- Docker, Ansible, Репозитории, Файлы, Журнал открываются страницей через те же построители, что раньше окна.
- Не сделано: переписывание всех внутренних окон на единую сетку (они получили общий каркас и цвета, но внутренняя вёрстка прежняя).
