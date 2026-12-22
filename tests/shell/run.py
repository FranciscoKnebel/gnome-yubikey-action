import os
import subprocess
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[2]
package = root / "dist" / "gnome-yubikey-action@franciscoknebel.com.shell-extension.zip"
# Keep the nested Shell off the user's bus, detector socket, display and settings.
with tempfile.TemporaryDirectory(prefix="yubikey-shell-") as home:
    runtime = Path(home) / "run"
    runtime.mkdir(mode=0o700)
    env = {
        "HOME": home,
        "USER": os.environ["USER"],
        "PATH": os.environ["PATH"],
        "LANG": "C.UTF-8",
        "XDG_RUNTIME_DIR": str(runtime),
        "XDG_CURRENT_DESKTOP": "GNOME",
        "XDG_SESSION_TYPE": "wayland",
        "GSETTINGS_BACKEND": "keyfile",
        "GIO_USE_VFS": "local",
        "NO_AT_BRIDGE": "1",
        "LIBGL_ALWAYS_SOFTWARE": "1",
    }
    result = subprocess.run(
        ["timeout", "-k", "3", "45", "dbus-run-session", "--",
         "gnome-shell-test-tool", "--headless", "--disable-animations",
         "--extension", package, root / "tests/shell/alerts.js"],
        env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    if result.returncode or "Shell integration test passed" not in result.stdout:
        print(result.stdout)
        raise SystemExit(result.returncode or 1)
    print("Shell integration test passed")
