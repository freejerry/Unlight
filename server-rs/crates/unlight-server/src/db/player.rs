//! Port of the parts of `model/player.rb` the ported services use.
//!
//! Like the Sequel model, a `Player` is an in-memory copy loaded once and
//! written back column by column (`save_changes`), and every save also
//! refreshes `updated_at` (the model's `before_save` hook).

use crate::db::rmarshal::RVal;
use crate::constants::*;
use crate::time;
use crate::db::achievement::{ERROR_PARTS_DUPE, TG_AVATAR_ITEM, TG_AVATAR_PART, TG_SLOT_CARD};
use crate::db::avatar::SCT_WEAPON;
use crate::db::live_avatar::{LiveAvatar, NOTICE_TYPE_SALE_START};
use sqlx::{FromRow, SqlitePool};

#[derive(Debug, Clone, FromRow, PartialEq)]
pub struct Player {
    pub id: i64,
    #[sqlx(try_from = "crate::db::RawText")]
    pub name: Option<String>,
    pub email: Option<String>,
    pub salt: Option<String>,
    pub verifier: Option<String>,
    pub role: Option<i64>,
    pub state: Option<i64>,
    /// The in-memory `state` is `true`/`false` (see [`Rb`]).
    #[sqlx(skip)]
    pub state_b: Option<bool>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub login_at: Option<String>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub logout_at: Option<String>,
    #[sqlx(try_from = "crate::db::DbBig")]
    pub total_time: Option<num_bigint::BigInt>,
    pub last_ip: Option<String>,
    pub penalty: Option<i64>,
    /// The in-memory `penalty` is `true`/`false` (see [`Rb`]).
    #[sqlx(skip)]
    pub penalty_b: Option<bool>,
    pub session_key: Option<String>,
    pub tutorial: Option<i64>,
    pub server_type: Option<i64>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub created_at: Option<String>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub updated_at: Option<String>,
}

/// `COMEBACK_EVENT` and `RANDOM_SALE_FLAG` (locale constants): both off.
const COMEBACK_EVENT: bool = false;
const COMEBACK_CHECK_PERIOD: i64 = 60 * 60 * 24 * 30;
/// `COMEBACK_SEND_PRESENTS`: the item each friend of a returning player gets.
const COMEBACK_SEND_PRESENTS: [i64; 1] = [9];
/// `COMEBACKED_PRESENTS`: `(type, id, num, sct_type)` for the returning player.
const COMEBACKED_PRESENTS: [(i64, i64, i64, i64); 4] =
    [(TG_AVATAR_ITEM, 9, 5, SCT_WEAPON), (TG_SLOT_CARD, 5000, 2, SCT_WEAPON), (TG_SLOT_CARD, 5026, 1, SCT_WEAPON), (TG_SLOT_CARD, 6002, 1, SCT_WEAPON)];
const RANDOM_SALE_FLAG: bool = false;
const RANDOM_SALE_TIME: i64 = 60 * 60 * 2;
const RANDOM_SALE_PROBABILITY: i64 = 14;
const SALE_TYPE_TEN: i64 = 1;
const NOTICE_TYPE_COMEBK_SUCC: i64 = 11;
const NOTICE_TYPE_COMEBKED_SUCC: i64 = 12;

const COLUMNS: &str = "id, name, email, salt, verifier, role, state, login_at, logout_at, total_time, \
     last_ip, penalty, session_key, tutorial, server_type, created_at, updated_at";

/// Ruby strings arrive as raw bytes; Sequel stored them as SQLite text. Invalid UTF-8 is kept
/// (`unlight_protocol::rawstr`).
pub fn text(b: &[u8]) -> String {
    unlight_protocol::rawstr::encode(b)
}

/// The Ruby value of the `state` / `penalty` attribute. A NULL column is
/// `nil`, and Ruby's `nil | x` is `true`, `nil & x` and `false & x` are
/// `false`, `true & x` and `true | x` are `true`; Sequel stores `true` as 1 and
/// `false` as 0 but keeps the boolean in the object. The `penalty?`,
/// `comeback?`, `auth?` and `login?` checks (`v & bit != 0`) are then true for
/// nil, true and false alike.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Rb {
    Nil,
    Int(i64),
    Bool(bool),
}

