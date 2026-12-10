//! The quest part of `Avatar`: getting, starting, advancing, clearing,
//! deleting and sending quests (`AvatarQuestInventory`, `Quest`,
//! `QuestMap`, `QuestLand`, `QuestLog`, `QuestClearLog`).

use std::sync::LazyLock;

use serde_json::Value;
use crate::db::sql::DbPool;

use crate::db::achievement::{AchEvent, TG_OWN_CARD};
use crate::db::avatar::AvatarState;
use crate::db::live_avatar::{n, nm, LiveAvatar, Val};
use crate::db::scenario::Lit;
use crate::time;

/// Constants dumped by `tools/dump_quest_constants.rb`.
static C: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../../../protocol/quest_constants.json")).unwrap());

fn ints(v: &Value) -> Vec<i64> {
    v.as_array().map(|a| a.iter().filter_map(Value::as_i64).collect()).unwrap_or_default()
}

pub const QS_NEW: i64 = 0;
pub const QS_UNSOLVE: i64 = 1;
pub const QS_INPROGRESS: i64 = 2;
pub const QS_SOLVED: i64 = 3;
pub const QS_PENDING: i64 = 4;
pub const QS_FAILED: i64 = 5;
pub const QS_PRESENTED: i64 = 6;
const QT_ADVENTURE: i64 = 0;
const QT_TREASURE: i64 = 1;
const QT_BOSS: i64 = 2;
pub const CDS_NONE: i64 = 0;
pub const CDS_QUEST: i64 = 1;

pub const RESULT_WIN: i64 = 0;
pub const RESULT_LOSE: i64 = 1;
pub const RESULT_DEAD_END: i64 = 3;
pub const RESULT_DELETE: i64 = 4;

pub const ERROR_AP_LACK: i64 = 1;
pub const ERROR_NOT_EXIST_CHARA: i64 = 15;
pub const ERROR_NOT_EXIST_DECK: i64 = 16;
pub const ERROR_MAX_QUEST: i64 = 30;
pub const ERROR_WRONG_QUEST_MAP_NO: i64 = 31;
pub const ERROR_NOT_ENOUGH_LEVEL: i64 = 32;
pub const ERROR_QUEST_INV_IS_NONE: i64 = 40;
pub const ERROR_QUEST_STATUS_WRONG: i64 = 41;
pub const ERROR_DECK_IS_ALREADY_QUESTED: i64 = 42;
pub const ERROR_NEXT_QUEST_LAMD_WRONG: i64 = 43;
pub const ERROR_SEND_QUEST: i64 = 80;
pub const ERROR_SEND_QUEST_WRONG_QUEST: i64 = 81;
pub const ERROR_SEND_QUEST_MAX: i64 = 82;
pub const ERROR_SEND_QUEST_SAME_IP: i64 = 83;
pub const ERROR_SEND_QUEST_NOT_SENDER: i64 = 84;
pub const ERROR_SEND_QUEST_EVENT_QUEST: i64 = 85;

const ERROR_ITEM_NOT_BOSS_FLAG: i64 = 71;
const ERROR_ITEM_UNABLE_MAP: i64 = 74;
/// `QUEST_AREA_MAP_LIST`, by quest type: normal, tutorial, event, chara vote.
const AREA_NORMAL: [&[i64]; 6] = [
    &[0, 1, 2],
    &[3, 4, 5, 6, 7, 8, 9, 10],
    &[11, 12, 13, 14, 15, 16, 17, 18],
    &[19, 20, 21, 22, 23, 24, 25, 26],
    &[27, 28, 29, 30, 31, 32, 33, 34],
    &[35],
];
const AREA_TUTORIAL: [&[i64]; 1] = [&[2009, 2010, 2011, 2012, 2013]];
const AREA_EVENT: [&[i64]; 1] = [&[3026, 3027, 3028, 3029, 3030]];
const AREA_CHARA_VOTE: [&[i64]; 1] = [&[5001, 5002, 5003, 5004, 5005, 5006, 5007, 5008, 5009, 5010]];

const QUEST_TUTORIAL_MAP_START: i64 = 2008;
const QUEST_EVENT_MAP_START: i64 = 3026;
const QUEST_CHARA_VOTE_MAP_START: i64 = 5000;
const QUEST_CAP: i64 = 35;
const TUTORIAL_QUEST_CAP: i64 = 2012;
const EVENT_QUEST_CAP: i64 = 3030;
const CHARA_VOTE_QUEST_CAP: i64 = 5009;
const QUEST_TUTORIAL_ID: i64 = 2;
const QUEST_EVENT_ID: i64 = 9;
const QUEST_CHARA_VOTE_ID: i64 = 4;
const QUEST_TYPE_EVENT: i64 = 1;
const QUEST_TYPE_TUTORIAL: i64 = 2;
const QUEST_TYPE_CHARA_VOTE: i64 = 3;
pub const QUEST_PRESENT_AVATAR_NAME_NIL: &str = "n";
const QUEST_LOG_LIMIT: i64 = 20;
const QUEST_LOG_TYPE_AVATAR: i64 = 0;
const NOTICE_TYPE_QUEST_PRESENT: i64 = 6;
const NOTICE_TYPE_QUEST_SUCC: i64 = 10;
const QM_EV_INFINITE_TOWER: i64 = 991;
const TG_BONUS_GAME: i64 = 7;
const TREASURE_ALLOC_TYPE_COST: i64 = 1;
const COLLUMN_PATH: [i64; 3] = [0b100, 0b010, 0b001];
/// `QuestClearLog::VALUE`, by the number of cards in the deck.
const CLEAR_LOG_VALUE: [f64; 4] = [0.0, 3.0, 1.5, 1.0];
const QE_CHRISTMAS2014_START_ID: i64 = 20919;
const QE_CHRISTMAS2014_END_ID: i64 = 20946;
const QEV_XMAS_PART_ID: i64 = 200;
const QEV_RARITY: i64 = 6;
const QM_EV_XMAS2014_LAND: i64 = 226;
const WEEK_DUEL_ACHIEVEMENT_CHECK_IDS: [i64; 7] = [288, 289, 290, 291, 292, 293, 294];
const WEEK_QUEST_ACHIEVEMENT_CHECK_IDS: [i64; 7] = [429, 430, 431, 432, 433, 434, 435];
const ACHIEVEMENT_STATE_FINISH: i64 = 1;

/// Quest server events (`AvatarEvent` quest functions).
#[derive(Debug, Clone, PartialEq)]
pub enum QuestEvent {
    /// `quest_get_event(inv, quest_id, timer, pow, state, ba_name)`
    Get(i64, i64, i64, i64, i64, String),
    /// `quest_state_update_event(inv, state, quest_id)`
    StateUpdate(i64, i64, i64),
    /// `quest_progress_update_event(inv, progress)`
    ProgressUpdate(i64, i64),
    /// `quest_deck_state_update_event(deck_index, state, hp0, hp1, hp2)`
    DeckStateUpdate(i64, i64, i64, i64, i64),
    /// `quest_deleted_event(inv)`
    Deleted(i64),
    /// `floor_count_update_event(floor)`
    FloorCount(i64),
    /// `quest_flag_update_event(flag)`
    FlagUpdate(i64),
    /// `quest_clear_num_update_event(n)`
    ClearNumUpdate(i64),
    /// `event_quest_flag_update_event(type, flag)`
    EventFlagUpdate(i64, i64),
    /// `event_quest_clear_num_update_event(type, n)`
    EventClearNumUpdate(i64, i64),
    /// `get_quest_treasure_event(type, slot, value)`
    Treasure(i64, i64, i64),
    /// `quest_find_at_update_event(inv, seconds left)`
    FindAtUpdate(i64, i64),
}

/// An `avatar_quest_inventories` row.
#[derive(Debug, Clone, crate::db::sql::FromRow)]
pub struct QuestInv {
    pub id: i64,
    pub avatar_id: Option<i64>,
    pub quest_id: Option<i64>,
    pub status: Option<i64>,
    pub progress: Option<i64>,
    pub deck_index: Option<i64>,
    pub hp0: Option<i64>,
    pub hp1: Option<i64>,
    pub hp2: Option<i64>,
    pub before_avatar_id: Option<i64>,
    #[db(try_from = "crate::db::DbTime")]
    pub find_at: Option<String>,
    #[db(try_from = "crate::db::DbTime")]
    created_at: Option<String>,
}

const INV_COLS: &str =
    "id, avatar_id, quest_id, status, progress, deck_index, hp0, hp1, hp2, before_avatar_id, find_at, created_at";

impl QuestInv {
    /// `AvatarQuestInventory[id]`.
    pub async fn load(pool: &DbPool, id: i64) -> anyhow::Result<Option<Self>> {
        let r: Option<Self> = crate::db::sql::query_as(&format!("SELECT {INV_COLS} FROM avatar_quest_inventories WHERE id = ?"))
            .bind(id)
            .fetch_optional(pool)
            .await?;
        if let Some(r) = &r {
            crate::db::times_ok(pool, "avatar_quest_inventories", &[r.id]).await?;
        }
        Ok(r)
    }

    /// `save_changes` of the given columns (with `updated_at`).
    async fn save(&self, pool: &DbPool, cols: &[(&str, Option<i64>)]) -> anyhow::Result<()> {
        if cols.is_empty() {
            return Ok(());
        }
        let set: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
        let sql = format!("UPDATE avatar_quest_inventories SET {}, updated_at = ? WHERE id = ?", set.join(", "));
        let mut q = crate::db::sql::query(&sql);
        for (_, v) in cols {
            q = q.bind(*v);
        }
        crate::db::require_one(q.bind(time::format(time::now())).bind(self.id).execute(pool).await?.rows_affected(), "update")?;
        Ok(())
    }

    /// `save`: every column of the loaded row (Time columns in Sequel's literal form).
    async fn save_full(&self, pool: &DbPool) -> anyhow::Result<()> {
        let t = |v: &Option<String>| v.as_deref().and_then(time::parse).map(|t| time::format_wide(&t));
        crate::db::require_one(
            crate::db::sql::query(
                "UPDATE avatar_quest_inventories SET avatar_id = ?, quest_id = ?, status = ?, progress = ?, deck_index = ?, \
                 hp0 = ?, hp1 = ?, hp2 = ?, before_avatar_id = ?, find_at = ?, created_at = ?, updated_at = ? WHERE id = ?",
            )
            .bind(self.avatar_id)
            .bind(self.quest_id)
            .bind(self.status)
            .bind(self.progress)
            .bind(self.deck_index)
            .bind(self.hp0)
            .bind(self.hp1)
            .bind(self.hp2)
            .bind(self.before_avatar_id)
            .bind(t(&self.find_at))
            .bind(t(&self.created_at))
            .bind(time::format(time::now()))
            .bind(self.id)
            .execute(pool)
            .await?
            .rows_affected(),
            "update",
        )?;
        Ok(())
    }

    fn unsolved(&self) -> bool {
        matches!(self.status, Some(QS_UNSOLVE | QS_NEW | QS_PRESENTED))
    }

    fn presented(&self) -> bool {
        self.avatar_id != self.before_avatar_id
    }

    /// `clear_all(succ)`.
    async fn clear_all(&mut self, pool: &DbPool, succ: bool) -> anyhow::Result<()> {
        self.status = Some(if succ { QS_SOLVED } else { QS_FAILED });
        self.before_avatar_id = self.avatar_id;
        self.avatar_id = Some(0);
        tracing::info!("QUEST_INV: [clear_all]inv_id:{},succ {succ}", self.id);
        self.save(pool, &[("status", self.status), ("before_avatar_id", self.before_avatar_id), ("avatar_id", Some(0))])
            .await
    }

    /// `get_damage_set`.
    pub fn damage_set(&self) -> [i64; 3] {
        [n(self.hp0), n(self.hp1), n(self.hp2)]
    }

