#!/bin/bash
# probe.sh: fresh dr (Ruby) / dx (Rust) stages with the fixture, then the Lobby login replies of both side by side.
cd /tmp/accept; P=/home/user/Unlight/server-rs/target/release/unlight-probe
for side in "ruby dr 7600 4461 4462" "rust dx 7800 4463 4464"; do set -- $side
  [ $1 = ruby ] && M=ruby || M=rust
  MODE=$M ./full-stage.sh $2 $3 $4 $5 "--playtest-user dk --playtest-first-quest" > d22/$1-stage.log 2>&1
  BAD=1 d22/fixture.sh /tmp/accept/$2/app/server/data/game_dev2.db dk
  PROBE_RAW=1 timeout 120 $P --auth 127.0.0.1:$((12001+$3)) --data 127.0.0.1:$((12003+$3)) --user dk --pass playpass1 --wait 4 > d22/$1-probe.txt 2>&1
done
for s in ruby rust; do grep -B1 "# raw" d22/$s-probe.txt | grep -v "^--" > d22/$s-praw.txt; done; diff d22/ruby-probe.txt d22/rust-probe.txt | cut -c1-400
