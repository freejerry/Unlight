//! The Lobby server's `@avatar`: one `Avatar` model kept for the whole
//! connection, with Sequel's association caches (`chara_card_decks`,
//! `avatar_notice`, `achievement_inventories`) that stay stale until the next
//! `refresh`. Ports the parts of `model/avatar.rb` the Lobby commands use.
//!
//! Every event the Ruby model fires (`@event.*_event`) is pushed to
//! `ach.events` so the server sends them in the original order.

use sqlx::{FromRow, SqlitePool};

use crate::db::achievement::{AchEvent, Achievements};
use crate::time;

pub const SALE_TYPE_ROOKIE: i64 = 0;
pub const NOTICE_TYPE_INVITE_SUCC: i64 = 8;
pub const NOTICE_TYPE_SALE_START: i64 = 13;
pub const NOTICE_TYPE_GET_SELECTABLE_ITEM: i64 = 26;
/// `PRF_NOTICE_TYPES`.
pub const PRF_NOTICE_TYPES: [i64; 5] = [15, 16, 17, 18, 19];
pub const FREE_DUEL_COUNT: i64 = 3;
pub const DECK_MAX: i64 = 11;
const RM_ITEM_DECK_ID: [i64; 3] = [327, 2207, 3222];
const DECK_ITEM_ID: [i64; 3] = [85, 86, 87];
const ITEM_STATE_NOT_USE: i64 = 0;
const PAYMENT_LOG_STATE_PAYED: i64 = 1;

#[derive(Debug, Clone, FromRow)]
pub struct Row {
    pub id: i64,
    pub name: Option<String>,
    pub player_id: Option<i64>,
    pub gems: Option<i64>,
    pub exp: Option<i64>,
    pub level: Option<i64>,
    pub energy: Option<i64>,
    pub energy_max: Option<i64>,
    pub recovery_interval: Option<i64>,
    pub current_deck: Option<i64>,
    pub win: Option<i64>,
    pub lose: Option<i64>,
    pub draw: Option<i64>,
    pub point: Option<i64>,
    pub quest_point: Option<i64>,
    pub free_duel_count: Option<i64>,
    pub friend_max: Option<i64>,
    pub sale_type: Option<i64>,
    pub sale_limit_at: Option<String>,
    pub favorite_chara_id: Option<i64>,
    pub server_type: Option<i64>,
    pub last_recovery_at: Option<String>,
    pub created_at: Option<String>,
}

const COLS: &str = "id, name, player_id, gems, exp, level, energy, energy_max, recovery_interval, current_deck, \
     win, lose, draw, point, quest_point, free_duel_count, friend_max, sale_type, sale_limit_at, favorite_chara_id, \
     server_type, last_recovery_at, created_at";

#[derive(Debug, Clone, FromRow)]
pub struct DeckRow {
    pub id: i64,
    pub name: Option<String>,
    pub level: Option<i64>,
    pub exp: Option<i64>,
}

/// A value written by `save_changes`.
pub enum Val {
    I(Option<i64>),
    S(Option<String>),
}

fn n(v: Option<i64>) -> i64 {
    v.unwrap_or(0)
}

/// Seconds between two times, as Ruby's `Time - Time` (a Float).
fn secs(d: chrono::Duration) -> f64 {
    d.num_microseconds().unwrap_or(0) as f64 / 1e6
}

/// Ruby `String#split` (trailing empty fields dropped).
fn ruby_split<'a>(s: &'a str, sep: &str) -> Vec<&'a str> {
    if s.is_empty() {
        return Vec::new();
    }
    let mut v: Vec<&str> = s.split(sep).collect();
    while v.last() == Some(&"") {
        v.pop();
    }
    v
}

/// The type number of a notice entry (`"type:body"`).
fn notice_type(mes: &str) -> i64 {
    ruby_split(mes, ":").first().map_or(0, |t| crate::db::achievement::ruby_to_i(t))
}

