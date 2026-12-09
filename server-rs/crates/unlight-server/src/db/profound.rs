//! Port of the raid vortex models: `model/profound.rb`, `profound_data.rb`,
//! `profound_inventory.rb`, `profound_log.rb`, `profound_comment.rb` and
//! `profound_treasure_data.rb`.
//!
//! The memcached entries of the original (`CACHE`) live in memcached (see db::cache), so the
//! Raid, RaidData, RaidRank and RaidChat processes share them as the Ruby
//! servers did. Marshalled Ruby objects become JSON:
//!
//! * `prf_#{id}_buffs`: `[{"id", "value", "turn", "limit"}]` in insertion
//!   order (`limit` in nanoseconds, absent like the original's missing key).
//! * `prf_#{id}_ranking:all`: `[[avatar_id, score]]`, the cached inventory
//!   snapshots; `:all_id`, `:all_id_before` and `:arrow` are integer lists.
//! * `profound_get_treasure_rank_#{id}`: `[[rank, [[avatar_id, score]]]]`;
//!   `..._avatar_id`: `[[avatar_id, rank, damage]]`.
//! * `profound_btl_fin_notice_#{id}`: `[[type, [param]]]`.
//! * `prf_comment_#{id}`: `[[id, avatar_id, comment, name]]`.

use crate::db::rmarshal::RVal;
use crate::rule::num::Num;
use std::collections::HashMap;
use std::sync::Mutex;

use chrono::NaiveDateTime;
use serde_json::{json, Value};
use sqlx::{FromRow, SqlitePool};

use crate::db::cache;
use crate::time;

pub const PRF_TYPE_NORMAL: i64 = 2;
/// `PRF_TYPE_MMO_EVENT`: a vortex made by the operators.
pub const PRF_TYPE_MMO_EVENT: i64 = 3;

pub const PRF_ST_UNKNOWN: i64 = 0;
pub const PRF_ST_BATTLE: i64 = 1;
pub const PRF_ST_FINISH: i64 = 2;
pub const PRF_ST_VANISH: i64 = 3;
pub const PRF_ST_VAN_DEFEAT: i64 = 4;

pub const PRF_INV_ST_NEW: i64 = 0;
pub const PRF_INV_ST_INPROGRESS: i64 = 2;
pub const PRF_INV_ST_SOLVED: i64 = 3;
pub const PRF_INV_ST_FAILED: i64 = 5;
pub const PRF_INV_ST_GIVE_UP: i64 = 7;

pub const PRF_INV_REWARD_ST_STILL: i64 = 0;
pub const PRF_INV_REWARD_ST_READY: i64 = 1;
pub const PRF_INV_REWARD_ST_ALREADY: i64 = 2;

const PRF_TRS_TYPE_RANK: i64 = 0;
const PRF_TRS_TYPE_DEFEAT: i64 = 1;
const PRF_TRS_TYPE_FOUND: i64 = 2;
const PRF_TRS_TYPE_ALL: i64 = 3;

pub const PRF_COPY_TYPE_ALL: i64 = 0;
pub const PRF_COPY_TYPE_OWNER: i64 = 1;
pub const PRF_COPY_TYPE_FRIENDS: i64 = 2;

pub const PROFOUND_MAX: i64 = 10;
const PRF_MAP_ID_MAX: i64 = 12;
const PRF_POS_IDX_MAX: i64 = 10;
pub const PRF_MSGDLG_DAMAGE: i64 = 0;
pub const PRF_MSGDLG_REPAIR: i64 = 1;
const PRF_SCORE_ADD_BASIS: i64 = 100;
const PRF_SCORE_RAND_BASIS: i64 = 10;
const PRF_LOSSTIME_TTL: i64 = 60 * 10;
const PRF_RANKING_CACHE_TTL: i64 = 60;
const PRF_RANK_NOTICE_CACHE_TIME: i64 = 60 * 60 * 24 * 3;
const PRF_BOSS_NAME_VIEW_START_HP_VAL: i64 = 2;
pub const PRF_JOIN_ADD_SCORE: i64 = 0;
const RAID_MAX_DAMAGE_SCORE: i64 = 100;
const RANK_ARROW_TTL: i64 = 60 * 60 * 24;
const RANKING_COUNT_NUM: usize = 1000;

pub const RANK_NONE: i64 = 0;
const RANK_UP: i64 = 1;
const RANK_DOWN: i64 = 2;
const RANK_S_UP: i64 = 3;
const RANK_S_DOWN: i64 = 4;
const RANK_SUPER_DIFF: i64 = 5;

pub const NOTICE_TYPE_GET_PROFOUND: i64 = 15;
pub const NOTICE_TYPE_FIN_PRF_WIN: i64 = 16;
pub const NOTICE_TYPE_FIN_PRF_REWARD: i64 = 17;
pub const NOTICE_TYPE_FIN_PRF_RANKING: i64 = 18;
pub const NOTICE_TYPE_FIN_PRF_FAILED: i64 = 19;

/// `CharaCardEvent::STATE_STIGMATA`, `STATE_CURSE`, `STATE_TARGET`.
const NON_LIMIT_BUFFS: [i64; 3] = [18, 21, 26];

/// `ProfoundInventory::FIN_VIEW_RANKING_NUM`.
const FIN_VIEW_RANKING_NUM: usize = 100;
/// `ProfoundLog::NOW_DMG_CHECKED_LAST_ID_CACHE_TIME`.
const NOW_DMG_CHECKED_LAST_ID_CACHE_TIME: i64 = 60 * 60 * 2;
/// `ProfoundComment::COMMENT_CACHE_TIME`.
const COMMENT_CACHE_TIME: i64 = 10;

fn n(v: Option<i64>) -> i64 {
    v.unwrap_or(0)
}

fn nil(what: &str) -> anyhow::Error {
    anyhow::anyhow!("undefined method `{what}' for nil:NilClass")
}

pub use crate::db::achievement::ruby_to_f;

/// Ruby `array[st..en]` on an array of `len` items: the index range, or `None` for `nil`.
pub fn ruby_range(len: usize, st: i64, en: i64) -> Option<std::ops::Range<usize>> {
    let l = len as i64;
    let st = if st < 0 { st + l } else { st };
    if st < 0 || st > l {
        return None;
    }
    let en = if en < 0 { en + l } else { en };
    let en = (en + 1).min(l).max(st);
    Some(st as usize..en as usize)
}

// ---------------------------------------------------------------------------
// ProfoundData
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, FromRow)]
pub struct ProfoundData {
    pub id: i64,
    pub prf_type: Option<i64>,
    pub name: Option<String>,
    pub rarity: Option<i64>,
    pub level: Option<i64>,
    pub ttl: Option<String>,
    pub core_monster_id: Option<i64>,
    pub quest_map_id: Option<i64>,
    pub group_id: Option<i64>,
    pub treasure_level: Option<i64>,
    pub stage: Option<i64>,
    pub finder_start_point: Option<i64>,
    pub member_limit: Option<i64>,
}

const DATA_COLS: &str = "id, prf_type, name, rarity, level, ttl, core_monster_id, quest_map_id, group_id, \
     treasure_level, stage, finder_start_point, member_limit";

/// One reward of a treasure list (`{:type, :id, :num, :sct_type}`).
#[derive(Debug, Clone, Copy)]
pub struct Treasure {
    pub kind: Option<i64>,
    pub id: Option<i64>,
    pub num: Option<i64>,
    pub sct_type: Option<i64>,
    /// The `set_data` Hash it is (1-based row of the list; 0 for one read
    /// back): every rank of a row holds the same Hash, which Marshal links.
    pub row: u32,
}

/// `[rank_bonus, all_bonus, defeat_bonus, found_bonus]`.
#[derive(Debug, Clone, Default)]
pub struct TreasureList {
    pub rank: HashMap<i64, Vec<Treasure>>,
    pub all: Vec<Treasure>,
    pub defeat: Vec<Treasure>,
    pub found: Vec<Treasure>,
}

impl Treasure {
    /// `{type:, id:, num:, sct_type:}`.
    fn to_r(self) -> RVal {
        let o = |v: Option<i64>| v.map_or(RVal::Nil, RVal::int);
        let h = RVal::Hash(vec![
            (RVal::sym("type"), o(self.kind)),
            (RVal::sym("id"), o(self.id)),
            (RVal::sym("num"), o(self.num)),
            (RVal::sym("sct_type"), o(self.sct_type)),
        ]);
        if self.row > 0 { RVal::Shared(self.row, Box::new(h)) } else { h }
    }

    fn from_r(v: &RVal) -> Option<Self> {
        let f = |k: &str| match v.get(k).map(RVal::inner) {
            Some(RVal::Int(i)) => num_traits::ToPrimitive::to_i64(i),
            _ => None,
        };
        matches!(v.inner(), RVal::Hash(_)).then(|| Treasure { kind: f("type"), id: f("id"), num: f("num"), sct_type: f("sct_type"), row: 0 })
    }
}

impl TreasureList {
    /// `[rank_bonus, all_bonus, defeat_bonus, found_bonus]` as Ruby caches it;
    /// the ranks come in ascending order, as the rows (by `rank_min`) add them.
    fn to_r(&self) -> RVal {
        let list = |v: &[Treasure]| RVal::Array(v.iter().map(|t| t.to_r()).collect());
        let mut ranks: Vec<_> = self.rank.iter().collect();
        ranks.sort_by_key(|(k, _)| **k);
        let rank = RVal::Hash(ranks.into_iter().map(|(k, v)| (RVal::int(*k), list(v))).collect());
        RVal::Array(vec![rank, list(&self.all), list(&self.defeat), list(&self.found)])
    }

    fn from_r(v: &RVal) -> Option<Self> {
        let RVal::Array(a) = v.inner() else { return None };
        let list = |v: &RVal| -> Option<Vec<Treasure>> {
            match v.inner() {
                RVal::Array(l) => l.iter().map(Treasure::from_r).collect(),
                _ => None,
            }
        };
        let mut rank = HashMap::new();
        let RVal::Hash(h) = a.first()?.inner() else { return None };
        for (k, v) in h {
            let RVal::Int(k) = k.inner() else { return None };
            rank.insert(num_traits::ToPrimitive::to_i64(k)?, list(v)?);
        }
        Some(TreasureList { rank, all: list(a.get(1)?)?, defeat: list(a.get(2)?)?, found: list(a.get(3)?)? })
    }
}

impl ProfoundData {
    /// `prf.p_data` (`ProfoundData[data_id]`).
    pub async fn get(pool: &SqlitePool, id: Option<i64>) -> anyhow::Result<Option<Self>> {
        let Some(r) = crate::db::model_cache::lookup_opt(pool, &crate::db::model_cache::PROFOUND_DATA, id).await? else {
            return Ok(None);
        };
        Ok(Some(Self {
            id: r.i64("id")?,
            prf_type: r.get("prf_type")?,
            name: r.get("name")?,
            rarity: r.get("rarity")?,
            level: r.get("level")?,
            ttl: r.get("ttl")?,
            core_monster_id: r.get("core_monster_id")?,
            quest_map_id: r.get("quest_map_id")?,
            group_id: r.get("group_id")?,
            treasure_level: r.get("treasure_level")?,
            stage: r.get("stage")?,
            finder_start_point: r.get("finder_start_point")?,
            member_limit: r.get("member_limit")?,
        }))
    }

    /// `ttl.to_f*60*60`.
    pub fn ttl_secs(&self) -> f64 {
        self.ttl.as_deref().map_or(0.0, ruby_to_f) * 60.0 * 60.0
    }

    /// `ProfoundData::get_max_ttl` (seconds).
    pub async fn get_max_ttl(pool: &SqlitePool) -> anyhow::Result<f64> {
        if let Some(v) = cache::get(pool, "profound_max_ttl").await?.and_then(|v| v.as_f64()) {
            return Ok(v);
        }
        let d: Option<Self> = sqlx::query_as(&format!("SELECT {DATA_COLS} FROM profound_datas ORDER BY ttl DESC LIMIT 1"))
            .fetch_optional(pool)
            .await?;
        let ret = d.ok_or_else(|| nil("ttl"))?.ttl_secs();
        cache::set_r(pool, "profound_max_ttl", &crate::db::rmarshal::RVal::Float(ret), 60 * 60 * 24 * 30, None).await?;
        Ok(ret)
    }

