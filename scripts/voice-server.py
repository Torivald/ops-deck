#!/usr/bin/env python3
"""
Cross-platform local voice server for Ops Deck (Windows, Linux, macOS).
Zero LLM tokens:
  - POST /v1/audio/speech         -> F5-TTS (character refs) or edge-tts (default female/male)
  - POST /v1/audio/transcriptions -> faster-whisper (CPU int8 or CUDA)
  - GET  /health                  -> available engines and saved character refs
"""
import asyncio
import io
import json
import os
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = os.environ.get("OPSDECK_VOICE_HOST", "127.0.0.1")
PORT = int(os.environ.get("OPSDECK_VOICE_PORT", "8880"))
RUNTIME = Path(__file__).resolve().parent
REFS_DIR = Path(os.environ.get("OPSDECK_VOICE_REFS", str(Path.home() / ".ops-deck" / "voice" / "refs")))
WHISPER_MODEL = os.environ.get("OPSDECK_WHISPER_MODEL", "small")
F5_REPO = os.environ.get("OPSDECK_F5_REPO", "Misha24-10/F5-TTS_RUSSIAN")
F5_CKPT = os.environ.get("OPSDECK_F5_CKPT", "F5TTS_v1_Base_v4_winter/model_212000.safetensors")
F5_VOCAB = os.environ.get("OPSDECK_F5_VOCAB", "F5TTS_v1_Base/vocab.txt")

_f5_lock = threading.Lock()
_f5_model = None
_whisper_lock = threading.Lock()
_whisper_model = None


def _ref_dirs():
    dirs = []
    for d in (REFS_DIR, RUNTIME / "refs", RUNTIME / "voice-refs"):
        if d.is_dir() and d not in dirs:
            dirs.append(d)
    return dirs


def _resolve_ref(ref_id):
    for d in _ref_dirs():
        wav = d / f"{ref_id}.wav"
        txt = d / f"{ref_id}.txt"
        if wav.is_file() and txt.is_file():
            return wav, txt
    return None, None


def _available_refs():
    found = set()
    for d in _ref_dirs():
        for p in d.glob("*.wav"):
            if (d / f"{p.stem}.txt").is_file():
                found.add(p.stem)
    return sorted(found)


def _has_module(name):
    import importlib.util
    return importlib.util.find_spec(name) is not None


_whisper_status = "idle"
_whisper_error = ""
_f5_status = "idle"
_f5_error = ""


def _missing_stt():
    return [pkg for module, pkg in (("numpy", "numpy"), ("soundfile", "soundfile"),
                                    ("faster_whisper", "faster-whisper")) if not _has_module(module)]


# Windows and Linux packages contain an isolated interpreter alongside this script.
try:
    _EXE_IN_RUNTIME = Path(sys.executable).resolve().is_relative_to(RUNTIME)
except ValueError:
    _EXE_IN_RUNTIME = False
BUNDLED = _EXE_IN_RUNTIME and (
    (RUNTIME / "python312._pth").is_file() or (RUNTIME / "python" / "bin" / "python3.12").is_file()
)
MODEL_NAMES = ("tiny", "base", "small", "medium", "large-v3")
MODEL_CACHE = Path.home() / ".ops-deck" / "voice" / "hub"


def _model_source(name):
    if name not in MODEL_NAMES:
        raise ValueError("Unsupported Whisper model")
    builtin = RUNTIME / "models" / name
    if all((builtin / f).is_file() for f in ("model.bin", "config.json", "tokenizer.json")):
        return builtin, False
    # Check Ops Deck managed cache first (deletable), then reuse Hugging Face cache read-only.
    home = Path(os.environ.get("HF_HOME") or Path.home() / ".cache" / "huggingface")
    old = Path(os.environ.get("HF_HUB_CACHE") or os.environ.get("HUGGINGFACE_HUB_CACHE") or home / "hub")
    for hub, owned in ((MODEL_CACHE, True), (old, False)):
        repo = hub / f"models--Systran--faster-whisper-{name}"
        try:
            rev = (repo / "refs" / "main").read_text().strip()
            folder = repo / "snapshots" / rev
            if all((folder / f).is_file() for f in ("model.bin", "config.json", "tokenizer.json")):
                return folder, owned
        except OSError:
            continue
    return None, False