impl Rb {
    fn of(v: Option<i64>, b: Option<bool>) -> Rb {
        match (b, v) {
            (Some(b), _) => Rb::Bool(b),
            (None, Some(n)) => Rb::Int(n),
            (None, None) => Rb::Nil,
        }
    }
    /// `v & bit != 0`.
    fn bit(self, bit: i64) -> bool {
        match self {
            Rb::Int(n) => n & bit != 0,
            _ => true,
        }
    }
    /// `v | x`.
    fn or(self, x: i64) -> Rb {
        match self {
            Rb::Int(n) => Rb::Int(n | x),
            _ => Rb::Bool(true),
        }
    }
    /// `v & mask`.
    fn and(self, mask: i64) -> Rb {
        match self {
            Rb::Int(n) => Rb::Int(n & mask),
            Rb::Bool(true) => Rb::Bool(true),
            _ => Rb::Bool(false),
        }
    }
    /// The column value Sequel writes, and the boolean the object keeps.
    fn split(self) -> (Option<i64>, Option<bool>) {
        match self {
            Rb::Nil => (None, None),
            Rb::Int(n) => (Some(n), None),
            Rb::Bool(b) => (Some(b as i64), Some(b)),
        }
    }
}

impl Player {
    pub fn state_rb(&self) -> Rb {
        Rb::of(self.state, self.state_b)
    }

    pub fn penalty_rb(&self) -> Rb {
        Rb::of(self.penalty, self.penalty_b)
    }

    fn set_state_rb(&mut self, v: Rb) {
        (self.state, self.state_b) = v.split();
    }

    fn set_penalty_rb(&mut self, v: Rb) {
        (self.penalty, self.penalty_b) = v.split();
    }

    pub fn state(&self) -> i64 {
        self.state.unwrap_or(0)
    }

    pub fn penalty(&self) -> i64 {
        self.penalty.unwrap_or(0)
    }

    pub fn is_login(&self) -> bool {
        self.state_rb().bit(ST_LOGIN)
    }

    pub fn is_auth(&self) -> bool {
        self.state_rb().bit(ST_AUTH)
    }

    /// `penalty?`: only the lock bit counts.
    pub fn is_penalty(&self) -> bool {
        self.penalty_rb().bit(PN_LOCK)
    }

    pub async fn find(pool: &SqlitePool, id: i64) -> sqlx::Result<Option<Player>> {
        sqlx::query_as(&format!("SELECT {COLUMNS} FROM players WHERE id = ?"))
            .bind(id)
            .fetch_optional(pool)
            .await
    }

    /// `Player[:name => name]`.
    pub async fn find_by_name(pool: &SqlitePool, name: &str) -> sqlx::Result<Option<Player>> {
        crate::db::sql_literal_check(name)?;
        // Ruby compares the client's bytes (`raw`), also when they are not UTF-8.
        sqlx::query_as(&format!("SELECT {COLUMNS} FROM players WHERE name = CAST(? AS TEXT) LIMIT 1"))
            .bind(crate::db::raw(name))
            .fetch_optional(pool)
            .await
    }

    /// `refresh` (Sequel raises when the row is gone).
    pub async fn refresh(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        match Self::find(pool, self.id).await? {
            Some(p) => {
                *self = p;
                Ok(())
            }
            None => Err(sqlx::Error::Protocol("Record not found".into())),
        }
    }

    /// `self.state = v; save_changes` / `self.penalty = v; save_changes`.
    async fn set_rb_and_save(&mut self, pool: &SqlitePool, col: &'static str, v: Rb) -> sqlx::Result<()> {
        let old = if col == "state" { self.state_rb() } else { self.penalty_rb() };
        if old == v {
            return Ok(());
        }
        if col == "state" {
            self.set_state_rb(v);
        } else {
            self.set_penalty_rb(v);
        }
        self.save_ints(pool, &[(col, v.split().0)]).await
    }

    /// Player's `validates { uniqueness_of :name; length_of :salt, :minimum=>8 }`,
    /// run by every `save`/`save_changes` that writes: a failure raises
    /// Sequel::ValidationFailed and nothing is saved.
    pub async fn validate(&self, pool: &SqlitePool) -> sqlx::Result<()> {
        let mut errs = Vec::new();
        // The quoted name (tagged UTF-8) raises on invalid bytes.
        crate::db::avatar_name_check(self.name.as_deref())?;
        if let Some(name) = &self.name {
            let ids: Vec<i64> = sqlx::query_scalar("SELECT id FROM players WHERE name = CAST(? AS TEXT) LIMIT 2").bind(crate::db::raw(name)).fetch_all(pool).await?;
            let ok = match ids.len() {
                0 => true,
                1 => ids[0] == self.id,
                _ => false,
            };
            if !ok {
                errs.push("name is already taken");
            }
        }
        // `v && v.size >= 8`: a nil salt fails too.
        if self.salt.as_ref().is_none_or(|v| v.chars().count() < 8) {
            errs.push("salt is too short");
        }
        if errs.is_empty() {
            Ok(())
        } else {
            Err(sqlx::Error::Protocol(errs.join(", ")))
        }
    }

