# Провайдеры

Провайдер, это то, куда `claude` или `agy` (Antigravity CLI) отправляет запросы. Бывает пяти видов:

| Вид | Что это | Как запускается |
|---|---|---|
| официальный Claude | обычный `claude` | `claude …` |
| endpoint Claude | любой Anthropic-совместимый адрес (GLM, Kimi, LiteLLM, Ollama и т. п.) + токен + карта моделей | сгенерированный скрипт `~/.ops-deck/run/<id>.ps1` / `.sh` |
| Antigravity (аккаунт) | обычный `agy` через OAuth / системное хранилище | `agy …` |
| Antigravity (API-ключ) | `agy` с `GEMINI_API_KEY` и опциональным `GOOGLE_GEMINI_BASE_URL` | сгенерированный скрипт + `~/.ops-deck/run/<id>.settings.json` (`--settings`) |
| свой скрипт | например ваш `launch.cmd`, который сам выставляет окружение | указанный путь |

## Как хранится токен

- В `state.json` токена нет.
- Windows: файл `~/.ops-deck/secrets/<id>.dpapi`, зашифрован DPAPI, расшифровать может только ваша учётная запись на этом ПК. На долю секунды при сохранении существует временный файл с открытым токеном, затем он удаляется.
- Linux/macOS: `~/.ops-deck/secrets/<id>.safe` (через `safeStorage`) или `.token` с правами `600`.
- В терминал токен не печатается: во вкладку вводится только путь к скрипту, а скрипт сам читает токен и выставляет `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY` (для Claude) или `GEMINI_API_KEY` (для Antigravity) для одного процесса.

## Окружение вкладки

- Для Claude endpoint: `ANTHROPIC_BASE_URL`, модели (`ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL`, `ANTHROPIC_SMALL_FAST_MODEL`), `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` и дополнительные переменные.
- Для Antigravity (API-ключ): `GEMINI_API_KEY`, опционально `GOOGLE_GEMINI_BASE_URL`, а `"modelProvider": "gemini"` передаётся через `--settings <файл>` только для одной вкладки, глобальный `~/.gemini/antigravity-cli/settings.json` не меняется.
- Остальные вкладки и настройки системы не затрагиваются.

## Смена модели во вкладке

Для любой открытой AI-вкладки (и в док-панели) доступна кнопка выбора модели. Список моделей загружается из `agy models`, `/v1beta/models`, `/v1/models` или настроек провайдера. В Claude выбор отправляет `/model <id>` прямо в сессию; в Antigravity сессия перезапускается с `--resume <id> --model <id>`, сохраняя диалог.

## Проверка соединения

Кнопка «Проверить соединение» для Claude endpoint отправляет `POST <url>/v1/messages` на 1 токен, для Antigravity (API-ключ) отправляет `GET <url>/v1beta/models` с заголовком `x-goog-api-key` и объясняет код ответа.

## Продолжить на другом провайдере (Claude и Antigravity)

В списке сессий отображаются вместе сессии Claude и Antigravity по проектам. Правый клик по сессии или кнопка «В Antigravity» / «В Claude» на открытой вкладке собирает контекст (исходную задачу, ветку git, изменённые файлы, артефакты, последние сообщения и полную историю диалога), скрывает строки с секретами, сохраняет в `~/.ops-deck/handoff/` и открывает новую вкладку на выбранном провайдере в той же папке.

## Ограничения

- Работает ли `claude` с вашим endpoint, зависит от endpoint: нужен Anthropic-совместимый `/v1/messages`.
- Работает ли `agy` по API-ключу, зависит от доступности Gemini API (или Gemini-совместимого прокси по `GOOGLE_GEMINI_BASE_URL`).
- Токен защищён от других пользователей ПК, но не от процессов под вашей учётной записью.
