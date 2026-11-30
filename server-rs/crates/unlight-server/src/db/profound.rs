//! The parts of `model/profound.rb` (raid vortexes) used outside the raid
//! servers: lookup by hash, `is_vanished?`, `is_finished?` and the member
//! limit from `p_data` (`profound_datas`).

use sqlx::{FromRow, SqlitePool};

use crate::time;

pub const PRF_ST_FINISH: i64 = 2;
pub const PRF_ST_VANISH: i64 = 3;
pub const PRF_ST_VAN_DEFEAT: i64 = 4;

#[derive(Debug, Clone, FromRow)]
pub struct Profound {
    pub id: i64,
    pub data_id: Option<i64>,
    pub profound_hash: Option<String>,
    pub close_at: Option<String>,
    pub state: Option<i64>,
    pub finish_at: Option<String>,
    pub found_avatar_id: Option<i64>,
    pub server_type: Option<i64>,
}

const COLS: &str = "id, data_id, profound_hash, close_at, state, finish_at, found_avatar_id, server_type";

impl Profound {
    /// `Profound::get_profound_for_hash(hash)`.
    pub async fn find_by_hash(pool: &SqlitePool, hash: &str) -> sqlx::Result<Option<Self>> {
        sqlx::query_as(&format!("SELECT {COLS} FROM profounds WHERE profound_hash = ? ORDER BY id LIMIT 1"))
            .bind(hash)
            .fetch_optional(pool)
            .await
    }

    async fn refresh(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        if let Some(p) = sqlx::query_as(&format!("SELECT {COLS} FROM profounds WHERE id = ?"))
            .bind(self.id)
            .fetch_optional(pool)
            .await?
        {
            *self = p;
        }
        Ok(())
    }

    /// `is_vanished?(lt)`: a vortex past `close_at` is marked vanished on the spot.
    pub async fn is_vanished(&mut self, pool: &SqlitePool, lt: i64) -> sqlx::Result<bool> {
        let st = self.state.unwrap_or(0);
        if st == PRF_ST_VANISH || st == PRF_ST_VAN_DEFEAT {
            return Ok(true);
        }
        let Some(close) = self.close_at.as_deref().and_then(time::parse) else { return Ok(false) };
        if time::now() > close + chrono::Duration::seconds(lt) {
            // vanish_profound. Its boss buffs live in memcached in the original
            // (set_boss_buff reset); the Rust servers keep no such cache.
            let new = if st == PRF_ST_FINISH { PRF_ST_VAN_DEFEAT } else { PRF_ST_VANISH };
            self.state = Some(new);
            sqlx::query("UPDATE profounds SET state = ?, updated_at = ? WHERE id = ?")
                .bind(new)
                .bind(time::format(time::now()))
                .bind(self.id)
                .execute(pool)
                .await?;
            return Ok(true);
        }
        Ok(false)
    }

    /// `is_finished?` (refreshes first).
    pub async fn is_finished(&mut self, pool: &SqlitePool) -> sqlx::Result<bool> {
        self.refresh(pool).await?;
        let mut ret = self.is_vanished(pool, 0).await?;
        if self.state == Some(PRF_ST_FINISH) {
            ret = true;
        }
        if self.finish_at.as_deref().and_then(time::parse).is_some_and(|f| f <= time::now()) {
            ret = true;
        }
        Ok(ret)
    }

    /// `p_data.member_limit`, `None` without profound data.
    pub async fn member_limit(&self, pool: &SqlitePool) -> sqlx::Result<Option<i64>> {
        let r: Option<(Option<i64>,)> = sqlx::query_as("SELECT member_limit FROM profound_datas WHERE id = ?")
            .bind(self.data_id)
            .fetch_optional(pool)
            .await?;
        Ok(r.map(|r| r.0.unwrap_or(0)))
    }
}
