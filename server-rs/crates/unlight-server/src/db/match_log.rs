//! Port of `model/match_log.rb`: the log row of one match, found by the Game
//! server through the memcached entry `"#{match uid}}"` the Match server
//! sets (the stray brace is the original key).

use serde_json::json;
use sqlx::SqlitePool;

use crate::db::cache;
use crate::time;

pub const MATCH_OK: i64 = 0;
pub const MATCH_START: i64 = 1;
pub const MATCH_END: i64 = 2;
pub const MATCH_ABORT: i64 = 3;
pub const MATCH_ABORT_END: i64 = 4;
pub const M_WARN_SAME_IP: i64 = 1;

fn key(uid: &str) -> String {
    format!("{uid}}}")
}

#[derive(Debug, Clone, sqlx::FromRow)]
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
}

const COLS: &str = "id, channel_id, match_name, match_rule, match_stage, a_avatar_id, b_avatar_id, cpu_card_data_id, \
                    state, match_option, get_bp, channel_set_rule, watch_mode, server_type, warn";

impl MatchLog {
    pub async fn get(pool: &SqlitePool, id: i64) -> anyhow::Result<Option<Self>> {
        Ok(sqlx::query_as(&format!("SELECT {COLS} FROM match_logs WHERE id = ?")).bind(id).fetch_optional(pool).await?)
    }

    pub async fn refresh(&mut self, pool: &SqlitePool) -> anyhow::Result<()> {
        if let Some(m) = Self::get(pool, self.id).await? {
            *self = m;
        }
        Ok(())
    }

    /// `MatchLog::create_room`: the new row's id (and the cache entry for `uid`).
    #[allow(clippy::too_many_arguments)]
    pub async fn create_room(
        pool: &SqlitePool,
        channel_id: i64,
        match_name: &str,
        match_stage: i64,
        avatar_ids: &[i64],
        rule: i64,
        uid: &str,
        cpu_card_data_id: i64,
        server_type: i64,
        watch_mode: i64,
        get_bp: i64,
        channel_rule: i64,
    ) -> anyhow::Result<i64> {
        let now = time::format(time::now());
        let id = sqlx::query(
            "INSERT INTO match_logs (channel_id, match_name, match_stage, match_rule, a_avatar_id, b_avatar_id, state, \
             cpu_card_data_id, watch_mode, get_bp, channel_set_rule, server_type, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(channel_id)
        .bind(match_name)
        .bind(match_stage)
        .bind(rule)
        .bind(avatar_ids.first().copied())
        .bind(avatar_ids.get(1).copied())
        .bind(MATCH_OK)
        .bind(cpu_card_data_id)
        .bind(watch_mode)
        .bind(get_bp)
        .bind(channel_rule)
        .bind(server_type)
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await?
        .last_insert_rowid();
        cache::set(pool, &key(uid), &json!(id), 0).await?;
        Ok(id)
    }

    /// `MatchLog::get_cache(uid)`.
    pub async fn get_cache(pool: &SqlitePool, uid: &str) -> anyhow::Result<Option<Self>> {
        match cache::get(pool, &key(uid)).await?.and_then(|v| v.as_i64()) {
            Some(id) => Self::get(pool, id).await,
            None => Ok(None),
        }
    }

    /// `MatchLog::delete_cache(uid)`.
    pub async fn delete_cache(pool: &SqlitePool, uid: &str) -> anyhow::Result<()> {
        if cache::get(pool, &key(uid)).await?.is_some() {
            cache::set(pool, &key(uid), &serde_json::Value::Null, 0).await?;
        }
        Ok(())
    }

    async fn save(&self, pool: &SqlitePool, cols: &[(&str, Option<String>)]) -> anyhow::Result<()> {
        let mut sql = String::from("UPDATE match_logs SET ");
        for (c, _) in cols {
            sql.push_str(&format!("{c} = ?, "));
        }
        sql.push_str("updated_at = ? WHERE id = ?");
        let mut q = sqlx::query(&sql);
        for (_, v) in cols {
            q = q.bind(v.clone());
        }
        q.bind(time::format(time::now())).bind(self.id).execute(pool).await?;
        Ok(())
    }

    /// `warn_same_ip`.
    pub async fn warn_same_ip(&mut self, pool: &SqlitePool) -> anyhow::Result<()> {
        let w = self.warn.unwrap_or(0) | M_WARN_SAME_IP;
        if self.warn != Some(w) {
            self.warn = Some(w);
            self.save(pool, &[("warn", Some(w.to_string()))]).await?;
        }
        Ok(())
    }

    /// `abort_match(turn)`.
    pub async fn abort_match(&mut self, pool: &SqlitePool, turn: i64) -> anyhow::Result<()> {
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
