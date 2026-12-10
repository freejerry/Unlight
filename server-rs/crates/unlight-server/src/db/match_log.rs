//! Port of `model/match_log.rb`: the log row of one match, found by the Game
//! server through the memcached entry `"#{match uid}}"` the Match server
//! sets (the stray brace is the original key).

use serde_json::json;
use crate::db::sql::DbPool;

use crate::db::cache;
use crate::time;

pub const MATCH_OK: i64 = 0;
pub const MATCH_START: i64 = 1;
pub const MATCH_END: i64 = 2;
pub const MATCH_ABORT: i64 = 3;
pub const MATCH_ABORT_END: i64 = 4;
pub const M_WARN_SAME_IP: i64 = 1;
const DUEL_OPTION_FRIEND: i64 = 1;

/// `Avatar[id]`: (id, player_id, point, server_type).
async fn avatar_row(pool: &DbPool, id: i64) -> anyhow::Result<Option<(i64, Option<i64>, Option<i64>, Option<i64>)>> {
    Ok(crate::db::sql::query_as("SELECT id, player_id, point, server_type FROM avatars WHERE id = ?").bind(id).fetch_optional(pool).await?)
}

async fn player_server_type(pool: &DbPool, pid: i64) -> anyhow::Result<Option<Option<i64>>> {
    let r: Option<Option<i64>> =
        crate::db::sql::query_scalar("SELECT server_type FROM players WHERE id = ?").bind(pid).fetch_optional(pool).await?;
    Ok(r)
}

/// `avatar.duel_deck.cards_id` (the current deck's card ids).
async fn duel_deck_cards_id(pool: &DbPool, avatar_id: i64) -> anyhow::Result<Vec<i64>> {
    let cur: Option<Option<i64>> =
        crate::db::sql::query_scalar("SELECT current_deck FROM avatars WHERE id = ?").bind(avatar_id).fetch_optional(pool).await?;
    let decks: Vec<i64> = crate::db::sql::query_scalar("SELECT id FROM chara_card_decks WHERE avatar_id = ? ORDER BY id")
        .bind(avatar_id)
        .fetch_all(pool)
        .await?;
    // `chara_card_decks[current_deck]`: a nil index raises.
    let Some(cur) = cur.flatten() else { anyhow::bail!("no implicit conversion from nil to integer") };
    let Some(deck) = crate::db::live_avatar::ruby_index(decks.len(), cur).map(|i| decks[i]) else {
        anyhow::bail!("undefined method `cards_id' for nil:NilClass")
    };
    crate::db::duel_load::deck_card_ids(pool, deck).await
}

fn key(uid: &str) -> String {
    format!("{uid}}}")
}

#[derive(Debug, Clone)]
pub struct MatchLog {
    pub id: i64,
    pub channel_id: Option<i64>,
    pub match_name: Option<String>,
    pub match_rule: Option<i64>,
    pub match_stage: Option<i64>,
    pub a_avatar_id: Option<i64>,
    pub b_avatar_id: Option<i64>,
    pub cpu_card_data_id: Option<i64>,
    pub state: Option<i64>,
    pub match_option: Option<i64>,
    pub get_bp: Option<i64>,
    pub channel_set_rule: Option<i64>,
    pub watch_mode: Option<i64>,
    pub server_type: Option<i64>,
    pub warn: Option<i64>,
    /// The object's column values as loaded (from the row or the cache):
    /// `save_changes` compares with them.
    orig: crate::db::model_cache::Row,
}

impl MatchLog {
    pub async fn get(pool: &DbPool, id: i64) -> anyhow::Result<Option<Self>> {
        let r = crate::db::sql::query("SELECT * FROM match_logs WHERE id = ?").bind(id).fetch_optional(pool).await?;
        r.map(|r| Self::from_row(crate::db::model_cache::to_row(&r)?)).transpose()
    }

