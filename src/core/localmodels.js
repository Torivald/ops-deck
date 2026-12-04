'use strict';
// Local models (Ollama): model list, GPU guard, routing, provider entry. Pure functions.
const DEFAULT_URL = 'http://localhost:11434';

function parseTags(json) {
  const arr = (json && json.models) || [];
  return arr.map((m) => ({ name: m.name || m.model, bytes: m.size || 0, gb: Math.round(((m.size || 0) / 1e9) * 10) / 10, params: (m.details && m.details.parameter_size) || '', quant: (m.details && m.details.quantization_level) || '' })).filter((m) => m.name).sort((a, b) => a.bytes - b.bytes);
}
// nvidia-smi --query-gpu=name,memory.total,memory.used --format=csv,noheader,nounits
function parseNvidiaSmi(out) {
  const gpus = [];
  for (const ln of String(out || '').split(/\r?\n/)) {
    const p = ln.split(',').map((x) => x.trim());
    if (p.length >= 3 && /^\d+$/.test(p[1]) && /^\d+$/.test(p[2])) gpus.push({ name: p[0], totalMB: +p[1], usedMB: +p[2], freeMB: +p[1] - +p[2] });
  }
  return gpus;
}
const needMB = (bytes) => Math.round((bytes / 1048576) * 1.2 + 1024); // weights + context/overhead margin
// Can the model run on the GPU right now?
function gpuVerdict(model, gpus) {
  if (!gpus || !gpus.length) return { fits: false, mode: 'cpu', text: 'GPU не найден — модель будет работать на CPU (медленно).' };
  const g = gpus.slice().sort((a, b) => b.freeMB - a.freeMB)[0], need = needMB(model.bytes);
  if (g.freeMB >= need) return { fits: true, mode: 'gpu', text: 'Поместится в видеопамять: нужно ≈' + need + ' МБ, свободно ' + g.freeMB + ' МБ.' };
  return { fits: false, mode: 'cpu', text: 'Не хватает видеопамяти: нужно ≈' + need + ' МБ, свободно ' + g.freeMB + ' МБ (игра или другая программа занимает GPU). Запуск отложите или возьмите модель меньше.' };
}
// light: smallest model that fits (summaries, classification); heavy: largest model that fits.
function pickModel(models, gpus, kind) {
  const fit = models.filter((m) => gpuVerdict(m, gpus).fits);
  const pool = fit.length ? fit : (gpus && gpus.length ? [] : models);
  if (!pool.length) return null;
  return (kind === 'heavy' ? pool[pool.length - 1] : pool[0]).name;
}
function route(task, cfg) {
  const t = String(task || '').trim();
  if (t === 'light' || t === 'heavy') return cfg[t] || cfg.heavy || cfg.light || '';
  return t || cfg.light || cfg.heavy || '';
}
// Ollama speaks the Anthropic Messages API at its base URL, so it can be added as an endpoint provider.
function providerFromOllama(model, baseUrl = DEFAULT_URL) {
  return { name: 'Ollama · ' + model, kind: 'endpoint', baseUrl, authVar: 'ANTHROPIC_AUTH_TOKEN', model, small: model, opus: model, sonnet: model, haiku: model, extraEnv: { API_TIMEOUT_MS: '3000000' } };
}
module.exports = { DEFAULT_URL, parseTags, parseNvidiaSmi, needMB, gpuVerdict, pickModel, route, providerFromOllama };
