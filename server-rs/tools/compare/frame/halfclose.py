#!/usr/bin/env python3
"""halfclose.py PORT N [GAP]: N cs_keep_alive frames in one write to an Auth server, then shutdown(SHUT_WR) after
GAP seconds (default 0); prints how many sc_keep_alive replies arrive (D29: EventMachine writes at most 16 pages per
reactor turn and the read that finds EOF closes the connection, dropping the rest)."""
import socket, sys, time
port, n = int(sys.argv[1]), int(sys.argv[2]); gap = float(sys.argv[3]) if len(sys.argv) > 3 else 0
s = socket.create_connection(("127.0.0.1", port))
s.sendall((b"\x00\x02\x00\x06\n") * n)
if gap: time.sleep(gap)
s.shutdown(socket.SHUT_WR)
got = b""; s.settimeout(3)
try:
    while True:
        d = s.recv(65536)
        if not d: break
        got += d
except socket.timeout: pass
print(n, gap, len(got) // 7)