    /// `set_damage_set(set)` with a duel's damage list (nil entries skipped).
    pub async fn set_damage_list(&mut self, pool: &DbPool, set: &[i64]) -> anyhow::Result<()> {
        let mut cols = Vec::new();
        for (i, c) in ["hp0", "hp1", "hp2"].into_iter().enumerate() {
            let Some(&v) = set.get(i) else { continue };
            let slot = match i {
                0 => &mut self.hp0,
                1 => &mut self.hp1,
                _ => &mut self.hp2,
            };
            if *slot != Some(v) {
                *slot = Some(v);
                cols.push((c, Some(v)));
            }
        }
        self.save(pool, &cols).await
    }

    /// `set_damage_set(set)`.
    async fn set_damage_set(&mut self, pool: &DbPool, set: [i64; 3]) -> anyhow::Result<()> {
        let mut cols = Vec::new();
        for (i, c) in ["hp0", "hp1", "hp2"].into_iter().enumerate() {
            let slot = match i {
                0 => &mut self.hp0,
                1 => &mut self.hp1,
                _ => &mut self.hp2,
            };
            if *slot != Some(set[i]) {
                *slot = Some(set[i]);
                cols.push((c, Some(set[i])));
            }
        }
        self.save(pool, &cols).await
    }
}

/// A `quests` row with its land and road tables.
#[derive(Debug, Clone)]
pub struct Quest {
    pub id: i64,
    pub quest_map_id: i64,
    pub ap: Option<i64>,
    pub kind: i64,
    pub difficulty: i64,
    pub rarity: i64,
    pub lands: [i64; 15],
    /// `land_set` as the columns hold it (nil included).
    pub land_ids: [Option<i64>; 15],
    pub nexts: [i64; 15],
    /// `next_set` as the columns hold it (nil included).
    pub next_ids: [Option<i64>; 15],
    pub story_no: Option<i64>,
}

const CELLS: [&str; 15] = ["0_0", "0_1", "0_2", "1_0", "1_1", "1_2", "2_0", "2_1", "2_2", "3_0", "3_1", "3_2", "4_0", "4_1", "4_2"];

impl Quest {
    /// `Quest[id]`.
    pub async fn load(pool: &DbPool, id: i64) -> anyhow::Result<Option<Self>> {
        let Some(r) = crate::db::model_cache::lookup(pool, &crate::db::model_cache::QUEST, id).await? else {
            return Ok(None);
        };
        let g = |c: &str| -> anyhow::Result<Option<i64>> { r.get(c) };
        let mut lands = [0; 15];
        let mut land_ids = [None; 15];
        let mut nexts = [0; 15];
        let mut next_ids = [None; 15];
        for (i, c) in CELLS.iter().enumerate() {
            land_ids[i] = g(&format!("quest_land_id_{c}"))?;
            lands[i] = n(land_ids[i]);
            next_ids[i] = g(&format!("next_{c}"))?;
            nexts[i] = n(next_ids[i]);
        }
        Ok(Some(Self {
            id,
            quest_map_id: n(g("quest_map_id")?),
            ap: g("ap")?,
            kind: n(g("kind")?),
            difficulty: n(g("difficulty")?),
            rarity: n(g("rarity")?),
            lands,
            land_ids,
            nexts,
            next_ids,
            story_no: g("story_no")?,
        }))
    }

    /// Ruby `array[pos]` for a possibly negative position.
    fn at(a: &[i64; 15], pos: i64) -> Option<i64> {
        let i = if pos < 0 { pos + 15 } else { pos };
        (0..15).contains(&i).then(|| a[i as usize])
    }

    /// `QuestLand[land_set[pos]]`.
    async fn land_row(&self, pool: &DbPool, pos: i64) -> anyhow::Result<Option<crate::db::model_cache::Row>> {
        let i = if pos < 0 { pos + 15 } else { pos };
        let id = if (0..15).contains(&i) { self.land_ids[i as usize] } else { None };
        crate::db::model_cache::lookup_opt(pool, &crate::db::model_cache::QUEST_LAND, id).await
    }

    async fn land(&self, pool: &DbPool, pos: i64) -> anyhow::Result<Option<(i64, i64, i64)>> {
        let Some(r) = self.land_row(pool, pos).await? else { return Ok(None) };
        let (m, t, s): (Option<i64>, Option<i64>, Option<i64>) = r.tuple(&["monstar_no", "treasure_no", "stage"])?;
        Ok(Some((n(m), n(t), n(s))))
    }

    /// `get_position_enemy(pos)`.
    /// `None`: the land's `monstar_no` is nil.
    pub async fn position_enemy(&self, pool: &DbPool, pos: i64) -> anyhow::Result<Option<i64>> {
        let Some(r) = self.land_row(pool, pos).await? else { return Ok(Some(0)) };
        r.get("monstar_no")
    }

    /// `get_land_id(pos)` (`land_set[pos]`).
    pub fn land_id(&self, pos: i64) -> Option<i64> {
        Self::at(&self.lands, pos)
    }

    /// `get_position_treasure(pos)`.
    pub async fn position_treasure(&self, pool: &DbPool, pos: i64) -> anyhow::Result<i64> {
        Ok(self.land(pool, pos).await?.map_or(0, |l| l.1))
    }

    /// `get_position_stage(pos)`.
    pub async fn position_stage(&self, pool: &DbPool, pos: i64) -> anyhow::Result<i64> {
        Ok(self.land(pool, pos).await?.map_or(0, |l| l.2))
    }

    /// `get_position_bonus_level(pos)`: the treasure value of a bonus game land.
    pub async fn position_bonus_level(&self, pool: &DbPool, pos: i64) -> anyhow::Result<i64> {
        let Some((_, t, _)) = self.land(pool, pos).await? else { return Ok(0) };
        // treasure_genre / treasure_bonus_level each read `TreasureData[treasure_no]`,
        // and fall back to treasure_no.
        let genre = if t > 0 { treasure(pool, t).await?.map_or(Some(t), |d| d.treasure_type) } else { Some(t) };
        if genre != Some(TG_BONUS_GAME) {
            return Ok(0);
        }
        Ok(if t > 0 { treasure(pool, t).await?.map_or(t, |d| n(d.value)) } else { t })
    }

    /// `get_end_position_set`.
    fn end_positions(&self) -> Vec<i64> {
        (0..15).filter(|&i| self.land_ids[i] != Some(0) && self.next_ids[i] == Some(0)).map(|i| i as i64).collect()
    }

    /// `check_road_exist?(dept, dest)`.
    fn check_road_exist(&self, dept: Option<i64>, dest: Option<i64>) -> anyhow::Result<bool> {
        // `dest_raw` stays nil for a nil dest, and `dept && dest` fails.
        let Some(dest) = dest else { return Ok(false) };
        if dest.div_euclid(3) == 0 {
            return Ok(true);
        }
        let Some(dept) = dept else { return Ok(false) };
        let Some(path) = Self::at(&self.nexts, dept) else {
            anyhow::bail!("undefined method `&' for nil:NilClass")
        };
        Ok(dept.div_euclid(3) + 1 == dest.div_euclid(3) && path & COLLUMN_PATH[dest.rem_euclid(3) as usize] > 0)
    }
}

/// A `treasure_datas` row.
#[derive(Debug, Clone, Copy)]
struct Treasure {
    treasure_type: Option<i64>,
    slot_type: Option<i64>,
    value: Option<i64>,
}

async fn treasure(pool: &DbPool, id: i64) -> anyhow::Result<Option<Treasure>> {
    Ok(full_treasure(pool, id).await?.map(|t| t.0))
}

async fn full_treasure(pool: &DbPool, id: i64) -> anyhow::Result<Option<(Treasure, i64, String)>> {
    type R = (Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<String>);
    // `TreasureData[id]`
    let r: Option<R> = crate::db::model_cache::cols(
        pool,
        &crate::db::model_cache::TREASURE_DATA,
        id,
        &["treasure_type", "slot_type", "value", "allocation_type", "allocation_id"],
    )
    .await?;
    Ok(r.map(|(t, s, v, at, ai)| {
        (Treasure { treasure_type: t, slot_type: s, value: v }, n(at), ai.unwrap_or_default())
    }))
}

/// `QuestMap[id]`: `(ap, difficulty)`.
/// `@player.current_avatar.get_quest` for a player without avatars: the
/// unsaved `Avatar.new` answers the map checks, then `check_energy`'s
/// `refresh` of a row that was never saved raises.
pub async fn get_quest_without_avatar(pool: &DbPool, map_id: i64) -> anyhow::Result<i64> {
    match quest_map(pool, map_id).await? {
        None => Ok(ERROR_WRONG_QUEST_MAP_NO),
        Some((None, _)) => Ok(ERROR_AP_LACK),
        Some(_) => anyhow::bail!("Record not found"),
    }
}

/// `QuestMap[id]`: `(ap, difficulty)`.
async fn quest_map(pool: &DbPool, id: i64) -> anyhow::Result<Option<(Option<i64>, i64)>> {
    let r: Option<(Option<i64>, Option<i64>)> =
        crate::db::model_cache::cols(pool, &crate::db::model_cache::QUEST_MAP, id, &["ap", "difficulty"]).await?;
    Ok(r.map(|(a, d)| (a, n(d))))
}

/// `QUEST_SEND_SAME_IP_LIMIT` (seconds).
const QUEST_SEND_SAME_IP_LIMIT: i64 = 60 * 60 * 8;

/// `QuestMap::get_realty(time)`.
pub(crate) fn get_realty(time: i64) -> i64 {
    let r = crate::rule::rng::kernel_below(n(C["MAP_REALITY_NUM"].as_i64()) as u64) as i64;
    let mut ret = 1;
    // `MAP_REALITY[time]`: a negative index counts from the end.
    let len = C["MAP_REALITY"].as_array().map_or(0, |a| a.len());
    let table = crate::db::live_avatar::ruby_index(len, time).and_then(|t| C["MAP_REALITY"].get(t)).map(ints);
    if let Some(t) = table {
        for (i, v) in t.iter().enumerate() {
            if *v > r {
                ret = i as i64 + 1;
            } else {
                break;
            }
        }
    }
    ret
}

/// `QuestMap#get_quest_id(clear_num, time, cleared_map)`.
async fn get_quest_id(pool: &DbPool, map_id: i64, clear_num: Option<i64>, time: i64, cleared: bool) -> anyhow::Result<i64> {
    tracing::info!(
        "<UID:>QuestServer: [get_quest_id] clear_num:{},time:{time},cleard:{cleared}",
        clear_num.map_or(String::new(), |c| c.to_string())
    );
    // `QuestMap[map_id].get_quest_id`: a missing map raises.
    let Some((_, difficulty)) = quest_map(pool, map_id).await? else {
        anyhow::bail!("undefined method `get_quest_id' for nil:NilClass")
    };
    let mut r = get_realty(time);
    // `clear_num >= difficulty`: a nil clear_num raises.
    let Some(clear_num) = clear_num else { anyhow::bail!("undefined method `>=' for nil:NilClass") };
    let boss = clear_num >= difficulty || cleared;
    let max_kind = if boss { QT_BOSS } else { QT_TREASURE };
    let mut q: Vec<i64>;
    loop {
        q = crate::db::sql::query_scalar(
            "SELECT id FROM quests WHERE quest_map_id = ? AND rarity = ? AND kind >= ? AND kind <= ?",
        )
        .bind(map_id)
        .bind(r)
        .bind(QT_ADVENTURE)
        .bind(max_kind)
        .fetch_all(pool)
        .await?;
        r -= 1;
        if !q.is_empty() || r == 0 {
            break;
        }
    }
    let ret = if q.is_empty() {
        // Ruby evaluates q[rand(q.count)] for an empty array. rand(0) still draws a float.
        crate::rule::rng::kernel_float();
        1
    } else {
        q[crate::rule::rng::kernel_below(q.len() as u64) as usize]
    };
    tracing::info!("<UID:>QuestServer: [get_quest_id] ret:{ret}");
    Ok(ret)
}