    /// `get_boss_data`: `(name, chara_card_id)` of the core monster.
    pub async fn get_boss_data(&self, pool: &SqlitePool) -> anyhow::Result<Option<(Option<String>, Option<String>)>> {
        // `CpuCardData[self.core_monster_id]`
        let Some(id) = self.core_monster_id else { return Ok(None) };
        crate::db::model_cache::cols(pool, &crate::db::model_cache::CPU_CARD_DATA, id, &["name", "chara_card_id"]).await
    }

    /// `get_boss_name`.
    pub async fn get_boss_name(&self, pool: &SqlitePool) -> anyhow::Result<String> {
        Ok(match self.get_boss_data(pool).await? {
            Some((name, _)) => name.ok_or_else(|| nil("force_encoding"))?,
            None => "Boss".into(),
        })
    }

    /// `get_boss_max_hp`.
    pub async fn get_boss_max_hp(&self, pool: &SqlitePool) -> anyhow::Result<i64> {
        let mut max_hp = 0;
        if let Some((_, cards)) = self.get_boss_data(pool).await? {
            let cards = cards.ok_or_else(|| nil("split"))?;
            for id in crate::db::live_avatar::ruby_split(&cards, "+") {
                // `CharaCard[id.to_i]`
                let hp: Option<(Option<i64>,)> = crate::db::model_cache::cols(
                    pool,
                    &crate::db::model_cache::CHARA_CARD,
                    crate::db::achievement::ruby_to_i(id),
                    &["hp"],
                )
                .await?;
                if let Some((hp,)) = hp {
                    // `max_hp += cc.hp`
                    max_hp += hp.ok_or_else(|| anyhow::anyhow!("nil can't be coerced into Integer"))?;
                }
            }
        }
        Ok(max_hp)
    }

    /// `ProfoundTreasureData::get_level_treasure_list(lv)`, kept 24 h in the
    /// cache under `prf_level_#{lv}_treasure_list`.
    pub async fn get_level_treasure_list(pool: &SqlitePool, lv: Option<i64>) -> anyhow::Result<TreasureList> {
        let key = format!("prf_level_{}_treasure_list", lv.map_or(String::new(), |v| v.to_string()));
        if let Some(v) = cache::get_r(pool, &key).await? {
            if let Some(l) = TreasureList::from_r(&v) {
                return Ok(l);
            }
        }
        let ret = Self::level_treasure_list_db(pool, lv).await?;
        cache::set_r(pool, &key, &ret.to_r(), 60 * 60 * 24, None).await?;
        Ok(ret)
    }

    async fn level_treasure_list_db(pool: &SqlitePool, lv: Option<i64>) -> anyhow::Result<TreasureList> {
        type R = (Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
        let rows: Vec<R> = sqlx::query_as(
            "SELECT prf_trs_type, rank_min, rank_max, treasure_type, treasure_id, value, slot_type \
             FROM profound_treasure_datas WHERE level IS ? ORDER BY prf_trs_type, rank_min",
        )
        .bind(lv)
        .fetch_all(pool)
        .await?;
        let mut ret = TreasureList::default();
        for (n, (kind, min, max, t, id, value, slot)) in rows.into_iter().enumerate() {
            let set = Treasure { kind: t, id, num: value, sct_type: slot, row: n as u32 + 1 };
            match kind {
                Some(PRF_TRS_TYPE_RANK) => {
                    let (Some(min), Some(max)) = (min, max) else { anyhow::bail!("bad value for range") };
                    for rank in min..=max {
                        ret.rank.entry(rank).or_default().push(set);
                    }
                }
                Some(PRF_TRS_TYPE_DEFEAT) => ret.defeat.push(set),
                Some(PRF_TRS_TYPE_FOUND) => ret.found.push(set),
                Some(PRF_TRS_TYPE_ALL) => ret.all.push(set),
                _ => {}
            }
        }
        Ok(ret)
    }
}

// ---------------------------------------------------------------------------
// Profound
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, FromRow)]
pub struct Profound {
    pub id: i64,
    pub data_id: Option<i64>,
    pub profound_hash: Option<String>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub close_at: Option<String>,
    pub state: Option<i64>,
    pub map_id: Option<i64>,
    pub pos_idx: Option<i64>,
    pub copy_type: Option<i64>,
    pub set_defeat_reward: Option<bool>,
    pub found_avatar_id: Option<i64>,
    pub defeat_avatar_id: Option<i64>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub finish_at: Option<String>,
    pub server_type: Option<i64>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub created_at: Option<String>,
    /// The cached `p_data` association.
    #[sqlx(skip)]
    data: Option<Option<ProfoundData>>,
}

/// `set_defeat_reward` is a Boolean column (`crate::db::sequel_bool`).
const COLS: &str = "id, data_id, profound_hash, close_at, state, map_id, pos_idx, copy_type, \
     (CASE WHEN set_defeat_reward IS NULL THEN NULL WHEN typeof(set_defeat_reward) IN ('integer', 'real') THEN (set_defeat_reward <> 0) \
     WHEN lower(CAST(set_defeat_reward AS TEXT)) IN ('0', 'false', 'f', 'no', 'n') THEN 0 ELSE 1 END) AS set_defeat_reward, \
     found_avatar_id, defeat_avatar_id, finish_at, server_type, created_at";

/// One boss buff of the `prf_#{id}_buffs` cache entry.
#[derive(Debug, Clone, PartialEq)]
pub struct BossBuff {
    pub id: i64,
    pub value: i64,
    pub turn: i64,
    /// `:limit` (`Time.now.utc + turn*60`, in nanoseconds); `update_boss_buff` drops the key.
    pub limit: Option<i64>,
    /// Whether the entry has the `:limit` key.
    pub limit_key: bool,
}

fn buffs_from(v: &RVal) -> Vec<BossBuff> {
    let RVal::Hash(h) = v.inner() else { return vec![] };
    let int = |x: Option<&RVal>| match x.map(RVal::inner) {
        Some(RVal::Int(i)) => num_traits::ToPrimitive::to_i64(i).unwrap_or(0),
        _ => 0,
    };
    h.iter()
        .map(|(k, b)| BossBuff {
            id: int(Some(k)),
            value: int(b.get("value")),
            turn: int(b.get("turn")),
            limit: match b.get("limit").map(RVal::inner) {
                Some(RVal::Time(t)) => t.to_naive().and_then(|t| t.and_utc().timestamp_nanos_opt()),
                _ => None,
            },
            limit_key: b.get("limit").is_some(),
        })
        .collect()
}

/// The buffs Hash: `{id => {value:, turn:, limit:}}` (`limit` only where the
/// entry has the key).
fn buffs_to(b: &[BossBuff]) -> RVal {
    RVal::Hash(
        b.iter()
            .map(|b| {
                let mut e = vec![(RVal::sym("value"), RVal::int(b.value)), (RVal::sym("turn"), RVal::int(b.turn))];
                if b.limit_key {
                    let t = b.limit.map(|ns| RVal::Time(crate::rtime::RTime::from_naive(chrono::DateTime::from_timestamp_nanos(ns).naive_utc())));
                    e.push((RVal::sym("limit"), t.unwrap_or(RVal::Nil)));
                }
                (RVal::int(b.id), RVal::Hash(e))
            })
            .collect(),
    )
}

impl Profound {
    /// `Profound[id]`.
    pub async fn get(pool: &SqlitePool, id: i64) -> sqlx::Result<Option<Self>> {
        let r: Option<Self> = sqlx::query_as(&format!("SELECT {COLS} FROM profounds WHERE id = ?")).bind(id).fetch_optional(pool).await?;
        if let Some(r) = &r {
            crate::db::times_ok(pool, "profounds", &[r.id]).await?;
        }
        Ok(r)
    }

    /// `Profound::get_profound_for_hash(hash)`.
    pub async fn find_by_hash(pool: &SqlitePool, hash: &str) -> sqlx::Result<Option<Self>> {
        crate::db::sql_literal_check(hash)?;
        let r: Option<Self> = sqlx::query_as(&format!("SELECT {COLS} FROM profounds WHERE profound_hash = ? LIMIT 1"))
            .bind(hash)
            .fetch_optional(pool)
            .await?;
        if let Some(r) = &r {
            crate::db::times_ok(pool, "profounds", &[r.id]).await?;
        }
        Ok(r)
    }

    /// `Profound::get_playing_prf(server_type)`.
    pub async fn get_playing_prf(pool: &SqlitePool, server_type: Option<i64>) -> sqlx::Result<Vec<Self>> {
        let r: Vec<Self> = sqlx::query_as(&format!(
            "SELECT {COLS} FROM profounds WHERE state IN (?, ?) AND server_type IS ? AND close_at > ?"
        ))
        .bind(PRF_ST_UNKNOWN)
        .bind(PRF_ST_BATTLE)
        .bind(server_type)
        .bind(time::format(time::now()))
        .fetch_all(pool)
        .await?;
        crate::db::times_ok(pool, "profounds", &r.iter().map(|p| p.id).collect::<Vec<_>>()).await?;
        Ok(r)
    }

    /// `refresh` (the `p_data` association is read again).
    pub async fn refresh(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        // Sequel's refresh raises NoExistingObject when the row is gone.
        let Some(p) = Self::get(pool, self.id).await? else { return Err(sqlx::Error::RowNotFound) };
        *self = p;
        Ok(())
    }

    /// `p_data`.
    pub async fn p_data(&mut self, pool: &SqlitePool) -> anyhow::Result<Option<ProfoundData>> {
        if self.data.is_none() {
            self.data = Some(ProfoundData::get(pool, self.data_id).await?);
        }
        Ok(self.data.clone().unwrap())
    }

    async fn need_data(&mut self, pool: &SqlitePool, what: &str) -> anyhow::Result<ProfoundData> {
        self.p_data(pool).await?.ok_or_else(|| nil(what))
    }

    async fn set(&self, pool: &SqlitePool, sets: &str, binds: &[Value]) -> sqlx::Result<()> {
        let sql = format!("UPDATE profounds SET {sets}, updated_at = ? WHERE id = ?");
        let mut q = sqlx::query(&sql);
        for b in binds {
            q = match b {
                Value::String(s) => q.bind(s.clone()),
                Value::Bool(b) => q.bind(*b),
                Value::Null => q.bind(None::<i64>),
                v => q.bind(v.as_i64()),
            };
        }
        crate::db::require_one_sqlx(q.bind(time::format(time::now())).bind(self.id).execute(pool).await?.rows_affected(), "update")?;
        Ok(())
    }

    /// `Profound::make_profound_hash`.
    fn make_profound_hash(now: NaiveDateTime) -> String {
        // `Time.now.to_s`: local time with its offset.
        let now = crate::time::local_fixed(now)
            .format("%Y-%m-%d %H:%M:%S %z")
            .to_string();
        let src = format!("{now}profound{}", crate::rule::rng::kernel_below(1024));
        let hex = format!("{:x}", md5::compute(src.as_bytes()));
        hex[..11].to_string()
    }

    fn hash_and_deadline(ttl_seconds: f64, mut now: impl FnMut() -> NaiveDateTime) -> (String, NaiveDateTime) {
        // The original assigns the hash, then takes a fresh clock reading for the TTL.
        let hash = Self::make_profound_hash(now());
        let close_at = time::add_float_secs(now(), ttl_seconds);
        (hash, close_at)
    }

    /// `Profound::search_profound(cond, rarity)`; `by_map` selects
    /// `quest_map_id` (else `group_id`).
    async fn search_profound(pool: &SqlitePool, by_map: bool, key: i64, kind: i64, rarity: i64) -> sqlx::Result<Vec<ProfoundData>> {
        let col = if by_map { "quest_map_id" } else { "group_id" };
        let sql = format!("SELECT {DATA_COLS} FROM profound_datas WHERE {col} = ? AND prf_type = ? AND rarity = ?");
        let mut q: Vec<ProfoundData> = Vec::new();
        let mut s = 0;
        let mut r = rarity;
        while s <= 0 {
            q = sqlx::query_as(&sql).bind(key).bind(kind).bind(r).fetch_all(pool).await?;
            s = q.len();
            r -= 1;
            if r == 0 {
                break;
            }
        }
        if q.is_empty() {
            r = 10;
            while s <= 0 {
                q = sqlx::query_as(&sql).bind(key).bind(kind).bind(r).fetch_all(pool).await?;
                s = q.len();
                r -= 1;
                if r == 0 {
                    break;
                }
            }
        }
        Ok(q)
    }

