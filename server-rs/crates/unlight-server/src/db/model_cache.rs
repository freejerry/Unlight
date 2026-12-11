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
//! The cache holds what Sequel stores: the model instance (`o:Unlight::X`
//! with its `@values`, typed by the sqlite adapter's conversion procs), so
//! Ruby servers sharing the memcached read it. Callers get the row as a
//! JSON object (booleans as 0/1, times as text, like the database's
//! integer booleans and datetime text) and read it with [`Row::get`].

use std::collections::HashMap;

use serde::de::DeserializeOwned;
use serde_json::{Map, Value};
use crate::db::sql::DbPool;

use super::cache;
use super::rmarshal::{self, RVal};
use num_traits::{FromPrimitive, ToPrimitive, Zero};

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
async fn op_get(pool: &DbPool, m: &Model, k: &str) -> anyhow::Result<Option<RVal>> {
    match cache::get_r(pool, k).await {
        Err(_) if m.ignore_exceptions => Ok(None),
        r => r,
    }
}

/// The model instance with this id, as `fast_pk_lookup_sql` loads it.
async fn select(pool: &DbPool, m: &Model, pk: &str) -> anyhow::Result<Option<RVal>> {
    // `literal_append(sql, pk)`: an Integer is a number, a String a quoted
    // string, which SQLite turns back into the integer for an integer column.
    let sql = format!("SELECT * FROM {} WHERE id = ? LIMIT 1", m.table);
    let q = crate::db::sql::query(&sql);
    let q = match pk.parse::<i64>() {
        Ok(n) if n.to_string() == pk => q.bind(n),
        _ => q.bind(pk.to_string()),
    };
    let Some(r) = q.fetch_optional(pool).await? else { return Ok(None) };
    Ok(objs(pool, m.name, m.table, std::slice::from_ref(&r)).await?.pop())
}

/// The model instances (`class`) Sequel loads from `rows` of `table`: each
/// an object whose only ivar is `@values`, the columns in their order,
/// typed by the sqlite adapter's conversion procs.
pub async fn objs(pool: &DbPool, class: &str, table: &str, rows: &[crate::db::sql::Row]) -> anyhow::Result<Vec<RVal>> {
    let decls = if rows.is_empty() { Default::default() } else { decl_types(pool, table).await? };
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        // the adapter fails the load on a datetime it cannot read
        to_row(r)?;
        let mut vals = Vec::new();
        for (i, c) in r.column_names().iter().enumerate() {
            let decl = decls.get(c.as_str()).map(String::as_str).unwrap_or("");
            vals.push((RVal::sym(c.as_str()), sequel_value(r, i, decl)?));
        }
        out.push(RVal::Obj(class.to_string(), vec![("@values".into(), RVal::Hash(vals))]));
    }
    Ok(out)
}

/// `CACHE.set(key, obj)` of the model instance `class` with this id (the
/// row as loaded now; nothing is stored when it is gone).
pub async fn set_obj(pool: &DbPool, key: &str, class: &str, table: &str, id: i64, ttl: i64) -> anyhow::Result<()> {
    let r = crate::db::sql::query(&format!("SELECT * FROM {table} WHERE id = ? LIMIT 1")).bind(id).fetch_optional(pool).await?;
    if let Some(r) = r {
        let o = objs(pool, class, table, std::slice::from_ref(&r)).await?.pop().unwrap_or(RVal::Nil);
        cache::set_r(pool, key, &o, ttl).await?;
    }
    Ok(())
}

/// A model instance made by `Model.create` and then `save`d again, as
/// Sequel 4.49 leaves its ivars: the refreshed `row`, with the columns the
/// later save set in memory (`set`) replaced.
pub async fn saved_obj(pool: &DbPool, class: &str, table: &str, row: &crate::db::sql::Row, set: &[(&str, RVal)]) -> anyhow::Result<RVal> {
    let o = objs(pool, class, table, std::slice::from_ref(row)).await?.pop().unwrap_or(RVal::Nil);
    let RVal::Obj(_, mut iv) = o else { return Ok(o) };
    if let Some((_, RVal::Hash(h))) = iv.first_mut() {
        for (k, x) in h.iter_mut() {
            if let Some((_, v)) = set.iter().find(|(c, _)| matches!(k, RVal::Sym(s) if s == c)) {
                *x = v.clone();
            }
        }
    }
    iv.extend([
        ("@new".into(), RVal::False),
        ("@modified".into(), RVal::False),
        ("@strict_param_setting".into(), RVal::True),
        ("@typecast_on_assignment".into(), RVal::True),
        ("@raise_on_typecast_failure".into(), RVal::False),
        ("@changed_columns".into(), RVal::Array(vec![])),
        ("@raise_on_save_failure".into(), RVal::True),
        ("@errors".into(), RVal::UClass("Sequel::Model::Errors".into(), Box::new(RVal::Hash(vec![])))),
        ("@use_transactions".into(), RVal::True),
        ("@use_after_commit_rollback".into(), RVal::Nil),
        ("@this".into(), RVal::Nil),
        ("@was_new".into(), RVal::Nil),
        ("@columns_updated".into(), RVal::Nil),
        ("@require_modification".into(), RVal::True),
    ]);
    Ok(RVal::Obj(class.to_string(), iv))
}

