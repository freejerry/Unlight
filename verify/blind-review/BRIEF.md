# Blind review brief (read fully before starting)

Repo: /home/user/Unlight (branch rust-backend, already checked out). Ruby original: app/server/ (entry src/*.rb, src/controller, src/model, src/rule, src/protocol, src/constants, script/). Rust rewrite: server-rs/crates/ (unlight-server/src/{services,db,rule,...}, unlight-protocol, unlight-srp) plus generated inputs server-rs/protocol/*.json.

Goal: independently find every BEHAVIOUR DIFFERENCE between the Ruby original and the Rust port within your scope. The rule for the port is: Rust must reproduce Ruby exactly, INCLUDING Ruby bugs, crashes, quirks. A Rust "fix" of a Ruby bug is a difference. You only report; never modify any file in the repo. Do not run git commands that change state.

## Blindness rules (strict)
- Do NOT read: server-rs/tools/compare/**, server-rs/tools/legacy/**, server-rs/fixtures/**, any tests/ directory, server-rs/**/*.md, any README, docs/**, bin/unlight-probe.rs, bin/quest-sim.rs, git log / commit messages, /tmp/claude/memory/**. They contain the rewriter's own conclusions.
- Ignore any code comment in Rust that claims something "matches Ruby", "verified", "compared", etc. Judge only from code.
- You MAY read server-rs/tools/dump_*.rb and gen_feat_table.py and unlight-protocol/build.rs as product code: the JSON files they produce are compiled into the server, so a dumper that drops or distorts information is itself a difference worth reporting.

## What to compare (per Ruby method)
Branch conditions and their order; comparison operators (< vs <=); integer vs float arithmetic, Ruby Integer `/` and `%` floor toward -inf (Rust truncates toward 0 for negatives!), `to_i` truncation, `round` (Ruby rounds half away from zero), Float formatting in strings (Ruby `1.0.to_s` = "1.0"); nil handling (`nil.to_i`=0, `||` defaults, `&.`, methods on nil raising NoMethodError -> what happens to the request/connection); empty-collection behaviour (`first`, `max`, `sample` on empty); sorting stability and keys; rand / shuffle / sample call order and count (RNG stream consumption); exception paths and rescue scope; DB writes: which columns, order of saves, transactions, Sequel `save_changes` vs `save`, `update`, cached associations; caching (memcached/Sequel caching plugin) TTLs and keys; timers and EventMachine tick ordering; string building and packet field order; default values; time zone / Time.now arithmetic; constants values; validation guards; what is sent to the client and in which order; side effects like achievement checks, logs, notices.

## Method
1. Build a coverage list: every `def` in your Ruby scope (grep -n 'def ') -> the Rust function(s) implementing it (file:line) or "NOT FOUND". Use grep across server-rs/crates to locate ports (names may differ; search for distinctive constants, strings, command names, column names).
2. Read Ruby and Rust side by side for each and record differences.
3. Re-verify every candidate difference by rereading both sides (and callers, if the difference may be unreachable) before reporting. Classify: CONFIRMED (sure it's a behaviour difference), LIKELY, or UNREACHABLE (difference exists but cannot be triggered; explain).
4. Things NOT found in Rust: decide whether they are reachable from the 13 servers / operator scripts. Unreachable dead code is fine, but say so.

## Output
Write your report to the file path given in your task (markdown) with sections:
- Scope and coverage table: Ruby file:def -> Rust file:line | status (same / DIFF / not found / dead).
- Findings: numbered, each with severity (high = wrong game state/DB/packet in normal play; medium = edge case; low = cosmetic/log), Ruby file:line, Rust file:line, quoted minimal code from both, concrete triggering scenario, and confidence.
- Coverage stats: N defs in scope, N reviewed, N not found.
Then return a short summary (findings count by severity, top 5 one-liners, coverage %) as your final answer. Be thorough rather than fast; the user wants 100% coverage.
