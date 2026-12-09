//! Rankings read by the Data server: `TotalRanking` (total duel / quest /
//! event), `WeeklyDuelRanking`, `WeeklyQuestRanking` and
//! `EstimationRanking::get_ranking`.
//!
//! The queries keep the original SQL. Some of it compares `CAST(x AS
//! varchar(255))` with a number, which SQLite evaluates as a string
//! comparison; the Ruby server on SQLite behaves the same way.
//!
//! The lists, the ids of the list, a "previous ranking" snapshot of those
//! ids and the rank arrows derived from it live in the shared cache
//! (memcached in the original, `db::cache` here) exactly as
//! `model/total_ranking.rb` and `model/weekly_*_ranking.rb` keep them, so a
//! list is up to `RANK_CACHE_TTL` old and the arrows compare with the ids
//! another server process saw before a ranking changed.

use std::collections::BTreeSet;
use std::sync::Mutex;

use crate::db::model_cache;
use crate::db::rmarshal::RVal;
use serde_json::{json, Value};

use crate::db::cache;

use sqlx::SqlitePool;

pub const RANK_TYPE_WD: i64 = 0;
pub const RANK_TYPE_TD: i64 = 1;
pub const RANK_TYPE_WQ: i64 = 2;
pub const RANK_TYPE_TQ: i64 = 3;
pub const RANK_TYPE_TE: i64 = 4;
pub const RANK_TYPE_TV: i64 = 5;
const RANKING_COUNT_NUM: i64 = 1000;
/// `RANK_CACHE_TTL` / `RANK_ARROW_TTL`.
const RANK_CACHE_TTL: i64 = 60 * 5;
const RANK_ARROW_TTL: i64 = 60 * 60 * 24;
const RANK_NONE: i64 = 0;
const RANK_UP: i64 = 1;
const RANK_DOWN: i64 = 2;
const RANK_S_UP: i64 = 3;
const RANK_S_DOWN: i64 = 4;
const RANK_SUPER_DIFF: i64 = 5;
/// `THIS_SERVER` (`SERVER_SB`): the server type `initialize_ranking` warms up.
const SERVER_SB: i64 = 0;

/// One `extend TotalRanking` model: its table and `data_type`.
#[derive(Clone, Copy)]
pub struct Total {
    pub table: &'static str,
    data_type: &'static str,
}

pub const TOTAL_DUEL: Total = Total { table: "total_duel_rankings", data_type: "duel" };
pub const TOTAL_QUEST: Total = Total { table: "total_quest_rankings", data_type: "quest" };
pub const TOTAL_EVENT: Total = Total { table: "total_event_rankings", data_type: "frog" };
pub const TOTAL_CHARA_VOTE: Total = Total { table: "total_chara_vote_rankings", data_type: "chara_vote" };

/// `@total_ranking_str_set`: the list strings this process cached. Only the
/// process that cached a string deletes it when a ranking changes.
static STR_SET: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

/// Ruby `Array#index` of an avatar id in a cached id list.
fn index_of(ids: &Value, id: &Value) -> Option<i64> {
    ids.as_array().and_then(|a| a.iter().position(|x| x == id)).map(|i| i as i64)
}

/// The arrow of the entry at `i` whose id was at `old_rank` before.
fn arrow(old_rank: Option<i64>, i: i64) -> i64 {
    match old_rank {
        None => RANK_S_UP,
        Some(o) if o == i => RANK_NONE,
        Some(o) if o > i => {
            if o - i >= RANK_SUPER_DIFF {
                RANK_S_UP
            } else {
                RANK_UP
            }
        }
        Some(o) => {
            if i - o >= RANK_SUPER_DIFF {
                RANK_S_DOWN
            } else {
                RANK_DOWN
            }
        }
    }
}

impl Total {
    pub fn of(kind: i64) -> Option<Total> {
        match kind {
            RANK_TYPE_TD => Some(TOTAL_DUEL),
            RANK_TYPE_TQ => Some(TOTAL_QUEST),
            RANK_TYPE_TE => Some(TOTAL_EVENT),
            _ => None,
        }
    }

