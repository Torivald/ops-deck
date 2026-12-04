# 0001: разбор ошибок Ops Deck и продолжение

Статус: готово к выполнению
Модель: claude (основная); простые правки допустимо отдать nauclaude

## Что это за проект
Ops Deck — установленное из Claude приложение (артефакт с capability `desktop`), собирается в один файл `dist/ops-deck.html` командой `node scripts/build.js`. Ядро (чистая логика, тесты `npm test`) лежит в `src/core/`, интерфейс — `app/app.js` и `app/index.template.html`. План: `docs/PLAN.md`. Владелец: Torivald (русский язык, Windows, Asia/Yekaterinburg).

## Факты про платформу (проверено)
- API `claude.use("desktop")`: `fs` (readFile, writeFile, readdir, stat, mkdir, rm, rename, copyFile, exists...), `os` (homedir, platform...), `childProcess` (exec, spawn), `pty.spawn`, `Menu.popup`, `notification`, `permissions` (`state`, `request`, `manage`), `shell`, `window`, `tray`, `globalShortcut`.
- Разрешение `full-access` платформа запрашивает заново после каждой новой версии артефакта. Поэтому правки копить и публиковать пачкой.
- В артефакте нельзя `alert/confirm/prompt`; скрипты только с cdn.jsdelivr.net/npm и cdnjs; стили только инлайн.
- Публикация артефакта делается инструментами claude.ai (Artifact). Из консольного Claude Code её сделать нельзя: после правок выполните `node scripts/build.js`, `npm test`, закоммитьте и скажите владельцу, что нужна публикация `dist/ops-deck.html` из чата.

## Известные проблемы (разбирать по порядку)
1. Прямой запуск `cmd.exe`/`ssh`/`claude` через `pty.spawn` завершался кодом 1 без вывода. Сейчас вкладки запускают оболочку и вводят в неё команду (`shellCandidates()` в `app/app.js`). Проверить, что это работает на Windows для SSH, claude и nauclaude, и что при ошибке видно настоящий текст.
2. `nauclaude` не найден в PATH: скрипты лежат в `C:\Users\Torivald\Documents\Devops\claude-setup\` (`nauclaude.cmd`, `set-nau-token.ps1`). Нужно найти путь автоматически и/или задать в настройках приложения.
3. SSH по хостам, добавленным из ansible, падает: проверить, записан ли `~/.ssh/config.d/cmss-managed`, есть ли `Include` в `~/.ssh/config`, и что показывает вкладка при подключении.
4. knock: у владельца на хостах используется port knocking. Как именно он вызывается, неизвестно — спросить у владельца пример (ProxyCommand/LocalCommand, скрипт или переменные ansible). Желаемое поведение: приложение понимает, есть ли knock в конфиге для хоста, и добавляет его, в том числе на всю маску.
5. Конфиг ssh должен заполняться масками (`Host *.uni.vm` и т. п.) со всеми нужными опциями (User, IdentityFile, ProxyJump через PAM, knock); отдельные хосты — только если маска их не покрывает (`planHosts` в `src/core/sshconfig.js`).
6. Чтение inventory: цепочка ansible-inventory → WSL → встроенный разбор ini/yaml (`readInventory`). Проверить на реальных inventory, показать пользователю источник данных.
7. История сессий Claude (панель «Claude»): проверить на реальной `~/.claude/projects`, правильность названий и возобновления.

## Правила работы
- Менять файлы в репозитории, не трогать `~/.ssh` и секреты без явного разрешения владельца; перед записью в `~/.ssh/config` показывать копию и просить подтверждение.
- Каждое исправление — с тестом в `test/`, если это чистая логика.
- Коммиты на русском или английском, без токенов и личных хостов в публичном репозитории.
- В конце: `npm test`, `node scripts/build.js`, краткий отчёт владельцу.
