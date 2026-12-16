import os
import socket
import sys
import time

path = sys.argv[1]
try:
    os.unlink(path)
except FileNotFoundError:
    pass

server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
server.bind(path)
server.listen(5)
conn, _ = server.accept()
conn.sendall(b"U2F_1")
time.sleep(0.2)
conn.sendall(b"U2F_0GPG_1")
time.sleep(0.2)
conn.sendall(b"XX")
time.sleep(0.1)
conn.sendall(b"XXX")
time.sleep(0.2)
conn.close()
server.close()
try:
    os.unlink(path)
except FileNotFoundError:
    pass
