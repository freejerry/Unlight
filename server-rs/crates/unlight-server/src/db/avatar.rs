//! Port of the parts of `model/avatar.rb` that the Data server's login uses:
//! `deck_clean_up_all`, `quest_all_out` and `get_avatar_info_set`.
//!
//! Sequel caches an association the first time it is read and keeps the
//! loaded objects even after they are changed or detached in the database.
//! `get_avatar_info_set` relies on that (an expired part is vanished but still
//! listed, a found quest reports its new status), so this module loads each
//! association once into memory and mutates those copies in the same order.

use crate::db::sql::{FromRow, DbPool};

use crate::time;

pub const AVATAR_RECOVERY_SEC: i64 = 1800;
pub const QUEST_MAX: i64 = 4;
pub const APS_USED: i64 = 0b0001;
pub const ITEM_STATE_USED: i64 = 2;
pub const QS_NEW: i64 = 0;
pub const QS_INPROGRESS: i64 = 2;
pub const QS_SOLVED: i64 = 3;
pub const QS_PENDING: i64 = 4;
pub const QS_FAILED: i64 = 5;
pub const CDS_NONE: i64 = 0;
pub const CDS_QUEST: i64 = 1;
pub const CHARA_CARD_DECK_MAX: usize = 3;
pub const DECK_COST_CORRECTION_CRITERIA: i64 = 7;
pub const DECK_COST_CORRECTION_VALUE: i64 = 5;
pub const SCT_WEAPON: i64 = 0;
pub const SCT_EQUIP: i64 = 1;
pub const SCT_EVENT: i64 = 2;
pub const CC_KIND_CHARA: i64 = 0;
pub const CC_KIND_REBORN_CHARA: i64 = 8;
pub const CC_KIND_RENTAL: i64 = 12;
pub const CC_KIND_EPISODE: i64 = 13;
pub const CHARACTOR_ID_OFFSET_REBORN: i64 = 4000;
pub const QUEST_PRESENT_AVATAR_NAME_NIL: &str = "n";
pub const QUEST_TUTORIAL_ID: i64 = 2;
pub const QUEST_EVENT_ID: i64 = 9;
pub const QUEST_CHARA_VOTE_ID: i64 = 4;
pub const QUEST_TUTORIAL_MAP_START: i64 = 2008;
pub const QUEST_EVENT_MAP_START: i64 = 3026;
pub const QUEST_CHARA_VOTE_MAP_END: i64 = 5006;
pub const RESULT_PO_DELETE: i64 = 5;
pub const QM_EV_INFINITE_TOWER: i64 = 991;

// AvatarPart::PART_EFFECTS indexes
const PE_SHORTEN_RECOVERY_TIME: i64 = 1;
const PE_INCREASE_QUEST_INVENTORY_MAX: i64 = 2;
const PE_MULTIPLY_EXP_POW: i64 = 3;
const PE_MULTIPLY_GEM_POW: i64 = 4;
const PE_SHORTEN_QUEST_FIND_TIME: i64 = 5;

#[derive(Debug, Clone, FromRow)]
pub struct AvatarRow {
    pub id: i64,
    #[db(try_from = "crate::db::RawText")]
    pub name: Option<String>,
    pub player_id: Option<i64>,
    #[db(try_from = "crate::db::BigInt")]
    pub gems: Option<i128>,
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
    pub free_duel_count: Option<i64>,
    pub friend_max: Option<i64>,
    pub part_inventory_max: Option<i64>,
    pub quest_inventory_max: Option<i64>,
    pub quest_flag: Option<i64>,
    pub quest_clear_num: Option<i64>,
    pub exp_pow: Option<i64>,
    pub gem_pow: Option<i64>,
    pub quest_find_pow: Option<i64>,
    pub sale_type: Option<i64>,
    #[db(try_from = "crate::db::DbTime")]
    pub sale_limit_at: Option<String>,
    pub favorite_chara_id: Option<i64>,
    pub floor_count: Option<i64>,
    pub server_type: Option<i64>,
    #[db(try_from = "crate::db::DbTime")]
    pub last_recovery_at: Option<String>,
}

#[derive(Debug, Clone, FromRow)]
pub struct Deck {
    pub id: i64,
    #[db(try_from = "crate::db::RawText")]
    pub name: Option<String>,
    pub kind: Option<i64>,
    pub level: Option<i64>,
    pub exp: Option<i64>,
    pub max_cost: Option<i64>,
    pub status: Option<i64>,
}

#[derive(Debug, Clone, FromRow)]
pub struct CardInv {
    pub id: i64,
    pub chara_card_deck_id: Option<i64>,
    pub chara_card_id: Option<i64>,
    pub position: Option<i64>,
}

#[derive(Debug, Clone, FromRow)]
pub struct SlotInv {
    pub id: i64,
    pub chara_card_deck_id: Option<i64>,
    pub deck_position: Option<i64>,
    pub card_position: Option<i64>,
    pub kind: Option<i64>,
    pub card_id: Option<i64>,
    pub combine_param1_str: Option<String>,
    pub combine_param2: Option<i64>,
    pub combine_param3: Option<i64>,
    pub level: Option<i64>,
    pub exp: Option<i64>,
}

impl SlotInv {
    pub fn combined(&self) -> bool {
        self.exp.unwrap_or(0) > 0
    }
    fn param1(&self) -> i128 {
        self.combine_param1_str.as_deref().map_or(0, crate::db::achievement::ruby_to_inum)
    }
    pub fn combine_param1_upper(&self) -> i128 {
        self.param1() >> 32
    }
    pub fn combine_param1_lower(&self) -> i128 {
        self.param1() & 0xFFFF_FFFF
    }
}

#[derive(Debug, Clone, FromRow)]
pub struct PartInv {
    pub id: i64,
    pub avatar_id: Option<i64>,
    pub avatar_part_id: Option<i64>,
    pub used: Option<i64>,
    #[db(try_from = "crate::db::DbTime")]
    pub end_at: Option<String>,
    pub before_avatar_id: Option<i64>,
}

impl PartInv {
    pub fn equiped(&self) -> bool {
        self.avatar_id.unwrap_or(0) != 0 && self.used.unwrap_or(0) & APS_USED == APS_USED
    }
    /// `get_end_at(now)`.
    pub fn end_at_secs(&self, now: chrono::NaiveDateTime) -> num_bigint::BigInt {
        self.end_at.as_deref().and_then(time::parse).map_or(0.into(), |e| secs_trunc(&e, &now.into()))
    }
}

#[derive(Debug, Clone, FromRow)]
pub struct ItemInv {
    pub id: i64,
    pub avatar_item_id: Option<i64>,
    pub state: Option<i64>,
}

#[derive(Debug, Clone, FromRow)]
pub struct QuestInv {
    pub id: i64,
    pub avatar_id: Option<i64>,
    pub quest_id: Option<i64>,
    pub status: Option<i64>,
    pub deck_index: Option<i64>,
    pub before_avatar_id: Option<i64>,
    #[db(try_from = "crate::db::DbTime")]
    pub find_at: Option<String>,
}

/// A `CharaCard[id]` instance: the cached row, and its `charactor`
/// association once something asks for it.
#[derive(Debug, Clone)]
pub struct CharaCardRow {
    pub id: i64,
    pub kind: Option<i64>,
    pub deck_cost: Option<i64>,
    pub charactor_id: Option<i64>,
    pub row: crate::db::model_cache::Row,
    charactor: tokio::sync::OnceCell<Option<crate::db::model_cache::Row>>,
}

/// An integer column Sequel reads as `blank?` when NULL or an empty string.
pub(crate) fn int_or_blank(v: &serde_json::Value) -> anyhow::Result<Option<i64>> {
    match v {
        serde_json::Value::Null => Ok(None),
        serde_json::Value::String(s) if s.is_empty() => Ok(None),
        v => Ok(Some(serde_json::from_value(v.clone())?)),
    }
}