    /// `Profound::get_new_profound_for_map` / `get_new_profound_for_group`.
    pub async fn get_new_profound(
        pool: &SqlitePool,
        found_avatar_id: Option<i64>,
        by_map: bool,
        key: i64,
        server_type: Option<i64>,
        pow: i64,
        prf_type: i64,
    ) -> anyhow::Result<Option<Self>> {
        let r = crate::db::live_avatar_quest::get_realty(pow);
        let q = Self::search_profound(pool, by_map, key, prf_type, r).await?;
        if q.is_empty() {
            // Ruby evaluates q[rand(q.count)] on the empty array, drawing a Float before returning nil.
            crate::rule::rng::kernel_float();
            return Ok(None);
        }
        let data = &q[crate::rule::rng::kernel_below(q.len() as u64) as usize];
        let (hash, close) = Self::hash_and_deadline(data.ttl_secs(), time::now);
        let map_id = crate::rule::rng::kernel_below(PRF_MAP_ID_MAX as u64) as i64;
        let pos_idx = crate::rule::rng::kernel_below(PRF_POS_IDX_MAX as u64) as i64;
        // `Profound.new { close_at = Time.now.utc + ttl ... }`, then save's before_save / before_create.
        let (st_c, st_u) = time::save_stamps();
        let id = sqlx::query(
            "INSERT INTO profounds (data_id, profound_hash, close_at, state, map_id, pos_idx, copy_type, found_avatar_id, \
             server_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(data.id)
        .bind(&hash)
        .bind(time::format(close))
        .bind(PRF_ST_UNKNOWN)
        .bind(map_id)
        .bind(pos_idx)
        .bind(PRF_COPY_TYPE_OWNER)
        .bind(found_avatar_id)
        .bind(server_type)
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?
        .last_insert_rowid();
        let mut pr = Self::get(pool, id).await?.ok_or_else(|| nil("set_boss_buff"))?;
        pr.set_boss_buff(pool, 0, 0, 0, false).await?;
        Ok(Some(pr))
    }

    /// `battle`.
    pub async fn battle(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        if self.state == Some(PRF_ST_UNKNOWN) {
            self.state = Some(PRF_ST_BATTLE);
            self.set(pool, "state = ?", &[json!(PRF_ST_BATTLE)]).await?;
        }
        Ok(())
    }

    /// `finish`.
    pub async fn finish(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        if self.state != Some(PRF_ST_VANISH) {
            let now = time::format(time::now());
            if self.state != Some(PRF_ST_FINISH) {
                self.state = Some(PRF_ST_FINISH);
                self.finish_at = Some(now.clone());
                self.set(pool, "state = ?, finish_at = ?", &[json!(PRF_ST_FINISH), json!(now)]).await?;
            } else {
                self.finish_at = Some(now.clone());
                self.set(pool, "finish_at = ?", &[json!(now)]).await?;
            }
        }
        Ok(())
    }

    /// `is_finished?(r)`.
    pub async fn is_finished_r(&mut self, pool: &SqlitePool, r: bool) -> anyhow::Result<bool> {
        if r {
            self.refresh(pool).await?;
        }
        let mut ret = self.is_vanished(pool, 0).await?;
        if self.state == Some(PRF_ST_FINISH) {
            ret = true;
        }
        if self.finish_at.as_deref().and_then(time::parse).is_some_and(|f| f <= time::now()) {
            ret = true;
        }
        Ok(ret)
    }

    /// `is_finished?` (refreshes first).
    pub async fn is_finished(&mut self, pool: &SqlitePool) -> anyhow::Result<bool> {
        self.is_finished_r(pool, true).await
    }

    /// `is_vanished?(lt)`: a vortex past `close_at` is marked vanished on the spot.
    pub async fn is_vanished(&mut self, pool: &SqlitePool, lt: i64) -> anyhow::Result<bool> {
        let st = self.state;
        let mut ret = st == Some(PRF_ST_VANISH) || st == Some(PRF_ST_VAN_DEFEAT);
        if !ret {
            if let Some(close) = self.close_at.as_deref().and_then(time::parse) {
                if time::now() > close + chrono::Duration::seconds(lt) {
                    self.vanish_profound(pool).await?;
                    ret = true;
                }
            }
        }
        Ok(ret)
    }

    /// `vanish_profound`.
    pub async fn vanish_profound(&mut self, pool: &SqlitePool) -> anyhow::Result<()> {
        if self.state != Some(PRF_ST_VANISH) && self.state != Some(PRF_ST_VAN_DEFEAT) {
            let new = if self.state == Some(PRF_ST_FINISH) { PRF_ST_VAN_DEFEAT } else { PRF_ST_VANISH };
            self.state = Some(new);
            self.set(pool, "state = ?", &[json!(new)]).await?;
            self.set_boss_buff(pool, 0, 0, 0, true).await?;
        }
        Ok(())
    }

    /// `is_defeat?(r)`.
    pub async fn is_defeat(&mut self, pool: &SqlitePool, r: bool) -> sqlx::Result<bool> {
        if r {
            self.refresh(pool).await?;
        }
        Ok(self.state == Some(PRF_ST_FINISH) || self.state == Some(PRF_ST_VAN_DEFEAT))
    }

    /// `set_losstime`.
    pub async fn set_losstime(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        if self.state == Some(PRF_ST_FINISH) {
            let t = time::format(time::now() + chrono::Duration::seconds(PRF_LOSSTIME_TTL));
            self.close_at = Some(t.clone());
            self.set(pool, "close_at = ?", &[json!(t)]).await?;
        }
        Ok(())
    }

    /// `set_defeat_avatar_id(avatar_id)`.
    pub async fn set_defeat_avatar_id(&mut self, pool: &SqlitePool, avatar_id: i64) -> sqlx::Result<()> {
        if self.defeat_avatar_id != Some(avatar_id) {
            self.defeat_avatar_id = Some(avatar_id);
            self.set(pool, "defeat_avatar_id = ?", &[json!(avatar_id)]).await?;
        }
        Ok(())
    }

    /// `param_view_start_damage`.
    pub async fn param_view_start_damage(&mut self, pool: &SqlitePool) -> anyhow::Result<i64> {
        let max_hp = self.need_data(pool, "get_boss_max_hp").await?.get_boss_max_hp(pool).await?;
        Ok(if max_hp > 0 { max_hp.div_euclid(PRF_BOSS_NAME_VIEW_START_HP_VAL) } else { 0 })
    }

    /// `get_treasure_list`; `None` is the original's `[]` (no data).
    pub async fn get_treasure_list(&mut self, pool: &SqlitePool) -> anyhow::Result<Option<TreasureList>> {
        Ok(match self.p_data(pool).await? {
            Some(d) => Some(ProfoundData::get_level_treasure_list(pool, d.treasure_level).await?),
            None => None,
        })
    }

    fn buff_key(&self) -> String {
        format!("prf_{}_buffs", self.id)
    }

    /// `get_boss_buff`; `None` for a cache miss.
    pub async fn get_boss_buff(&self, pool: &SqlitePool) -> anyhow::Result<Option<Vec<BossBuff>>> {
        Ok(cache::get_r(pool, &self.buff_key()).await?.map(|v| buffs_from(&v)))
    }

    /// `set_boss_buff(id, value, turn, reset)`: `[id, buffs[id]]`, or `None` on a reset.
    pub async fn set_boss_buff(
        &mut self,
        pool: &SqlitePool,
        id: i64,
        value: i64,
        turn: i64,
        reset: bool,
    ) -> anyhow::Result<Option<(i64, Option<BossBuff>)>> {
        let cached = self.get_boss_buff(pool).await?;
        let set_time = self.need_data(pool, "ttl").await?.ttl_secs();
        if reset {
            cache::set_r(pool, &self.buff_key(), &RVal::Nil, 1, None).await?;
            return Ok(None);
        }
        let mut buffs = cached.unwrap_or_default();
        if id != 0 {
            let b = BossBuff { id, value, turn, limit: Some(time::now_nanos() + turn * 60 * 1_000_000_000), limit_key: true };
            match buffs.iter_mut().find(|x| x.id == id) {
                Some(x) => *x = b,
                None => buffs.push(b),
            }
        }
        cache::set_r(pool, &self.buff_key(), &buffs_to(&buffs), set_time as i64, None).await?;
        Ok(Some((id, buffs.into_iter().find(|x| x.id == id))))
    }

    /// `unset_boss_buff(id, value)`: without cached buffs the entry becomes nil.
    /// `value == None` is a value no buff has (the original's `v[0]`).
    pub async fn unset_boss_buff(&mut self, pool: &SqlitePool, id: i64, value: Option<i64>) -> anyhow::Result<()> {
        let ret = self.get_boss_buff(pool).await?.map(|buffs| {
            buffs.into_iter().filter(|b| id != b.id || value != Some(b.value)).map(|b| BossBuff { limit_key: true, ..b }).collect::<Vec<_>>()
        });
        let ttl = self.need_data(pool, "ttl").await?.ttl_secs() as i64;
        cache::set_r(pool, &self.buff_key(), &ret.map_or(RVal::Nil, |r| buffs_to(&r)), ttl, None).await
    }

    /// `reset_boss_buff`.
    pub async fn reset_boss_buff(&mut self, pool: &SqlitePool) -> anyhow::Result<()> {
        let ttl = self.need_data(pool, "ttl").await?.ttl_secs() as i64;
        cache::set_r(pool, &self.buff_key(), &RVal::Hash(vec![]), ttl, None).await
    }

    /// `update_boss_buff(id, value, turn)`.
    pub async fn update_boss_buff(&mut self, pool: &SqlitePool, id: i64, value: i64) -> anyhow::Result<()> {
        let ret = self.get_boss_buff(pool).await?.map(|buffs| {
            buffs
                .into_iter()
                .filter_map(|b| {
                    if id == b.id && value == b.value {
                        (b.turn - 1 > 0).then(|| BossBuff { turn: b.turn - 1, limit: None, limit_key: false, ..b })
                    } else {
                        Some(BossBuff { limit: None, limit_key: false, ..b })
                    }
                })
                .collect::<Vec<_>>()
        });
        let ttl = self.need_data(pool, "ttl").await?.ttl_secs() as i64;
        cache::set_r(pool, &self.buff_key(), &ret.map_or(RVal::Nil, |r| buffs_to(&r)), ttl, None).await
    }

    /// `check_non_limit_buff(buff_id)`.
    pub fn check_non_limit_buff(buff_id: i64) -> bool {
        NON_LIMIT_BUFFS.contains(&buff_id)
    }

    /// `change_copy_type(t)`.
    pub async fn change_copy_type(&mut self, pool: &SqlitePool, t: Option<i64>) -> sqlx::Result<()> {
        if self.copy_type != t {
            self.copy_type = t;
            self.set(pool, "copy_type = ?", &[json!(t)]).await?;
        }
        Ok(())
    }

    /// `change_set_defeat_reward(f)`.
    pub async fn change_set_defeat_reward(&mut self, pool: &SqlitePool, f: bool) -> sqlx::Result<()> {
        if self.set_defeat_reward != Some(f) {
            self.set_defeat_reward = Some(f);
            self.set(pool, "set_defeat_reward = ?", &[json!(f)]).await?;
        }
        Ok(())
    }

    /// `p_data.member_limit`, `None` without profound data.
    /// `p_data.member_limit`: outer None without p_data, inner None for NULL.
    pub async fn member_limit(&self, pool: &SqlitePool) -> anyhow::Result<Option<Option<i64>>> {
        Ok(ProfoundData::get(pool, self.data_id).await?.map(|d| d.member_limit))
    }
}

// ---------------------------------------------------------------------------
// Avatars as the profound models read them
// ---------------------------------------------------------------------------

/// The columns of `Avatar[id]` used here.
#[derive(Debug, Clone, FromRow)]
pub struct AvatarBrief {
    pub id: i64,
    #[sqlx(try_from = "crate::db::RawText")]
    pub name: Option<String>,
    pub level: Option<i64>,
    pub player_id: Option<i64>,
    pub server_type: Option<i64>,
}

impl AvatarBrief {
    pub async fn get(pool: &SqlitePool, id: Option<i64>) -> sqlx::Result<Option<Self>> {
        let Some(id) = id else { return Ok(None) };
        sqlx::query_as("SELECT id, name, level, player_id, server_type FROM avatars WHERE id = ?")
            .bind(id)
            .fetch_optional(pool)
            .await
    }

