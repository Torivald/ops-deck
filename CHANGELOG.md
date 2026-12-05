# Changelog

## Unreleased

### Added
- Claude access to Docker and Ansible through the broker (MCP tools `docker` and `ansible`). Docker: reading (ps, logs, stats, inspect, images) works at once on hosts the user granted; start/stop/restart/pause ask and can be remembered per host and container; exec, rm, prune and compose down ask every time; on prod hosts every change asks without remembering. Ansible: repos, playbooks, tags, inventory and files are read at once (secret files such as `.vault`, `cred`, keys are refused); check asks (rememberable); a real run asks every time and on prod only after a successful check with the same parameters. All of it lands in the journal and in the run history.

- Ansible panel (Commands → Ansible): playbook repositories (local folder or git clone), playbook and inventory scan, tags, required `-e` variables (e.g. `hosts_target`), ready-made command lines from playbook comments, `--limit`, modes check+diff / check / real run, `-v`…`-vvvv`, `--forks`, `--become`, `--start-at-task`, `--skip-tags`, final command preview, syntax-check, ansible-lint, tags/hosts lists, inventory graph, galaxy install. Runner choice in settings: this computer, Docker image (user-set), WSL, SSH host, with a test button. Prod protection: a real run on `prod` hosts needs a fresh successful check with the same parameters or typing `prod`; run without `--limit` asks separately. Structured result (errors, recap, per task/host) plus raw log with filter; run history 30 days with repeat and compare; secrets are masked in history.
- Core module `src/core/ansible.js` with tests (ini inventory, tag scan, command builder, runner wrappers, protection policy, output parser).

- Docker panel (Commands → Docker): this computer or any host over ssh (docker runs on the host, no open daemon port). Containers grouped by compose project with state, health, ports; start/stop/restart/remove; shell in a container (terminal tab); arbitrary command; logs with search, level filter, "since", follow, save to file; live CPU/memory/network/disk with 5-minute graphs kept only in memory; inspect; images, volumes, networks, events; prune; compose up/pull/restart/down. Destructive actions ask, on `prod` hosts also stop/restart/exec (prune/rm on prod require typing `prod`).
- Core module `src/core/docker.js` with tests (parsers, command builders with id validation, policy for people and for Claude).