impl CharaCardRow {
    pub(crate) fn from_row(row: crate::db::model_cache::Row) -> anyhow::Result<Self> {
        Ok(Self {
            id: row.i64("id")?,
            kind: row.get("kind")?,
            deck_cost: row.get("deck_cost")?,
            charactor_id: row.get("charactor_id")?,
            row,
            charactor: tokio::sync::OnceCell::new(),
        })
    }
    /// `self.charactor` (`Charactor[charactor_id]`, loaded once per instance).
    pub(crate) async fn charactor(&self, pool: &DbPool) -> anyhow::Result<Option<&crate::db::model_cache::Row>> {
        let c = self
            .charactor
            .get_or_try_init(|| crate::db::model_cache::lookup_opt(pool, &crate::db::model_cache::CHARACTOR, self.charactor_id))
            .await?;
        Ok(c.as_ref())
    }
    /// `unlight_charactor_id` (`nil > offset` raises for a reborn card).
    fn unlight_charactor_id(&self) -> anyhow::Result<Option<i64>> {
        if self.kind == Some(CC_KIND_REBORN_CHARA) {
            let Some(c) = self.charactor_id else { anyhow::bail!("undefined method `>' for nil:NilClass") };
            if c > CHARACTOR_ID_OFFSET_REBORN {
                return Ok(Some(c - CHARACTOR_ID_OFFSET_REBORN));
            }
        }
        Ok(self.charactor_id)
    }
    /// `parent_id`: `self.charactor.parent_id` raises without the charactor.
    pub(crate) async fn parent(&self, pool: &DbPool) -> anyhow::Result<Option<i64>> {
        let Some(ch) = self.charactor(pool).await? else { anyhow::bail!("undefined method `parent_id' for nil:NilClass") };
        Ok(match int_or_blank(ch.value("parent_id"))? {
            None | Some(0) => self.charactor_id,
            Some(p) => Some(p),
        })
    }
    /// `same_person?` (`nil == nil` holds).
    pub async fn same_person(&self, pool: &DbPool, o: &CharaCardRow) -> anyhow::Result<bool> {
        Ok(o.charactor_id == self.charactor_id
            || o.unlight_charactor_id()? == self.unlight_charactor_id()?
            || o.parent(pool).await? == self.parent(pool).await?)
    }
}

/// Ruby `(t1 - t2).to_i`: the Float difference truncated toward zero.
fn secs_trunc(a: &crate::rtime::RTime, b: &crate::rtime::RTime) -> num_bigint::BigInt {
    crate::rtime::float_to_i(a.minus(b)).unwrap_or_default()
}

fn join<T: ToString>(v: impl IntoIterator<Item = T>) -> String {
    v.into_iter().map(|x| x.to_string()).collect::<Vec<_>>().join(",")
}

/// `Array#join` of column values: a nil element joins as "".
fn join_opt(v: impl IntoIterator<Item = Option<i64>>) -> String {
    v.into_iter().map(|x| x.map_or(String::new(), |x| x.to_string())).collect::<Vec<_>>().join(",")
}

/// `CharaCard[id]`.
pub(crate) async fn chara_card(pool: &DbPool, id: i64) -> anyhow::Result<Option<CharaCardRow>> {
    match crate::db::model_cache::lookup(pool, &crate::db::model_cache::CHARA_CARD, id).await? {
        Some(r) => Ok(Some(CharaCardRow::from_row(r)?)),
        None => Ok(None),
    }
}

/// `CharaCard[id]` for a column that may be nil (nil reads nothing).
pub(crate) async fn chara_card_opt(pool: &DbPool, id: Option<i64>) -> anyhow::Result<Option<CharaCardRow>> {
    match id {
        Some(id) => chara_card(pool, id).await,
        None => Ok(None),
    }
}

/// `CharaCardDeck#cards` over card ids already in position order:
/// `c = CharaCard[id]; ret << c if c`, and when that raises (a cache set
/// with the memcached server unavailable) `ret << CharaCard[id]` again,
/// which pushes nil for a missing card or raises once more.
pub(crate) async fn deck_cards_of(pool: &DbPool, ids: Vec<Option<i64>>) -> anyhow::Result<Vec<Option<CharaCardRow>>> {
    let mut ret = Vec::new();
    for id in ids {
        // `CharaCard[nil]` is nil without a lookup.
        let Some(id) = id else { continue };
        match chara_card(pool, id).await {
            Ok(Some(c)) => ret.push(Some(c)),
            Ok(None) => {}
            Err(e) => {
                tracing::error!("CharaCardDeck: {e}");
                ret.push(chara_card(pool, id).await?);
            }
        }
    }
    Ok(ret)
}

/// `deck_cards_of` with the `CharaCard` rows already read by `model_cache::prefetch`.
pub(crate) async fn deck_cards_of_prefetched(
    pool: &DbPool,
    ids: Vec<Option<i64>>,
    pre: &std::collections::HashMap<i64, crate::db::rmarshal::RVal>,
) -> anyhow::Result<Vec<Option<CharaCardRow>>> {
    let m = &crate::db::model_cache::CHARA_CARD;
    let mut ret = Vec::new();
    for id in ids {
        let Some(id) = id else { continue };
        // what `chara_card` returns, read through the prefetched rows
        let got = match crate::db::model_cache::lookup_prefetched(pool, m, id, pre).await {
            Ok(Some(r)) => CharaCardRow::from_row(r).map(Some),
            Ok(None) => Ok(None),
            Err(e) => Err(e),
        };
        match got {
            Ok(Some(c)) => ret.push(Some(c)),
            Ok(None) => {}
            Err(e) => {
                tracing::error!("CharaCardDeck: {e}");
                ret.push(chara_card(pool, id).await?);
            }
        }
    }
    Ok(ret)
}

/// `WeaponCard[id]` / `EquipCard[id]` / `EventCard[id]`: its `card_cost`.
async fn card_cost(pool: &DbPool, table: &str, id: i64) -> anyhow::Result<Option<i64>> {
    let m = crate::db::model_cache::by_table(table).unwrap();
    let r = crate::db::model_cache::lookup(pool, m, id).await?;
    Ok(r.map(|r| r.get::<Option<i64>>("card_cost")).transpose()?.map(|c| c.unwrap_or(0)))
}

/// A deck with its card and slot inventories (`chara_card_decks`, cached).
#[derive(Debug, Clone)]
pub struct DeckSet {
    pub deck: Deck,
    pub cards: Vec<CardInv>,
    pub slots: Vec<SlotInv>,
}

pub struct AvatarState {
    pub row: AvatarRow,
    pub decks: Vec<DeckSet>,
    parts: Option<Vec<PartInv>>,
    /// A detach refreshed the avatar during the current `work_end?` pass.
    parts_refreshed: bool,
    quests: Vec<QuestInv>,
}

const AVATAR_COLS: &str = "id, name, player_id, gems, exp, level, energy, energy_max, recovery_interval, current_deck, \
     win, lose, draw, point, free_duel_count, friend_max, part_inventory_max, quest_inventory_max, quest_flag, \
     quest_clear_num, exp_pow, gem_pow, quest_find_pow, sale_type, sale_limit_at, favorite_chara_id, floor_count, \
     server_type, last_recovery_at";

