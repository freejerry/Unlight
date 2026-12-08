# Round 3: operator scripts, start scripts, cache layer

Branch checked: working tree is on `rb`. Paths are relative to /home/user/Unlight; R = server-rs/crates/unlight-server/src.

Housekeeping note: while I was inspecting Dalli, `gem fetch dalli` saved `dalli-2.0.5.gem` into app/server/. I moved it at once to the scratchpad (scratchpad/review/r3gems/). The repo listing afterwards was clean (Gemfile Rakefile bin data db lib script src). Gem sources (dalli 2.0.5, sequel 4.49) and the sqlx-sqlite 0.8.6 source were unpacked only under the scratchpad.

Not re-reported because earlier rounds already cover them: r1 F16-F21 (reset_model F21 among them) and r2 N1-N7 (cpu_player cache with 2 or more CPUs, bp_ranking weapon id parse N4, Avatar validation, ranking sort stability N5, ...).

## (A) Coverage

### Operator scripts (app/server/script/*.rb) -> Rust (R/scripts.rs, R/bin/unlight-admin.rs)
| Ruby script | Rust | Status |
|---|---|---|
| extend_limit.rb (-n/-r/-j/-s options, prompts, yesterday, UPDATE when changed) | scripts.rs `extend` + `yesterday()`/`gets_chomp` (l.14) | same (except option parsing, S9) |
| extend_parts_limit.rb | scripts.rs `extend` (parts table) | same |
| extend_sale_limit.rb | scripts.rs `extend_sale` | same (count, ids, "size is" output) |
| delete_all_cpu_data.rb | scripts.rs:113 `delete_all_cpu_data` | DIFF S11 (no transaction) |
| debug_item_ins.rb | scripts.rs `debug_item_ins` (chunks of 501, transaction) | same |
| update_const_keys.rb | unlight-admin.rs (runs before the DB opens) + scripts.rs `update_const_keys` | same (DATA ends with "\n") |
| create_event_profound.rb | scripts.rs / unlight-admin dispatch | same |
| update_ranking.rb | R/db/ranking_update.rs (weekly_duel, estimation, total_event start_up_prf_all_dmg, total_ranking update/last) | same apart from known r2 N5 |
| event_ranking_reward.rb | scripts.rs (bails like Ruby) | same |
| ranking_event_reward.rb | scripts.rs `ranking_event_reward` (subquery SUM, local_to_utc 2016) | same; cache side effect S7 |
| bp_ranking_reward.rb | scripts.rs:400-500 (`border()` LIMIT, rewards, BP reset l.484/492) | DIFF S1 (+ known N4) |
| reset_model.rb | scripts.rs `reset_model` | same apart from known F21; S9 error type |
| backup_db.rb | scripts.rs:758 `backup_db` | FILE_LIST, order and rename same; DIFF S10 |
| import_csv_data.rb | scripts.rs:616 `import_csv_data` (singularize, print_file_list, select parsing l.681) | DIFF S8 (header split l.730-734) |
| check_combine_weapons_param.rb | none | dead: raises at the require on l.5 (missing file), so it cannot run in Ruby |
| delete_rental_card.rb | none | dead: raises at the require on l.4 |
| Perl_xinetd/* (flash policy) | R/bin/unlight-flashpolicy.rs | DIFF S12 (low) |

The model methods these scripts call (Avatar/Item/Part/Deck/ranking models) were checked inside the rows above: extend's SELECT id,col WHERE col > ? then UPDATE col,updated_at; Sequel `limit` String to_i/raise <1 -> Rust `border()` bail; Inflector singular rules -> Rust `singularize`.

### Start and stop scripts
| Ruby | Rust | Status |
|---|---|---|
| app/server/bin/{auth,lobby,data,game,quest,chat,match,watch,raid,raidchat,raiddata,raidrank,globalchat}server (Daemons.run, -p/-i args) | server-rs/bin/ulserver + bin/instances.txt; main.rs (`--service --db -p --bind --init-schema --user-limit -i`) | ports and -i match instances.txt; DIFF S3/S4 |
| restart_all.sh (13 stop, 13 start) | `ulserver all restart` (same 13, same order) | stop semantics differ, S3 |
| stop_all.sh (only 10 servers) | `ulserver all stop` (13) | DIFF S3 |
| src/*.rb entry (OptionParser, SV_PORT, SV_IP wget) | main.rs | S4 |

### Cache layer
- Dalli client (constants.rb CACHE, MEMCACHE_OPTIONS namespace 'unlight', MEMCACHE_SERVERS env) -> R/db/cache.rs (binary protocol, "unlight:" prefix, UNLIGHT_MEMCACHE env l.29, get l.197, set l.217, delete l.241, flush l.189). Behaviour diffs in S6.
- Every Ruby `CACHE.get/set/delete` call: 290 lines were listed (scratchpad r3gems/rbcache.txt) and mapped to 186 Rust call lines (r3gems/rscache.txt). Every Ruby key string has a matching Rust key, including the quirky ones: MatchLog `"#{uid}}"`, and `prf_#{nil}` -> "". TTLs match for all of them: DUEL_ABORT_PENALTY_TIME 600, DUEL_CNT_ABORT 3d, CNT_REC 7d, RADDER_LIST 8h, HELP 10d, WATCH/COMMAND 2h, PRF_RANKING 60, PRF_RANK_NOTICE 3d, RANK_CACHE 300, RANK_ARROW 1d, NOW_DMG 2h, COMMENT 10, QUEST_SEND_SAME_IP 8h, serial_error 2m/30m, update_*_inventory_info 1h, oa 300, channel_list_info 120, profound_max_ttl 30d, prf_level treasure 24h, get_friend_prf 24h, prf buffs `ttl.to_f*3600` truncated, and version keys, new_list, selectable, region, shop, quest_log, combine cond and restricrt with no TTL. The one exception is the key string in S5.
- Sequel `plugin :caching` (46 models) -> R/db/model_cache.rs. TTL 3600, or 1200 for CharaCardStory (l.77) and TotalCharaVoteRanking (l.60). ignore_exceptions is true for all except MatchLog (l.57). Key `Model:pk`. Invalidation on before_update/delete. `SELECT * ... WHERE id=? LIMIT 1`. Same, apart from S2 and S7.
- Restriction and color caches (weapon_card.rb:150-175, equip_card.rb:95-100, event_card.rb:97-104, chara_card.rb:219-226, ttl 0, no ignore) -> R/db/card_cache.rs: same. chara_card_deck.rb:374 passes an Integer color, so the result is always 0 in both.
- Dead or unreachable Ruby cache uses: `wc_mat_add_prm_` material_add_param_list (only caller combine_check has no callers), achi_end_at_list, playing_prf_hash (never set), CharaCardRequirement data_version (the request is not in the protocol; the method name is a typo), after_save invalidation on master models (servers never save them), Shop/QuestMap refresh_cache (no callers).

## (B) Findings

### S1 - bp_ranking_reward resets rows with NULL point (Ruby selects all rows) - low, CONFIRMED
- Ruby app/server/script/bp_ranking_reward.rb:102 `Avatar.filter{point != 1500}.filter(:server_type=>THIS_SERVER).all.each` and :112 `TotalDuelRanking.filter{point != 1500}.all.each`
- Rust R/scripts.rs:484 `"SELECT id FROM avatars WHERE ((point != 1500) AND (server_type = 0))"`, :492 `"... total_duel_rankings WHERE (point != 1500)"`
- In Sequel 4.49 a virtual-row block has no `!=` operator. `point != 1500` is Ruby `!(point == 1500)`, and `Expression#==` is `eql?`, so the result is the Ruby value `true`. `filter(true)` on SQLite gives `WHERE (1 AND (server_type = 0))`, so Ruby walks every avatar of the server and every total_duel_ranking row, setting point=1500. Rust's SQL leaves out rows whose `point` is NULL. Rows already at 1500 are a no-op in both, but Ruby also issues extra per-row saves.
- Scenario: an avatar or total_duel_rankings row has point NULL (column with no default, or set by hand). After the script, Ruby has 1500 and Rust keeps NULL. With all points non-NULL, the end state is the same.

### S2 - MatchLog model-cache lookup fails on non-UTF-8 match_name - medium, LIKELY
- Ruby: `MatchLog[id]` through the caching plugin. The sqlite adapter returns varchar as a raw String, so any bytes are fine.
- Rust R/db/model_cache.rs:162 `to_row` decodes TEXT columns as `String` (sqlx `from_utf8`). R/db/match_log.rs `create_room(match_name: &[u8])` stores client bytes with `CAST(? AS TEXT)`. The lookup through `MatchLog::get_cache` (match_log.rs:152) fails in game.rs cs_match_start (~l.752) and watch.rs (~l.1466).
- Scenario: a client creates a room whose name is not valid UTF-8 (a crafted client, or a lone surrogate encoded by AMF/UTF-8 conversion). Ruby starts the match, while Rust gets an error at match start or watch, and the request or duel fails. MatchLog is the only model_cache table that holds raw client text.

### S3 - Process control: stop_all, stop semantics, logging - low, CONFIRMED
- Ruby stop_all.sh stops only 10 servers (raiddataserver, raidrankserver and globalchatserver are missing). `server-rs/bin/ulserver all stop` stops all 13.
- Daemons `stop` waits up to 20 s and then sends KILL. `ulserver stop` sends a kill, removes the pidfile and does not wait, so `restart` can start the new process while the old one still holds the port. The new process then fails to bind.
- Daemons `log_output` is true only for the base names, raiddata_01/02 and raidrank_xx/raid_xx. ulserver always appends to pids/ul_NAME.output. The Daemons `run`/`zap` commands are missing, and the status messages differ ("already running" / "no instances running").
- Ruby SERVER_LOG writes to bin/pids/<SERVER_NAME>.log and SQL to data/<name>_mysqldb.log. Rust logs through tracing to stdout. In unlight-admin, the tracing lines go to stdout mixed with the interactive prompts, where Ruby's script logs went to bin/pids/NOT_SV.log.

### S4 - Entry-point argument defaults - low, CONFIRMED (bin scripts always pass -p, so it rarely matters)
- Ruby src/{lobby,data,chat,game,match,watch,raid_chat,raid_data,raid_rank,global_chat}.rb: `opt.on('-p VAL'){|v| SV_PORT = v}`. Without -p, the later SV_PORT reference raises NameError. quest.rb and raid.rb's `SV_PORT = x unless SV_PORT` also raises NameError. Only auth defaults to 12001.
- Rust main.rs: every service has a default port (constants::ports). DATA 12003 and GAME 12004 differ from the ports used by the bin scripts.
- Ruby accepts `-i` only for match, game and watch. auth runs `wget ipcheck.ieserver.net` to get SV_IP for the log. Rust does neither (log only).
- SV_PORT is a String in Ruby (MatchServer `Channel.filter(:port=>SV_PORT)`). SQLite's comparison to an integer column follows column affinity, so this is the same in practice.

### S5 - PERCENT_CASH cache key and value differ - low, CONFIRMED (no reader)
- Ruby: key `"percent_cash_" + File.dirname(__FILE__).gsub("/","_")` (depends on the install path), value a 10x10 array. initialize_percent also does N+1 refresh SELECTs.
- Rust R/db/ranking.rs:259 `cache::set(pool, "percent_cash_src_model", &json!([]), 0)`.
- No server reads the key. It matters only in a shared memcached or for an operator inspecting it.

### S6 - Memcached value format and error behaviour; no Ruby/Rust coexistence - low (high if servers are mixed), CONFIRMED
- Ruby/Dalli 2.0.5 stores Marshal with flag 0x1. Rust (cache.rs:217) stores JSON with flags 0, under the same "unlight:" namespace and the same keys. If Ruby and Rust servers (or Ruby operator scripts and Rust servers) share one memcached, Rust reads Ruby values as misses (JSON parse fails -> None), and Ruby gets the raw JSON String back (flag 0 = not marshalled). This breaks counters, penalties, ranking caches and version keys. Some values are also ids where Ruby stored objects (cpu_player, prf_owner). Rust's prf_owner re-reads a fresh row and falls back when the cached id is gone.
- Error handling: Dalli raises DalliError on an unexpected response status (other than 1, 2 or 5) and on an unmarshal failure. In the caching plugin, `cache_set` is not guarded by ignore_exceptions. Rust `get` maps any non-zero status to None (l.197-215), and `delete` ignores the status. Dalli's down-server handling (socket_max_failures 2, down_retry_delay 1, "No server available" RingError) is emulated in cache.rs. I did not find a difference there, but did not exercise it.
- Limits: Dalli rejects a value over 1MB (Marshal size, "Value too large") and keys over 250 characters (with namespace). Rust measures JSON size. The SQLite fallback (`UNLIGHT_MEMCACHE=sqlite`, table rs_cache in the game DB) has neither limit.
- TTL is packed 'N' in Dalli (Float truncated, negative wraps); Rust uses `ttl as u32` (l.221). Same.
- Env: Ruby honours MEMCACHE_SERVERS; Rust honours UNLIGHT_MEMCACHE (default localhost:11211).

### S7 - Some cached master/model reads bypass the model cache in Rust - low, LIKELY
- Ruby reads these through `Model[pk]` or many_to_one associations, which use the caching plugin with a 1 h TTL. Rust reads the DB directly at R/services/duel_load.rs:137/473/636/649, R/services/combine.rs:1235, R/rule/live.rs:91 (Ruby ac_refresh is a refresh, so same), live_avatar.rs:671 and achievement.rs:2299 (refresh semantics).
- Effect: after an operator edits or deletes a row, Rust sees the change at once, while Ruby serves the cached row for up to 1 h (a deleted card still counts in Ruby). ranking_event_reward's AvatarItem/AvatarPart/WeaponCard lookups also don't populate the cache in Rust, so the next server read is a miss and not a hit.

### S8 - import_csv_data header split keeps trailing empty fields - low, CONFIRMED
- Ruby import_csv_data.rb:97 ``label = `sed -n "1p" ./tmp.csv`.delete("\"").delete("\n").delete("\r").split(",")``. Ruby `split` drops trailing empty strings.
- Rust R/scripts.rs:730-734 `.replace(['"','\n','\r'], "").split(',')` keeps them.
- Scenario: a CSV header ending with "," gives Rust an extra empty-named `` ` ` String`` column in import_temp. With ",,", Rust gets a duplicate-column error. With an empty header line, Ruby fails at CREATE TABLE with no columns, while Rust creates a table with one empty-named column.

### S9 - Option parsing and stdin differences in admin scripts - low, CONFIRMED
- Ruby OptionParser accepts combined short flags (`-nr`, `-js`), unique long-option abbreviations (`--sand`), and `-h/--help` output. clap in unlight-admin.rs accepts exact flags only.
- Ruby `gets` reads from the files named in ARGV when extra arguments remain. Rust `gets_chomp` (scripts.rs:14) always reads stdin. On EOF both fail (Rust bails with the same "undefined method `chomp' for nil" text).
- reset_model with "x.rb" raises NameError in Ruby and a LoadError-style message in Rust. The output format of uncaught exceptions differs; the exit code is 1 in both.

### S10 - backup_db CSV value formatting on malformed data - low, CONFIRMED (only with malformed data)
- Ruby converts through the sqlite adapter by column type: integer -> to_i (text in an integer column becomes a number), boolean -> `!['0','f','false','n','no'].include?` (2 -> true, 'no' -> false), datetime -> Time. Rust R/scripts.rs:758 prints the stored raw value. Invalid UTF-8 text errors in Rust and is written raw in Ruby.
- The date suffix is computed per model in Ruby and once in Rust. A run that crosses midnight gives different file names.

### S11 - delete_all_cpu_data has no per-deck transaction - low, CONFIRMED
- Ruby delete_all_cpu_data.rb:12 `d.destroy`. Sequel `destroy` wraps the deck's before_destroy (card moves) and DELETE in a transaction.
- Rust R/scripts.rs:113 runs the statements without a transaction. A crash or error mid-deck leaves a partial state that Ruby would roll back.

### S12 - Flash policy daemon - low, CONFIRMED
- Under xinetd, Perl's stderr is the client socket, so `die` messages reach the client. R/bin/unlight-flashpolicy.rs writes errors to its own stderr. The Perl `cps` config line is malformed, and `while(my $arg=shift)` stops at a falsy argument such as "0". Rust parses all arguments.

## (C) Residual gaps
- Not every many_to_one association load in Rust was checked for cache use (S7 lists the sites found by grep for direct master SELECTs). More bypass sites may exist.
- The Daemons gem source was not inspected. Its stop timeout (20 s and then KILL) and log_output behaviour come from its documented defaults and the bin scripts.
- Ruby/Rust coexistence (S6) was judged from the code. I did not run a live memcached to test it.
- get_treasures / get_slot_card internals that read the restriction caches belong to other review areas. Only the cache wrappers were compared here.
- Dalli failure and retry emulation in cache.rs was compared by reading only.