    fn key(&self, what: &str, server_type: i64) -> String {
        format!("total_{}_ranking:{what}_{}", self.data_type, st_key(server_type))
    }

    /// The model instances `ranking_data.filter(...).order(Sequel.desc(:point)).limit(RANKING_COUNT_NUM).all` loads.
    async fn load_objs(&self, pool: &SqlitePool, server_type: i64) -> anyhow::Result<Vec<RVal>> {
        let rows = sqlx::query(&format!("SELECT * FROM {} WHERE server_type IS ? ORDER BY point DESC LIMIT {RANKING_COUNT_NUM}", self.table))
            .bind(st_sql(server_type))
            .fetch_all(pool)
            .await?;
        let m = model_cache::by_table(self.table).expect("ranking model");
        model_cache::objs(pool, m.name, self.table, &rows).await
    }

    /// The rows as `[avatar_id, name, point]`.
    fn triples(objs: &[RVal]) -> anyhow::Result<Vec<Value>> {
        objs.iter()
            .map(|o| {
                let r = model_cache::row_of(o).ok_or_else(|| anyhow::anyhow!("undefined method `avatar_id'"))?;
                Ok(json!([r.value("avatar_id"), r.value("name"), r.value("point")]))
            })
            .collect()
    }

    async fn load(&self, pool: &SqlitePool, server_type: i64) -> anyhow::Result<Vec<Value>> {
        Self::triples(&self.load_objs(pool, server_type).await?)
    }

    fn ids(rows: &[Value]) -> Value {
        Value::Array(rows.iter().map(|r| r[0].clone()).collect())
    }

    /// `get_order_ranking(server_type)` before the `[st_i..end_i]` slice.
    pub async fn order_ranking(&self, pool: &SqlitePool, server_type: i64) -> anyhow::Result<Vec<Value>> {
        if let Some(RVal::Array(objs)) = cache::get_r(pool, &self.key("all", server_type)).await?.map(|v| v.inner().clone()) {
            return Self::triples(&objs);
        }
        let objs = self.load_objs(pool, server_type).await?;
        let ret = Self::triples(&objs)?;
        cache::set_r(pool, &self.key("all", server_type), &RVal::Array(objs), RANK_CACHE_TTL, None).await?;
        cache::set(pool, &self.key("all_id", server_type), &Self::ids(&ret), RANK_CACHE_TTL).await?;
        self.create_arrow(pool, server_type).await?;
        Ok(ret)
    }

    /// `create_arrow(server_type)`.
    async fn create_arrow(&self, pool: &SqlitePool, server_type: i64) -> anyhow::Result<()> {
        let arrow_set = match cache::get(pool, &self.key("all_id_before", server_type)).await? {
            Some(before) => {
                let a_id_set = match cache::get(pool, &self.key("all_id", server_type)).await? {
                    Some(v) => v,
                    None => Self::ids(&self.load(pool, server_type).await?),
                };
                let ids = a_id_set.as_array().cloned().unwrap_or_default();
                Value::Array(ids.iter().enumerate().map(|(i, rid)| json!(arrow(index_of(&before, rid), i as i64))).collect())
            }
            None => json!([]),
        };
        cache::set(pool, &self.key("arrow", server_type), &arrow_set, RANK_CACHE_TTL).await
    }

    /// `get_arrow_set(server_type)`.
    async fn arrow_set(&self, pool: &SqlitePool, server_type: i64) -> anyhow::Result<Value> {
        if let Some(ret) = cache::get(pool, &self.key("arrow", server_type)).await? {
            return Ok(ret);
        }
        self.all_cache_delete(pool, server_type).await?;
        self.order_ranking(pool, server_type).await?;
        self.create_arrow(pool, server_type).await?;
        Ok(cache::get(pool, &self.key("arrow", server_type)).await?.unwrap_or(Value::Null))
    }

    /// `get_order_ranking_id(server_type)`.
    async fn order_ranking_id(&self, pool: &SqlitePool, server_type: i64) -> anyhow::Result<Value> {
        if let Some(ret) = cache::get(pool, &self.key("all_id", server_type)).await? {
            return Ok(ret);
        }
        let ret = Self::ids(&self.load(pool, server_type).await?);
        cache::set(pool, &self.key("all_id", server_type), &ret, RANK_CACHE_TTL).await?;
        self.create_arrow(pool, server_type).await?;
        Ok(ret)
    }

