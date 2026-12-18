# Changelog

## 2.1.0 (18.12)

### Добавлено
- Перенос строки по `Shift+Enter` в поле ввода AI-сессий (Claude Code и Antigravity CLI `agy`, а также в терминалах с активным `bracketedPasteMode`): вместо отправки сообщения вставляется перенос строки (`LF`), обычный `Enter` по-прежнему отправляет сообщение.

### Исправлено
- Прокрутка терминала колёсиком мыши (`xterm.js`): устранено рассинхронизирование высоты области прокрутки после переключения вкладок, разделов или скрытия/показа дока (`display: none`), а также залипание внутреннего флага `_ignoreNextScrollEvent` при дробном масштабе/DPI (125%, 150%). При прокрутке колёсиком в самый низ окно теперь всегда доходит до последних сообщений и строки ввода чата.

## 2.0.1 (17.12)

### Добавлено
- MCP-брокер (`host_run`): опциональный параметр `description` с кратким описанием действия команды, которое показывается в окне подтверждения над самой shell-командой, и автосинхронизация `~/.ops-deck/broker/mcp.js` при запуске.
- Поддержка write-only OSC 52 в терминале (`xterm.js`) для копирования текста из TUI-приложений (Claude Code, `agy`, `tmux`, `vim`) и нативная запись в буфер через `electron.clipboard`.

### Исправлено
- Подтверждение команд (`host_run` и интеграции): убран автофокус с кнопок «Отклонить» / «Выполнить», игнорируются голые `Esc` / `Space` / `Enter`, добавлена 700 мс защита после показа и фокусировки окна и управление сочетаниями `Ctrl+Enter` / `Ctrl+Backspace`. Блок с длинной командой ограничен по высоте с вертикальной прокруткой, кнопки всегда остаются в пределах окна.
- Уведомления Windows (Toast Notifications): группировка и замена уведомлений по единому `tag` / `group` с debounce и счётчиком очереди команд, подавление новых тостов при активном окне Ops Deck и принудительное удаление уведомления из Центра уведомлений через `ToastNotificationManager.History.Remove` (и закрытие объекта `Notification`) сразу после подтверждения или отклонения.
- Выделение в терминале и консоли Claude: копирование при выделении теперь стабильно срабатывает с первого раза (обработка `window` `mouseup` / `blur`, кеш `onSelectionChange` при перерисовках TUI, `Ctrl+C` / `Ctrl+V` на русской раскладке). Добавлено правило `.xterm-decoration-top`, чтобы фон выделения больше не перекрывал выделенный текст.

## 2.0.0 (15.12)

### Добавлено
- Система тем и скинов оформления: 14 готовых тем (стандартная тёмная Ops Deck остаётся по умолчанию, светлая, системная авто-тема, Cyberpunk 2077 / Edgerunners со срезанными углами и HUD-элементами, macOS Liquid Glass с матовым стеклом, VS Code Dark Modern, Telegram Night, Discord Ash, D&D Tabletop, Матрица, Ретро-янтарь, Catppuccin Mocha, Nothing OLED, Blueprint CAD и светлая Сакура). Все темы проходят автоматическую проверку контраста WCAG 4.5:1.
- Кастомизация внешнего вида в разделе «Настройки → Внешний вид» и в мастере первого запуска: выбор акцентного цвета (10 вариантов с автоконтрастом), формы кнопок и углов (По теме, Острые, Мягкие, Пилюли), фоновой текстуры (Сплошной, Сетка, Точки, Градиент, CRT-линии), пользовательских обоев (png/jpg/webp) с регулировкой прозрачности панелей и кнопкой сброса.
- 7 новых консольных палитр терминала (Cyberpunk 2077, Матрица, Ретро-янтарь, Catppuccin Mocha, D&D Tabletop, Blueprint CAD, Сакура) с автоматическим подбором под активную тему и проверкой контраста всех 16 ANSI-цветов.
- Обновлённый презентационный `README.md` с анимированными GIF-демонстрациями и подробная пошаговая инструкция по настройке `docs/SETUP.md`.

## 1.5.10 (15.12)

### Добавлено
- Настройка «SSH-ключ по умолчанию» в разделе «Настройки → Хосты» и на шаге «Подключения» мастера первого запуска: ключ автоматически подставляется для SSH, диагностики, Docker, файлов и Docker-раннера Ansible с `-o IdentitiesOnly=yes`, если для хоста не задан свой ключ, запись в `~/.ssh/config` или вход по паролю.
- Нативный диалог выбора файла (`dialog:pickFile`, `webUtils.getPathForFile`) с показом скрытых файлов и папок: выбор SSH-ключа для хоста и Ansible, прикрепление файлов в терминал и выбор папок теперь всегда возвращают реальный путь в Electron 35.

### Исправлено
- Docker на Windows: кнопка «Запустить Docker» теперь находит `Docker Desktop.exe` и в профиле пользователя (`%LOCALAPPDATA%\Programs\DockerDesktop`, а также по `where docker`), расположена рядом с надписью «Docker не запущен.», а в пустом списке показывается понятная подсказка вместо «Ничего не найдено.».

