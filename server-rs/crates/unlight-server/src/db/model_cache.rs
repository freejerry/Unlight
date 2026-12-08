//! Sequel's `plugin :caching, CACHE, :ignore_exceptions=>true` on 46 models
//! (sequel-4.49.0/lib/sequel/plugins/caching.rb).
//!
//! `Model[pk]`, `Model.with_pk(pk)` and the `many_to_one` associations that
//! load by primary key go through `primary_key_lookup`: a cache get of
//! "Unlight::Model:pk"; on a miss the row from the database, which, when there
//! is one, is set in the cache for the model's ttl (3600 s, 1200 s for
//! CharaCardStory and TotalCharaVoteRanking). The cached row is the whole row
//! as loaded, so a later read gets those values until the entry expires or an
//! instance save or delete of that record deletes the key. Dataset updates,
//! inserts and deletes do not touch the cache.
//!
//! With `ignore_exceptions` (every model but MatchLog) a failed get reads as a
//! miss and a failed delete is dropped. `set` is never guarded: with the
//! memcached server unavailable, a lookup that finds a row fails.
//!
//! The row is kept as a JSON object of `SELECT *`, each column as SQLite
//! stores it (integer, real, text or null), and read back with [`Row::get`].

use serde::de::DeserializeOwned;
use serde_json::{Map, Value};
use sqlx::{Column, Row as _, SqlitePool, TypeInfo, ValueRef};

use super::cache;

/// A model with `plugin :caching`.
pub struct Model {
    /// The Ruby class name (`cache_key_prefix`).
    pub name: &'static str,
    pub table: &'static str,
    pub ttl: i64,
    pub ignore_exceptions: bool,
}

macro_rules! models {
    ($($c:ident $name:literal $table:literal $ttl:literal $ign:literal;)*) => {
        $(pub const $c: Model = Model { name: concat!("Unlight::", $name), table: $table, ttl: $ttl, ignore_exceptions: $ign };)*
        /// Every cached model, by table.
        pub const ALL: &[&Model] = &[$(&$c),*];
    };
}

models! {
    LOT_LOG "LotLog" "lot_logs" 3600 true;
    DIALOGUE "Dialogue" "dialogues" 3600 true;
    WEEKLY_QUEST_RANKING "WeeklyQuestRanking" "weekly_quest_rankings" 3600 true;
    REAL_MONEY_ITEM "RealMoneyItem" "real_money_items" 3600 true;
    EVENT_SERIAL "EventSerial" "event_serials" 3600 true;
    AVATAR_PART "AvatarPart" "avatar_parts" 3600 true;
    QUEST_LOG "QuestLog" "quest_logs" 3600 true;
    REISSUE_REQUEST "ReissueRequest" "reissue_requests" 3600 true;
    SHOP "Shop" "shops" 3600 true;
    PASSIVE_SKILL "PassiveSkill" "passive_skills" 3600 true;
    EVENT_CARD "EventCard" "event_cards" 3600 true;
    AVATAR_NOTICE "AvatarNotice" "avatar_notices" 3600 true;
    REWARD_DATA "RewardData" "reward_datas" 3600 true;
    MATCH_LOG "MatchLog" "match_logs" 3600 false;
    CHARACTOR "Charactor" "charactors" 3600 true;
    CHARA_RECORD "CharaRecord" "chara_records" 3600 true;
    TOTAL_CHARA_VOTE_RANKING "TotalCharaVoteRanking" "total_chara_vote_rankings" 1200 true;
    AVATAR_APOLOGY "AvatarApology" "avatar_apologies" 3600 true;
    SCENARIO "Scenario" "scenarios" 3600 true;
    TOTAL_DUEL_RANKING "TotalDuelRanking" "total_duel_rankings" 3600 true;
    INFECTION_COLLABO_SERIAL "InfectionCollaboSerial" "infection_collabo_serials" 3600 true;
    QUEST "Quest" "quests" 3600 true;
    WEAPON_CARD "WeaponCard" "weapon_cards" 3600 true;
    PASSIVE_SKILL_INVENTORY "PassiveSkillInventory" "passive_skill_inventories" 3600 true;
    WEEKLY_DUEL_RANKING "WeeklyDuelRanking" "weekly_duel_rankings" 3600 true;
    ESTIMATION_RANKING "EstimationRanking" "estimation_rankings" 3600 true;
    TREASURE_DATA "TreasureData" "treasure_datas" 3600 true;
    TOTAL_EVENT_RANKING "TotalEventRanking" "total_event_rankings" 3600 true;
    QUEST_MAP "QuestMap" "quest_maps" 3600 true;
    CPU_ROOM_DATA "CpuRoomData" "cpu_room_datas" 3600 true;
    PROFOUND_DATA "ProfoundData" "profound_datas" 3600 true;
    COMBINE_CASE "CombineCase" "combine_cases" 3600 true;
    ACHIEVEMENT "Achievement" "achievements" 3600 true;
    CHARA_CARD_STORY "CharaCardStory" "chara_card_stories" 1200 true;
    CHARA_CARD_REQUIREMENT "CharaCardRequirement" "chara_card_requirements" 3600 true;
    QUEST_LAND "QuestLand" "quest_lands" 3600 true;
    CHARA_CARD "CharaCard" "chara_cards" 3600 true;
    FEAT_INVENTORY "FeatInventory" "feat_inventories" 3600 true;
    QUEST_CLEAR_LOG "QuestClearLog" "quest_clear_logs" 3600 true;
    TOTAL_QUEST_RANKING "TotalQuestRanking" "total_quest_rankings" 3600 true;
    ACTION_CARD "ActionCard" "action_cards" 3600 true;
    CPU_CARD_DATA "CpuCardData" "cpu_card_datas" 3600 true;
    AVATAR_ITEM "AvatarItem" "avatar_items" 3600 true;
    EQUIP_CARD "EquipCard" "equip_cards" 3600 true;
    FEAT "Feat" "feats" 3600 true;
    CLEAR_CODE "ClearCode" "clear_codes" 3600 true;
}