- Источники команд: можно подключить репозиторий git (клонируется, кнопка «Обновить» делает pull) или обычную папку; читаются .json со списком команд и скрипты .sh, .ps1, .txt (подпапка становится папкой команд, шапка `# tags:`, `# only:`, `# name:`, `# env:`). Свои команды всегда зеркалятся в обычный файл commands.json (по умолчанию ~/.ops-deck/commands/local, папку можно сменить, например на клон своего репозитория) и восстанавливаются из него.
- При отзыве токена интеграции приложение спрашивает, удалять ли запомненные разрешения Claude (можно оставить).
- «Подготовить VS Code» ставит и расширение-компаньон Ops Deck: файл .vsix собирается при сборке без сторонних утилит и лежит внутри приложения (Windows и Linux одинаково).
- Веб-вкладки в отдельном приложении (Electron): Jira, GitLab и GitHub открываются во вкладке со своим постоянным входом (отдельный профиль на интеграцию, без доступа к Node). Кнопки «Открыть» в «Интеграции…», у MR и пайплайнов GitLab. В артефакте вместо вкладки открывается системный браузер. Токены в страницу не передаются: вы входите сами, как в обычном браузере.
- VS Code, этап 2: расширение-компаньон в `vscode/` (Jira, merge requests, пайплайны, создание MR, запуск пайплайна, ключ задачи в коммит) через приложение, без токенов в редакторе. Описание: docs/VSCODE.md.
- Копирование файлов: можно выбрать rsync (и пробный запуск `--dry-run`).
- «Настройки → Компоненты»: проверка curl, Git, OpenSSH, scp, rsync, Python, Docker, Ansible, VS Code, Node.js без привязки к версиям. Чего нет или что слишком старое, приложение предлагает установить (winget, apt, dnf, pacman, brew), показывает точную команду и запускает её в терминале только после подтверждения. Так же срабатывает при нужде в curl (закрепление сертификата) и VS Code.
- Журнал SSH-сессий: пароли и токены в тексте скрываются (фильтр, не гарантия), старые журналы удаляются (по умолчанию старше 30 дней, настраивается).
- Сохранённые команды: папки, теги, фильтр «только для хостов с тегом или группой», переменные ($ИМЯ, ${ИМЯ}, {{имя}}) с формой значений и подтягиванием из .env-файла, кнопки «копировать», «вставить», «выполнить», поиск, дубликаты, экспорт и импорт. Значения переменных нигде не сохраняются.
- Выделенное в терминале хоста можно отправить в «Claude рядом» и обратно (Ctrl+Shift+L, меню терминала, кнопка «→ в консоль»); Ctrl+Shift+D показывает и скрывает Claude рядом. Enter при этом не нажимается.
- Любое подтверждение для Claude можно запомнить (час, день, неделя, навсегда): пуш в ветку, запуск пайплайна, повтор, отмена, слияние MR (только для одного MR). Разрешение покрывает ровно своё действие. Запомненные разрешения видны в «Интеграции…» с кнопкой «Отозвать». Force-push по-прежнему запрещён без исключений.
- «Команды ▾» → «Копировать файл на хост / с хоста…» (scp в терминале, пароль и ключ спрашивает сам scp). Все новые действия есть в поиске Ctrl+K.
- «Команды ▾» → «SSH-туннель…»: проброс локального порта через выбранный хост (127.0.0.1 только на этом компьютере, живёт пока открыта вкладка «tunnel»).
- Журнал SSH-сессий (по умолчанию выключен): Настройки → Импорт и ssh-конфиг. Пишется локально в ~/.ops-deck/logs без цветов.
- Верхняя кнопка «Команды ▾»: сохранённые команды (вставка в активный терминал, при Enter с подтверждением) и отправка текста сразу во все открытые SSH-вкладки (всегда с подтверждением и списком вкладок).
- GitLab: у merge request и пайплайнов кнопка «Открыть» (системный браузер, только http/https).
- Запрос к серверу интеграции больше не передаёт в curl перевод строки (на Windows через exec это ломало команду).
- Исправлено: на Windows проверка интеграции падала с «curl: (2) no URL specified» (перевод строки в параметре curl ломал команду). Новые окна открываются поверх прежних, а не позади.
- «Claude рядом»: ширину можно менять перетаскиванием края, добавлена кнопка «Снизу/Справа» (положение и размер запоминаются).
- Верхняя панель вместо большого меню: «Claude ▾», «Интеграции ▾» и «⚙ Настройки». Настройки теперь окно с разделами слева и содержимым справа: общие и обновления, разрешения, провайдеры, менеджер Claude, локальные модели, доступ к хостам, импорт и ssh-конфиг, VS Code, подключения, сводка времени (пауза, добавка, шаг округления, ключи проектов Jira).
- «Дополнить ssh-конфиг…» предлагает маски `*.домен` для хостов, которые не покрыты вашим конфигом: от 3 хостов с одним доменом и одинаковыми настройками (пользователь, порт, jump, ключ). Добавляются только после подтверждения.
- «Очередь передачи…»: сессии, переданные на другой провайдер или отложенные («Отложить в очередь передачи…» в меню сессии), со статусами ждёт, начато, готово; продолжить, посмотреть выжимку, убрать.
- Claude читает Jira (`jira`: задача, комментарии, JQL) и публичный GitHub (`github`) через брокер, только чтение; записи нет в таблицах действий. Исправлено при проверке: путь вида `../x` в имени репозитория GitHub больше не проходит.
- «Сводка времени и ворклоги Jira…»: день и неделя, время из сессий Claude по ключам задач, описание из названий сессий и коммитов GitLab, редактируемая таблица, публикация в Jira только по кнопке с журналом и откатом; «Динамика бэклога…» по месяцам.
- «GitLab: пайплайны, файлы, раннеры…»: ваша собственная панель. Проекты (поиск), пайплайны с запуском (ветка и переменные), повтором и остановкой, джобы и логи; дерево файлов с редактором и коммитом (в ветку или в новую ветку); раннеры (список, пауза и возобновление); merge requests со слиянием. Раннеры и слияние недоступны Claude.
- Claude + GitLab: MCP-инструмент `gitlab` через брокер (чтение репозитория, MR, пайплайны, джобы и логи; новая ветка, коммит в неё и MR сразу; коммит в существующую ветку, слияние MR и запуск/остановка пайплайнов только с вашим подтверждением; сообщение коммита всегда подтверждается и редактируется вами). Force-push и удаление веток недостижимы. Проверено сквозным тестом на локальном сервере.
- «Интеграции…»: Jira, GitLab и GitHub (несколько каждого вида), токен зашифрованно на этом компьютере, проверка подключения, обновление, отзыв, удаление, закрепление сертификата, привязка проектов и хостов. Права Claude и запрет force-push зафиксированы в коде и тестах (docs/INTEGRATIONS.md). Операции с репозиторием и Jira — следующими шагами.
- «Расход токенов…» (Меню, Ctrl+K): вход, выход и кэш по дням, проектам и моделям за 7/30/90 дней, из локальной истории `~/.claude/projects`. Ничего не отправляется; деньги не считаются.
- Import from PuTTY (Windows registry) and MobaXterm (MobaXterm.ini) through the same matching pipeline. Written from the documented formats, tested on samples only, not on real data. .ppk keys get a hint to convert them for OpenSSH.
- SecureCRT: the session key file is read; the key is written to the ssh config as IdentityFile.
- Host passwords: when ssh asks for a password, Ops Deck offers to enter it and keep it encrypted on this PC (DPAPI on Windows, mode-600 file on Linux). It is typed only into the ssh prompt and is never shown to Claude. Host menu: «Забыть сохранённый пароль»; «Сбросить…» can delete all of them.
- Hosts: one import pipeline for ansible, ~/.ssh/config and SecureCRT (src/core/importer.js). Same IP / name / FQDN merge automatically; «похоже, но не уверен» pairs go to «Проверить совпадения»; field conflicts are resolved by source priority (ssh-config > SecureCRT > ansible) and listed. The inventory name becomes the host name, others are kept as aliases.
- Inventory: `dns_ip` is read as the IP, `ansible_ssh_host` as the DNS name (name first, IP when there is no name, and automatically when the name does not resolve); group_vars/host_vars are read from up to four levels above the inventory (e.g. cmss/group_vars/all.yml); tree = inventory > ansible group > sub-group, a host in several groups appears in each; keepalived groups are tagged VIP.
- SecureCRT: sessions that share one address (bastion, port forwarding) are no longer merged by address; unpaired sessions go to «SecureCRT (без пары)» and move under their inventory host when it is imported.
- «Сбросить…»: hosts and lists / ssh files written by Ops Deck / passwords and grants, with a preview. Deleted hosts are no longer remembered, imports bring them back.
- Fix: the identity module was missing from the page build, so linking sources never ran in the app (user and address were not filled in). A test now checks every module is bundled.
- ssh config is no longer written automatically after an ansible import; «Дополнить ssh-конфиг…» does it on request.
- Bulk «Удалить хосты…» (filter, select, IP-named hosts) and «Удалить все хосты без списка» in the «Без списка» menu.
- ssh config: hosts covered by a mask but with a known address get their own `HostName` block first; knock uses `Match originalhost`, so it still matches and knocks the real address.
- ssh tab: when the name does not resolve, the app asks for the real address, remembers it and reconnects; a known address is passed with `-o HostName=` when the config has none.
- Unified look of controls: buttons, inputs, selects, toggle switches instead of checkboxes, dialogs; readable permission status in settings.
- Hosts can be deleted (menu «Удалить хост…»); lists: delete the folder only, or the folder together with its hosts; deleted hosts are not brought back by re-imports (menu «Хосты» → «Вернуть удалённые хосты»).
- «Claude рядом» is pinned at the right of the tab bar and stays visible with many tabs; tabs keep a readable width and scroll; thin dark scrollbars everywhere.
- ssh: missing user / address is taken from ssh-config masks, linked sources or asked once and remembered; address also from a machine with the same short name.
- Standalone desktop app (Electron shell in `desktop/`) with the same page and the same `desktop` API, no Claude account needed; Windows installer (NSIS) + portable exe, Linux AppImage + .deb built by GitHub Actions on `v*` tags. See docs/DESKTOP.md.
- Linux: POSIX quoting for typed commands, nauclaude detection, clipboard hints, scripts/linux-check.sh, README section.
- VS Code stage 1: open projects, session folders and hosts (Remote-SSH) in VS Code; prepare VS Code extensions; plan for stages 2-3.
- Hosts from ansible, ssh-config and SecureCRT are linked by IP and similar names (user, port, ProxyJump filled in), duplicates can be merged; broker accepts hosts by name or IP, explains masks, decodes ssh errors, allows systemctl --failed.
- Settings show permission state.
- Inventory: group_vars/host_vars, inheritance, {{ inventory_hostname }} and ProxyJump from ansible_ssh_common_args (built-in parser); ssh connects from inventory data when ~/.ssh/config has no entry.
- Claude manager reads ~/.claude.json, plugin skills and project CLAUDE.md files; claude runs via cmd on Windows.
- Simpler top bar (menus instead of ten buttons); "Claude рядом" docks claude to the right of a host terminal with the host access status.
- Fix: first-run wizard and settings stay available while a step is open (they hide and come back instead of closing).
- Local models (Ollama): GPU-aware model list, Ollama as provider, light/heavy routing and `local_llm` MCP tool with a VRAM guard. See docs/LOCAL.md.
- Settings dialog, first-run wizard (tool checks, first steps), daily update check against GitHub releases (toggle).
- Claude manager: MCP servers (list/add/remove), skills, plugin toggles, CLAUDE.md editor with diff and backup. See docs/MANAGER.md.
- Providers: own Anthropic-compatible endpoints (encrypted token, per-tab environment, model map), connection test, per-project provider, "continue on another provider" via a session brief. See docs/PROVIDERS.md.

## 0.0.1 - Init
- Project plan and scope fixed (see docs/PLAN.md). No code yet.