## 1.5.9 (15.12)

### Исправлено
- Диагностика хоста: блоки логов упавших сервисов больше не сплющиваются до одной строки при прокрутке (`flex-shrink: 0`), а подпись внизу справа не обрезается по краю окна.

## 1.5.8 (15.12)

### Добавлено
- Подключение к хостам вне `~/.ssh/config` и SSH-правил: вместо уведомления и слепого подключения открывается окно выбора логина, адреса, порта и способа входа (ключ SSH из `~/.ssh/` или свой файл с `-o IdentitiesOnly=yes`, либо пароль с `-o PubkeyAuthentication=no`, разово или с запоминанием).
- Ручное создание нового хоста (кнопка «+ Добавить» в панели хостов, ПКМ по папке или пустому месту, «Управление» и `Меню → Хосты и SSH`) и редактирование параметров подключения через ПКМ по хосту («Настройки подключения»).

### Изменено
- Убрано дублирование слова «Хосты» в левой панели: вместо повторной кнопки «Хосты» теперь «+ Добавить» и «Управление»; в `Меню → Хосты и SSH` добавлены быстрые пункты «Новый хост» и «SSH-правила».

## 1.5.7 (15.12)

### Добавлено
- Диагностика хоста: проверка `docker inspect` (`OOMKilled`, `RestartCount`, `ExitCode`) с выводом критичных событий Docker OOM и счётчика перезапусков контейнеров в блоках «Замечания» и «Состояние».
- Диагностика хоста: автоматическое использование беспарольного `sudo -n` (если доступно) для read-only чтения `journalctl`, `dmesg` и `docker`; при нехватке прав (`adm` / `systemd-journal`) выводится явное предупреждение об ограничении доступа к логам.

## 1.5.6 (15.12)

### Добавлено
- Диагностика хоста («Ресурсы хоста»): новый интерфейс с 4 карточками KPI (процессоры, память, swap, аптайм с датой запуска), таблицей дисков с прогресс-барами, проверкой EOL ОС, виртуализацией, новым ядром и перезагрузкой, сетью и NTP, активными сеансами, топ-5 процессами по памяти и обновлением внутри окна.
- Диагностика хоста: чтение и классификация критичных ошибок в логах сервисов и системы за 24 часа (`journalctl -p emerg..crit`, `dmesg` по OOM/I/O/FS/segfault, последние строки логов упавших юнитов `systemctl --failed`) с выводом прямо в окне диагностики и маскировкой секретов.
- Docker: при остановленном демоне в окне Docker появляется кнопка «Запустить Docker» (запускает Docker Desktop на Windows/macOS или службу `docker` на Linux и удалённых хостах и дожидается готовности).

## 1.5.5 (15.12)

### Добавлено
- Контекстное меню проекта в панели сессий теперь предлагает запуск любого подключённого AI-провайдера (Claude, Antigravity и кастомных провайдеров по имени), а не только стандартного Claude.

### Исправлено
- Вставка по правой кнопке мыши в терминале и AI-чатах сразу вставляет содержимое буфера (текст или скриншот) без открытия контекстного меню. Если буфер пуст (или зажат `Shift+ПКМ`), открывается контекстное меню.
- После вставки (ПКМ, `Ctrl+V`, из меню, скриншоты и файлы) фокус возвращается в окно терминала, чтобы можно было сразу продолжать ввод или нажать `Enter`.

## 1.5.4 (10.12)

