# Classify n526f_t trials with a strace of recvmsg/recvfrom/shutdown/close/accept4:
# KA_read_before_stop2 = the server's non-peek recvfrom on X returned before the client's stop2 (X's KA read in turn C-1),
# W_read_before_stop2 = same for W's first chunk.
import sys, re, ast, bisect, collections
st, tr = sys.argv[1], sys.argv[2]
port_fd = {}; reads = collections.defaultdict(list)
for l in open(st):
    m = re.match(r'^\d+ (\d+)\.(\d+) (.*)$', l.rstrip())
    if not m: continue
    t = int(m.group(1)) * 1000000 + int(m.group(2)); r = m.group(3)
    a = re.search(r'accept4\(.*htons\((\d+)\).*= (\d+)$', r)
    if a: port_fd[int(a.group(1))] = (int(a.group(2)), t); continue
    b = re.match(r'recvfrom\((\d+), .*?, (\d+), (\w+),.*= (\d+)$', r)
    if b and 'PEEK' not in b.group(3): reads[int(b.group(1))].append((t, int(b.group(4))))
cnt = collections.Counter(); rows = []
for l in open(tr):
    if not l.startswith('TRIAL'): continue
    ev = ast.literal_eval(re.search(r"events\(rt,mono\) (\{.*?\}) X_rx", l).group(1))
    ports = ast.literal_eval(re.search(r'ports (\{.*?\})', l).group(1))
    c1, s2, c2 = ev['cont1'][0], ev['stop2'][0], ev['cont2'][0]
    def first_read(k):
        fd, acc = port_fd[ports[k]]
        for t, n in reads[fd]:
            if t >= c1 and t > acc: return t, n
        return None, None
    xt, xn = first_read('X'); wt, wn = first_read('W'); yt, yn = first_read('Y')
    res = re.match(r'TRIAL (\d+) db (\w+) ka (\w+) fav (\w+)', l).groups()
    ka_c1 = xt is not None and xt < s2; w_c1 = wt is not None and wt < s2
    key = f'ka={res[2]} fav={res[3]} db={res[1]} | X_first_read_before_stop2={ka_c1} (bytes {xn}) W_first_read_before_stop2={w_c1}'
    cnt[key] += 1
    rows.append(f'TRIAL {res[0]} {key} | X_read {xt - s2 if xt else None:+} us W_read {wt - s2 if wt else None:+} us Y_read {yt - c2 if yt else None:+} us (vs stop2/stop2/cont2)')
print('\n'.join(rows)); print()
for k, v in sorted(cnt.items(), key=lambda x: -x[1]): print(v, k)