/// The quest clear records of `quest_all_clear` (`ROOKIE_QUEST_01`,
/// `EVENT_QUEST_01`..`35`, `GODDESS_OF_FIRE_QUEST_01`..`03`), in order.
static CLEAR_RECORDS: LazyLock<Vec<(Vec<i64>, Vec<i64>)>> = LazyLock::new(|| {
    let mut names = vec!["ROOKIE_QUEST_01".to_string()];
    names.extend((1..=35).map(|i| format!("EVENT_QUEST_{i:02}")));
    names.extend((1..=3).map(|i| format!("GODDESS_OF_FIRE_QUEST_{i:02}")));
    names.iter().map(|k| (ints(&C[k.as_str()][0]), ints(&C[k.as_str()][1]))).collect()
});

/// `QuestLog::get_page(a_id, page)`.
pub async fn quest_log_page(pool: &DbPool, avatar_id: i64, page: i64) -> anyhow::Result<String> {
    let ids: Vec<i64> = crate::db::sql::query_scalar(
        "SELECT id FROM quest_logs WHERE avatar_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?",
    )
    .bind(avatar_id)
    .bind(QUEST_LOG_LIMIT)
    .bind(page * QUEST_LOG_LIMIT)
    .fetch_all(pool)
    .await?;
    Ok(ids.iter().map(i64::to_string).collect::<Vec<_>>().join(","))
}

/// `QuestLog[id]` (`if QuestLog[id]` then `QuestLog[id].to_text`), or
/// `None` without the log.
pub async fn quest_log_text(pool: &DbPool, id: i64) -> anyhow::Result<Option<String>> {
    use crate::db::model_cache as mc;
    if mc::lookup(pool, &mc::QUEST_LOG, id).await?.is_none() {
        return Ok(None);
    }
    let Some(r) = mc::lookup(pool, &mc::QUEST_LOG, id).await? else {
        anyhow::bail!("undefined method `to_text' for nil:NilClass")
    };
    // `to_text`: the joined string is kept in "quest_log:#{id}" for good.
    let key = format!("quest_log:{id}");
    if let Some(v) = crate::db::cache::get(pool, &key).await? {
        return Ok(Some(v.as_str().map(str::to_string).unwrap_or_default()));
    }
    type R = (Option<i64>, Option<i64>, Option<i64>, Option<String>, Option<String>, Option<String>);
    let (a, t, ti, name, body, created): R = r.tuple(&["avatar_id", "type_no", "type_id", "name", "body", "created_at"])?;
    let s = |v: Option<i64>| v.map(|v| v.to_string()).unwrap_or_default();
    // `created_at.to_i.to_s`: nil.to_i is 0.
    let created = match created.as_deref() {
        None => 0.into(),
        Some(c) => match time::parse(c) {
            Some(t) => t.to_i(),
            None => anyhow::bail!("invalid created_at {c:?}"),
        },
    };
    let ret = [s(a), s(t), s(ti), name.clone().unwrap_or_default(), body.clone().unwrap_or_default(), created.to_string()].join(",");
    {
        use crate::db::rmarshal::{Enc, RVal};
        let n = |v: Option<i64>| v.map_or(RVal::Nil, RVal::int);
        let st = |v: &Option<String>| v.as_ref().map_or(RVal::Nil, |t| RVal::Str(unlight_protocol::rawstr::decode(t.as_bytes()).into_owned(), Enc::Utf8));
        let items = [n(a), n(t), n(ti), st(&name), st(&body), RVal::Str(created.to_string().into_bytes(), Enc::Ascii)];
        crate::db::cache::set_r(pool, &key, &crate::db::cache::join_r(&items, b","), 0).await?;
    }
    Ok(Some(ret))
}

impl LiveAvatar {
    fn qpush(&mut self, e: QuestEvent) -> anyhow::Result<()> {
        self.push(AchEvent::Quest(e))
    }

    /// `qpush` of an event whose Quest handler raises in its `pack` (`raises`): the event stays
    /// in the avatar's context chain.
    fn qpush_raising(&mut self, e: QuestEvent, raises: bool) -> anyhow::Result<()> {
        self.push_raising(AchEvent::Quest(e), raises)
    }

    /// `push` of an event whose handler raises on its value (`raises`): the event stays in the
    /// avatar's context chain.
    pub(crate) fn push_raising(&mut self, e: AchEvent, raises: bool) -> anyhow::Result<()> {
        if self.events_off {
            self.ach.events.push(e);
        } else if (self.ach.chain.idle() && !raises) || self.ach.chain.fire(crate::db::ev_chain::ev_name(&e), raises)? {
            self.ach.events.push(e);
        }
        Ok(())
    }

    /// `@event.quest_deck_state_update_event(inv.deck_index, inv.status, inv.hp0, inv.hp1, inv.hp2)`: the Quest
    /// handler's `sc_deck_state_update` packs them, so a nil one raises there (other servers do not listen).
    fn deck_state_event(&mut self, inv: &QuestInv) -> anyhow::Result<()> {
        let raises = self.quest_listener && [inv.deck_index, inv.status, inv.hp0, inv.hp1, inv.hp2].iter().any(|v| v.is_none());
        let [a, b, c] = inv.damage_set();
        self.qpush_raising(QuestEvent::DeckStateUpdate(n(inv.deck_index), n(inv.status), a, b, c), raises)
    }

    /// `check_energy(ap)` (refreshes).
    pub(crate) async fn check_energy(&mut self, ap: Option<i64>) -> anyhow::Result<bool> {
        let Some(ap) = ap else { return Ok(false) };
        self.refresh().await?;
        Ok(nm(self.row.energy, ">=")? >= ap)
    }

    /// `energy_use(x)`.
    pub async fn energy_use(&mut self, x: i64) -> anyhow::Result<()> {
        self.refresh().await?;
        if nm(self.row.energy, ">=")? >= x {
            let mut cols = Vec::new();
            if self.row.energy == self.row.energy_max {
                self.row.last_recovery_at = Some(time::format(time::now()));
                cols.push(("last_recovery_at", Val::S(self.row.last_recovery_at.clone())));
            }
            self.row.energy = Some(n(self.row.energy) - x);
            if x != 0 {
                cols.push(("energy", Val::I(self.row.energy)));
            }
            self.save(&cols).await?;
            if !self.no_event {
                self.use_energy_event(false).await?;
            }
        }
        Ok(())
    }

    /// `quests_num` (from the database, as after `refresh`).
    async fn quests_num(pool: &DbPool, avatar_id: i64) -> anyhow::Result<i64> {
        Ok(crate::db::sql::query_scalar("SELECT COUNT(*) FROM avatar_quest_inventories WHERE avatar_id = ?")
            .bind(avatar_id)
            .fetch_one(pool)
            .await?)
    }

    fn event_id_of(map_id: i64) -> Option<(i64, i64)> {
        if map_id < QUEST_TUTORIAL_MAP_START {
            None
        } else if map_id < QUEST_EVENT_MAP_START {
            Some((QUEST_TUTORIAL_ID, QUEST_TYPE_TUTORIAL))
        } else if map_id < QUEST_CHARA_VOTE_MAP_START {
            Some((QUEST_EVENT_ID, QUEST_TYPE_EVENT))
        } else {
            Some((QUEST_CHARA_VOTE_ID, QUEST_TYPE_CHARA_VOTE))
        }
    }

    /// `[get_quest_flag, get_quest_clear_num]` of the map's quest type.
    async fn quest_progress(&mut self, map_id: i64) -> anyhow::Result<(Option<i64>, Option<i64>)> {
        match Self::event_id_of(map_id) {
            None => Ok((self.row.quest_flag, self.row.quest_clear_num)),
            Some((ev, _)) => {
                // `eqf_inv.quest_flag` / `quest_clear_num` as stored (nil included).
                Ok(AvatarState::event_flag_opt(&self.pool, self.id(), ev).await?)
            }
        }
    }

    /// `quest_clear_capaciry?(map_id)`.
    async fn quest_clear_capacity(&mut self, map_id: i64) -> anyhow::Result<bool> {
        let (flag, clear_num) = self.quest_progress(map_id).await?;
        let flag = nm(flag, "+")?;
        // `QuestMap[flag+1] && QuestMap[flag+1].get_clear_capacity(clear_num)`: two lookups.
        if quest_map(&self.pool, flag + 1).await?.is_none() {
            return Ok(false);
        }
        let d: Option<Option<i64>> =
            crate::db::model_cache::col(&self.pool, &crate::db::model_cache::QUEST_MAP, flag + 1, "difficulty").await?;
        match d {
            Some(Some(d)) => match clear_num {
                Some(c) => Ok(d <= c),
                None => anyhow::bail!("comparison of Integer with nil failed"),
            },
            Some(None) => anyhow::bail!("undefined method `<=' for nil:NilClass"),
            None => anyhow::bail!("undefined method `get_clear_capacity' for nil:NilClass"),
        }
    }

    /// `quest_flag_capaciry?(map_id)`.
    async fn quest_flag_capacity(&mut self, map_id: i64) -> anyhow::Result<bool> {
        let cap = if map_id < QUEST_TUTORIAL_MAP_START {
            QUEST_CAP
        } else if map_id < QUEST_EVENT_MAP_START {
            TUTORIAL_QUEST_CAP
        } else if map_id < QUEST_CHARA_VOTE_MAP_START {
            EVENT_QUEST_CAP
        } else {
            CHARA_VOTE_QUEST_CAP
        };
        Ok(nm(self.quest_progress(map_id).await?.0, "<=")? <= cap)
    }

    async fn event_flag_row(&self, ev: i64) -> anyhow::Result<Option<i64>> {
        AvatarState::event_flag(&self.pool, self.id(), ev).await?;
        let ids: Vec<(i64, Option<i64>)> =
            crate::db::sql::query_as("SELECT id, event_id FROM event_quest_flag_inventories WHERE avatar_id = ?")
                .bind(self.id())
                .fetch_all(&self.pool)
                .await?;
        Ok(ids.into_iter().rev().find(|r| r.1 == Some(ev)).map(|r| r.0))
    }

    /// `quest_map_clear(map_id)`. The avatar columns are saved later by the caller.
    async fn quest_map_clear(&mut self, map_id: i64) -> anyhow::Result<()> {
        match Self::event_id_of(map_id) {
            None => {
                self.row.quest_flag = Some(map_id);
                self.row.quest_clear_num = Some(0);
                self.qpush(QuestEvent::ClearNumUpdate(0))?;
                self.qpush(QuestEvent::FlagUpdate(map_id))?;
            }
            Some((ev, ty)) => {
                AvatarState::event_flag(&self.pool, self.id(), ev).await?;
                let rows: Vec<(i64, Option<i64>, Option<i64>, Option<i64>)> = crate::db::sql::query_as(
                    "SELECT id, event_id, quest_flag, quest_clear_num FROM event_quest_flag_inventories WHERE avatar_id = ?",
                )
                .bind(self.id())
                .fetch_all(&self.pool)
                .await?;
                let Some((id, _, flag, num)) = rows.into_iter().rev().find(|r| r.1 == Some(ev)) else { return Ok(()) };
                // save_changes on the loaded row: only the changed columns, none when both
                // are already set; a write must hit the row.
                let mut set = Vec::new();
                if flag != Some(map_id) {
                    set.push("quest_flag = ?");
                }
                if num != Some(0) {
                    set.push("quest_clear_num = ?");
                }
                if !set.is_empty() {
                    let sql = format!("UPDATE event_quest_flag_inventories SET {}, updated_at = ? WHERE id = ?", set.join(", "));
                    let mut q = crate::db::sql::query(&sql);
                    if flag != Some(map_id) {
                        q = q.bind(map_id);
                    }
                    if num != Some(0) {
                        q = q.bind(0i64);
                    }
                    crate::db::require_one(q.bind(time::format(time::now())).bind(id).execute(&self.pool).await?.rows_affected(), "update")?;
                }
                self.qpush(QuestEvent::EventClearNumUpdate(ty, 0))?;
                self.qpush(QuestEvent::EventFlagUpdate(ty, map_id))?;
            }
        }
        Ok(())
    }

