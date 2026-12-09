#!/bin/bash
# mrdbg.sh SNAP BASE STACK FIRST ROOMS K: restart one stack and run matchrace.py on it with debug output
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; ./stack.sh down $3; ./stack.sh up $3 $1 >/dev/null
MR_DEBUG=1 MR_BASES=$2,$2,$2 python3 matchrace.py $4 $5 $6 1 ${7:-1}