    /// `refresh` (Sequel raises when the row is gone).
    pub async fn refresh(&mut self, pool: &DbPool) -> anyhow::Result<()> {
        let Some(m) = Self::get(pool, self.id).await? else { anyhow::bail!("Record not found") };
        *self = m;
        Ok(())
    }

    /// `MatchLog::create_room`: the new row's id (and the cache entry for `uid`).
    #[allow(clippy::too_many_arguments)]
    pub async fn create_room(
        pool: &DbPool,
        channel_id: i64,
        match_name: &[u8],
        match_stage: Option<i64>,
        avatar_ids: &[Option<i64>],
        rule: Option<i64>,
        uid: &str,
        cpu_card_data_id: Option<i64>,
        server_type: Option<i64>,
        watch_mode: Option<i64>,
        get_bp: i64,
        channel_rule: Option<i64>,
    ) -> anyhow::Result<i64> {
        let (st_c, st_u) = crate::time::save_stamps();
        let id = crate::db::sql::query(
            "INSERT INTO match_logs (channel_id, match_name, match_stage, match_rule, a_avatar_id, b_avatar_id, state, \
             cpu_card_data_id, watch_mode, get_bp, channel_set_rule, server_type, created_at, updated_at) \
             VALUES (?, CAST(? AS TEXT), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(channel_id)
        .bind(match_name)
        .bind(match_stage)
        .bind(rule)
        .bind(avatar_ids.first().copied().flatten())
        .bind(avatar_ids.get(1).copied().flatten())
        .bind(MATCH_OK)
        .bind(cpu_card_data_id)
        .bind(watch_mode)
        .bind(get_bp)
        .bind(channel_rule)
        .bind(server_type)
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?
        .last_insert_rowid();
        cache::set(pool, &key(uid), &json!(id), 0).await?;
        Ok(id)
    }

    /// `MatchLog[id]` through the model cache (MatchLog has no
    /// `ignore_exceptions`: cache errors raise).
    async fn lookup(pool: &DbPool, id: i64) -> anyhow::Result<Option<Self>> {
        let Some(r) = crate::db::model_cache::lookup(pool, &crate::db::model_cache::MATCH_LOG, id).await? else {
            return Ok(None);
        };
        Self::from_row(r).map(Some)
    }

    fn from_row(r: crate::db::model_cache::Row) -> anyhow::Result<Self> {
        Ok(Self {
            id: r.i64("id")?,
            channel_id: r.opt_i64("channel_id")?,
            match_name: r.opt_str("match_name")?,
            match_rule: r.opt_i64("match_rule")?,
            match_stage: r.opt_i64("match_stage")?,
            a_avatar_id: r.opt_i64("a_avatar_id")?,
            b_avatar_id: r.opt_i64("b_avatar_id")?,
            cpu_card_data_id: r.opt_i64("cpu_card_data_id")?,
            state: r.opt_i64("state")?,
            match_option: r.opt_i64("match_option")?,
            get_bp: r.opt_i64("get_bp")?,
            channel_set_rule: r.opt_i64("channel_set_rule")?,
            watch_mode: r.opt_i64("watch_mode")?,
            server_type: r.opt_i64("server_type")?,
            warn: r.opt_i64("warn")?,
            orig: r,
        })
    }

    /// `MatchLog::get_cache(uid)`: `MatchLog[cache_store.get(k)] if cache_store.get(k)`.
    pub async fn get_cache(pool: &DbPool, uid: &str) -> anyhow::Result<Option<Self>> {
        let truthy = |v: &Option<serde_json::Value>| matches!(v, Some(v) if !v.is_null() && *v != serde_json::Value::Bool(false));
        if !truthy(&cache::get(pool, &key(uid)).await?) {
            return Ok(None);
        }
        match cache::get(pool, &key(uid)).await?.and_then(|v| v.as_i64()) {
            Some(id) => Self::lookup(pool, id).await,
            None => Ok(None),
        }
    }

    /// `MatchLog::delete_cache(uid)`.
    pub async fn delete_cache(pool: &DbPool, uid: &str) -> anyhow::Result<()> {
        if cache::get(pool, &key(uid)).await?.is_some() {
            cache::set(pool, &key(uid), &serde_json::Value::Null, 0).await?;
        }
        Ok(())
    }

    /// `save_changes`: only the columns whose value differs from this object's; no UPDATE when none do.
    async fn save(&mut self, pool: &DbPool, cols: &[(&str, Option<String>)]) -> anyhow::Result<()> {
        let text = |v: &serde_json::Value| match v {
            serde_json::Value::Null => None,
            serde_json::Value::String(s) => Some(s.clone()),
            v => Some(v.to_string()),
        };
        let mut changed: Vec<(&str, Option<String>)> = Vec::new();
        for (c, v) in cols {
            if text(self.orig.value(c)) != *v {
                changed.retain(|(k, _)| k != c);
                changed.push((c, v.clone()));
            }
        }
        // The object takes the new values (Sequel clears the changed columns before the UPDATE).
        for (c, v) in &changed {
            self.orig.0.insert(c.to_string(), v.clone().map_or(serde_json::Value::Null, serde_json::Value::String));
        }
        if changed.is_empty() {
            return Ok(());
        }
        let cols = &changed[..];
        // `before_update` deletes the cached row (raising: no `ignore_exceptions`).
        crate::db::model_cache::delete(pool, &crate::db::model_cache::MATCH_LOG, self.id).await?;
        let mut sql = String::from("UPDATE match_logs SET ");
        for (c, _) in cols {
            sql.push_str(&format!("{c} = ?, "));
        }
        sql.push_str("updated_at = ? WHERE id = ?");
        let mut q = crate::db::sql::query(&sql);
        for (_, v) in cols {
            q = q.bind(v.clone());
        }
        crate::db::require_one(q.bind(time::format(time::now())).bind(self.id).execute(pool).await?.rows_affected(), "update")?;
        Ok(())
    }

    /// `warn_same_ip`.
    pub async fn warn_same_ip(&mut self, pool: &DbPool) -> anyhow::Result<()> {
        let w = self.warn.unwrap_or(0) | M_WARN_SAME_IP;
        if self.warn != Some(w) {
            self.warn = Some(w);
            self.save(pool, &[("warn", Some(w.to_string()))]).await?;
        }
        Ok(())
    }

    /// `start_match()`: returns the `@before_bp_a` / `@before_bp_b` it keeps.
    pub async fn start_match(&mut self, pool: &DbPool) -> anyhow::Result<(Option<i64>, Option<i64>)> {
        let now = time::format(time::now());
        let mut cols: Vec<(&str, Option<String>)> = vec![("start_at", Some(now))];
        self.state = Some(MATCH_START);
        cols.push(("state", Some(MATCH_START.to_string())));
        let a_id = self.a_avatar_id.unwrap_or(0);
        let b_id = self.b_avatar_id.unwrap_or(0);
        let a = avatar_row(pool, a_id).await?;
        let b = avatar_row(pool, b_id).await?;
        let (Some(a), Some(b)) = (a, b) else { anyhow::bail!("undefined method `duel_deck' for nil:NilClass") };
        for (side, av) in [("a", &a), ("b", &b)] {
            let set = duel_deck_cards_id(pool, av.0).await?;
            for (k, id) in set.iter().take(3).enumerate() {
                cols.push((["a_chara_card_id_0", "a_chara_card_id_1", "a_chara_card_id_2", "b_chara_card_id_0", "b_chara_card_id_1", "b_chara_card_id_2"]
                    [if side == "a" { k } else { 3 + k }], Some(id.to_string())));
            }
        }
        let (a_pid, a_st) = (a.1.unwrap_or(0), a.3.unwrap_or(0));
        // `a_avatar.player.friend?(b_avatar.player.id)`: the argument is read before the call.
        let a_pl = player_server_type(pool, a_pid).await?;
        if player_server_type(pool, b.1.unwrap_or(0)).await?.is_none() {
            anyhow::bail!("undefined method `id' for nil:NilClass")
        }
        let Some(a_pl_st) = a_pl else {
            anyhow::bail!("undefined method `friend?' for nil:NilClass")
        };
        let _ = a_st;
        if crate::db::social::is_friend(pool, a_pid, Some(b.1.unwrap_or(0)), a_pl_st).await? && self.match_option != Some(DUEL_OPTION_FRIEND) {
            self.match_option = Some(DUEL_OPTION_FRIEND);
            cols.push(("match_option", Some(DUEL_OPTION_FRIEND.to_string())));
        }
        self.save(pool, &cols).await?;
        Ok((a.2, b.2))
    }

    /// `set_finish(result, turn, state)`; `before` is `[@before_bp_a, @before_bp_b]`
    /// (`None` when this object never ran `start_match`).
    pub async fn set_finish(
        &mut self,
        pool: &DbPool,
        result: &[crate::rule::duel::DuelResult],
        turn: i64,
        state: i64,
        before: Option<(Option<i64>, Option<i64>)>,
    ) -> anyhow::Result<()> {
        self.refresh(pool).await?;
        let mut cols: Vec<(&str, Option<String>)> = Vec::new();
        let join = |v: &[crate::rule::num::Num]| v.iter().map(|h| h.to_string()).collect::<Vec<_>>().join(",");
        let res = |i: usize| result.get(i).ok_or_else(|| anyhow::anyhow!("undefined method `[]' for nil:NilClass"));
        if self.state == Some(MATCH_START) {
            let now = time::format(time::now());
            cols.push(("finish_at", Some(now)));
            cols.push(("a_remain_hp_set", Some(join(&res(0)?.remain_hp))));
            cols.push(("b_remain_hp_set", Some(join(&res(1)?.remain_hp))));
            cols.push(("turn_num", Some(turn.to_string())));
            cols.push(("state", Some(state.to_string())));
            self.state = Some(state);
        }
        if self.get_bp.is_some() {
            let (ba, bb) = before.unwrap_or((None, None));
            // `Avatar[id].point`: a missing avatar raises.
            let point = |id: Option<i64>| async move {
                let Some(r) = avatar_row(pool, id.unwrap_or(0)).await? else { anyhow::bail!("undefined method `point' for nil:NilClass") };
                Ok::<_, anyhow::Error>(r.2)
            };
            let (win, lose, bw, bl) = match res(0)?.result {
                0 => (self.a_avatar_id, self.b_avatar_id, ba, bb),
                1 => (self.b_avatar_id, self.a_avatar_id, bb, ba),
                _ => (None, None, None, None),
            };
            if win.is_some() || lose.is_some() {
                cols.push(("winner_avatar_id", win.map(|v| v.to_string())));
                if let Some(b) = bw {
                    if let Some(p) = point(win).await? {
                        cols.push(("get_bp", Some((p - b).to_string())));
                        self.get_bp = Some(p - b);
                    }
                }
                if let Some(b) = bl {
                    if let Some(p) = point(lose).await? {
                        cols.push(("lose_bp", Some((p - b).to_string())));
                    }
                }
            }
        }
        if !cols.is_empty() {
            self.save(pool, &cols).await?;
        }
        Ok(())
    }

    /// `abort_match(turn)`.
    pub async fn abort_match(&mut self, pool: &DbPool, turn: i64) -> anyhow::Result<()> {
        if self.state == Some(MATCH_START) {
            self.state = Some(MATCH_ABORT);
            let now = time::format(time::now());
            self.save(
                pool,
                &[("turn_num", Some(turn.to_string())), ("state", Some(MATCH_ABORT.to_string())), ("finish_at", Some(now))],
            )
            .await?;
        }
        Ok(())
    }
}