    /// `Player[id].current_avatar`.
    pub async fn current_of(pool: &SqlitePool, player_id: i64) -> sqlx::Result<Option<Self>> {
        sqlx::query_as("SELECT id, name, level, player_id, server_type FROM avatars WHERE player_id = ? LIMIT 1")
            .bind(player_id)
            .fetch_optional(pool)
            .await
    }

    pub fn name(&self) -> anyhow::Result<&str> {
        self.name.as_deref().ok_or_else(|| nil("force_encoding"))
    }

    /// `get_friend_avatar_ids`.
    /// A friend player without avatars gives `Avatar.new(...).id`, nil (None);
    /// a missing friend player raises on `nil.id`.
    pub async fn get_friend_avatar_ids(&self, pool: &SqlitePool) -> anyhow::Result<Vec<Option<i64>>> {
        let pid = n(self.player_id);
        let mut ids = Vec::new();
        for (a, b, t) in friend_links(pool, pid, self.server_type).await? {
            if t == Some(crate::db::social::TYPE_FRIEND) {
                let other = if Some(pid) == a { b } else { a };
                let player: Option<(i64,)> = match other {
                    Some(o) => sqlx::query_as("SELECT id FROM players WHERE id = ?").bind(o).fetch_optional(pool).await?,
                    None => None,
                };
                let Some((o,)) = player else { return Err(nil("id")) };
                ids.push(Self::current_of(pool, o).await?.map(|av| av.id));
            }
        }
        Ok(ids)
    }
}

/// `FriendLink::get_link(p_id, server_type)`: `(relating, related, friend_type)`.
/// The original reads `friend_link_get:#{p_id}`, then its `unless` takes the
/// query's (always truthy) result as its condition: the query always runs and
/// the entry is never set.
pub async fn friend_links(
    pool: &SqlitePool,
    pid: i64,
    server_type: Option<i64>,
) -> anyhow::Result<Vec<(Option<i64>, Option<i64>, Option<i64>)>> {
    cache::get(pool, &format!("friend_link_get:{pid}")).await?;
    Ok(sqlx::query_as(
        "SELECT relating_player_id, related_player_id, friend_type FROM friend_links \
         WHERE (relating_player_id = ? OR related_player_id = ?) AND friend_type != ? AND server_type IS ?",
    )
    .bind(pid)
    .bind(pid)
    .bind(crate::db::social::TYPE_BLOCK)
    .bind(server_type)
    .fetch_all(pool)
    .await?)
}

// ---------------------------------------------------------------------------
// ProfoundInventory
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, FromRow)]
struct InvCols {
    deck_idx: Option<i64>,
    chara_card_dmg_1: Option<i64>,
    chara_card_dmg_2: Option<i64>,
    chara_card_dmg_3: Option<i64>,
    damage_count: Option<i64>,
    score: Option<i64>,
    state: Option<i64>,
    found: Option<bool>,
    defeat: Option<bool>,
    reward_state: Option<i64>,
    btl_count: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct ProfoundInventory {
    pub id: i64,
    pub avatar_id: Option<i64>,
    pub profound_id: Option<i64>,
    pub deck_idx: Option<i64>,
    pub chara_card_dmg_1: Option<i64>,
    pub chara_card_dmg_2: Option<i64>,
    pub chara_card_dmg_3: Option<i64>,
    pub damage_count: Option<i64>,
    pub score: Option<i64>,
    pub state: Option<i64>,
    pub found: Option<bool>,
    pub defeat: Option<bool>,
    pub reward_state: Option<i64>,
    pub btl_count: Option<i64>,
    /// The values last read from or written to the row (`save_changes`
    /// writes the columns that differ).
    saved: InvCols,
    /// The cached `profound` association.
    profound: Option<Option<Box<Profound>>>,
    /// `init_ranking` ran on this object: `@ranking_all` and the other key
    /// names are set. Until then the ranking cache reads and writes do nothing.
    keys: bool,
}

/// `found` and `defeat` are Boolean columns (`crate::db::sequel_bool`).
const INV_COLS: &str = "id, avatar_id, profound_id, deck_idx, chara_card_dmg_1, chara_card_dmg_2, chara_card_dmg_3, \
     damage_count, score, state, \
     (CASE WHEN found IS NULL THEN NULL WHEN typeof(found) IN ('integer', 'real') THEN (found <> 0) \
     WHEN lower(CAST(found AS TEXT)) IN ('0', 'false', 'f', 'no', 'n') THEN 0 ELSE 1 END) AS found, \
     (CASE WHEN defeat IS NULL THEN NULL WHEN typeof(defeat) IN ('integer', 'real') THEN (defeat <> 0) \
     WHEN lower(CAST(defeat AS TEXT)) IN ('0', 'false', 'f', 'no', 'n') THEN 0 ELSE 1 END) AS defeat, \
     reward_state, btl_count";

type InvRow = (
    i64,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<bool>,
    Option<bool>,
    Option<i64>,
    Option<i64>,
);

/// `@@prf_ranking_str_set`: the ranking string cache keys this process wrote.
static RANKING_STR_SET: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// What `get_self_rank` returns (`:arrow` is never read).
#[derive(Debug, Clone, Copy)]
pub struct SelfRank {
    pub rank: i64,
    pub score: Option<i64>,
}

/// An integer column used in arithmetic or a comparison: nil raises NoMethodError.
pub(crate) fn nil_num(v: Option<i64>, op: &str) -> sqlx::Result<i64> {
    v.ok_or_else(|| sqlx::Error::Protocol(format!("undefined method `{op}' for nil:NilClass")))
}

/// `{:a_id, :score}` lists by rank, in rank order.
pub type TreasureRank = Vec<(i64, Vec<ScorePair>)>;

/// `[avatar_id, score]`; a NULL score stays nil.
pub type ScorePair = (i64, Option<i64>);

fn int_list(v: &Value) -> Vec<i64> {
    v.as_array().map(|a| a.iter().map(|x| n(x.as_i64())).collect()).unwrap_or_default()
}

fn opt_r(v: Option<i64>) -> RVal {
    v.map_or(RVal::Nil, RVal::int)
}

fn r_i64(v: Option<&RVal>) -> Option<i64> {
    match v.map(RVal::inner) {
        Some(RVal::Int(i)) => num_traits::ToPrimitive::to_i64(i),
        _ => None,
    }
}

/// The cached ProfoundInventory objects as `[avatar_id, score]`.
fn pair_list(v: &Value) -> Vec<ScorePair> {
    v.as_array().map(|a| a.iter().map(|x| (n(x["avatar_id"].as_i64()), x["score"].as_i64())).collect()).unwrap_or_default()
}

impl ProfoundInventory {
    fn from_row(r: InvRow) -> Self {
        let saved = InvCols {
            deck_idx: r.3,
            chara_card_dmg_1: r.4,
            chara_card_dmg_2: r.5,
            chara_card_dmg_3: r.6,
            damage_count: r.7,
            score: r.8,
            state: r.9,
            found: r.10,
            defeat: r.11,
            reward_state: r.12,
            btl_count: r.13,
        };
        Self {
            id: r.0,
            avatar_id: r.1,
            profound_id: r.2,
            deck_idx: r.3,
            chara_card_dmg_1: r.4,
            chara_card_dmg_2: r.5,
            chara_card_dmg_3: r.6,
            damage_count: r.7,
            score: r.8,
            state: r.9,
            found: r.10,
            defeat: r.11,
            reward_state: r.12,
            btl_count: r.13,
            saved,
            profound: None,
            keys: false,
        }
    }

    fn cols(&self) -> InvCols {
        InvCols {
            deck_idx: self.deck_idx,
            chara_card_dmg_1: self.chara_card_dmg_1,
            chara_card_dmg_2: self.chara_card_dmg_2,
            chara_card_dmg_3: self.chara_card_dmg_3,
            damage_count: self.damage_count,
            score: self.score,
            state: self.state,
            found: self.found,
            defeat: self.defeat,
            reward_state: self.reward_state,
            btl_count: self.btl_count,
        }
    }

    async fn list(pool: &SqlitePool, cond: &str, binds: &[i64]) -> sqlx::Result<Vec<Self>> {
        let sql = format!("SELECT {INV_COLS} FROM profound_inventories WHERE {cond}");
        let mut q = sqlx::query_as::<_, InvRow>(&sql);
        for b in binds {
            q = q.bind(b);
        }
        let rows: Vec<Self> = q.fetch_all(pool).await?.into_iter().map(Self::from_row).collect();
        crate::db::times_ok(pool, "profound_inventories", &rows.iter().map(|r| r.id).collect::<Vec<_>>()).await?;
        Ok(rows)
    }

    /// `ProfoundInventory[id]`.
    pub async fn get(pool: &SqlitePool, id: i64) -> sqlx::Result<Option<Self>> {
        Ok(Self::list(pool, "id = ?", &[id]).await?.into_iter().next())
    }

    /// `refresh`: the row again; the `profound` association is dropped.
    pub async fn refresh(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        // Sequel's refresh raises NoExistingObject when the row is gone.
        let Some(mut r) = Self::get(pool, self.id).await? else { return Err(sqlx::Error::RowNotFound) };
        r.keys = self.keys;
        *self = r;
        Ok(())
    }

    /// `save_changes`.
    async fn save_changes(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        let (now, old) = (self.cols(), self.saved.clone());
        if now == old {
            return Ok(());
        }
        let mut sets: Vec<&str> = Vec::new();
        let mut ints: Vec<(usize, Option<i64>)> = Vec::new();
        let mut bools: Vec<(usize, Option<bool>)> = Vec::new();
        macro_rules! col {
            ($f:ident, $v:ident) => {
                if now.$f != old.$f {
                    $v.push((sets.len(), now.$f));
                    sets.push(concat!(stringify!($f), " = ?"));
                }
            };
        }
        col!(deck_idx, ints);
        col!(chara_card_dmg_1, ints);
        col!(chara_card_dmg_2, ints);
        col!(chara_card_dmg_3, ints);
        col!(damage_count, ints);
        col!(score, ints);
        col!(state, ints);
        col!(found, bools);
        col!(defeat, bools);
        col!(reward_state, ints);
        col!(btl_count, ints);
        let sql = format!("UPDATE profound_inventories SET {}, updated_at = ? WHERE id = ?", sets.join(", "));
        let mut q = sqlx::query(&sql);
        for i in 0..sets.len() {
            if let Some((_, v)) = ints.iter().find(|(p, _)| *p == i) {
                q = q.bind(*v);
            } else if let Some((_, v)) = bools.iter().find(|(p, _)| *p == i) {
                q = q.bind(*v);
            }
        }
        // Sequel clears the changed columns before the UPDATE, also when it raises.
        self.saved = now;
        crate::db::require_one_sqlx(q.bind(time::format(time::now())).bind(self.id).execute(pool).await?.rows_affected(), "update")?;
        Ok(())
    }

