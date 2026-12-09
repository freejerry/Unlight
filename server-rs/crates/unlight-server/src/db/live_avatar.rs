//! The Lobby server's `@avatar`: one `Avatar` model kept for the whole
//! connection, with Sequel's association caches (`chara_card_decks`,
//! `avatar_notice`, `achievement_inventories`) that stay stale until the next
//! `refresh`. Ports the parts of `model/avatar.rb` the Lobby commands use.
//!
//! Every event the Ruby model fires (`@event.*_event`) is pushed to
//! `ach.events` so the server sends them in the original order.

use sqlx::{FromRow, SqlitePool};

use crate::db::model_cache as mc;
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
pub const ERROR_NOT_EXIST_INVETORY: u32 = 6;
pub const ERROR_DECK_MAX: u32 = 10;
pub const ERROR_RESTRICT_CHARA: u32 = 12;
pub const ERROR_SLOT_MAX: u32 = 14;
pub const ERROR_NOT_EXIST_CHARA: u32 = 15;
pub const ERROR_NOT_EXIST_DECK: u32 = 16;
pub const ERROR_DECK_DUBBLE_CHARA: u32 = 17;
const CHARA_CARD_DECK_MAX: usize = 3;
const SCT_WEAPON: i64 = 0;
const SCT_EVENT: i64 = 2;
const SCT_EQUIP: i64 = 1;
const SLOT_MAX_WEAPON: usize = 1;
const SLOT_MAX_EVENT: usize = 6;
/// `CHARA_GROUP_MEMBERS` (weapon restrictions naming a group).
pub(crate) const CHARA_GROUP_MEMBERS: [(&str, &[i64]); 2] =
    [("regiment", &[1, 2, 3, 4, 5, 8, 10, 13, 14, 24, 25, 54, 58, 62, 66]), ("lonsbrough", &[3, 20, 27, 48])];
const PAYMENT_LOG_STATE_PAYED: i64 = 1;

#[derive(Debug, Clone, FromRow)]
pub struct Row {
    pub id: i64,
    #[sqlx(try_from = "crate::db::RawText")]
    pub name: Option<String>,
    pub player_id: Option<i64>,
    /// A Bignum after a purchase at an absurd negative price (`Integer` in Ruby).
    #[sqlx(try_from = "crate::db::BigInt")]
    pub gems: Option<i128>,
    pub exp: Option<i64>,
    pub level: Option<i64>,
    pub energy: Option<i64>,
    pub energy_max: Option<i64>,
    pub recovery_interval: Option<i64>,
    pub quest_inventory_max: Option<i64>,
    pub exp_pow: Option<i64>,
    pub gem_pow: Option<i64>,
    pub quest_find_pow: Option<i64>,
    pub current_deck: Option<i64>,
    pub win: Option<i64>,
    pub lose: Option<i64>,
    pub draw: Option<i64>,
    pub point: Option<i64>,
    pub quest_point: Option<i64>,
    pub quest_flag: Option<i64>,
    pub quest_clear_num: Option<i64>,
    pub floor_count: Option<i64>,
    pub free_duel_count: Option<i64>,
    pub friend_max: Option<i64>,
    pub part_inventory_max: Option<i64>,
    pub sale_type: Option<i64>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub sale_limit_at: Option<String>,
    pub favorite_chara_id: Option<i64>,
    pub server_type: Option<i64>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub last_recovery_at: Option<String>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub created_at: Option<String>,
}

const COLS: &str = "id, name, player_id, gems, exp, level, energy, energy_max, recovery_interval, \
     quest_inventory_max, exp_pow, gem_pow, quest_find_pow, current_deck, \
     win, lose, draw, point, quest_point, quest_flag, quest_clear_num, floor_count, free_duel_count, friend_max, part_inventory_max, sale_type, sale_limit_at, favorite_chara_id, \
     server_type, last_recovery_at, created_at";

/// A refreshed deck row applied to the cached deck object with its id.
pub(crate) fn apply_deck_reload(decks: Option<&mut Vec<DeckRow>>, r: DeckRow) {
    if let Some(d) = decks.and_then(|v| v.iter_mut().find(|d| d.id == r.id)) {
        d.name = r.name;
        d.name_bin = false;
        d.level = r.level;
        d.exp = r.exp;
        d.status = r.status;
        d.cards = None;
        d.slots = None;
    }
}

#[derive(Debug, Clone, FromRow)]
pub struct DeckRow {
    pub id: i64,
    #[sqlx(try_from = "crate::db::RawText")]
    pub name: Option<String>,
    pub level: Option<i64>,
    pub exp: Option<i64>,
    /// The deck object's `status` as loaded (or last saved through it).
    pub status: Option<i64>,
    /// `card_inventories` of this deck object (cached).
    #[sqlx(skip)]
    pub cards: Option<Vec<CardRow>>,
    /// `chara_card_slot_inventories` of this deck object (cached).
    #[sqlx(skip)]
    pub(crate) slots: Option<Vec<crate::db::combine::SlotRow>>,
    /// The cached name is a packet's ASCII-8BIT String (not the UTF-8 one
    /// Sequel read): a non-ASCII name only equals one of the same encoding.
    #[sqlx(skip)]
    pub name_bin: bool,
}

#[derive(Debug, Clone, FromRow)]
pub struct CardRow {
    pub id: i64,
    pub chara_card_deck_id: Option<i64>,
    pub chara_card_id: Option<i64>,
    pub position: Option<i64>,
}

/// Ruby `array[i]` with negative indexes counted from the end.
pub fn ruby_index(len: usize, i: i64) -> Option<usize> {
    let i = if i < 0 { i + len as i64 } else { i };
    (0..len as i64).contains(&i).then_some(i as usize)
}

/// What `sc_update_slot_card_inventory_failed` reports about the slot card.
pub struct SlotFail {
    pub inv_id: i64,
    pub deck_index: i64,
    pub deck_position: i64,
    pub card_position: i64,
}