### Добавлено
- Ansible: поле «Переменные (-e)» для произвольных `--extra-vars` (форматы `ИМЯ=значение`, JSON-списки и объекты передаются как `-e '{"k":[...]}'`, файлы `@путь/к/vars.yml`, несколько пар в строке). Секреты в именах переменных скрываются в истории и очищаются при «Повторить».
- Ansible: автоподсказки переменных из комментариев и условий `when: ... is defined` выбранного плейбука с подстановкой по клику.
- Ansible: чекбокс «пароль SSH (-k)» (`--ask-pass`) и автоматическая подстановка тегов, хостов, переменных и флагов из готовых команд в комментариях плейбука (включая многострочные команды с `\`).

## 1.5.3 (10.12)

### Исправлено
- Ansible (Docker): выбранный в настройках SSH-ключ теперь передаётся в `ansible` и `ansible-playbook` через `-e ansible_ssh_private_key_file=...` и `-e ansible_private_key_file=...`, чтобы перекрывать зашифрованный или локальный ключ из `group_vars/all.yml`.
- Ansible: добавлены подсказки для ошибок отсутствующей роли (`The role ... was not found`) и срыва SSH-подключения (`Data could not be sent to remote host`).

## 1.5.2 (10.12)

### Исправлено
- Ansible: выбор репозитория плейбуков теперь работает по пути, а не по имени папки. При одинаковых именах показывается родительская папка, в списке отображаются полный путь, отметка «выбран» для активного репозитория и кнопка удаления из списка (файлы на диске не затрагиваются).
- Ansible: добавление и клонирование больше не создают дубликаты одного пути, уже накопившиеся повторы очищаются автоматически при открытии. При переключении репозитория сбрасывается кэш inventory и запоминается последний выбранный репозиторий.

## 1.5.1 (10.12)

### Исправлено
- Ansible: для плейбуков, где `hosts:` берётся из переменной (например `hosts_target`), выбор в «Хосты и группы» заполняет эту переменную (`-e hosts_target=...`) без лишнего `--limit`. Отдельное необязательное поле `--limit` оставлено для ручного сужения запуска.
- Ansible: проверка политики запуска не требует `--limit`, когда указана переменная хостов (кроме `all` и `*`); при выводе `skipping: no hosts matched` показывается подсказка.

## 1.5.0 (10.12)

### Добавлено
- Поддержка Antigravity CLI (`agy`): два вида провайдеров (аккаунт `agy` через системное хранилище и API-ключ `GEMINI_API_KEY` с опциональным `GOOGLE_GEMINI_BASE_URL` и `--settings` только для одной вкладки), проверка соединения, определение в каталоге компонентов и добавление MCP-серверов через `agy mcp add`.
- Единый список сессий: сессии Claude и Antigravity отображаются вместе по проектам с меткой CLI и поиском.
- Смена модели прямо в открытой AI-вкладке и док-панели: список моделей подгружается из `agy models`, `/v1beta/models`, `/v1/models` или настроек провайдера. В Claude выбор отправляет `/model <id>`, в Antigravity перезапускает сессию с `--resume <id> --model <id>`.
- Передача контекста между Claude и Antigravity: кнопка «В Antigravity» / «В Claude» на вкладке и пункт в меню сессии собирают исходную задачу, ветку git, изменённые файлы, артефакты, последние сообщения и полную историю, скрывают секреты и открывают новую вкладку на выбранном провайдере в той же папке.

## 1.4.1 (09.12)

### Добавлено
- «Репозитории»: новая раскладка. Над рабочей областью шапка с именем репозитория, веткой (по клику меняется), счётчиками ↓↑ и кнопками Fetch, Pull, Push, Коммит, История, «⋯ Git». Слева компактный список репозиториев с веткой и значками, под ним вкладки «Изменения», «Файлы», «Ветки», «История» выбранного репозитория.
- «Изменения»: поле сообщения с «✎ Claude», кнопка «Закоммитить N файлов», списки «В индексе» и «Изменения» с кнопками «+», «−» и «↶», «добавить все» и «убрать все». Клик по файлу открывает сравнение с HEAD рядом: счётчик блоков, переход между блоками, «Откатить блок». Перед коммитом проверяются файлы с секретами.
- «Ветки» и «История» прямо в левой панели: переключение по клику, меню на правую кнопку (merge, rebase, удалить, cherry-pick, revert, новая ветка отсюда), граф последних коммитов.
- Клик по репозиторию показывает обзор: изменённые файлы и последние коммиты. На значке «● N» в списке подсказка с именами файлов.
- Правая кнопка мыши: по репозиторию, файлам и папкам в дереве (открыть, создать, переименовать, удалить в корзину, копировать путь, показать в проводнике, терминал здесь), по вкладкам файлов (закрыть, закрыть остальные).
- Активный файл подсвечен в списке. Файлы с изменениями и папки, где они есть, окрашены.
- Размер панелей меняется: ползунок между списком и рабочей областью и между списком репозиториев и вкладками под ним. Размеры запоминаются, двойной клик возвращает по умолчанию.
- «Claude рядом» запускается в папке выбранного репозитория, любого другого репозитория из списка или в выбранной папке.
- Экран «Репозитории» открывается на последнем выбранном репозитории.

### Исправлено
- Картинки, бинарные и большие файлы больше не «не открываются»: показываются размер, превью картинки и кнопки «Открыть в программе системы», «Показать в папке».
- Дерево файлов не сворачивается после переименования и других действий.
- «Завершить слияние» само помечает разрешённым открытый файл, в котором не осталось маркеров конфликта.
- Текст плашки о разошедшихся ветках соответствует тому, что делает «Подтянуть».
- Если файл не открылся, показывается причина, а недооткрытый файл не остаётся в списке открытых.
- Проект «Ops Deck (разработка)» больше не создаётся заново при каждом запуске.

## 1.4.0 (09.12)

### Добавлено
- «Репозитории»: у каждого репозитория в списке значки состояния: `● N` изменённых файлов, `↑2 ↓4` не отправлено и есть на сервере, `⚠ N` конфликты, `✓` всё чисто. В заголовке группы сводка по группе. Над списком фильтры «Изменённые», «Отстают», «Конфликт».
- «Репозитории»: кнопки Fetch, Pull, Push, Коммит, Ветки, История и «⋯ Git» над файлами. На Pull и Push видно, сколько коммитов ждёт. «Fetch всех» обновляет весь список. Если на сервере есть новое, над редактором плашка с кнопкой «Подтянуть».
- Разрешение конфликтов: при слиянии, rebase, cherry-pick и revert появляется красная плашка. Окно показывает файлы с конфликтом, блоки «моё / чужое» с кнопками выбора и редактируемый результат. «Файл разрешён», «Завершить» и «Отменить» с подтверждением. Если ветки разошлись, Pull предлагает слияние.
- «Клонировать» спрашивает группу и папку, запоминает папку для группы (папка по умолчанию остаётся запасной). Адрес проверяется, чтобы он не мог быть принят за параметр git.
- «⋯ Git»: merge, rebase, интерактивный rebase (оставить, переименовать, объединить, удалить, порядок), cherry-pick, revert, amend, squash последних N, reset (soft и mixed), stash, теги, reflog, «что на сервере и нет у меня». Каждая операция с уровнем защиты: без вопросов, подтверждение или показ того, что изменится.
- «⋯ Git» → «Опасные операции»: force push (только `--force-with-lease`), reset --hard, удаление ветки на сервере, clean. Нужно ввести имя ветки, кнопка включается через 3 секунды, перед операцией можно сохранить резервную ветку или stash. «Защищённые ветки» (main, master, prod*…) выделяются красным и при желании блокируются.
- «История»: граф коммитов с метками веток и тегов, поиск, подробности и меню коммита: переключиться, новая ветка, cherry-pick, revert, reset, тег.
- Claude рядом с репозиторием: «Сообщение от Claude» в окне коммита, ревью изменений, описание merge request, объяснение истории, коммита и конфликта. Claude только предлагает, применяете вы; секретные файлы не отправляются.
- «Репозитории»: кнопка «Ветки» вместо «+ Ветка». В окне: поиск и переключение по локальным и скачанным веткам, «Создать новую и переключиться…» и «Fetch».
- «Репозитории»: над вкладками файлов появились вкладки репозиториев. Ниже показаны файлы выбранного репозитория, точка отмечает репозиторий с несохранёнными правками.

### Исправлено
- «Коммит» в Windows работает в репозитории, где есть файлы с недопустимыми для Windows именами (например с «:»). Удаления таких файлов больше не отмечаются в окне коммита по умолчанию.
- Push, отклонённый сервером, больше не заканчивается тупиком: приложение предлагает Pull или принудительную отправку с подтверждением.

## 1.3.0 (08.12)

### Добавлено
- «Репозитории»: кнопки «+ Ветка», «Коммит» (окно с выбором изменённых файлов и названием), «Pull» и «Push» для выбранного репозитория. Выбранный репозиторий подсвечен в списке.

## 1.2.5 (08.12)

### Добавлено
- ПКМ по хосту → «Откуда этот хост…»: файл и строка в inventory и ssh-config, сессия SecureCRT и адрес, по которому идёт подключение.

### Исправлено
- Плейбук `.yml`, лежащий рядом с inventory, больше не читается как inventory (появлялись хосты «0», «1», «2»…).
- Имя хоста сравнивается с `Host` в ssh-config с учётом регистра, как это делает ssh: хост `Zabbix` при записи `Host zabbix` больше не уходит в ssh без адреса.
- Адрес, введённый в окне «Имя не разрешается», теперь действительно передаётся ssh.
- Записи из файлов `~/.ssh/config.d`, которые ssh не читает (нет `Include`), больше не оставляют подключение без адреса: приложение проверяет это через `ssh -G`.

## 1.2.4 (08.12)

### Изменено
- Linux: снова есть пакеты. `OpsDeck-Debian-Ubuntu-1.2.4.deb` для Debian 10+ и Ubuntu 22.04+, `OpsDeck-Fedora-RHEL-openSUSE-1.2.4.rpm` для Fedora, RHEL/Alma/Rocky 8+ и openSUSE, `OpsDeck-Linux-1.2.4.AppImage` для остальных дистрибутивов. Внутри одно и то же приложение, собранное под glibc 2.28.
- Пакеты .deb и .rpm обновляются кнопкой «Обновить»: пакет скачивается целиком и ставится с паролем администратора (pkexec). AppImage по-прежнему скачивает только изменившиеся части и подхватывает новое имя файла сам.
- Кто ставил .deb версии 1.1.x: один раз поставьте новый .deb вручную (`sudo apt install ./OpsDeck-Debian-Ubuntu-1.2.4.deb`), дальше работает кнопка. Из .deb 1.2.0 обновляет кнопка. С AppImage на пакет можно перейти в любой момент: настройки и хосты лежат в ~/.ops-deck и не зависят от способа установки.

## 1.2.3 (07.12)

### Добавлено
- Журналы SSH-сессий: свой файл на каждую SSH-вкладку, в папке проекта (верхняя папка хоста в дереве; хосты вне папок идут в «без-проекта»). Имя файла «проект-хост-ГГММДД-ччмм.log», время в имени показывает последнюю запись. В начале файла строка с проектом, хостом и временем начала.
- Папку журналов можно выбрать: Настройки → Импорт и ssh-конфиг → «Папка журналов». По умолчанию это ~/.ops-deck/logs.
- Ротация: по умолчанию журналы хранятся полгода (183 дня), размер не ограничен. Можно задать срок в днях и общий лимит в МБ. При превышении лимита первыми удаляются самые старые журналы; журналы открытых вкладок не удаляются. Проверка идёт при запуске, раз в час и при создании нового журнала.
- Просмотр журналов в приложении: Меню → Хосты и SSH → «Журналы SSH-сессий…» или ПКМ по хосту → «Журналы сессий…». Есть фильтр по проекту и хосту, поиск по тексту во всех журналах и фильтр строк в открытом журнале. Журнал можно открыть в программе по умолчанию или удалить.

### Изменено
- Журналы старого вида (хост-дата.log в корне папки) показываются в разделе «Старые журналы» и удаляются по тем же правилам.

## 1.2.2 (07.12)

### Изменено
- Ops Deck больше не меняет ~/.ssh/config и ~/.ssh/config.d. У приложения свой ssh-конфиг, ~/.ops-deck/ssh/config: все ssh, scp и rsync из Ops Deck запускаются с `-F` на него. Он сначала читает ваш ~/.ssh/config (вместе с его Include, например config.d/*), затем хосты, которые записал Ops Deck, и в конце системный конфиг. Порядок такой: ваш конфиг, затем config.d, и только потом сгенерированное Ops Deck.
- Файл opsdeck-managed из ~/.ssh/config.d переезжает в ~/.ops-deck/ssh/managed сам при первом подключении. Строку «Include ~/.ssh/config.d/opsdeck-managed», которую добавляли старые версии, Ops Deck не трогает: она больше не нужна, её можно удалить вручную. «Сбросить» тоже больше не правит ~/.ssh/config.
- Сборки для macOS пока не выпускаются: только Windows и Linux.

### Исправлено
- Linux, установка из .deb: кнопка «Обновить» показывала «Cannot read properties of undefined (reading 'info')», потому что .deb больше не выпускается. Теперь она объясняет, как перейти на AppImage, и открывает страницу релиза. С 1.2.0 из .deb переход ручной, один раз: `sudo apt remove ops-deck-desktop`, скачать AppImage со страницы релиза и запустить (настройки и хосты в ~/.ops-deck сохранятся).

## 1.2.1 (07.12)

Исправление для Linux: в 1.2.0 на большинстве дистрибутивов не запускались терминалы, SSH и вкладки Claude.

### Исправлено
- Linux: один AppImage для всех дистрибутивов (Debian 10+, Ubuntu 22.04+, RHEL/Alma/Rocky 8+, Fedora, openSUSE, Arch) вместо AppImage и .deb. Модуль терминала собирается под glibc 2.28, сборка проверяет это сама. В 1.2.0 он требовал glibc 2.42, и терминалы не открывались с ошибкой «node-pty недоступен». Кто ставил .deb: удалите его (`sudo apt remove ops-deck-desktop`) и скачайте AppImage, дальше обновления ставятся кнопкой «Обновить».
- SSH: ваш ~/.ssh/config и файлы config.d важнее того, что пишет Ops Deck. Для хостов, которые уже покрыты вашими именами, масками (например `*.lab.vm` с knock в ProxyCommand) или строками `Match host`, Ops Deck больше ничего не пишет в opsdeck-managed, поэтому новые хосты из inventory под этими масками сразу подключаются с вашими настройками. Правила-маски Ops Deck добавляют только те опции, которых нет в вашем конфиге. Приложение читает конфиг в том же порядке, что и ssh: файлы из `Include` там, где стоит эта строка.
- Текст ошибки модуля терминала без двойных слэшей в путях.
- Выделение в терминале полупрозрачное, текст под ним остаётся читаемым во всех темах.

## 1.2.0 (07.12)

Обновление из приложения работает начиная с этой версии: на 1.2.0 нужно один раз перейти обычным установщиком, дальше новые версии ставятся кнопкой «Обновить».

### Добавлено
- Обновление из приложения: «Настройки → Обновления и первый запуск → Обновить». Новая версия ставится поверх текущей, без мастера установки, настройки и хосты остаются. Установщик Windows и AppImage скачивают только изменившиеся части, .deb ставится через pkexec. Переносная версия (Portable) и macOS без подписи Apple открывают страницу релиза. Кнопка работает начиная с версии, в которой она появилась: на неё один раз нужно перейти обычным установщиком.
- Предупреждение при закрытии окна, если открыты вкладки с запущенными процессами (Claude, SSH, терминалы, копирование) или несохранённые файлы.
- При следующем запуске Ops Deck предлагает восстановить вкладки Claude (с той же перепиской), SSH-хосты и файлы, открытые в «Репозиториях». Нужное отмечается галочками, можно отказаться.
- Окно «Что нового» один раз после обновления: изменения версий, которые вы ещё не запускали. Его же можно открыть в «Настройки → Обновления и первый запуск».
- Перенос сессий Claude между проектами: «Перенести в проект» в меню сессии и «Перенести все сессии в» в меню проекта. Сессия продолжается уже в папке нового проекта; старые файлы истории уходят в корзину. Открытые во вкладках сессии не переносятся.
- Удаление сессий: одной (меню сессии или клавиша Del), всех сессий проекта или проекта вместе с сессиями. Файлы уходят в корзину, память проекта остаётся.
- Трей: меню (новый Claude, терминал, последние хосты, запросы Claude), «Закрывать в трей» (терминалы и Claude продолжают работать), запуск при входе в систему свёрнутым.
- Горячая клавиша Ctrl+Alt+O вызывает и прячет окно из любой программы (меняется в «Настройки → Система»).
- Красная точка на значке в панели задач и в трее, когда Claude ждёт ответа или подтверждения; прогресс скачивания обновления и запуска Ansible на значке.
- Jump List (правый клик по значку на панели задач): новый Claude, терминал, последние хосты; на macOS то же в меню Dock.
- Ссылки opsdeck:// (opsdeck://ssh/<хост>, opsdeck://claude?dir=…, opsdeck://session/<id>) открывают нужное в Ops Deck; «Скопировать ссылку» в меню хоста и сессии. Ссылки ничего не запускают без подтверждения.
- Уведомление о запросе Claude с кнопками «Открыть» и «Отклонить».
- Компьютер не уходит в сон, пока работает Claude или Ansible (можно выключить).
- Linux и macOS: токены и пароли шифруются хранилищем системы (libsecret, KWallet, Связка ключей); старые файлы переводятся при первом чтении.
- Отчёты о падениях сохраняются только локально, в ~/.ops-deck/crashes; если окно падает, Ops Deck предлагает перезагрузить его.

### Изменено
- Вкладки Claude называются по названию сессии (как в списке сессий) и обновляются, когда Claude меняет название. Если название не помещается, при наведении показывается подсказка: проект (если есть) и полное название.
- Новые вкладки Claude получают известный id сессии (`--session-id`), поэтому их можно продолжить после перезапуска.

## 1.1.1 (07.12)

### Исправлено
- Claude просит выполнить длинную команду: окно больше не выходит за экран, команда прокручивается внутри своего поля (колесо мыши крутит её, а не окно позади), кнопки «Отклонить» и «Выполнить» всегда видны. Для длинных команд показано число строк.
- Импорт ~/.ssh/config: хосты за одним адресом на разных портах (NAT, проброс портов) остаются разными машинами, а не склеиваются в одну. Псевдонимы одного адреса и порта по-прежнему объединяются.
- Повторная выдача доступа Claude к тому же хосту заменяет прежнюю (например, чтение → чтение и запись), а не добавляет вторую запись рядом.
- Рассылка во все SSH-вкладки: «Отмена» на вопросе «Нажать Enter после текста?» отменяет рассылку. Отдельные кнопки «Без Enter» и «С Enter, выполнить».
- Ansible: если inventory не прочитан, окно запуска пишет «Хостов: неизвестно», а не «все из inventory».
- Docker: образы, тома, сети и события показываются таблицей с колонками (репозиторий, тег, размер, драйвер…), а не склеенными полями.
- Выбор папки открывает системное окно «Выберите папку» (на Linux раньше было окно «Upload»), папка больше не перечитывается целиком.
- Windows: вывод wsl.exe (Компоненты, мастер, Ansible через WSL) читается в UTF-8, а не превращается в мусор.

## 1.1.0 (06.12)

### Исправлено
- Docker, Файлы, копирование scp/rsync и запросы Claude к хостам подключаются под тем же логином, что и вкладка ssh: введённое имя пользователя, адрес, порт, ключ и jump-хост передаются через `-o`, а не берётся локальный пользователь Windows.
- Ansible: пароль vault больше не запускается как скрипт в Docker/WSL (`Exec format error`): файл копируется с правами 600 и передаётся через `ANSIBLE_VAULT_PASSWORD_FILE`, что заменяет отсутствующий `vault_password_file = .vault` из ansible.cfg. Подсказка, если файла из ansible.cfg нет.
- Ansible: локальные плейбуки (`hosts: localhost`) запускаются без выбора хостов и без вопроса «Запуск без --limit».
- Ansible: один выбор режима (Проверка, Проверка + diff, Реальный запуск) и одна кнопка, подпись которой следует режиму, вместо дублирующих «Проверить» и «Запустить».
- Кнопки внизу разделов (Docker и другие) прижаты к нижнему краю окна.

### Изменено
- Ansible: форма по шагам «Где выполнять → Что выполнять → Режим и доступ». Несколько inventory сразу или ни одного (тогда из ansible.cfg). Хосты и группы выбираются галочками в дереве групп по каждому inventory с поиском, prod отмечен. Теги выбираются галочками с описанием (задачи, роли, комментарий), «пропустить» вместо поля --skip-tags, теги из ролей через --list-tags. Редкие параметры в «Дополнительно», проверки (синтаксис, lint, список хостов, граф) в меню «Инструменты».
- Меню приложения нарисованы в стиле приложения, а не системные. «Меню» разбито на «Хосты и SSH», «Инструменты», «Claude», «Интеграции». Сохранённые команды и скрипты вынесены на отдельную кнопку «Скрипты» и сгруппированы по папкам.
- Репозитории: одна строка инструментов вместо трёх: «Сохранить», «Вид», «Git», «Проверка», «Терминал», «В Claude». Кнопка проверки плейбука убрана из редактора.
- Файлы: раздел сразу открывает этот компьютер слева, справа выбор хоста (открытые сейчас, недавние, все по группам из «Хостов» с поиском). Каждая панель может быть любым хостом; копирование хост → хост (через этот компьютер, каждый хост со своим логином и ключом).
- Выбор хоста везде (Docker, туннель, копирование) по группам из «Хостов» с поиском.
- Концы строк: редактор репозиториев сохраняет файл так, как он хранится в git (LF, даже если `core.autocrlf=true` показывает CRLF на диске), новые файлы как большинство файлов репозитория, `.editorconfig` важнее. Текущие концы строк видны рядом с инструментами, переключаются в «Вид». Репозитории, клонированные из приложения, получают `core.autocrlf=input`. Ansible предупреждает, если рабочая копия отдаёт файлы с CRLF.

### Добавлено
- Отладочная сборка «Ops Deck Debug»: журнал в `~/.ops-deck/debug/` с действиями в интерфейсе (клики, поля, окна, разделы, ошибки), всеми командами приложения с выводом и кодом, терминалами (запуск, вывод, завершение), операциями с файлами. Пароли и токены маскируются, ввод в терминал пишется только длиной. Папка с журналами открывается из «Меню» или по метке DEBUG в строке состояния. Обычную сборку можно запустить с `--debug`.

## Дизайн (05.12)
- Единые токены: тёмная и светлая тема, один акцент, без градиентов; плотность Компактная и Просторная.
- Встроенные шрифты Inter, JetBrains Mono, Cascadia Code, Fira Code (кириллица, без интернета). Отдельные размеры консоли и редактора.
- Масштаб интерфейса 90 до 175% шагом 25%, запоминается для каждого монитора, Ctrl+Плюс, Ctrl+Минус, Ctrl+0.
- Режимы Хосты, Claude, Docker, Ansible, Репозитории, Файлы, Журнал: сверху, колонкой слева или в боковой панели. Кнопка «Claude рядом» работает в любом разделе.
- Один набор линейных значков вместо эмодзи; все длинные тире убраны из текстов, тест это охраняет.
- Настройки по 8 категориям с поиском, мастер первого запуска из 5 шагов.
- Prod: красная полоса вкладки и рамка консоли. Палитры консоли с проверкой контраста 4.5 к 1.


## Unreleased

### Fixed (08.12 feedback)
- Remote file browser: no more hangs or doubled paths on large directories (30 s limit, first 4000 entries, 45 s guard, auto-return to the last good folder); «Посмотреть» opens folders.
- Ansible: playbook list grouped by folder, no truncation; `ansible.cfg` is passed into the docker runner; terminal escape codes stripped; hints for known errors (missing `ara_api` lookup means the image has no ARA); `galaxy install` over ssh in docker (key path with `~`, key permissions, known_hosts).
- Full-width pages (no centered column); the top «Правка / Вид / Справка» menu is removed on Windows and Linux, hotkeys kept.

### Changed
- Repositories: many repos at once, groups, drag between groups, bulk add from a folder, OS folder drop, search by scope, two panes, tabs from several repos.

### Added
- Notifications when a Claude session waits for your answer, finishes a long task or exits (system notification when the window is not focused, a note otherwise, count in the window title); setting to turn off.
- Check screen before a real Ansible run: command, mode, hosts and prod among them, scope, tags, variable names (never values), freshness of the last check.
- «Журнал действий»: what you and Claude ran (hosts, Docker, Ansible), what rules denied and what you refused, with filters and a report; your own Ansible runs, ssh sessions, diagnostics and comparisons are now journalled too.
- Host diagnostics (disk, load, memory, failed units, journal errors, ports, containers) with a problem list and «Отдать Claude на разбор» (masked, analysis only); host-to-host comparison (OS, packages, services, ports, sysctl, users, files by hash with a line diff); host notes with a checklist (stay local, searchable, never given to Claude).
- Ansible run history: filter, only failures, who ran it, «Повторить как check»; replay no longer reuses masked (***) values.
- Claude in its own git worktree: «Новый claude в отдельном worktree» (or the setting «каждая новая сессия в своём worktree»): new local branch `claude/…` and a copy under `~/.ops-deck/worktrees`, never `--force`, no push; removal with a risk list and optional `git branch -d`.
- «Сессии» screen: all live terminals and claude sessions with status (works / waits for input / waits for your answer / finished), jump to the tab, worktrees on disk.
- Editor, stage 3 start: a row with branch, Jira key and GitLab project of the open repository; buttons «Задача Jira», «MR и пайплайны», «Создать MR» use the app's integrations (same tokens and rules as the VS Code companion).
- File browser: drag and drop between panes and from the OS file manager (app) with the same confirmations as the buttons.
- Ansible: «Забыть пароли» (saved vault/sudo passwords), leftover temporary password files are removed before each run and hidden from git via `.git/info/exclude`.
- Host-file editing and playbook editing use Monaco in the app (checks, secrets warning, blame); Docker logs follow in real time (`docker logs -f` through a pty, ssh for hosts).
- Editor: full YAML language service (monaco-yaml) with SchemaStore schemas bundled in the app (GitLab CI, compose, GitHub Actions, Prometheus, Alertmanager, pre-commit, yamllint, Helm Chart, OpenAPI; Ansible schemas in strict mode); setting to block saving files with secrets; `# noqa: secret` silences a line. Builds: `scripts/build-yaml.js`, `scripts/fetch-schemas.js`.
- Editor additions: playbook outline pane, «Проверить этот плейбук» (opens the Ansible panel with check), «Терминал здесь», secret detection while typing and on save (values never shown), secret files marked 🔒 and closed to Claude, diff against HEAD, file history, revert a block to HEAD (no commit/push), built-in key checks and completion for `.gitlab-ci.yml` and docker compose, optional strict Ansible check, path completion, `.editorconfig`, «В Claude» (suggestions only, secret lines masked).
- Repository editor on Monaco (Commands → Repositories; Electron only): file tree, tabs, syntax highlighting, errors shown right in the line and in a problems list (js-yaml, own checks, yamllint and ansible-lint after save), autocomplete and hover for Ansible keywords/modules/Jinja filters/roles/variables of the repo, snippets (task, play, block), «who changed this line» (git blame) at the cursor, changed-line gutter marks (git diff), search across the repository (git grep), find/replace, save check with confirmation on errors, new file. Monaco is vendored into the desktop build (5 MB, no TypeScript/CSS/HTML workers). Core `src/core/editor.js` with tests.

- Ansible: prod is recognised by tag, name token or inventory group against markers (default `prod`, `prd`; editable), hosts outside the ssh list are warned; live output with a stop button; vault and sudo passwords asked per run (temporary mode-600 files removed at once, optional encrypted save, never in history); only the chosen ssh key is mounted read-only into the container; playbook editor.
- Editor window with config checks before saving (JSON, YAML, Jinja, nginx braces) and «who changed which line» (git blame) for local repositories; the host-file editor uses it too.
- Claude can read Docker on this computer (setting, on by default); changes still ask.
- `docs/TESTPLAN.md`: what, where and how to check every feature (updated after each task).

- Built-in editor for host files (File browser → Правка): opens a text file up to 1 MB over ssh, edits it in a window, saves through scp and puts a backup copy `…opsdeck-bak-<time>` next to the original. On `prod` hosts saving asks first. This is the first step of the embedded editor (VS Code stage 3); a full Monaco editor is left for later.

- File browser (Commands → Files: computer ⇄ host): two panes, local folders and the host over ssh; download/upload with scp (asks before overwriting), new folder, rename, delete, quick view of a file head. On `prod` hosts uploads, renames and deletes ask; deleting a folder needs typing `prod`. Core `src/core/sftp.js` with tests. It uses ssh and scp (keys, no password prompts), so it works the same on Windows and Linux; a real SFTP library is a possible later step.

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
- «Интеграции…»: Jira, GitLab и GitHub (несколько каждого вида), токен зашифрованно на этом компьютере, проверка подключения, обновление, отзыв, удаление, закрепление сертификата, привязка проектов и хостов. Права Claude и запрет force-push зафиксированы в коде и тестах (docs/INTEGRATIONS.md). Операции с репозиторием и Jira, следующими шагами.
- «Расход токенов…» (Меню, Ctrl+K): вход, выход и кэш по дням, проектам и моделям за 7/30/90 дней, из локальной истории `~/.claude/projects`. Ничего не отправляется; деньги не считаются.
- Import from PuTTY (Windows registry) and MobaXterm (MobaXterm.ini) through the same matching pipeline. Written from the documented formats, tested on samples only, not on real data. .ppk keys get a hint to convert them for OpenSSH.
- SecureCRT: the session key file is read; the key is written to the ssh config as IdentityFile.
- Host passwords: when ssh asks for a password, Ops Deck offers to enter it and keep it encrypted on this PC (DPAPI on Windows, mode-600 file on Linux). It is typed only into the ssh prompt and is never shown to Claude. Host menu: «Забыть сохранённый пароль»; «Сбросить…» can delete all of them.
- Hosts: one import pipeline for ansible, ~/.ssh/config and SecureCRT (src/core/importer.js). Same IP / name / FQDN merge automatically; «похоже, но не уверен» pairs go to «Проверить совпадения»; field conflicts are resolved by source priority (ssh-config > SecureCRT > ansible) and listed. The inventory name becomes the host name, others are kept as aliases.
- Inventory: `dns_ip` is read as the IP, `ansible_ssh_host` as the DNS name (name first, IP when there is no name, and automatically when the name does not resolve); group_vars/host_vars are read from up to four levels above the inventory (e.g. infra/group_vars/all.yml); tree = inventory > ansible group > sub-group, a host in several groups appears in each; keepalived groups are tagged VIP.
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
- Linux: POSIX quoting for typed commands, launcher script detection, clipboard hints, scripts/linux-check.sh, README section.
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
