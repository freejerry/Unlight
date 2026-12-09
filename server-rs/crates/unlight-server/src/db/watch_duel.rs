//! Port of the recording half of `model/watch_duel.rb` (`WatchDuel`): the
//! Game server stores a watched duel's players and the commands its
//! controller sends in the cache (memcached, as in the original; see db::cache),
//! where the Watch server reads them.
//!
//! The original caches Ruby objects; here they are JSON:
//! `watch_duel:<key>` is `{"pl_id":..,"foe_id":..}` and
//! `watch_duel_command:<key>` is `[{"func":"..","args":[..]}, ..]`.

use crate::db::rmarshal::RVal;
use serde_json::{json, Value};
use sqlx::SqlitePool;

use crate::db::cache;

/// `WATCH_DATA_CACHE_TIME` / `COMMAND_CACHE_TIME`.
pub const WATCH_DATA_CACHE_TIME: i64 = 60 * 60 * 2;
pub const COMMAND_CACHE_TIME: i64 = 60 * 60 * 2;
pub const DUEL_FINISH_FUNC_STR: &str = "duel_finish_handler";
pub const DUEL_ABORT_FUNC_STR: &str = "duel_abort_finish";

/// `@watch_duel` of a Game connection, shared with its duel controller (which
/// writes the commands from inside the engine, as the handlers do).
pub type WatchSlot = std::sync::Arc<std::sync::Mutex<Option<WatchDuel>>>;

#[derive(Debug, Clone)]
pub struct WatchDuel {
    key: String,
    act_command: Vec<Value>,
}

fn func(v: &Value) -> Option<&str> {
    v.get("func").and_then(Value::as_str)
}

impl WatchDuel {
    /// `WatchDuel.new(match_uid, false, pl_id, foe_id)`.
    pub async fn new_record(pool: &SqlitePool, key: &str, pl_id: i64, foe_id: i64) -> anyhow::Result<Self> {
        let w = Self { key: key.to_string(), act_command: Vec::new() };
        let data = RVal::Hash(vec![(RVal::sym("pl_id"), RVal::int(pl_id)), (RVal::sym("foe_id"), RVal::int(foe_id))]);
        cache::set_r(pool, &format!("watch_duel:{}", w.key), &data, WATCH_DATA_CACHE_TIME, None).await?;
        w.all_clear_add_command(pool).await?;
        tracing::info!("GameServer: [WatchDuel.initialize] key:{}", w.key);
        Ok(w)
    }

    /// `get_cache_duel_data`: `(pl_id, foe_id)`.
    pub async fn get_cache_duel_data(&self, pool: &SqlitePool) -> anyhow::Result<Option<(Option<i64>, Option<i64>)>> {
        Ok(cache::get(pool, &format!("watch_duel:{}", self.key))
            .await?
            .map(|v| (v.get("pl_id").and_then(Value::as_i64), v.get("foe_id").and_then(Value::as_i64))))
    }

    /// `make_set_act_command(method, args)`.
    fn make_set_act_command(&mut self, method: &str, args: Value) {
        if let Some(first) = self.act_command.first() {
            if func(first) != Some(DUEL_ABORT_FUNC_STR) {
                let pop = if self.act_command.last().and_then(func) == Some(DUEL_FINISH_FUNC_STR) {
                    self.act_command.pop()
                } else {
                    None
                };
                self.act_command.push(json!({"func": method, "args": args}));
                if let Some(p) = pop {
                    self.act_command.push(p);
                }
            }
        } else {
            self.act_command.push(json!({"func": method, "args": args}));
        }
    }

    async fn store(&self, pool: &SqlitePool) -> anyhow::Result<()> {
        cache::set_r(pool, &format!("watch_duel_command:{}", self.key), &self.commands_r(), COMMAND_CACHE_TIME, None).await
    }