pub struct LiveAvatar {
    pool: SqlitePool,
    pub row: Row,
    decks: Option<Vec<DeckRow>>,
    /// `avatar_notice` (`Some(None)`: loaded, no row).
    notice: Option<Option<(i64, String)>>,
    pub ach: Achievements,
}

impl LiveAvatar {
    pub async fn load(pool: &SqlitePool, avatar_id: i64) -> anyhow::Result<Option<Self>> {
        let Some(row) = Self::fetch(pool, avatar_id).await? else { return Ok(None) };
        let ach = Achievements::new(pool, avatar_id).await?;
        Ok(Some(Self { pool: pool.clone(), row, decks: None, notice: None, ach }))
    }

    async fn fetch(pool: &SqlitePool, id: i64) -> sqlx::Result<Option<Row>> {
        sqlx::query_as(&format!("SELECT {COLS} FROM avatars WHERE id = ?")).bind(id).fetch_optional(pool).await
    }

    pub fn id(&self) -> i64 {
        self.row.id
    }

    /// `refresh`: reload the row and drop every cached association.
    pub async fn refresh(&mut self) -> anyhow::Result<()> {
        if let Some(r) = Self::fetch(&self.pool, self.row.id).await? {
            self.row = r;
        }
        self.decks = None;
        self.notice = None;
        self.ach.refresh();
        self.ach.refreshed = false;
        Ok(())
    }

    /// Pick up a refresh the achievement engine did on the shared avatar.
    pub async fn sync(&mut self) -> anyhow::Result<()> {
        if self.ach.refreshed {
            self.refresh().await?;
        }
        Ok(())
    }

    /// `save_changes` of the given columns (also refreshes `updated_at`).
    pub async fn save(&self, cols: &[(&str, Val)]) -> anyhow::Result<()> {
        if cols.is_empty() {
            return Ok(());
        }
        let set: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
        let sql = format!("UPDATE avatars SET {}, updated_at = ? WHERE id = ?", set.join(", "));
        let mut q = sqlx::query(&sql);
        for (_, v) in cols {
            q = match v {
                Val::I(i) => q.bind(*i),
                Val::S(s) => q.bind(s.clone()),
            };
        }
        q.bind(time::format(time::now())).bind(self.row.id).execute(&self.pool).await?;
        Ok(())
    }

    fn push(&mut self, e: AchEvent) {
        self.ach.events.push(e);
    }

    // ---- decks ------------------------------------------------------------

    /// `chara_card_decks` (cached).
    pub async fn decks(&mut self) -> anyhow::Result<&Vec<DeckRow>> {
        if self.decks.is_none() {
            let d = sqlx::query_as("SELECT id, name, level, exp FROM chara_card_decks WHERE avatar_id = ? ORDER BY id")
                .bind(self.row.id)
                .fetch_all(&self.pool)
                .await?;
            self.decks = Some(d);
        }
        Ok(self.decks.as_ref().unwrap())
    }

    fn current_deck(&self) -> i64 {
        n(self.row.current_deck)
    }

    /// `chara_card_decks[current_deck]`; Ruby raises on a missing deck.
    async fn current_deck_row(&mut self) -> anyhow::Result<DeckRow> {
        let cd = self.current_deck();
        let d = self.decks().await?;
        usize::try_from(cd).ok().and_then(|i| d.get(i)).cloned().ok_or_else(|| anyhow::anyhow!("no deck {cd}"))
    }

    /// `duel_deck` (refreshes first).
    pub async fn duel_deck(&mut self) -> anyhow::Result<DeckRow> {
        self.refresh().await?;
        self.current_deck_row().await
    }

    /// `update_current_deck_index(index)`.
    pub async fn update_current_deck_index(&mut self, index: i64) -> anyhow::Result<()> {
        if 0 < index && self.decks().await?.get(index as usize).is_some() && self.row.current_deck != Some(index) {
            self.row.current_deck = Some(index);
            self.save(&[("current_deck", Val::I(Some(index)))]).await?;
        }
        Ok(())
    }

