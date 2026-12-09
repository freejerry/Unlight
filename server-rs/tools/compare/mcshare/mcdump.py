#!/usr/bin/env python3
"""mcdump.py PORT NS: every item of the memcached on PORT under namespace NS, one line each:
key, flags, value hex (a Marshal dump for flag 1), sorted by key."""
import socket, sys, urllib.parse

def conn(port):
    return socket.create_connection(('127.0.0.1', int(port)))

def read_until(s, end):
    buf = b''
    while not buf.endswith(end):
        d = s.recv(1 << 20)
        if not d:
            break
        buf += d
    return buf

def keys(port):
    s = conn(port)
    s.send(b'lru_crawler metadump all\r\n')
    out = []
    for line in read_until(s, b'END\r\n').splitlines():
        if line.startswith(b'key='):
            out.append(urllib.parse.unquote_to_bytes(line.split(b' ')[0][4:].decode()))
    return out

def get(s, k):
    s.send(b'get ' + k + b'\r\n')
    head = b''
    while not head.endswith(b'\r\n'):
        head += s.recv(1)
    if head.startswith(b'END'):
        return None
    _, _, flags, n = head.split()
    n = int(n)
    body = b''
    while len(body) < n + 7:
        body += s.recv(n + 7 - len(body))
    return int(flags), body[:n]

def main():
    port, ns = sys.argv[1], sys.argv[2].encode() + b':'
    s = conn(port)
    for k in sorted(keys(port)):
        if not k.startswith(ns):
            continue
        v = get(s, k)
        if v:
            print('%s\t%d\t%s' % (k[len(ns):].decode('utf-8', 'backslashreplace'), v[0], v[1].hex()))

main()
