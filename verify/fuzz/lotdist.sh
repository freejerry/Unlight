#!/bin/bash
# lotdist.sh NAME: many cs_draw_lot draws per lot kind on ruby, rust and ruby2 (lot.db: fz0040-0045 hold 4000 tickets),
# then lotcmp.py compares the prize distributions
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s /tmp/fz/lot.db >/dev/null; done
for st in "ruby 13000" "rust 14000" "ruby2 15000"; do set -- $st
  python3 lotdist.py $2 fz0040 0 3000 $out/$1.k0.jsonl &
  python3 lotdist.py $2 fz0041 1 1300 $out/$1.k1.jsonl &
  python3 lotdist.py $2 fz0042 2 800 $out/$1.k2.jsonl &
done; wait
for s in ruby ruby2 rust; do ./stack.sh down $s; done
python3 lotcmp.py $out