    async fn save_ints(&mut self, pool: &SqlitePool, cols: &[(&str, Option<i64>)]) -> sqlx::Result<()> {
        self.validate(pool).await?;
        let now = time::format(time::now());
        let set: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
        let sql = format!("UPDATE players SET {}, updated_at = ? WHERE id = ?", set.join(", "));
        let mut q = sqlx::query(&sql);
        for (_, v) in cols {
            q = q.bind(*v);
        }
        crate::db::require_one_sqlx(q.bind(&now).bind(self.id).execute(pool).await?.rows_affected(), "update")?;
        self.updated_at = Some(now);
        Ok(())
    }

    /// `same_ip_check`: `penalty |= PN_SAME_IP` on this (possibly stale) object.
    pub async fn same_ip_check(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        const PN_SAME_IP: i64 = 256;
        self.set_rb_and_save(pool, "penalty", self.penalty_rb().or(PN_SAME_IP)).await
    }

    /// `Player.regist`: returns the RG_NG bits (0 on success).
    pub async fn regist(
        pool: &SqlitePool,
        name: &str,
        email: &str,
        salt: &str,
        salt_len: usize,
        verifier: &str,
        server_type: Option<i64>,
    ) -> sqlx::Result<u32> {
        // validates: uniqueness_of :name, length_of :salt, :minimum => 8
        let mut ret = RG_NG_NONE;
        if Self::find_by_name(pool, name).await?.is_some() {
            ret |= RG_NG_NAME;
        }
        // The socket string is ASCII-8BIT, so `salt.length` counts bytes.
        if salt_len < 8 {
            ret |= RG_NG_SALT;
        }
        if ret != RG_NG_NONE {
            tracing::warn!("Player: can't regist.: {name} ({ret:#06b})");
            return Ok(ret);
        }
        for v in [email, salt, verifier] {
            crate::db::sql_literal_check(v)?;
        }
        let (st_c, st_u) = crate::time::save_stamps();
        sqlx::query(
            "INSERT INTO players (name, email, salt, verifier, server_type, created_at, updated_at) \
             VALUES (CAST(? AS TEXT), ?, ?, ?, ?, ?, ?)",
        )
        // The client's bytes as they came (Ruby stores the raw String).
        .bind(crate::db::raw(name))
        .bind(email)
        .bind(salt)
        .bind(verifier)
        .bind(server_type)
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?;
        tracing::info!("Player: registed.:{name}");
        Ok(RG_NG_NONE)
    }