/// The cached model of a table, if it has one.
pub fn by_table(table: &str) -> Option<&'static Model> {
    ALL.iter().copied().find(|m| m.table == table)
}

/// A row as the cache keeps it.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Row(pub Map<String, Value>);

impl Row {
    /// A column, decoded as a SQLite read of that type would be: an integer
    /// column read as a string, or a text read as a number, fails.
    pub fn get<T: DeserializeOwned>(&self, col: &str) -> anyhow::Result<T> {
        let v = self.0.get(col).ok_or_else(|| anyhow::anyhow!("no column {col}"))?;
        serde_json::from_value(v.clone()).map_err(|e| anyhow::anyhow!("column {col}: {e}"))
    }

    /// `get`, for columns the schema always has.
    pub fn i64(&self, col: &str) -> anyhow::Result<i64> {
        self.get(col)
    }

    pub fn opt_i64(&self, col: &str) -> anyhow::Result<Option<i64>> {
        self.get(col)
    }

    pub fn opt_str(&self, col: &str) -> anyhow::Result<Option<String>> {
        self.get(col)
    }

    /// Several columns as a tuple (decoded like `get`).
    pub fn tuple<T: DeserializeOwned>(&self, cols: &[&str]) -> anyhow::Result<T> {
        let v = Value::Array(cols.iter().map(|c| self.value(c).clone()).collect());
        serde_json::from_value(v).map_err(|e| anyhow::anyhow!("columns {cols:?}: {e}"))
    }

    /// The raw value (Null when the column is missing).
    pub fn value(&self, col: &str) -> &Value {
        self.0.get(col).unwrap_or(&Value::Null)
    }
}

/// `cache_key(pk)`.
pub fn key(m: &Model, pk: &str) -> String {
    format!("{}:{pk}", m.name)
}

/// `cache_op(meth, ck)`: with `ignore_exceptions`, a failure is nil.
async fn op_get(pool: &SqlitePool, m: &Model, k: &str) -> anyhow::Result<Option<Value>> {
    match cache::get(pool, k).await {
        Err(_) if m.ignore_exceptions => Ok(None),
        r => r,
    }
}

/// The row with this id, as `fast_pk_lookup_sql` reads it.
async fn select(pool: &SqlitePool, m: &Model, pk: &str) -> anyhow::Result<Option<Row>> {
    // `literal_append(sql, pk)`: an Integer is a number, a String a quoted
    // string, which SQLite turns back into the integer for an integer column.
    let sql = format!("SELECT * FROM {} WHERE id = ? LIMIT 1", m.table);
    let q = sqlx::query(&sql);
    let q = match pk.parse::<i64>() {
        Ok(n) if n.to_string() == pk => q.bind(n),
        _ => q.bind(pk.to_string()),
    };
    let Some(r) = q.fetch_optional(pool).await? else { return Ok(None) };
    Ok(Some(to_row(&r)?))
}