    /// `update_quest_clear_num(i, map_id)`.
    async fn update_quest_clear_num(&mut self, i: i64, map_id: i64) -> anyhow::Result<()> {
        match Self::event_id_of(map_id) {
            None => {
                let Some(c) = self.row.quest_clear_num else { anyhow::bail!("undefined method `+' for nil:NilClass") };
                self.row.quest_clear_num = Some(c + i);
                self.qpush(QuestEvent::ClearNumUpdate(n(self.row.quest_clear_num)))?;
            }
            Some((ev, ty)) => {
                let Some(id) = self.event_flag_row(ev).await? else { return Ok(()) };
                // `inc_quest_clear_num(i)`: `nil + i` raises; save_changes writes only a changed value.
                let cur: Option<i64> = crate::db::sql::query_scalar("SELECT quest_clear_num FROM event_quest_flag_inventories WHERE id = ?")
                    .bind(id)
                    .fetch_one(&self.pool)
                    .await?;
                let Some(cur) = cur else { anyhow::bail!("undefined method `+' for nil:NilClass") };
                // `self.quest_clear_num = self.quest_clear_num + i; save_changes`: the value read
                // plus i is written and sent (read then write, as the original does).
                let c = cur + i;
                if i != 0 {
                    crate::db::require_one(crate::db::sql::query("UPDATE event_quest_flag_inventories SET quest_clear_num = ?, updated_at = ? WHERE id = ?")
                        .bind(c)
                        .bind(time::format(time::now()))
                        .bind(id)
                        .execute(&self.pool)
                        .await?.rows_affected(), "update")?;
                }
                self.qpush(QuestEvent::EventClearNumUpdate(ty, c))?;
            }
        }
        Ok(())
    }

    /// `chara_card_decks[index]`: `(deck id, status)` from the avatar
    /// object's cached deck list (loaded at first use, dropped by `refresh`).
    pub async fn deck_at(&mut self, index: i64) -> anyhow::Result<Option<(i64, i64)>> {
        let decks = self.decks().await?;
        // A NULL status equals none of the CDS_* constants (`nil == CDS_NONE` is false).
        Ok(crate::db::live_avatar::ruby_index(decks.len(), index).map(|i| (decks[i].id, decks[i].status.unwrap_or(i64::MIN))))
    }

    /// `chara_card_decks[index]` of a newly loaded Avatar object.
    pub async fn deck_at_fresh(&self, index: i64) -> anyhow::Result<Option<(i64, i64)>> {
        let decks: Vec<(i64, Option<i64>)> =
            crate::db::sql::query_as("SELECT id, status FROM chara_card_decks WHERE avatar_id = ? ORDER BY id")
                .bind(self.id())
                .fetch_all(&self.pool)
                .await?;
        Ok(crate::db::live_avatar::ruby_index(decks.len(), index).map(|i| (decks[i].0, decks[i].1.unwrap_or(i64::MIN))))
    }

    /// `deck.status = status; deck.save_changes` on the deck loaded with status `was`
    /// (`deck_at`): no write when unchanged, else a write that must hit the row.
    pub(crate) async fn set_deck_status(&mut self, deck_id: i64, was: i64, status: i64) -> anyhow::Result<()> {
        if was == status {
            return Ok(());
        }
        if let Some(d) = self.decks.as_mut().and_then(|v| v.iter_mut().find(|d| d.id == deck_id)) {
            d.status = Some(status);
        }
        crate::db::require_one(
            crate::db::sql::query("UPDATE chara_card_decks SET status = ?, updated_at = ? WHERE id = ?")
                .bind(status)
                .bind(time::format(time::now()))
                .bind(deck_id)
                .execute(&self.pool)
                .await?
                .rows_affected(),
            "update",
        )
    }

    /// The chara card ids of a deck in position order (`cards_id`).
    /// `cards_id`: the deck's chara cards through the model cache.
    async fn deck_card_ids(&self, deck_id: i64) -> anyhow::Result<Vec<i64>> {
        crate::db::duel_load::deck_cards_id(&self.pool, deck_id).await
    }

    /// `resend_quest_inventory`.
    pub async fn resend_quest_inventory(&mut self) -> anyhow::Result<()> {
        let invs: Vec<QuestInv> =
            crate::db::sql::query_as(&format!("SELECT {INV_COLS} FROM avatar_quest_inventories WHERE avatar_id = ? ORDER BY id"))
                .bind(self.id())
                .fetch_all(&self.pool)
                .await?;
        crate::db::times_ok(&self.pool, "avatar_quest_inventories", &invs.iter().map(|q| q.id).collect::<Vec<_>>()).await?;
        for aqi in invs {
            if aqi.status == Some(QS_PENDING) {
                continue;
            }
            let ba_name = match aqi.before_avatar_id {
                None | Some(0) => QUEST_PRESENT_AVATAR_NAME_NIL.to_string(),
                Some(b) => {
                    let name: Option<Option<String>> =
                        crate::db::sql::query_scalar::<crate::db::RawText>("SELECT name FROM avatars WHERE id = ?").bind(b).fetch_optional(&self.pool).await?.map(|r| r.0);
                    match name {
                        Some(Some(name)) => name,
                        // `defined?(Avatar[id].name)` holds, then `nil.force_encoding` raises.
                        Some(None) => anyhow::bail!("undefined method `force_encoding' for nil:NilClass"),
                        None => QUEST_PRESENT_AVATAR_NAME_NIL.to_string(),
                    }
                }
            };
            // The Quest handler's `sc_get_quest` packs quest_id and status: a nil one raises there.
            let raises = self.quest_listener && (aqi.quest_id.is_none() || aqi.status.is_none());
            self.qpush_raising(QuestEvent::Get(aqi.id, n(aqi.quest_id), 0, 100, n(aqi.status), ba_name), raises)?;
        }
        Ok(())
    }