def _model_dir(name):
    folder, _owned = _model_source(name)
    return folder


def _dir_size_mb(path):
    try:
        total = 0
        seen = set()
        for p in Path(path).rglob("*"):
            if p.is_file():
                try:
                    st = p.stat()
                    key = (st.st_dev, st.st_ino)
                    if key in seen and st.st_ino:
                        continue
                    seen.add(key)
                    total += st.st_size
                except OSError:
                    pass
        return max(1, round(total / (1024 * 1024)))
    except OSError:
        return 0


def _download_whisper_with_progress(name):
    import huggingface_hub
    from tqdm.auto import tqdm

    repo_id = f"Systran/faster-whisper-{name}"
    allow_patterns = [
        "config.json",
        "preprocessor_config.json",
        "model.bin",
        "tokenizer.json",
        "vocabulary.*",
    ]
    last_emit = [0.0]

    class ProgressTqdm(tqdm):
        def __init__(self, *args, **kwargs):
            kwargs["disable"] = False
            kwargs["file"] = io.StringIO()
            super().__init__(*args, **kwargs)

        def update(self, n=1):
            res = super().update(n)
            now = time.monotonic()
            total = self.total or 0
            if total > 1024 * 1024 and (now - last_emit[0] >= 0.35 or self.n >= total):
                last_emit[0] = now
                pct = min(99, int(self.n * 100 // total))
                payload = {
                    "model": name,
                    "pct": pct,
                    "done_mb": round(self.n / (1024 * 1024)),
                    "total_mb": round(total / (1024 * 1024)),
                }
                print("PROGRESS " + json.dumps(payload, ensure_ascii=False), file=sys.stderr, flush=True)
            return res

        def display(self, msg=None, pos=None):
            return

    huggingface_hub.snapshot_download(
        repo_id,
        cache_dir=str(MODEL_CACHE),
        allow_patterns=allow_patterns,
        tqdm_class=ProgressTqdm,
    )


def _remove_model(name):
    if name not in MODEL_NAMES:
        raise ValueError("Unsupported Whisper model")
    import shutil
    repo = (MODEL_CACHE / f"models--Systran--faster-whisper-{name}").resolve()
    base = MODEL_CACHE.resolve()
    if not repo.is_relative_to(base) or repo == base:
        raise RuntimeError("Refusing to remove unexpected model path")
    if repo.exists():
        shutil.rmtree(repo)


def _components(install=None, remove=None):
    if install is not None:
        if install not in MODEL_NAMES:
            raise ValueError("Unsupported Whisper model")
        if not _model_dir(install):
            MODEL_CACHE.mkdir(parents=True, exist_ok=True)
            _download_whisper_with_progress(install)
            if not _model_dir(install):
                raise RuntimeError("Whisper download incomplete")
    if remove is not None:
        _remove_model(remove)
    models = []
    owned_models = []
    models_mb = {}
    for m in MODEL_NAMES:
        folder, owned = _model_source(m)
        if folder is not None:
            models.append(m)
            if owned:
                owned_models.append(m)
            models_mb[m] = _dir_size_mb(folder)
    print(json.dumps({
        "python": sys.version.split()[0],
        "missing": _missing_stt(),
        "edge": _has_module("edge_tts"),
        "f5": _has_module("f5_tts"),
        "models": models,
        "owned_models": owned_models,
        "models_mb": models_mb,
        "refs": _available_refs(),
    }, ensure_ascii=False))


def _whisper_progress():
    # Only the current revision's model.bin counts. Never sum old attempts or
    # snapshots: a snapshot may itself be a link into blobs/.
    if _whisper_model is not None:
        return 100, None, None, "ready"
    if _whisper_status != "loading":
        return None, None, None, _whisper_status
    if BUNDLED:
        return None, None, None, "initializing"
    unknown = (None, None, None, "loading")
    try:
        home = Path(os.environ.get("HF_HOME") or Path.home() / ".cache" / "huggingface")
        hub = Path(os.environ.get("HF_HUB_CACHE") or os.environ.get("HUGGINGFACE_HUB_CACHE") or home / "hub")
        repo = hub / f"models--Systran--faster-whisper-{WHISPER_MODEL}"
        rev = (repo / "refs" / "main").read_text().strip()
        model = repo / "snapshots" / rev / "model.bin"
        if model.is_file():
            return None, None, None, "initializing"
        info = json.loads((repo / "trees" / f"{rev}.json").read_text())["files"]["model.bin"]
        size, digest = info["size"], info["lfs_sha256"]
        if not isinstance(size, int) or size <= 0 or not digest:
            return unknown
        # The same blob can have several abandoned partial downloads.
        partial = max((repo / "blobs").glob(f"{digest}*.incomplete"),
                      key=lambda p: p.stat().st_mtime_ns, default=None)
        if partial is None:
            return unknown
        done = partial.stat().st_size
        if done >= size:
            return unknown
        return done * 100 // size, round(done / 1e6), round(size / 1e6), "downloading"
    except (OSError, ValueError, KeyError, TypeError):
        return unknown


def _patch_torchaudio_load():
    """TorchAudio >= 2.9 routes torchaudio.load() through TorchCodec, which needs
    FFmpeg shared DLLs on Windows. Prefer soundfile (bundled in f5-venv) so F5-TTS
    can read WAV/FLAC reference clips without libtorchcodec."""
    import numpy as np
    import soundfile as sf
    import torch
    import torchaudio

    if getattr(torchaudio.load, "_opsdeck_sf_patched", False):
        return

    orig_load = torchaudio.load

    def _sf_load(
        uri,
        frame_offset=0,
        num_frames=-1,
        normalize=True,
        channels_first=True,
        format=None,
        buffer_size=4096,
        backend=None,
    ):
        try:
            start = int(frame_offset or 0)
            stop = None if num_frames is None or int(num_frames) < 0 else start + int(num_frames)
            data, sr = sf.read(uri, start=start, stop=stop, dtype="float32", always_2d=True)
            arr = np.ascontiguousarray(data.T if channels_first else data, dtype=np.float32)
            return torch.from_numpy(arr), int(sr)
        except Exception:
            if hasattr(uri, "seek"):
                try:
                    uri.seek(0)
                except Exception:
                    pass
            return orig_load(
                uri,
                frame_offset=frame_offset,
                num_frames=num_frames,
                normalize=normalize,
                channels_first=channels_first,
                format=format,
                buffer_size=buffer_size,
                backend=backend,
            )

    _sf_load._opsdeck_sf_patched = True
    torchaudio.load = _sf_load


def _get_f5():
    global _f5_model, _f5_status, _f5_error
    with _f5_lock:
        if _f5_model is not None:
            _f5_status = "ready"
            return _f5_model
        _f5_status = "loading"
        _f5_error = ""
        try:
            import torch
            # Avoid cuDNN DLL symbol clashes when faster-whisper (ctranslate2) runs in the same process on Windows.
            torch.backends.cudnn.enabled = False
            _patch_torchaudio_load()
            from huggingface_hub import hf_hub_download
            from f5_tts.api import F5TTS
            device = "cuda" if torch.cuda.is_available() else "cpu"
            ckpt = hf_hub_download(repo_id=F5_REPO, filename=F5_CKPT)
            vocab = hf_hub_download(repo_id=F5_REPO, filename=F5_VOCAB)
            _f5_model = F5TTS(model="F5TTS_v1_Base", ckpt_file=ckpt, vocab_file=vocab, device=device)
            _f5_status = "ready"
            return _f5_model
        except Exception as e:
            _f5_status = "error"
            _f5_error = str(e)
            raise


def _get_whisper():
    global _whisper_model, _whisper_status, _whisper_error
    with _whisper_lock:
        if _whisper_model is not None:
            _whisper_status = "ready"
            return _whisper_model
        _whisper_status = "loading"
        _whisper_error = ""
        try:
            from faster_whisper import WhisperModel
            local = _model_dir(WHISPER_MODEL)
            if BUNDLED and not local:
                raise RuntimeError(f"Модель Whisper {WHISPER_MODEL} не установлена. Откройте Настройки -> Компоненты и скачайте модель.")
            source = str(local) if local else WHISPER_MODEL
            _whisper_model = WhisperModel(source, device="cpu", compute_type="int8", local_files_only=bool(local))
            _whisper_status = "ready"
            return _whisper_model
        except Exception as e:
            _whisper_status = "error"
            _whisper_error = str(e)
            raise


def _synth_edge(text, voice_name, speed=1.0):
    import edge_tts
    rate_pct = int(round((float(speed) - 1.0) * 100))
    rate = f"{rate_pct:+d}%"

    async def run():
        for attempt in range(3):
            try:
                buf = io.BytesIO()
                comm = edge_tts.Communicate(text, voice_name, rate=rate)
                async for chunk in comm.stream():
                    if chunk["type"] == "audio":
                        buf.write(chunk["data"])
                data = buf.getvalue()
                if data:
                    return data
            except Exception:
                if attempt == 2:
                    raise
                await asyncio.sleep(1.0)
        raise RuntimeError("edge-tts returned empty audio")

    return asyncio.run(run())


def _synth_openai(text, voice, speed=1.0, api_key=""):
    import urllib.request
    api_key = (api_key or os.environ.get("OPENAI_API_KEY", "")).strip()
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is not set")
    oai_voice = "onyx" if voice == "male" else "nova"
    model = os.environ.get("OPSDECK_OPENAI_TTS_MODEL", "gpt-4o-mini-tts")
    payload = json.dumps({
        "model": model,
        "input": text,
        "voice": oai_voice,
        "speed": max(0.25, min(4.0, float(speed or 1.0))),
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://api.openai.com/v1/audio/speech",
        data=payload,
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read(), "audio/mpeg"


def _synth_gemini(text, voice, api_key=""):
    import base64
    import urllib.request
    api_key = (api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not set")
    gem_map = {
        "makima": "Kore",
        "reze": "Aoede",
        "pukey": "Leda",
        "rem": "Zephyr",
        "ram": "Autonoe",
        "echidna": "Callirrhoe",
        "male": "Charon",
    }
    gem_voice = gem_map.get(voice, "Kore")
    model = os.environ.get("OPSDECK_GEMINI_TTS_MODEL", "gemini-3.8-flash-tts")
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = json.dumps({
        "contents": [{"parts": [{"text": text}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": gem_voice}}},
        },
    }).encode("utf-8")
    req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=30) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    inline = body["candidates"][0]["content"]["parts"][0]["inlineData"]
    raw_audio = base64.b64decode(inline["data"])
    mime = (inline.get("mimeType") or "audio/pcm").lower()
    if "pcm" in mime or "l16" in mime:
        import wave
        rate = 24000
        for part in mime.split(";"):
            part = part.strip()
            if part.startswith("rate="):
                try:
                    rate = int(part.split("=", 1)[1])
                except ValueError:
                    pass
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(rate)
            wf.writeframes(raw_audio)
        return buf.getvalue(), "audio/wav"
    return raw_audio, mime


def _synth_f5(text, ref_id, speed=1.0):
    ref_wav, ref_txt_path = _resolve_ref(ref_id)
    if not ref_wav or not ref_txt_path:
        raise FileNotFoundError(f"Voice reference not found: {ref_id}")
    ref_txt = ref_txt_path.read_text(encoding="utf-8-sig").strip()
    f5 = _get_f5()
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        out_path = tmp.name
    try:
        with _f5_lock:
            f5.infer(
                ref_file=str(ref_wav),
                ref_text=ref_txt,
                gen_text=text,
                file_wave=out_path,
                remove_silence=False,
                nfe_step=int(os.environ.get("OPSDECK_F5_STEPS", "16")),
                speed=max(0.6, min(1.8, float(speed or 1.0))),
            )
        return Path(out_path).read_bytes()
    finally:
        try:
            Path(out_path).unlink(missing_ok=True)
        except OSError:
            pass


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print(f"[voice-server] {fmt % args}", flush=True)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path.split("?")[0] == "/health":
            missing = _missing_stt()
            pct, cur_mb, total_mb, phase = _whisper_progress()
            return self._json(200, {
                "ok": True,
                "f5_tts": _has_module("f5_tts"),
                "edge_tts": _has_module("edge_tts"),
                "faster_whisper": _has_module("faster_whisper"),
                "openai_tts": bool(os.environ.get("OPENAI_API_KEY", "").strip()),
                "gemini_tts": bool(os.environ.get("GEMINI_API_KEY", "").strip()),
                "refs": _available_refs(),
                "refs_dir": str(REFS_DIR),
                "whisper_model": WHISPER_MODEL,
                "whisper_ready": _whisper_model is not None,
                "stt_missing": missing,
                "whisper_status": "error" if missing else _whisper_status,
                "whisper_phase": phase,
                "whisper_pct": pct,
                "whisper_mb": cur_mb,
                "whisper_total_mb": total_mb,
                "whisper_error": ("Missing Python packages: " + ", ".join(missing)) if missing else _whisper_error,
                "f5_ready": _f5_model is not None,
                "f5_status": _f5_status,
                "f5_error": _f5_error,
            })
        self._json(404, {"error": "not found"})

    def do_POST(self):
        path = self.path.split("?")[0]
        length = int(self.headers.get("Content-Length") or "0")
        raw = self.rfile.read(length) if length > 0 else b""

        if path == "/v1/audio/speech":
            try:
                req = json.loads(raw.decode("utf-8"))
                text = str(req.get("input") or "").strip()
                voice = str(req.get("voice") or "female").strip()
                speed = float(req.get("speed") or 1.0)
                backend = str(req.get("backend") or "local").strip().lower()
                api_key = str(req.get("apiKey") or "").strip()
                if not text:
                    return self._json(400, {"error": "input is required"})
                t0 = time.time()
                fallback = ""
                audio = None
                ctype = "audio/mpeg"
                if backend == "openai":
                    try:
                        audio, ctype = _synth_openai(text, voice, speed=speed, api_key=api_key)
                    except Exception as e:
                        print(f"[voice-server] OpenAI TTS fallback to local: {e}", flush=True)
                        fallback = "local"
                elif backend == "gemini":
                    try:
                        audio, ctype = _synth_gemini(text, voice, api_key=api_key)
                    except Exception as e:
                        print(f"[voice-server] Gemini TTS fallback to local: {e}", flush=True)
                        fallback = "local"
                if audio is None:
                    refs = _available_refs()
                    if voice in refs and _has_module("f5_tts"):
                        try:
                            audio = _synth_f5(text, voice, speed=speed)
                            ctype = "audio/wav"
                        except Exception as e:
                            print(f"[voice-server] F5-TTS fallback to edge-tts: {e}", flush=True)
                            fallback = "edge-tts"
                    if audio is None:
                        edge_voice = voice if "Neural" in voice else (
                            "ru-RU-DmitryNeural" if voice == "male" else "ru-RU-SvetlanaNeural"
                        )
                        audio = _synth_edge(text, edge_voice, speed=speed)
                        ctype = "audio/mpeg"
                self.send_response(200)
                self._cors()
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(audio)))
                self.send_header("X-Voice-Ms", str(int((time.time() - t0) * 1000)))
                if fallback:
                    self.send_header("X-Voice-Fallback", fallback)
                self.end_headers()
                self.wfile.write(audio)
                return
            except Exception as e:
                print(f"[voice-server] TTS error: {e}", flush=True)
                return self._json(500, {"error": str(e)})

        if path == "/v1/audio/transcriptions":
            missing = _missing_stt()
            if missing:
                return self._json(503, {"error": "Missing Python packages: " + ", ".join(missing)})
            try:
                import numpy as np
                import soundfile as sf
                if not raw:
                    return self._json(400, {"error": "empty audio"})
                # Support direct WAV/FLAC bytes via soundfile
                audio, sr = sf.read(io.BytesIO(raw), dtype="float32")
                if audio.ndim > 1:
                    audio = audio.mean(axis=1)
                if sr != 16000:
                    n16 = int(len(audio) * 16000 / sr)
                    audio = np.interp(np.linspace(0, len(audio) - 1, n16), np.arange(len(audio)), audio).astype("float32")
                m = _get_whisper()
                lang = os.environ.get("OPSDECK_WHISPER_LANG", "ru") or None
                hotwords = os.environ.get("OPSDECK_WHISPER_HOTWORDS", "").strip()
                with _whisper_lock:
                    segs, _ = m.transcribe(
                        audio,
                        language=lang,
                        hotwords=hotwords or None,
                        vad_filter=True,
                        vad_parameters={"min_speech_duration_ms": 250, "threshold": 0.55},
                        condition_on_previous_text=False,
                        no_speech_threshold=0.55,
                    )
                    kept = [s.text.strip() for s in segs if s.text.strip() and getattr(s, "no_speech_prob", 0.0) < 0.6]
                    txt = " ".join(kept).strip()
                if txt:
                    import re
                    toks = re.findall(r"[a-zа-яё0-9]+", txt.lower())
                    char_set = {"макима", "резе", "фам", "ехидна", "рам", "рем"}
                    distinct_chars = {t for t in toks if t in char_set}
                    if len(distinct_chars) >= 2 and len(toks) <= 12:
                        print(f"[voice-server] STT dropped multi-character hallucination: {txt!r}", flush=True)
                        txt = ""
                    elif re.search(r"(?:субтитры\s+(?:сделал|создавал|подготовил)|редактор\s+субтитров|продолжение\s+следует|спасибо\s+за\s+просмотр|подписывайтесь\s+на\s+канал)", txt.lower()):
                        print(f"[voice-server] STT dropped silence hallucination: {txt!r}", flush=True)
                        txt = ""
                    elif hotwords:
                        hw_set = set(re.findall(r"[a-zа-яё0-9]+", hotwords.lower()))
                        hits = sum(1 for t in toks if t in hw_set)
                        if hits >= 3 or (len(toks) >= 2 and hits >= 2 and (hits / len(toks)) >= 0.5):
                            print(f"[voice-server] STT dropped hotword hallucination: {txt!r}", flush=True)
                            txt = ""
                print(f"[voice-server] STT ({len(raw)} bytes): {txt!r}", flush=True)
                return self._json(200, {"text": txt})
            except Exception as e:
                print(f"[voice-server] STT error: {e}", flush=True)
                return self._json(500, {"error": str(e)})

        self._json(404, {"error": "not found"})


if __name__ == "__main__":
    if sys.argv[1:] == ["--components"]:
        _components()
        raise SystemExit(0)
    if len(sys.argv) == 3 and sys.argv[1] == "--install-model":
        _components(install=sys.argv[2])
        raise SystemExit(0)
    if len(sys.argv) == 3 and sys.argv[1] == "--remove-model":
        _components(remove=sys.argv[2])
        raise SystemExit(0)
    print(f"[voice-server] http://{HOST}:{PORT} refs={_available_refs()} whisper={WHISPER_MODEL}", flush=True)
    if os.environ.get("OPSDECK_VOICE_PREWARM", "1") != "0":
        if not _missing_stt():
            def _warm_whisper():
                try:
                    t0 = time.time()
                    _get_whisper()
                    print(f"[voice-server] Whisper ({WHISPER_MODEL}) pre-warmed in {time.time() - t0:.2f}s", flush=True)
                except Exception as e:
                    print(f"[voice-server] Whisper pre-warm skipped: {e}", flush=True)
            threading.Thread(target=_warm_whisper, daemon=True).start()
        if _has_module("f5_tts") and _available_refs():
            def _warm_f5():
                try:
                    t0 = time.time()
                    _get_f5()
                    print(f"[voice-server] F5-TTS pre-warmed in {time.time() - t0:.2f}s", flush=True)
                except Exception as e:
                    print(f"[voice-server] F5-TTS pre-warm skipped: {e}", flush=True)
            threading.Thread(target=_warm_f5, daemon=True).start()
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