/// A fetched row as the cache keeps it.
pub fn to_row(r: &sqlx::sqlite::SqliteRow) -> anyhow::Result<Row> {
    let mut map = Map::new();
    for (i, c) in r.columns().iter().enumerate() {
        let raw = r.try_get_raw(i)?;
        // the adapter converts a declared datetime column (and fails the load
        // on one it cannot read); an Integer or Float becomes the time's text
        if !raw.is_null() && c.type_info().name() == "DATETIME" {
            let t = r.try_get::<crate::db::DbTime, _>(i)?;
            if raw.type_info().name() != "TEXT" {
                map.insert(c.name().to_string(), Value::from(t.0));
                continue;
            }
        }
        let v = if raw.is_null() {
            Value::Null
        } else {
            match raw.type_info().name() {
                "INTEGER" => Value::from(r.try_get_unchecked::<i64, _>(i)?),
                "REAL" => serde_json::Number::from_f64(r.try_get_unchecked::<f64, _>(i)?).map_or(Value::Null, Value::Number),
                // Ruby's adapter returns the stored bytes as they are; bytes that are
                // not UTF-8 keep their raw form (`rawstr`).
                _ => Value::from(r.try_get_unchecked::<crate::db::RawText, _>(i)?.0.unwrap_or_default()),
            }
        };
        map.insert(c.name().to_string(), v);
    }
    Ok(Row(map))
}

/// Every row of a query (`Model.all`, a dataset), uncached.
pub async fn select_rows(pool: &SqlitePool, sql: &str) -> anyhow::Result<Vec<Row>> {
    sqlx::query(sql).fetch_all(pool).await?.iter().map(to_row).collect()
}

/// `Model[pk]` (and `with_pk`, and a `many_to_one` load) by its text: the key
/// is `"#{self}:#{pk}"`, so `CharaCard["5"]` and `CharaCard[5]` share one entry.
pub async fn lookup_str(pool: &SqlitePool, m: &Model, pk: &str) -> anyhow::Result<Option<Row>> {
    let k = key(m, pk);
    if let Some(v) = op_get(pool, m, &k).await? {
        if let Value::Object(map) = v {
            return Ok(Some(Row(map)));
        }
    }
    let Some(row) = select(pool, m, pk).await? else { return Ok(None) };
    cache::set(pool, &k, &Value::Object(row.0.clone()), m.ttl).await?;
    Ok(Some(row))
}

/// `Model[pk]` for an Integer pk.
pub async fn lookup(pool: &SqlitePool, m: &Model, pk: i64) -> anyhow::Result<Option<Row>> {
    lookup_str(pool, m, &pk.to_string()).await
}

/// `Model[pk]` for a pk that may be nil: nil reads nothing.
pub async fn lookup_opt(pool: &SqlitePool, m: &Model, pk: Option<i64>) -> anyhow::Result<Option<Row>> {
    match pk {
        Some(pk) => lookup(pool, m, pk).await,
        None => Ok(None),
    }
}

/// `Model[pk]` read as a tuple of columns, like a
/// `SELECT cols FROM table WHERE id = ?` with `query_as`.
pub async fn cols<T: DeserializeOwned>(pool: &SqlitePool, m: &Model, pk: i64, cols: &[&str]) -> anyhow::Result<Option<T>> {
    match lookup(pool, m, pk).await? {
        Some(r) => Ok(Some(r.tuple(cols)?)),
        None => Ok(None),
    }
}

/// `Model[pk].col`, None for a missing row.
pub async fn col<T: DeserializeOwned>(pool: &SqlitePool, m: &Model, pk: i64, col: &str) -> anyhow::Result<Option<T>> {
    match lookup(pool, m, pk).await? {
        Some(r) => Ok(Some(r.get(col)?)),
        None => Ok(None),
    }
}

/// The instance `cache_delete` of `before_update` and `delete`: an instance
/// save of an existing record, or its delete/destroy.
pub async fn delete(pool: &SqlitePool, m: &Model, pk: i64) -> anyhow::Result<()> {
    match cache::delete(pool, &key(m, &pk.to_string())).await {
        Err(_) if m.ignore_exceptions => Ok(()),
        r => r,
    }
}

/// `delete` for a table that may have the plugin (instance saves written by
/// table name).
pub async fn delete_table(pool: &SqlitePool, table: &str, pk: i64) -> anyhow::Result<()> {
    match by_table(table) {
        Some(m) => delete(pool, m, pk).await,
        None => Ok(()),
    }
}