    /// `all_cache_delete(server_type)`.
    pub async fn all_cache_delete(&self, pool: &SqlitePool, server_type: i64) -> anyhow::Result<()> {
        let before_key = self.key("all_id_before", server_type);
        let b = cache::get(pool, &before_key).await?;
        if !b.as_ref().and_then(|b| b.as_array()).is_some_and(|b| !b.is_empty()) {
            let now = cache::get(pool, &self.key("all_id", server_type)).await?.unwrap_or(Value::Null);
            cache::set(pool, &before_key, &now, RANK_ARROW_TTL).await?;
        }
        cache::delete(pool, &self.key("all", server_type)).await?;
        cache::delete(pool, &self.key("all_id", server_type)).await?;
        let prefix = format!("total_{}_ranking:", self.data_type);
        let keys: Vec<String> = STR_SET.lock().unwrap().iter().filter(|k| k.starts_with(&prefix)).cloned().collect();
        for k in keys {
            cache::delete(pool, &k).await?;
        }
        Ok(())
    }

    /// `last_ranking(server_type)`.
    pub async fn last_ranking(&self, pool: &SqlitePool, server_type: i64) -> anyhow::Result<i64> {
        Ok(last_ranking(pool, self.table, server_type).await?)
    }

    /// `ranking_data.get_ranking(a_id, server_type, point)[:rank]` of the duel,
    /// quest and event rankings.
    pub async fn get_ranking(&self, pool: &SqlitePool, kind: i64, avatar_id: i64, server_type: i64, point: Option<i64>) -> anyhow::Result<i64> {
        let index = index_of(&self.order_ranking_id(pool, server_type).await?, &json!(avatar_id));
        let lr = self.last_ranking(pool, server_type).await?;
        // `lr >= point` with a nil point
        let Some(point) = point else { anyhow::bail!("comparison of Integer with nil failed") };
        let top = if kind == RANK_TYPE_TE { RANKING_COUNT_NUM } else { 100 };
        Ok(if lr >= point && point > 0 {
            estimation(pool, kind, server_type, point).await?
        } else if let Some(i) = index.filter(|i| *i < top) {
            // `get_arrow_set(server_type)[index]`
            let set = self.arrow_set(pool, server_type).await?;
            if set.is_null() {
                anyhow::bail!("undefined method `[]' for nil:NilClass");
            }
            i + 1
        } else if kind == RANK_TYPE_TE {
            0
        } else {
            estimation(pool, kind, server_type, point).await?
        })
    }

    /// `get_ranking_str(server_type, st_i, end_i, cache)`: `cache` false skips only the read of the
    /// cached string.
    pub async fn ranking_str(&self, pool: &SqlitePool, server_type: i64, st: i64, en: i64, use_cache: bool) -> anyhow::Result<String> {
        let key = format!("total_{}_ranking:{st}_{en}_{}_str", self.data_type, st_key(server_type));
        if use_cache {
            if let Some(Value::String(ret)) = cache::get(pool, &key).await? {
                return Ok(ret);
            }
        }
        let all = self.order_ranking(pool, server_type).await?;
        let set = ruby_range(&all, st, en).map(|s| s.to_vec());
        let arrow_set = self.arrow_set(pool, server_type).await?;
        let mut out: Vec<String> = Vec::new();
        let mut items: Vec<RVal> = Vec::new();
        if let Some(set) = set {
            if !set.is_empty() && arrow_set.is_null() {
                anyhow::bail!("undefined method `[]' for nil:NilClass");
            }
            for (i, row) in set.iter().enumerate() {
                out.push(row[1].as_str().unwrap_or("").to_string());
                // arrow_set[i + st_i]: a negative index counts from the end.
                let len = arrow_set.as_array().map_or(0, |a| a.len());
                let at = crate::db::live_avatar::ruby_index(len, i as i64 + st);
                out.push(at.and_then(|k| arrow_set.get(k)).and_then(|a| a.as_i64()).map_or(String::new(), |a| a.to_string()));
                out.push(row[2].as_i64().map_or(String::new(), |p| p.to_string()));
                items.extend([cache::json_to_r(&row[1]), cache::json_to_r(at.and_then(|k| arrow_set.get(k)).unwrap_or(&Value::Null)), cache::json_to_r(&row[2])]);
            }
        }
        let ret = out.join(",");
        cache::set_r(pool, &key, &cache::join_r(&items, b","), RANK_CACHE_TTL, None).await?;
        STR_SET.lock().unwrap().insert(key);
        Ok(ret)
    }
}