    /// `ProfoundInventory::get_new_profound_inventory(avatar_id, prf_id, owner, start_score)`.
    pub async fn get_new_profound_inventory(
        pool: &SqlitePool,
        avatar_id: Option<i64>,
        prf_id: i64,
        owner: bool,
        start_score: Option<i64>,
    ) -> anyhow::Result<Self> {
        let state = if owner { PRF_INV_ST_INPROGRESS } else { PRF_INV_ST_NEW };
        let (st_c, st_u) = crate::time::save_stamps();
        let id = sqlx::query(
            "INSERT INTO profound_inventories (avatar_id, profound_id, found, state, score, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(avatar_id)
        .bind(prf_id)
        .bind(owner)
        .bind(state)
        .bind(start_score)
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?
        .last_insert_rowid();
        Self::get(pool, id).await?.ok_or_else(|| nil("init_ranking"))
    }

    /// `ProfoundInventory::get_profound_avatar_num(prf_id)`.
    pub async fn get_profound_avatar_num(pool: &SqlitePool, prf_id: i64) -> anyhow::Result<i64> {
        let prf = Profound::get(pool, prf_id).await?;
        let finder = match &prf {
            Some(p) => AvatarBrief::get(pool, p.found_avatar_id).await?,
            None => None,
        };
        let friends = match finder {
            Some(f) => f.get_friend_avatar_ids(pool).await?,
            None => Vec::new(),
        };
        // Sequel literalizes a nil entry as NULL, so `NOT (avatar_id IN (.., NULL))` keeps no row.
        let not_friends = if friends.is_empty() {
            "(1 = 1)".to_string()
        } else {
            format!(
                "(avatar_id NOT IN ({}))",
                friends.iter().map(|f| f.map_or("NULL".to_string(), |i| i.to_string())).collect::<Vec<_>>().join(", ")
            )
        };
        let (c,): (i64,) = sqlx::query_as(&format!(
            "SELECT COUNT(*) FROM profound_inventories WHERE profound_id = ? AND state NOT IN (?, ?) AND {not_friends}"
        ))
        .bind(prf_id)
        .bind(PRF_INV_ST_FAILED)
        .bind(PRF_INV_ST_GIVE_UP)
        .fetch_one(pool)
        .await?;
        Ok(c)
    }

    /// `ProfoundInventory::get_avatar_check_list(avatar_id)`.
    pub async fn get_avatar_check_list(pool: &SqlitePool, avatar_id: i64) -> sqlx::Result<Vec<Self>> {
        Self::list(
            pool,
            "avatar_id = ? AND reward_state != ? AND state NOT IN (?, ?)",
            &[avatar_id, PRF_INV_REWARD_ST_ALREADY, PRF_INV_ST_FAILED, PRF_INV_ST_GIVE_UP],
        )
        .await
    }

    /// `ProfoundInventory::get_avatar_battle_list(avatar_id)`.
    pub async fn get_avatar_battle_list(pool: &SqlitePool, avatar_id: i64) -> sqlx::Result<Vec<Self>> {
        Self::list(
            pool,
            "avatar_id = ? AND state != ? AND state != ? AND state != ?",
            &[avatar_id, PRF_INV_ST_SOLVED, PRF_INV_ST_FAILED, PRF_INV_ST_GIVE_UP],
        )
        .await
    }

    /// `ProfoundInventory::get_avatar_profound_for_id(avatar_id, prf_id)`.
    pub async fn get_avatar_profound_for_id(pool: &SqlitePool, avatar_id: i64, prf_id: i64) -> sqlx::Result<Option<Self>> {
        Ok(Self::list(pool, "avatar_id = ? AND profound_id = ?", &[avatar_id, prf_id]).await?.into_iter().next())
    }

    /// `avatar.profound_inventories`.
    pub async fn of_avatar(pool: &SqlitePool, avatar_id: i64) -> sqlx::Result<Vec<Self>> {
        Self::list(pool, "avatar_id = ?", &[avatar_id]).await
    }

    /// `profound` (cached on this object).
    pub async fn profound(&mut self, pool: &SqlitePool) -> sqlx::Result<Option<&mut Profound>> {
        if self.profound.is_none() {
            let p = match self.profound_id {
                Some(id) => Profound::get(pool, id).await?,
                None => None,
            };
            self.profound = Some(p.map(Box::new));
        }
        Ok(self.profound.as_mut().unwrap().as_deref_mut())
    }

    /// `profound`, raising like a call on nil when it is missing.
    pub async fn need_profound(&mut self, pool: &SqlitePool, what: &str) -> anyhow::Result<&mut Profound> {
        self.profound(pool).await?.ok_or_else(|| nil(what))
    }

    /// `profound.p_data`, raising when either is missing.
    pub async fn need_data(&mut self, pool: &SqlitePool, what: &str) -> anyhow::Result<ProfoundData> {
        self.need_profound(pool, "p_data").await?.p_data(pool).await?.ok_or_else(|| nil(what))
    }

    /// `is_defeat?`.
    pub async fn is_defeat(&mut self, pool: &SqlitePool) -> anyhow::Result<bool> {
        if self.profound(pool).await?.is_none() {
            return Ok(true);
        }
        if self.is_failed() {
            return Ok(false);
        }
        let mut is_defeat = self.is_solve();
        if !is_defeat || !self.is_not_end() {
            is_defeat = self.need_profound(pool, "is_defeat?").await?.is_defeat(pool, true).await?;
            if is_defeat {
                self.solve(pool).await?;
            } else if self.need_profound(pool, "is_vanished?").await?.is_vanished(pool, 0).await? {
                self.fail(pool).await?;
            }
        }
        Ok(is_defeat)
    }

    /// `is_vanished?(lt)`.
    pub async fn is_vanished(&mut self, pool: &SqlitePool, lt: i64) -> anyhow::Result<bool> {
        let Some(p) = self.profound(pool).await? else { return Ok(true) };
        let mut ret = p.is_vanished(pool, lt).await?;
        if !ret {
            ret = self.is_failed();
        }
        Ok(ret)
    }

    pub fn is_new(&self) -> bool {
        self.state == Some(PRF_INV_ST_NEW)
    }

    /// `inprogress`.
    pub async fn inprogress(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        if self.state == Some(PRF_INV_ST_NEW) {
            self.state = Some(PRF_INV_ST_INPROGRESS);
            self.save_changes(pool).await?;
        }
        Ok(())
    }

    pub fn is_solve(&self) -> bool {
        self.state == Some(PRF_INV_ST_SOLVED)
    }

    pub fn is_failed(&self) -> bool {
        self.state == Some(PRF_INV_ST_FAILED) || self.state == Some(PRF_INV_ST_GIVE_UP)
    }

    /// `is_not_end?`.
    pub fn is_not_end(&self) -> bool {
        self.state != Some(PRF_INV_ST_SOLVED) && !self.is_failed()
    }

    /// `solve`.
    pub async fn solve(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        if self.is_not_end() {
            self.state = Some(PRF_INV_ST_SOLVED);
            self.save_changes(pool).await?;
        }
        Ok(())
    }

    /// `fail`.
    pub async fn fail(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        if self.is_not_end() {
            self.state = Some(PRF_INV_ST_FAILED);
            self.save_changes(pool).await?;
        }
        Ok(())
    }

    /// `give_up`.
    pub async fn give_up(&mut self, pool: &SqlitePool) -> anyhow::Result<()> {
        if self.is_not_end() {
            self.state = Some(PRF_INV_ST_GIVE_UP);
            self.save_changes(pool).await?;
            self.init_ranking(pool, true).await?;
        }
        Ok(())
    }

    /// `reward_ready`.
    pub async fn reward_ready(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        if self.reward_state == Some(PRF_INV_REWARD_ST_STILL) {
            self.reward_state = Some(PRF_INV_REWARD_ST_READY);
            self.save_changes(pool).await?;
        }
        Ok(())
    }

    /// `reward_already`.
    pub async fn reward_already(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        if self.reward_state == Some(PRF_INV_REWARD_ST_READY) {
            self.reward_state = Some(PRF_INV_REWARD_ST_ALREADY);
            self.save_changes(pool).await?;
        }
        Ok(())
    }

    /// `get_chara_cards_damages`.
    pub fn get_chara_cards_damages(&self) -> [Option<i64>; 3] {
        [self.chara_card_dmg_1, self.chara_card_dmg_2, self.chara_card_dmg_3]
    }

    /// `update_battle_count(c, r)`.
    pub async fn update_battle_count(&mut self, pool: &SqlitePool) -> sqlx::Result<()> {
        self.refresh(pool).await?;
        self.btl_count = Some(nil_num(self.btl_count, "+")? + 1);
        if self.state == Some(PRF_INV_ST_NEW) {
            self.state = Some(PRF_INV_ST_INPROGRESS);
        }
        self.save_changes(pool).await
    }

    /// `update_score(s, r)`; `rand(n)` is Kernel#rand of the calling process.
    pub async fn update_score(
        &mut self,
        pool: &SqlitePool,
        s: impl Into<Num>,
        r: bool,
        rand: &mut (dyn FnMut(i64) -> i64 + Send),
    ) -> sqlx::Result<()> {
        let s: Num = s.into();
        if r {
            self.refresh(pool).await?;
        }
        let mut add_score = Num::I(0);
        if s > 0 {
            let r = rand(PRF_SCORE_RAND_BASIS * 2) - PRF_SCORE_RAND_BASIS;
            add_score = s * PRF_SCORE_ADD_BASIS + r;
        }
        tracing::info!("<AID:{}>RaidServer: [update_score] add score:{add_score}", n(self.avatar_id));
        // The setter typecasts to the integer column (`Integer(5.5)` is 5).
        self.score = Some((Num::I(nil_num(self.score, "+")?) + add_score).to_i());
        self.save_changes(pool).await
    }

    /// `update_damage_count(d, turn, r)`.
    pub async fn update_damage_count(
        &mut self,
        pool: &SqlitePool,
        d: impl Into<Num>,
        turn: i64,
        r: bool,
        rand: &mut (dyn FnMut(i64) -> i64 + Send),
    ) -> sqlx::Result<()> {
        let d: Num = d.into();
        if r {
            self.refresh(pool).await?;
        }
        self.damage_count = Some((Num::I(nil_num(self.damage_count, "+")?) + d).to_i());
        self.save_changes(pool).await?;
        let score = if d > RAID_MAX_DAMAGE_SCORE { Num::I(RAID_MAX_DAMAGE_SCORE) } else { d };
        tracing::info!("<AID:{}>RaidServer: [update_damage_count] score:{score} turn:{turn}", n(self.avatar_id));
        self.update_score(pool, score, false, rand).await
    }

    /// `update_defeat(d, turn, r)`.
    pub async fn update_defeat(
        &mut self,
        pool: &SqlitePool,
        d: impl Into<Num>,
        turn: i64,
        rand: &mut (dyn FnMut(i64) -> i64 + Send),
    ) -> sqlx::Result<()> {
        let d: Num = d.into();
        self.refresh(pool).await?;
        self.defeat = Some(true);
        self.state = Some(PRF_INV_ST_SOLVED);
        self.update_damage_count(pool, d, turn, false, rand).await?;
        self.save_changes(pool).await
    }

    /// `update_chara_damage(damage_set, r)`.
    pub async fn update_chara_damage(&mut self, pool: &SqlitePool, set: &[i64]) -> sqlx::Result<()> {
        self.refresh(pool).await?;
        if let Some(d) = set.first() {
            self.chara_card_dmg_1 = Some(*d);
        }
        if let Some(d) = set.get(1) {
            self.chara_card_dmg_2 = Some(*d);
        }
        if let Some(d) = set.get(2) {
            self.chara_card_dmg_3 = Some(*d);
        }
        self.save_changes(pool).await
    }

    /// `get_finish_ranking_notice_str(defeat_avatar, r)`: `[ranking_str_list, self_rank]`.
    pub async fn get_finish_ranking_notice_str(
        &mut self,
        pool: &SqlitePool,
        defeat_avatar: &AvatarBrief,
        r: bool,
    ) -> anyhow::Result<(Vec<String>, String)> {
        let mut list_out = Vec::new();
        let mut self_rank = String::new();
        let mut count = 0;
        let prf_id = n(self.profound_id);
        'ranks: for (rank, list) in self.get_treasure_rank(pool, r).await? {
            if count >= FIN_VIEW_RANKING_NUM {
                break 'ranks;
            }
            for (a_id, _) in list {
                let ava = if defeat_avatar.id == a_id {
                    Some(defeat_avatar.clone())
                } else {
                    AvatarBrief::get(pool, Some(a_id)).await?
                };
                if let Some(ava) = ava {
                    let prf_inv = Self::get_avatar_profound_for_id(pool, ava.id, prf_id).await?;
                    let mut prf_inv = prf_inv.ok_or_else(|| nil("[]"))?;
                    let r_data = prf_inv.get_profound_rank(pool).await?;
                    // The string is built only where it is used.
                    if count < FIN_VIEW_RANKING_NUM {
                        list_out.push(format!("{rank}&{}&{}", ava.name()?, r_data.score.map_or(String::new(), |v| v.to_string())));
                    }
                    if Some(a_id) == self.avatar_id {
                        self_rank = format!("{rank}&{}&{}", ava.name()?, r_data.score.map_or(String::new(), |v| v.to_string()));
                    }
                    count += 1;
                }
            }
        }
        if self_rank.is_empty() {
            let self_ava = AvatarBrief::get(pool, self.avatar_id).await?;
            let my = self.get_avatar_treasure_rank(pool, true).await?;
            let my = my.into_iter().find(|(a, _, _)| Some(*a) == self.avatar_id).ok_or_else(|| nil("[]"))?;
            let self_ava = self_ava.ok_or_else(|| nil("name"))?;
            self_rank = format!("{}&{}&{}", my.1, self_ava.name()?, my.2.map_or(String::new(), |v| v.to_string()));
        }
        Ok((list_out, self_rank))
    }

