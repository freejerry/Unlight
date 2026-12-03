#!/usr/bin/env python3
"""raw-diff.py RUBY.txt RUST.txt ...: pair up the replies of two unlight-probe outputs made with PROBE_RAW=1.
Replies with equal decoded values must have equal raw bytes; prints the ones that do not, and a count."""
import re, sys
def load(path):
    out, cur = [], None
    for line in open(path, errors="replace"):
        line = line.rstrip("\n")
        if re.match(r"^[a-z]", line):
            cur = [line, None, []]
            if line != "sc_keep_alive": out.append(cur)
        elif line.startswith("  # raw") and cur: cur[1] = line
        elif line.startswith("  ") and cur: cur[2].append(line)
    return out
tot = same = val = rawonly = order = 0
for a_path, b_path in zip(sys.argv[1::2], sys.argv[2::2]):
    a, b = load(a_path), load(b_path)
    for x, y in zip(a, b):
        tot += 1
        if x[0] != y[0]: order += 1
        elif x[1] == y[1]: same += 1
        elif x[2] != y[2]: val += 1
        else: rawonly += 1; print("RAWONLY", a_path, x[0], x[1], y[1])
    if len(a) != len(b): print("count", a_path, len(a), len(b))
print(f"replies {tot}: byte-identical {same}, values differ {val}, other name at that position {order}, same values but other bytes {rawonly}")
