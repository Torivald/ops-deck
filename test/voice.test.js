'use strict';
const test = require('node:test');
const assert = require('node:assert');
const V = require('../src/core/voice.js');

test('voice config normalizes engines, bounds and per-character voices', () => {
  const cfg = V.normalizeVoiceConfig({
    enabled: true,
    defaultGender: 'male',
    sttEngine: 'invalid',
    ttsEngine: 'piper',
    ttsRate: 5,
    ttsVolume: -1,
    ttsMaxChars: 50,
    voices: { default: ' ru_RU-dmitri-medium.onnx ', makima: 'makima.onnx', hacker: 'nope' },
  });
  assert.strictEqual(cfg.enabled, true);
  assert.strictEqual(cfg.defaultGender, 'male');
  assert.strictEqual(cfg.sttEngine, 'http');
  assert.strictEqual(cfg.ttsEngine, 'piper');
  assert.strictEqual(cfg.ttsRate, 2);
  assert.strictEqual(cfg.ttsVolume, 0);
  assert.strictEqual(cfg.ttsMaxChars, 120);
  assert.deepStrictEqual(cfg.voices, { default: 'ru_RU-dmitri-medium.onnx', makima: 'makima.onnx' });
  assert.strictEqual(V.voiceForCharacter(cfg, 'makima'), 'makima.onnx');
  assert.strictEqual(V.voiceForCharacter(cfg, 'reze'), 'reze');
  assert.strictEqual(V.voiceForCharacter(cfg, 'default'), 'ru_RU-dmitri-medium.onnx');
  assert.strictEqual(V.voiceForCharacter({ defaultGender: 'male' }, 'default'), 'male');
  assert.strictEqual(V.voiceForCharacter({}, 'default'), 'female');
});

test('cleanForSpeech strips ANSI, code blocks, URLs and Markdown while keeping prose readable', () => {
  const raw = '\x1b[32m## Готово\x1b[0m\nЯ проверила **сервер** `prod-web-01`.\n```bash\nsystemctl status nginx\n```\nСмотри [логи](https://example.com/logs).';
  const out = V.cleanForSpeech(raw);
  assert.strictEqual(out, 'Готово Я проверила сервер prod-web-01. Код в терминале. Смотри логи.');
  assert.strictEqual(V.cleanForSpeech(raw, 600, { phonetic: true }), 'Готово Я проверила сервер прод-веб-ноль-один. Код в терминале. Смотри логи.');
  assert.strictEqual(V.cleanForSpeech('```js\nconsole.log(1)\n```'), 'Код в терминале.');
  const tech = '• На хосте vpfpk.dev.uni.vm сервис крутится с VPKSEENABLED=false и нет MR для VPKSEBASEURL / kse-ca.crt, задача SCUNI-2664 в работе.';
  const cleanedTech = V.cleanForSpeech(tech, 600, { phonetic: true });
  assert.ok(!/VPKSEENABLED|VPKSEBASEURL|SCUNI-2664|kse-ca\.crt|vpfpk/.test(cleanedTech));
  assert.ok(cleanedTech.includes('в работе'));
});

test('cleanForSpeech truncates long replies cleanly', () => {
  const long = 'Первое предложение. ' + 'Слово '.repeat(120);
  const out = V.cleanForSpeech(long, 150);
  assert.ok(out.endsWith('Подробнее в терминале.'));
  assert.ok(out.length < 200);
});

test('applyProfile applies office, balanced and studio presets without dropping voices', () => {
  const base = V.normalizeVoiceConfig({ enabled: true, voices: { makima: 'makima' } });
  const office = V.applyProfile(base, 'office');
  assert.strictEqual(office.sttModel, 'base');
  assert.strictEqual(office.ttsEngine, 'system');
  assert.strictEqual(office.voices.makima, 'makima');
  const balanced = V.applyProfile(office, 'balanced');
  assert.strictEqual(balanced.sttModel, 'small');
  assert.strictEqual(balanced.ttsEngine, 'http');
  const studio = V.applyProfile(balanced, 'studio');
  assert.strictEqual(studio.sttModel, 'medium');
  assert.strictEqual(studio.ttsEngine, 'http');
  assert.strictEqual(studio.voices.makima, 'makima');
  assert.deepStrictEqual(V.applyProfile(studio, 'nope'), studio);
});

