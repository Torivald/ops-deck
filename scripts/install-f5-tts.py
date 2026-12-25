"""Manage the optional isolated F5-TTS environment (~/.ops-deck/voice/f5-venv).
Runs under the bundled Ops Deck Python interpreter (-I -B -X utf8) with no system Python required.
"""
import io
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import urllib.request
import zipfile

RUNTIME = Path(__file__).resolve().parent
VOICE_HOME = Path.home() / ".ops-deck" / "voice"
F5_VENV = VOICE_HOME / "f5-venv"
F5_MARKER = F5_VENV / "opsdeck-f5.json"
UV_BIN_DIR = VOICE_HOME / "bin"
UV_PYTHON_DIR = VOICE_HOME / "python"
REFS_DIR = Path(os.environ.get("OPSDECK_VOICE_REFS", str(VOICE_HOME / "refs")))
TORCH_CUDA_INDEX = os.environ.get("OPSDECK_TORCH_CUDA_INDEX", "https://download.pytorch.org/whl/cu126")
TORCH_CPU_INDEX = os.environ.get("OPSDECK_TORCH_CPU_INDEX", "https://download.pytorch.org/whl/cpu")


def emit_stage(step, label, pct=None):
    payload = {"step": step, "label": label}
    if pct is not None:
        payload["pct"] = pct
    print("STAGE " + json.dumps(payload, ensure_ascii=False), file=sys.stderr, flush=True)


def venv_python():
    if sys.platform == "win32":
        return F5_VENV / "Scripts" / "python.exe"
    return F5_VENV / "bin" / "python"


def available_refs():
    found = set()
    for d in (REFS_DIR, RUNTIME / "refs", RUNTIME / "voice-refs"):
        if not d.is_dir():
            continue
        for p in d.glob("*.wav"):
            if (d / f"{p.stem}.txt").is_file():
                found.add(p.stem)
    return sorted(found)


def detect_gpu():
    smi = shutil.which("nvidia-smi")
    if not smi and sys.platform == "win32":
        candidate = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "nvidia-smi.exe"
        if candidate.is_file():
            smi = str(candidate)
    if not smi:
        return {"available": False, "name": ""}
    try:
        r = subprocess.run(
            [smi, "--query-gpu=name,memory.total", "--format=csv,noheader"],
            capture_output=True, text=True, timeout=5,
        )
        if r.returncode == 0 and r.stdout.strip():
            return {"available": True, "name": r.stdout.strip().splitlines()[0].strip()}
    except Exception:
        pass
    return {"available": False, "name": ""}


def read_status():
    py = venv_python()
    marker = {}
    if F5_MARKER.is_file():
        try:
            marker = json.loads(F5_MARKER.read_text(encoding="utf-8"))
        except Exception:
            marker = {}
    installed = bool(marker.get("ok")) and py.is_file()
    return {
        "installed": installed,
        "mode": marker.get("mode", "") if installed else "",
        "cuda": bool(marker.get("cuda")) if installed else False,
        "torch": marker.get("torch", "") if installed else "",
        "f5": marker.get("f5", "") if installed else "",
        "python": str(py) if installed else "",
        "venv": str(F5_VENV),
        "gpu": detect_gpu(),
        "refs": available_refs(),
        "refs_dir": str(REFS_DIR),
    }