    /// `Avatar#get_profound_rank_from_inv(self)`: `init_ranking`, then `get_self_rank`.
    pub async fn get_profound_rank(&mut self, pool: &SqlitePool) -> anyhow::Result<SelfRank> {
        self.init_ranking(pool, false).await?;
        self.get_self_rank(pool).await
    }

    fn notice_key(&self) -> String {
        format!("profound_btl_fin_notice_{}", n(self.profound_id))
    }

    /// `boss_battle_finish`: the ranking notice parameters, also cached.
    pub async fn boss_battle_finish(&mut self, pool: &SqlitePool) -> anyhow::Result<Vec<(i64, Vec<String>)>> {
        let data = self.need_data(pool, "get_boss_data").await?;
        let boss_name = data.get_boss_name(pool).await?;
        let name = data.name.as_deref().ok_or_else(|| nil("force_encoding"))?;
        let prf_str = format!(
            "{}_{}_{}_{}",
            n(self.profound_id),
            name,
            boss_name,
            data.treasure_level.map_or(String::new(), |l| l.to_string())
        );
        let params = vec![(NOTICE_TYPE_FIN_PRF_RANKING, vec![prf_str])];
        cache::set_r(pool, &self.notice_key(), &notice_r(&params), PRF_RANK_NOTICE_CACHE_TIME, None).await?;
        Ok(params)
    }

    /// `check_get_reward(r)`.
    pub async fn check_get_reward(&mut self, pool: &SqlitePool, r: bool) -> sqlx::Result<bool> {
        if r {
            self.refresh(pool).await?;
        }
        let mut ret = self.reward_state == Some(PRF_INV_REWARD_ST_READY);
        if !ret
            && self.reward_state == Some(PRF_INV_REWARD_ST_STILL)
            && self.state == Some(PRF_INV_ST_SOLVED)
            && nil_num(self.score, ">")? > 0
        {
            self.reward_ready(pool).await?;
            ret = true;
        }
        Ok(ret)
    }

    /// `set_btl_result_notice(avatar, r)`: the notice parameters with this
    /// inventory's rank appended (`[type, param]`); the caller writes the
    /// notices and then stores the parameters back with
    /// `set_btl_result_notice_done`. Each avatar's rank therefore piles up in
    /// the cached parameters, as in the original.
    pub async fn set_btl_result_notice(&mut self, pool: &SqlitePool, r: bool) -> anyhow::Result<Vec<(i64, Vec<String>)>> {
        if r {
            self.refresh(pool).await?;
        }
        let mut params = match cache::get_r(pool, &self.notice_key()).await? {
            Some(v) => notice_from(&v),
            None => self.boss_battle_finish(pool).await?,
        };
        let my = self.get_self_rank(pool).await?;
        let my_rank_str = format!("_{}-{}", my.rank, my.score.map_or(String::new(), |v| v.to_string()));
        for (_, param) in params.iter_mut() {
            match param.first_mut() {
                Some(p) => p.push_str(&my_rank_str),
                None => return Err(nil("+")),
            }
        }
        Ok(params)
    }

    /// The `CACHE.set` that ends `set_btl_result_notice`.
    pub async fn set_btl_result_notice_done(&self, pool: &SqlitePool, params: &[(i64, Vec<String>)]) -> anyhow::Result<()> {
        cache::set_r(pool, &self.notice_key(), &notice_r(params), PRF_RANK_NOTICE_CACHE_TIME, None).await
    }

    // ---- ranking ----------------------------------------------------------

    fn rkey(&self, name: &str) -> Option<String> {
        self.keys.then(|| format!("prf_{}_ranking:{name}", n(self.profound_id)))
    }

    async fn rank_cache_get(&self, pool: &SqlitePool, key: &Option<String>) -> anyhow::Result<Option<Value>> {
        match key {
            Some(k) => cache::get(pool, k).await,
            None => Ok(None),
        }
    }

    async fn rank_cache_set(&self, pool: &SqlitePool, key: &Option<String>, v: &Value, ttl: i64) -> anyhow::Result<()> {
        match key {
            Some(k) => cache::set(pool, k, v, ttl).await,
            None => Ok(()),
        }
    }

    async fn rank_cache_delete(&self, pool: &SqlitePool, key: &Option<String>) -> anyhow::Result<()> {
        match key {
            Some(k) => cache::delete(pool, k).await,
            None => Ok(()),
        }
    }

    /// `init_ranking(full_clear)`.
    pub async fn init_ranking(&mut self, pool: &SqlitePool, full_clear: bool) -> anyhow::Result<()> {
        self.keys = true;
        let ret = self.rank_cache_get(pool, &self.rkey("all")).await?;
        if ret.is_none() || full_clear {
            self.all_cache_delete(pool, full_clear).await?;
            self.get_dmg_ranking(pool, 0, 99, true).await?;
        }
        Ok(())
    }

    /// `get_score_filter(prf_id).all` as `[avatar_id, score]`.
    async fn score_list(&self, pool: &SqlitePool) -> sqlx::Result<Vec<ScorePair>> {
        // `get_score_filter(...).all`: whole rows
        let rows: Vec<(i64, Option<i64>, Option<i64>)> = sqlx::query_as(
            "SELECT id, avatar_id, score FROM profound_inventories \
             WHERE profound_id IS ? AND state != ? AND state != ? ORDER BY score DESC",
        )
        .bind(self.profound_id)
        .bind(PRF_INV_ST_FAILED)
        .bind(PRF_INV_ST_GIVE_UP)
        .fetch_all(pool)
        .await?;
        crate::db::times_ok(pool, "profound_inventories", &rows.iter().map(|r| r.0).collect::<Vec<_>>()).await?;
        Ok(rows.into_iter().map(|(_, a, s)| (n(a), s)).collect())
    }

    /// `get_dmg_ranking(st_i, end_i, cache)`; `None` is the original's `nil` slice.
    pub async fn get_dmg_ranking(
        &mut self,
        pool: &SqlitePool,
        st_i: i64,
        end_i: i64,
        cache: bool,
    ) -> anyhow::Result<Option<Vec<ScorePair>>> {
        let mut ret = None;
        if cache {
            ret = self.rank_cache_get(pool, &self.rkey("all")).await?.map(|v| pair_list(&v));
        }
        let ret = match ret {
            Some(r) => r,
            None => {
                // `get_score_filter(...).all`: the ProfoundInventory objects are cached
                let rows = sqlx::query(
                    "SELECT * FROM profound_inventories WHERE profound_id IS ? AND state != ? AND state != ? ORDER BY score DESC",
                )
                .bind(self.profound_id)
                .bind(PRF_INV_ST_FAILED)
                .bind(PRF_INV_ST_GIVE_UP)
                .fetch_all(pool)
                .await?;
                let objs = crate::db::model_cache::objs(pool, "Unlight::ProfoundInventory", "profound_inventories", &rows).await?;
                let r = pair_list(&cache::r_to_json(&RVal::Array(objs.clone())));
                if let Some(k) = self.rkey("all") {
                    cache::set_r(pool, &k, &RVal::Array(objs), PRF_RANKING_CACHE_TTL, None).await?;
                }
                let ids: Vec<i64> = r.iter().map(|x| x.0).collect();
                self.rank_cache_set(pool, &self.rkey("all_id"), &json!(ids), PRF_RANKING_CACHE_TTL).await?;
                self.create_arrow(pool).await?;
                r
            }
        };
        if st_i == 0 && end_i == 0 {
            Ok(Some(ret))
        } else {
            Ok(ruby_range(ret.len(), st_i, end_i).map(|r| ret[r].to_vec()))
        }
    }

    /// `get_arrow_set`; `None` when the object has no ranking keys (the original's `nil`).
    async fn get_arrow_set(&mut self, pool: &SqlitePool) -> anyhow::Result<Option<Vec<i64>>> {
        let key = self.rkey("arrow");
        let mut ret = self.rank_cache_get(pool, &key).await?;
        if ret.is_none() {
            self.all_cache_delete(pool, false).await?;
            self.get_dmg_ranking(pool, 0, 99, true).await?;
            self.create_arrow(pool).await?;
            ret = self.rank_cache_get(pool, &key).await?;
        }
        Ok(ret.map(|v| int_list(&v)))
    }

    /// `get_order_ranking_id`.
    async fn get_order_ranking_id(&mut self, pool: &SqlitePool) -> anyhow::Result<Vec<i64>> {
        let key = self.rkey("all_id");
        match self.rank_cache_get(pool, &key).await? {
            Some(v) => Ok(int_list(&v)),
            None => {
                let ret: Vec<i64> = self.score_list(pool).await?.into_iter().map(|x| x.0).collect();
                self.rank_cache_set(pool, &key, &json!(ret), PRF_RANKING_CACHE_TTL).await?;
                self.create_arrow(pool).await?;
                Ok(ret)
            }
        }
    }

    /// `create_arrow`.
    async fn create_arrow(&mut self, pool: &SqlitePool) -> anyhow::Result<()> {
        let before = self.rank_cache_get(pool, &self.rkey("all_id_before")).await?;
        let Some(before) = before else {
            return self.rank_cache_set(pool, &self.rkey("arrow"), &json!([]), PRF_RANKING_CACHE_TTL).await;
        };
        let before = int_list(&before);
        let a_id_set = match self.rank_cache_get(pool, &self.rkey("all_id")).await? {
            Some(v) => int_list(&v),
            None => self.score_list(pool).await?.into_iter().map(|x| x.0).collect(),
        };
        let mut arrow_set = Vec::new();
        for (i, rid) in a_id_set.iter().enumerate() {
            let i = i as i64;
            arrow_set.push(match before.iter().position(|b| b == rid).map(|p| p as i64) {
                None => RANK_S_UP,
                Some(old) if old == i => RANK_NONE,
                Some(old) if old > i => {
                    if old - i >= RANK_SUPER_DIFF {
                        RANK_S_UP
                    } else {
                        RANK_UP
                    }
                }
                Some(old) => {
                    if i - old >= RANK_SUPER_DIFF {
                        RANK_S_DOWN
                    } else {
                        RANK_DOWN
                    }
                }
            });
        }
        self.rank_cache_set(pool, &self.rkey("arrow"), &json!(arrow_set), PRF_RANKING_CACHE_TTL).await
    }

    /// `all_cache_delete(full_clear)`.
    async fn all_cache_delete(&mut self, pool: &SqlitePool, full_clear: bool) -> anyhow::Result<()> {
        let before = self.rkey("all_id_before");
        if full_clear {
            self.rank_cache_delete(pool, &before).await?;
        } else {
            let b = self.rank_cache_get(pool, &before).await?;
            if !b.is_some_and(|b| b.as_array().is_some_and(|a| !a.is_empty())) {
                let ids = self.rank_cache_get(pool, &self.rkey("all_id")).await?.unwrap_or(Value::Null);
                self.rank_cache_set(pool, &before, &ids, RANK_ARROW_TTL).await?;
            }
        }
        self.rank_cache_delete(pool, &self.rkey("all")).await?;
        self.rank_cache_delete(pool, &self.rkey("all_id")).await?;
        let keys = std::mem::take(&mut *RANKING_STR_SET.lock().unwrap());
        for k in keys {
            cache::delete(pool, &k).await?;
        }
        Ok(())
    }