    /// `@act_command` as the Ruby value CACHE.set marshals.
    fn commands_r(&self) -> RVal {
        // Ruby stores the Array of `{:func=>.., :args=>..}` Hashes with Marshal.
        // `DUEL_NAME_PL` / `DUEL_NAME_FOE` (duel_message args) are one String
        // object each, which Marshal writes once and then links.
        // Strings tagged by the duel controller keep the encoding Ruby's had
        // (binary once sent, US-ASCII from a `join`), the rest are UTF-8.
        fn conv(v: &Value) -> RVal {
            use crate::db::rmarshal::Enc;
            let tagged = |o: &serde_json::Map<String, Value>| -> Option<RVal> {
                let (k, t) = o.iter().next().filter(|_| o.len() == 1)?;
                let enc = match k.as_str() {
                    crate::duel_ctrl::ENC_BINARY => Enc::Binary,
                    crate::duel_ctrl::ENC_ASCII => Enc::Ascii,
                    _ => return None,
                };
                Some(RVal::Str(unlight_protocol::rawstr::decode(t.as_str()?.as_bytes()).into_owned(), enc))
            };
            match v {
                Value::Object(o) if tagged(o).is_some() => tagged(o).unwrap(),
                Value::String(t) if t == crate::duel_ctrl::DUEL_NAME_PL => RVal::Shared(1, Box::new(cache::json_to_r(v))),
                Value::String(t) if t == crate::duel_ctrl::DUEL_NAME_FOE => RVal::Shared(2, Box::new(cache::json_to_r(v))),
                Value::Array(a) => RVal::Array(a.iter().map(conv).collect()),
                v => cache::json_to_r(v),
            }
        }
        // The handler's name comes from `caller` (US-ASCII); the finish and
        // abort names are String literals (UTF-8).
        fn func_r(v: &Value) -> RVal {
            match v.as_str() {
                Some(f) if f != DUEL_FINISH_FUNC_STR && f != DUEL_ABORT_FUNC_STR => {
                    RVal::Str(f.as_bytes().to_vec(), crate::db::rmarshal::Enc::Ascii)
                }
                _ => cache::json_to_r(v),
            }
        }
        RVal::Array(
            self.act_command
                .iter()
                .map(|c| RVal::Hash(vec![(RVal::sym("func"), func_r(&c["func"])), (RVal::sym("args"), conv(&c["args"]))]))
                .collect(),
        )
    }

    /// `set_cache_act_command(args, method)`.
    pub async fn set_cache_act_command(&mut self, pool: &SqlitePool, method: &str, args: Value) -> anyhow::Result<()> {
        self.make_set_act_command(method, args);
        self.store(pool).await
    }

    /// `set_cache_finish_command(winner)`.
    pub async fn set_cache_finish_command(&mut self, pool: &SqlitePool, winner: &str) -> anyhow::Result<()> {
        self.make_set_act_command(DUEL_FINISH_FUNC_STR, json!([winner]));
        self.store(pool).await
    }

    /// `set_cache_abort_command`.
    pub async fn set_cache_abort_command(&mut self, pool: &SqlitePool) -> anyhow::Result<()> {
        self.act_command = vec![json!({"func": DUEL_ABORT_FUNC_STR, "args": null})];
        self.store(pool).await
    }

    /// `clear_duel_data`.
    pub async fn clear_duel_data(&self, pool: &SqlitePool) -> anyhow::Result<()> {
        cache::set(pool, &format!("watch_duel:{}", self.key), &Value::Null, 1).await
    }

    /// `all_clear_add_command`.
    pub async fn all_clear_add_command(&self, pool: &SqlitePool) -> anyhow::Result<()> {
        cache::set(pool, &format!("watch_duel_command:{}", self.key), &Value::Null, 1).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A sent String is binary, a `join` never sent is US-ASCII, the handler
    /// name from `caller` is US-ASCII and the finish literal UTF-8 (bytes
    /// from Ruby 2.7 `Marshal.dump`).
    #[test]
    fn the_command_list_keeps_ruby_s_string_encodings() {
        let mut w = WatchDuel { key: "k".into(), act_command: Vec::new() };
        let args = json!([{ crate::duel_ctrl::ENC_BINARY: "1,2" }, { crate::duel_ctrl::ENC_ASCII: "0,0" }, 3, "\u{3042}"]);
        w.make_set_act_command("duel_refill_card_phase_handler", args);
        w.make_set_act_command(DUEL_FINISH_FUNC_STR, json!(["x"]));
        let ruby: &[u8] = &[
            4, 8, 91, 7, 123, 7, 58, 9, 102, 117, 110, 99, 73, 34, 35, 100, 117, 101, 108, 95, 114, 101, 102, 105, 108, 108, 95,
            99, 97, 114, 100, 95, 112, 104, 97, 115, 101, 95, 104, 97, 110, 100, 108, 101, 114, 6, 58, 6, 69, 70, 58, 9, 97, 114,
            103, 115, 91, 9, 34, 8, 49, 44, 50, 73, 34, 8, 48, 44, 48, 6, 59, 6, 70, 105, 8, 73, 34, 8, 227, 129, 130, 6, 59, 6,
            84, 123, 7, 59, 0, 73, 34, 24, 100, 117, 101, 108, 95, 102, 105, 110, 105, 115, 104, 95, 104, 97, 110, 100, 108, 101,
            114, 6, 59, 6, 84, 59, 7, 91, 6, 73, 34, 6, 120, 6, 59, 6, 84,
        ];
        assert_eq!(crate::db::rmarshal::dump(&w.commands_r()), ruby);
    }
}
