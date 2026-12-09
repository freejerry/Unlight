#!/usr/bin/env python3
"""mcdiff.py A B: compare two mcdump.py files key by key (missing keys, flags, bytes)."""
import sys

def load(p):
    d = {}
    for line in open(p):
        k, f, h = line.rstrip('\n').split('\t')
        # PERCENT_CASH is "percent_cash_" + the source directory with '/' as '_' (a path of the stage)
        if k.startswith('percent_cash_'):
            k = 'percent_cash_<dir>'
        d[k] = (f, h)
    return d

a, b = load(sys.argv[1]), load(sys.argv[2])
same = 0
for k in sorted(set(a) | set(b)):
    if k not in a:
        print('only rust:', k)
    elif k not in b:
        print('only ruby:', k)
    elif a[k] != b[k]:
        print('DIFF', k)
        print('  ruby', a[k][0], a[k][1][:400])
        print('  rust', b[k][0], b[k][1][:400])
    else:
        same += 1
print('same items:', same)
