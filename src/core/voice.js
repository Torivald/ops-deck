'use strict';
// Cross-platform helpers for zero-token local voice (STT + TTS).
// Works identically on Windows, Linux, and macOS.

const CHARACTER_IDS = ['default', 'reze', 'makima', 'pukey', 'echidna', 'ram', 'rem'];
const STT_ENGINES = ['whisper', 'faster-whisper', 'http'];
const TTS_ENGINES = ['system', 'piper', 'http'];
const TTS_CLOUD_MODES = ['local', 'auto', 'gemini', 'openai'];
const DEFAULT_VOICE_URL = 'http://127.0.0.1:8880';

// Ready-made cross-platform profiles (Windows, Linux, macOS), zero LLM tokens.
const PROFILES = [
  {
    id: 'office',
    name: 'Офисный (без GPU)',
    hint: 'Минимум нагрузки: CPU, базовый Whisper и системные голоса или лёгкий локальный сервер',
    patch: { sttEngine: 'http', sttModel: 'base', sttUrl: DEFAULT_VOICE_URL + '/v1/audio/transcriptions', ttsEngine: 'system', ttsRate: 1, ttsMaxChars: 450 },
  },
  {
    id: 'balanced',
    name: 'Баланс (CPU / GPU)',
    hint: 'Чистые голоса без GPU: edge-tts (Светлана / Дмитрий) и faster-whisper small',
    patch: { sttEngine: 'http', sttModel: 'small', sttUrl: DEFAULT_VOICE_URL + '/v1/audio/transcriptions', ttsEngine: 'http', ttsUrl: DEFAULT_VOICE_URL + '/v1/audio/speech', ttsRate: 1, ttsMaxChars: 800 },
  },
  {
    id: 'studio',
    name: 'Студия (GPU · F5-TTS)',
    hint: 'Свои голоса персонажей Anime через F5-TTS + faster-whisper medium',
    patch: { sttEngine: 'http', sttModel: 'medium', sttUrl: DEFAULT_VOICE_URL + '/v1/audio/transcriptions', ttsEngine: 'http', ttsUrl: DEFAULT_VOICE_URL + '/v1/audio/speech', ttsRate: 1, ttsMaxChars: 800 },
  },
];

// Common DevOps terms pronounced cleanly in Russian F5-TTS / neural voices.
const DEVOPS_PHONETIC = [
  [/\bprod-web-01\b/gi, 'прод-веб-ноль-один'],
  [/\bnginx\b/gi, 'энджиникс'],
  [/\bkubectl\b/gi, 'кубэконтрол'],
  [/\bkubernetes\b/gi, 'кубернетес'],
  [/\bansible\b/gi, 'ансибл'],
  [/\bdocker\b/gi, 'докер'],
  [/\bpostgres(?:ql)?\b/gi, 'постгрес'],
  [/\bredis\b/gi, 'редис'],
  [/\bprod\b/gi, 'прод'],
  [/\bstage\b/gi, 'стейдж'],
  [/\bdev\b/gi, 'дев'],
  [/\bsftp\b/gi, 'эс-эф-ти-пи'],
  [/\bssh\b/gi, 'эс-эс-ха'],
  [/\bcpu\b/gi, 'цэ-пэ-у'],
  [/\bram\b/gi, 'оперативная память'],
];

function defaultVoiceConfig() {
  return {
    enabled: false,
    autoStartServer: true,
    pythonPath: '',
    defaultGender: 'female',
    sttEngine: 'http',
    sttBin: '',
    sttModel: 'small',
    sttLang: 'ru',
    sttUrl: DEFAULT_VOICE_URL + '/v1/audio/transcriptions',
    micDeviceId: '',
    wakeWordEnabled: false,
    wakeWord: '',
    silenceMs: 1500,
    autoSubmit: true,
    geminiApiKey: '',
    openaiApiKey: '',
    ttsEngine: 'system',
    ttsCloudMode: 'local',
    ttsBin: '',
    ttsUrl: DEFAULT_VOICE_URL + '/v1/audio/speech',
    ttsAutoSpeak: false,
    ttsRate: 1,
    ttsVolume: 0.9,
    ttsMaxChars: 800,
    voices: {},
  };
}