    /// `get_ranking_str(st_i, end_i, cache)`.
    pub async fn get_ranking_str(&mut self, pool: &SqlitePool, st_i: i64, end_i: i64) -> anyhow::Result<String> {
        let key = format!("prf_{}_ranking:{st_i}_{end_i}_str", n(self.profound_id));
        if let Some(v) = cache::get(pool, &key).await? {
            return Ok(v.as_str().unwrap_or_default().to_string());
        }
        let set = self.get_dmg_ranking(pool, st_i, end_i, true).await?;
        let arrow_set = self.get_arrow_set(pool).await?;
        let mut ret: Vec<String> = Vec::new();
        let mut items: Vec<RVal> = Vec::new();
        if let Some(set) = set {
            for (i, (a_id, score)) in set.iter().enumerate() {
                let name = match AvatarBrief::get(pool, Some(*a_id)).await? {
                    Some(a) => format!("{} Lv.{}", a.name()?, a.level.map_or(String::new(), |l| l.to_string())),
                    None => String::new(),
                };
                // `avatar.name + " Lv." + ...` (or the literal ""): UTF-8
                items.push(RVal::Str(unlight_protocol::rawstr::decode(name.as_bytes()).into_owned(), crate::db::rmarshal::Enc::Utf8));
                ret.push(name);
                let arrows = arrow_set.as_ref().ok_or_else(|| nil("[]"))?;
                let idx = crate::db::live_avatar::ruby_index(arrows.len(), i as i64 + st_i);
                ret.push(idx.map_or(String::new(), |x| arrows[x].to_string()));
                items.push(opt_r(idx.map(|x| arrows[x])));
                // `ret << set[i].score`: nil joins as an empty field.
                ret.push(score.map_or(String::new(), |v| v.to_string()));
                items.push(opt_r(*score));
            }
        }
        let ret = ret.join(",");
        cache::set_r(pool, &key, &cache::join_r(&items, b","), PRF_RANKING_CACHE_TTL, None).await?;
        let mut set = RANKING_STR_SET.lock().unwrap();
        if !set.contains(&key) {
            set.push(key);
        }
        Ok(ret)
    }

    /// `last_ranking` (only its cache effects matter: the value is never used).
    async fn last_ranking(&mut self, pool: &SqlitePool) -> anyhow::Result<i64> {
        let all_set = match self.rank_cache_get(pool, &self.rkey("all")).await? {
            Some(v) => pair_list(&v),
            None => self.get_dmg_ranking(pool, 0, 99, true).await?.ok_or_else(|| nil("count"))?,
        };
        if all_set.len() < RANKING_COUNT_NUM {
            Ok(0)
        } else {
            // `sort { a[:score] <=> b[:score] }` raises once a nil score meets a number.
            if all_set.iter().any(|x| x.1.is_none()) && all_set.iter().any(|x| x.1.is_some()) {
                anyhow::bail!("comparison of ProfoundInventory with ProfoundInventory failed");
            }
            Ok(all_set.iter().filter_map(|x| x.1).min().unwrap_or(0))
        }
    }

    /// `get_self_rank`.
    pub async fn get_self_rank(&mut self, pool: &SqlitePool) -> anyhow::Result<SelfRank> {
        self.refresh(pool).await?;
        let index = self.get_order_ranking_id(pool).await?.iter().position(|a| Some(*a) == self.avatar_id);
        self.last_ranking(pool).await?;
        match index {
            Some(i) if i < RANKING_COUNT_NUM => {
                self.get_arrow_set(pool).await?.ok_or_else(|| nil("[]"))?;
                Ok(SelfRank { rank: i as i64 + 1, score: self.score })
            }
            _ => Ok(SelfRank { rank: 0, score: self.score }),
        }
    }

    /// `get_treasure_rank(cache)`.
    pub async fn get_treasure_rank(&mut self, pool: &SqlitePool, cache_on: bool) -> anyhow::Result<TreasureRank> {
        let key = format!("profound_get_treasure_rank_{}", n(self.profound_id));
        if cache_on {
            if let Some(v) = cache::get_r(pool, &key).await? {
                let RVal::Hash(h) = v.inner() else { return Ok(vec![]) };
                return Ok(h
                    .iter()
                    .map(|(k, l)| {
                        let l = match l.inner() {
                            RVal::Array(a) => a.iter().map(|d| (n(r_i64(d.get("a_id"))), r_i64(d.get("score")))).collect(),
                            _ => vec![],
                        };
                        (n(r_i64(Some(k))), l)
                    })
                    .collect());
            }
        }
        self.init_ranking(pool, false).await?;
        self.all_cache_delete(pool, false).await?;
        let list = self.get_dmg_ranking(pool, 0, 0, true).await?.unwrap_or_default();
        let mut ret: TreasureRank = Vec::new();
        let mut rank = 1;
        for (_, data) in group_by_score(&list) {
            let count = data.len() as i64;
            ret.push((rank, data));
            rank += count;
        }
        // `{rank => [{a_id:, score:}]}`
        let v = RVal::Hash(
            ret.iter()
                .map(|(r, l)| {
                    let l = l.iter().map(|(a, sc)| RVal::Hash(vec![(RVal::sym("a_id"), RVal::int(*a)), (RVal::sym("score"), opt_r(*sc))])).collect();
                    (RVal::int(*r), RVal::Array(l))
                })
                .collect(),
        );
        cache::set_r(pool, &key, &v, 60 * 60 * 24, None).await?;
        Ok(ret)
    }

    /// `get_avatar_treasure_rank(cache)`: `[avatar_id, rank, damage]` in hash order.
    pub async fn get_avatar_treasure_rank(&mut self, pool: &SqlitePool, cache_on: bool) -> anyhow::Result<Vec<(i64, i64, Option<i64>)>> {
        let key = format!("profound_get_treasure_rank_{}_avatar_id", n(self.profound_id));
        if cache_on {
            if let Some(v) = cache::get_r(pool, &key).await? {
                let RVal::Hash(h) = v.inner() else { return Ok(vec![]) };
                return Ok(h.iter().map(|(k, d)| (n(r_i64(Some(k))), n(r_i64(d.get("rank"))), r_i64(d.get("damage")))).collect());
            }
        }
        self.init_ranking(pool, false).await?;
        self.all_cache_delete(pool, false).await?;
        let list = self.score_list(pool).await?;
        let mut ret: Vec<(i64, i64, Option<i64>)> = Vec::new();
        let mut rank = 1;
        for (_, data) in group_by_score(&list) {
            let count = data.len() as i64;
            for (a_id, score) in data {
                // `ret[d[:a_id]] = ...`: a repeated avatar keeps its first position.
                match ret.iter_mut().find(|x| x.0 == a_id) {
                    Some(x) => *x = (a_id, rank, score),
                    None => ret.push((a_id, rank, score)),
                }
            }
            rank += count;
        }
        // `{a_id => {rank:, damage:}}`
        let v = RVal::Hash(
            ret.iter()
                .map(|(a, r, d)| (RVal::int(*a), RVal::Hash(vec![(RVal::sym("rank"), RVal::int(*r)), (RVal::sym("damage"), opt_r(*d))])))
                .collect(),
        );
        cache::set_r(pool, &key, &v, 60 * 60 * 24, None).await?;
        Ok(ret)
    }
}

/// `data_list[l.score] << {...}`: inventories grouped by score, in first-seen order.
fn group_by_score(list: &[ScorePair]) -> Vec<(Option<i64>, Vec<ScorePair>)> {
    let mut out: Vec<(Option<i64>, Vec<ScorePair>)> = Vec::new();
    for (a_id, score) in list {
        match out.iter_mut().find(|(s, _)| s == score) {
            Some((_, l)) => l.push((*a_id, *score)),
            None => out.push((*score, vec![(*a_id, *score)])),
        }
    }
    out
}

/// `[{type:, param: [str]}]` (the strings are UTF-8 interpolations).
fn notice_r(p: &[(i64, Vec<String>)]) -> RVal {
    let st = |t: &String| RVal::Str(unlight_protocol::rawstr::decode(t.as_bytes()).into_owned(), crate::db::rmarshal::Enc::Utf8);
    RVal::Array(
        p.iter()
            .map(|(k, v)| RVal::Hash(vec![(RVal::sym("type"), RVal::int(*k)), (RVal::sym("param"), RVal::Array(v.iter().map(st).collect()))]))
            .collect(),
    )
}

fn notice_from(v: &RVal) -> Vec<(i64, Vec<String>)> {
    let RVal::Array(a) = v.inner() else { return vec![] };
    a.iter()
        .map(|e| {
            let kind = match e.get("type").map(RVal::inner) {
                Some(RVal::Int(i)) => num_traits::ToPrimitive::to_i64(i).unwrap_or(0),
                _ => 0,
            };
            let params = match e.get("param").map(RVal::inner) {
                Some(RVal::Array(p)) => p.iter().map(|s| cache::ruby_join(s, ",")).collect(),
                _ => vec![],
            };
            (kind, params)
        })
        .collect()
}

// ---------------------------------------------------------------------------
// ProfoundLog
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, FromRow)]
pub struct ProfoundLog {
    pub id: i64,
    pub profound_id: Option<i64>,
    pub avatar_id: Option<i64>,
    pub avatar_name: Option<String>,
    pub chara_no: Option<i64>,
    pub boss_name: Option<String>,
    pub damage: Option<i64>,
    pub atk_charactor: Option<i64>,
}

const LOG_COLS: &str = "id, profound_id, avatar_id, avatar_name, chara_no, boss_name, damage, atk_charactor";

/// `x += nil`
fn nil_coerced() -> anyhow::Error {
    anyhow::anyhow!("nil can't be coerced into Integer")
}