/// A loaded model instance after a `save_changes` that wrote, as Sequel 4.49
/// leaves its ivars (the loaded `@associations` back-reference is not kept).
pub fn loaded_saved(o: RVal) -> RVal {
    let RVal::Obj(class, mut iv) = o else { return o };
    iv.extend([
        ("@typecast_on_assignment".into(), RVal::True),
        ("@raise_on_typecast_failure".into(), RVal::False),
        ("@new".into(), RVal::False),
        ("@changed_columns".into(), RVal::Array(vec![])),
        ("@raise_on_save_failure".into(), RVal::True),
        ("@errors".into(), RVal::UClass("Sequel::Model::Errors".into(), Box::new(RVal::Hash(vec![])))),
        ("@use_transactions".into(), RVal::True),
        ("@use_after_commit_rollback".into(), RVal::Nil),
        ("@columns_updated".into(), RVal::Nil),
        ("@this".into(), RVal::Nil),
        ("@require_modification".into(), RVal::True),
        ("@modified".into(), RVal::False),
    ]);
    RVal::Obj(class, iv)
}

/// `@values[col] = v` of a model instance.
pub fn set_value(o: &mut RVal, col: &str, v: RVal) {
    if let RVal::Obj(_, iv) = o {
        if let Some((_, RVal::Hash(h))) = iv.iter_mut().find(|(k, _)| k == "@values") {
            if let Some((_, x)) = h.iter_mut().find(|(k, _)| matches!(k, RVal::Sym(s) if s == col)) {
                *x = v;
            }
        }
    }
}

/// The id of a cached model instance (`CACHE.get(key).id`).
pub async fn cached_id(pool: &DbPool, key: &str) -> anyhow::Result<Option<i64>> {
    Ok(cache::get_r(pool, key).await?.and_then(|v| match v.ivar_value("id").map(RVal::inner) {
        Some(RVal::Int(n)) => n.to_i64(),
        _ => None,
    }))
}

/// The rows of an Array of cached model instances (None when the value is
/// not one).
pub fn rows_of(v: &RVal) -> Option<Vec<Row>> {
    match v.inner() {
        RVal::Array(a) => a.iter().map(row_of).collect(),
        _ => None,
    }
}

/// The declared column types of `table` (`PRAGMA table_info`).
async fn decl_types(pool: &DbPool, table: &str) -> anyhow::Result<std::collections::HashMap<String, String>> {
    let rows = pool.columns_cached(table).await?;
    Ok(rows.iter().cloned().collect())
}

