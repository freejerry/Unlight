//! Port of the parts of `model/player.rb` the ported services use.
//!
//! Like the Sequel model, a `Player` is an in-memory copy loaded once and
//! written back column by column (`save_changes`), and every save also
//! refreshes `updated_at` (the model's `before_save` hook).

use crate::constants::*;
use crate::time;
use sqlx::{FromRow, SqlitePool};

#[derive(Debug, Clone, FromRow, PartialEq)]
pub struct Player {
    pub id: i64,
    pub name: Option<String>,
    pub email: Option<String>,
    pub salt: Option<String>,
    pub verifier: Option<String>,
    pub role: Option<i64>,
    pub state: Option<i64>,
    pub login_at: Option<String>,
    pub logout_at: Option<String>,
    pub total_time: Option<i64>,
    pub last_ip: Option<String>,
    pub penalty: Option<i64>,
    pub session_key: Option<String>,
    pub tutorial: Option<i64>,
    pub server_type: Option<i64>,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
}

const COLUMNS: &str = "id, name, email, salt, verifier, role, state, login_at, logout_at, total_time, \
     last_ip, penalty, session_key, tutorial, server_type, created_at, updated_at";

/// Ruby strings arrive as raw bytes; Sequel stored them as SQLite text.
pub fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).into_owned()
}

impl Player {
    pub fn state(&self) -> i64 {
        self.state.unwrap_or(0)
    }

    pub fn penalty(&self) -> i64 {
        self.penalty.unwrap_or(0)
    }

    pub fn is_login(&self) -> bool {
        self.state() & ST_LOGIN != 0
    }

    pub fn is_auth(&self) -> bool {
        self.state() & ST_AUTH != 0
    }

    /// `penalty?`: only the lock bit counts.
    pub fn is_penalty(&self) -> bool {
        self.penalty() & PN_LOCK != 0
    }

    pub async fn find(pool: &SqlitePool, id: i64) -> sqlx::Result<Option<Player>> {
        sqlx::query_as(&format!("SELECT {COLUMNS} FROM players WHERE id = ?"))
            .bind(id)
            .fetch_optional(pool)
            .await
    }

    /// `Player[:name => name]`.
    pub async fn find_by_name(pool: &SqlitePool, name: &str) -> sqlx::Result<Option<Player>> {
        sqlx::query_as(&format!("SELECT {COLUMNS} FROM players WHERE name = ? LIMIT 1"))
            .bind(name)
            .fetch_optional(pool)
            .await
    }

    /// `refresh`.
    pub async fn refresh(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        if let Some(p) = Self::find(pool, self.id).await? {
            *self = p;
        }
        Ok(())
    }

    async fn save_ints(&mut self, pool: &SqlitePool, cols: &[(&str, Option<i64>)]) -> sqlx::Result<()> {
        let now = time::format(time::now());
        let set: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
        let sql = format!("UPDATE players SET {}, updated_at = ? WHERE id = ?", set.join(", "));
        let mut q = sqlx::query(&sql);
        for (_, v) in cols {
            q = q.bind(*v);
        }
        q.bind(&now).bind(self.id).execute(pool).await?;
        self.updated_at = Some(now);
        Ok(())
    }

    /// `same_ip_check`: `penalty |= PN_SAME_IP` on this (possibly stale) object.
    pub async fn same_ip_check(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        const PN_SAME_IP: i64 = 256;
        let p = self.penalty.unwrap_or(0) | PN_SAME_IP;
        if self.penalty != Some(p) {
            self.penalty = Some(p);
            self.save_ints(pool, &[("penalty", Some(p))]).await?;
        }
        Ok(())
    }

