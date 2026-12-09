#!/bin/bash
# share.sh MODE TAG PORTSUFFIX "probe flags" sends...: one cmd-cov case with Ruby (cr) and Rust (cx) on ONE memcached
# (the Ruby stage's, namespace legacy-server; restart Rust with rust-on-ruby-mc.sh first).
#   MODE bytes:      flush, Ruby alone, dump; flush, Rust alone, dump; diff the cached items key by key.
#   MODE ruby-first: flush, Ruby, then Rust reading what Ruby cached; MODE rust-first the other way round.
# Replies are compared with cmp.py and the databases with dbcmp.py, as in cmd-cov/run.sh.
H=$(cd $(dirname $0) && pwd); cd /tmp/accept/cov; P=/home/user/Unlight/server-rs/target/release/unlight-probe; U=${U:-cq}
MC=$(sed -n "s/.*MEMCACHE_CONFIG = '127.0.0.1:\([0-9]*\)'.*/\1/p" /tmp/accept/cr/app/server/src/db_config.rb)
flush() { python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$MC));s.send(b'flush_all\r\n');s.recv(10)"; }
mode=$1 tag=$2 port=$3 fl=$4; shift 4
side() { local sd=$1 a=$2 d=$3; shift 3
  PROBE_RAW=1 timeout ${TMO:-300} $P --auth 127.0.0.1:$a --data 127.0.0.1:$d $fl --user $U --pass ${PASS:-playpass1} --wait ${WAIT:-3} --pace ${PACE:-1} "$@" > out/$tag-$sd.txt 2>&1; }
ruby() { side ruby 20401 $((20400+port)) "$@"; }
rust() { side rust 20701 $((20700+port)) "$@"; }
mkdir -p out
case $mode in
  bytes) flush; ruby "$@"; python3 $H/mcdump.py $MC legacy-server > out/$tag-mc-ruby.tsv
         flush; rust "$@"; python3 $H/mcdump.py $MC legacy-server > out/$tag-mc-rust.tsv
         python3 $H/mcdiff.py out/$tag-mc-ruby.tsv out/$tag-mc-rust.tsv ;;
  ruby-first) flush; ruby "$@"; rust "$@" ;;
  rust-first) flush; rust "$@"; ruby "$@" ;;
esac
python3 /tmp/accept/cov/cmp.py out/$tag-ruby.txt out/$tag-rust.txt
python3 /tmp/accept/cov/dbcmp.py /tmp/accept/cr/app/server/data/game_dev2.db /tmp/accept/cx/app/server/data/game_dev2.db | grep -v "^same" | tail -${DBN:-30}