/// One column as the sqlite adapter's `fetch_rows` hands it over: the
/// conversion proc of the declared type's base name, on a non-nil value.
fn sequel_value(r: &crate::db::sql::Row, i: usize, decl: &str) -> anyhow::Result<RVal> {
    let raw = r.raw(i)?;
    if raw.is_null() {
        return Ok(RVal::Nil);
    }
    let storage = raw.type_name().to_string();
    let base = decl.split('(').next().unwrap_or("").to_ascii_lowercase();
    let text = || -> anyhow::Result<Vec<u8>> { Ok(r.try_get_unchecked::<Vec<u8>, usize>(i)?) };
    // what the sqlite3 gem returns
    let plain = || -> anyhow::Result<RVal> {
        Ok(match storage.as_str() {
            "INTEGER" => RVal::int(r.try_get_unchecked::<i64, usize>(i)?),
            "REAL" => RVal::Float(r.try_get_unchecked::<f64, usize>(i)?),
            "BLOB" => RVal::Str(text()?, rmarshal::Enc::Binary),
            _ => RVal::Str(text()?, rmarshal::Enc::Utf8),
        })
    };
    Ok(match base.as_str() {
        "bit" | "bool" | "boolean" => RVal::bool(match plain()? {
            RVal::Int(n) => !n.is_zero(),
            RVal::Float(f) => f != 0.0,
            RVal::Str(b, _) => {
                let l = String::from_utf8_lossy(&b).to_lowercase();
                !["0", "false", "f", "no", "n"].contains(&l.as_str())
            }
            _ => true,
        }),
        "integer" | "smallint" | "mediumint" | "int" | "bigint" => match plain()? {
            RVal::Float(f) => RVal::Int(num_bigint::BigInt::from_f64(f.trunc()).ok_or_else(|| anyhow::anyhow!("FloatDomainError"))?),
            RVal::Str(b, _) => RVal::Int(crate::db::achievement::ruby_to_big(&b)),
            v => v,
        },
        "float" | "double" | "real" | "dec" | "fixed" | "double precision" => match plain()? {
            RVal::Int(n) => RVal::Float(n.to_f64().unwrap_or(0.0)),
            RVal::Str(b, _) => RVal::Float(crate::db::achievement::ruby_to_f(&String::from_utf8_lossy(&b))),
            v => v,
        },
        "datetime" | "timestamp" => {
            let t = r.try_get::<crate::db::DbTime, usize>(i)?.0.and_then(|t| crate::time::parse_wide(&t));
            t.map_or(RVal::Nil, RVal::Time)
        }
        _ => plain()?,
    })
}

/// The row a cached model instance holds, as callers read it (booleans as
/// 0/1 and times as text, like the database's own forms).
pub fn row_of(v: &RVal) -> Option<Row> {
    let RVal::Obj(_, ivars) = v.inner() else { return None };
    let (_, vals) = ivars.iter().find(|(k, _)| k == "@values")?;
    let RVal::Hash(h) = vals.inner() else { return None };
    let mut map = Map::new();
    for (k, x) in h {
        let k = match k.inner() {
            RVal::Sym(s) => s.clone(),
            other => cache::r_to_json(other).as_str().map(str::to_string).unwrap_or_default(),
        };
        let x = match x.inner() {
            RVal::True => Value::from(1),
            RVal::False => Value::from(0),
            RVal::Float(f) if f.fract() == 0.0 && f.abs() < 9.0e15 => Value::from(*f as i64),
            other => cache::r_to_json(other),
        };
        map.insert(k, x);
    }
    Some(Row(map))
}

/// A fetched row as the cache keeps it.
pub fn to_row(r: &crate::db::sql::Row) -> anyhow::Result<Row> {
    let mut map = Map::new();
    for (i, c) in r.column_names().iter().enumerate() {
        let raw = r.raw(i)?;
        // the adapter converts a declared datetime column (and fails the load
        // on one it cannot read); an Integer or Float becomes the time's text
        if !raw.is_null() && r.decl_type(i) == "DATETIME" {
            let t = r.try_get::<crate::db::DbTime, usize>(i)?;
            if raw.type_name() != "TEXT" {
                map.insert(c.as_str().to_string(), Value::from(t.0));
                continue;
            }
        }
        let v = if raw.is_null() {
            Value::Null
        } else {
            match raw.type_name() {
                "INTEGER" => Value::from(r.try_get_unchecked::<i64, usize>(i)?),
                "REAL" => serde_json::Number::from_f64(r.try_get_unchecked::<f64, usize>(i)?).map_or(Value::Null, Value::Number),
                // Ruby's adapter returns the stored bytes as they are; bytes that are
                // not UTF-8 keep their raw form (`rawstr`).
                _ => Value::from(r.try_get_unchecked::<crate::db::RawText, usize>(i)?.0.unwrap_or_default()),
            }
        };
        map.insert(c.as_str().to_string(), v);
    }
    Ok(Row(map))
}

/// Every row of a query (`Model.all`, a dataset), uncached.
pub async fn select_rows(pool: &DbPool, sql: &str) -> anyhow::Result<Vec<Row>> {
    crate::db::sql::query(sql).fetch_all(pool).await?.iter().map(to_row).collect()
}