    /// `Player.regist`: returns the RG_NG bits (0 on success).
    pub async fn regist(
        pool: &SqlitePool,
        name: &str,
        email: &str,
        salt: &str,
        verifier: &str,
        server_type: i64,
    ) -> sqlx::Result<u32> {
        // validates: uniqueness_of :name, length_of :salt, :minimum => 8
        let mut ret = RG_NG_NONE;
        if Self::find_by_name(pool, name).await?.is_some() {
            ret |= RG_NG_NAME;
        }
        if salt.chars().count() < 8 {
            ret |= RG_NG_SALT;
        }
        if ret != RG_NG_NONE {
            tracing::warn!("Player: can't regist.: {name} ({ret:#06b})");
            return Ok(ret);
        }
        let now = time::format(time::now());
        sqlx::query(
            "INSERT INTO players (name, email, salt, verifier, server_type, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(name)
        .bind(email)
        .bind(salt)
        .bind(verifier)
        .bind(server_type)
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await?;
        tracing::info!("Player: registed.:{name}");
        Ok(RG_NG_NONE)
    }

    /// `Player.reregist`. As in Ruby, `server_type` is assigned after the
    /// save and therefore never stored.
    pub async fn reregist(pool: &SqlitePool, name: &str, email: &str, salt: &str, verifier: &str) -> sqlx::Result<()> {
        if let Some(pl) = Self::find_by_name(pool, name).await? {
            let now = time::format(time::now());
            sqlx::query("UPDATE players SET email = ?, salt = ?, verifier = ?, updated_at = ? WHERE id = ?")
                .bind(email)
                .bind(salt)
                .bind(verifier)
                .bind(&now)
                .bind(pl.id)
                .execute(pool)
                .await?;
            tracing::info!("Player: reregisted.:{name}");
        }
        Ok(())
    }

    pub async fn auth_on(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        self.state = Some(self.state() | ST_AUTH);
        self.save_ints(pool, &[("state", self.state)]).await
    }

    pub async fn auth_off(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        self.state = Some(self.state() & !ST_AUTH);
        self.save_ints(pool, &[("state", self.state)]).await
    }

    /// `Player.auth_off_all` (server start).
    pub async fn auth_off_all(pool: &SqlitePool) -> sqlx::Result<()> {
        let ids: Vec<(i64,)> = sqlx::query_as("SELECT id FROM players WHERE state >= ?")
            .bind(ST_AUTH)
            .fetch_all(pool)
            .await?;
        for (id,) in ids {
            if let Some(mut p) = Self::find(pool, id).await? {
                p.auth_off(pool).await?;
            }
        }
        Ok(())
    }

    /// `Player.logout_all` (server shutdown).
    pub async fn logout_all(pool: &SqlitePool) -> sqlx::Result<()> {
        let ids: Vec<(i64,)> = sqlx::query_as("SELECT id FROM players WHERE state = ?")
            .bind(ST_LOGIN)
            .fetch_all(pool)
            .await?;
        for (id,) in ids {
            if let Some(mut p) = Self::find(pool, id).await? {
                p.logout(pool, false).await?;
            }
        }
        Ok(())
    }

    pub async fn pass_failed(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        self.penalty = Some(self.penalty() | PN_PASS_FAIL);
        self.save_ints(pool, &[("penalty", self.penalty)]).await
    }

    pub async fn update_played_tutorial(&mut self, pool: &SqlitePool, t: i64) -> sqlx::Result<()> {
        self.tutorial = Some(t);
        self.save_ints(pool, &[("tutorial", self.tutorial)]).await
    }

    /// `login(ip, s_key)`. The comeback presents and random sale branches
    /// are behind `COMEBACK_EVENT` / `RANDOM_SALE_FLAG`, both `false` in the
    /// shipped locale constants, and are not ported yet.
    pub async fn login(&mut self, pool: &SqlitePool, ip: &str, s_key: &str) -> sqlx::Result<bool> {
        if !self.is_auth() {
            return Ok(false);
        }
        self.last_ip = Some(ip.to_string());
        self.session_key = Some(s_key.to_string());
        if self.is_login() {
            tracing::info!("Player: Login(pushout) id:{}", self.id);
        } else {
            self.state = Some(self.state() | ST_LOGIN);
            tracing::info!("Player: Login id:{}", self.id);
        }
        // auth_off saves every pending change at once.
        self.state = Some(self.state() & !ST_AUTH);
        let now = time::format(time::now());
        sqlx::query("UPDATE players SET last_ip = ?, session_key = ?, state = ?, updated_at = ? WHERE id = ?")
            .bind(&self.last_ip)
            .bind(&self.session_key)
            .bind(self.state)
            .bind(&now)
            .bind(self.id)
            .execute(pool)
            .await?;
        self.updated_at = Some(now);
        Ok(true)
    }

    /// `logout(pushout = false)`. Reloads the row first, like Ruby's `refresh`.
    pub async fn logout(&mut self, pool: &SqlitePool, pushout: bool) -> sqlx::Result<bool> {
        self.refresh(pool).await?;
        if !self.is_login() {
            return Ok(false);
        }
        let now = time::now();
        self.logout_at = Some(time::format(now));
        // count_total_time
        // count_total_time also stores created_at as login_at when it is unset.
        if self.login_at.is_none() {
            self.login_at = self.created_at.clone();
        }
        let login_at = self.login_at.as_deref().and_then(time::parse);
        if let Some(login_at) = login_at {
            let secs = (now - login_at).num_microseconds().unwrap_or(0) as f64 / 1e6;
            self.total_time = Some((self.total_time.unwrap_or(0) as f64 + secs) as i64);
        }
        if pushout {
            tracing::info!("Player: Logout(pushout) id:{}", self.id);
        } else {
            self.state = Some(self.state() & !ST_LOGIN);
            tracing::info!("Player: Logout id:{}", self.id);
        }
        let now_s = time::format(time::now());
        sqlx::query("UPDATE players SET login_at = ?, logout_at = ?, total_time = ?, state = ?, updated_at = ? WHERE id = ?")
            .bind(&self.login_at)
            .bind(&self.logout_at)
            .bind(self.total_time)
            .bind(self.state)
            .bind(&now_s)
            .bind(self.id)
            .execute(pool)
            .await?;
        self.updated_at = Some(now_s);
        Ok(true)
    }
}