    /// `Player.get_prf_owner_player`: the owner of the automatic vortexes,
    /// made (with its avatar) on first use. The original keeps the row in
    /// memcached (`prf_owner`).
    pub async fn get_prf_owner_player(pool: &SqlitePool) -> anyhow::Result<Player> {
        const ROLE_ADMIN: i64 = 1;
        // `CACHE.get("prf_owner")` (kept without expiry): the cached player is used
        // as is, without looking the name up again.
        if let Some(id) = crate::db::model_cache::cached_id(pool, "prf_owner").await? {
            if let Some(p) = Self::find(pool, id).await? {
                return Ok(p);
            }
        }
        let sql = format!("SELECT {COLUMNS} FROM players WHERE name = 'prf_owner' LIMIT 1");
        if let Some(p) = sqlx::query_as::<_, Player>(&sql).fetch_optional(pool).await? {
            crate::db::model_cache::set_obj(pool, "prf_owner", "Unlight::Player", "players", p.id, 0).await?;
            return Ok(p);
        }
        let (st_c, st_u) = crate::time::save_stamps();
        let id = sqlx::query(
            "INSERT INTO players (name, role, email, salt, created_at, updated_at) \
             VALUES ('prf_owner', ?, 'auto_create_mska@be.to', '6600342d86408afb5b82', ?, ?)",
        )
        .bind(ROLE_ADMIN)
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?
        .last_insert_rowid();
        let ret = Self::find(pool, id).await?.ok_or_else(|| anyhow::anyhow!("undefined method `id' for nil:NilClass"))?;
        // Avatar.regist("prf_owner", ret.id, [1], [1], ret.server_type)
        crate::db::regist::regist(pool, "prf_owner", ret.id, "prf_owner", &[1], &[1], ret.server_type).await?;
        // ret.save
        // `Player.create` refreshed the row after the INSERT; the cached object
        // keeps those values with the in-memory `updated_at` of `ret.save`.
        let row = sqlx::query("SELECT * FROM players WHERE id = ? LIMIT 1").bind(id).fetch_one(pool).await?;
        let now = time::now();
        crate::db::require_one(sqlx::query("UPDATE players SET updated_at = ? WHERE id = ?").bind(time::format(now)).bind(id).execute(pool).await?.rows_affected(), "update")?;
        let ret = Self::find(pool, id).await?.unwrap_or(ret);
        let obj = crate::db::model_cache::saved_obj(pool, "Unlight::Player", "players", &row, &[("updated_at", RVal::Time(crate::rtime::RTime::from_naive(now)))]).await?;
        crate::db::cache::set_r(pool, "prf_owner", &obj, 0, None).await?;
        Ok(ret)
    }

    /// `Player.reregist`. As in Ruby, `server_type` is assigned after the
    /// save and therefore never stored.
    /// `save_changes` validates first: a salt under 8 bytes raises
    /// Sequel::ValidationFailed and nothing is written.
    pub async fn reregist(
        pool: &SqlitePool,
        name: &str,
        email: &str,
        salt: &str,
        salt_len: usize,
        verifier: &str,
    ) -> anyhow::Result<()> {
        if let Some(pl) = Self::find_by_name(pool, name).await? {
            // save_changes writes only the columns whose value changed, and
            // does nothing (not even validate) when none did.
            let mut cols: Vec<(&str, &str)> = Vec::new();
            if pl.salt.as_deref() != Some(salt) {
                cols.push(("salt", salt));
            }
            if pl.verifier.as_deref() != Some(verifier) {
                cols.push(("verifier", verifier));
            }
            if pl.email.as_deref() != Some(email) {
                cols.push(("email", email));
            }
            if !cols.is_empty() {
                // validates: the name check reads the row; the new salt is the
                // socket string, so `salt.length` counts bytes.
                let mut v = pl.clone();
                v.salt = Some("x".repeat(8));
                v.validate(pool).await?;
                if salt_len < 8 {
                    anyhow::bail!("salt is too short");
                }
                for (_, v) in &cols {
                    crate::db::sql_literal_check(v)?;
                }
                let now = time::format(time::now());
                let set: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
                let sql = format!("UPDATE players SET {}, updated_at = ? WHERE id = ?", set.join(", "));
                let mut q = sqlx::query(&sql);
                for (_, v) in &cols {
                    q = q.bind(*v);
                }
                crate::db::require_one(q.bind(&now).bind(pl.id).execute(pool).await?.rows_affected(), "update")?;
            }
            tracing::info!("Player: reregisted.:{name}");
        }
        Ok(())
    }

    pub async fn auth_on(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        self.set_rb_and_save(pool, "state", self.state_rb().or(ST_AUTH)).await
    }

    pub async fn auth_off(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        self.set_rb_and_save(pool, "state", self.state_rb().and(!ST_AUTH)).await
    }

    /// `Player.auth_off_all` (server start).
    pub async fn auth_off_all(pool: &SqlitePool) -> sqlx::Result<()> {
        // `.all{}` loads every row first, then saves each loaded object.
        let ps: Vec<Player> = sqlx::query_as(&format!("SELECT {COLUMNS} FROM players WHERE state >= ?"))
            .bind(ST_AUTH)
            .fetch_all(pool)
            .await?;
        for mut p in ps {
            p.auth_off(pool).await?;
        }
        Ok(())
    }

    /// `Player.logout_all` (server shutdown).
    pub async fn logout_all(pool: &SqlitePool) -> sqlx::Result<()> {
        // `.all{}` loads every row first, then logs out each loaded object.
        let ps: Vec<Player> = sqlx::query_as(&format!("SELECT {COLUMNS} FROM players WHERE state = ?"))
            .bind(ST_LOGIN)
            .fetch_all(pool)
            .await?;
        for mut p in ps {
            p.logout(pool, false).await?;
        }
        Ok(())
    }

