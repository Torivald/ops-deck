"""Offline release check. Run with the private interpreter from the final package."""
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import types
import wave

base = Path(sys.executable).resolve().parent
root = base if sys.platform == "win32" else base.parent.parent
assert sys.flags.isolated and sys.flags.no_user_site
assert sys.platform != "win32" or sys.flags.no_site
assert all(Path(entry).resolve().is_relative_to(root) for entry in sys.path)

import importlib.util
assert importlib.util.find_spec("pip") is None

os.environ.update(OPSDECK_WHISPER_MODEL="small", HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")

import av
import ctranslate2
import edge_tts
import faster_whisper
import huggingface_hub
import numpy
import onnxruntime
import soundfile

for mod in (numpy, faster_whisper, soundfile, edge_tts, ctranslate2, onnxruntime, av, huggingface_hub):
    assert Path(mod.__file__).resolve().is_relative_to(root), f"{mod.__name__} loaded outside root: {mod.__file__}"

wav = io.BytesIO()
with wave.open(wav, "wb") as w:
    w.setparams((1, 2, 16000, 0, "NONE", "NONE"))
    w.writeframes(bytes(32000))
data, sr = soundfile.read(io.BytesIO(wav.getvalue()), dtype="float32")
assert sr == 16000 and isinstance(data, numpy.ndarray) and len(data) == 16000

server = runpy.run_path(str(root / "voice-server.py"))
assert server["BUNDLED"] and not server["_missing_stt"]()

# Check _patch_torchaudio_load reads WAV via soundfile even when TorchCodec is unavailable
_orig_torch = sys.modules.get("torch")
_orig_ta = sys.modules.get("torchaudio")
try:
    fake_torch = types.ModuleType("torch")
    fake_torch.from_numpy = lambda arr: arr
    fake_ta = types.ModuleType("torchaudio")

    def _broken_load(*_a, **_kw):
        raise RuntimeError("Could not load libtorchcodec")

    fake_ta.load = _broken_load
    sys.modules["torch"] = fake_torch
    sys.modules["torchaudio"] = fake_ta
    server["_patch_torchaudio_load"]()
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
        tf.write(wav.getvalue())
        tmp_wav = tf.name
    try:
        arr, sr_out = fake_ta.load(tmp_wav)
        assert sr_out == 16000 and arr.shape == (1, 16000), (sr_out, getattr(arr, "shape", None))
    finally:
        Path(tmp_wav).unlink(missing_ok=True)
finally:
    if _orig_torch is None:
        sys.modules.pop("torch", None)
    else:
        sys.modules["torch"] = _orig_torch
    if _orig_ta is None:
        sys.modules.pop("torchaudio", None)
    else:
        sys.modules["torchaudio"] = _orig_ta


class Probe:
    path = "/health"

    def _json(self, code, body):
        assert code == 200, (code, body)
        return body


health = server["Handler"].do_GET(Probe())
assert health["ok"] and health["edge_tts"] and health["faster_whisper"] and not health["stt_missing"]

# Check component CLI works cleanly offline
comp = subprocess.run(
    [sys.executable, "-I", "-B", "-X", "utf8", str(root / "voice-server.py"), "--components"],
    capture_output=True, text=True, check=True,
)
comp_data = json.loads(comp.stdout.strip())
assert comp_data["missing"] == [] and comp_data["edge"] is True
expected_refs = {"echidna", "makima", "pukey", "ram", "rem", "reze"}
assert expected_refs.issubset(set(comp_data.get("refs", []))), f"missing bundled voice refs: {comp_data.get('refs')}"

# Check F5-TTS helper script status command works offline
f5_script = root / "install-f5-tts.py"
assert f5_script.is_file(), "install-f5-tts.py missing from voice runtime"
f5 = subprocess.run(
    [sys.executable, "-I", "-B", "-X", "utf8", str(f5_script), "--status"],
    capture_output=True, text=True, check=True,
)
f5_data = json.loads(f5.stdout.strip())
assert "installed" in f5_data and "gpu" in f5_data
assert expected_refs.issubset(set(f5_data.get("refs", []))), f"F5 helper missing bundled refs: {f5_data.get('refs')}"

print("OK: isolated Python 3.12, STT/Edge-TTS imports, WAV decode, torchaudio patch, health, components & F5 helper")
