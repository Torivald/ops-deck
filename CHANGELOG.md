# Changelog

## Unreleased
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