    pub async fn pass_failed(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        self.set_rb_and_save(pool, "penalty", self.penalty_rb().or(PN_PASS_FAIL)).await
    }

    /// `t` is nil when the field was missing from the packet.
    pub async fn update_played_tutorial(&mut self, pool: &SqlitePool, t: Option<i64>) -> sqlx::Result<()> {
        if self.tutorial == t {
            return Ok(());
        }
        self.tutorial = t;
        self.save_ints(pool, &[("tutorial", t)]).await
    }

    /// `current_avatar` when it has an id: the player's first avatar, as a
    /// model without events.
    async fn current_avatar(&self, pool: &SqlitePool) -> anyhow::Result<Option<LiveAvatar>> {
        let aid: Option<i64> =
            sqlx::query_scalar("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1").bind(self.id).fetch_optional(pool).await?;
        let Some(aid) = aid else { return Ok(None) };
        let Some(mut a) = LiveAvatar::load(pool, aid).await? else { return Ok(None) };
        a.ach.no_event = true;
        Ok(Some(a))
    }

    /// `comeback?`
    fn is_comeback(&self) -> bool {
        self.penalty_rb().bit(PN_COMEBACK)
    }

    /// `comebacked?`: away for longer than `COMEBACK_CHECK_PERIOD`.
    fn comebacked(&self) -> bool {
        if !COMEBACK_EVENT {
            return false;
        }
        let check_date = time::now() - chrono::Duration::seconds(COMEBACK_CHECK_PERIOD);
        match self.logout_at.as_deref().and_then(time::parse) {
            Some(t) => t < check_date,
            None => false,
        }
    }

    /// `comeback_succeed`: every friend gets `COMEBACK_SEND_PRESENTS`.
    async fn comeback_succeed(&self, pool: &SqlitePool, avatar_name: &str) -> anyhow::Result<bool> {
        let mut ret = false;
        for (a, b, t) in crate::db::profound::friend_links(pool, self.id, self.server_type).await? {
            if t != Some(crate::db::social::TYPE_FRIEND) {
                continue;
            }
            let other = if a == Some(self.id) { b } else { a };
            let pl = match other {
                Some(o) => Player::find(pool, o).await?,
                None => None,
            };
            let Some(pl) = pl else { continue };
            let mut notice_str = format!("{avatar_name},");
            let pre_no_set: Vec<String> = COMEBACK_SEND_PRESENTS.iter().map(|p| p.to_string()).collect();
            match pl.current_avatar(pool).await? {
                Some(mut av) => {
                    for pre in COMEBACK_SEND_PRESENTS {
                        av.ach_live().get_item(pre).await?;
                        av.sync().await?;
                        ret = true;
                    }
                    notice_str += &pre_no_set.join(",");
                    tracing::info!("<UID:{}>: [player.comeback_succeed]{}: {notice_str}", self.id, pl.id);
                    av.write_notice(NOTICE_TYPE_COMEBK_SUCC, &notice_str).await?;
                }
                None => {
                    // A friend without an avatar is an unsaved `Avatar.new`:
                    // the items are stored without an owner, then the
                    // `refresh` of `write_notice` raises.
                    for pre in COMEBACK_SEND_PRESENTS {
                        // `get_item`: `if AvatarItem[item_id]`, then `AvatarItem[item_id].id`.
                        let item = crate::db::model_cache::lookup(pool, &crate::db::model_cache::AVATAR_ITEM, pre).await?;
                        if item.is_some() {
                            crate::db::model_cache::lookup(pool, &crate::db::model_cache::AVATAR_ITEM, pre)
                                .await?
                                .ok_or_else(|| anyhow::anyhow!("undefined method `id' for nil:NilClass"))?;
                            let (st_c, st_u) = crate::time::save_stamps();
                            sqlx::query("INSERT INTO item_inventories (avatar_id, avatar_item_id, state, server_type, created_at, updated_at) VALUES (NULL, ?, 0, NULL, ?, ?)")
                                .bind(pre)
                                .bind(&st_c)
                                .bind(&st_u)
                                .execute(pool)
                                .await?;
                        }
                    }
                    notice_str += &pre_no_set.join(",");
                    tracing::info!("<UID:{}>: [player.comeback_succeed]{}: {notice_str}", self.id, pl.id);
                    anyhow::bail!("Record not found");
                }
            }
        }
        Ok(ret)
    }

