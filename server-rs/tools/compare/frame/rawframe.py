#!/usr/bin/env python3
"""rawframe.py RUBYPORT RUSTPORT: odd client framing sent unencrypted to an Auth server (Ruby and Rust side by side).
Each case is a list of writes (bytes, or a float = pause in seconds); after the last write the replies are read for
WAIT seconds. Prints per case whether the raw reply streams and the closed state are equal.
Auth receive commands: 0 register .. 6 cs_keep_alive .. 9 cs_update_tuto_play (10 commands)."""
import socket, sys, time, os
WAIT = float(os.environ.get("WAIT", "1.5"))

def fr(cmd, body=b"", ln=None, tail=b"\n"):
    p = cmd.to_bytes(2, "big") + body
    return (len(p) if ln is None else ln).to_bytes(2, "big") + p + tail

KA = fr(6)
cases = {
    "ka": [KA],
    "ka3_one_write": [KA * 3],
    "split_2_1": [KA[:2], 0.3, KA[2:]],
    "split_len": [KA[:1], 0.3, KA[1:]],
    "no_newline_then_ka": [fr(6, tail=b"x") + KA],
    "len0_then_ka": [b"\x00\x00" + KA],
    "len0_alone_then_ka": [b"\x00\x00", 0.3, KA],
    "short_len_byte": [KA + b"\x00"],
    "trailing_garbage": [KA + b"abc"],
    "invalid_cmd_x5_then_ka": [fr(200) * 5 + KA],
    "invalid_cmd_x5_sep": [fr(200), 0.2, fr(200), 0.2, fr(200), 0.2, fr(200), 0.2, fr(200), 0.2, KA],
    "cmd_eq_count": [fr(10) + KA],
    "cmd_65535": [fr(65535) + KA],
    "huge_body_one_frame": [fr(6, b"z" * 20000)],
    "huge_body_then_ka": [fr(6, b"z" * 20000) + KA],
    "big_15000": [fr(6, b"z" * 15000) + KA],
    "len_bigger_than_data": [b"\xff\xff" + KA],
    "ka_body_extra": [fr(6, b"extra")],
    "many_ka_100": [KA * 100],
    "ka_x4000_burst": [KA * 4000],
    "keepalive_then_bad_lengths": [KA + b"\x00\x05\x00\x06\n" + KA],
    "auth_start_short": [fr(1, b"\x00") + KA],
    "register_empty": [fr(0) + KA],
    # last: a one-byte payload gives Ruby a nil command number and ends the reactor (whole stage goes down)
    "len1_then_ka": [b"\x00\x01\x00\n" + KA],
}

def run(port, writes):
    s = socket.create_connection(("127.0.0.1", port)); s.settimeout(0.2)
    got = b""; closed = False
    def drain(t):
        nonlocal got, closed
        end = time.time() + t
        while time.time() < end and not closed:
            try:
                d = s.recv(65536)
                if not d: closed = True
                got += d
            except socket.timeout: pass
            except OSError: closed = True
    for w in writes:
        if isinstance(w, float): drain(w)
        else:
            try: s.sendall(w)
            except OSError: closed = True
    drain(WAIT)
    s.close()
    return got, closed

only = sys.argv[3:]
bad = 0
for name, writes in cases.items():
    if only and name not in only: continue
    a = run(int(sys.argv[1]), writes); b = run(int(sys.argv[2]), writes)
    same = a == b
    bad += not same
    print(f"{name}: {'same' if same else 'DIFF'} ruby {len(a[0])}B closed={a[1]} rust {len(b[0])}B closed={b[1]}" + ("" if same else f"\n  ruby {a[0][:80]!r}\n  rust {b[0][:80]!r}"), flush=True)
print(f"bad {bad}")
