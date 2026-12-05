#!/bin/bash
# bufseed.sh CLK "id:value:turn:limit_offset_s ..." [read]: writes the boss buffs of profound 990 into both caches
# (Ruby Dalli Marshal hash with Time limits, Rust JSON with microsecond limits); "read" prints both instead.
CLK=$1; SPEC=$2; RP=$(grep -o "MEMCACHE_CONFIG = .127.0.0.1:[0-9]*" /tmp/accept/cr/app/server/src/db_config.rb | cut -d: -f2)
if [ "$3" = read ]; then
  (cd /tmp/accept/cr/app/server && BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile bundle exec ruby -e 'require "dalli"; c=Dalli::Client.new("127.0.0.1:'$RP'", namespace: "legacy-server"); b=c.get("prf_990_buffs"); p(b && b.map{|k,v| [k,v[:value],v[:turn],v[:limit] && v[:limit].to_r.to_s]})' 2>&1 | tail -1)
  python3 -c "
import socket;s=socket.create_connection(('127.0.0.1',19911));s.send(b'get unlight:prf_990_buffs\r\n');print(s.recv(4000).decode())" | head -2 | tail -1
  exit
fi
(cd /tmp/accept/cr/app/server && BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile bundle exec ruby -e '
require "dalli"; c=Dalli::Client.new("127.0.0.1:'$RP'", namespace: "legacy-server"); h={}
ARGV[1].split.each{|x| i,v,t,o=x.split(":"); h[i.to_i]={:value=>v.to_i,:turn=>t.to_i,:limit=>Time.at(Rational(ARGV[0].to_i)+Rational(o)).utc}}
c.set("prf_990_buffs",h,10800)' $CLK "$SPEC")
python3 - $CLK "$SPEC" <<'P'
import json,socket,sys
from fractions import Fraction
clk=int(sys.argv[1]); a=[]
for x in sys.argv[2].split():
    i,v,t,o=x.split(":"); a.append({"id":int(i),"value":int(v),"turn":int(t),"limit":int((clk+Fraction(o))*1000000)})
b=json.dumps(a,separators=(',',':')).encode()
s=socket.create_connection(('127.0.0.1',19911)); s.send(b'set unlight:prf_990_buffs 0 10800 %d\r\n'%len(b)+b+b'\r\n'); print('rust', s.recv(100))
P