/// `initialize_ranking` of the four `TotalRanking` models, which every
/// original server process runs while it loads its models.
pub async fn initialize(pool: &SqlitePool) -> anyhow::Result<()> {
    cache::ensure(pool).await?;
    // Load order of unlight.rb. event_card.rb: `initialize_event_card` reads
    // `EventCard[1]` when no card is a filler.
    let (fillers,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM event_cards WHERE filler = 1").fetch_one(pool).await?;
    if fillers == 0 {
        crate::db::model_cache::lookup(pool, &crate::db::model_cache::EVENT_CARD, 1).await?;
    }
    // rare_card_lot.rb: `initialize_percent` stores the lot percentages
    // (`PERCENT_CASH`; `get_percent` reads it).
    cache::set_r(pool, &percent_cash_key(), &lot_percent(pool).await?, 0, None).await?;
    for t in [TOTAL_DUEL, TOTAL_QUEST, TOTAL_CHARA_VOTE, TOTAL_EVENT] {
        t.all_cache_delete(pool, SERVER_SB).await?;
        t.order_ranking(pool, SERVER_SB).await?;
    }
    Ok(())
}

/// `PERCENT_CASH`: `"percent_cash_#{File.dirname(__FILE__).gsub!("/","_")}"`,
/// the directory of the Ruby models with every `/` as `_`. Ruby has it from
/// `$:` (the expanded path of `src`, physical as the working directory is):
/// `UNLIGHT_RUBY_SRC_DIR` names it, otherwise it is the `src` beside the
/// database's `data` directory (`app/server/data/game_dev2.db`), as when the
/// servers run in place of the original ones.
pub fn percent_cash_key() -> String {
    let dir = match std::env::var("UNLIGHT_RUBY_SRC_DIR") {
        Ok(d) if !d.is_empty() => std::fs::canonicalize(&d)
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or(d),
        _ => DEFAULT_SRC_DIR.get().cloned().unwrap_or_else(|| "src".into()),
    };
    let m = format!("{}/model", dir.trim_end_matches('/'));
    // `gsub!` gives nil when nothing was replaced.
    if m.contains('/') { format!("percent_cash_{}", m.replace('/', "_")) } else { "percent_cash_".into() }
}

static DEFAULT_SRC_DIR: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// The server's database path: the Ruby `src` directory is `../src` from its directory.
pub fn set_db_path(db: &str) {
    let data = std::path::Path::new(db).parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(std::path::Path::new("."));
    if let Ok(d) = std::fs::canonicalize(data) {
        if let Some(server) = d.parent() {
            let _ = DEFAULT_SRC_DIR.set(server.join("src").to_string_lossy().into_owned());
        }
    }
}

/// `{:rank, :point}` of `Avatar#get_rank`.
pub struct Rank {
    pub rank: i64,
    pub point: i64,
}

#[allow(dead_code)]
fn total_table(kind: i64) -> Option<&'static str> {
    match kind {
        RANK_TYPE_TD => Some("total_duel_rankings"),
        RANK_TYPE_TQ => Some("total_quest_rankings"),
        RANK_TYPE_TE => Some("total_event_rankings"),
        _ => None,
    }
}

fn weekly_table(kind: i64) -> Option<(&'static str, &'static str)> {
    // Weekly duel compares the id as a string (see the module comment).
    match kind {
        RANK_TYPE_WD => Some(("weekly_duel_rankings", "CAST(id AS varchar(255)) <= 100")),
        RANK_TYPE_WQ => Some(("weekly_quest_rankings", "id <= 100")),
        _ => None,
    }
}