/// A value written by `save_changes`.
pub enum Val {
    I(Option<i64>),
    S(Option<String>),
    /// An Integer that may be a Bignum (`gems`).
    B(Option<i128>),
}

pub(crate) fn n(v: Option<i64>) -> i64 {
    v.unwrap_or(0)
}

/// A column the original calls `m` on (`nil.m` raises NoMethodError).
pub(crate) fn nm(v: Option<i64>, m: &str) -> anyhow::Result<i64> {
    v.ok_or_else(|| anyhow::anyhow!("undefined method `{m}' for nil:NilClass"))
}

/// A nil column reaching `pack('N')` in a send method raises.
pub(crate) fn pk(v: Option<i64>) -> anyhow::Result<i64> {
    v.ok_or_else(|| anyhow::anyhow!("no implicit conversion of nil into Integer"))
}

/// A nil column sent as a string raises.
pub(crate) fn pk_str(v: Option<&str>) -> anyhow::Result<&str> {
    v.ok_or_else(|| anyhow::anyhow!("undefined method `bytesize' for nil:NilClass"))
}


/// Ruby `String#split` (trailing empty fields dropped).
pub(crate) fn ruby_split<'a>(s: &'a str, sep: &str) -> Vec<&'a str> {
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
    pub(crate) pool: SqlitePool,
    pub row: Row,
    pub(crate) decks: Option<Vec<DeckRow>>,
    /// Deck cost of the associated Player's current avatar for quest treasures.
    pub(crate) quest_treasure_cost: Option<i64>,
    /// No `refresh` since this object was loaded: `player.current_avatar`
    /// (Sequel's reciprocal of the login's `@player.avatars[0]`) is this object.
    pub(crate) unrefreshed: bool,
    /// `avatar_notice` (`Some(None)`: loaded, no row).
    pub(crate) notice: Option<Option<(i64, String)>>,
    /// `profound_inventories` (cached until `refresh`).
    pub(crate) prf_invs: Option<Vec<crate::db::profound::ProfoundInventory>>,
    /// `scenario_inventories` (cached until `refresh`), each with its
    /// `scenario` once read: (id, chara_id, script, priority).
    pub(crate) scenario_invs: Option<Vec<(Option<i64>, Option<crate::db::scenario::ScenarioRow>)>>,
    pub ach: Achievements,
    /// `@last_check_time` of the Clamps event.
    pub(crate) last_check_time: Option<chrono::NaiveDateTime>,
    /// `@present_has_received` of the Clamps event.
    pub(crate) present_has_received: bool,
    /// No `@event` (regist_avatar_event never ran): avatar events are dropped.
    pub(crate) events_off: bool,
    /// `@event` is nil (not just without listeners): `@event.x_event if @event`
    /// skips the event method's body too.
    pub(crate) no_event: bool,
    /// The Quest controller listens to quest_deck_state_update (its handler packs the values).
    pub(crate) quest_listener: bool,
    /// The lobby character script being played.
    pub(crate) lobby_script: crate::db::scenario::LobbyScript,
    /// Which of the avatar's value events the controller listens to: its
    /// handler packs the values, so a nil among them raises there.
    pub(crate) listen: fn(Ev) -> bool,
}

/// The avatar events that carry column values to a send method.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Ev {
    Energy,
    RemainTime,
    FreeDuelCount,
    EnergyMax,
    Exp,
    LevelUp,
    DeckExp,
    DeckLevelUp,
    Result,
    Gems,
}

/// No controller listener (the default).
pub fn listen_none(_: Ev) -> bool {
    false
}

/// `LobbyController#regist_avatar_event`: all of them.
pub fn listen_lobby(_: Ev) -> bool {
    true
}

/// `QuestController#regist_avatar_event`.
pub fn listen_quest(e: Ev) -> bool {
    matches!(e, Ev::Exp | Ev::LevelUp | Ev::EnergyMax | Ev::Gems | Ev::Energy)
}

impl LiveAvatar {
    pub async fn load(pool: &SqlitePool, avatar_id: i64) -> anyhow::Result<Option<Self>> {
        let Some(row) = Self::fetch(pool, avatar_id).await? else { return Ok(None) };
        let ach = Achievements::new(pool, avatar_id).await?;
        Ok(Some(Self {
            pool: pool.clone(),
            row,
            decks: None,
            quest_treasure_cost: None,
            unrefreshed: true,
            notice: None,
            prf_invs: None,
            scenario_invs: None,
            ach,
            last_check_time: None,
            present_has_received: false,
            events_off: false,
            no_event: false,
            quest_listener: false,
            lobby_script: Default::default(),
            listen: listen_none,
        }))
    }

    async fn fetch(pool: &SqlitePool, id: i64) -> sqlx::Result<Option<Row>> {
        let r: Option<Row> = sqlx::query_as(&format!("SELECT {COLS} FROM avatars WHERE id = ?")).bind(id).fetch_optional(pool).await?;
        if let Some(r) = &r {
            crate::db::times_ok(pool, "avatars", &[r.id]).await?;
        }
        Ok(r)
    }

    pub fn id(&self) -> i64 {
        self.row.id
    }

    /// `refresh`: reload the row and drop every cached association.
    pub async fn refresh(&mut self) -> anyhow::Result<()> {
        let r = Self::refreshed_row(&self.pool, self.row.id).await?;
        self.apply_refresh(r);
        Ok(())
    }

    /// The row `refresh` reloads (Sequel raises when it is gone).
    pub async fn refreshed_row(pool: &SqlitePool, id: i64) -> anyhow::Result<Row> {
        Self::fetch(pool, id).await?.ok_or_else(|| anyhow::anyhow!("Record not found"))
    }

    /// The rest of `refresh` with a row read by `refreshed_row`.
    pub fn apply_refresh(&mut self, r: Row) {
        self.row = r;
        self.decks = None;
        self.quest_treasure_cost = None;
        self.unrefreshed = false;
        self.notice = None;
        self.prf_invs = None;
        self.scenario_invs = None;
        self.ach_live().reset();
        self.ach.refreshed = false;
        self.ach.pending_row = None;
    }