async fn load_decks(pool: &DbPool, avatar_id: i64) -> crate::db::sql::Result<Vec<DeckSet>> {
    let decks: Vec<Deck> =
        crate::db::sql::query_as("SELECT id, name, kind, level, exp, max_cost, status FROM chara_card_decks WHERE avatar_id = ? ORDER BY id")
            .bind(avatar_id)
            .fetch_all(pool)
            .await?;
    let mut out = Vec::new();
    for deck in decks {
        let cards = crate::db::sql::query_as(
            "SELECT id, chara_card_deck_id, chara_card_id, position FROM card_inventories WHERE chara_card_deck_id = ? ORDER BY id",
        )
        .bind(deck.id)
        .fetch_all(pool)
        .await?;
        let slots = crate::db::sql::query_as(
            "SELECT id, chara_card_deck_id, deck_position, card_position, kind, card_id, combine_param1_str, \
             combine_param2, combine_param3, level, exp FROM chara_card_slot_inventories WHERE chara_card_deck_id = ? ORDER BY id",
        )
        .bind(deck.id)
        .fetch_all(pool)
        .await?;
        out.push(DeckSet { deck, cards, slots });
    }
    Ok(out)
}

/// `CharaCardDeck#current_cost` of the avatar's deck `deck_id`.
pub(crate) async fn deck_current_cost(pool: &DbPool, avatar_id: i64, deck_id: i64) -> anyhow::Result<i64> {
    let decks = load_decks(pool, avatar_id).await?;
    match decks.iter().find(|d| d.deck.id == deck_id) {
        Some(d) => AvatarState::deck_cost(pool, d).await,
        None => Ok(0),
    }
}

/// `CharaCardDeck#current_chara_cost` of the avatar's deck `deck_id`.
pub(crate) async fn deck_current_chara_cost(pool: &DbPool, avatar_id: i64, deck_id: i64) -> anyhow::Result<i64> {
    let decks = load_decks(pool, avatar_id).await?;
    match decks.iter().find(|d| d.deck.id == deck_id) {
        Some(d) => AvatarState::deck_chara_cost(pool, d).await,
        None => Ok(0),
    }
}

impl AvatarState {
    pub async fn load(pool: &DbPool, avatar_id: i64) -> crate::db::sql::Result<Option<Self>> {
        let Some(row) = crate::db::sql::query_as::<AvatarRow>(&format!("SELECT {AVATAR_COLS} FROM avatars WHERE id = ?"))
            .bind(avatar_id)
            .fetch_optional(pool)
            .await?
        else {
            return Ok(None);
        };
        crate::db::times_ok(pool, "avatars", &[row.id]).await?;
        let decks = load_decks(pool, avatar_id).await?;
        let quests: Vec<QuestInv> = crate::db::sql::query_as(
            "SELECT id, avatar_id, quest_id, status, deck_index, before_avatar_id, find_at FROM avatar_quest_inventories WHERE avatar_id = ? ORDER BY id",
        )
        .bind(avatar_id)
        .fetch_all(pool)
        .await?;
        crate::db::times_ok(pool, "avatar_quest_inventories", &quests.iter().map(|q| q.id).collect::<Vec<_>>()).await?;
        Ok(Some(Self { row, decks, parts: None, parts_refreshed: false, quests }))
    }

    fn id(&self) -> i64 {
        self.row.id
    }

    async fn touch(pool: &DbPool, table: &str, id: i64, set: &str, binds: Vec<Option<i64>>) -> crate::db::sql::Result<()> {
        let sql = format!("UPDATE {table} SET {set}, updated_at = ? WHERE id = ?");
        let mut q = crate::db::sql::query(&sql);
        for b in binds {
            q = q.bind(b);
        }
        crate::db::require_one_sqlx(q.bind(time::format(time::now())).bind(id).execute(pool).await?.rows_affected(), "update")
    }

    /// `deck.cards(false)`: chara cards of a deck ordered by position.
    async fn deck_cards(pool: &DbPool, d: &DeckSet) -> anyhow::Result<Vec<CharaCardRow>> {
        let mut invs = d.cards.clone();
        // A nil position hits the `positon` typo in the sort, which compares only with two or more.
        if invs.len() > 1 && invs.iter().any(|i| i.position.is_none()) {
            anyhow::bail!("undefined method `positon=' for CardInventory");
        }
        invs.sort_by_key(|i| i.position);
        Ok(deck_cards_of(pool, invs.iter().map(|i| i.chara_card_id).collect()).await?.into_iter().flatten().collect())
    }

    /// `deck_clean_up_all`. An exception of `slot_check` (an equip card in a
    /// slot, a nil position) leaves it at once, as it leaves Ruby's `do_login`.
    pub async fn deck_clean_up_all(&mut self, pool: &DbPool, keep_quests: bool) -> anyhow::Result<()> {
        if self.decks.is_empty() {
            return Ok(());
        }
        let binder_id = self.decks[0].deck.id;
        let mut reset = Vec::new();
        for idx in 1..self.decks.len() {
            let d = &self.decks[idx];
            if keep_quests && d.deck.status == Some(CDS_QUEST)
                && self.quests.iter().any(|quest| quest.status == Some(QS_INPROGRESS) && quest.deck_index == Some(idx as i64))
            {
                continue;
            }
            let cs = Self::deck_cards(pool, d).await?;
            let mut ok = cs.len() <= CHARA_CARD_DECK_MAX;
            if ok && !cs.is_empty() {
                ok = matches!(cs[0].kind.unwrap_or(0), CC_KIND_CHARA | CC_KIND_REBORN_CHARA | CC_KIND_RENTAL | CC_KIND_EPISODE);
            }
            if ok {
                // `chara_card_check(cci)`: `cic.same_person?(c)` for every other
                // inventory; a missing card on either side is nil and raises.
                for cci in &d.cards {
                    let c = chara_card_opt(pool, cci.chara_card_id).await?;
                    for ci in &d.cards {
                        if ci.id == cci.id {
                            continue;
                        }
                        let Some(cic) = chara_card_opt(pool, ci.chara_card_id).await? else {
                            anyhow::bail!("undefined method `same_person?' for nil:NilClass")
                        };
                        let Some(c) = c.as_ref() else { anyhow::bail!("undefined method `charactor_id' for nil:NilClass") };
                        if cic.same_person(pool, c).await? {
                            ok = false;
                        }
                    }
                }
            }
            if ok && !cs.is_empty() {
                for c in &d.cards {
                    let Some(p) = c.position else { anyhow::bail!("undefined method `>=' for nil:NilClass") };
                    if p >= cs.len() as i64 {
                        ok = false;
                    }
                }
            }
            // Every slot is checked (no break), so a later slot can still raise.
            if ok {
                for si in &d.slots {
                    if Self::slot_check(pool, d, &cs, si).await? != 0 {
                        ok = false;
                    }
                }
            }
            if !ok {
                // deck_reset(binder)
                for s in &d.slots {
                    Self::touch(pool, "chara_card_slot_inventories", s.id, "chara_card_deck_id = ?, deck_position = ?", vec![Some(binder_id), Some(0)]).await?;
                }
                for c in &d.cards {
                    Self::touch(pool, "card_inventories", c.id, "chara_card_deck_id = ?, position = ?", vec![Some(binder_id), Some(0)]).await?;
                }
                tracing::info!("Avatar: [deck_reset] ID: {}", d.deck.id);
                reset.push(idx);
            }
        }
        // `ci.chara_card_deck = binder` takes each moved inventory out of the
        // deck's cached array (Sequel's reciprocal), and the binder's arrays,
        // not loaded yet in `do_login`, later load from the database.
        if !reset.is_empty() {
            for &idx in &reset {
                self.decks[idx].cards.clear();
                self.decks[idx].slots.clear();
            }
            let binder = load_decks(pool, self.row.id).await?.into_iter().find(|d| d.deck.id == binder_id);
            if let Some(b) = binder {
                self.decks[0].cards = b.cards;
                self.decks[0].slots = b.slots;
            }
        }
        Ok(())
    }

