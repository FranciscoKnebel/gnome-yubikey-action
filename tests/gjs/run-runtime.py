import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

# GLib can cache XDG_CACHE_HOME before the JS module starts running.
with tempfile.TemporaryDirectory(prefix="yubikey-action-") as root:
    env = dict(
        os.environ, GSETTINGS_BACKEND="memory", XDG_CACHE_HOME=root, YUBIKEY_TEST_ROOT=root
    )
    cache = Path(root) / "gnome-yubikey-action" / "sound"
    cache.mkdir(parents=True)
    for i in range(20):
        (cache / f"old-{i:08x}-x5-123.000000-42.wav").write_bytes(b"old")
    env["YUBIKEY_TEST_OLD_ENTRIES"] = json.dumps(list(map(str, cache.glob("old-*.wav"))))
    unrelated = cache / "other.wav"
    unrelated.write_bytes(b"unrelated")
    # Keep the shared conversion pending across a stop and a disconnect.
    env["REAL_FFMPEG"] = shutil.which("ffmpeg") or "/usr/bin/ffmpeg"
    env["PATH"] = root + os.pathsep + env["PATH"]
    wrapper = Path(root) / "ffmpeg"
    wrapper.write_text("""#!/usr/bin/env python3
import os, sys, time
from pathlib import Path
root = Path(os.environ["YUBIKEY_TEST_ROOT"])
with (root / "conversions").open("a") as log:
    print("started", file=log)
deadline = time.monotonic() + 5
while not (root / "release").exists():
    if time.monotonic() >= deadline:
        raise TimeoutError("conversion was not released")
    time.sleep(0.01)
os.execv(os.environ["REAL_FFMPEG"], sys.argv)
""")
    wrapper.chmod(0o700)
    detector = [sys.executable, "tests/gjs/fake-detector.py",
                Path(root) / "detector.sock", Path(root) / "fixture.wav"]
    with subprocess.Popen(detector, env=env) as server:
        try:
            result = subprocess.run(["gjs", "-m", "tests/gjs/runtime-smoke.js"], env=env, timeout=20)
        finally:
            server.kill()
    if result.returncode == 0:
        assert (Path(root) / "conversions").read_text().splitlines() == ["started"]
        assert len(list(cache.glob("old-*.wav"))) == 15, "cache retention failed"
        assert unrelated.read_bytes() == b"unrelated"
        assert not list(cache.glob("*.tmp.wav")), "temporary WAV leaked"
    raise SystemExit(result.returncode)