function clamp(n, min, max, fallback) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function normalizeVoiceConfig(raw) {
  const d = defaultVoiceConfig();
  const s = raw && typeof raw === 'object' ? raw : {};
  const voices = {};
  if (s.voices && typeof s.voices === 'object') {
    for (const id of CHARACTER_IDS) {
      const v = s.voices[id];
      if (typeof v === 'string' && v.trim()) voices[id] = v.trim().slice(0, 300);
    }
  }
  return {
    enabled: !!s.enabled,
    autoStartServer: s.autoStartServer !== false,
    pythonPath: String(s.pythonPath || '').trim(),
    defaultGender: s.defaultGender === 'male' ? 'male' : 'female',
    sttEngine: STT_ENGINES.includes(s.sttEngine) ? s.sttEngine : d.sttEngine,
    sttBin: String(s.sttBin || '').trim().slice(0, 300),
    sttModel: String(s.sttModel || d.sttModel).trim().slice(0, 80) || d.sttModel,
    sttLang: String(s.sttLang || d.sttLang).trim().slice(0, 12) || d.sttLang,
    sttUrl: String(s.sttUrl ?? d.sttUrl).trim().slice(0, 300),
    micDeviceId: String(s.micDeviceId || '').trim().slice(0, 200),
    wakeWordEnabled: !!s.wakeWordEnabled,
    wakeWord: String(s.wakeWord || '').trim().slice(0, 80),
    silenceMs: Math.round(clamp(s.silenceMs, 1000, 6000, d.silenceMs)),
    autoSubmit: s.autoSubmit !== false,
    geminiApiKey: String(s.geminiApiKey || '').trim().slice(0, 300),
    openaiApiKey: String(s.openaiApiKey || '').trim().slice(0, 300),
    ttsEngine: TTS_ENGINES.includes(s.ttsEngine) ? s.ttsEngine : d.ttsEngine,
    ttsCloudMode: TTS_CLOUD_MODES.includes(s.ttsCloudMode) ? s.ttsCloudMode : d.ttsCloudMode,
    ttsBin: String(s.ttsBin || '').trim().slice(0, 300),
    ttsUrl: String(s.ttsUrl ?? d.ttsUrl).trim().slice(0, 300),
    ttsAutoSpeak: !!s.ttsAutoSpeak,
    ttsRate: clamp(s.ttsRate, 0.5, 2.0, d.ttsRate),
    ttsVolume: clamp(s.ttsVolume, 0, 1, d.ttsVolume),
    ttsMaxChars: Math.round(clamp(s.ttsMaxChars, 120, 2000, d.ttsMaxChars)),
    voices,
  };
}

function applyProfile(cfg, profileId) {
  const base = normalizeVoiceConfig(cfg);
  const p = PROFILES.find((x) => x.id === profileId);
  if (!p) return base;
  return normalizeVoiceConfig({ ...base, ...p.patch });
}

function resolveTtsBackend(cfg, tabCli) {
  const mode = normalizeVoiceConfig(cfg).ttsCloudMode;
  if (mode === 'gemini' || mode === 'openai' || mode === 'local') return mode;
  // Auto follows the open AI assistant panel. Anthropic/GLM have no native TTS API, so they stay local.
  if (tabCli === 'agy') return 'gemini';
  if (tabCli === 'codex') return 'openai';
  return 'local';
}

function voiceForCharacter(cfg, character) {
  const c = normalizeVoiceConfig(cfg);
  if (character && character !== 'default' && CHARACTER_IDS.includes(character)) {
    return c.voices[character] || character;
  }
  return c.voices.default || c.defaultGender;
}

function transliterateForSpeech(text) {
  let s = String(text || '');
  for (const [re, rep] of DEVOPS_PHONETIC) s = s.replace(re, rep);
  return s;
}