    /// The achievement engine, reading this avatar object's current columns.
    pub fn ach_live(&mut self) -> &mut Achievements {
        self.ach.mem_row = Some(Box::new(self.row.clone()));
        // One `@avatar`: a `chara_card_decks` list this object already loaded
        // is the one the engine iterates (stale after another server's deck
        // create or delete, as in the original).
        if self.ach.decks_snap.is_none() {
            if let Some(d) = &self.decks {
                self.ach.decks_snap = Some(d.clone());
            }
        }
        &mut self.ach
    }

    /// Pick up a refresh the achievement engine did on the shared avatar.
    /// The engine read the row and dropped its own caches (achievement
    /// inventories, `avatar_notice`) when it refreshed, as in the original;
    /// what it loaded again since stays. Only this side's caches, which
    /// nothing read in between, are dropped here.
    pub async fn sync(&mut self) -> anyhow::Result<()> {
        self.sync_row().await?;
        // The engine works on this same object: a deck list it loaded is
        // this object's list, and deck objects it refreshed are these.
        if let Some(s) = self.ach.decks_snap.take() {
            if self.decks.is_none() {
                self.decks = Some(s);
            }
        }
        for r in std::mem::take(&mut self.ach.deck_reloads) {
            apply_deck_reload(self.decks.as_mut(), r);
        }
        Ok(())
    }

    async fn sync_row(&mut self) -> anyhow::Result<()> {
        if self.ach.refreshed {
            self.ach.refreshed = false;
            match self.ach.pending_row.take() {
                Some(r) => {
                    self.row = *r;
                    self.decks = None;
                    self.quest_treasure_cost = None;
                    self.unrefreshed = false;
                    self.notice = None;
                    self.prf_invs = None;
                    self.scenario_invs = None;
                }
                None => {
                    let seen = self.ach.notice_seen.take();
                    self.refresh().await?;
                    self.ach.notice_seen = seen;
                }
            }
        }
        Ok(())
    }

    /// After a raise: there is one `@avatar` in the original, so what the
    /// achievement engine refreshed or changed before the raise is this
    /// object's state too.
    pub async fn sync_after_raise(&mut self) {
        if let Err(e) = self.sync().await {
            tracing::error!("avatar sync after a raise: {e:#}");
        }
    }

    /// `save_changes` of the given columns (also refreshes `updated_at`).
    pub async fn save(&self, cols: &[(&str, Val)]) -> anyhow::Result<()> {
        if cols.is_empty() {
            return Ok(());
        }
        crate::db::avatar_validate(&self.pool, self.row.id, self.row.name.as_deref()).await?;
        let set: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
        let sql = format!("UPDATE avatars SET {}, updated_at = ? WHERE id = ?", set.join(", "));
        let mut q = sqlx::query(&sql);
        for (_, v) in cols {
            q = match v {
                Val::I(i) => q.bind(*i),
                Val::S(s) => q.bind(s.clone()),
                Val::B(b) => match crate::db::big_bind(*b) {
                    crate::db::BigVal::I(i) => q.bind(i),
                    crate::db::BigVal::F(f) => q.bind(f),
                },
            };
        }
        crate::db::require_one(q.bind(time::format(time::now())).bind(self.row.id).execute(&self.pool).await?.rows_affected(), "update")?;
        Ok(())
    }

    pub(crate) fn push(&mut self, e: AchEvent) -> anyhow::Result<()> {
        if self.events_off {
            self.ach.events.push(e);
            return Ok(());
        }
        self.ach.fire(e)
    }

    /// Fire a value event: a listened one with a nil value raises in its
    /// handler's `pack`, before anything after it runs.
    pub(crate) fn push_vals<T: Copy + Default>(&mut self, ev: Ev, vals: &[Option<T>], e: impl FnOnce(&[T]) -> AchEvent) -> anyhow::Result<()> {
        let raises = !self.events_off && (self.listen)(ev) && vals.iter().any(|v| v.is_none());
        let v: Vec<T> = vals.iter().map(|v| v.unwrap_or_default()).collect();
        let e = e(&v);
        if self.events_off {
            self.ach.events.push(e);
        } else if (self.ach.chain.idle() && !raises) || self.ach.chain.fire(crate::db::ev_chain::ev_name(&e), raises)? {
            self.ach.events.push(e);
        }
        Ok(())
    }

    // ---- decks ------------------------------------------------------------

