# For each n526f_t trial: did the server make any syscall (light strace) between cont1 and stop2?
import sys, re, ast
st = sys.argv[1]; tr = sys.argv[2]
times = []
for l in open(st):
    m = re.match(r'^\d+ (\d+)\.(\d+) (\w+)\(', l)
    if m and m.group(3) in ('recvmsg', 'recvfrom', 'sendto'): times.append(int(m.group(1)) * 1000000 + int(m.group(2)))
times.sort()
import bisect
for l in open(tr):
    if not l.startswith('TRIAL'): continue
    ev = ast.literal_eval(re.search(r"events\(rt,mono\) (\{.*?\}) X_rx", l).group(1))
    c1, s2, c2 = ev['cont1'][0], ev['stop2'][0], ev['cont2'][0]
    i = bisect.bisect_left(times, c1); first = times[i] if i < len(times) else None
    ran = first is not None and first < s2
    print(l.split(' ports')[0], '| server ran between cont1 and stop2:', ran, '| first syscall after cont1: %+d us vs stop2' % ((first - s2) if first else 0))