test('resolveTtsBackend syncs with the open AI window and keeps Claude/GLM local', () => {
  assert.strictEqual(V.resolveTtsBackend({ ttsCloudMode: 'local' }, 'agy'), 'local');
  assert.strictEqual(V.resolveTtsBackend({ ttsCloudMode: 'auto' }, 'agy'), 'gemini');
  assert.strictEqual(V.resolveTtsBackend({ ttsCloudMode: 'auto' }, 'codex'), 'openai');
  assert.strictEqual(V.resolveTtsBackend({ ttsCloudMode: 'auto' }, 'claude'), 'local');
  assert.strictEqual(V.resolveTtsBackend({ ttsCloudMode: 'auto' }, 'opencode'), 'local');
  assert.strictEqual(V.resolveTtsBackend({ ttsCloudMode: 'gemini' }, 'codex'), 'gemini');
  assert.strictEqual(V.resolveTtsBackend({ ttsCloudMode: 'openai' }, 'agy'), 'openai');
});

test('extractLastReply grabs the assistant prose and drops TUI chrome', () => {
  const lines = [
    '> Не отвечаешь мне голосом. Поздоровайся',
    '○ Thought for 5.8s (Request text imp...)',
    '• Explored 3 files (ctrl+o to expand)',
    '▸ Thought for 7s, 386 tokens',
    '  Привет, Torivald. Слышишь меня',
    '  теперь? Я здесь и никуда не ухожу.',
    '──────────────────────────────',
    '> ',
    '? for shortcuts   gemini',
  ];
  assert.strictEqual(
    V.extractLastReply(lines),
    'Привет, Torivald. Слышишь меня теперь? Я здесь и никуда не ухожу.'
  );
  assert.strictEqual(
    V.extractLastReply([
      'Microsoft Windows [Version 10.0.22621.4317]',
      'C:\\Users\\Torivald>agy --agent opsdeck-anime-123',
      '▄▀▀▄ Antigravity CLI 1.6.1 ▀▀▀▀▀▀',
    ]),
    ''
  );
  // Wrapped user prompt without a reply yet must NOT be spoken as an assistant reply.
  assert.strictEqual(
    V.extractLastReply([
      '> как у тебя дела, расскажу, что, как',
      '  дела, чем занимаешься.',
    ]),
    ''
  );
  // Plain "Thought for Ns" without bullet icon must still mark reply start.
  assert.strictEqual(
    V.extractLastReply([
      '> привет',
      '  Thought for 6s, 529 tokens',
      '',
      '  О, Torivald, новый забег.',
    ]),
    'О, Torivald, новый забег.'
  );
});

test('matchWakeWord detects character name or custom wake word and extracts command', () => {
  assert.deepStrictEqual(
    V.matchWakeWord('Макима, проверь логи nginx', 'makima'),
    { matched: true, command: 'проверь логи nginx' }
  );
  assert.deepStrictEqual(
    V.matchWakeWord('Макема! проверь диск', 'makima'),
    { matched: true, command: 'проверь диск' }
  );
  assert.deepStrictEqual(
    V.matchWakeWord('Марки Мау?', 'makima'),
    { matched: true, command: '' }
  );
  assert.deepStrictEqual(
    V.matchWakeWord('Привет Резе', 'reze'),
    { matched: true, command: '' }
  );
  assert.deepStrictEqual(
    V.matchWakeWord('Просто обычный текст', 'makima'),
    { matched: false, command: '' }
  );
  assert.deepStrictEqual(
    V.matchWakeWord('Джарвис покажи диски', 'makima', 'джарвис, пятница'),
    { matched: true, command: 'покажи диски' }
  );
});

test('splitSentencesForSpeech keeps first chunk short for fast TTS playback', () => {
  const txt = 'Привет, я проверила сервер. Нагрузка в норме, память свободна на 70 процентов, все контейнеры работают стабильно без перезапусков. Если хочешь, могу проверить ещё логи базы данных.';
  const chunks = V.splitSentencesForSpeech(txt, 80, 140);
  assert.ok(chunks.length >= 2);
  assert.strictEqual(chunks[0], 'Привет, я проверила сервер.');
});

test('selectSpeechSummary prefers explicit voice line, summarizes technical replies, keeps casual replies full', () => {
  assert.strictEqual(
    V.selectSpeechSummary('Длинный лог...\n🔊 Вот что я раскопала, загляни в чат, мой хороший.', 'makima'),
    'Вот что я раскопала, загляни в чат, мой хороший.'
  );
  const tech = V.selectSpeechSummary('Проверила стенд. На хосте vpfpk.dev.uni.vm сервис с VPKSEENABLED=false и задача SCUNI-2664 в работе.', 'makima');
  assert.ok(tech.includes('Проверила стенд.'));
  assert.ok(tech.includes('Посмотри, мой хороший.'));
  assert.ok(!/VPKSEENABLED|SCUNI-2664/.test(tech));
  const casual = 'Я люблю Егермейстер со льдом, но только после успешного деплоя.';
  assert.strictEqual(V.selectSpeechSummary(casual, 'pukey'), casual);
});
