#!/bin/bash
# tj.sh NAME: the round-10 time-boundary run (libfaketime offset file shared by all servers)
echo +0 > /tmp/fz/ft.off
export FZ_FAKETIME=/tmp/fz/ft.off FZ_TIMEFILE=/tmp/fz/ft.off FZ_TIMETARGETS=1798729140,1798729200,1798761600,1798988400,1799020800,1801407600,1803826800,1803859200,1814367600,1835362800 FZ_TIME_LEAD=20
cd /tmp/fz/work; ./run.sh $1 /tmp/fz/seed4.db --seed 101 --players 0-39 --steps 60 --services lobby,data,quest,auth --exclude cs_draw_lot,cs_clamps_click
