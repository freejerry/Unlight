"""mcprobe.py BASE MCPORT USER SCRIPT: one Lobby connection; SCRIPT is a comma list of steps run in order:
c = send cs_event_serial_code (a raw CACHE.get in the original) and print the reply names, k = stop memcached on MCPORT,
s = start it again, wN = sleep N tenths of a second."""
import sys, time, subprocess
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, port, user, script = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4]
uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
c, slog, ok = service_login('127.0.0.1', base, 'lobby', uid, key)
c.barrier()
out = []
for st in script.split(','):
    if st == 'c':
        c.send_named('cs_event_serial_code', 'ABCDEFGH', 'x')
        msgs, ok = c.barrier()
        out.append('+'.join(x[0] if isinstance(x[0], str) else str(decode_reply('lobby', x[0], x[1])[0]) for x in msgs) or '-')
    elif st == 'k':
        subprocess.run(['pkill', '-f', 'memcached .*-p %d( |$)' % port])
        while subprocess.run(['pgrep', '-f', 'memcached .*-p %d( |$)' % port], capture_output=True).returncode == 0:
            time.sleep(0.02)
    elif st == 's':
        for _ in range(100):
            subprocess.run(['memcached', '-u', 'root', '-p', str(port), '-d']); time.sleep(0.05)
            if subprocess.run(['pgrep', '-f', 'memcached .*-p %d( |$)' % port], capture_output=True).returncode == 0:
                break
            time.sleep(0.05)
        else:
            out.append('START-FAILED')
    elif st.startswith('w'):
        time.sleep(int(st[1:]) / 10)
print(' '.join(out))
c.close(); ac.close()