    async fn insert_quest_inv(&self, quest_id: i64) -> anyhow::Result<i64> {
        let (created, updated) = time::save_stamps();
        Ok(crate::db::sql::query(
            "INSERT INTO avatar_quest_inventories (avatar_id, quest_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(self.id())
        .bind(quest_id)
        .bind(QS_NEW)
        .bind(created)
        .bind(updated)
        .execute(&self.pool)
        .await?
        .last_insert_rowid())
    }

    async fn insert_pending_quest_inv(&self, quest_id: i64, timer: i64, find_pow: i64) -> anyhow::Result<i64> {
        let times = ints(&C["QFT_SET"]);
        let seconds = crate::db::live_avatar::ruby_index(times.len(), timer).map_or(times[10], |i| times[i]);
        let find_at = time::now() + chrono::Duration::seconds(seconds * find_pow / 100);
        let (created, updated) = time::save_stamps();
        // Ruby's set_find_time calls save_changes on the new model before the caller assigns QS_PENDING.
        let id = crate::db::sql::query(
            "INSERT INTO avatar_quest_inventories (avatar_id, quest_id, find_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(self.id())
        .bind(quest_id)
        .bind(time::format(find_at))
        .bind(created)
        .bind(updated)
        .execute(&self.pool)
        .await?
        .last_insert_rowid();

        let inv = QuestInv::load(&self.pool, id).await?.ok_or_else(|| anyhow::anyhow!("Record not found"))?;
        // Sequel refreshes the inserted row, then save writes its values and a fresh updated_at.
        let result = crate::db::sql::query(
            "UPDATE avatar_quest_inventories
             SET avatar_id = ?, quest_id = ?, status = ?, progress = ?, deck_index = ?, hp0 = ?, hp1 = ?, hp2 = ?,
                 before_avatar_id = ?, find_at = ?, created_at = ?, updated_at = ?
             WHERE id = ?",
        )
        .bind(inv.avatar_id)
        .bind(inv.quest_id)
        .bind(QS_PENDING)
        .bind(inv.progress)
        .bind(inv.deck_index)
        .bind(inv.hp0)
        .bind(inv.hp1)
        .bind(inv.hp2)
        .bind(inv.before_avatar_id)
        .bind(inv.find_at)
        .bind(inv.created_at)
        .bind(time::format(time::now()))
        .bind(id)
        .execute(&self.pool)
        .await?;
        crate::db::require_one(result.rows_affected(), "update")?;
        Ok(id)
    }

    /// `get_quest(quest_map_id, timer)`: 0 or an error number.
    /// `timer` None (a nil field): not 0, so the pending branch runs, and
    /// `get_realty(nil)` raises on `MAP_REALITY[nil]` before anything is saved.
    pub async fn get_quest(&mut self, map_id: i64, timer: Option<i64>) -> anyhow::Result<i64> {
        // `QuestMap[quest_map_id]` is read anew for each use.
        if quest_map(&self.pool, map_id).await?.is_none() {
            return Ok(ERROR_WRONG_QUEST_MAP_NO);
        }
        let map_ap = |pool: DbPool| async move {
            match quest_map(&pool, map_id).await? {
                Some((ap, _)) => Ok(ap),
                None => Err(anyhow::anyhow!("undefined method `ap' for nil:NilClass")),
            }
        };
        let ap = map_ap(self.pool.clone()).await?;
        if !self.check_energy(ap).await? {
            return Ok(ERROR_AP_LACK);
        }
        self.refresh().await?;
        if nm(self.row.quest_inventory_max, "<=")? <= Self::quests_num(&self.pool, self.id()).await? {
            self.resend_quest_inventory().await?;
            return Ok(ERROR_MAX_QUEST);
        }
        let (flag, clear_num) = self.quest_progress(map_id).await?;
        let flag = nm(flag, "+")?;
        if flag + 1 < map_id {
            return Ok(ERROR_NOT_ENOUGH_LEVEL);
        }
        let cleared = flag >= map_id;
        if timer == Some(0) {
            let qid = get_quest_id(&self.pool, map_id, clear_num, 0, cleared).await?;
            let inv = self.insert_quest_inv(qid).await?;
            let ap = n(map_ap(self.pool.clone()).await?);
            self.energy_use(ap).await?;
            self.qpush(QuestEvent::Get(inv, qid, 0, 100, QS_NEW, QUEST_PRESENT_AVATAR_NAME_NIL.into()))?;
        } else {
            self.refresh().await?;
            // get_quest_find_pow: `nil < 1` raises.
            let f_pow = self.row.quest_find_pow.ok_or_else(|| anyhow::anyhow!("undefined method `<' for nil:NilClass"))?.max(1);
            let Some(timer) = timer else {
                // `QuestMap[id].get_quest_id(clear_num, nil, ..)`: logs, draws
                // `rand(MAP_REALITY_NUM)`, then `MAP_REALITY[nil]` raises.
                if quest_map(&self.pool, map_id).await?.is_none() {
                    anyhow::bail!("undefined method `get_quest_id' for nil:NilClass")
                }
                tracing::info!(
                    "<UID:>QuestServer: [get_quest_id] clear_num:{},time:,cleard:{cleared}",
                    clear_num.map_or(String::new(), |c| c.to_string())
                );
                let _ = crate::rule::rng::kernel_below(n(C["MAP_REALITY_NUM"].as_i64()) as u64);
                anyhow::bail!("no implicit conversion from nil to integer")
            };
            let qid = get_quest_id(&self.pool, map_id, clear_num, timer, cleared).await?;
            let inv = self.insert_pending_quest_inv(qid, timer, f_pow).await?;
            self.qpush(QuestEvent::Get(inv, 0, timer, f_pow, QS_NEW, QUEST_PRESENT_AVATAR_NAME_NIL.into()))?;
            let ap = n(map_ap(self.pool.clone()).await?);
            self.energy_use(ap).await?;
        }
        Ok(0)
    }

    /// `check_find_quest(inv_id)`.
    pub async fn check_find_quest(&mut self, inv_id: i64) -> anyhow::Result<()> {
        let Some(mut inv) = QuestInv::load(&self.pool, inv_id).await? else { return Ok(()) };
        if inv.avatar_id != Some(self.id()) {
            return Ok(());
        }
        let Some(find_at) = inv.find_at.as_deref().and_then(time::parse) else {
            anyhow::bail!("comparison of Time with nil failed")
        };
        if time::now() > find_at {
            // quest_find?: save_changes writes nothing when the status already is QS_NEW.
            if inv.status != Some(QS_NEW) {
                inv.status = Some(QS_NEW);
                inv.save(&self.pool, &[("status", inv.status)]).await?;
            }
            self.qpush(QuestEvent::StateUpdate(inv_id, QS_NEW, n(inv.quest_id)))?;
        }
        Ok(())
    }

    /// `update_quest_state(inv, state, deck_index)`.
    pub async fn update_quest_state(&mut self, inv: &mut QuestInv, state: i64, deck_index: i64) -> anyhow::Result<()> {
        self.update_quest_state_opt(inv, state, Some(deck_index)).await
    }

    /// `update_quest_state` with a nil `deck_index` allowed (`nil == 0` is false: the column is set to nil).
    pub async fn update_quest_state_opt(&mut self, inv: &mut QuestInv, state: i64, deck_index: Option<i64>) -> anyhow::Result<()> {
        if inv.avatar_id != Some(self.id()) {
            return Ok(());
        }
        let Some(status) = inv.status else { anyhow::bail!("undefined method `<' for nil:NilClass") };
        if status < state || status == QS_PRESENTED {
            let mut cols = Vec::new();
            if inv.status != Some(state) {
                cols.push(("status", Some(state)));
            }
            inv.status = Some(state);
            if deck_index != Some(0) && inv.deck_index != deck_index {
                inv.deck_index = deck_index;
                cols.push(("deck_index", deck_index));
            }
            inv.save(&self.pool, &cols).await?;
            self.qpush(QuestEvent::StateUpdate(inv.id, state, n(inv.quest_id)))?;
        }
        Ok(())
    }

    /// `quest_start(id, deck_index)`: 0 or an error number.
    /// `deck_index` None (a nil field): `chara_card_decks[nil]` raises at the deck check.
    pub async fn quest_start(&mut self, id: i64, deck_index: Option<i64>) -> anyhow::Result<i64> {
        let inv = QuestInv::load(&self.pool, id).await?;
        let Some(mut inv) = inv.filter(|i| i.avatar_id == Some(self.id())) else { return Ok(ERROR_QUEST_INV_IS_NONE) };
        let Some(quest) = Quest::load(&self.pool, n(inv.quest_id)).await? else {
            anyhow::bail!("undefined method `ap' for nil:NilClass")
        };
        if !self.check_energy(quest.ap).await? {
            return Ok(ERROR_AP_LACK);
        }
        if !inv.unsolved() {
            return Ok(ERROR_QUEST_STATUS_WRONG);
        }
        let Some(deck_index) = deck_index else { anyhow::bail!("no implicit conversion from nil to integer") };
        let deck = if deck_index != 0 { self.deck_at(deck_index).await? } else { None };
        let Some((deck_id, status)) = deck else { return Ok(ERROR_NOT_EXIST_DECK) };
        if status != CDS_NONE {
            return Ok(ERROR_DECK_IS_ALREADY_QUESTED);
        }
        tracing::info!("<UID:{}>Avatar: quest start:id{}, inv quest:id,{}", n(self.row.player_id), inv.id, quest.id);
        self.energy_use(n(quest.ap)).await?;
        self.update_quest_state(&mut inv, QS_INPROGRESS, deck_index).await?;
        self.set_deck_status(deck_id, status, CDS_QUEST).await?;
        Ok(0)
    }

    /// The chara cards of the deck the quest started with, for the
    /// `quest_use_cards` log line.
    pub async fn duel_deck_cards(&mut self) -> anyhow::Result<Vec<i64>> {
        // `duel_deck.cards_id(true)`: `duel_deck` refreshes first; a nil
        // current_deck raises, a missing deck is nil.
        self.refresh().await?;
        let Some(cur) = self.row.current_deck else { anyhow::bail!("no implicit conversion from nil to integer") };
        match self.deck_at(cur).await? {
            Some((id, _)) => self.deck_card_ids(id).await,
            None => anyhow::bail!("undefined method `cards_id' for nil:NilClass"),
        }
    }

    /// `next_land(inv, deck_index, current_no, next_no)`.
    pub async fn next_land(
        &mut self,
        inv: &mut QuestInv,
        deck_index: i64,
        current_no: Option<i64>,
        next_no: Option<i64>,
    ) -> anyhow::Result<i64> {
        if inv.avatar_id != Some(self.id()) {
            return Ok(ERROR_QUEST_INV_IS_NONE);
        }
        if inv.status != Some(QS_INPROGRESS) {
            return Ok(ERROR_QUEST_STATUS_WRONG);
        }
        let deck = if deck_index != 0 { self.deck_at(deck_index).await? } else { None };
        let Some((deck_id, status)) = deck else { return Ok(ERROR_NOT_EXIST_DECK) };
        if status != CDS_QUEST {
            return Ok(ERROR_DECK_IS_ALREADY_QUESTED);
        }
        let quest = Quest::load(&self.pool, n(inv.quest_id)).await?;
        let ok = match &quest {
            Some(q) => q.check_road_exist(current_no, next_no)?,
            None => false,
        };
        if !ok {
            return Ok(ERROR_NEXT_QUEST_LAMD_WRONG);
        }
        self.update_quest_state(inv, QS_INPROGRESS, deck_index).await?;
        self.set_deck_status(deck_id, status, CDS_QUEST).await?;
        Ok(0)
    }

    /// `chara_card_decks[deck_index].cards`: whether the deck has a first
    /// card (`None` when there is no such deck).
    pub async fn deck_has_chara(&mut self, deck_index: i64) -> anyhow::Result<Option<bool>> {
        let Some((id, _)) = self.deck_at(deck_index).await? else { return Ok(None) };
        // `cards` refreshes the cached deck object (its status too): a
        // deleted row raises.
        self.refresh_deck(id).await?;
        // `cards.size < 1 || cards[0] == nil`
        let cards = self.deck_card_ids(id).await?;
        Ok(Some(!cards.is_empty()))
    }

    /// `land_clear(inv, land_no)`.
    pub async fn land_clear(&mut self, inv: &mut QuestInv, land_no: i64) -> anyhow::Result<()> {
        if inv.avatar_id != Some(self.id()) {
            return Ok(());
        }
        let bit = 1i64.checked_shl(land_no as u32).unwrap_or(0);
        if n(inv.progress) & bit > 0 {
            return Ok(());
        }
        let was = inv.progress;
        inv.progress = Some(n(inv.progress) | bit);
        // save_changes: `1 << negative` is 0, so nothing changed and nothing is written.
        if inv.progress != was {
            inv.save(&self.pool, &[("progress", inv.progress)]).await?;
        }
        self.qpush(QuestEvent::ProgressUpdate(inv.id, n(inv.progress)))?;
        let Some(quest) = Quest::load(&self.pool, n(inv.quest_id)).await? else { return Ok(()) };
        let t = quest.position_treasure(&self.pool, land_no).await?;
        if t == 0 {
            return Ok(());
        }
        // `TreasureData[self.get_land_treasure(inv, land_no)]` reads the land again.
        let t = quest.position_treasure(&self.pool, land_no).await?;
        let Some((td, alloc, alloc_id)) = full_treasure(&self.pool, t).await? else { return Ok(()) };
        let floor = n(self.row.floor_count);
        let tower = [71, 61, 51, 41, 31, 21, 11];
        let trs = if quest.quest_map_id == QM_EV_INFINITE_TOWER && tower.contains(&floor) {
            let v = ints(&C[format!("TOWER_FLOOR_{floor}_REWARD").as_str()]);
            Some((Some(v[0]), Some(v[1]), Some(v[2])))
        } else if alloc == TREASURE_ALLOC_TYPE_COST {
            self.allocated_treasure(&alloc_id).await?
        } else {
            Some((td.treasure_type, td.slot_type, td.value))
        };
        // get_treasure returns the cost conditions list when none matches:
        // `get_treasures(Array or nil, ...)` does nothing, and
        // `get_quest_treasure_event(*cost_conditions)` raises inside the event (ArgumentError
        // unless there are 3; with 3 the Quest handler packs Arrays), so the event stays in
        // the avatar's context chain.
        let Some((tt, slot, value)) = trs else {
            let count = crate::db::achievement::ruby_split(&alloc_id, ",").len();
            let raises = count != 3 || self.quest_listener;
            if self.events_off {
                if raises {
                    anyhow::bail!("wrong number of arguments (given {count}, expected 3)");
                }
            } else {
                self.ach.chain.fire("get_quest_treasure_event", raises)?;
            }
            return Ok(());
        };
        let lit = |v: Option<i64>| v.map_or(Lit::Nil, Lit::Int);
        self.ach_live().get_treasures_lit(&lit(tt), &lit(value), &lit(slot), &Lit::Int(1)).await?;
        self.sync().await?;
        if tt != Some(TG_OWN_CARD) {
            // `sc_get_quest_treasure` packs the three values: a nil one raises there.
            let raises = self.quest_listener && (tt.is_none() || slot.is_none() || value.is_none());
            self.qpush_raising(QuestEvent::Treasure(n(tt), n(slot), n(value)), raises)?;
        }
        Ok(())
    }

    /// `TreasureData#get_treasure` for `TREASURE_ALLOC_TYPE_COST`.
    async fn allocated_treasure(&mut self, alloc_id: &str) -> anyhow::Result<Option<(Option<i64>, Option<i64>, Option<i64>)>> {
        // Ruby loads player.current_avatar on the first lookup and reuses
        // its deck data until the Quest avatar refreshes its associations.
        let cost = match self.quest_treasure_cost {
            Some(cost) => cost,
            None => {
                // Before this object's first refresh `player.current_avatar` is
                // this object (its cached column and deck list); after it, the
                // newly loaded Player's own Avatar object.
                let cur = if self.unrefreshed { self.row.current_deck } else { Self::refreshed_row(&self.pool, self.id()).await?.current_deck };
                // `chara_card_decks[avatar.current_deck]`: a nil index raises.
                let Some(cur) = cur else { anyhow::bail!("no implicit conversion from nil to integer") };
                let at = if self.unrefreshed { self.deck_at(cur).await? } else { self.deck_at_fresh(cur).await? };
                let Some((deck, _)) = at else {
                    anyhow::bail!("undefined method `current_cost' for nil:NilClass");
                };
                let cost = crate::db::avatar::deck_current_cost(&self.pool, self.id(), deck).await?;
                self.quest_treasure_cost = Some(cost);
                cost
            }
        };
        static COND: std::sync::LazyLock<regex::Regex> =
            std::sync::LazyLock::new(|| regex::Regex::new(r"([0-9~]+):([0-9]+)").unwrap());
        for cond in crate::db::achievement::ruby_split(alloc_id, ",") {
            // s.scan(/([\d~]+):(\d+)/)[0]: nil when nothing matches, and `nil[0]` raises.
            let Some(m) = COND.captures(cond) else { anyhow::bail!("undefined method `[]' for nil:NilClass") };
            let mut r = m[1].splitn(2, '~').map(crate::db::achievement::ruby_to_i);
            let (lo, hi) = (r.next().unwrap_or(0), r.next());
            // check_condition: `range[1] == 0`, else `range[0] <= value && value <= range[1]`.
            let hit = match hi {
                Some(0) => lo < cost,
                Some(hi) => lo <= cost && cost <= hi,
                None if lo <= cost => anyhow::bail!("comparison of Integer with nil failed"),
                None => false,
            };
            if hit {
                let Some(td) = treasure(&self.pool, crate::db::achievement::ruby_to_i(&m[2])).await? else {
                    anyhow::bail!("undefined method `treasure_type' for nil:NilClass")
                };
                return Ok(Some((td.treasure_type, td.slot_type, td.value)));
            }
        }
        Ok(None)
    }

    /// `check_end_position?(inv, land_no)`: 0 at an end, else 1.
    pub async fn check_end_position(&self, inv: &QuestInv, land_no: i64) -> anyhow::Result<i64> {
        if inv.avatar_id != Some(self.id()) {
            return Ok(ERROR_QUEST_INV_IS_NONE);
        }
        let Some(q) = Quest::load(&self.pool, n(inv.quest_id)).await? else {
            anyhow::bail!("undefined method `get_end_position_set' for nil:NilClass")
        };
        Ok(if q.end_positions().contains(&land_no) { 0 } else { 1 })
    }

    /// `clear_quest_deck(deck_index)`.
    async fn clear_quest_deck(&mut self, deck_index: Option<i64>) -> anyhow::Result<()> {
        let Some(di) = deck_index else { return Ok(()) };
        let deck = if di != 0 { self.deck_at(di).await? } else { None };
        if let Some((id, CDS_QUEST)) = deck {
            self.set_deck_status(id, CDS_QUEST, CDS_NONE).await?;
        }
        Ok(())
    }

    /// `is_daily_record_clear`.
    pub(crate) async fn is_daily_record_clear(&self) -> anyhow::Result<bool> {
        let rows: Vec<(Option<i64>, Option<i64>)> =
            crate::db::sql::query_as("SELECT achievement_id, state FROM achievement_inventories WHERE avatar_id = ?")
                .bind(self.id())
                .fetch_all(&self.pool)
                .await?;
        let list: Vec<i64> = WEEK_DUEL_ACHIEVEMENT_CHECK_IDS.iter().chain(&WEEK_QUEST_ACHIEVEMENT_CHECK_IDS).copied().collect();
        Ok(!rows.iter().any(|(a, s)| list.contains(&n(*a)) && *s != Some(ACHIEVEMENT_STATE_FINISH)))
    }

    /// `quest_delete(inv, win)`.
    async fn quest_delete(&mut self, inv: &mut QuestInv, win: bool) -> anyhow::Result<()> {
        if inv.avatar_id == Some(self.id()) {
            if win {
                let Some(quest) = Quest::load(&self.pool, n(inv.quest_id)).await? else {
                    anyhow::bail!("undefined method `quest_map_id' for nil:NilClass")
                };
                let map = quest.quest_map_id;
                // Pick up an earlier refresh first, so the sync below sees only those of this path.
                self.sync().await?;
                // save_changes below writes only the columns this path changed.
                let orig = (self.row.quest_flag, self.row.quest_clear_num);
                let mut record_check = false;
                if map == nm(self.quest_progress(map).await?.0, "+")? + 1 {
                    if self.quest_clear_capacity(map).await? && quest.kind == QT_BOSS {
                        self.quest_map_clear(map).await?;
                    } else {
                        self.update_quest_clear_num(1, map).await?;
                    }
                    record_check = true;
                } else if !self.quest_flag_capacity(map).await?
                    && (QUEST_TUTORIAL_MAP_START > map || !self.quest_flag_capacity(QUEST_CAP).await?)
                {
                    record_check = true;
                }
                if record_check {
                    let ids = ints(&C["WEEK_QUEST_ACHIEVEMENT_IDS"]);
                    if !ids.is_empty() {
                        self.ach_live().achievement_check(Some(ids), None, 0, true, false).await?;
                        if self.is_daily_record_clear().await? {
                            let daily = ints(&C["DAILY_ACHIEVEMENT_CLEAR_IDS"]);
                            self.ach_live().achievement_check(Some(daily), None, 0, true, false).await?;
                        }
                    }
                }
                // A record cleared above may have refreshed the avatar (`get_item` and the like:
                // `refresh if r`), which drops the quest_clear_num / quest_flag set above before
                // the save_changes below.
                self.sync().await?;
                if inv.presented() {
                    self.present_bonus(inv, quest.rarity).await?;
                }
                let mut cols = Vec::new();
                if self.row.quest_flag != orig.0 {
                    cols.push(("quest_flag", Val::I(self.row.quest_flag)));
                }
                if self.row.quest_clear_num != orig.1 {
                    cols.push(("quest_clear_num", Val::I(self.row.quest_clear_num)));
                }
                self.save(&cols).await?;
            }
            inv.clear_all(&self.pool, win).await?;
            self.qpush(QuestEvent::Deleted(inv.id))?;
        }
        self.refresh().await
    }

    /// The `SEND_QUEST_BONUS` of a presented quest, given to its sender.
    async fn present_bonus(&mut self, inv: &QuestInv, rarity: i64) -> anyhow::Result<()> {
        let ba = n(inv.before_avatar_id);
        let exists: Option<i64> = crate::db::sql::query_scalar("SELECT id FROM avatars WHERE id = ?").bind(ba).fetch_optional(&self.pool).await?;
        if exists.is_none() {
            return Ok(());
        }
        // `SEND_QUEST_BONUS[rarity]`: a negative rarity counts from the end.
        let list = C["SEND_QUEST_BONUS"].as_array().map_or(&[][..], |a| a.as_slice());
        let Some(bonus) = crate::db::live_avatar::ruby_index(list.len(), rarity).map(|r| &list[r]).filter(|b| !b.is_null()) else {
            return Ok(());
        };
        let mut items = vec![self.row.name.clone().unwrap_or_default()];
        let mut other = crate::db::achievement::Achievements::new(&self.pool, ba).await?;
        other.no_event = true;
        if let Some(g) = bonus["TG_GEM"].as_i64() {
            tracing::info!(
                "<UID:{}>Avatar: delete quest, add present bonus,avatar_id:{ba},bonus:{g}GEM",
                n(self.row.player_id)
            );
            other.set_gems(g).await?;
            items.extend([crate::db::achievement::TG_GEM.to_string(), "0".into(), g.to_string()]);
        }
        other.write_notice(NOTICE_TYPE_QUEST_SUCC, &items.join(",")).await?;
        Ok(())
    }

    /// `quest_all_clear(inv, deck_index, no, win, r)`.
    pub async fn quest_all_clear(
        &mut self,
        inv: &mut QuestInv,
        deck_index: Option<i64>,
        no: Option<i64>,
        win: bool,
        r: i64,
    ) -> anyhow::Result<()> {
        // set_damage_set(inv, [0, 0, 0])
        inv.set_damage_set(&self.pool, [0, 0, 0]).await?;
        self.deck_state_event(inv)?;
        self.clear_quest_deck(deck_index).await?;
        self.quest_delete(inv, win).await?;
        let qp = self.create_clear_log(inv.id, no, r).await?;
        self.set_quest_point(qp).await?;
        let qid = n(inv.quest_id);
        if r == RESULT_WIN {
            let records = CLEAR_RECORDS.clone();
            for (quests, ids) in records {
                if quests.contains(&qid) {
                    self.ach_live().achievement_check(Some(ids), None, 0, true, false).await?;
                    self.sync().await?;
                }
            }
            let times = match qid {
                20568..=20618 => 1,
                20619..=20643 => 3,
                10001..=10288 => 5,
                _ => 0,
            };
            for _ in 0..times {
                self.ach_live().achievement_check(Some(vec![348, 349, 350, 351, 352, 353]), None, 0, true, false).await?;
                self.sync().await?;
            }
            // TOTAL_EVENT_RANKING_TYPE_ACHIEVEMENT is false in the shipped locale.
            if ints(&C["EVENT_CHARA_VOTE_QUEST_IDS"]).contains(&qid) {
                // achievement_check(EVENT_CHARA_VOTE_RECORD_IDS, nil, chara_card_decks[deck_index].current_chara_cost)
                let Some(di) = deck_index else { anyhow::bail!("no implicit conversion from nil to integer") };
                let Some((deck_id, _)) = self.deck_at(di).await? else {
                    anyhow::bail!("undefined method `current_chara_cost' for nil:NilClass")
                };
                let cost = crate::db::avatar::deck_current_chara_cost(&self.pool, self.id(), deck_id).await?;
                self.ach_live().achievement_check(Some(ints(&C["EVENT_CHARA_VOTE_RECORD_IDS"])), None, cost, true, false).await?;
            }
        }
        self.sync().await
    }

    /// `QuestClearLog::create_log(a_id, q_iv, f_p, r, server_type, floor_count)`.
    async fn create_clear_log(&mut self, inv_id: i64, no: Option<i64>, r: i64) -> anyhow::Result<i64> {
        let Some(aqi) = QuestInv::load(&self.pool, inv_id).await? else { return Ok(0) };
        // `chara_card_decks[d_i]`: a nil index raises.
        let Some(di) = aqi.deck_index else { anyhow::bail!("no implicit conversion from nil to integer") };
        // `i.avatar`: a newly loaded Avatar with its own deck list.
        let deck = self.deck_at_fresh(di).await?;
        let ids = match deck {
            Some((id, _)) => self.deck_card_ids(id).await?,
            None => Vec::new(),
        };
        let Some((deck_id, _)) = deck else { anyhow::bail!("undefined method `cards' for nil:NilClass") };
        // `cards.size`: inventories whose chara card is gone are left out.
        let num = self.deck_card_ids(deck_id).await?.len();
        let Some(quest) = Quest::load(&self.pool, n(aqi.quest_id)).await? else {
            anyhow::bail!("undefined method `difficulty' for nil:NilClass")
        };
        let mut qp = Some(0);
        let mut point = 0;
        if (r == RESULT_WIN || r == RESULT_DEAD_END) && num < CLEAR_LOG_VALUE.len() {
            point = (quest.difficulty as f64 * CLEAR_LOG_VALUE[num]) as i64;
            qp = Some(point);
        }
        if qp == Some(0) && quest.quest_map_id == QM_EV_INFINITE_TOWER {
            // A NULL floor_count is stored as NULL.
            qp = self.row.floor_count;
        }
        let now = time::format(time::now());
        crate::db::sql::query(
            "INSERT INTO quest_clear_logs (avatar_id, quest_inventory_id, finish_point, chara_card_id_0, chara_card_id_1, \
             chara_card_id_2, result, quest_point, server_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(self.id())
        .bind(inv_id)
        .bind(no)
        // `c_n = cards_id[n] if deck`: a deck shorter than three cards stores NULL, not the initial 0.
        .bind(ids.first().copied())
        .bind(ids.get(1).copied())
        .bind(ids.get(2).copied())
        .bind(r)
        .bind(qp)
        .bind(self.row.server_type)
        .bind(&now)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        Ok(point)
    }

    /// `set_quest_point(i)`.
    async fn set_quest_point(&mut self, i: i64) -> anyhow::Result<()> {
        self.refresh().await?;
        self.row.quest_point = Some(nm(self.row.quest_point, "+")? + i);
        if i != 0 {
            self.save(&[("quest_point", Val::I(self.row.quest_point))]).await?;
        }
        let name = self.row.name.clone().unwrap_or_default();
        crate::db::live_avatar_items::update_total_ranking(
            &self.pool,
            "total_quest_rankings",
            self.id(),
            &name,
            n(self.row.quest_point),
            crate::db::ranking::st_of(self.row.server_type),
        )
        .await
    }

    /// `get_quest_log(page)`.
    pub async fn get_quest_log(&self, page: i64) -> anyhow::Result<String> {
        quest_log_page(&self.pool, self.id(), page).await
    }

    /// `set_quest_log(body)` (`QuestLog::write_log`): the new log id.
    pub async fn set_quest_log(&self, body: &str) -> anyhow::Result<i64> {
        let (st_c, st_u) = crate::time::save_stamps();
        Ok(crate::db::sql::query(
            "INSERT INTO quest_logs (avatar_id, type_no, type_id, name, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(self.id())
        .bind(QUEST_LOG_TYPE_AVATAR)
        .bind(self.id())
        .bind(&self.row.name)
        .bind(body)
        .bind(&st_c)
        .bind(&st_u)
        .execute(&self.pool)
        .await?
        .last_insert_rowid())
    }

    /// `send_quest(a_id, qi_id)`: 0 or an error number. The same-IP check
    /// uses the shared cache entry `quest_sent_ip_check:#{a_id}`
    /// (`QUEST_SEND_SAME_IP_LIMIT`, 8 hours).
    pub async fn send_quest(&mut self, a_id: i64, qi_id: i64) -> anyhow::Result<i64> {
        let ai = QuestInv::load(&self.pool, qi_id).await?;
        let Some(mut ai) = ai.filter(|ai| ai.avatar_id == Some(self.id()) && ai.unsolved()) else {
            return Ok(ERROR_SEND_QUEST_WRONG_QUEST);
        };
        let Some(quest) = Quest::load(&self.pool, n(ai.quest_id)).await? else {
            anyhow::bail!("undefined method `ap' for nil:NilClass")
        };
        // `self.energy >= ai.quest.ap`
        let energy = nm(self.row.energy, ">=")?;
        let Some(ap) = quest.ap else { anyhow::bail!("comparison of Integer with nil failed") };
        if energy < ap {
            return Ok(ERROR_AP_LACK);
        }
        type A = (i64, Option<i64>, Option<i64>);
        let a: Option<A> = crate::db::sql::query_as("SELECT id, player_id, quest_inventory_max FROM avatars WHERE id = ?")
            .bind(a_id)
            .fetch_optional(&self.pool)
            .await?;
        let me = n(self.row.player_id);
        let friend = match a {
            Some((_, pid, _)) => {
                // `self.player.friend?`: the player's own server type.
                let st: Option<Option<i64>> = crate::db::sql::query_scalar("SELECT server_type FROM players WHERE id = ?")
                    .bind(self.row.player_id)
                    .fetch_optional(&self.pool)
                    .await?;
                let Some(st) = st else { anyhow::bail!("undefined method `friend?' for nil:NilClass") };
                crate::db::social::is_friend(&self.pool, me, pid, st).await?
            }
            None => false,
        };
        let Some((_, a_pid, a_max)) = a.filter(|_| friend) else { return Ok(ERROR_SEND_QUEST) };
        if Self::quests_num(&self.pool, a_id).await? >= n(a_max) * 5 {
            return Ok(ERROR_SEND_QUEST_MAX);
        }
        let qid = n(ai.quest_id);
        if (99991..=99996).contains(&qid) {
            return Ok(ERROR_SEND_QUEST_EVENT_QUEST);
        }
        let ips: Vec<(i64, Option<String>, Option<i64>)> =
            crate::db::sql::query_as("SELECT id, last_ip, role FROM players WHERE id IN (?, ?)").bind(n(a_pid)).bind(me).fetch_all(&self.pool).await?;
        let ip = |id: i64| ips.iter().find(|p| p.0 == id).map(|p| p.1.clone());
        if ip(n(a_pid)) == ip(me) {
            let admin = ips.iter().find(|p| p.0 == me).is_some_and(|p| p.2 == Some(1));
            let key = format!("quest_sent_ip_check:{a_id}");
            if crate::db::cache::get(&self.pool, &key).await?.is_some() && !admin {
                return Ok(ERROR_SEND_QUEST_SAME_IP);
            }
            crate::db::cache::set(&self.pool, &key, &serde_json::Value::Bool(true), QUEST_SEND_SAME_IP_LIMIT).await?;
        }
        if (QE_CHRISTMAS2014_START_ID..=QE_CHRISTMAS2014_END_ID).contains(&qid) && ai.before_avatar_id != Some(a_id) {
            return Ok(ERROR_SEND_QUEST_NOT_SENDER);
        }
        // `setted_parts_id_list` over the cached `part_inventories`
        // (`nil & APS_USED` is false).
        self.sync().await?;
        let xmas = self
            .ach
            .part_inventories()
            .await?
            .iter()
            .any(|p| p.0 == Some(QEV_XMAS_PART_ID) && p.1.is_some_and(|u| u & crate::db::avatar::APS_USED == crate::db::avatar::APS_USED))
            .then_some(());
        let mut qid = qid;
        let mut rarity = Some(quest.rarity);
        if xmas.is_some() && quest.rarity >= QEV_RARITY {
            qid = get_quest_id(&self.pool, QM_EV_XMAS2014_LAND, Some(0), 0, false).await?;
            ai.quest_id = Some(qid);
            ai.save_full(&self.pool).await?;
            // Changing quest_id drops the cached `ai.quest`: later reads see the new quest.
            rarity = Quest::load(&self.pool, qid).await?.map(|q| q.rarity);
        }
        if ints(&C["QUEST_EVENT_QUEST_LIST"]).contains(&qid) {
            return Ok(ERROR_SEND_QUEST_EVENT_QUEST);
        }
        let first_send = matches!(ai.before_avatar_id, None | Some(0));
        if ints(&C["EVENT_QUEST_PRESENT_2014_RECORD"][0]).contains(&qid) && ai.before_avatar_id == Some(0) {
            let ids = ints(&C["EVENT_QUEST_PRESENT_2014_RECORD"][1]);
            self.ach_live().achievement_check(Some(ids), None, 0, true, false).await?;
        }
        for key in ["EVENT_201412_RECORD_IDS", "EVENT_201701_RECORD_IDS"] {
            let Some(rarity) = rarity else { anyhow::bail!("undefined method `rarity' for nil:NilClass") };
            let ids = ints(&C[key][rarity.to_string().as_str()]);
            if !ids.is_empty() && first_send {
                self.ach_live().achievement_check(Some(ids), None, 0, true, false).await?;
            }
        }
        self.sync().await?;
        self.energy_use(ap).await?;
        // send_avatar(a_id)
        // save_changes: only the columns whose value changed.
        let mut cols: Vec<(&str, Option<i64>)> = Vec::new();
        if ai.before_avatar_id != ai.avatar_id {
            cols.push(("before_avatar_id", ai.avatar_id));
        }
        ai.before_avatar_id = ai.avatar_id;
        if ai.avatar_id != Some(a_id) {
            cols.push(("avatar_id", Some(a_id)));
        }
        ai.avatar_id = Some(a_id);
        if ai.status != Some(QS_PRESENTED) {
            cols.push(("status", Some(QS_PRESENTED)));
        }
        ai.status = Some(QS_PRESENTED);
        ai.save(&self.pool, &cols).await?;
        self.qpush(QuestEvent::Deleted(ai.id))?;
        let mut other = crate::db::achievement::Achievements::new(&self.pool, a_id).await?;
        other.no_event = true;
        let body = format!("{},{qid}", self.row.name.clone().unwrap_or_default());
        other.write_notice(NOTICE_TYPE_QUEST_PRESENT, &body).await?;
        Ok(0)
    }
}

// ---------------------------------------------------------------- quest duels

impl LiveAvatar {
    /// `get_land_treasure(inv, no)` is a `TG_BONUS_GAME` TreasureData
    /// (`duel_finish_handler`'s `bonus_on`).
    pub async fn land_bonus_on(&self, inv: &QuestInv, land_no: i64) -> anyhow::Result<bool> {
        let Some(quest) = Quest::load(&self.pool, q_id(inv)).await? else { return Ok(false) };
        let tr = quest.position_treasure(&self.pool, land_no).await?;
        // `(TreasureData[tr].treasure_type == TG_BONUS_GAME) if tr && TreasureData[tr]`
        if treasure(&self.pool, tr).await?.is_none() {
            return Ok(false);
        }
        Ok(treasure(&self.pool, tr).await?.is_some_and(|t| t.treasure_type == Some(TG_BONUS_GAME)))
    }

    /// `set_damage_set(inv, damage_set)`.
    pub async fn set_damage_set_event(&mut self, inv: &mut QuestInv, set: &[i64]) -> anyhow::Result<()> {
        inv.set_damage_list(&self.pool, set).await?;
        self.deck_state_event(inv)?;
        Ok(())
    }

    /// `floor_count_check`.
    pub fn floor_count_check(&self) -> anyhow::Result<i64> {
        // `floor_count_check - 1`
        nm(self.row.floor_count, "-")
    }

    /// `floor_count_up`.
    pub async fn floor_count_up(&mut self) -> anyhow::Result<()> {
        let f = nm(self.row.floor_count, "+")? + 1;
        self.row.floor_count = Some(f);
        self.save(&[("floor_count", Val::I(Some(f)))]).await?;
        self.qpush(QuestEvent::FloorCount(f))?;
        Ok(())
    }

    /// `avatar_quest_inventories`, read again (`use_item` refreshed the avatar).
    async fn quest_invs(&self) -> anyhow::Result<Vec<QuestInv>> {
        let invs: Vec<QuestInv> = crate::db::sql::query_as(&format!("SELECT {INV_COLS} FROM avatar_quest_inventories WHERE avatar_id = ? ORDER BY id"))
            .bind(self.id())
            .fetch_all(&self.pool)
            .await?;
        crate::db::times_ok(&self.pool, "avatar_quest_inventories", &invs.iter().map(|q| q.id).collect::<Vec<_>>()).await?;
        Ok(invs)
    }

    /// `quest_inventory_capacity?`.
    async fn quest_inventory_capacity(&mut self) -> anyhow::Result<bool> {
        self.refresh().await?;
        Ok(nm(self.row.quest_inventory_max, "<=")? <= Self::quests_num(&self.pool, self.id()).await?)
    }

    /// `get_ex_quest(quest_map_id, timer)`.
    async fn get_ex_quest(&mut self, map_id: i64, timer: i64) -> anyhow::Result<i64> {
        let (_, clear_num) = self.quest_progress(map_id).await?;
        if timer == 0 {
            let qid = get_quest_id(&self.pool, map_id, clear_num, 0, false).await?;
            let inv = self.insert_quest_inv(qid).await?;
            self.qpush(QuestEvent::Get(inv, qid, 0, 100, QS_NEW, QUEST_PRESENT_AVATAR_NAME_NIL.into()))?;
        } else {
            self.refresh().await?;
            // get_quest_find_pow: `nil < 1` raises.
            let f_pow = self.row.quest_find_pow.ok_or_else(|| anyhow::anyhow!("undefined method `<' for nil:NilClass"))?.max(1);
            let qid = get_quest_id(&self.pool, map_id, clear_num, timer, false).await?;
            let inv = self.insert_pending_quest_inv(qid, timer, f_pow).await?;
            self.qpush(QuestEvent::Get(inv, 0, timer, f_pow, QS_NEW, QUEST_PRESENT_AVATAR_NAME_NIL.into()))?;
        }
        Ok(0)
    }

    /// `get_boss_quest(quest_map_no)`.
    async fn get_boss_quest(&mut self, map_no: i64) -> anyhow::Result<i64> {
        let lists: &[&[i64]] = if map_no < QUEST_TUTORIAL_MAP_START {
            &AREA_NORMAL
        } else if map_no < QUEST_EVENT_MAP_START {
            &AREA_TUTORIAL
        } else if map_no < QUEST_CHARA_VOTE_MAP_START {
            &AREA_EVENT
        } else {
            &AREA_CHARA_VOTE
        };
        let area = lists.iter().find(|l| l.contains(&map_no));
        let (flag, _) = self.quest_progress(map_no).await?;
        let flag = nm(flag, ">")?;
        let mut ret = 0;
        let mut get_boss_map = 0;
        if flag > map_no {
            // A random map of the current area.
            let area = area.ok_or_else(|| anyhow::anyhow!("undefined method `sample' for nil:NilClass"))?;
            get_boss_map = area[crate::rule::rng::kernel_below(area.len() as u64) as usize] + 1;
        } else if self.quest_clear_capacity(map_no).await? {
            get_boss_map = flag + 1;
        } else {
            ret = ERROR_ITEM_NOT_BOSS_FLAG;
        }
        if get_boss_map > 0 {
            if quest_map(&self.pool, get_boss_map).await?.is_none() {
                anyhow::bail!("undefined method `get_boss_quest_id' for nil:NilClass");
            }
            // QuestMap#get_boss_quest_id
            let q: Vec<i64> = crate::db::sql::query_scalar("SELECT id FROM quests WHERE quest_map_id = ? AND kind = ?")
                .bind(get_boss_map)
                .bind(QT_BOSS)
                .fetch_all(&self.pool)
                .await?;
            let boss_quest_id = if q.is_empty() { 1 } else { q[crate::rule::rng::kernel_below(q.len() as u64) as usize] };
            if boss_quest_id != 1 {
                let inv = self.insert_quest_inv(boss_quest_id).await?;
                self.qpush(QuestEvent::Get(inv, boss_quest_id, 0, 100, QS_NEW, QUEST_PRESENT_AVATAR_NAME_NIL.into()))?;
            }
        }
        Ok(ret)
    }

    /// `AvatarItem#use` for the effects on quests (`None`: not one of them).
    /// `quest_map_no` is what the Quest server's client sent (0 elsewhere).
    /// `quest_map_no` is None when the client's field was nil: the four map
    /// effects compare it (`nil >= ..`) and raise after the item was marked used.
    pub(crate) async fn quest_item_effect(&mut self, name: &str, arg: &Value, quest_map_no: Option<i64>) -> anyhow::Result<Option<i64>> {
        let quest_map_no = match quest_map_no {
            Some(v) => v,
            None if matches!(name, "quest_map_skip" | "quest_get_boss") => anyhow::bail!("undefined method `>=' for nil:NilClass"),
            None if matches!(name, "event_quest_map_skip" | "event_quest_get_boss") => anyhow::bail!("undefined method `<' for nil:NilClass"),
            None => 0,
        };
        let v = arg.as_i64().unwrap_or(0);
        let ex_map = match name {
            "get_ex_shadow_land" => Some((101, v)),
            "get_ex_moon_land" => Some((102, v)),
            "get_ex_anemonea" => Some((103, v)),
            "get_ev_xmas_land" => Some((201, v)),
            "get_ev_valentine_land" => Some((202, v)),
            "get_ev_white_land" => Some((203, v)),
            "get_ev_codex_land" => Some((205, v)),
            "get_ev_ark_land" => Some((206, v)),
            "get_ev_acolyte_land" => Some((207, v)),
            "get_ev_land" => Some((arg[0].as_i64().unwrap_or(0), arg[1].as_i64().unwrap_or(0))),
            _ => None,
        };
        if let Some((map_id, timer)) = ex_map {
            return Ok(Some(if !self.quest_inventory_capacity().await? { self.get_ex_quest(map_id, timer).await? } else { -1 }));
        }
        Ok(Some(match name {
            "quest_time_go" => {
                // quest_pending? refreshes the avatar.
                self.refresh().await?;
                let invs = self.quest_invs().await?;
                let mut ret = -1;
                for aqi in invs.iter().filter(|a| a.status == Some(QS_PENDING)) {
                    // shorten_find_time(min)
                    let find_at = aqi
                        .find_at
                        .as_deref()
                        .and_then(time::parse)
                        .ok_or_else(|| anyhow::anyhow!("undefined method `-' for nil:NilClass"))?;
                    let find_at = find_at - chrono::Duration::seconds(v * 60);
                    // save_changes: an unchanged time (0 minutes) writes nothing.
                    if v != 0 {
                        crate::db::require_one(crate::db::sql::query("UPDATE avatar_quest_inventories SET find_at = ?, updated_at = ? WHERE id = ?")
                            .bind(time::format_wide(&find_at))
                            .bind(time::format(time::now()))
                            .bind(aqi.id)
                            .execute(&self.pool)
                            .await?.rows_affected(), "update")?;
                    }
                    // `(find_at - Time.now.utc).to_i`, packed as 32 bits
                    let t = crate::rtime::float_to_i64_wrapped(find_at.minus(&time::now().into()));
                    self.qpush(QuestEvent::FindAtUpdate(aqi.id, t))?;
                    ret = 0;
                }
                ret
            }
            "quest_chara_all_heal" | "quest_chara_heal" => {
                let invs = self.quest_invs().await?;
                // quest_inprogress? && quest_dameged? (of the first quest in progress)
                let damaged = invs
                    .iter()
                    .find(|a| a.status == Some(QS_INPROGRESS))
                    .is_some_and(|a| a.damage_set().iter().sum::<i64>() > 0);
                let mut ret = -1;
                if damaged {
                    for mut aqi in invs.into_iter().filter(|a| a.status == Some(QS_INPROGRESS)) {
                        if name == "quest_chara_all_heal" {
                            self.set_damage_set_event(&mut aqi, &[0, 0, 0]).await?;
                        } else {
                            // damage_heal([v, v, v])
                            let set = aqi.damage_set().map(|h| (h - v).max(0));
                            aqi.set_damage_set(&self.pool, set).await?;
                            self.deck_state_event(&aqi)?;
                        }
                        ret = 0;
                    }
                }
                ret
            }
            "quest_restart" => {
                let invs = self.quest_invs().await?;
                // quest_progress_and_start?
                let mut ret = -1;
                if invs.iter().any(|a| a.status == Some(QS_INPROGRESS) && a.progress != Some(0)) {
                    for mut aqi in invs.into_iter().filter(|a| a.status == Some(QS_INPROGRESS)) {
                        ret = 0;
                        // restart_quest
                        if aqi.progress != Some(0) {
                            aqi.progress = Some(0);
                            aqi.save(&self.pool, &[("progress", Some(0))]).await?;
                        }
                        self.set_damage_set_event(&mut aqi, &[0, 0, 0]).await?;
                        self.qpush(QuestEvent::ProgressUpdate(aqi.id, 0))?;
                        self.qpush(QuestEvent::StateUpdate(aqi.id, n(aqi.status), n(aqi.quest_id)))?;
                    }
                }
                ret
            }
            "quest_skip" => {
                if !self.quest_clear_capacity(0).await? && self.quest_flag_capacity(0).await? {
                    // inc_quest_clear_num(v)
                    let c = nm(self.row.quest_clear_num, "+")? + v;
                    self.row.quest_clear_num = Some(c);
                    self.qpush(QuestEvent::ClearNumUpdate(c))?;
                    if v != 0 {
                        self.save(&[("quest_clear_num", Val::I(Some(c)))]).await?;
                    }
                    0
                } else {
                    -1
                }
            }
            "quest_map_skip" => {
                if quest_map_no >= QUEST_TUTORIAL_MAP_START {
                    ERROR_ITEM_UNABLE_MAP
                } else if self.quest_flag_capacity(0).await? {
                    // inc_quest_map_clear_num(1)
                    let map_id = nm(self.row.quest_flag, "+")? + 1;
                    let mut cols = vec![("quest_flag", Val::I(Some(map_id)))];
                    if self.row.quest_clear_num != Some(0) {
                        cols.push(("quest_clear_num", Val::I(Some(0))));
                    }
                    self.row.quest_flag = Some(map_id);
                    self.row.quest_clear_num = Some(0);
                    self.qpush(QuestEvent::ClearNumUpdate(0))?;
                    self.qpush(QuestEvent::FlagUpdate(map_id))?;
                    self.save(&cols).await?;
                    0
                } else {
                    -1
                }
            }
            "event_quest_map_skip" => {
                if !(QUEST_EVENT_MAP_START..QUEST_CHARA_VOTE_MAP_START).contains(&quest_map_no) {
                    ERROR_ITEM_UNABLE_MAP
                } else if self.quest_flag_capacity(QUEST_EVENT_MAP_START).await? {
                    // inc_event_quest_map_clear_num(1)
                    let (flag, _) = AvatarState::event_flag_opt(&self.pool, self.id(), QUEST_EVENT_ID).await?;
                    self.quest_map_clear(nm(flag, "+")? + 1).await?;
                    0
                } else {
                    -1
                }
            }
            "quest_get_boss" | "event_quest_get_boss" => {
                let unable = if name == "quest_get_boss" {
                    quest_map_no >= QUEST_TUTORIAL_MAP_START
                } else {
                    !(QUEST_EVENT_MAP_START..QUEST_CHARA_VOTE_MAP_START).contains(&quest_map_no)
                };
                if unable {
                    ERROR_ITEM_UNABLE_MAP
                } else if !self.quest_inventory_capacity().await? {
                    self.get_boss_quest(quest_map_no).await?
                } else if self.quest_inventory_capacity().await? {
                    ERROR_MAX_QUEST
                } else if self.quest_flag_capacity(0).await? {
                    ERROR_ITEM_NOT_BOSS_FLAG
                } else {
                    -1
                }
            }
            _ => return Ok(None),
        }))
    }
}

fn q_id(inv: &QuestInv) -> i64 {
    inv.quest_id.unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn timed_quest_saves_find_time_before_pending_status() -> anyhow::Result<()> {
        let pool = crate::db::connect_with(":memory:", 1).await?;
        crate::db::create_schema(&pool).await?;
        crate::db::sql::raw_sql(
            "INSERT INTO avatars (id) VALUES (7);
             CREATE TABLE quest_saves (operation TEXT, inventory_id INTEGER, status INTEGER, find_at TEXT, updated_at TEXT);
             CREATE TRIGGER track_quest_insert AFTER INSERT ON avatar_quest_inventories
             BEGIN
               INSERT INTO quest_saves VALUES ('insert', NEW.id, NEW.status, NEW.find_at, NEW.updated_at);
             END;
             CREATE TRIGGER track_quest_update AFTER UPDATE ON avatar_quest_inventories
             BEGIN
               INSERT INTO quest_saves VALUES ('update', NEW.id, NEW.status, NEW.find_at, NEW.updated_at);
             END;",
        )
        .execute(&pool)
        .await?;
        let avatar = LiveAvatar::load(&pool, 7).await?.expect("fixture avatar");

        let start = time::now();
        let id = avatar.insert_pending_quest_inv(3, 1, 80).await?;
        let end = time::now();

        let saves: Vec<(String, Option<i64>, String, String)> =
            crate::db::sql::query_as("SELECT operation, status, find_at, updated_at FROM quest_saves WHERE inventory_id = ? ORDER BY rowid")
                .bind(id)
                .fetch_all(&pool)
                .await?;
        let [inserted, updated] = saves.as_slice() else { panic!("expected two saves, got {saves:?}") };
        assert_eq!((inserted.0.as_str(), inserted.1), ("insert", None));
        assert_eq!((updated.0.as_str(), updated.1), ("update", Some(QS_PENDING)));
        assert_eq!(inserted.2, updated.2);
        assert!(updated.3 >= inserted.3);
        let find_at = time::parse(&updated.2).expect("parseable find_at").to_naive().unwrap();
        let delay = chrono::Duration::seconds(144); // a three-minute search at 80%
        assert!((start + delay - chrono::Duration::microseconds(1)..=end + delay).contains(&find_at));

        crate::db::sql::query(
            "CREATE TRIGGER reject_quest_update BEFORE UPDATE ON avatar_quest_inventories
             BEGIN SELECT RAISE(ABORT, 'test update failure'); END",
        )
        .execute(&pool)
        .await?;
        assert!(avatar.insert_pending_quest_inv(4, 1, 80).await.is_err());
        let row: (Option<i64>, Option<String>) =
            crate::db::sql::query_as("SELECT status, find_at FROM avatar_quest_inventories WHERE quest_id = 4")
                .fetch_one(&pool)
                .await?;
        assert_eq!(row.0, None);
        assert!(row.1.is_some());
        Ok(())
    }
}
