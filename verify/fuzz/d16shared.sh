#!/bin/bash
# D16 with one shared memcached (11211): Ruby stage uses namespace 'unlightr' so the keys do not collide
cd /tmp/fz/work; sed -i "s/:namespace => 'unlight'$/:namespace => 'unlightr'/" /tmp/fz/ruby/server/src/db_config.rb
export FZ_RSMC=11211 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
for s in ruby rust; do ./stack.sh down $s; done
./stack.sh up rust /tmp/fz/seed4.db >/dev/null; ./stack.sh up ruby /tmp/fz/seed4.db >/dev/null
for i in 1 2 3; do echo "== try $i"; python3 ttl_probe.py fz016$i 77$i 2>&1 | tail -2; done
for s in ruby rust; do ./stack.sh down $s; done
sed -i "s/:namespace => 'unlightr'$/:namespace => 'unlight'/" /tmp/fz/ruby/server/src/db_config.rb
