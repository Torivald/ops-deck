"""Offline release check. Run with the private interpreter from the final package."""
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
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

print("OK: isolated Python 3.12, STT/Edge-TTS imports, WAV decode, health, components & F5 helper")