    /// `chara_card_decks` (cached).
    pub async fn decks(&mut self) -> anyhow::Result<&Vec<DeckRow>> {
        // A refresh inside the achievement engine dropped this association too.
        Box::pin(self.sync()).await?;
        if self.decks.is_none() {
            let d = sqlx::query_as("SELECT id, name, level, exp, status FROM chara_card_decks WHERE avatar_id = ? ORDER BY id")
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
    /// `chara_card_decks[current_deck]` (a negative index counts from the end;
    /// nil raises TypeError, a missing deck is nil and its `level` raises).
    async fn current_deck_row(&mut self) -> anyhow::Result<DeckRow> {
        let Some(cd) = self.row.current_deck else { anyhow::bail!("no implicit conversion from nil to integer") };
        let d = self.decks().await?;
        ruby_index(d.len(), cd).and_then(|i| d.get(i)).cloned().ok_or_else(|| anyhow::anyhow!("undefined method for nil:NilClass (deck {cd})"))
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
            // Sequel's `[]=` compares with Ruby `!=`: the packet's binary
            // String differs from a UTF-8 one with the same non-ASCII bytes.
            let same = d.name.as_deref() == Some(name) && (name.is_ascii() || d.name_bin);
            if !same {
                d.name = Some(name.to_string());
                d.name_bin = true;
                // Sequel writes the name as a literal: SQLite rejects a NUL in it.
                crate::db::sql_literal_check(name)?;
                crate::db::require_one(sqlx::query("UPDATE chara_card_decks SET name = CAST(? AS TEXT), updated_at = ? WHERE id = ?")
                    .bind(crate::db::raw(name))
                    .bind(time::format(time::now()))
                    .bind(d.id)
                    .execute(&self.pool)
                    .await?.rows_affected(), "update")?;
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
            // before_destroy moves the deck object's cached card_inventories.
            let cards: Vec<i64> = self.deck_cards(index as usize).await?.iter().map(|c| c.id).collect();
            destroy_deck(&self.pool, id, decks[0].id, &cards).await?;
            true
        } else {
            false
        };
        self.refresh().await?;
        Ok(ret)
    }

    /// `refresh` of the deck object `id` in the cached list (what
    /// `CharaCardDeck#cards` does first): its columns are read again and its
    /// associations dropped; a deleted row raises.
    pub async fn refresh_deck(&mut self, id: i64) -> anyhow::Result<()> {
        let r: Option<DeckRow> = sqlx::query_as("SELECT id, name, level, exp, status FROM chara_card_decks WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        let Some(r) = r else { anyhow::bail!("Record not found") };
        apply_deck_reload(self.decks.as_mut(), r);
        Ok(())
    }

    /// `decks_num`: the size of the cached `chara_card_decks`.
    pub async fn decks_num(&mut self) -> anyhow::Result<i64> {
        Ok(self.decks().await?.len() as i64)
    }

    /// `get_all_deck_num_include_payment_log`.
    pub async fn get_all_deck_num_include_payment_log(&mut self) -> anyhow::Result<i64> {
        let now = self.decks_num().await?;
        let rm = RM_ITEM_DECK_ID.map(|i| i.to_string()).join(",");
        let nums: Vec<Option<i64>> = sqlx::query_scalar(&format!(
            "SELECT num FROM payment_logs WHERE player_id = ? AND result = ? AND real_money_item_id IN ({rm})"
        ))
        .bind(self.row.player_id)
        .bind(PAYMENT_LOG_STATE_PAYED)
        .fetch_all(&self.pool)
        .await?;
        // `add_num += plog.num` raises on a nil num.
        if nums.iter().any(|n| n.is_none()) {
            anyhow::bail!("nil can't be coerced into Integer");
        }
        let paid: Option<i64> = (!nums.is_empty()).then(|| nums.iter().flatten().sum());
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

    /// `get_recovery_interval`: `recovery_interval < 1 ? 1 : recovery_interval`.
    fn recovery_interval(&self) -> anyhow::Result<i64> {
        let Some(i) = self.row.recovery_interval else { anyhow::bail!("undefined method `<' for nil:NilClass") };
        Ok(i.max(1))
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
                last = t.into();
                self.row.last_recovery_at = Some(time::format(t));
                self.save(&[("last_recovery_at", Val::S(self.row.last_recovery_at.clone()))]).await?;
            }
            // `interval - (t - last).to_i` (any Integer), then `ret > 0 ? ret : 0`
            let d = crate::rtime::float_to_i(crate::rtime::RTime::from(t).minus(&last)).unwrap_or_default();
            let r = num_bigint::BigInt::from(self.recovery_interval()?) - d;
            ret = if r > 0.into() { num_traits::ToPrimitive::to_i64(&r).unwrap_or(0) } else { 0 };
        }
        Ok(ret.max(0))
    }

    /// `use_energy_event(r)`: `[energy, get_next_recovery_time(r)]`.
    pub async fn use_energy_event(&mut self, r: bool) -> anyhow::Result<()> {
        if r {
            self.refresh().await?;
        }
        let next = self.get_next_recovery_time(r).await?;
        let e = self.row.energy;
        self.push_vals(Ev::Energy, &[e, Some(next)], |v| AchEvent::Energy(v[0], v[1]))
    }

    /// `use_free_duel_count_event(r)`.
    pub async fn use_free_duel_count_event(&mut self, r: bool) -> anyhow::Result<()> {
        if r {
            self.refresh().await?;
        }
        let f = self.row.free_duel_count;
        self.push_vals(Ev::FreeDuelCount, &[f], |v| AchEvent::FreeDuelCount(v[0]))
    }

    /// `recovery_energy(x, r)`.
    pub(crate) async fn recovery_energy(&mut self, x: i64, r: bool) -> anyhow::Result<bool> {
        if r {
            self.refresh().await?;
        }
        let Some(max) = self.row.energy_max else { anyhow::bail!("undefined method `>' for nil:NilClass") };
        let Some(energy) = self.row.energy else { anyhow::bail!("comparison of Integer with nil failed") };
        if max > energy {
            let e = (energy + x).min(max);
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
            Some(last) => crate::rtime::RTime::from(now).minus(&last),
            None => {
                self.row.last_recovery_at = Some(time::format(now));
                self.save(&[("last_recovery_at", Val::S(self.row.last_recovery_at.clone()))]).await?;
                0.0
            }
        };
        // Float#divmod
        let i = self.recovery_interval()? as f64;
        let (q, m) = time::float_divmod(t, i);
        if q > 0.0 {
            // `[energy + q, max].min`: any q past the cap gives the cap.
            self.recovery_energy(q.min(1e15) as i64, false).await?;
            let last = time::sub_float_secs(time::now(), m);
            self.row.last_recovery_at = Some(time::format(last));
            self.save(&[("last_recovery_at", Val::S(self.row.last_recovery_at.clone()))]).await?;
            let remain = if self.energy_max_p() { 0 } else { (i - m) as i64 };
            self.push_vals(Ev::RemainTime, &[self.row.energy, Some(remain)], |v| AchEvent::RemainTime(v[0], v[1]))?;
        } else {
            self.push_vals(Ev::RemainTime, &[self.row.energy, Some((i - m) as i64)], |v| AchEvent::RemainTime(v[0], v[1]))?;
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
        if self.events_off {
            return Ok(());
        }
        if old.exp != row.exp {
            self.push_vals(Ev::Exp, &[row.exp], |v| AchEvent::Exp(v[0]))?;
        }
        if old.gems != row.gems {
            self.push_vals(Ev::Gems, &[row.gems], |v| AchEvent::Gems(v[0]))?;
        }
        self.use_energy_event(false).await?;
        self.use_free_duel_count_event(false).await?;
        if old.energy_max != row.energy_max {
            self.push_vals(Ev::EnergyMax, &[row.energy_max], |v| AchEvent::EnergyMax(v[0]))?;
        }
        if old.level != row.level {
            self.push_vals(Ev::LevelUp, &[row.level], |v| AchEvent::LevelUp(v[0]))?;
        }
        if old.win != row.win || old.lose != row.lose || old.draw != row.draw || old.point != row.point {
            self.push_vals(Ev::Result, &[row.point, row.win, row.lose, row.draw], |v| AchEvent::Result([v[0], v[1], v[2], v[3]]))?;
        }
        let d = self.duel_deck().await?;
        self.push_vals(Ev::DeckExp, &[d.exp], |v| AchEvent::DeckExp(v[0]))?;
        let d = self.duel_deck().await?;
        self.push_vals(Ev::DeckLevelUp, &[d.level], |v| AchEvent::DeckLevelUp(v[0]))?;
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
                    // `(limit - now).to_i`, packed as 32 bits
                    crate::rtime::float_to_i64_wrapped(limit.minus(&now.into()))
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
            self.push(AchEvent::StartSale(kind, rest))?;
        }
        Ok(())
    }

    /// `set_favorite_chara_id(id)`.
    /// `set_favorite_chara_id(nil)` up to the event.
    pub async fn set_favorite_chara_id_nil(&mut self) -> anyhow::Result<()> {
        if self.row.favorite_chara_id.is_some() {
            self.row.favorite_chara_id = None;
            self.save(&[("favorite_chara_id", Val::I(None))]).await?;
        }
        Ok(())
    }

    pub async fn set_favorite_chara_id(&mut self, id: i64) -> anyhow::Result<()> {
        if self.row.favorite_chara_id != Some(id) {
            self.row.favorite_chara_id = Some(id);
            self.save(&[("favorite_chara_id", Val::I(Some(id)))]).await?;
        }
        self.push(AchEvent::FavoriteChara(id))?;
        self.lobby_script.list = None;
        Ok(())
    }

    // ---- notices ----------------------------------------------------------

    /// `avatar_notice` (cached).
    pub(crate) async fn notice_row(&mut self) -> anyhow::Result<Option<(i64, String)>> {
        Box::pin(self.sync()).await?;
        if let Some(seen) = self.ach.notice_seen.take() {
            self.notice = Some(seen);
        }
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
        // `refresh` raises when the row is gone; every caller splits the body, and a NULL body raises there.
        let Some(r) = r else { anyhow::bail!("Record not found") };
        let Some(body) = r.0 else { anyhow::bail!("undefined method `split' for nil:NilClass") };
        self.notice = Some(Some((id, body.clone())));
        Ok(body)
    }

    async fn notice_save(&mut self, id: i64, old: &str, body: String) -> anyhow::Result<()> {
        if old != body {
            // An instance `save_changes`: `before_update` deletes the cached row.
            crate::db::model_cache::delete(&self.pool, &crate::db::model_cache::AVATAR_NOTICE, id).await?;
            crate::db::require_one(sqlx::query("UPDATE avatar_notices SET body = ?, updated_at = ? WHERE id = ?")
                .bind(&body)
                .bind(time::format(time::now()))
                .bind(id)
                .execute(&self.pool)
                .await?.rows_affected(), "update")?;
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
    pub(crate) async fn type_message(&mut self, id: i64, types: &[i64], other: bool) -> anyhow::Result<String> {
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
    pub(crate) async fn clear_body(&mut self, id: i64, count: i64) -> anyhow::Result<Vec<Option<String>>> {
        let body = self.notice_reload(id).await?;
        let mut s: Vec<String> = ruby_split(&body, "|").into_iter().map(String::from).collect();
        // `n.times { ret << s.pop }`: only the first `s.len()` pops give an
        // entry and every caller skips the nils.
        let count = count.max(0) as u64;
        let take = (count as usize).min(s.len());
        let ret: Vec<Option<String>> = (0..take).map(|_| s.pop()).collect();
        let extra = count - take as u64;
        if extra > 0 {
            // The nils are still pushed one by one: an unsigned n near 2**32
            // holds the reactor for billions of iterations while the array
            // grows by one 8-byte slot each, until memory runs out and the
            // process ends (NoMemoryError leaves EM.run) or the loop finishes.
            let run = move || {
                let mut nils: Vec<u64> = Vec::new();
                for _ in 0..extra {
                    nils.push(0);
                }
                std::hint::black_box(&nils);
            };
            if extra > 1_000_000 {
                crate::net::reactor_stall(run);
            } else {
                run();
            }
        }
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
                    let lists = self.ach_live().info_set().await?;
                    self.sync().await?;
                    self.push(AchEvent::Update(crate::db::achievement::InfoLists::from_strings(lists)))?;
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
    pub async fn profound_notice_clear(&mut self, count: Option<i64>) -> anyhow::Result<()> {
        let Some((id, _)) = self.notice_row().await? else { return Ok(()) };
        self.type_message(id, &PRF_NOTICE_TYPES, false).await?;
        match count {
            Some(count) => {
                self.clear_body(id, count).await?;
            }
            // `clear_body(nil)` refreshes and splits the body, then skips `if n`.
            None => {
                self.notice_reload(id).await?;
            }
        }
        Ok(())
    }
}

/// `CharaCardDeck#destroy`: `before_destroy` moves the deck's chara cards to
/// the binder; its slot cards keep pointing at the deleted deck, as in the original.
/// `destroy` runs `before_destroy` and the DELETE in one transaction: a card
/// or the deck gone meanwhile raises and rolls the moves back.
async fn destroy_deck(pool: &SqlitePool, deck_id: i64, binder_id: i64, cards: &[i64]) -> anyhow::Result<()> {
    let began = crate::db::transaction_begin(pool).await?;
    let r = async {
        let now = time::format(time::now());
        for c in cards {
            if deck_id == binder_id {
                continue;
            }
            let q = sqlx::query("UPDATE card_inventories SET chara_card_deck_id = ?, updated_at = ? WHERE id = ?")
                .bind(binder_id)
                .bind(&now)
                .bind(c);
            crate::db::exec_one(pool, q, "update").await?;
        }
        // `refresh`
        let here: Option<i64> = sqlx::query_scalar("SELECT id FROM chara_card_decks WHERE id = ?").bind(deck_id).fetch_optional(pool).await?;
        if here.is_none() {
            anyhow::bail!("Record not found");
        }
        crate::db::exec_one(pool, sqlx::query("DELETE FROM chara_card_decks WHERE id = ?").bind(deck_id), "delete").await
    }
    .await;
    crate::db::transaction_end(pool, began, r).await
}

pub(crate) type BoxFut<'a, T> = std::pin::Pin<Box<dyn std::future::Future<Output = anyhow::Result<T>> + Send + 'a>>;

async fn deck_card_rows(pool: &SqlitePool, deck_id: i64) -> sqlx::Result<Vec<CardRow>> {
    sqlx::query_as(
        "SELECT id, chara_card_deck_id, chara_card_id, position FROM card_inventories WHERE chara_card_deck_id = ? ORDER BY id",
    )
    .bind(deck_id)
    .fetch_all(pool)
    .await
}

/// `(id, deck_id, deck_position, card_position, kind, card_id, exp)` of a slot inventory.
pub(crate) type SlotRow = (i64, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);

async fn deck_slot_rows(pool: &SqlitePool, deck_id: i64) -> sqlx::Result<Vec<SlotRow>> {
    sqlx::query_as(
        "SELECT id, chara_card_deck_id, deck_position, card_position, kind, card_id, exp FROM chara_card_slot_inventories \
         WHERE chara_card_deck_id = ? ORDER BY id",
    )
    .bind(deck_id)
    .fetch_all(pool)
    .await
}

/// `CharaCardDeck#weapon_cards` / `#event_cards` / `#equip_cards`: the cards
/// of each chara position (`[[],[],[]]`, a negative position counting from
/// the end), slots taken in card_position order, each card read through the
/// model cache as Ruby reads it (`X[id] if X[id]` reads twice; a combined
/// weapon pushes the slot after one read).
pub(crate) async fn slot_cards(pool: &SqlitePool, slots: &[SlotRow], kind: i64) -> anyhow::Result<[Vec<mc::Row>; 3]> {
    // The sort raises when a nil card_position meets an Integer one.
    let some = slots.iter().filter(|s| s.3.is_some()).count();
    if some != 0 && some != slots.len() {
        anyhow::bail!("comparison of Unlight::CharaCardSlotInventory with Unlight::CharaCardSlotInventory failed");
    }
    let m = match kind {
        SCT_WEAPON => &mc::WEAPON_CARD,
        SCT_EVENT => &mc::EVENT_CARD,
        _ => &mc::EQUIP_CARD,
    };
    let mut sorted: Vec<&SlotRow> = slots.iter().collect();
    sorted.sort_by_key(|s| s.3);
    let mut ret: [Vec<mc::Row>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    for s in sorted {
        if s.4 != Some(kind) {
            continue;
        }
        let Some(p) = s.2.and_then(|dp| ruby_index(3, dp)) else { continue };
        if kind == SCT_WEAPON {
            let Some(exp) = s.6 else { anyhow::bail!("undefined method `>' for nil:NilClass") };
            if exp > 0 {
                if let Some(r) = mc::lookup_opt(pool, m, s.5).await? {
                    ret[p].push(r);
                }
                continue;
            }
        }
        if mc::lookup_opt(pool, m, s.5).await?.is_some() {
            if let Some(r) = mc::lookup_opt(pool, m, s.5).await? {
                ret[p].push(r);
            }
        }
    }
    Ok(ret)
}

#[allow(dead_code)]
async fn exists(pool: &SqlitePool, table: &str, id: i64) -> sqlx::Result<bool> {
    let r: Option<(i64,)> =
        sqlx::query_as(&format!("SELECT id FROM {table} WHERE id = ?")).bind(id).fetch_optional(pool).await?;
    Ok(r.is_some())
}

impl LiveAvatar {
    /// `chara_card_decks[i].card_inventories` (cached on the deck object).
    async fn deck_cards(&mut self, i: usize) -> anyhow::Result<Vec<CardRow>> {
        self.decks().await?;
        let d = &mut self.decks.as_mut().unwrap()[i];
        if d.cards.is_none() {
            d.cards = Some(deck_card_rows(&self.pool, d.id).await?);
        }
        Ok(d.cards.clone().unwrap())
    }

    /// `inventories_list` (refreshes, then reads every deck's chara cards).
    async fn inventories_list(&mut self) -> anyhow::Result<Vec<i64>> {
        self.refresh().await?;
        let n = self.decks().await?.len();
        let mut ret = Vec::new();
        for i in 0..n {
            ret.extend(self.deck_cards(i).await?.iter().map(|c| c.id));
        }
        Ok(ret)
    }

    /// `CharaCardDeck#chara_card_check(cci)`: another card of the same person in the deck.
    async fn chara_card_check(&mut self, deck: usize, cci: &CardRow) -> anyhow::Result<u32> {
        // `CharaCard[...]` may be nil; it is only used past `ci.id != cci.id`.
        let c = crate::db::avatar::chara_card_opt(&self.pool, cci.chara_card_id).await?;
        let mut ret = 0;
        for ci in self.deck_cards(deck).await? {
            let cic = crate::db::avatar::chara_card_opt(&self.pool, ci.chara_card_id).await?;
            if ci.id == cci.id {
                continue;
            }
            let Some(cic) = cic else { anyhow::bail!("undefined method `same_person?' for nil:NilClass") };
            let Some(c) = &c else { anyhow::bail!("undefined method `charactor_id' for nil:NilClass") };
            if cic.same_person(&self.pool, c).await? {
                ret = ERROR_DECK_DUBBLE_CHARA;
            }
        }
        Ok(ret)
    }

    /// `update_chara_card_deck(inv_id, index, position)`: 0 or an error number.
    pub fn update_chara_card_deck(&mut self, inv_id: i64, index: i64, position: Option<i64>) -> BoxFut<'_, u32> {
        Box::pin(async move {
            let len = self.decks().await?.len();
            let Some(di) = ruby_index(len, index) else { return Ok(ERROR_NOT_EXIST_DECK) };
            if self.deck_cards(di).await?.len() > CHARA_CARD_DECK_MAX && index > 0 {
                return Ok(ERROR_DECK_MAX);
            }
            let a: Option<CardRow> = sqlx::query_as(
                "SELECT id, chara_card_deck_id, chara_card_id, position FROM card_inventories WHERE id = ?",
            )
            .bind(inv_id)
            .fetch_optional(&self.pool)
            .await?;
            let Some(a) = a else { return Ok(ERROR_NOT_EXIST_INVETORY) };
            if !self.inventories_list().await?.contains(&a.id) {
                return Ok(ERROR_NOT_EXIST_INVETORY);
            }
            let len = self.decks().await?.len();
            let Some(di) = ruby_index(len, index) else { anyhow::bail!("deck {index} vanished") };
            if index != 0 {
                let ret = self.chara_card_check(di, &a).await?;
                if ret != 0 {
                    return Ok(ret);
                }
            }
            let target = self.decks().await?[di].id;
            let binder = self.decks().await?[0].id;
            let old_deck = a.chara_card_deck_id;
            // `a.chara_card_deck = deck`: Sequel adds `a` to the deck object's
            // loaded card_inventories (the reciprocal of the many_to_one), before
            // `save_changes`, so it stays there when the save fails.
            if old_deck != Some(target) {
                if let Some(cards) = self.decks.as_mut().and_then(|d| d.get_mut(di)).and_then(|d| d.cards.as_mut()) {
                    cards.push(CardRow { chara_card_deck_id: Some(target), position, ..a.clone() });
                }
            }
            if old_deck != Some(target) || a.position != position {
                crate::db::require_one(sqlx::query("UPDATE card_inventories SET chara_card_deck_id = ?, position = ?, updated_at = ? WHERE id = ?")
                    .bind(target)
                    .bind(position)
                    .bind(time::format(time::now()))
                    .bind(a.id)
                    .execute(&self.pool)
                    .await?.rows_affected(), "update")?;
            }
            if old_deck != Some(target) && old_deck != Some(binder) {
                // removed_deck_remain_card_update(old_deck)
                let Some(old) = old_deck else { anyhow::bail!("card without a deck") };
                let mut list = deck_card_rows(&self.pool, old).await?;
                // `position_list_card`: the sort block gives nil for a nil position, and
                // Ruby's sort raises once it compares one (always, with two or more).
                if list.len() > 1 && list.iter().any(|c| c.position.is_none()) {
                    anyhow::bail!("comparison of CardInventory with CardInventory failed");
                }
                list.sort_by_key(|c| c.position);
                for (i, c) in list.iter().enumerate() {
                    let decks = self.decks().await?;
                    let Some(oi) = decks.iter().position(|d| d.id == old) else {
                        anyhow::bail!("removed_deck_remain_card_update: deck {old} is not the avatar's");
                    };
                    self.update_chara_card_deck(c.id, oi as i64, Some(i as i64)).await?;
                }
            }
            Ok(0)
        })
    }

    /// `update_slot_card_deck(inv_id, index, kind, deck_position, card_position)`.
    /// `Ok(None)` when the slot card was placed; Ruby raises (`Err`) for an
    /// unknown deck or a card that is not the avatar's.
    pub async fn update_slot_card_deck(
        &mut self,
        inv_id: i64,
        index: i64,
        kind: i64,
        deck_position: i64,
        card_position: Option<i64>,
    ) -> anyhow::Result<Option<(u32, SlotFail)>> {
        self.refresh().await?;
        let len = self.decks().await?.len();
        if ruby_index(len, index).is_none() {
            anyhow::bail!("undefined method `[]' for nil");
        }
        let a: Option<SlotRow> = sqlx::query_as(
            "SELECT id, chara_card_deck_id, deck_position, card_position, kind, card_id, exp FROM chara_card_slot_inventories WHERE id = ?",
        )
        .bind(inv_id)
        .fetch_optional(&self.pool)
        .await?;
        // `a && slot_inventories_list.include?(inv_id)`: a missing row
        // short-circuits before the list's refresh and loads.
        if a.is_none() {
            anyhow::bail!("wrong card inventory id");
        }
        // slot_inventories_list (refreshes)
        self.refresh().await?;
        let decks: Vec<i64> = self.decks().await?.iter().map(|d| d.id).collect();
        let mut mine = Vec::new();
        for d in &decks {
            mine.extend(deck_slot_rows(&self.pool, *d).await?.into_iter().map(|r| r.0));
        }
        // The deck objects now hold these slot inventories until a refresh.
        for (i, d) in decks.iter().enumerate() {
            let rows = crate::db::combine::deck_slot_full_rows(&self.pool, *d).await?;
            if let Some(dr) = self.decks.as_mut().and_then(|v| v.get_mut(i)) {
                dr.slots = Some(rows);
            }
        }
        let Some(a) = a.filter(|a| mine.contains(&a.0)) else { anyhow::bail!("wrong card inventory id") };
        let di = ruby_index(decks.len(), index).unwrap();
        let ret = if index != 0 { self.slot_check(di, kind, n(a.5), deck_position, a.0).await? } else { 0 };
        let now = time::format(time::now());
        let target = if ret == 0 { di } else { 0 };
        if ret == 0 {
            // save_changes writes only the changed columns, and nothing when none changed.
            let mut cols: Vec<(&str, Option<i64>)> = Vec::new();
            if a.1 != Some(decks[di]) {
                cols.push(("chara_card_deck_id", Some(decks[di])));
            }
            if a.2 != Some(deck_position) {
                cols.push(("deck_position", Some(deck_position)));
            }
            // A nil card_position (a short packet) is saved as NULL.
            if a.3 != card_position {
                cols.push(("card_position", card_position));
            }
            if !cols.is_empty() {
                let set: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
                let sql = format!("UPDATE chara_card_slot_inventories SET {}, updated_at = ? WHERE id = ?", set.join(", "));
                let mut q = sqlx::query(&sql);
                for (_, v) in &cols {
                    q = q.bind(*v);
                }
                crate::db::require_one(q.bind(&now).bind(a.0).execute(&self.pool).await?.rows_affected(), "update")?;
            }
        } else if a.1 != Some(decks[0]) {
            crate::db::require_one(sqlx::query("UPDATE chara_card_slot_inventories SET chara_card_deck_id = ?, updated_at = ? WHERE id = ?")
                .bind(decks[0])
                .bind(&now)
                .bind(a.0)
                .execute(&self.pool)
                .await?.rows_affected(), "update")?;
        }
        // `a.chara_card_deck = deck` adds `a` to that deck object's loaded
        // chara_card_slot_inventories unless an equal object is there.
        if a.1 != Some(decks[target]) {
            let row: Option<crate::db::combine::SlotRow> = crate::db::combine::slot_full_row(&self.pool, a.0).await?;
            if let (Some(slots), Some(row)) =
                (self.decks.as_mut().and_then(|d| d.get_mut(target)).and_then(|d| d.slots.as_mut()), row)
            {
                slots.push(row);
            }
        }
        if ret == 0 {
            Ok(None)
        } else {
            // The controller packs both positions into the failure ('c'): nil raises there.
            let (Some(dp), Some(cp)) = (a.2, a.3) else { anyhow::bail!("no implicit conversion of nil into Integer") };
            Ok(Some((ret, SlotFail { inv_id: a.0, deck_index: 0, deck_position: dp, card_position: cp })))
        }
    }

    /// `CharaCardDeck#slot_check(kind, id, pos, inv)` on a freshly read deck.
    async fn slot_check(&mut self, di: usize, kind: i64, id: i64, pos: i64, inv_id: i64) -> anyhow::Result<u32> {
        let deck_id = self.decks().await?[di].id;
        // cards(r): chara cards ordered by position, missing ones skipped.
        let mut invs = deck_card_rows(&self.pool, deck_id).await?;
        if let Some(d) = self.decks.as_mut().and_then(|d| d.get_mut(di)) {
            d.cards = Some(invs.clone());
        }
        if invs.len() > 1 && invs.iter().any(|c| c.position.is_none()) {
            anyhow::bail!("undefined method `positon='");
        }
        invs.sort_by_key(|c| c.position);
        let cards = crate::db::avatar::deck_cards_of(&self.pool, invs.iter().map(|c| c.chara_card_id).collect()).await?;
        let Some(cc) = ruby_index(cards.len(), pos).and_then(|i| cards[i].clone()) else { return Ok(ERROR_NOT_EXIST_CHARA) };
        let slots = deck_slot_rows(&self.pool, deck_id).await?;
        let has_inv = slots.iter().any(|s| s.0 == inv_id);
        let p = ruby_index(3, pos);
        let mut ret = 0;
        match kind {
            SCT_WEAPON => {
                if let Some(c) = mc::lookup(&self.pool, &mc::WEAPON_CARD, id).await? {
                    let parent = cc.parent(&self.pool).await?;
                    if !crate::db::card_cache::weapon_check_using_chara(&self.pool, &c, parent).await? {
                        ret = ERROR_RESTRICT_CHARA;
                    }
                    let w_cards = slot_cards(&self.pool, &slots, SCT_WEAPON).await?;
                    let Some(p) = p else { anyhow::bail!("undefined method `length' for nil:NilClass") };
                    let len = w_cards[p].len();
                    if len >= SLOT_MAX_WEAPON {
                        ret = ERROR_SLOT_MAX;
                    }
                    if len == SLOT_MAX_WEAPON && has_inv {
                        ret = 0;
                    }
                }
            }
            SCT_EVENT => {
                if let Some(c) = mc::lookup(&self.pool, &mc::EVENT_CARD, id).await? {
                    // `c.color != ECC_NONE && cc.slot_color_num(c.color) > event_cards_color_size(pos, c.color)`:
                    // slot_color_num is 0, so the colour check never fails.
                    let color: Option<i64> = c.get("color")?;
                    if color != Some(0) {
                        crate::db::card_cache::chara_slot_color_num(&self.pool, cc.id).await?;
                        let e = slot_cards(&self.pool, &slots, SCT_EVENT).await?;
                        let Some(p) = p else { anyhow::bail!("undefined method `each' for nil:NilClass") };
                        for ec in &e[p] {
                            let _: Option<i64> = ec.get("color")?;
                        }
                    }
                    let ev_cards = slot_cards(&self.pool, &slots, SCT_EVENT).await?;
                    let Some(p) = p else { anyhow::bail!("undefined method `length' for nil:NilClass") };
                    let len = ev_cards[p].len();
                    if len >= SLOT_MAX_EVENT * 3 {
                        ret = ERROR_SLOT_MAX;
                    }
                    if len == SLOT_MAX_EVENT * 3 && has_inv {
                        ret = 0;
                    }
                }
            }
            SCT_EQUIP => {
                if let Some(c) = mc::lookup(&self.pool, &mc::EQUIP_CARD, id).await? {
                    cc.parent(&self.pool).await?;
                    crate::db::card_cache::string_check_using_chara(&self.pool, "equip_cards", &c).await?;
                    slot_cards(&self.pool, &slots, SCT_EQUIP).await?;
                    // `e_cards[pos][pos].length` raises for any equip card (and for nil).
                    anyhow::bail!("undefined method `length' for EquipCard");
                }
            }
            _ => {}
        }
        Ok(ret)
    }
}
