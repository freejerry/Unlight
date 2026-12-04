#!/bin/bash
# both.sh WHO "cmd" ...: run the same Flash commands on the Rust and the Ruby session of WHO (cq or cq2) and wait for both.
W=$1; shift
case $W in cq) R=fl/rust; B=fl/ruby;; cq2) R=fl/rust2; B=fl/ruby2;; cq3) R=fl/rust3; B=fl/ruby3;; esac
cd /tmp/accept/cov
./fl.sh $R "$@" & ./fl.sh $B "$@" & wait