/// `last_ranking`.
async fn last_ranking(pool: &SqlitePool, table: &str, server_type: i64) -> sqlx::Result<i64> {
    let (n,): (i64,) = sqlx::query_as(&format!("SELECT COUNT(*) FROM {table} WHERE server_type IS ?"))
        .bind(st_sql(server_type))
        .fetch_one(pool)
        .await?;
    if n < RANKING_COUNT_NUM {
        return Ok(0);
    }
    let (m,): (Option<i64>,) = sqlx::query_as(&format!("SELECT MIN(point) FROM {table} WHERE server_type IS ?"))
        .bind(st_sql(server_type))
        .fetch_one(pool)
        .await?;
    Ok(m.unwrap_or(0))
}

/// `EstimationRanking::get_ranking(t, stype, p)`.
pub async fn estimation(pool: &SqlitePool, kind: i64, server_type: i64, p: i64) -> anyhow::Result<i64> {
    if p <= 0 {
        return Ok(0);
    }
    type Row = (i64, Option<i64>, Option<i64>, Option<f64>, Option<i64>);
    let er: Option<Row> = sqlx::query_as(
        "SELECT id, point, ranking, user_num, rank_index FROM estimation_rankings WHERE rank_type = ? AND server_type IS ? \
         AND CAST(point AS varchar(255)) <= ? AND CAST(point AS varchar(255)) > 0 ORDER BY rank_index LIMIT 1",
    )
    .bind(kind)
    .bind(st_sql(server_type))
    .bind(p)
    .fetch_optional(pool)
    .await?;
    let Some((id, point, ranking, user_num, rank_index)) = er else { return Ok(0) };
    let (point, rank_index) = (point.unwrap_or(0), rank_index.unwrap_or(0));
    if rank_index > 1 && point > 0 {
        let before: Option<(Option<i64>,)> =
            // `EstimationRanking[er.id-1]`
            crate::db::model_cache::cols(pool, &crate::db::model_cache::ESTIMATION_RANKING, id - 1, &["point"]).await?;
        match before.map(|b| b.0.unwrap_or(0)) {
            Some(bp) if bp > 0 && bp - point != 0 => {
                let user_num = user_num.unwrap_or(0.0);
                let pt = (p - point) as f64;
                let r = ranking.unwrap_or(0) as f64 + user_num;
                Ok((r - pt * user_num / (bp - point) as f64) as i64)
            }
            _ => Ok(101),
        }
    } else if rank_index == 1 {
        Ok(101)
    } else {
        Ok(0)
    }
}

/// The weekly ranking tables: table and `weekly_*_ranking` key prefix.
fn weekly_prefix(kind: i64) -> &'static str {
    if kind == RANK_TYPE_WD {
        "weekly_duel_ranking"
    } else {
        "weekly_quest_ranking"
    }
}

/// `Avatar#get_rank(kind, server_type)` for an avatar with the given duel
/// point and quest point. `None` for an unknown kind.
/// Stands for a nil server_type: `st_sql` binds it as NULL (`IS NULL`) and
/// `st_key` writes it as `"#{nil}"`.
pub const NIL_SERVER_TYPE: i64 = i64::MIN;

/// A server type as `filter(:server_type => st)` binds it (`IS NULL` for nil).
pub fn st_sql(st: i64) -> Option<i64> {
    (st != NIL_SERVER_TYPE).then_some(st)
}

/// A server type in a cache key (`"#{nil}"` is empty).
pub fn st_key(st: i64) -> String {
    st_sql(st).map_or(String::new(), |s| s.to_string())
}

/// An avatar's server type for the ranking calls.
pub fn st_of(st: Option<i64>) -> i64 {
    st.unwrap_or(NIL_SERVER_TYPE)
}

