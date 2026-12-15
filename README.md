# Ops Deck

**🇷🇺 Русский** · [🇬🇧 English](#-english) · [Пошаговая настройка (SETUP.md)](docs/SETUP.md) · [Скачать релиз](https://github.com/Torivald/ops-deck/releases/latest) · [История изменений](CHANGELOG.md)

---

## 🇷🇺 Русский

**Ops Deck** это рабочее место для DevOps, SRE и системных администраторов, где SSH-хосты, диагностика серверов, AI-агенты (Claude Code, Antigravity и кастомные провайдеры), Docker, Ansible, редактор конфигов, SFTP и интеграции с Jira/GitLab/GitHub объединены в одном приложении.

Приложение ничего не подменяет и никуда не отправляет ваши ключи: внутри работают настоящие системный `ssh`, `claude`, `agy`, `docker` и `ansible`, а все токены и пароли остаются на вашем компьютере (DPAPI на Windows, системная связка ключей или права `600` на Linux).

### Живой обзор возможностей

![Возможности Ops Deck: защита prod, диагностика, AI, Docker, Ansible](docs/screenshots/workflows-showcase.gif)

### 14 тем оформления и кастомизация как в Telegram и Discord (новинка v2.0)

Выбирайте готовую тему (стандартная спокойная тёмная/светлая остаётся по умолчанию) или собирайте свой внешний вид: **14 скинов** (Cyberpunk 2077 / Edgerunners, macOS Liquid Glass, VS Code Dark Modern, Telegram Night, Discord Ash, D&D Tabletop, Матрица, Ретро-янтарь, Catppuccin Mocha, Nothing OLED, Blueprint CAD, Сакура), **10 акцентных цветов** с автопроверкой контраста WCAG 4.5:1, **4 формы кнопок и углов**, **6 текстур фона**, **свои обои** с регулировкой прозрачности панелей и **12 консольных палитр**.

![Темы оформления Ops Deck v2.0](docs/screenshots/themes-showcase.gif)

---

### Чем Ops Deck отличается от обычных SSH-клиентов и IDE (наши уникальные фишки)

- **Управляемый доступ AI к реальным серверам (MCP-брокер).** AI-агент может сам диагностировать серверы, но только в рамках выданных вами прав (только чтение или запись на конкретные хосты/маски, с ограничением по времени). Любая команда на `prod` всегда требует вашего подтверждения.
- **Передача контекста между AI (Handoff).** Начали разбор инцидента в Claude Code и хотите продолжить в Antigravity или другом провайдере? Передавайте полную историю сессии между агентами без потери контекста.
- **Изолированные `git worktree` для каждой AI-сессии.** Агент правит код в отдельной локальной ветке и папке (`~/.ops-deck/worktrees`), не трогая вашу текущую рабочую директорию и незакоммиченные изменения.
- **Быстрая диагностика хоста с детекцией OOM и критичных логов.** За один запуск собирает CPU/RAM/Swap/диски, проверяет EOL операционной системы, необходимость перезагрузки ядра, NTP, сессии, топ процессов по памяти, перезапуски Docker по OOM (`OOMKilled`, `RestartCount`) и критичные записи из `journalctl`/`dmesg` (автоматически применяя `sudo -n`, если есть права без пароля).
- **Умная защита продакшна на всех уровнях.** Хосты с меткой `prod` получают красную полосу на вкладке и красную рамку вокруг консоли; Ansible требует отдельного подтверждения для `prod` и не сохраняет vault/sudo пароли на диск; force-push в Git запрещён всегда.
- **Вставка по ПКМ без лишнего шума.** Правый клик в терминале сразу вставляет текст из буфера и сохраняет фокус ввода (печатать и нажимать Enter можно сразу); контекстное меню открывается при пустом буфере или через `Shift+ПКМ`.
- **Единый SSH-ключ по умолчанию + вход по ключу или паролю для любого хоста.** Задайте основной ключ один раз в настройках или мастере запуска, а для нестандартных серверов из inventory переопределяйте ключ или пароль прямо в диалоге подключения.
- **Автоматическая маскировка секретов.** Пароли и токены скрываются в журналах SSH-сессий, а встроенный редактор предупреждает о секретах в коде ещё до сохранения.
- **Сводка рабочего дня (Worklog).** Черновик списания времени в Jira по вашей реальной активности за день с предпросмотром и откатом. Публикует только ваша кнопка.

---

### Полный список возможностей

| Раздел | Что умеет |
|---|---|
| **Хосты и SSH** | Дерево хостов с папками, тегами и заметками, быстрый поиск (`/` и `Ctrl+K`), вкладки SSH и локального терминала, дефолтный SSH-ключ, ручное добавление хостов, вход по ключу или паролю, туннели, port knocking, маски в `~/.ssh/config`, импорт из SecureCRT, PuTTY и Ansible inventory. |
| **Диагностика хоста** | 4 KPI-карточки (CPU, RAM, Swap, Uptime), таблица дисков с полосами заполнения, проверка EOL ОС, виртуализация, проверка обновления ядра, сеть/NTP, активные сессии, топ-5 процессов по RAM, OOM-проверка Docker и критичные ошибки `journalctl`/`dmesg`. |
| **AI-агенты** | Claude Code, Antigravity CLI, кастомные провайдеры (свои endpoint и скрипты запуска), локальные модели (Ollama / LM Studio), запуск из меню проекта любым подключённым агентом, док-панель AI рядом с терминалом (`Ctrl+Shift+D`), менеджер MCP/Skills/Plugins, Handoff, git worktree, статистика использования. |
| **Docker** | Управление контейнерами, compose-проектами, образами, томами, сетями, событиями, логами и графиками нагрузки локально и на удалённых хостах по SSH. Если локальный Docker не запущен, доступна кнопка запуска прямо в интерфейсе. |
| **Ansible** | Проверка (`--check`) и запуск плейбуков локально или внутри Docker-контейнера, автоматическая подстановка `hosts_target` без дублирующего `--limit`, отдельный ручной `--limit`, структурный разбор по хостам и задачам, объяснение частых ошибок, одноразовые vault/sudo пароли. |
| **Файлы и редактор** | Двухпанельный файловый менеджер (компьютер и хост рядом), встроенный редактор Monaco со схемами и подсказками (Ansible, GitLab CI, docker-compose, GitHub Actions, Prometheus), поиск секретов, работа с Git-ветками и разбор merge-конфликтов. |
| **Интеграции** | Jira, GitLab, GitHub (свои серверы и личные токены), расширение-компаньон для VS Code, сводка времени за день, системные уведомления о завершении задач AI. |
| **Внешний вид** | 14 тем оформления (тёмная Ops Deck по умолчанию), 10 акцентных цветов, 4 формы углов, 6 текстур, пользовательские обои с прозрачностью панелей, 12 консольных палитр с контрастом WCAG 4.5:1, масштаб отдельно для каждого монитора (FullHD / 2K / 4K), 3 варианта навигации. |

| | |
|---|---|
| [![Хосты и терминалы](docs/screenshots/hosts.png)](docs/screenshots/hosts.png)<br>**Хосты и терминалы** | [![Docker](docs/screenshots/docker.png)](docs/screenshots/docker.png)<br>**Docker: контейнеры, compose, логи, метрики** |
| [![Ansible](docs/screenshots/ansible.png)](docs/screenshots/ansible.png)<br>**Ansible: --check, запуск и разбор задач** | [![Файлы](docs/screenshots/files.png)](docs/screenshots/files.png)<br>**Файлы: компьютер и хост рядом** |

---

### Быстрый старт и установка

1. Скачайте актуальный установщик из [Releases](https://github.com/Torivald/ops-deck/releases/latest):
   - **Windows:** `OpsDeck-Setup-x.y.z.exe` (установщик) или `OpsDeck-Portable-x.y.z.exe` (портативная версия). Установщик не подписан коммерческим сертификатом, поэтому SmartScreen покажет «неизвестный издатель».
   - **Linux:** `.deb` (Debian 10+, Ubuntu 22.04+), `.rpm` (Fedora, RHEL/Alma/Rocky 8+, openSUSE) или `.AppImage` (Arch и остальные дистрибутивы). Для проверки зависимостей (`bash`, `ssh`, `git`, `node`, `claude`) запустите `scripts/linux-check.sh`.
2. При первом запуске откроется **Мастер настройки** из 5 шагов: выбор темы и масштаба, шрифта консоли, нужных разделов, источников хостов + SSH-ключа по умолчанию и AI-провайдера.
3. Подробная пошаговая инструкция под все сценарии (SSH, ключи, AI, Docker, Ansible, Jira/GitLab/GitHub, темы и безопасность): **[docs/SETUP.md](docs/SETUP.md)**.

### Документация

[Пошаговая настройка](docs/SETUP.md) · [Интеграции](docs/INTEGRATIONS.md) · [Брокер доступа AI](docs/BROKER.md) · [Провайдеры AI](docs/PROVIDERS.md) · [Менеджер Claude](docs/MANAGER.md) · [Локальные модели](docs/LOCAL.md) · [VS Code](docs/VSCODE.md) · [Настольная версия](docs/DESKTOP.md) · [План проверки](docs/TESTPLAN.md) · [История изменений](CHANGELOG.md)

---

## 🇬🇧 English

**Ops Deck** is a unified desktop workspace for DevOps, SRE and systems engineers combining SSH hosts, one-click host diagnostics, multi-provider AI agents (Claude Code, Antigravity CLI, custom endpoints and local Ollama models), Docker, Ansible, a schema-aware config editor, two-pane SFTP and Jira/GitLab/GitHub integrations in one window.

Nothing is proxied to third-party clouds: the real system `ssh`, `claude`, `agy`, `docker` and `ansible` binaries run locally, and all keys, tokens and passwords remain on your machine (Windows DPAPI or Linux keyring / mode `600`). The UI is currently in Russian.

### Themes & Customization (New in v2.0)

Choose from **14 built-in themes** (default Ops Deck Dark/Light, Cyberpunk 2077 / Edgerunners, macOS Liquid Glass, VS Code Dark Modern, Telegram Night, Discord Ash, D&D Tabletop, Matrix, Retro Amber, Catppuccin Mocha, Nothing OLED, Blueprint CAD, Sakura Light), **10 contrast-checked accent colors**, **4 button/corner shapes**, **6 background textures**, **custom wallpapers with translucent panels** and **12 WCAG-verified terminal palettes**.

### Key Highlights

- **Permissioned AI access to real servers (MCP Broker):** Grant read-only or read-write access per host or mask with expiry. Commands targeting `prod` always require explicit approval.
- **Cross-agent Handoff & Git Worktrees:** Hand off full session context between Claude Code and Antigravity, and run each AI coding session in an isolated `git worktree` without touching your working tree.
- **Deep Host Diagnostics:** 4 KPI cards (CPU, RAM, Swap, Uptime), disk table, OS EOL check, kernel reboot detection, NTP/network, top memory processes, Docker OOM detection (`OOMKilled` / `RestartCount`) and critical `journalctl`/`dmesg` errors (using passwordless `sudo -n` when available).
- **Production Safety Everywhere:** Visual `prod` badges and red terminal frame, mandatory `prod` confirmation in Ansible, ephemeral vault/sudo passwords, secret masking in SSH logs and permanent force-push blocking.
- **Docker & Ansible Built In:** Manage local and remote SSH Docker daemons (with a button to start local Docker when stopped) and run Ansible playbooks locally or inside Docker with `--check`, structured recap and failure hints.
- **Per-Monitor Scaling & Multi-Layout Navigation:** Independent zoom per display (FullHD, 2K, 4K), compact/spacious density and top/rail/sidebar navigation.

### Download & Docs

Grab installers for Windows (`.exe` / portable) and Linux (`.deb`, `.rpm`, `.AppImage`) from [Releases](https://github.com/Torivald/ops-deck/releases/latest).

Documentation (in Russian): [Step-by-Step Setup](docs/SETUP.md) · [Integrations](docs/INTEGRATIONS.md) · [AI Access Broker](docs/BROKER.md) · [Providers](docs/PROVIDERS.md) · [Claude Manager](docs/MANAGER.md) · [Local Models](docs/LOCAL.md) · [VS Code](docs/VSCODE.md) · [Desktop Build](docs/DESKTOP.md) · [Changelog](CHANGELOG.md)

---

This is a public community project provided **as is** under the [MIT license](LICENSE). The author is not responsible for how it is used or for any damage it may cause. Follow your organization's policies. Ideas, issues and pull requests are welcome.

Проект публичный и распространяется **как есть** по лицензии [MIT](LICENSE). Автор не отвечает за последствия использования. Соблюдайте правила вашей организации.