    /// `update_deck_name(index, name)`; Ruby raises for the binder or a missing deck.
    pub async fn update_deck_name(&mut self, index: i64, name: &str) -> anyhow::Result<()> {
        let decks = self.decks().await?;
        if 0 < index && (index as usize) < decks.len() {
            let d = &mut self.decks.as_mut().unwrap()[index as usize];
            if d.name.as_deref() != Some(name) {
                d.name = Some(name.to_string());
                sqlx::query("UPDATE chara_card_decks SET name = ?, updated_at = ? WHERE id = ?")
                    .bind(name)
                    .bind(time::format(time::now()))
                    .bind(d.id)
                    .execute(&self.pool)
                    .await?;
            }
            Ok(())
        } else {
            anyhow::bail!("undefined deck")
        }
    }

    /// `delete_deck(index)` (refreshes afterwards).
    pub async fn delete_deck(&mut self, index: i64) -> anyhow::Result<bool> {
        let decks = self.decks().await?.clone();
        let ret = if index > 0 && (index as usize) < decks.len() && decks.len() > 2 {
            let id = decks[index as usize].id;
            destroy_deck(&self.pool, id, decks[0].id).await?;
            true
        } else {
            false
        };
        self.refresh().await?;
        Ok(ret)
    }

    /// `decks_num` (refreshes first).
    pub async fn decks_num(&mut self) -> anyhow::Result<i64> {
        self.refresh().await?;
        Ok(self.decks().await?.len() as i64)
    }

    /// `get_all_deck_num_include_payment_log`.
    pub async fn get_all_deck_num_include_payment_log(&mut self) -> anyhow::Result<i64> {
        let now = self.decks_num().await?;
        let rm = RM_ITEM_DECK_ID.map(|i| i.to_string()).join(",");
        let (paid,): (Option<i64>,) = sqlx::query_as(&format!(
            "SELECT SUM(num) FROM payment_logs WHERE player_id = ? AND result = ? AND real_money_item_id IN ({rm})"
        ))
        .bind(self.row.player_id)
        .bind(PAYMENT_LOG_STATE_PAYED)
        .fetch_one(&self.pool)
        .await?;
        let di = DECK_ITEM_ID.map(|i| i.to_string()).join(",");
        let (items,): (i64,) = sqlx::query_as(&format!(
            "SELECT COUNT(*) FROM item_inventories WHERE avatar_id = ? AND avatar_item_id IN ({di}) AND state = ?"
        ))
        .bind(self.row.id)
        .bind(ITEM_STATE_NOT_USE)
        .fetch_one(&self.pool)
        .await?;
        Ok(now + paid.unwrap_or(0) + items)
    }

    // ---- energy -----------------------------------------------------------

    fn recovery_interval(&self) -> i64 {
        n(self.row.recovery_interval).max(1)
    }

    fn energy_max_p(&self) -> bool {
        self.row.energy == self.row.energy_max
    }

    /// `get_next_recovery_time(r)`.
    pub async fn get_next_recovery_time(&mut self, r: bool) -> anyhow::Result<i64> {
        if r {
            self.refresh().await?;
        }
        let mut ret = 0;
        if let (Some(last), false) = (self.row.last_recovery_at.as_deref().and_then(time::parse), self.energy_max_p()) {
            let t = time::now();
            let mut last = last;
            if last > t {
                last = t;
                self.row.last_recovery_at = Some(time::format(t));
                self.save(&[("last_recovery_at", Val::S(self.row.last_recovery_at.clone()))]).await?;
            }
            ret = self.recovery_interval() - secs(t - last) as i64;
        }
        Ok(ret.max(0))
    }

    /// `use_energy_event(r)`: `[energy, get_next_recovery_time(r)]`.
    pub async fn use_energy_event(&mut self, r: bool) -> anyhow::Result<()> {
        if r {
            self.refresh().await?;
        }
        let next = self.get_next_recovery_time(r).await?;
        let e = n(self.row.energy);
        self.push(AchEvent::Energy(e, next));
        Ok(())
    }

