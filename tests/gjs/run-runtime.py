import os
import subprocess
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
    unrelated = cache / "other.wav"
    unrelated.write_bytes(b"unrelated")
    result = subprocess.run(["gjs", "-m", "tests/gjs/runtime-smoke.js"], env=env, timeout=20)
    if result.returncode == 0:
        assert len(list(cache.glob("old-*.wav"))) == 15, "cache retention failed"
        assert unrelated.read_bytes() == b"unrelated"
        assert not list(cache.glob("*.tmp.wav")), "temporary WAV leaked"
    raise SystemExit(result.returncode)
