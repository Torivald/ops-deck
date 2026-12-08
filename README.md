# Ops Deck

**🇷🇺 Русский** · [🇬🇧 English](#-english)

## 🇷🇺 Русский

**Ops Deck** это центр управления для тех, кто каждый день работает с серверами и Claude: терминалы, SSH-хосты, сессии Claude, Docker, Ansible, правка конфигов и интеграции с Jira, GitLab и GitHub в одном окне. Приложение ничего не подменяет: внутри настоящие `claude` и системный `ssh`, а ключи, токены и пароли остаются на вашем компьютере. Работает на Windows и Linux, интерфейс на русском.

[![Хосты и терминалы](docs/screenshots/hosts.png)](docs/screenshots/hosts.png)

| | |
|---|---|
| [![Docker](docs/screenshots/docker.png)](docs/screenshots/docker.png)<br>**Docker: контейнеры, compose-проекты, образы, тома, сети** | [![Ansible](docs/screenshots/ansible.png)](docs/screenshots/ansible.png)<br>**Ansible: проверка и запуск плейбуков** |
| [![Файлы](docs/screenshots/files.png)](docs/screenshots/files.png)<br>**Файлы: этот компьютер и хост рядом** | [![Настройки](docs/screenshots/settings.png)](docs/screenshots/settings.png)<br>**Настройки: тема, масштаб, плотность, светлая тема** |

### Возможности

- **Хосты и терминалы.** Дерево хостов с группами и метками, быстрый поиск, вкладки SSH и локальных терминалов, туннели, port knocking, маски в `~/.ssh/config`. Импорт из SecureCRT, PuTTY и ansible-инвентарей.
- **Защита продакшна.** Хосты с меткой `prod` видны сразу: красная точка, красная полоса на вкладке, тонкая красная рамка консоли. Опасные действия просят подтверждение.
- **Claude.** Сессии `claude` по проектам и хостам, отдельные worktree для веток, несколько провайдеров (официальный и свои endpoint или скрипты запуска), менеджер MCP, плагинов и навыков, очередь передачи задач, статистика использования.
- **Доступ Claude к хостам только по вашему разрешению.** Режим чтения или записи на выбранные хосты, можно отозвать. Команды на `prod` каждый раз спрашивают.
- **Docker.** Контейнеры как в Docker Desktop: запуск, остановка, логи, терминал внутри, группировка по compose-проектам, образы, тома, сети, события, графики нагрузки. Локально и на хостах по SSH.
- **Ansible.** Проверка (`--check`) и запуск плейбуков локально или в Docker, структурный разбор результата по хостам и задачам, пароли vault и sudo хранятся только на время запуска, `prod` защищён отдельным подтверждением.
- **Файлы и правка.** Двухпанельный обмен файлами с хостом, встроенный редактор с подсказками и схемами (Ansible, GitLab CI, docker-compose, GitHub Actions, Prometheus), поиск секретов при вводе и сохранении, проверка всего репозитория.
- **Jira, GitLab, GitHub.** Свои серверы и личные токены, ваши ключи проектов. Claude читает задачи, MR и пайплайны, создаёт ветки и MR. Пуш в существующую ветку, слияние и запуск пайплайна только с вашего разрешения. Force-push запрещён всегда.
- **Журналы SSH-сессий.** Файл на сессию по проектам («проект-хост-ГГММДД-ччмм.log»), своя папка, ротация по сроку (по умолчанию полгода) и размеру, просмотр и поиск в приложении, пароли и токены скрываются.
- **Сводка времени.** Черновик ворклогов по активности за день: предпросмотр, журнал, откат. Публикует только ваша кнопка.
- **Внешний вид.** Тёмная и светлая темы, масштаб отдельно для каждого монитора (FullHD, 2K, 4K), две плотности, три варианта расположения разделов, палитры консоли с проверенным контрастом, встроенные шрифты Inter и JetBrains Mono.
- **Расширение для VS Code**, уведомления, проверка обновлений по релизам GitHub.

### Скачать

Установщики Windows (`OpsDeck-Setup-x.y.z.exe` и портативный exe) и Linux (`OpsDeck-Debian-Ubuntu-x.y.z.deb` для Debian 10+ и Ubuntu 22.04+, `OpsDeck-Fedora-RHEL-openSUSE-x.y.z.rpm` для Fedora, RHEL/Alma/Rocky 8+ и openSUSE, `OpsDeck-Linux-x.y.z.AppImage` для остальных, например Arch) лежат в [Releases](https://github.com/Torivald/ops-deck/releases). Приложение также ставится как артефакт Claude («Установить как приложение»). Подробности: [docs/DESKTOP.md](docs/DESKTOP.md). Установщик Windows не подписан, SmartScreen покажет «неизвестный издатель».

На Linux проверьте окружение скриптом `scripts/linux-check.sh`: нужны `bash`, `ssh`, `git`, `node` и `claude`. Токены лежат в `~/.ops-deck/secrets` с правами 600, на Windows они шифруются через DPAPI.

### Документация

[Интеграции](docs/INTEGRATIONS.md) · [Брокер доступа Claude](docs/BROKER.md) · [Провайдеры](docs/PROVIDERS.md) · [Менеджер Claude](docs/MANAGER.md) · [Локальные модели](docs/LOCAL.md) · [VS Code](docs/VSCODE.md) · [Настольная версия](docs/DESKTOP.md) · [План проверки](docs/TESTPLAN.md) · [История изменений](CHANGELOG.md)

### Статус

Версия 1.0.0. Основные сценарии проверены автоматическими тестами и на тестовых стендах. На реальных Windows с масштабом 125 и 150%, на нескольких мониторах и с рабочими Jira и GitLab проверка продолжается, сообщения об ошибках приветствуются.

---

## 🇬🇧 English

**Ops Deck** is a control center for people who work with servers and Claude every day: terminals, SSH hosts, Claude sessions, Docker, Ansible, config editing and Jira, GitLab and GitHub integrations in one window. It replaces nothing: the real `claude` CLI and your system `ssh` run inside, and keys, tokens and passwords stay on your computer. Windows and Linux. The interface is in Russian.

[![Hosts and terminals](docs/screenshots/hosts.png)](docs/screenshots/hosts.png)

| | |
|---|---|
| [![Docker](docs/screenshots/docker.png)](docs/screenshots/docker.png)<br>**Docker: containers, compose projects, images, volumes, networks** | [![Ansible](docs/screenshots/ansible.png)](docs/screenshots/ansible.png)<br>**Ansible: check and run playbooks** |
| [![Files](docs/screenshots/files.png)](docs/screenshots/files.png)<br>**Files: this computer and a host side by side** | [![Settings](docs/screenshots/settings.png)](docs/screenshots/settings.png)<br>**Settings: theme, scale, density, light theme** |

### Features

- **Hosts and terminals.** A host tree with groups and tags, quick search, SSH and local terminal tabs, tunnels, port knocking, host masks in `~/.ssh/config`. Import from SecureCRT, PuTTY and Ansible inventories.
- **Production safety.** Hosts tagged `prod` stand out: a red dot, a red stripe on the tab and a thin red frame around the console. Risky actions ask for confirmation.
- **Claude.** `claude` sessions per project and host, separate worktrees for branches, several providers (official, your own endpoints or launch scripts), an MCP, plugin and skill manager, a handoff queue, usage statistics.
- **Claude reaches hosts only with your permission.** Read-only or read-write on chosen hosts, revocable. Commands on `prod` ask every time.
- **Docker.** Containers like in Docker Desktop: start, stop, logs, a terminal inside, grouping by compose project, images, volumes, networks, events, load charts. Locally and on hosts over SSH.
- **Ansible.** `--check` and run for playbooks locally or in Docker, a structured per host and per task result, vault and sudo passwords kept only for the duration of a run, `prod` guarded by a separate confirmation.
- **Files and editing.** A two-pane file exchange with a host, a built-in editor with completion and schemas (Ansible, GitLab CI, docker-compose, GitHub Actions, Prometheus), secret detection while typing and on save, a whole-repository check.
- **Jira, GitLab, GitHub.** Your own servers and personal tokens, your project keys. Claude reads issues, merge requests and pipelines and creates branches and merge requests. Pushing to an existing branch, merging and running a pipeline need your approval. Force push is always blocked.
- **Time summary.** A worklog draft from the day's activity with preview, a journal and rollback. Only your own button publishes.
- **Appearance.** Dark and light themes, scale remembered per monitor (FullHD, 2K, 4K), two densities, three navigation layouts, console palettes with verified contrast, bundled Inter and JetBrains Mono fonts.
- **A VS Code companion extension**, notifications, update checks against GitHub releases.

### Download

Windows installers (`OpsDeck-Setup-x.y.z.exe` and a portable exe) and Linux (`OpsDeck-Debian-Ubuntu-x.y.z.deb` for Debian 10+ and Ubuntu 22.04+, `OpsDeck-Fedora-RHEL-openSUSE-x.y.z.rpm` for Fedora, RHEL/Alma/Rocky 8+ and openSUSE, `OpsDeck-Linux-x.y.z.AppImage` for the rest, such as Arch) are in [Releases](https://github.com/Torivald/ops-deck/releases). The app can also be installed as a Claude artifact ("Install as app"). Details: [docs/DESKTOP.md](docs/DESKTOP.md). The Windows installer is not code-signed, so SmartScreen shows "unknown publisher".

On Linux run `scripts/linux-check.sh` to check your environment: `bash`, `ssh`, `git`, `node` and `claude` are required. Tokens are stored in `~/.ops-deck/secrets` with mode 600; on Windows they are encrypted with DPAPI.

### Documentation

The documents are in Russian: [Integrations](docs/INTEGRATIONS.md) · [Claude access broker](docs/BROKER.md) · [Providers](docs/PROVIDERS.md) · [Claude manager](docs/MANAGER.md) · [Local models](docs/LOCAL.md) · [VS Code](docs/VSCODE.md) · [Desktop build](docs/DESKTOP.md) · [Test plan](docs/TESTPLAN.md) · [Changelog](CHANGELOG.md)

### Status

Version 1.0.0. The main flows are covered by automated tests and test setups. Checks on real Windows with 125 and 150% scaling, on several monitors and against production Jira and GitLab are still in progress; bug reports are welcome.

---

This is a public community project provided **as is** under the [MIT license](LICENSE). The author is not responsible for how it is used or for any damage it may cause. Follow your organization's policies. Ideas, issues and pull requests are welcome.

Проект публичный и распространяется **как есть** по лицензии [MIT](LICENSE). Автор не отвечает за последствия использования. Соблюдайте правила вашей организации.