pub async fn rank_of(
    pool: &SqlitePool,
    kind: i64,
    server_type: i64,
    avatar_id: i64,
    point: Option<i64>,
    quest_point: Option<i64>,
) -> anyhow::Result<Option<Rank>> {
    if let Some(total) = Total::of(kind) {
        // TOTAL_EVENT_RANKING_TYPE_PRF_ALL_DMG: an avatar's own event point is 0.
        let point = match kind {
            RANK_TYPE_TD => point,
            RANK_TYPE_TQ => quest_point,
            _ => Some(0),
        };
        let rank = total.get_ranking(pool, kind, avatar_id, server_type, point).await?;
        return Ok(Some(Rank { rank, point: point.unwrap_or(0) }));
    }
    if let Some((table, _)) = weekly_table(kind) {
        // `get_ranking(a_id, server_type)`: a found row stays cached without a time limit.
        let key = format!("{}:{avatar_id}_{}", weekly_prefix(kind), st_key(server_type));
        let obj = match cache::get_r(pool, &key).await? {
            Some(v) => Some(v),
            None => {
                let rows = sqlx::query(&format!("SELECT * FROM {table} WHERE avatar_id = ? AND server_type IS ?"))
                    .bind(avatar_id)
                    .bind(st_sql(server_type))
                    .fetch_all(pool)
                    .await?;
                let m = model_cache::by_table(table).expect("weekly model");
                let first = model_cache::objs(pool, m.name, table, &rows[..rows.len().min(1)]).await?.pop();
                cache::set_r(pool, &key, first.as_ref().unwrap_or(&RVal::Nil), 0, None).await?;
                first
            }
        };
        let ret = match obj.as_ref().map(|o| model_cache::row_of(o).ok_or_else(|| anyhow::anyhow!("undefined method `id'"))).transpose()? {
            Some(r) => json!([r.value("id"), r.value("arrow"), r.value("point")]),
            None => Value::Null,
        };
        return Ok(Some(if ret.is_null() {
            Rank { rank: 0, point: 0 }
        } else {
            Rank { rank: ret[0].as_i64().unwrap_or(0), point: ret[2].as_i64().unwrap_or(0) }
        }));
    }
    if kind == RANK_TYPE_TV {
        return Ok(Some(Rank { rank: 0, point: 0 }));
    }
    Ok(None)
}

/// `Weekly*Ranking::get_order_ranking(server_type)` before the slice: rows of `[avatar_id, name, arrow, point]`.
async fn weekly_order_ranking(pool: &SqlitePool, kind: i64, server_type: i64) -> anyhow::Result<Vec<Value>> {
    let (table, cond) = weekly_table(kind).unwrap();
    let prefix = weekly_prefix(kind);
    let stk = st_key(server_type);
    let quads = |objs: &[RVal]| -> anyhow::Result<Vec<Value>> {
        objs.iter()
            .map(|o| {
                let r = model_cache::row_of(o).ok_or_else(|| anyhow::anyhow!("undefined method `avatar_id'"))?;
                Ok(json!([r.value("avatar_id"), r.value("name"), r.value("arrow"), r.value("point")]))
            })
            .collect()
    };
    if let Some(RVal::Array(objs)) = cache::get_r(pool, &format!("{prefix}:all_{stk}")).await?.map(|v| v.inner().clone()) {
        return quads(&objs);
    }
    let rows = sqlx::query(&format!("SELECT * FROM {table} WHERE server_type IS ? AND {cond}")).bind(st_sql(server_type)).fetch_all(pool).await?;
    let m = model_cache::by_table(table).expect("weekly model");
    let objs = model_cache::objs(pool, m.name, table, &rows).await?;
    let ret = quads(&objs)?;
    cache::set_r(pool, &format!("{prefix}:all_{stk}"), &RVal::Array(objs), RANK_CACHE_TTL, None).await?;
    let ids = Value::Array(ret.iter().map(|r| r[0].clone()).collect());
    cache::set(pool, &format!("{prefix}:all_id_{stk}"), &ids, RANK_CACHE_TTL).await?;
    let arrows = Value::Array(ret.iter().map(|r| r[2].clone()).collect());
    cache::set(pool, &format!("{prefix}:arrow_{stk}"), &arrows, RANK_CACHE_TTL).await?;
    Ok(ret)
}

/// Ruby `array[st..en]` (`None` when `st` is past the end).
fn ruby_range<T>(v: &[T], st: i64, en: i64) -> Option<&[T]> {
    let len = v.len() as i64;
    let st = if st < 0 { st + len } else { st };
    if st < 0 || st > len {
        return None;
    }
    let en = if en < 0 { en + len } else { en };
    let end = (en + 1).clamp(st, len);
    Some(&v[st as usize..end as usize])
}