def ensure_uv():
    existing = shutil.which("uv")
    if existing:
        return existing
    local_uv = UV_BIN_DIR / ("uv.exe" if sys.platform == "win32" else "uv")
    if local_uv.is_file():
        return str(local_uv)
    emit_stage("uv", "Скачиваю менеджер пакетов uv…", 5)
    UV_BIN_DIR.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen("https://pypi.org/pypi/uv/json", timeout=30) as resp:
        meta = json.loads(resp.read().decode("utf-8"))
    if sys.platform == "win32":
        want = "win_amd64.whl"
    elif sys.platform == "linux":
        want = "manylinux_2_17_x86_64.whl"
    else:
        raise RuntimeError(f"Unsupported platform for uv bootstrap: {sys.platform}")
    url = ""
    for item in meta.get("urls", []):
        fn = item.get("filename", "")
        if fn.endswith(want) or (sys.platform == "linux" and "manylinux_2_17_x86_64" in fn and fn.endswith(".whl")):
            url = item["url"]
            break
    if not url:
        raise RuntimeError("Не удалось найти бинарный пакет uv на PyPI")
    with urllib.request.urlopen(url, timeout=120) as resp:
        raw = resp.read()
    target_name = "uv.exe" if sys.platform == "win32" else "uv"
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        member = next((n for n in zf.namelist() if n.endswith("/scripts/" + target_name)), None)
        if not member:
            raise RuntimeError("В пакете uv не найден исполняемый файл")
        local_uv.write_bytes(zf.read(member))
    if sys.platform != "win32":
        local_uv.chmod(local_uv.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return str(local_uv)


def run_step(cmd, env):
    p = subprocess.run(cmd, env=env, capture_output=True, text=True)
    if p.returncode != 0:
        tail = (p.stderr or p.stdout or "").strip().splitlines()
        msg = tail[-1] if tail else f"exit code {p.returncode}"
        raise RuntimeError(msg[:280])


def install_f5(mode="auto"):
    if mode not in ("auto", "cuda", "cpu"):
        raise ValueError("mode must be auto, cuda or cpu")
    gpu = detect_gpu()
    use_cuda = gpu["available"] if mode == "auto" else (mode == "cuda")
    actual_mode = "cuda" if use_cuda else "cpu"

    uv = ensure_uv()
    VOICE_HOME.mkdir(parents=True, exist_ok=True)
    UV_PYTHON_DIR.mkdir(parents=True, exist_ok=True)
    env = {
        **os.environ,
        "UV_PYTHON_INSTALL_DIR": str(UV_PYTHON_DIR),
        "UV_PYTHON_BIN_DIR": str(UV_BIN_DIR),
        "UV_NO_PROGRESS": "1",
        "PYTHONUTF8": "1",
    }

    emit_stage("venv", "Создаю изолированное окружение Python 3.12…", 15)
    if F5_MARKER.is_file():
        try:
            F5_MARKER.unlink()
        except OSError:
            pass
    run_step([uv, "venv", "--python", "3.12", "--clear", str(F5_VENV)], env)
    py = venv_python()
    if not py.is_file():
        raise RuntimeError("Не удалось создать Python venv для F5-TTS")

    index_url = TORCH_CUDA_INDEX if use_cuda else TORCH_CPU_INDEX
    emit_stage(
        "torch",
        "Устанавливаю PyTorch (" + ("CUDA для GPU" if use_cuda else "CPU") + ")…",
        35,
    )
    run_step([
        uv, "pip", "install",
        "--python", str(py),
        "--index-url", index_url,
        "torch", "torchaudio",
    ], env)

    emit_stage("f5", "Устанавливаю F5-TTS, faster-whisper и edge-tts…", 70)
    run_step([
        uv, "pip", "install",
        "--python", str(py),
        "f5-tts", "faster-whisper", "soundfile", "edge-tts", "numpy",
    ], env)

    emit_stage("verify", "Проверяю установленное окружение F5-TTS…", 92)
    probe = subprocess.run(
        [
            str(py), "-c",
            "import json, torch, f5_tts, faster_whisper, soundfile, edge_tts, importlib.metadata as m; "
            "print(json.dumps({'torch': torch.__version__, 'cuda': bool(torch.cuda.is_available()), "
            "'f5': m.version('f5-tts')}))",
        ],
        capture_output=True, text=True, timeout=60,
    )
    if probe.returncode != 0:
        tail = (probe.stderr or probe.stdout or "").strip().splitlines()
        raise RuntimeError("Проверка F5-TTS не прошла: " + (tail[-1] if tail else str(probe.returncode)))
    info = json.loads(probe.stdout.strip().splitlines()[-1])
    F5_MARKER.write_text(
        json.dumps({"ok": True, "mode": actual_mode, **info}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    emit_stage("done", "F5-TTS установлен", 100)
    print(json.dumps(read_status(), ensure_ascii=False))


def remove_f5():
    target = F5_VENV.resolve()
    parent = VOICE_HOME.resolve()
    if not target.is_relative_to(parent) or target == parent:
        raise RuntimeError("Refusing to remove unexpected path")
    if target.exists():
        shutil.rmtree(target)
    print(json.dumps(read_status(), ensure_ascii=False))


def main():
    args = sys.argv[1:]
    if args == ["--status"]:
        print(json.dumps(read_status(), ensure_ascii=False))
        return 0
    if len(args) in (1, 2) and args[0] == "--install":
        mode = args[1] if len(args) == 2 else "auto"
        install_f5(mode)
        return 0
    if args == ["--remove"]:
        remove_f5()
        return 0
    print("Usage: install-f5-tts.py [--status | --install [auto|cuda|cpu] | --remove]", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