// Prepare an AI reply for TTS: drop ANSI escapes, code blocks, URLs, and Markdown noise.
function cleanForSpeech(text, maxChars = 600, { phonetic = false } = {}) {
  let s = String(text || '');
  s = s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '');
  let hadCode = false;
  s = s.replace(/```[\s\S]*?```/g, () => {
    hadCode = true;
    return ' Код в терминале. ';
  });
  s = s.replace(/\[([^\]]+)\]\((?:https?:\/\/|file:\/\/)[^)]+\)/g, '$1');
  s = s.replace(/https?:\/\/\S+/g, ' ссылка ');
  s = s.replace(/`([^`\n]+)`/g, (_m, inner) => {
    const t = inner.trim();
    if (t.length > 48 || /[\\/]/.test(t) && t.length > 24) {
      hadCode = true;
      return ' ';
    }
    return t;
  });
  s = s.replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '')
    .replace(/[*_~]+/g, '');
  if (phonetic) {
    // Strip heavy technical tokens BEFORE transliterating (ASCII hostnames, env vars, ticket IDs, filenames).
    s = s.replace(/\b[A-Z][A-Z0-9_]{3,}=\S+/g, ' ')
      .replace(/(?:[A-Za-z]:\\|\/)?(?:[\w.-]+[\\/]){2,}[\w.-]+(?::\d+(?:-\d+)?)?/g, ' ')
      .replace(/\b[A-Z]{2,}-\d+\b/g, ' задача ')
      .replace(/\b[\w.-]+\.(?:crt|key|pem|yml|yaml|json|env|conf|log|txt|js|py|sh|vm|local|internal|ru|com)\b/gi, ' ')
      .replace(/\b[A-Z][A-Z0-9_]{4,}\b/g, ' ');
    s = transliterateForSpeech(s);
    // Drop remaining unknown Latin kebab-case identifiers (after known ones like prod-web-01 became Cyrillic).
    s = s.replace(/\b[a-z]+(?:-[a-z0-9]+){2,}\b/gi, ' ');
    s = s.replace(/[•●◦○▸]/g, ' ').replace(/\s*[/|]+\s*/g, ', ').replace(/\(\s*\)/g, '');
  }
  s = s.replace(/\s+/g, ' ').trim();
  if (!s && hadCode) return 'Код в терминале.';
  const limit = Math.round(clamp(maxChars, 120, 2000, 600));
  if (s.length <= limit) return s;
  const slice = s.slice(0, limit);
  const cut = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  return (cut > limit * 0.5 ? slice.slice(0, cut + 1) : slice.replace(/\s+\S*$/, '')).trim() + ' Подробнее в терминале.';
}

// Extract the latest assistant prose reply from visible terminal lines (Claude / Antigravity / Codex).
function extractLastReply(lines) {
  const arr = (lines || []).map((l) => String(l || '').trimEnd());
  // Trim trailing empty lines and bottom status chrome
  let end = arr.length;
  while (end > 0) {
    const t = arr[end - 1].trim();
    if (!t || /^[─━═\-_]{3,}$/.test(t) || /^\? for shortcuts/i.test(t) || /^esc to (?:dismiss|cancel|interrupt)/i.test(t) || /^[>❯]\s*$/.test(t) || /^[•●◦○·*]\s*(?:Thought|Thinking|Explored|Called|Ran|Edited)/i.test(t)) {
      end--;
      continue;
    }
    break;
  }
  // Require a real user prompt or tool/thought marker above the reply so startup banners are never spoken.
  let start = -1;
  let fromPrompt = false;
  for (let i = end - 1; i >= 0; i--) {
    const t = arr[i].trim();
    if (/^(?:[▸•●◦○]\s*)?(?:Thought for|Explored|Called|Ran command|Edited)\b/i.test(t)) {
      start = i + 1;
      fromPrompt = false;
      break;
    }
    if (/^[>❯]\s+\S/.test(t)) {
      start = i + 1;
      fromPrompt = true;
      break;
    }
  }
  if (start < 0) return '';
  // If we matched the user's prompt line directly (no Thought/tool line yet),
  // skip wrapped continuation lines of the user's own prompt until the first blank line.
  if (fromPrompt) {
    while (start < end && arr[start].trim() !== '') start++;
    while (start < end && arr[start].trim() === '') start++;
    if (start >= end) return '';
  }
  const body = arr.slice(start, end)
    .map((l) => l.trim())
    .filter((t) =>
      t
      && !/^[─━═\-_]{3,}$/.test(t)
      && !/[▄▀█▓▒░]{2,}/.test(t)
      && !/^(?:Microsoft Windows|(?:\(c\)|©)\s*(?:Корпорация|Microsoft)|Antigravity CLI|Claude Code v|agy\s+--agent|[A-Za-z]:\\[^>]*>|.*@.*:\s*~)/i.test(t)
      && !/opsdeck-anime-|\/agents\s*$/i.test(t)
      && !/^(?:[•●◦○▸]\s*)?(?:Thought for|Explored|Called)\b/i.test(t)
    );
  return body.join(' ').trim();
}

const WAKE_ALIASES = {
  reze: ['резе', 'резэ', 'рэзэ', 'рэзе', 'рези', 'резо', 'reze'],
  makima: ['макима', 'макема', 'макиму', 'макему', 'макиме', 'макеме', 'макимой', 'маккима', 'маркима', 'марки мау', 'makima'],
  pukey: ['фам', 'паки', 'пам', 'pukey', 'fam'],
  echidna: ['ехидна', 'ехидну', 'ехидне', 'эхидна', 'ихидна', 'echidna'],
  ram: ['рам', 'рама', 'раму', 'ram'],
  rem: ['рем', 'рэм', 'рема', 'рему', 'rem'],
};

function matchWakeWord(transcript, character, customWord = '') {
  const raw = String(transcript || '').trim();
  if (!raw) return { matched: false, command: '' };
  const custom = String(customWord || '').trim().toLowerCase();
  const candidates = custom
    ? custom.split(/[,;|]+/).map((w) => w.trim()).filter(Boolean)
    : (WAKE_ALIASES[character] || ['ассистент', 'опс дек', 'ops deck']);
  const lower = raw.toLowerCase();
  for (const w of candidates) {
    const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('(?:^|[\\s,.!?])' + escaped + '(?:[\\s,.!?:;-]+|$)', 'i');
    const m = re.exec(lower);
    if (m) {
      const rest = raw.slice(m.index + m[0].length).trim().replace(/^[,.:;!?\u2014\u2013-]+\s*/, '');
      return { matched: true, command: rest };
    }
  }
  return { matched: false, command: '' };
}

// Split cleaned speech text into fast-starting chunks (first chunk short so playback begins quickly).
function splitSentencesForSpeech(text, firstMax = 140, restMax = 220) {
  const s = String(text || '').trim();
  if (!s) return [];
  if (s.length <= firstMax) return [s];
  const parts = s.match(/[^.!?…]+[.!?…]*(?:\s+|$)/g) || [s];
  const chunks = [];
  let cur = '';
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    const limit = chunks.length === 0 ? firstMax : restMax;
    if (cur && (cur.length + 1 + p.length) > limit) {
      chunks.push(cur);
      cur = p;
    } else {
      cur = cur ? cur + ' ' + p : p;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

const TECH_CUE = {
  reze: 'Подробности и команды я оставила в чате, загляни туда.',
  makima: 'Все детали я уже разложила в чате. Посмотри, мой хороший.',
  pukey: 'Подробный разбор уже налит в чате, загляни.',
  echidna: 'Весь разбор и факты я записала в чате, можешь изучить.',
  ram: 'Все подробности я оставила в чате. Посмотри сам.',
  rem: 'Я всё аккуратно записала в чате, посмотрите, пожалуйста.',
  default: 'Подробности уже в чате.',
};

// Choose what to actually speak:
// 1. Explicit "🔊 ..." or "[голос] ..." summary line from the assistant -> speak only that.
// 2. Technical/long output without an explicit summary -> speak opening sentence + short in-character cue.
// 3. Short casual reply -> speak in full.
function selectSpeechSummary(reply, character = 'default') {
  const raw = String(reply || '').trim();
  if (!raw) return '';
  const explicit = /(?:^|\n|\s)(?:🔊|\[голос\])\s*([^\n]+)$/i.exec(raw);
  if (explicit && explicit[1].trim()) return explicit[1].trim();
  const isTech = /```|\b[A-Z][A-Z0-9_]{3,}=\S+|(?:[\w.-]+[\\/]){2,}[\w.-]+|\b[A-Z]{2,}-\d+\b|(?:^|\n)\s*[•●*-]\s+/m.test(raw);
  if (!isTech && raw.length <= 750) return raw;
  const cleaned = cleanForSpeech(raw, 180, { phonetic: true }).replace(/\s*Подробнее в терминале\.$/, '').trim();
  const firstSent = (cleaned.match(/^[^.!?…]+[.!?…]/) || [cleaned])[0].trim();
  const cue = TECH_CUE[character] || TECH_CUE.default;
  if (!firstSent || firstSent.length < 12) return cue;
  return firstSent.length > 150 ? cue : firstSent + ' ' + cue;
}

module.exports = {
  CHARACTER_IDS,
  STT_ENGINES,
  TTS_ENGINES,
  TTS_CLOUD_MODES,
  DEFAULT_VOICE_URL,
  PROFILES,
  WAKE_ALIASES,
  matchWakeWord,
  applyProfile,
  resolveTtsBackend,
  defaultVoiceConfig,
  normalizeVoiceConfig,
  voiceForCharacter,
  transliterateForSpeech,
  cleanForSpeech,
  splitSentencesForSpeech,
  selectSpeechSummary,
  extractLastReply,
};