    /// `login(ip, s_key)`. The comeback presents and the random sale are
    /// behind `COMEBACK_EVENT` / `RANDOM_SALE_FLAG`, both `false` in the
    /// shipped locale constants.
    pub async fn login(&mut self, pool: &SqlitePool, ip: &str, s_key: &str) -> anyhow::Result<bool> {
        if !self.is_auth() {
            return Ok(false);
        }
        let (ip_was, key_was, state_was) = (self.last_ip.clone(), self.session_key.clone(), self.state_rb());
        self.last_ip = Some(ip.to_string());
        self.session_key = Some(s_key.to_string());
        if self.is_login() {
            tracing::info!("Player: Login(pushout) id:{}", self.id);
        } else {
            let v = self.state_rb().or(ST_LOGIN);
            self.set_state_rb(v);
            tracing::info!("Player: Login id:{}", self.id);
            // Both branches read constants that are off; the avatar is only
            // looked up when one of them can run.
            if COMEBACK_EVENT || RANDOM_SALE_FLAG {
                if let Some(mut av) = self.current_avatar(pool).await? {
                    // Back after a long absence.
                    if !self.is_comeback() && self.comebacked() {
                        let name = av.row.name.clone().unwrap_or_default();
                        self.comeback_succeed(pool, &name).await?;
                        let mut notice_str = format!("{name},");
                        let mut pre_no_set = Vec::new();
                        for (ty, id, num, sct) in COMEBACKED_PRESENTS {
                            let mut is_set_pre = true;
                            for _ in 0..num {
                                match ty {
                                    TG_AVATAR_ITEM => {
                                        av.ach_live().get_item(id).await?;
                                        av.sync().await?;
                                    }
                                    TG_AVATAR_PART => {
                                        let r = av.ach_live().get_part(id, true).await?;
                                        av.sync().await?;
                                        if r == ERROR_PARTS_DUPE {
                                            is_set_pre = false;
                                        }
                                    }
                                    TG_SLOT_CARD => {
                                        av.ach_live().get_slot_card(Some(sct), id, true).await?;
                                        av.sync().await?;
                                    }
                                    _ => {}
                                }
                            }
                            if is_set_pre {
                                pre_no_set.push(format!("{ty}_{id}_{num}_{sct}"));
                            }
                        }
                        notice_str += &pre_no_set.join(",");
                        av.write_notice(NOTICE_TYPE_COMEBKED_SUCC, &notice_str).await?;
                        // comeback: its save_changes stores every pending column.
                        let p = self.penalty_rb().or(PN_COMEBACK);
                        self.set_penalty_rb(p);
                        self.validate(pool).await?;
                        let now = time::format(time::now());
                        crate::db::require_one(sqlx::query("UPDATE players SET last_ip = ?, session_key = ?, state = ?, penalty = ?, updated_at = ? WHERE id = ?")
                            .bind(&self.last_ip)
                            .bind(&self.session_key)
                            .bind(self.state)
                            .bind(self.penalty)
                            .bind(&now)
                            .bind(self.id)
                            .execute(pool)
                            .await?.rows_affected(), "update")?;
                        self.updated_at = Some(now);
                    }
                    if RANDOM_SALE_FLAG {
                        use chrono::Datelike;
                        let now = time::now();
                        // is_sale_time
                        let sale = av.row.sale_limit_at.as_deref().and_then(time::parse).is_some_and(|limit| now <= limit);
                        let login_at = self.login_at.as_deref().and_then(time::parse);
                        if !sale && login_at.is_none_or(|t| t.yday() != now.ordinal() as i32) {
                            let r = crate::rule::rng::kernel_below(RANDOM_SALE_PROBABILITY as u64) as i64;
                            if r == 0 {
                                av.write_notice(NOTICE_TYPE_SALE_START, &format!("{SALE_TYPE_TEN},{RANDOM_SALE_TIME}")).await?;
                                tracing::info!("Player: RandomSaleStartSet id:{}", self.id);
                            }
                        }
                    }
                }
            }
        }
        // auth_off saves every pending change at once (`save_changes`: the
        // columns whose value changed).
        let v = self.state_rb().and(!ST_AUTH);
        self.set_state_rb(v);
        let (ip_ch, key_ch, state_ch) = (self.last_ip != ip_was, self.session_key != key_was, self.state_rb() != state_was);
        if ip_ch || key_ch || state_ch {
            let mut set = Vec::new();
            if ip_ch {
                set.push("last_ip = ?");
            }
            if key_ch {
                set.push("session_key = ?");
            }
            if state_ch {
                set.push("state = ?");
            }
            self.validate(pool).await?;
            let now = time::format(time::now());
            let sql = format!("UPDATE players SET {}, updated_at = ? WHERE id = ?", set.join(", "));
            let mut q = sqlx::query(&sql);
            if ip_ch {
                q = q.bind(&self.last_ip);
            }
            if key_ch {
                q = q.bind(&self.session_key);
            }
            if state_ch {
                q = q.bind(self.state);
            }
            crate::db::require_one(q.bind(&now).bind(self.id).execute(pool).await?.rows_affected(), "update")?;
            self.updated_at = Some(now);
        }
        Ok(true)
    }

