#!/bin/bash
# fltrace.sh: commands the Rust services received since the Flash session started (names).
s=$(cat /tmp/accept/cov/fl/trace-start); python3 - $s <<'PY'
import json,sys
cj=json.load(open('/home/user/Unlight/server-rs/protocol/commands.json'))
m={'AuthServer':'Auth','LobbyServer':'Lobby','DataServer':'Data','QuestServer':'Quest','GameServer':'Game','MatchServer':'Match','ChatServer':'Chat','WatchServer':'Watch','RaidServer':'Raid','RaidDataServer':'RaidData','RaidChatServer':'RaidChat','RaidRankServer':'RaidRank','GlobalChatServer':'GlobalChat'}
lines=open('/tmp/accept/cov/probe-trace.txt').read().splitlines()[int(sys.argv[1]):]
lines+=open('/tmp/accept/cov/flash-trace.txt').read().splitlines() if __import__('os').path.exists('/tmp/accept/cov/flash-trace.txt') else []
out=[]
for l in lines:
    p=l.split()
    if len(p)<2 or p[0] not in m or not p[1].isdigit() or int(p[1])>=len(cj[m[p[0]]]['receive']): continue
    out.append(m[p[0]]+':'+cj[m[p[0]]]['receive'][int(p[1])]['name'])
import collections
print(' '.join(f"{k}x{v}" for k,v in collections.Counter(out).items()))
PY