/// `get_ranking_str(server_type, offset, offset + count - 1)`:
/// `name,arrow,point,...` joined by commas.
pub async fn ranking_str(pool: &SqlitePool, kind: i64, server_type: i64, st: i64, en: i64) -> anyhow::Result<String> {
    if let Some(total) = Total::of(kind) {
        return total.ranking_str(pool, server_type, st, en, true).await;
    }
    if weekly_table(kind).is_none() {
        return Ok(String::new());
    }
    let key = format!("{}:{st}_{en}_{}_str", weekly_prefix(kind), st_key(server_type));
    if let Some(Value::String(ret)) = cache::get(pool, &key).await? {
        return Ok(ret);
    }
    let all = weekly_order_ranking(pool, kind, server_type).await?;
    let mut out: Vec<String> = Vec::new();
    let cell = |v: &Value| match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        v => v.to_string(),
    };
    let mut items: Vec<RVal> = Vec::new();
    for row in ruby_range(&all, st, en).unwrap_or(&[]) {
        out.extend([cell(&row[1]), cell(&row[2]), cell(&row[3])]);
        items.extend([cache::json_to_r(&row[1]), cache::json_to_r(&row[2]), cache::json_to_r(&row[3])]);
    }
    let ret = out.join(",");
    cache::set_r(pool, &key, &cache::join_r(&items, b","), RANK_CACHE_TTL, None).await?;
    Ok(ret)
}

#[cfg(test)]
mod tests {
    use super::ruby_range;

    #[test]
    fn ruby_ranges() {
        let v = [1, 2, 3];
        assert_eq!(ruby_range(&v, 0, 1), Some(&v[0..2]));
        assert_eq!(ruby_range(&v, 1, 99), Some(&v[1..3]));
        assert_eq!(ruby_range(&v, 3, 5), Some(&v[3..3]));
        assert_eq!(ruby_range(&v, 4, 5), None);
        assert_eq!(ruby_range(&v, 0, -1), Some(&v[0..3]));
    }
}

/// `RareCardLot::initialize_percent`'s `@@rarity`: per lot kind and rarity,
/// the rarity's share (with the shares of empty rarities below it) split
/// among its lots; Integer 0 where nothing was set.
async fn lot_percent(pool: &SqlitePool) -> anyhow::Result<RVal> {
    use crate::db::live_avatar::ruby_index;
    use crate::db::live_avatar_items::{LOT_REALITY, LOT_REALITY_NUM};
    let pct: Vec<f64> = (0..10)
        .map(|i| if i < 9 { (LOT_REALITY[i] - LOT_REALITY[i + 1]) as f64 / LOT_REALITY_NUM as f64 } else { LOT_REALITY[9] as f64 / LOT_REALITY_NUM as f64 })
        .collect();
    let lots: Vec<(Option<i64>, Option<i64>)> = sqlx::query_as("SELECT lot_kind, rarity FROM rare_card_lots").fetch_all(pool).await?;
    let mut num = [[0i64; 10]; 10];
    for (k, r) in lots {
        let (Some(k), Some(r)) = (k, r) else { continue };
        if let Some(k) = ruby_index(10, k) {
            if let Some(i) = ruby_index(10, r - 1) {
                num[k][i] += 1;
            }
        }
    }
    let mut out = Vec::new();
    for row in num.iter() {
        // Integer 0 until set; `rem` an Integer 0 until a share is added
        let mut cells: Vec<Option<f64>> = vec![None; 10];
        let mut rem: Option<f64> = None;
        for i in (0..10).rev() {
            if row[i] == 0 {
                rem = Some(rem.unwrap_or(0.0) + pct[i]);
            } else {
                let add = pct[i] + rem.unwrap_or(0.0);
                rem = None;
                cells[i] = Some(add / row[i] as f64);
            }
        }
        out.push(RVal::Array(cells.into_iter().map(|c| c.map_or(RVal::int(0), RVal::Float)).collect()));
    }
    Ok(RVal::Array(out))
}