/// `Model[pk]` (and `with_pk`, and a `many_to_one` load) by its text: the key
/// is `"#{self}:#{pk}"`, so `CharaCard["5"]` and `CharaCard[5]` share one entry.
pub async fn lookup_str(pool: &DbPool, m: &Model, pk: &str) -> anyhow::Result<Option<Row>> {
    let k = key(m, pk);
    if let Some(v) = op_get(pool, m, &k).await? {
        if let Some(row) = row_of(&v) {
            return Ok(Some(row));
        }
    }
    let Some(obj) = select(pool, m, pk).await? else { return Ok(None) };
    cache::set_r(pool, &k, &obj, m.ttl).await?;
    Ok(row_of(&obj))
}

/// `Model[pk]` for an Integer pk.
pub async fn lookup(pool: &DbPool, m: &Model, pk: i64) -> anyhow::Result<Option<Row>> {
    lookup_str(pool, m, &pk.to_string()).await
}

/// The instances of the rows of `ids` read in a few `id IN (...)` queries, by id: what
/// `select` would read for each id. For `lookup_prefetched`, so a start-up walk over
/// many records does not pay one database round trip per cache miss.
pub async fn prefetch(pool: &DbPool, m: &Model, ids: &[i64]) -> anyhow::Result<HashMap<i64, RVal>> {
    let mut ids = ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    let mut out = HashMap::new();
    for chunk in ids.chunks(500) {
        let marks = vec!["?"; chunk.len()].join(", ");
        let sql = format!("SELECT * FROM {} WHERE id IN ({marks})", m.table);
        let mut q = crate::db::sql::query(&sql);
        for id in chunk {
            q = q.bind(*id);
        }
        let rows = q.fetch_all(pool).await?;
        let objs = objs(pool, m.name, m.table, &rows).await?;
        for (r, o) in rows.iter().zip(objs) {
            let id: Option<i64> = r.try_get("id")?;
            if let Some(id) = id {
                out.insert(id, o);
            }
        }
    }
    Ok(out)
}

/// `lookup` with the database read already done by `prefetch`: the cache is read and,
/// on a miss, written exactly as `lookup` does; only the row comes from `pre`.
pub async fn lookup_prefetched(pool: &DbPool, m: &Model, pk: i64, pre: &HashMap<i64, RVal>) -> anyhow::Result<Option<Row>> {
    let k = key(m, &pk.to_string());
    if let Some(v) = op_get(pool, m, &k).await? {
        if let Some(row) = row_of(&v) {
            return Ok(Some(row));
        }
    }
    let Some(obj) = pre.get(&pk) else { return Ok(None) };
    cache::set_r(pool, &k, obj, m.ttl).await?;
    Ok(row_of(obj))
}

/// `Model[pk]` for a pk that may be nil: nil reads nothing.
pub async fn lookup_opt(pool: &DbPool, m: &Model, pk: Option<i64>) -> anyhow::Result<Option<Row>> {
    match pk {
        Some(pk) => lookup(pool, m, pk).await,
        None => Ok(None),
    }
}

/// `Model[pk]` read as a tuple of columns, like a
/// `SELECT cols FROM table WHERE id = ?` with `query_as`.
pub async fn cols<T: DeserializeOwned>(pool: &DbPool, m: &Model, pk: i64, cols: &[&str]) -> anyhow::Result<Option<T>> {
    match lookup(pool, m, pk).await? {
        Some(r) => Ok(Some(r.tuple(cols)?)),
        None => Ok(None),
    }
}

/// `Model[pk].col`, None for a missing row.
pub async fn col<T: DeserializeOwned>(pool: &DbPool, m: &Model, pk: i64, col: &str) -> anyhow::Result<Option<T>> {
    match lookup(pool, m, pk).await? {
        Some(r) => Ok(Some(r.get(col)?)),
        None => Ok(None),
    }
}

/// The instance `cache_delete` of `before_update` and `delete`: an instance
/// save of an existing record, or its delete/destroy.
pub async fn delete(pool: &DbPool, m: &Model, pk: i64) -> anyhow::Result<()> {
    match cache::delete(pool, &key(m, &pk.to_string())).await {
        Err(_) if m.ignore_exceptions => Ok(()),
        r => r,
    }
}

/// `delete` for a table that may have the plugin (instance saves written by
/// table name).
pub async fn delete_table(pool: &DbPool, table: &str, pk: i64) -> anyhow::Result<()> {
    match by_table(table) {
        Some(m) => delete(pool, m, pk).await,
        None => Ok(()),
    }
}
