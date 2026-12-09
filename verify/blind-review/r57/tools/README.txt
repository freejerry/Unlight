Net probes for N56-1, N54-3 (Match) and the N52-1 remainder, runnable against the Rust server alone.

Needs: python3 (stdlib only), sqlite3 CLI, memcached, a built unlight-server (any commit), Linux.
Optional for timing captures: strace >= 5.3 (for --seccomp-bpf).

Quick run (Rust only):
  ./run_rust.sh /path/to/unlight-server [workdir]
It unpacks mbase.db.gz (a Ruby-built DB with players 11 'alice' / 12 'bob', avatars 1 Alice / 2 Bob, and a
channel row) to workdir/rs_m.db, sets channels.port=23522 (the Match port that the Match service reads), starts
memcached on 11269 (UNLIGHT_MEMCACHE), Lobby on 23512 and Match on 23522, runs the probes, stops everything.
Ports are hard-coded in run_rust.sh only; every probe takes the port as its first argument.

Probes (all print one tally line; Ruby reference results are in the comments of run_rust.sh):
  wself.py  PORT TRIALS NKA D_MS fin|logout pre|post   N56-1: X half-closes (fin) in the turn after W's broadcasts.
            Expected (EM): '6 9 EOF' for fin, '6 9 4 EOF' for logout.
  wpush.py  PORT TRIALS NKA D_MS                        N54-3: W creates/exits a room with NKA keep-alives between
            (a long turn), Y logs in as X's user D_MS later. Expected (EM): '6 9 4 EOF' (Y's pushout 4 reaches X).
  wprobe.py / wprobe_t.py PORT TRIALS NKA D_MS [stop]   same as wpush with per-message receive times; wprobe_t
            prints realtime (time.time_ns, same clock as strace -ttt) and CLOCK_MONOTONIC stamps of W's and Y's
            sends and the local ports, and with a 5th argument stops at the first trial without the 4.
  n526f.py  PORT DB TRIALS SERVER_PID LOAD D_MS backlog|ctl frz
            N52-1/N52-6 (Lobby): SIGSTOPs the server, queues X's keep-alive and W's LOAD frames, SIGCONTs for D_MS,
            SIGSTOPs again while Y logs in as X's user and X changes its favourite chara, then SIGCONT.
            Expected (EM, in regime): db_applied, X_ka_reply and X_fav_reply all = TRIALS.
            The regime needs the server to start W's turn within D_MS; Rust is run at D_MS=1, Ruby at 20.
  n526f_t.py same arguments; per-trial stamps (realtime and monotonic) of every client action, X's received
            messages with times, local ports. Env NOSTOP=1 runs all trials; STOPSIG=1 stops at a trial that
            keeps the keep-alive reply but loses the favourite reply, or loses the DB write.
Analysis helpers:
  stparse.py STRACE FROM_US TO_US W=fd,X=fd,Y=fd [RT_MINUS_MONO_US]
            lists the server's syscalls on those fds in the window; recvmsg(MSG_PEEK) lines carry the kernel
            receive stamp (SO_TIMESTAMPNS cmsg) that the Rust server reads itself; with the offset it prints
            monotonic times too (offset = W_send_rt - W_send_mono from the probe line). fds: grep the probe's
            local ports in the strace accept4 lines.
  n526_regime.py / n526_regime2.py STRACE N526F_T_OUTPUT
            classify each n526f_t trial by whether the server ran (regime) between SIGCONT and the second
            SIGSTOP. (regime2's read matching by fd can pick a later trial's read when the fd number is reused,
            and misses reads not done with recvfrom; use it as a hint only.)
Timing capture used for timing-*.txt:
  strace -f -ttt -s 0 -e trace=epoll_wait,epoll_pwait,recvfrom,read,write,writev,sendto,sendmsg,recvmsg,accept4,shutdown,close -p PID -o FILE
  (full trace; slows the server ~4x, so wprobe_t needs D_MS around 30 to land in the failing window), or
  strace --seccomp-bpf -f -ttt -e trace=recvmsg,recvfrom,shutdown,close,accept4 -p PID -o FILE  (light).