impl ProfoundLog {
    /// `ProfoundLog::set_damage(prf_id, a_id, a_name, c_no, dmg, b_name, atk_chara)`: the new log's id.
    #[allow(clippy::too_many_arguments)]
    pub async fn set_damage(
        pool: &SqlitePool,
        prf_id: i64,
        a_id: i64,
        a_name: Option<&str>,
        c_no: i64,
        dmg: i64,
        b_name: Option<&str>,
        atk_chara: Option<i64>,
    ) -> anyhow::Result<i64> {
        let (st_c, st_u) = crate::time::save_stamps();
        // The names' literals raise when they are not valid UTF-8.
        for n in [a_name, b_name].into_iter().flatten() {
            crate::db::utf8_literal_check(n)?;
        }
        let id = sqlx::query(
            "INSERT INTO profound_logs (profound_id, avatar_id, avatar_name, chara_no, boss_name, damage, atk_charactor, \
             created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(prf_id)
        .bind(a_id)
        .bind(a_name)
        .bind(c_no)
        .bind(b_name)
        .bind(dmg)
        .bind(atk_chara)
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?
        .last_insert_rowid();
        cache::set(pool, &format!("prf_log_nowdmg_{a_id}_{prf_id}"), &json!(id), NOW_DMG_CHECKED_LAST_ID_CACHE_TIME).await?;
        cache::delete(pool, &format!("prf_log_chara_ranking_{prf_id}")).await?;
        Ok(id)
    }

    async fn after(pool: &SqlitePool, prf_id: i64, last_id: i64) -> sqlx::Result<Vec<Self>> {
        sqlx::query_as(&format!("SELECT {LOG_COLS} FROM profound_logs WHERE profound_id = ? AND id > ? ORDER BY id"))
            .bind(prf_id)
            .bind(last_id)
            .fetch_all(pool)
            .await
    }

    /// `ProfoundLog::get_start_boss_damage(prf_id)`: `[dmg, id]`.
    pub async fn get_start_boss_damage(pool: &SqlitePool, prf_id: i64) -> anyhow::Result<([i64; 3], i64)> {
        let mut dmg = [0i64; 3];
        let mut id = 0;
        let list: Vec<Self> =
            sqlx::query_as(&format!("SELECT {LOG_COLS} FROM profound_logs WHERE profound_id = ? ORDER BY id"))
                .bind(prf_id)
                .fetch_all(pool)
                .await?;
        for log in list {
            // `dmg[log.chara_no] += log.damage`
            let Some(chara_no) = log.chara_no else { anyhow::bail!("no implicit conversion from nil to integer") };
            let no = crate::db::live_avatar::ruby_index(3, chara_no).ok_or_else(|| nil("+"))?;
            let d = log.damage.ok_or_else(nil_coerced)?;
            if log.avatar_id != Some(0) {
                dmg[no] += d;
            } else {
                dmg[no] -= d;
            }
            id = log.id;
        }
        Ok((dmg, id))
    }

    /// `ProfoundLog::get_all_damage(prf_id)`.
    pub async fn get_all_damage(pool: &SqlitePool, prf_id: i64) -> sqlx::Result<i64> {
        let (dmg,): (Option<i64>,) =
            sqlx::query_as("SELECT sum(damage) FROM profound_logs WHERE profound_id = ? AND avatar_id > 0")
                .bind(prf_id)
                .fetch_one(pool)
                .await?;
        let (heal,): (Option<i64>,) =
            sqlx::query_as("SELECT sum(damage) FROM profound_logs WHERE profound_id = ? AND avatar_id = 0")
                .bind(prf_id)
                .fetch_one(pool)
                .await?;
        Ok(n(dmg) - n(heal))
    }

    /// `ProfoundLog::get_now_damage(a_id, prf_id, view_start_dmg, now_dmg)`:
    /// `[damage, log_data]` (every entry's `:name_view` is true).
    pub async fn get_now_damage(pool: &SqlitePool, a_id: i64, prf_id: i64, now_dmg: i64) -> anyhow::Result<(i64, Vec<Self>)> {
        let (d, logs) = Self::get_now_damage_nil(pool, a_id, Some(prf_id), Some(now_dmg)).await?;
        Ok((d.unwrap_or(0), logs))
    }

    /// `get_now_damage` with the nil arguments a short command leaves: a nil
    /// `prf_id` filters `profound_id IS NULL`, a nil `now_dmg` keeps the cached
    /// last id and makes the damage nil (`nil + x` raises at the first log).
    pub async fn get_now_damage_nil(
        pool: &SqlitePool,
        a_id: i64,
        prf_id: Option<i64>,
        now_dmg: Option<i64>,
    ) -> anyhow::Result<(Option<i64>, Vec<Self>)> {
        let key = format!("prf_log_nowdmg_{a_id}_{}", prf_id.map_or(String::new(), |p| p.to_string()));
        let mut last_id = cache::get(pool, &key).await?.and_then(|v| v.as_i64()).unwrap_or(0);
        if now_dmg == Some(0) {
            last_id = 0;
        }
        let mut damage = if last_id == 0 { Some(0) } else { now_dmg };
        let mut log_set = damage == now_dmg;
        let mut log_data = Vec::new();
        let list: Vec<Self> =
            sqlx::query_as(&format!("SELECT {LOG_COLS} FROM profound_logs WHERE profound_id IS ? AND id > ? ORDER BY id"))
                .bind(prf_id)
                .bind(last_id)
                .fetch_all(pool)
                .await?;
        for log in list {
            if damage == now_dmg {
                log_set = true;
            }
            let Some(cur) = damage else { anyhow::bail!("undefined method `+' for nil:NilClass") };
            let d = log.damage.ok_or_else(nil_coerced)?;
            damage = Some(if log.avatar_id != Some(0) { cur + d } else { cur - d });
            if log.id > last_id && log_set && log.avatar_id != Some(a_id) {
                last_id = log.id;
                log_data.push(log);
            }
        }
        cache::set(pool, &key, &json!(last_id), NOW_DMG_CHECKED_LAST_ID_CACHE_TIME).await?;
        Ok((damage, log_data))
    }

    /// `ProfoundLog::get_profound_damage_log(prf_id, a_id, p_log_id)`.
    pub async fn get_profound_damage_log(pool: &SqlitePool, prf_id: i64, a_id: i64, p_log_id: i64) -> sqlx::Result<Vec<Self>> {
        sqlx::query_as(&format!(
            "SELECT {LOG_COLS} FROM profound_logs WHERE profound_id = ? AND id > ? AND avatar_id != ? ORDER BY id"
        ))
        .bind(prf_id)
        .bind(p_log_id)
        .bind(a_id)
        .fetch_all(pool)
        .await
    }

    /// `ProfoundLog::get_chara_ranking_no_set(prf_id, rank_limit)`.
    pub async fn get_chara_ranking_no_set(pool: &SqlitePool, prf_id: i64, rank_limit: i64) -> anyhow::Result<Vec<Option<i64>>> {
        let key = format!("prf_log_chara_ranking_{prf_id}");
        if let Some(v) = cache::get(pool, &key).await? {
            // the cached ProfoundLog objects' `atk_charactor`
            return Ok(v.as_array().map(|a| a.iter().map(|o| o["atk_charactor"].as_i64()).collect()).unwrap_or_default());
        }
        // Sequel's `limit(n)` raises for n < 1.
        if rank_limit < 1 {
            anyhow::bail!("Limits must be greater than or equal to 1");
        }
        let rows = sqlx::query(
            "SELECT atk_charactor, sum(damage) AS sum_damage FROM profound_logs WHERE profound_id = ? AND avatar_id > 0 \
             GROUP BY atk_charactor ORDER BY sum_damage DESC LIMIT ?",
        )
        .bind(prf_id)
        .bind(rank_limit)
        .fetch_all(pool)
        .await?;
        // the ProfoundLog objects (`@values` {atk_charactor:, sum_damage:}) are cached
        let objs = crate::db::model_cache::objs(pool, "Unlight::ProfoundLog", "profound_logs", &rows).await?;
        let ret: Vec<Option<i64>> = objs.iter().map(|o| r_i64(o.ivar_value("atk_charactor"))).collect();
        cache::set_r(pool, &key, &RVal::Array(objs), NOW_DMG_CHECKED_LAST_ID_CACHE_TIME, None).await?;
        Ok(ret)
    }
}

// ---------------------------------------------------------------------------
// ProfoundComment
// ---------------------------------------------------------------------------

/// `{:id, :a_id, :comment, :a_name}`.
#[derive(Debug, Clone)]
pub struct Comment {
    pub id: i64,
    pub a_id: Option<i64>,
    pub comment: Option<String>,
    pub a_name: Option<String>,
}

/// `[{id:, a_id:, comment:, a_name:}]` (the database's UTF-8 strings).
fn comments_r(l: &[Comment]) -> RVal {
    let st = |v: &Option<String>| v.as_ref().map_or(RVal::Nil, |t| RVal::Str(unlight_protocol::rawstr::decode(t.as_bytes()).into_owned(), crate::db::rmarshal::Enc::Utf8));
    RVal::Array(
        l.iter()
            .map(|c| {
                RVal::Hash(vec![
                    (RVal::sym("id"), RVal::int(c.id)),
                    (RVal::sym("a_id"), opt_r(c.a_id)),
                    (RVal::sym("comment"), st(&c.comment)),
                    (RVal::sym("a_name"), st(&c.a_name)),
                ])
            })
            .collect(),
    )
}

fn comments_from(v: &RVal) -> Vec<Comment> {
    let RVal::Array(a) = v.inner() else { return vec![] };
    let st = |x: Option<&RVal>| match x.map(RVal::inner) {
        Some(RVal::Nil) | None => None,
        Some(x) => Some(cache::ruby_join(x, ",")),
    };
    a.iter()
        .map(|e| Comment { id: n(r_i64(e.get("id"))), a_id: r_i64(e.get("a_id")), comment: st(e.get("comment")), a_name: st(e.get("a_name")) })
        .collect()
}

/// `ProfoundComment::set_comment(prf_id, a_id, a_name, comment)`.
pub async fn set_comment(pool: &SqlitePool, prf_id: Option<i64>, a_id: i64, a_name: Option<&str>, comment: &str) -> anyhow::Result<()> {
    // Sequel writes the values into the INSERT as literals: SQLite stops at a NUL.
    crate::db::sql_literal_check(comment)?;
    if let Some(n) = a_name {
        crate::db::sql_literal_check(n)?;
    }
    let (st_c, st_u) = crate::time::save_stamps();
    let id = sqlx::query(
        "INSERT INTO profound_comments (profound_id, avatar_id, name, comment, created_at, updated_at) VALUES (?, ?, CAST(? AS TEXT), CAST(? AS TEXT), ?, ?)",
    )
    .bind(prf_id)
    .bind(a_id)
    .bind(a_name.map(crate::db::raw))
    .bind(crate::db::raw(comment))
    .bind(&st_c)
    .bind(&st_u)
    .execute(pool)
    .await?
    .last_insert_rowid();
    let key = format!("prf_comment_{}", prf_id.map_or(String::new(), |p| p.to_string()));
    if let Some(v) = cache::get_r(pool, &key).await? {
        let mut list = comments_from(&v);
        list.push(Comment { id, a_id: Some(a_id), comment: Some(comment.to_string()), a_name: a_name.map(String::from) });
        cache::set_r(pool, &key, &comments_r(&list), COMMENT_CACHE_TIME, None).await?;
    }
    Ok(())
}

/// `ProfoundComment::get_comment(prf_id, last_id)`: `[ret, last_id]`.
/// A nil `prf_id` reads `profound_id IS NULL`; a nil `last_id` raises at the
/// first comparison (`Integer > nil`).
pub async fn get_comment(pool: &SqlitePool, prf_id: Option<i64>, last_id: Option<i64>) -> anyhow::Result<(Vec<Comment>, Option<i64>)> {
    let mut last_id = last_id;
    let key = format!("prf_comment_{}", prf_id.map_or(String::new(), |p| p.to_string()));
    let list = match cache::get_r(pool, &key).await? {
        Some(v) => comments_from(&v),
        None => {
            let st = time::format(time::now() - chrono::Duration::seconds(60 * 5));
            let rows: Vec<(i64, Option<i64>, crate::db::RawText, crate::db::RawText)> = sqlx::query_as(
                "SELECT id, avatar_id, comment, name FROM profound_comments WHERE profound_id IS ? AND created_at > ? \
                 ORDER BY id LIMIT 100",
            )
            .bind(prf_id)
            .bind(st)
            .fetch_all(pool)
            .await?;
            rows.into_iter().map(|(id, a_id, comment, a_name)| Comment { id, a_id, comment: comment.0, a_name: a_name.0 }).collect()
        }
    };
    let mut ret = Vec::new();
    for pc in &list {
        let Some(l) = last_id else { anyhow::bail!("comparison of Integer with nil failed") };
        if pc.id > l {
            last_id = Some(pc.id);
            ret.push(pc.clone());
        }
    }
    if !list.is_empty() {
        cache::set_r(pool, &key, &comments_r(&list), COMMENT_CACHE_TIME, None).await?;
    }
    Ok((ret, last_id))
}

#[cfg(test)]
mod tests {
    /// The level 1 list of the master data: Ruby's
    /// `Marshal.dump(ProfoundTreasureData::get_level_treasure_list(1))`
    /// (2.7.8) links the `set_data` Hash a rank range shares.
    #[tokio::test]
    async fn the_treasure_list_dump_is_ruby_s() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
        sqlx::raw_sql(
            "CREATE TABLE profound_treasure_datas (level INTEGER, prf_trs_type INTEGER, rank_min INTEGER, rank_max INTEGER, \
             treasure_type INTEGER, treasure_id INTEGER, value INTEGER, slot_type INTEGER); \
             INSERT INTO profound_treasure_datas VALUES (1,0,1,3,1,6,1,0),(1,0,1,3,1,26,1,0),(1,0,1,3,1,36,1,0),(1,0,4,30,1,16,1,0),\
             (1,1,0,0,1,10011,3,0),(1,3,0,0,3,9,1,0);",
        )
        .execute(&pool)
        .await
        .unwrap();
        let l = super::ProfoundData::level_treasure_list_db(&pool, Some(1)).await.unwrap();
        let ruby = "04085b097b2369065b087b093a097479706569063a076964690b3a086e756d69063a0d7363745f7479706569007b093b0069063b06691f3b0769063b0869007b093b0069063b0669293b0769063b08690069075b0840084009400a69085b0840084009400a69095b067b093b0069063b0669153b0769063b086900690a5b06400e690b5b06400e690c5b06400e690d5b06400e690e5b06400e690f5b06400e69105b06400e69115b06400e69125b06400e69135b06400e69145b06400e69155b06400e69165b06400e69175b06400e69185b06400e69195b06400e691a5b06400e691b5b06400e691c5b06400e691d5b06400e691e5b06400e691f5b06400e69205b06400e69215b06400e69225b06400e69235b06400e5b067b093b0069083b06690e3b0769063b0869005b067b093b0069063b0669021b273b0769083b0869005b00";
        let got: String = crate::db::rmarshal::dump(&l.to_r()).iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(got, ruby);
    }

    use super::*;

    #[test]
    fn raid_discovery_counts_ttl_from_clock_read_after_hash() {
        let hash_at = time::parse("2023-11-14 22:13:20").unwrap().to_naive().unwrap();
        let deadline_base = time::parse("2023-11-14 22:13:21").unwrap().to_naive().unwrap();
        let mut clock = [hash_at, deadline_base].into_iter();
        let (_, close_at) = Profound::hash_and_deadline(6.0 * 60.0 * 60.0, || clock.next().unwrap());
        assert_eq!(close_at, time::parse("2023-11-15 04:13:21").unwrap().to_naive().unwrap());
        assert_eq!(clock.next(), None);
    }
}
