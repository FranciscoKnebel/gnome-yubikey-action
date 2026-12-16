import os
import socket
import sys
import time
import wave
from pathlib import Path

path = sys.argv[1]
with wave.open(sys.argv[2], "wb") as sound:
    sound.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
    sound.writeframes(b"\x64\x00" * 800)
try:
    os.unlink(path)
except FileNotFoundError:
    pass

server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
server.bind(path)
server.listen(5)
server.settimeout(8)
conn, _ = server.accept()
conn.sendall(b"U2F_1")
deadline = time.monotonic() + 5
while not (Path(path).parent / "conversions").exists():
    if time.monotonic() >= deadline:
        raise TimeoutError("conversion did not start")
    time.sleep(0.01)
conn.sendall(b"U2F_0GPG_1")
time.sleep(0.2)
conn.sendall(b"XX")
time.sleep(0.1)
conn.sendall(b"XXX")
time.sleep(0.2)
conn.close()
conn, _ = server.accept()
conn.sendall(b"MAC_1U2F_1")
conn.settimeout(8)
conn.recv(1)
conn.close()
server.close()
try:
    os.unlink(path)
except FileNotFoundError:
    pass