    /// `use_free_duel_count_event(r)`.
    pub async fn use_free_duel_count_event(&mut self, r: bool) -> anyhow::Result<()> {
        if r {
            self.refresh().await?;
        }
        let f = n(self.row.free_duel_count);
        self.push(AchEvent::FreeDuelCount(f));
        Ok(())
    }

    /// `recovery_energy(x, r)`.
    async fn recovery_energy(&mut self, x: i64, r: bool) -> anyhow::Result<bool> {
        if r {
            self.refresh().await?;
        }
        if n(self.row.energy_max) > n(self.row.energy) {
            let e = (n(self.row.energy) + x).min(n(self.row.energy_max));
            if self.row.energy != Some(e) {
                self.row.energy = Some(e);
                self.save(&[("energy", Val::I(Some(e)))]).await?;
            }
            self.use_energy_event(false).await?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// `energy_recovery_check(r)`.
    pub async fn energy_recovery_check(&mut self, r: bool) -> anyhow::Result<()> {
        if r {
            self.refresh().await?;
        }
        if self.energy_max_p() {
            return Ok(());
        }
        let now = time::now();
        let t = match self.row.last_recovery_at.as_deref().and_then(time::parse) {
            Some(last) => secs(now - last),
            None => {
                self.row.last_recovery_at = Some(time::format(now));
                self.save(&[("last_recovery_at", Val::S(self.row.last_recovery_at.clone()))]).await?;
                0.0
            }
        };
        // Float#divmod
        let i = self.recovery_interval() as f64;
        let q = (t / i).floor();
        let m = t - q * i;
        if q > 0.0 {
            self.recovery_energy(q as i64, false).await?;
            let last = time::now() - chrono::Duration::microseconds((m * 1e6) as i64);
            self.row.last_recovery_at = Some(time::format(last));
            self.save(&[("last_recovery_at", Val::S(self.row.last_recovery_at.clone()))]).await?;
            let remain = if self.energy_max_p() { 0 } else { (i - m) as i64 };
            self.push(AchEvent::Energy(n(self.row.energy), remain));
        } else {
            self.push(AchEvent::Energy(n(self.row.energy), (i - m) as i64));
        }
        Ok(())
    }

    /// `update_check(r)`.
    pub async fn update_check(&mut self, r: bool) -> anyhow::Result<()> {
        let old = self.row.clone();
        let deck = self.current_deck_row().await?;
        let _ = (deck.level, deck.exp);
        self.energy_recovery_check(r).await?;
        let row = self.row.clone();
        if old.exp != row.exp {
            self.push(AchEvent::Exp(n(row.exp)));
        }
        if old.gems != row.gems {
            self.push(AchEvent::Gems(n(row.gems)));
        }
        self.use_energy_event(false).await?;
        self.use_free_duel_count_event(false).await?;
        if old.energy_max != row.energy_max {
            self.push(AchEvent::EnergyMax(n(row.energy_max)));
        }
        if old.level != row.level {
            self.push(AchEvent::LevelUp(n(row.level)));
        }
        if old.win != row.win || old.lose != row.lose || old.draw != row.draw || old.point != row.point {
            self.push(AchEvent::Result([n(row.point), n(row.win), n(row.lose), n(row.draw)]));
        }
        let d = self.duel_deck().await?;
        self.push(AchEvent::DeckExp(n(d.exp)));
        let d = self.duel_deck().await?;
        self.push(AchEvent::DeckLevelUp(n(d.level)));
        Ok(())
    }

    /// `reset_free_duel_count`.
    pub async fn reset_free_duel_count(&mut self) -> anyhow::Result<()> {
        if self.row.free_duel_count != Some(FREE_DUEL_COUNT) {
            self.row.free_duel_count = Some(FREE_DUEL_COUNT);
            self.save(&[("free_duel_count", Val::I(Some(FREE_DUEL_COUNT)))]).await?;
        }
        self.use_free_duel_count_event(true).await
    }

    // ---- sale / favorite --------------------------------------------------

    /// `get_sale_limit_rest_time(r)`.
    pub async fn get_sale_limit_rest_time(&mut self, r: bool) -> anyhow::Result<i64> {
        if r {
            self.refresh().await?;
        }
        Ok(self.sale_rest())
    }

    fn sale_rest(&self) -> i64 {
        match self.row.sale_limit_at.as_deref().and_then(time::parse) {
            Some(limit) => {
                let now = time::now();
                if now <= limit {
                    secs(limit - now) as i64
                } else {
                    0
                }
            }
            None => 0,
        }
    }

    /// `is_sale_time`.
    fn is_sale_time(&self) -> bool {
        self.row.sale_limit_at.as_deref().and_then(time::parse).is_some_and(|l| time::now() <= l)
    }

    /// `set_sale_limit(set_time, type)`.
    pub async fn set_sale_limit(&mut self, set_time: i64, kind: i64) -> anyhow::Result<()> {
        if !self.is_sale_time() || kind == SALE_TYPE_ROOKIE {
            self.row.sale_type = Some(kind);
            self.row.sale_limit_at = Some(time::format(time::now() + chrono::Duration::seconds(set_time)));
            self.save(&[("sale_type", Val::I(Some(kind))), ("sale_limit_at", Val::S(self.row.sale_limit_at.clone()))])
                .await?;
            let rest = self.get_sale_limit_rest_time(true).await?;
            self.push(AchEvent::StartSale(kind, rest));
        }
        Ok(())
    }

    /// `set_favorite_chara_id(id)`.
    pub async fn set_favorite_chara_id(&mut self, id: i64) -> anyhow::Result<()> {
        if self.row.favorite_chara_id != Some(id) {
            self.row.favorite_chara_id = Some(id);
            self.save(&[("favorite_chara_id", Val::I(Some(id)))]).await?;
        }
        self.push(AchEvent::FavoriteChara(id));
        Ok(())
    }

    // ---- notices ----------------------------------------------------------

    /// `avatar_notice` (cached).
    async fn notice_row(&mut self) -> anyhow::Result<Option<(i64, String)>> {
        if self.notice.is_none() {
            let r: Option<(i64, Option<String>)> =
                sqlx::query_as("SELECT id, body FROM avatar_notices WHERE avatar_id = ? ORDER BY id LIMIT 1")
                    .bind(self.row.id)
                    .fetch_optional(&self.pool)
                    .await?;
            self.notice = Some(r.map(|(id, b)| (id, b.unwrap_or_default())));
        }
        Ok(self.notice.clone().unwrap())
    }

    /// `AvatarNotice#refresh` of the cached notice, then its body.
    async fn notice_reload(&mut self, id: i64) -> anyhow::Result<String> {
        let r: Option<(Option<String>,)> =
            sqlx::query_as("SELECT body FROM avatar_notices WHERE id = ?").bind(id).fetch_optional(&self.pool).await?;
        let body = r.and_then(|r| r.0).unwrap_or_default();
        self.notice = Some(Some((id, body.clone())));
        Ok(body)
    }

    async fn notice_save(&mut self, id: i64, old: &str, body: String) -> anyhow::Result<()> {
        if old != body {
            sqlx::query("UPDATE avatar_notices SET body = ?, updated_at = ? WHERE id = ?")
                .bind(&body)
                .bind(time::format(time::now()))
                .bind(id)
                .execute(&self.pool)
                .await?;
        }
        self.notice = Some(Some((id, body)));
        Ok(())
    }

    /// `get_notice`.
    pub async fn get_notice(&mut self) -> anyhow::Result<String> {
        Ok(self.notice_row().await?.map(|n| n.1).unwrap_or_default())
    }

    /// `AvatarNotice#get_type_message(types)` (`other == false`) and
    /// `get_other_type_message(types)` (`other == true`). Moves the selected
    /// entries to the end of the body and returns them.
    async fn type_message(&mut self, id: i64, types: &[i64], other: bool) -> anyhow::Result<String> {
        let body = self.notice_reload(id).await?;
        let (mut ret, mut leave) = (Vec::new(), Vec::new());
        for mes in ruby_split(&body, "|") {
            if types.contains(&notice_type(mes)) != other {
                ret.push(mes.to_string());
            } else {
                leave.push(mes.to_string());
            }
        }
        let joined = ret.join("|");
        leave.extend(ret);
        self.notice_save(id, &body, leave.join("|")).await?;
        Ok(joined)
    }

    /// `AvatarNotice#clear_body(n)`: pops `n` entries off the end.
    async fn clear_body(&mut self, id: i64, count: i64) -> anyhow::Result<Vec<Option<String>>> {
        let body = self.notice_reload(id).await?;
        let mut s: Vec<String> = ruby_split(&body, "|").into_iter().map(String::from).collect();
        let ret: Vec<Option<String>> = (0..count.max(0)).map(|_| s.pop()).collect();
        self.notice_save(id, &body, s.join("|")).await?;
        Ok(ret)
    }

    /// `clear_notice(n, args)`.
    pub async fn clear_notice(&mut self, count: i64) -> anyhow::Result<()> {
        let Some((id, _)) = self.notice_row().await? else { return Ok(()) };
        let mut keep = PRF_NOTICE_TYPES.to_vec();
        keep.push(NOTICE_TYPE_GET_SELECTABLE_ITEM);
        self.type_message(id, &keep, true).await?;
        for nc in self.clear_body(id, count).await?.into_iter().flatten() {
            let a = ruby_split(&nc, ":");
            match a.first().map_or(0, |t| crate::db::achievement::ruby_to_i(t)) {
                NOTICE_TYPE_SALE_START => {
                    let last = a.last().copied().unwrap_or("");
                    let mut p = ruby_split(last, ",").into_iter();
                    let kind = p.next().map_or(0, crate::db::achievement::ruby_to_i);
                    let t = p.next().map_or(0, crate::db::achievement::ruby_to_i);
                    self.set_sale_limit(t, kind).await?;
                }
                NOTICE_TYPE_INVITE_SUCC => {
                    let lists = self.ach.info_set().await?;
                    self.sync().await?;
                    self.push(AchEvent::Update(crate::db::achievement::InfoLists::from_strings(lists)));
                }
                _ => {}
            }
        }
        Ok(())
    }

    /// `get_profound_notice`.
    pub async fn get_profound_notice(&mut self) -> anyhow::Result<String> {
        let Some((id, _)) = self.notice_row().await? else { return Ok(String::new()) };
        self.type_message(id, &PRF_NOTICE_TYPES, false).await
    }

    /// `profound_notice_clear(n)`.
    pub async fn profound_notice_clear(&mut self, count: i64) -> anyhow::Result<()> {
        let Some((id, _)) = self.notice_row().await? else { return Ok(()) };
        self.type_message(id, &PRF_NOTICE_TYPES, false).await?;
        self.clear_body(id, count).await?;
        Ok(())
    }
}

/// `CharaCardDeck#destroy`: `before_destroy` moves the deck's chara cards to
/// the binder; its slot cards keep pointing at the deleted deck, as in the original.
async fn destroy_deck(pool: &SqlitePool, deck_id: i64, binder_id: i64) -> anyhow::Result<()> {
    let now = time::format(time::now());
    sqlx::query("UPDATE card_inventories SET chara_card_deck_id = ?, updated_at = ? WHERE chara_card_deck_id = ?")
        .bind(binder_id)
        .bind(&now)
        .bind(deck_id)
        .execute(pool)
        .await?;
    sqlx::query("DELETE FROM chara_card_decks WHERE id = ?").bind(deck_id).execute(pool).await?;
    Ok(())
}