    /// `logout(pushout = false)`. Reloads the row first, like Ruby's `refresh`.
    pub async fn logout(&mut self, pool: &SqlitePool, pushout: bool) -> sqlx::Result<bool> {
        self.refresh(pool).await?;
        if !self.is_login() {
            return Ok(false);
        }
        // `save_changes` writes only the columns whose value changed.
        let (login_was, logout_was, total_was, state_was) =
            (self.login_at.clone(), self.logout_at.clone(), self.total_time.clone(), self.state_rb());
        let now = time::now();
        self.logout_at = Some(time::format(now));
        // count_total_time
        // count_total_time also stores created_at as login_at when it is unset.
        if self.login_at.is_none() {
            self.login_at = self.created_at.clone();
        }
        let login_at = self.login_at.as_deref().and_then(time::parse);
        let Some(login_at) = login_at else {
            // `Time - nil` raises TypeError; nothing is saved.
            return Err(sqlx::Error::Protocol("nil can't be coerced into Time".into()));
        };
        // `logout_at - login_at`: a Float
        let secs = crate::rtime::RTime::from(now).minus(&login_at);
        // `nil + x` raises for a NULL total_time.
        let Some(total) = self.total_time.as_ref() else {
            return Err(sqlx::Error::Protocol("undefined method `+' for nil:NilClass".into()));
        };
        // Integer + Float is a Float (a Bignum through `big2dbl`); the
        // Integer column setter then typecasts it with `Integer()`.
        let total = match num_traits::ToPrimitive::to_i64(total) {
            Some(i) if crate::rtime::fixnum_i64(i) => i as f64,
            _ => crate::rtime::big2dbl(total),
        } + secs;
        let Some(total) = crate::rtime::float_to_i(total) else {
            return Err(sqlx::Error::Protocol(if total.is_nan() { "NaN" } else if total > 0.0 { "Infinity" } else { "-Infinity" }.into()));
        };
        self.total_time = Some(total);
        if pushout {
            tracing::info!("Player: Logout(pushout) id:{}", self.id);
        } else {
            let v = self.state_rb().and(!ST_LOGIN);
            self.set_state_rb(v);
            tracing::info!("Player: Logout id:{}", self.id);
        }
        let mut set = Vec::new();
        if self.login_at != login_was {
            set.push("login_at = ?");
        }
        if self.logout_at != logout_was {
            set.push("logout_at = ?");
        }
        if self.total_time != total_was {
            set.push("total_time = ?");
        }
        if self.state_rb() != state_was {
            set.push("state = ?");
        }
        if set.is_empty() {
            return Ok(true);
        }
        self.validate(pool).await?;
        let now_s = time::format(time::now());
        let sql = format!("UPDATE players SET {}, updated_at = ? WHERE id = ?", set.join(", "));
        let mut q = sqlx::query(&sql);
        if self.login_at != login_was {
            q = q.bind(crate::db::time_literal(&self.login_at));
        }
        if self.logout_at != logout_was {
            q = q.bind(&self.logout_at);
        }
        if self.total_time != total_was {
            q = crate::db::bind_big(q, self.total_time.as_ref());
        }
        if self.state_rb() != state_was {
            q = q.bind(self.state);
        }
        crate::db::require_one_sqlx(q.bind(&now_s).bind(self.id).execute(pool).await?.rows_affected(), "update")?;
        self.updated_at = Some(now_s);
        Ok(true)
    }
}
