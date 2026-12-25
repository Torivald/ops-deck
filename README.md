# Ops Deck

**Единое десктопное рабочее место для DevOps, SRE и системных администраторов (v4.0)**

**🇷🇺 Русский** · [🇬🇧 English](#-english) · [Быстрый старт](#быстрый-старт-и-установка) · [Пошаговая настройка (SETUP.md)](docs/SETUP.md) · [Скачать релиз](https://github.com/Torivald/ops-deck/releases/latest) · [История изменений](CHANGELOG.md)

---

## 🇷🇺 Русский

**Ops Deck** объединяет в одном быстром локальном окне всё, между чем DevOps-инженер обычно переключается весь день: **SSH-хосты и терминалы**, **мониторинг и массовую диагностику**, **4+ AI-агента с локальным голосом и управлением интерфейсом**, **хранилища секретов**, **Docker**, **Ansible**, **systemd и логи**, **Trivy**, **полноценный Git-клиент с редактором Monaco**, **двухпанельный файловый менеджер**, **генератор отчётов по инцидентам** и **интеграции с Jira, GitLab, GitHub и VS Code**.

> **Принцип работы: 100% локально и честно.** Ops Deck ничего не проксирует через чужие облака и не меняет ваш `~/.ssh/config`. Внутри запускаются настоящие системные `ssh`, `claude`, `agy`, `codex`, `opencode`, `docker`, `ansible`, `git` и `trivy`, а все токены, ключи и пароли остаются только на вашем компьютере (Windows DPAPI, системная связка ключей Linux/macOS или файлы с правами `0600`).

![Возможности Ops Deck: защита prod, диагностика, AI, Docker, Ansible](docs/screenshots/workflows-showcase.gif)

---

## Уникальные фишки, которых нет в обычных SSH-клиентах и IDE

1. **Локальный голосовой режим (STT + TTS) с нулевым расходом LLM-токенов *(v4.0)***
   Говорите с AI-ассистентом голосом и слушайте ответы вслух: **ни один LLM-токен на речь не тратится**. Встроен кроссплатформенный локальный сервер [`scripts/voice-server.py`](scripts/voice-server.py) (`faster-whisper` + `edge-tts` + `F5-TTS` с голосами персонажей), автозапуск и остановка сервера вместе с приложением, поддержка `Piper TTS` и системных голосов ОС, три готовых профиля («Офисный» на CPU, «Баланс», «Студия» с GPU), горячая клавиша `Ctrl+Shift+M`, активация по ключевому слову (wake word) и фонетический словарь DevOps-терминов (`nginx`, `kubectl`, `ansible`, `postgres`, `sftp`, `prod`…).

2. **Управляемый доступ AI к реальной инфраструктуре и интерфейсу (`ops-deck-broker`) *(v4.0)***
   Подключает к Claude Code, Antigravity, Codex и OpenCode **11 MCP-инструментов** (`host_list`, `host_run`, `docker`, `ansible`, `trivy_scan`, `gitlab`, `jira`, `github`, `integration_list`, `active_context`, `ui_control`).
   - AI **видит контекст вашей работы** (`active_context` с авто-маскированием секретов) и может сам управлять приложением (`ui_control`): открыть SSH-вкладку, отправить команду в открытый терминал, открыть и вживую отредактировать файл в Monaco, подготовить Ansible-запуск, сменить тему или позвать ассистента.
   - **Жёсткая модель прав:** доступы выдаются по хостам или маскам (`ro` / `rw`) с таймером истечения. Любая запись, изменение файла, выдача прав или команда на `prod` всегда требуют явного подтверждения с защитой от случайного нажатия (700 мс guard, игнор голых `Esc`/`Space`/`Enter`, подтверждение через `Ctrl+Enter`). Ведётся единый журнал аудита (`~/.ops-deck/audit/`) и есть кнопка мгновенного отзыва всех выданных прав.

3. **Четыре AI CLI + локальные/LAN-модели + кросс-агентный Handoff**
   В одном окне работают **Claude Code**, **Antigravity CLI (`agy`)**, **Codex CLI**, **OpenCode**, любые кастомные провайдеры и **локальные/LAN-модели** (`Ollama`, `llama.cpp`, `LM Studio`, `vLLM`, `LiteLLM` с распределением ролей `light` / `heavy` / `docs` и MCP-мостом `ops-deck-local`).
   - **Handoff между агентами:** начали разбор инцидента в Claude Code и сразу передаёте задачу, ветку git, изменённые файлы и очищенную от секретов историю в Antigravity или OpenCode.
   - **Изолированные `git worktree`:** AI правит код в отдельной локальной ветке (`~/.ops-deck/worktrees`), не ломая вашу рабочую директорию.
   - **Смена модели на лету** прямо в открытой вкладке и док-панель AI рядом с SSH-терминалом (`Ctrl+Shift+D`) с пересылкой выделенного вывода (`Ctrl+Shift+L`, без авто-`Enter`).

4. **Единая подсистема хранилищ секретов (`Ctrl+Shift+K`), физически изолированная от AI**
   Прямая работа с **KeePass** (`.kdbx` через встроенный парсер `kdbxweb` + Argon2 и `keepassxc-cli`, записи и вложения), **HashiCorp Vault** (OIDC-логин с локальным callback, токен, динамические креды БД с TTL/продлением/отзывом, подпись SSH-сертификатов с автообновлением, KV v1/v2), **Passwork REST v4** и **Devolutions Server (DVLS)**. Автоочистка буфера обмена через 30 секунд, привязки «Запомнить источник» (в `state.json` сохраняется только ссылка, а не пароль) для SSH, `sudo`, Ansible и сниппетов. AI-агенты не имеют доступа к хранилищу и его путям.

5. **Массовая 2-фазная диагностика и «Расследовать с AI (RCA)»**
   - **Фаза 1:** быстрый опрос группы или всех хостов с автообнаружением `systemd`-юнитов и Docker-контейнеров.
   - **Фаза 2:** глубокий сбор логов (`journalctl`/`dmesg` через беспарольный `sudo -n`), конфигов, Docker OOM (`OOMKilled`, `RestartCount`), PromQL и API виртуализации (**Proxmox VE**, **VMware vSphere**) только по проблемным узлам.
   - Экспорт в самодостаточный **4-вкладочный HTML-отчёт** («Статистика», «Проблемные», «Все по группам», «Алерты»), снимок инфраструктуры `memory.md` или готовый **RCA-бандл** для разбора с AI (без утечки `Config.Env` контейнеров).

6. **Умная защита продакшна на всех уровнях**
   Хосты `prod` автоматически определяются по тегу, имени, группе и маркерам → красная полоса на вкладке и красная рамка вокруг терминала; вставка из истории команд без авто-`Enter`; в Ansible, `systemd` и `ui_control` действует обязательное подтверждение (для опасных операций с вводом `prod` и 3-секундной задержкой); в Git защищены ветки `main`/`master`/`prod*` и запрещён слепой `force push`.

7. **Изолированный SSH-конфиг и идеальная работа с буфером на Linux и Windows**
   - Ops Deck держит свой `~/.ops-deck/ssh/config` (`ssh -F`) и **не редактирует ваш `~/.ssh/config`**: ваши правила, `Include config.d/*` и `Match host` всегда имеют приоритет.
   - **Единый контроллер вставки (`createPasteGuard`)**: никаких двойных вставок на Linux и Windows ни по **СКМ** (`PRIMARY`), ни по **ПКМ**, ни по **`Ctrl+V` / `Ctrl+Shift+V`** (включая русскую раскладку `Ctrl+М`), ни по **`Shift+Insert`**, ни при вставке скриншотов и файлов. Работает `Shift+Enter` для многострочного ввода в AI-чатах, write-only `OSC 52` и автокопирование выделения.

8. **26 тем оформления + 12 Anime-скинов и ИИ-ассистенты персонажей**
   От строгого инженерного минимализма до яркой кастомизации: **14 базовых тем** (Тёмная/Светлая Ops Deck, Cyberpunk 2077 / Edgerunners, macOS Liquid Glass, VS Code Dark Modern, Telegram Night, Discord Ash, D&D Tabletop, Матрица, Ретро-янтарь, Catppuccin Mocha, Nothing OLED, Blueprint CAD, Сакура) + **12 Anime-тем** для 6 персонажей (**Резе**, **Макима**, **Pukey Goddess**, **Ехидна**, **Рам**, **Рем**) с портретами, иконками, звуками и отдельными сессиями ИИ-ассистентов с характером персонажа.

![Темы оформления Ops Deck](docs/screenshots/themes-showcase.gif)

---

## Все возможности приложения

### Хосты, SSH и терминалы
- **Дерево хостов:** папки, теги, заметки, фильтры, мгновенный поиск (`/` и `Ctrl+K`), карточка «Откуда этот хост…» (файл и строка в inventory / `ssh_config` / SecureCRT).
- **Импорт и подключение:** импорт из `~/.ssh/config`, **Ansible inventory** (INI/YAML, снятие вложенных кавычек, сохранение групп), **SecureCRT**, **PuTTY** (реестр Windows), **MobaXterm**; ручное добавление и настройка хостов, единый SSH-ключ по умолчанию (`IdentitiesOnly=yes`), вход по ключу или паролю.
- **Инструменты SSH:** проброс портов (SSH-туннели), port knocking, сравнение двух хостов, массовая отправка команды во все открытые SSH-вкладки (с подтверждением и списком хостов), сохранённые команды и сниппеты с переменными (`$VAR`, `${VAR}`, `{{var}}` и подтягиванием из `.env`).
- **Умная история команд (`Ctrl+Shift+R`):** локальный индекс с маскированием секретов и автоматической фильтрацией паролей, импорт из базы **Atuin**, фильтры «текущий хост / проект / все», нечёткий поиск.
- **Журналы SSH-сессий:** отдельный лог на вкладку в папке проекта с авто-маскированием секретов, настраиваемой ротацией по дням и МБ, встроенным поиском по всем журналам.
- **Комфорт терминала:** вставка по ПКМ без лишнего меню (меню открывается при пустом буфере или по `Shift+ПКМ`), вставка скриншотов из буфера (`Win+Shift+S`, `wl-paste`, `xclip`) и перетаскивание файлов путями в консоль, стабильная прокрутка на дробном DPI (125%/150%) и после переключения вкладок.

### Мониторинг, диагностика, `systemd` и логи
- **Встроенный Мониторинг:** подключение **Prometheus / Alertmanager** (в т.ч. через SSH jump-хост), **Proxmox VE**, **VMware vSphere**, прямой опрос `node_exporter` / `cAdvisor` / SSH по запросу и через Watchlist (без лишней фоновой нагрузки), SVG-графики, дашборд хоста с контейнерами, быстрые PromQL-пресеты, 5 локальных правил алертов с заглушкой (15м / 1ч / 24ч) и системными уведомлениями.
- **Диагностика хоста:** 4 KPI-карточки (CPU, RAM, Swap, Uptime), диски с прогресс-барами, проверка EOL ОС, виртуализация, проверка обновления ядра и необходимости перезагрузки, сеть и NTP, активные сеансы, топ-5 процессов по CPU и RAM, проверка Docker OOM (`OOMKilled`, `RestartCount`) и критичных ошибок `journalctl`/`dmesg`.
- **Панель `systemd` и единый просмотрщик логов:** список юнитов, просмотр unit-файлов, `systemd-timers` и `crontab`, управление сервисами с защитой `prod`; единый лог-вьюер для хостов и Docker-контейнеров с режимом `sudo`/root (пароль только в памяти или из хранилища секретов), автопоиском логов, потоком `follow`/хвост, фильтрацией по уровням, regex, инверсией и отправкой фрагмента в AI RCA.
- **Генератор отчётов по инциденту и диагностике:** собирает контекст из диагностики, алертов, логов, SSH-журналов и AI-сессий; 3 уровня детализации (подробно, кратко, 2-5 пунктов); публикация в Jira (комментарий, новая задача, списание времени с откатом), экспорт в автономный HTML или копирование.

### AI-агенты, голос и автоматизация
- **Провайдеры:** Claude Code, Antigravity CLI (`agy`), Codex CLI, OpenCode, кастомные провайдеры, локальные и LAN-модели (Ollama, `llama.cpp`, LM Studio, vLLM, LiteLLM).
- **Менеджер AI:** управление MCP-серверами, Skills, Plugins, редактирование `CLAUDE.md`, переименование (`F2`), поиск, фильтрация, закрепление, перенос между проектами и удаление сессий, статистика расхода токенов по дням/проектам/моделям.
- **Локальный голос (`scripts/voice-server.py`):** распознавание речи (`faster-whisper`, `whisper.cpp`, HTTP), озвучка (`F5-TTS`, `edge-tts`, `Piper`, системные голоса), профили «Офисный / Баланс / Студия», `Ctrl+Shift+M`, wake word, автоматическая очистка ANSI/кода перед чтением.
- **Умные уведомления:** оповещают, когда AI-агент завершил задачу или ждёт подтверждения; группируются по вкладке, не спамят при TUI-перерисовках и автоматически исчезают при возврате в окно (Windows Toast + Linux `timeoutType: 'never'`).

### Docker, Ansible, Trivy
- **Docker:** управление контейнерами, compose-проектами, образами, томами, сетями, событиями, логами и графиками нагрузки локально и на удалённых хостах по SSH; кнопка запуска остановленного демона (Docker Desktop / `systemctl start docker`); сбор read-only бандла контейнера для AI RCA.
- **Ansible:** режимы «Проверка (`--check`)», «Проверка + diff», «Реальный запуск» локально, через WSL или внутри Docker-контейнера; автоподстановка `hosts_target`, произвольные `-e` (включая JSON и `@vars.yml`) с автоподсказками переменных из плейбука, подстановка готовых команд из комментариев, `--ask-pass` и одноразовые vault/sudo пароли, структурный разбор по хостам и объяснение частых ошибок.
- **Trivy:** сканирование образов и контейнеров (`trivy image`) прямо из панели Docker, проверка репозиториев (`trivy fs`, `trivy config`), интеграция с гибридным ревью и MCP-инструмент `trivy_scan`.

### Репозитории, Git, гибридное ревью и файлы
- **Редактор Monaco с валидацией:** встроенные схемы и автодополнение для Ansible, GitLab CI, `docker-compose`, GitHub Actions, Prometheus, проверка YAML/JSON/nginx, `git blame` по строкам, предпросмотр Markdown и предупреждение о секретах до сохранения и коммита.
- **Полноценный Git-клиент:** обзор репозиториев со значками (`● N`, `↑ ↓`, `⚠`), граф коммитов, стейджинг файлов и отдельных hunk-блоков, ветки, merge, rebase и интерактивный rebase, cherry-pick, revert, amend, squash, reset, stash, теги, reflog, обновление сабмодулей, визуальное разрешение merge-конфликтов («моё / чужое / результат») и помощь AI (генерация commit message, описание MR, объяснение коммитов и конфликтов).
- **Гибридное ревью изменений (Репозитории и GitLab MR):** автодетект `ansible-lint`, `yamllint`, `hadolint`, `shellcheck`, `trivy config` + проектные линтеры + security-чеклист + AI-ревью вместе с диффом.
- **Двухпанельный файловый менеджер («Файлы»):** локальный компьютер и любые SSH-хосты рядом (копирование ПК ↔ хост и хост ↔ хост), редактирование локальных и удалённых файлов в Monaco с `Ctrl+S` и предпросмотром Markdown, переименование, закладки папок, системный проводник и мгновенный поиск по имени.

### Интеграции, Worklog и нативная оболочка ОС
- **Интеграции:** **Jira**, **GitLab** (пайплайны, файлы, раннеры, MR с ревью), **GitHub**, встроенные изолированные веб-вкладки (`<webview>`), встроенное расширение **VS Code Companion** (`.vsix`).
- **Worklog и бэклог Jira:** автоматический черновик списания времени за день по вашей реальной активности с предпросмотром и откатом, сводка за неделю и динамика бэклога Jira.
- **Внешний вид и мультимониторность:** 26 тем (14 базовых + 12 Anime), 11 акцентов с проверкой WCAG 4.5:1, 4 формы углов, 6 текстур фона, пользовательские обои с прозрачностью панелей, 24 консольные палитры, отдельный масштаб на каждый монитор (FullHD / 2K / 4K), 3 раскладки навигации (сверху / рельса / сайдбар).
- **Системная интеграция:** сворачивание в трей без остановки терминалов и AI, глобальная клавиша `Ctrl+Alt+O`, автозапуск, защита от потери несохранённой работы при закрытии, восстановление вкладок и открытых файлов при следующем запуске, окно «Что нового» и обновление прямо из приложения (Windows NSIS/blockmap, Linux `.deb`/`.rpm` через `pkexec` и `.AppImage`).

| | |
|---|---|
| [![Хосты и терминалы](docs/screenshots/hosts.png)](docs/screenshots/hosts.png)<br>**Хосты и терминалы** | [![Docker](docs/screenshots/docker.png)](docs/screenshots/docker.png)<br>**Docker: контейнеры, compose, логи, метрики** |
| [![Ansible](docs/screenshots/ansible.png)](docs/screenshots/ansible.png)<br>**Ansible: --check, запуск и разбор задач** | [![Файлы](docs/screenshots/files.png)](docs/screenshots/files.png)<br>**Файлы: компьютер и хост рядом + редактор** |

---

## Горячие клавиши

| Сочетание | Действие |
|---|---|
| `Ctrl+K` | Командная палитра (быстрый переход к хостам, разделам, действиям) |
| `/` | Быстрый поиск по дереву хостов |
| `Ctrl+Shift+R` | Умная история команд (с поиском и импортом Atuin) |
| `Ctrl+Shift+K` | Быстрый поиск секретов (KeePass, Vault, Passwork, DVLS) |
| `Ctrl+Shift+D` | Показать / скрыть док-панель AI рядом с терминалом |
| `Ctrl+Shift+L` | Передать выделенный текст между терминалом хоста и AI-доком (без `Enter`) |
| `Ctrl+Shift+M` | Включить / остановить голосовой ввод (STT) |
| `Shift+Enter` | Перенос строки в AI-чатах и терминалах с `bracketedPasteMode` |
| `ПКМ` / `Shift+ПКМ` | Быстрая вставка из буфера / контекстное меню терминала |
| `СКМ` *(Linux)* | Вставка `PRIMARY` selection (без двойного ввода) |
| `Ctrl+Alt+O` | Глобально показать / спрятать окно Ops Deck из любой программы |
| `Ctrl+Enter` / `Ctrl+Backspace` | Подтвердить / отклонить запрос в окне подтверждения MCP-брокера |
| `Ctrl++` / `Ctrl+-` / `Ctrl+0` | Масштаб интерфейса (сохраняется отдельно для каждого монитора) |
| `F2` | Переименовать AI-сессию в панели сессий |

---

## Быстрый старт и установка

1. Скачайте актуальный релиз со страницы [Releases](https://github.com/Torivald/ops-deck/releases/latest):
   - **Windows:** `OpsDeck-Setup-x.y.z.exe` (установщик с автообновлением) или `OpsDeck-Portable-x.y.z.exe`. Установщик не подписан коммерческим сертификатом, поэтому SmartScreen покажет предупреждение о неизвестном издателе.
   - **Linux:** `OpsDeck-Debian-Ubuntu-x.y.z.deb` (Debian 10+, Ubuntu 22.04+), `OpsDeck-Fedora-RHEL-openSUSE-x.y.z.rpm` (Fedora, RHEL/Alma/Rocky 8+, openSUSE) или `OpsDeck-Linux-x.y.z.AppImage` (Arch и остальные дистрибутивы; собрано под glibc 2.28). Для проверки системных зависимостей запустите `scripts/linux-check.sh`.
2. При первом запуске откроется **Мастер настройки**: тема и масштаб, шрифт консоли, нужные разделы, импорт хостов + SSH-ключ по умолчанию и выбор AI-провайдера.
3. **Голос в установленном Ops Deck (Linux и Windows x64):** отдельный Python 3.12, NumPy, soundfile, faster-whisper и edge-tts входят в приложение. Системный Python и PATH не меняются. Оставьте поле Python пустым для автоматического выбора. Явный путь и переменная `OPSDECK_VOICE_PYTHON` имеют приоритет.
   - В **Настройки → Компоненты** можно скачать с прогрессом, выбрать и удалить модели Whisper (`tiny`, `base`, `small`, `medium`, `large-v3`). Скачанные модели хранятся в `~/.ops-deck/voice/hub`, готовые модели из кэша Hugging Face используются повторно. После скачивания распознавание на CPU работает без интернета.
   - Там же в **Настройки → Компоненты** можно установить или удалить изолированное окружение **F5-TTS** (GPU CUDA или CPU) в `~/.ops-deck/voice/f5-venv` для голосов персонажей Anime (референсы `.wav` + `.txt` в `~/.ops-deck/voice/refs`). Для Edge TTS нужен интернет.
   - Для сборки Linux (`.deb`, `.rpm`, `AppImage`) используйте `bash scripts/build-linux.sh` в AlmaLinux 8 x64. Python 3.11 и pip в контейнере нужны только на этапе сборки. Подготовка загружает отдельный CPython 3.12 и бинарные пакеты и проверяет импорт и декодирование WAV без сети.

   **Ручной запуск сервера из исходников (опционально):**
   ```bash
   python3 scripts/voice-server.py
   ```
   Подробная настройка всех модулей, ключей, хранилищ, AI-брокера, голоса и интеграций описана в **[docs/SETUP.md](docs/SETUP.md)**.

### Сборка из исходников и тесты

```bash
npm test                          # 359 юнит-тестов ядра и брокера
npm --prefix desktop install      # зависимости Electron-оболочки
npm --prefix desktop test         # тесты настольной оболочки
npm --prefix desktop run prepare-app
npm --prefix desktop start        # запуск из исходников
```

### Документация

[Пошаговая настройка](docs/SETUP.md) · [Брокер доступа AI](docs/BROKER.md) · [Провайдеры AI](docs/PROVIDERS.md) · [Локальные модели](docs/LOCAL.md) · [Менеджер Claude](docs/MANAGER.md) · [Интеграции](docs/INTEGRATIONS.md) · [VS Code](docs/VSCODE.md) · [Настольная версия](docs/DESKTOP.md) · [План проверки](docs/TESTPLAN.md) · [История изменений](CHANGELOG.md)

---

## 🇬🇧 English

**Ops Deck (v4.0)** is an all-in-one local-first desktop workspace for DevOps, SRE and systems engineers. It brings together SSH hosts & terminals, Prometheus/Proxmox/vSphere monitoring, 2-phase fleet diagnostics & AI RCA, 4+ AI CLI agents with zero-token local voice (STT/TTS) and full MCP UI control, isolated secret vaults, Docker, Ansible, `systemd`/logs, Trivy, a full Git + Monaco editor, a dual-pane file manager, incident reports and Jira/GitLab/GitHub/VS Code integrations in a single window.

Everything runs locally with your real system binaries (`ssh`, `claude`, `agy`, `codex`, `opencode`, `docker`, `ansible`, `git`, `trivy`). Keys, tokens and passwords never leave your machine (Windows DPAPI, Linux/macOS keyring or `0600` files), and Ops Deck keeps its own `~/.ops-deck/ssh/config` (`ssh -F`) without modifying your `~/.ssh/config`. The UI is currently in Russian.

### What Makes Ops Deck Unique

- **Zero-Token Local Voice Mode (STT + TTS, New in v4.0):** Cross-platform [`scripts/voice-server.py`](scripts/voice-server.py) (`faster-whisper`, `edge-tts`, `F5-TTS` custom character voices, `Piper`, OS voices) with automatic start/stop alongside Ops Deck, 3 hardware profiles (Office / Balanced / Studio), `Ctrl+Shift+M`, wake word and DevOps pronunciation rules (zero LLM tokens spent on speech).
- **Permissioned AI Broker & Full `ui_control` (11 MCP Tools):** Connect Claude Code, Antigravity (`agy`), Codex and OpenCode to your real servers, Docker, Ansible, Trivy, GitLab/Jira/GitHub and the Ops Deck UI itself (`active_context`, `terminal_send`, `open_file`, `edit_repo_file`, `prepare_ansible`, `set_theme`, etc.) with time-boxed per-host/mask grants, mandatory approval for writes & `prod` (700 ms anti-accidental guard), full audit log (`~/.ops-deck/audit/`) and one-click revoke all.
- **Multi-AI Workstation + Cross-Agent Handoff & Git Worktrees:** Run Claude Code, Antigravity CLI, Codex CLI, OpenCode, custom providers and local/LAN models (`Ollama`, `llama.cpp`, `LM Studio`, `vLLM`, `LiteLLM`) side by side, switch models live, isolate AI edits in `git worktree` and hand off full session context across agents with secret masking.
- **AI-Isolated Secrets Subsystem (`Ctrl+Shift+K`):** Built-in KeePass (`.kdbx` via `kdbxweb` + Argon2 / `keepassxc-cli`), HashiCorp Vault (OIDC, KV v1/v2, dynamic DB credentials, SSH cert signing), Passwork REST v4 and Devolutions Server (DVLS) with 30 s clipboard auto-clear and reference-only bindings.
- **Monitoring, 2-Phase Fleet Diagnostics & One-Click AI RCA:** Prometheus/Alertmanager (via SSH jump host), Proxmox VE, VMware vSphere, Watchlist, SVG charts, local alert rules, `systemd` & unified host/Docker log viewer, Docker OOM & `journalctl`/`dmesg` analysis, 4-tab standalone HTML reports and Jira incident/worklog publishing.
- **Rock-Solid Terminal Input & Production Safety:** Unified single-owner paste guard across Linux `PRIMARY` (middle-click), right-click, `Ctrl+V`/`Ctrl+Shift+V`, `Shift+Insert`, screenshots and file drops (zero double-paste), `Shift+Enter` multiline input, Atuin-compatible fuzzy command history (`Ctrl+Shift+R`), visual `prod` frames and branch/force-push protection.
- **26 Themes & Character AI Assistants:** 14 core skins (Ops Deck Dark/Light, Cyberpunk 2077, macOS Liquid Glass, VS Code, Telegram, Discord, D&D, Matrix, Amber, Catppuccin, Nothing OLED, Blueprint, Sakura) + 12 Anime character themes (6 characters with dedicated assistant sessions), 24 WCAG-verified terminal palettes, custom wallpapers and per-monitor scaling.

### Download & Docs

Download installers for Windows (`.exe` / portable) and Linux (`.deb`, `.rpm`, `.AppImage`) from [Releases](https://github.com/Torivald/ops-deck/releases/latest).

Documentation (in Russian): [Step-by-Step Setup](docs/SETUP.md) · [AI Access Broker](docs/BROKER.md) · [Providers](docs/PROVIDERS.md) · [Local Models](docs/LOCAL.md) · [Claude Manager](docs/MANAGER.md) · [Integrations](docs/INTEGRATIONS.md) · [VS Code](docs/VSCODE.md) · [Desktop Build](docs/DESKTOP.md) · [Changelog](CHANGELOG.md)

---

This is a public community project provided **as is** under the [MIT license](LICENSE). The author is not responsible for how it is used or for any damage it may cause. Follow your organization's policies. Ideas, issues and pull requests are welcome.

Проект публичный и распространяется **как есть** по лицензии [MIT](LICENSE). Автор не отвечает за последствия использования. Соблюдайте правила вашей организации.