    /// `CharaCardDeck#slot_check(si.kind, si.card_id, si.deck_position, si, false)`
    /// on the cached deck (`cards` is `deck.cards(false)`), each card read
    /// through the model cache as Ruby reads it.
    async fn slot_check(pool: &DbPool, d: &DeckSet, cards: &[CharaCardRow], si: &SlotInv) -> anyhow::Result<u32> {
        use crate::db::live_avatar::{ruby_index, slot_cards, SlotRow};
        use crate::db::model_cache as mc;
        const ERROR_NOT_EXIST_CHARA: u32 = 15;
        const ERROR_RESTRICT_CHARA: u32 = 12;
        const ERROR_SLOT_MAX: u32 = 14;
        const SLOT_MAX_WEAPON: usize = 1;
        const SLOT_MAX_EVENT: usize = 6;
        let Some(pos) = si.deck_position else { anyhow::bail!("no implicit conversion from nil to integer") };
        let Some(cc) = ruby_index(cards.len(), pos).map(|i| &cards[i]) else { return Ok(ERROR_NOT_EXIST_CHARA) };
        let slots: Vec<SlotRow> =
            d.slots.iter().map(|s| (s.id, s.chara_card_deck_id, s.deck_position, s.card_position, s.kind, s.card_id, s.exp)).collect();
        // slot_inventories_id_list always holds si itself.
        let has_inv = slots.iter().any(|s| s.0 == si.id);
        let p = ruby_index(3, pos);
        let mut ret = 0;
        match si.kind {
            Some(SCT_WEAPON) => {
                if let Some(c) = mc::lookup_opt(pool, &mc::WEAPON_CARD, si.card_id).await? {
                    let parent = cc.parent(pool).await?;
                    if !crate::db::card_cache::weapon_check_using_chara(pool, &c, parent).await? {
                        ret = ERROR_RESTRICT_CHARA;
                    }
                    let w_cards = slot_cards(pool, &slots, SCT_WEAPON).await?;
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
            Some(SCT_EVENT) => {
                if let Some(c) = mc::lookup_opt(pool, &mc::EVENT_CARD, si.card_id).await? {
                    // slot_color_num is 0, so the colour check never fails.
                    let color: Option<i64> = c.get("color")?;
                    if color != Some(0) {
                        crate::db::card_cache::chara_slot_color_num(pool, cc.id).await?;
                        let e = slot_cards(pool, &slots, SCT_EVENT).await?;
                        let Some(p) = p else { anyhow::bail!("undefined method `each' for nil:NilClass") };
                        for ec in &e[p] {
                            let _: Option<i64> = ec.get("color")?;
                        }
                    }
                    let ev_cards = slot_cards(pool, &slots, SCT_EVENT).await?;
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
            Some(SCT_EQUIP) => {
                if let Some(c) = mc::lookup_opt(pool, &mc::EQUIP_CARD, si.card_id).await? {
                    cc.parent(pool).await?;
                    crate::db::card_cache::string_check_using_chara(pool, "equip_cards", &c).await?;
                    slot_cards(pool, &slots, SCT_EQUIP).await?;
                    // `e_cards[pos][pos].length` raises for any equip card (and for nil).
                    anyhow::bail!("undefined method `length' for EquipCard");
                }
            }
            _ => {}
        }
        Ok(ret)
    }

    /// `quest_all_out`.
    pub async fn quest_all_out(&mut self, pool: &DbPool, keep_quests: bool) -> anyhow::Result<()> {
        // Ruby deletes from the array it is iterating with `each`, so the
        // entry right after a deleted one is skipped.
        let mut i = 0;
        while i < self.quests.len() {
            let q = self.quests[i].clone();
            i += 1;
            let st = q.status.unwrap_or(-1);
            if keep_quests && st == QS_INPROGRESS { continue; }
            if st == QS_INPROGRESS || st == QS_SOLVED || st == QS_FAILED {
                // clear_all(false): the log line comes before the save.
                tracing::info!("QUEST_INV: [clear_all]inv_id:{},succ false", q.id);
                // save_changes: only the columns whose loaded value changes.
                let mut sets: Vec<&str> = Vec::new();
                let mut vals: Vec<Option<i64>> = Vec::new();
                if q.status != Some(QS_FAILED) {
                    sets.push("status = ?");
                    vals.push(Some(QS_FAILED));
                }
                if q.before_avatar_id != q.avatar_id {
                    sets.push("before_avatar_id = ?");
                    vals.push(q.avatar_id);
                }
                if q.avatar_id != Some(0) {
                    sets.push("avatar_id = ?");
                    vals.push(Some(0));
                }
                if !sets.is_empty() {
                    let sql = format!("UPDATE avatar_quest_inventories SET {}, updated_at = ? WHERE id = ?", sets.join(", "));
                    let mut qq = crate::db::sql::query(&sql);
                    for v in vals {
                        qq = qq.bind(v);
                    }
                    crate::db::require_one(qq.bind(time::format(time::now())).bind(q.id).execute(pool).await?.rows_affected(), "update")?;
                }
                self.quests.remove(i - 1);
                self.quest_clear_log(pool, &q).await?;
            }
        }
        for (idx, d) in self.decks.iter_mut().enumerate() {
            let bound = keep_quests && self.quests.iter().any(|quest| {
                quest.status == Some(QS_INPROGRESS) && quest.deck_index == Some(idx as i64)
            });
            if !bound && d.deck.status == Some(CDS_QUEST) {
                d.deck.status = Some(CDS_NONE);
                Self::touch(pool, "chara_card_decks", d.deck.id, "status = ?", vec![Some(CDS_NONE)]).await?;
            }
        }
        Ok(())
    }

    /// `QuestClearLog.create_log(id, inv, nil, RESULT_PO_DELETE, server_type, floor_count)`.
    async fn quest_clear_log(&self, pool: &DbPool, q: &QuestInv) -> anyhow::Result<()> {
        let decks = load_decks(pool, self.id()).await?;
        // `chara_card_decks[d_i]`: a nil index raises, a negative one counts from the end.
        let Some(d_i) = q.deck_index else { anyhow::bail!("no implicit conversion from nil to integer") };
        // `c_n = cards_id[n] if deck`: NULL past the end of an existing deck.
        let ids: Vec<Option<i64>> = match crate::db::live_avatar::ruby_index(decks.len(), d_i).and_then(|i| decks.get(i)) {
            Some(d) => {
                let c: Vec<i64> = Self::deck_cards(pool, d).await?.into_iter().map(|c| c.id).collect();
                (0..3).map(|k| c.get(k).copied()).collect()
            }
            // `num = chara_card_decks[d_i].cards.size` raises without a deck.
            None => anyhow::bail!("undefined method `cards' for nil:NilClass"),
        };
        // `aqi.quest.quest_map_id`
        let map: Option<(Option<i64>,)> = match q.quest_id {
            Some(id) => crate::db::model_cache::cols(pool, &crate::db::model_cache::QUEST, id, &["quest_map_id"]).await?,
            None => None,
        };
        // A missing Quest raises; a nil floor_count is written as NULL.
        let Some((map,)) = map else { anyhow::bail!("undefined method `quest_map_id' for nil:NilClass") };
        let qp = if map == Some(QM_EV_INFINITE_TOWER) { self.row.floor_count } else { Some(0) };
        let now = time::format(time::now());
        crate::db::sql::query(
            "INSERT INTO quest_clear_logs (avatar_id, quest_inventory_id, finish_point, chara_card_id_0, chara_card_id_1, \
             chara_card_id_2, result, quest_point, server_type, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(self.id())
        .bind(q.id)
        .bind(ids[0])
        .bind(ids[1])
        .bind(ids[2])
        .bind(RESULT_PO_DELETE)
        .bind(qp)
        .bind(self.row.server_type)
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await?;
        Ok(())
    }

    async fn parts(&mut self, pool: &DbPool) -> crate::db::sql::Result<&mut Vec<PartInv>> {
        if self.parts.is_none() {
            let parts: Vec<PartInv> =
                crate::db::sql::query_as("SELECT id, avatar_id, avatar_part_id, used, end_at, before_avatar_id FROM part_inventories WHERE avatar_id = ? ORDER BY id")
                    .bind(self.id())
                    .fetch_all(pool)
                    .await?;
            crate::db::times_ok(pool, "part_inventories", &parts.iter().map(|p| p.id).collect::<Vec<_>>()).await?;
            self.parts = Some(parts);
        }
        Ok(self.parts.as_mut().unwrap())
    }

    /// `PartInventory#work_end?`: `unequip(false)` (with `AvatarPart#detach`)
    /// then `vanish_part`. Returns whether the part expired.
    async fn part_work_end(&mut self, pool: &DbPool, p: &mut PartInv) -> anyhow::Result<bool> {
        let Some(end) = p.end_at.as_deref().and_then(time::parse) else { return Ok(false) };
        if time::now() <= end {
            return Ok(false);
        }
        let equiped = p.equiped();
        if equiped {
            p.used = Some(p.used.unwrap_or(0) ^ APS_USED);
            // `self.avatar_part.detach`
            let r: Option<(Option<i64>, Option<i64>)> =
                match crate::db::model_cache::lookup_opt(pool, &crate::db::model_cache::AVATAR_PART, p.avatar_part_id).await? {
                    Some(r) => Some(r.tuple(&["power_type", "power"])?),
                    None => None,
                };
            let Some((pt, pw)) = r else { anyhow::bail!("undefined method `detach' for nil:NilClass") };
            // PART_EFFECTS[power_type]: a negative type counts from the end, nil raises.
            let Some(pt) = pt else { anyhow::bail!("no implicit conversion from nil to integer") };
            let pt = crate::db::live_avatar::ruby_index(6, pt).unwrap_or(0) as i64;
            self.detach_effect(pool, pt, pw.unwrap_or(0)).await?;
        }
        // vanish_part's save_changes writes the columns that changed in memory.
        let mut sets: Vec<&str> = Vec::new();
        let mut vals: Vec<Option<i64>> = Vec::new();
        if equiped {
            sets.push("used = ?");
            vals.push(p.used);
        }
        if p.before_avatar_id != p.avatar_id {
            sets.push("before_avatar_id = ?");
            vals.push(p.avatar_id);
            p.before_avatar_id = p.avatar_id;
        }
        if p.avatar_id != Some(0) {
            sets.push("avatar_id = ?");
            vals.push(Some(0));
        }
        p.avatar_id = Some(0);
        if !sets.is_empty() {
            let sql = format!("UPDATE part_inventories SET {}, updated_at = ? WHERE id = ?", sets.join(", "));
            let mut q = crate::db::sql::query(&sql);
            for v in vals {
                q = q.bind(v);
            }
            crate::db::require_one(q.bind(time::format(time::now())).bind(p.id).execute(pool).await?.rows_affected(), "update")?;
        }
        Ok(true)
    }

    /// `AvatarPart#detach(avatar)`: the `PART_EFFECTS` method with `attached = false`.
    async fn detach_effect(&mut self, pool: &DbPool, power_type: i64, v: i64) -> anyhow::Result<()> {
        let id = self.id();
        // (column, the raw `+=` value, the value after the clamps)
        let (col, raw, val) = match power_type {
            PE_SHORTEN_RECOVERY_TIME => {
                let raw = self.row.recovery_interval.unwrap_or(0) + v * 60;
                ("recovery_interval", raw, raw.min(AVATAR_RECOVERY_SEC).max(60))
            }
            PE_INCREASE_QUEST_INVENTORY_MAX => {
                let x = self.row.quest_inventory_max.unwrap_or(0) - v;
                ("quest_inventory_max", x, x)
            }
            PE_MULTIPLY_EXP_POW => {
                let x = self.row.exp_pow.unwrap_or(0) - v;
                ("exp_pow", x, x)
            }
            PE_MULTIPLY_GEM_POW => {
                let x = self.row.gem_pow.unwrap_or(0) - v;
                ("gem_pow", x, x)
            }
            PE_SHORTEN_QUEST_FIND_TIME => {
                let raw = self.row.quest_find_pow.unwrap_or(0) + v;
                ("quest_find_pow", raw, raw.min(100))
            }
            _ => return Ok(()),
        };
        let slot = match col {
            "recovery_interval" => &mut self.row.recovery_interval,
            "quest_inventory_max" => &mut self.row.quest_inventory_max,
            "exp_pow" => &mut self.row.exp_pow,
            "gem_pow" => &mut self.row.gem_pow,
            _ => &mut self.row.quest_find_pow,
        };
        // Sequel marks the column on the `+=` when the raw value differs, and a clamp
        // back to the old value leaves it marked: save_changes still writes it.
        if *slot != Some(raw) || raw != val {
            *slot = Some(val);
            crate::db::avatar_validate(pool, id, self.row.name.as_deref()).await?;
            crate::db::require_one(crate::db::sql::query(&format!("UPDATE avatars SET {col} = ?, updated_at = ? WHERE id = ?"))
                .bind(val)
                .bind(time::format(time::now()))
                .bind(id)
                .execute(pool)
                .await?.rows_affected(), "update")?;
        }
        if power_type == PE_SHORTEN_RECOVERY_TIME {
            // energy_recovery_check(true): refresh, recover, save. The refresh drops
            // the cached part_inventories, so the next pass reads them again.
            if let Some(mut av) = crate::db::live_avatar::LiveAvatar::load(pool, id).await? {
                av.energy_recovery_check(true).await?;
            }
            if let Some(row) = crate::db::sql::query_as::<AvatarRow>(&format!("SELECT {AVATAR_COLS} FROM avatars WHERE id = ?"))
                .bind(id)
                .fetch_optional(pool)
                .await?
            {
                crate::db::times_ok(pool, "avatars", &[row.id]).await?;
                self.row = row;
            }
            self.parts = None;
            self.parts_refreshed = true;
        }
        Ok(())
    }

    /// Runs `work_end?` over `part_inventories`. Ruby iterates the array it
    /// loaded; when a detach refreshes the avatar the cache is dropped and read
    /// again next time, while the loop goes on with the old objects.
    async fn parts_work_end(&mut self, pool: &DbPool, log: bool) -> anyhow::Result<Vec<PartInv>> {
        Ok(self.parts_work_end_each(pool, log, false).await?.into_iter().map(|p| p.0).collect())
    }

    /// `parts_work_end`; with `lookup`, `AvatarPart[p.avatar_part_id]` after
    /// each part's `work_end?` (`get_equiped_parts_list`).
    async fn parts_work_end_each(
        &mut self,
        pool: &DbPool,
        log: bool,
        lookup: bool,
    ) -> anyhow::Result<Vec<(PartInv, Option<crate::db::model_cache::Row>)>> {
        let player = self.row.player_id.unwrap_or(0);
        self.parts(pool).await?;
        let mut list = self.parts.take().unwrap_or_default();
        self.parts_refreshed = false;
        let mut rows = Vec::new();
        for p in list.iter_mut() {
            if self.part_work_end(pool, p).await? && log {
                tracing::info!("<UID:{player}>Avatart:[chck_time_over] {}", p.id);
            }
            rows.push(if lookup {
                crate::db::model_cache::lookup_opt(pool, &crate::db::model_cache::AVATAR_PART, p.avatar_part_id).await?
            } else {
                None
            });
        }
        if !self.parts_refreshed {
            self.parts = Some(list.clone());
        }
        self.parts_refreshed = false;
        Ok(list.into_iter().zip(rows).collect())
    }

    /// `check_time_over_part(false)`.
    async fn expire_parts(&mut self, pool: &DbPool) -> anyhow::Result<()> {
        self.parts_work_end(pool, true).await?;
        Ok(())
    }

    /// `all_equiped_parts_check` followed by `save_changes`.
    async fn all_equiped_parts_check(&mut self, pool: &DbPool) -> anyhow::Result<()> {
        let mut recovery = AVATAR_RECOVERY_SEC;
        let mut quest_max = QUEST_MAX;
        let (mut exp_pow, mut gem_pow, mut find_pow) = (100, 100, 100);
        // get_equiped_parts_list: work_end? on each cached part, then `AvatarPart[p.avatar_part_id]`.
        let equipped: Vec<crate::db::model_cache::Row> = self
            .parts_work_end_each(pool, false, true)
            .await?
            .into_iter()
            .filter(|p| p.0.equiped())
            .filter_map(|p| p.1)
            .collect();
        for part in equipped {
            let (pt, pw): (Option<i64>, Option<i64>) = part.tuple(&["power_type", "power"])?;
            let pw = pw.unwrap_or(0);
            match pt.unwrap_or(0) {
                PE_SHORTEN_RECOVERY_TIME => {
                    recovery -= pw * 60;
                    if recovery < 60 {
                        recovery = 60;
                    }
                }
                PE_INCREASE_QUEST_INVENTORY_MAX => quest_max += pw,
                PE_MULTIPLY_EXP_POW => exp_pow += pw,
                PE_MULTIPLY_GEM_POW => gem_pow += pw,
                PE_SHORTEN_QUEST_FIND_TIME => find_pow -= pw,
                _ => {}
            }
        }
        let r = &mut self.row;
        // save_changes writes only the columns whose value changed.
        let mut sets: Vec<&str> = Vec::new();
        let mut vals: Vec<i64> = Vec::new();
        for (col, slot, v) in [
            ("recovery_interval", &mut r.recovery_interval, recovery),
            ("quest_inventory_max", &mut r.quest_inventory_max, quest_max),
            ("exp_pow", &mut r.exp_pow, exp_pow),
            ("gem_pow", &mut r.gem_pow, gem_pow),
            ("quest_find_pow", &mut r.quest_find_pow, find_pow),
        ] {
            if *slot != Some(v) {
                *slot = Some(v);
                sets.push(col);
                vals.push(v);
            }
        }
        if !sets.is_empty() {
            crate::db::avatar_validate(pool, r.id, r.name.as_deref()).await?;
            let sql = format!(
                "UPDATE avatars SET {}, updated_at = ? WHERE id = ?",
                sets.iter().map(|c| format!("{c} = ?")).collect::<Vec<_>>().join(", ")
            );
            let mut q = crate::db::sql::query(&sql);
            for v in vals {
                q = q.bind(v);
            }
            crate::db::require_one(q.bind(time::format(time::now())).bind(r.id).execute(pool).await?.rows_affected(), "update")?;
        }
        Ok(())
    }

    /// `get_next_recovery_time(false)`.
    async fn next_recovery_time(&mut self, pool: &DbPool) -> crate::db::sql::Result<i64> {
        let r = &mut self.row;
        // energy_max?: `energy == energy_max` (nil == nil holds).
        let max = r.energy == r.energy_max;
        let mut ret = 0;
        if let (Some(last), false) = (r.last_recovery_at.as_deref().and_then(time::parse), max) {
            let t = time::now();
            let mut last = last;
            if last > t {
                last = t.into();
                r.last_recovery_at = Some(time::format(t));
                crate::db::avatar_validate(pool, r.id, r.name.as_deref()).await?;
                Self::touch_avatar_last_recovery(pool, r.id, r.last_recovery_at.as_deref().unwrap()).await?;
            }
            let interval = r.recovery_interval.unwrap_or(0).max(1);
            // `interval - (t - last).to_i`, then `ret > 0 ? ret : 0`
            let r = num_bigint::BigInt::from(interval) - secs_trunc(&t.into(), &last);
            ret = if r > 0.into() { num_traits::ToPrimitive::to_i64(&r).unwrap_or(0) } else { 0 };
        }
        Ok(ret.max(0))
    }

    async fn touch_avatar_last_recovery(pool: &DbPool, id: i64, at: &str) -> crate::db::sql::Result<()> {
        crate::db::require_one_sqlx(crate::db::sql::query("UPDATE avatars SET last_recovery_at = ?, updated_at = ? WHERE id = ?")
            .bind(at)
            .bind(time::format(time::now()))
            .bind(id)
            .execute(pool)
            .await?.rows_affected(), "update")?;
        Ok(())
    }

    /// `get_event_quest_flag_inventory(event_id)`, creating it when missing.
    pub(crate) async fn event_flag(pool: &DbPool, avatar_id: i64, event_id: i64) -> crate::db::sql::Result<(i64, i64)> {
        let (f, c) = Self::event_flag_opt(pool, avatar_id, event_id).await?;
        Ok((f.unwrap_or(0), c.unwrap_or(0)))
    }

    /// `event_flag` with the columns as they are (nil included).
    pub(crate) async fn event_flag_opt(pool: &DbPool, avatar_id: i64, event_id: i64) -> crate::db::sql::Result<(Option<i64>, Option<i64>)> {
        let rows: Vec<(i64, Option<i64>, Option<i64>)> =
            crate::db::sql::query_as("SELECT event_id, quest_flag, quest_clear_num FROM event_quest_flag_inventories WHERE avatar_id = ?")
                .bind(avatar_id)
                .fetch_all(pool)
                .await?;
        // Ruby keeps the last match.
        if let Some(r) = rows.iter().rev().find(|r| r.0 == event_id) {
            return Ok((r.1, r.2));
        }
        let map_start = match event_id {
            QUEST_TUTORIAL_ID => QUEST_TUTORIAL_MAP_START,
            QUEST_CHARA_VOTE_ID => QUEST_CHARA_VOTE_MAP_END,
            _ => QUEST_EVENT_MAP_START,
        };
        let (st_c, st_u) = crate::time::save_stamps();
        crate::db::sql::query(
            "INSERT INTO event_quest_flag_inventories (avatar_id, event_id, quest_flag, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(avatar_id)
        .bind(event_id)
        .bind(map_start)
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?;
        Ok((Some(map_start), Some(0)))
    }

    async fn deck_cost(pool: &DbPool, d: &DeckSet) -> anyhow::Result<i64> {
        let mut ret = 0;
        if d.cards.len() > CHARA_CARD_DECK_MAX {
            return Ok(0);
        }
        let mut costs = Vec::new();
        for i in &d.cards {
            if let Some(cc) = chara_card_opt(pool, i.chara_card_id).await? {
                costs.push(cc.deck_cost.unwrap_or(0));
            }
        }
        if d.cards.len() == 1 {
            ret += costs.first().copied().unwrap_or(0);
        } else if let Some(&max) = costs.iter().max() {
            for c in &costs {
                let rem = ((max - c) / DECK_COST_CORRECTION_CRITERIA).min(2);
                ret += c + rem * DECK_COST_CORRECTION_VALUE;
            }
        }
        for s in &d.slots {
            ret += Self::slot_cost(pool, s).await?;
        }
        Ok(ret)
    }

    /// `CharaCardSlotInventory#deck_cost`.
    async fn slot_cost(pool: &DbPool, s: &SlotInv) -> anyhow::Result<i64> {
        let id = s.card_id.unwrap_or(0);
        Ok(match s.kind.unwrap_or(-1) {
            SCT_WEAPON => {
                let combine = if s.combined() {
                    crate::db::combine::combine_cost_of(s.combine_param1_str.as_deref(), s.combine_param3)
                        .map_err(|e| crate::db::sql::Error::Protocol(e.into()))?
                } else {
                    0
                };
                combine + card_cost(pool, "weapon_cards", id).await?.unwrap_or(0)
            }
            SCT_EQUIP => card_cost(pool, "equip_cards", id).await?.unwrap_or(0),
            SCT_EVENT => card_cost(pool, "event_cards", id).await?.unwrap_or(0),
            _ => 0,
        })
    }

    /// `CharaCardDeck#current_chara_cost`: the cost of the character cards
    /// (chara, reborn, episode) and of the slots at their positions.
    async fn deck_chara_cost(pool: &DbPool, d: &DeckSet) -> anyhow::Result<i64> {
        let mut ret = 0;
        if d.cards.len() > CHARA_CARD_DECK_MAX {
            return Ok(0);
        }
        let kind_ok = |k: Option<i64>| matches!(k, Some(CC_KIND_CHARA | CC_KIND_REBORN_CHARA | CC_KIND_EPISODE));
        let mut idx: Vec<Option<i64>> = Vec::new();
        if d.cards.len() == 1 {
            if let Some(cc) = chara_card_opt(pool, d.cards[0].chara_card_id).await? {
                if kind_ok(cc.kind) {
                    ret += cc.deck_cost.unwrap_or(0);
                    idx.push(d.cards[0].position);
                }
            }
        } else if d.cards.len() > 1 {
            let mut costs = Vec::new();
            for i in &d.cards {
                if let Some(cc) = chara_card_opt(pool, i.chara_card_id).await? {
                    if kind_ok(cc.kind) {
                        costs.push(cc.deck_cost.unwrap_or(0));
                        idx.push(i.position);
                    }
                }
            }
            if let Some(&max) = costs.iter().max() {
                for c in &costs {
                    let rem = ((max - c) / DECK_COST_CORRECTION_CRITERIA).min(2);
                    ret += c + rem * DECK_COST_CORRECTION_VALUE;
                }
            }
        }
        for s in &d.slots {
            // `check_idx_list.include?(c.deck_position)`: a nil position matches a nil.
            if idx.contains(&s.deck_position) {
                ret += Self::slot_cost(pool, s).await?;
            }
        }
        Ok(ret)
    }

    /// Arguments of `sc_avatar_info`, in order (`get_avatar_info_set`).
    pub async fn info_set(&mut self, pool: &DbPool) -> anyhow::Result<AvatarInfo> {
        self.expire_parts(pool).await?;
        self.all_equiped_parts_check(pool).await?;
        let remain = self.next_recovery_time(pool).await?;
        let now = time::now();
        let parts = self.parts(pool).await?.clone();
        let items: Vec<ItemInv> =
            crate::db::sql::query_as("SELECT id, avatar_item_id, state FROM item_inventories WHERE avatar_id = ? AND state < ? ORDER BY id")
                .bind(self.id())
                .bind(ITEM_STATE_USED)
                .fetch_all(pool)
                .await?;
        let decks = self.decks.clone();
        let cards: Vec<&CardInv> = decks.iter().flat_map(|d| d.cards.iter()).collect();
        let slots: Vec<(usize, &SlotInv)> =
            decks.iter().enumerate().flat_map(|(i, d)| d.slots.iter().map(move |s| (i, s))).collect();
        let mut costs = Vec::new();
        for d in &decks {
            costs.push(Self::deck_cost(pool, d).await?);
        }

        // Quests: quest_find? marks found quests as new in the cached objects.
        let mut quest_ids = Vec::new();
        for q in self.quests.iter_mut() {
            if q.status == Some(QS_PENDING) {
                // `Time.now.utc > find_at`: a nil find_at raises.
                let Some(f) = q.find_at.as_deref().and_then(time::parse) else {
                    anyhow::bail!("comparison of Time with nil failed")
                };
                let found = time::now() > f;
                if found {
                    q.status = Some(QS_NEW);
                    Self::touch(pool, "avatar_quest_inventories", q.id, "status = ?", vec![Some(QS_NEW)]).await?;
                    quest_ids.push(q.quest_id);
                } else {
                    quest_ids.push(Some(0));
                }
            } else {
                quest_ids.push(q.quest_id);
            }
        }
        let qnow = time::now();
        let find_times: Vec<num_bigint::BigInt> = self
            .quests
            .iter()
            .map(|q| {
                if q.status == Some(QS_PENDING) {
                    q.find_at.as_deref().and_then(time::parse).map_or(0.into(), |f| secs_trunc(&f, &qnow.into()))
                } else {
                    0.into()
                }
            })
            .collect();
        let mut ba_names = Vec::new();
        for q in &self.quests {
            let name = match q.before_avatar_id {
                None | Some(0) => None,
                Some(id) => {
                    let r: Option<(crate::db::RawText,)> =
                        crate::db::sql::query_as("SELECT name FROM avatars WHERE id = ?").bind(id).fetch_optional(pool).await?;
                    // `defined?(Avatar[id].name)` holds for a row: a nil name joins as "".
                    r.map(|r| r.0 .0.unwrap_or_default())
                }
            };
            ba_names.push(name.unwrap_or_else(|| QUEST_PRESENT_AVATAR_NAME_NIL.to_string()));
        }

        let sale_rest = self
            .row
            .sale_limit_at
            .as_deref()
            .and_then(time::parse)
            .map_or(0, |l| if now <= l { crate::rtime::wrap_i64(&secs_trunc(&l, &now.into())) } else { 0 });
        let (ev_flag, ev_clear) = Self::event_flag(pool, self.id(), QUEST_EVENT_ID).await?;
        let (tu_flag, tu_clear) = Self::event_flag(pool, self.id(), QUEST_TUTORIAL_ID).await?;
        let (cv_flag, cv_clear) = Self::event_flag(pool, self.id(), QUEST_CHARA_VOTE_ID).await?;

        let r = &self.row;
        Ok(AvatarInfo {
            id: r.id,
            name: r.name.clone().unwrap_or_default(),
            gems: r.gems.unwrap_or(0),
            exp: r.exp.unwrap_or(0),
            level: r.level.unwrap_or(0),
            energy: r.energy.unwrap_or(0),
            energy_max: r.energy_max.unwrap_or(0),
            recov_inter: r.recovery_interval.unwrap_or(0),
            remain_time: remain,
            point: r.point.unwrap_or(0),
            win: r.win.unwrap_or(0),
            lose: r.lose.unwrap_or(0),
            draw: r.draw.unwrap_or(0),
            part_num: parts.len() as i64,
            part_inv_id: join(parts.iter().map(|p| p.id)),
            part_array: join_opt(parts.iter().map(|p| p.avatar_part_id)),
            part_used: join_opt(parts.iter().map(|p| p.used)),
            part_end_at: join(parts.iter().map(|p| p.end_at_secs(now))),
            item_num: items.len() as i64,
            item_inv_id: join(items.iter().map(|i| i.id)),
            item_array: join_opt(items.iter().map(|i| i.avatar_item_id)),
            item_state_array: join_opt(items.iter().map(|i| i.state)),
            deck_num: decks.len() as i64,
            deck_name: decks.iter().map(|d| d.deck.name.clone().unwrap_or_default()).collect::<Vec<_>>().join(","),
            deck_kind: join_opt(decks.iter().map(|d| d.deck.kind)),
            deck_level: join_opt(decks.iter().map(|d| d.deck.level)),
            deck_exp: join_opt(decks.iter().map(|d| d.deck.exp)),
            deck_status: join_opt(decks.iter().map(|d| d.deck.status)),
            deck_cost: join(costs),
            deck_max_cost: join_opt(decks.iter().map(|d| d.deck.max_cost)),
            card_num: cards.len() as i64,
            card_inv_id: join(cards.iter().map(|c| c.id)),
            card_array: join_opt(cards.iter().map(|c| c.chara_card_id)),
            deck_index: join(cards.iter().map(|c| {
                decks.iter().position(|d| Some(d.deck.id) == c.chara_card_deck_id).map_or(String::new(), |i| i.to_string())
            })),
            deck_position: join_opt(cards.iter().map(|c| c.position)),
            slots_num: slots.len() as i64,
            slot_inv_id: join(slots.iter().map(|(_, s)| s.id)),
            slot_array: join_opt(slots.iter().map(|(_, s)| s.card_id)),
            slot_type: join_opt(slots.iter().map(|(_, s)| s.kind)),
            slot_combined: join(slots.iter().map(|(_, s)| s.combined())),
            slot_combine_data: join(slots.iter().filter(|(_, s)| s.combined()).map(|(_, s)| {
                format!(
                    "{}|{}|{}|{}|{}|{}",
                    // `set.join("|")`: nil is "".
                    s.level.map_or(String::new(), |v| v.to_string()),
                    s.exp.map_or(String::new(), |v| v.to_string()),
                    s.combine_param1_upper(),
                    s.combine_param1_lower(),
                    s.combine_param2.map_or(String::new(), |v| v.to_string()),
                    s.combine_param3.map_or(String::new(), |v| v.to_string())
                )
            })),
            slot_deck_index: join(slots.iter().map(|(i, _)| *i)),
            slot_deck_position: join(slots.iter().map(|(_, s)| s.deck_position.map_or(String::new(), |v| v.to_string()))),
            slot_card_position: join(slots.iter().map(|(_, s)| s.card_position.map_or(String::new(), |v| v.to_string()))),
            quest_max: r.quest_inventory_max.unwrap_or(0),
            quest_num: self.quests.len() as i64,
            quest_inv_id: join(self.quests.iter().map(|q| q.id)),
            quest_array: join_opt(quest_ids),
            quest_status: join(self.quests.iter().map(|q| q.status.map_or(String::new(), |v| v.to_string()))),
            quest_find_time: join(find_times),
            quest_ba_name: ba_names.join(","),
            // No `|| 0` here in the original: a nil fails in `pack` (`encode`).
            quest_flag: r.quest_flag,
            quest_clear_num: r.quest_clear_num,
            friend_max: r.friend_max.unwrap_or(10),
            part_max: r.part_inventory_max.unwrap_or(30),
            free_duel_count: r.free_duel_count.unwrap_or(0),
            exp_pow: r.exp_pow.unwrap_or(0),
            gem_pow: r.gem_pow.unwrap_or(0),
            quest_find_pow: r.quest_find_pow.unwrap_or(0),
            current_deck: r.current_deck.unwrap_or(0),
            sale_type: r.sale_type.unwrap_or(0),
            sale_limit_rest_time: sale_rest,
            favorite_chara_id: r.favorite_chara_id.unwrap_or(0),
            floor_count: r.floor_count.unwrap_or(0),
            event_quest_flag: ev_flag,
            event_quest_clear_num: ev_clear,
            tutorial_quest_flag: tu_flag,
            tutorial_quest_clear_num: tu_clear,
            chara_vote_quest_flag: cv_flag,
            chara_vote_quest_clear_num: cv_clear,
        })
    }
}

/// Values of `sc_avatar_info`.
#[derive(Debug, Clone, PartialEq)]
pub struct AvatarInfo {
    pub id: i64,
    pub name: String,
    pub gems: i128,
    pub exp: i64,
    pub level: i64,
    pub energy: i64,
    pub energy_max: i64,
    pub recov_inter: i64,
    pub remain_time: i64,
    pub point: i64,
    pub win: i64,
    pub lose: i64,
    pub draw: i64,
    pub part_num: i64,
    pub part_inv_id: String,
    pub part_array: String,
    pub part_used: String,
    pub part_end_at: String,
    pub item_num: i64,
    pub item_inv_id: String,
    pub item_array: String,
    pub item_state_array: String,
    pub deck_num: i64,
    pub deck_name: String,
    pub deck_kind: String,
    pub deck_level: String,
    pub deck_exp: String,
    pub deck_status: String,
    pub deck_cost: String,
    pub deck_max_cost: String,
    pub card_num: i64,
    pub card_inv_id: String,
    pub card_array: String,
    pub deck_index: String,
    pub deck_position: String,
    pub slots_num: i64,
    pub slot_inv_id: String,
    pub slot_array: String,
    pub slot_type: String,
    pub slot_combined: String,
    pub slot_combine_data: String,
    pub slot_deck_index: String,
    pub slot_deck_position: String,
    pub slot_card_position: String,
    pub quest_max: i64,
    pub quest_num: i64,
    pub quest_inv_id: String,
    pub quest_array: String,
    pub quest_status: String,
    pub quest_find_time: String,
    pub quest_ba_name: String,
    pub quest_flag: Option<i64>,
    pub quest_clear_num: Option<i64>,
    pub friend_max: i64,
    pub part_max: i64,
    pub free_duel_count: i64,
    pub exp_pow: i64,
    pub gem_pow: i64,
    pub quest_find_pow: i64,
    pub current_deck: i64,
    pub sale_type: i64,
    pub sale_limit_rest_time: i64,
    pub favorite_chara_id: i64,
    pub floor_count: i64,
    pub event_quest_flag: i64,
    pub event_quest_clear_num: i64,
    pub tutorial_quest_flag: i64,
    pub tutorial_quest_clear_num: i64,
    pub chara_vote_quest_flag: i64,
    pub chara_vote_quest_clear_num: i64,
}

macro_rules! avatar_info_call {
    ($s:ident, $f:path) => {{
        let i = |v: i64| v as u32;
        let c = |v: i64| v as i8;
        let s = $s;
        Ok($f(
            i(s.id), &s.name, s.gems as u32, i(s.exp), i(s.level), i(s.energy), i(s.energy_max),
            i(s.recov_inter), i(s.remain_time), i(s.point), i(s.win), i(s.lose), i(s.draw),
            i(s.part_num), &s.part_inv_id, &s.part_array, &s.part_used, &s.part_end_at,
            i(s.item_num), &s.item_inv_id, &s.item_array, &s.item_state_array, i(s.deck_num),
            &s.deck_name, &s.deck_kind, &s.deck_level, &s.deck_exp, &s.deck_status, &s.deck_cost,
            &s.deck_max_cost, i(s.card_num), &s.card_inv_id, &s.card_array, &s.deck_index,
            &s.deck_position, i(s.slots_num), &s.slot_inv_id, &s.slot_array, &s.slot_type,
            &s.slot_combined, &s.slot_combine_data, &s.slot_deck_index, &s.slot_deck_position,
            &s.slot_card_position, c(s.quest_max), c(s.quest_num), &s.quest_inv_id, &s.quest_array,
            &s.quest_status, &s.quest_find_time, &s.quest_ba_name, i(crate::db::live_avatar::pk(s.quest_flag)?), i(crate::db::live_avatar::pk(s.quest_clear_num)?),
            i(s.friend_max), i(s.part_max), c(s.free_duel_count), i(s.exp_pow), i(s.gem_pow),
            i(s.quest_find_pow), c(s.current_deck), c(s.sale_type), i(s.sale_limit_rest_time),
            i(s.favorite_chara_id), i(s.floor_count), i(s.event_quest_flag), i(s.event_quest_clear_num),
            i(s.tutorial_quest_flag), i(s.tutorial_quest_clear_num), i(s.chara_vote_quest_flag),
            i(s.chara_vote_quest_clear_num),
        ))
    }};
}

impl AvatarInfo {
    /// Encode as the Data server's `sc_avatar_info` (`int` packs as `N`, `char` as `c`).
    pub fn encode(&self) -> anyhow::Result<Vec<u8>> {
        avatar_info_call!(self, unlight_protocol::data::send::sc_avatar_info)
    }

    /// The same values as the Lobby server's `sc_avatar_info`.
    pub fn encode_lobby(&self) -> anyhow::Result<Vec<u8>> {
        avatar_info_call!(self, unlight_protocol::lobby::send::sc_avatar_info)
    }
}
