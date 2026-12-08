//! The ranking refreshes only `script/update_ranking.rb` runs (from cron in
//! the original deployment): `WeeklyDuelRanking.update_ranking`,
//! `EstimationRanking::update_total_duel_ranking` and
//! `TotalEventRanking::start_up`.

use chrono::{Datelike, Duration, NaiveDateTime};
use serde_json::{json, Value};
use sqlx::SqlitePool;

use crate::db::cache;
use crate::db::live_avatar_items::update_total_ranking;
use crate::db::ranking::{self, RANK_TYPE_TD};
use crate::time;

const RANK_CACHE_TTL: i64 = 60 * 5;
const RANK_S_UP: i64 = 3;
/// `RANK_OUT_LIMIT` / `RANK_OUT_SLEEP`.
const RANK_OUT_LIMIT: usize = 999;
const RANK_OUT_SLEEP: u64 = 1;
const RANKING_COUNT_NUM: i64 = 1000;
/// `EstimationRanking::BASE_RANKING_NUM`.
const BASE_RANKING_NUM: usize = 100;
/// `USE_DB_TYPE[THIS_SERVER]`.
const USE_DB_TYPE: [i64; 1] = [0];
const RANK_TYPE_TQ: i64 = 3;
const RANK_TYPE_TE: i64 = 4;
const PRF_ST_FINISH: i64 = 2;
const PRF_ST_VANISH: i64 = 3;
const PRF_INV_ST_SOLVED: i64 = 3;
/// `PRF_DMG_EVENT_RANKING_NAME`.
const PRF_DMG_EVENT_RANKING_NAME: &str = "All Damage";
/// `TOTAL_EVENT_RANKING_CHECK_PRF_TIME` (`Time.new(2116,9,14,17,0).utc`: local wall-clock time).
fn total_event_ranking_check_prf_time() -> String {
    time::format(time::local_to_utc(2116, 9, 14, 17, 0))
}

/// `Time.utc(d.year, d.month, d.day)` of `Date.today - days`.
fn midnight_days_ago(days: i64) -> NaiveDateTime {
    (time::local_today() - Duration::days(days)).and_hms_opt(0, 0, 0).unwrap()
}

/// `WeeklyDuelRanking::create_arrow(old_id_set, id, i)`.
fn create_arrow(old_id_set: &[Value], id: i64, i: usize) -> i64 {
    match old_id_set.iter().position(|x| x.as_i64() == Some(id)) {
        None => RANK_S_UP,
        Some(old) if old == i => 0,
        Some(old) if old > i => {
            if old - i >= 5 {
                3
            } else {
                1
            }
        }
        Some(old) => {
            if i - old >= 5 {
                4
            } else {
                2
            }
        }
    }
}

/// A `weekly_duel_rankings` row as `update_ranking` loads it.
#[derive(Clone, sqlx::FromRow)]
struct WeeklyRow {
    id: i64,
    avatar_id: Option<i64>,
    name: Option<String>,
    point: Option<i64>,
    arrow: Option<i64>,
    server_type: Option<i64>,
    #[sqlx(try_from = "crate::db::DbTime")]
    created_at: Option<String>,
}

impl WeeklyRow {
    /// `save` of a loaded row: every column is written, and `before_update`
    /// deletes the cached row first.
    async fn save(&self, pool: &SqlitePool, now: &str) -> anyhow::Result<()> {
        crate::db::model_cache::delete(pool, &crate::db::model_cache::WEEKLY_DUEL_RANKING, self.id).await?;
        crate::db::require_one(sqlx::query(
            "UPDATE weekly_duel_rankings SET avatar_id = ?, name = ?, point = ?, arrow = ?, server_type = ?, created_at = ?, updated_at = ? WHERE id = ?",
        )
        .bind(self.avatar_id)
        .bind(&self.name)
        .bind(self.point)
        .bind(self.arrow)
        .bind(self.server_type)
        .bind(crate::db::time_literal(&self.created_at))
        .bind(now)
        .bind(self.id)
        .execute(pool)
        .await?.rows_affected(), "update")?;
        Ok(())
    }
}

/// `WeeklyDuelRanking::update_ranking(server_type)`.
pub async fn update_weekly_duel_ranking(pool: &SqlitePool, server_type: i64) -> anyhow::Result<()> {
    // get_order_ranking_id
    let id_key = format!("weekly_duel_ranking:all_id_{server_type}");
    let before = match cache::get(pool, &id_key).await? {
        Some(v) => v,
        None => {
            let ids: Vec<(Option<i64>,)> = sqlx::query_as(
                "SELECT avatar_id FROM weekly_duel_rankings WHERE server_type = ? AND CAST(id AS varchar(255)) <= 100",
            )
            .bind(server_type)
            .fetch_all(pool)
            .await?;
            let v = Value::Array(ids.into_iter().map(|r| json!(r.0)).collect());
            cache::set(pool, &id_key, &v, RANK_CACHE_TTL).await?;
            v
        }
    };
    let before = before.as_array().cloned().unwrap_or_default();

    let today = time::local_today();
    let sunday = today - Duration::days(today.weekday().num_days_from_sunday() as i64);
    let st = time::format(sunday.and_hms_opt(0, 0, 0).unwrap());
    let logs: Vec<(i64, Option<i64>, Option<i64>)> =
        sqlx::query_as("SELECT id, winner_avatar_id, get_bp FROM match_logs WHERE server_type = ? AND finish_at > ?")
            .bind(server_type)
            .bind(&st)
            .fetch_all(pool)
            .await?;
    crate::db::times_ok(pool, "match_logs", &logs.iter().map(|l| l.0).collect::<Vec<_>>()).await?;
    let mut avatars: Vec<(i64, i64)> = Vec::new();
    for (_, winner, bp) in logs {
        let Some(w) = winner else { continue };
        let bp = bp.ok_or_else(|| anyhow::anyhow!("nil can't be coerced into Integer"))?;
        match avatars.iter_mut().find(|e| e.0 == w) {
            Some(e) => e.1 += bp,
            None => avatars.push((w, bp)),
        }
    }
    // Ruby 2.7 sorts with a merge sort: equal points keep their order.
    let mut ranking = avatars;
    ranking.sort_by(|a, b| b.1.cmp(&a.1));

    // The rows as loaded here; `w.save` writes every column of the loaded row.
    let weekly: Vec<WeeklyRow> = sqlx::query_as(
        "SELECT id, avatar_id, name, point, arrow, server_type, created_at FROM weekly_duel_rankings WHERE server_type = ? ORDER BY id ASC",
    )
    .bind(server_type)
    .fetch_all(pool)
    .await?;
    crate::db::times_ok(pool, "weekly_duel_rankings", &weekly.iter().map(|w| w.id).collect::<Vec<_>>()).await?;
    let avatar_name = |id: i64| async move {
        // `Avatar[id].name if Avatar[id]` (a whole-row load)
        let r = sqlx::query_as::<_, (crate::db::RawText,)>("SELECT name FROM avatars WHERE id = ?").bind(id).fetch_optional(pool).await?;
        if r.is_some() {
            crate::db::times_ok(pool, "avatars", &[id]).await?;
        }
        Ok::<_, sqlx::Error>(r.map(|r| (r.0 .0,)))
    };
    for i in 0..100usize {
        let now = time::format(time::now());
        match (ranking.get(i), weekly.get(i)) {
            (Some(&(a_id, point)), Some(w)) => {
                let mut w = w.clone();
                w.avatar_id = Some(a_id);
                if let Some((name,)) = avatar_name(a_id).await? {
                    w.name = name;
                }
                w.point = Some(point);
                w.arrow = Some(create_arrow(&before, a_id, i));
                w.server_type = Some(server_type);
                // `w.save` writes every column: a name with invalid UTF-8 raises in Sequel's literal.
                if let Some(n) = &w.name {
                    crate::db::utf8_literal_check(n)?;
                }
                w.save(pool, &now).await?;
            }
            (Some(&(a_id, point)), None) => {
                let arrow = create_arrow(&before, a_id, i);
                let name = avatar_name(a_id).await?.map_or(Some(String::new()), |n| n.0);
                if let Some(n) = &name {
                    crate::db::utf8_literal_check(n)?;
                }
                let (st_c, st_u) = crate::time::save_stamps();
                sqlx::query(
                    "INSERT INTO weekly_duel_rankings (avatar_id, name, point, arrow, server_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                )
                .bind(a_id)
                .bind(name)
                .bind(point)
                .bind(arrow)
                .bind(server_type)
                .bind(&st_c)
                .bind(&st_u)
                .execute(pool)
                .await?;
            }
            (None, Some(w)) => {
                let mut w = w.clone();
                w.avatar_id = Some(0);
                w.name = Some(String::new());
                w.point = Some(0);
                w.arrow = Some(0);
                w.save(pool, &now).await?;
            }
            (None, None) => {
                let (st_c, st_u) = crate::time::save_stamps();
                sqlx::query(
                    "INSERT INTO weekly_duel_rankings (avatar_id, name, point, arrow, server_type, created_at, updated_at) VALUES (0, '', 0, 0, ?, ?, ?)",
                )
                .bind(server_type)
                .bind(&st_c)
                .bind(&st_u)
                .execute(pool)
                .await?;
            }
        }
    }

    // ranking[100..lst]
    if ranking.len() >= 100 {
        let lst = (ranking.len() - 1).min(RANK_OUT_LIMIT);
        for i in 0..(lst + 1).saturating_sub(100) {
            let (a_id, point) = ranking[i + 100];
            let now = time::format(time::now());
            match weekly.get(i + 100) {
                Some(w) => {
                    let mut w = w.clone();
                    w.avatar_id = Some(a_id);
                    w.point = Some(point);
                    w.server_type = Some(server_type);
                    w.save(pool, &now).await?;
                }
                None => {
                    let (st_c, st_u) = crate::time::save_stamps();
                    sqlx::query(
                        "INSERT INTO weekly_duel_rankings (avatar_id, point, server_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                    )
                    .bind(a_id)
                    .bind(point)
                    .bind(server_type)
                    .bind(&st_c)
                    .bind(&st_u)
                    .execute(pool)
                    .await?;
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(RANK_OUT_SLEEP)).await;
        }
    }
    cache::delete(pool, &format!("weekly_duel_ranking:all_{server_type}")).await?;
    cache::delete(pool, &id_key).await?;
    Ok(())
}

/// `EstimationRanking::reset_table`.
async fn reset_table(pool: &SqlitePool) -> anyhow::Result<()> {
    let mut cnt = 0i64;
    for server_type in USE_DB_TYPE {
        for rank_type in [RANK_TYPE_TD, RANK_TYPE_TQ, RANK_TYPE_TE] {
            for _ in 0..BASE_RANKING_NUM {
                // `EstimationRanking[cnt+1]`
                let found = crate::db::model_cache::lookup(pool, &crate::db::model_cache::ESTIMATION_RANKING, cnt + 1).await?;
                if found.is_none() {
                    let (st_c, st_u) = crate::time::save_stamps();
                    sqlx::query("INSERT INTO estimation_rankings (rank_type, server_type, created_at, updated_at) VALUES (?, ?, ?, ?)")
                        .bind(rank_type)
                        .bind(server_type)
                        .bind(&st_c)
                        .bind(&st_u)
                        .execute(pool)
                        .await?;
                }
                cnt += 1;
            }
        }
    }
    Ok(())
}

/// `EstimationRanking::create_step(s, e)`.
fn create_step(s: i64, e: i64) -> Vec<i64> {
    let delimit = if s < 100 {
        10
    } else if s < 400 {
        20
    } else if s < 1000 {
        40
    } else {
        100
    };
    let step = (s - e).div_euclid(delimit);
    let mut step_sets: Vec<i64> = (0..delimit - 1).map(|i| s - i * step).collect();
    step_sets.push(1);
    step_sets
}

/// `EstimationRanking::create_user_num(avatars, step_sets)`.
fn create_user_num(avatars: &[(i64, i64)], step_sets: &[i64]) -> Vec<i64> {
    let mut rank_counter = 0usize;
    let mut user_num_set = vec![0i64; BASE_RANKING_NUM];
    for a in avatars {
        if a.1 >= step_sets[rank_counter] {
            user_num_set[rank_counter] += 1;
        } else {
            while a.1 < step_sets[rank_counter] {
                if rank_counter + 1 >= step_sets.len() {
                    break;
                }
                rank_counter += 1;
            }
            user_num_set[rank_counter] += 1;
        }
    }
    if user_num_set[0] > RANKING_COUNT_NUM {
        user_num_set[0] = RANKING_COUNT_NUM;
    }
    user_num_set
}

/// `EstimationRanking::update_total_duel_ranking(server_type)`.
pub async fn update_estimation_total_duel(pool: &SqlitePool, server_type: i64) -> anyhow::Result<()> {
    let (n,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM estimation_rankings").fetch_one(pool).await?;
    if n == 0 {
        reset_table(pool).await?;
    }
    let step_sets = create_step(ranking::TOTAL_DUEL.last_ranking(pool, server_type).await?, 0);
    // TotalDuelRanking::point_avatars
    let st = time::format(midnight_days_ago(30));
    let rows: Vec<(i64, Option<i64>)> = sqlx::query_as("SELECT id, point FROM avatars WHERE server_type = ? AND updated_at > ?")
        .bind(server_type)
        .bind(&st)
        .fetch_all(pool)
        .await?;
    let mut avatars: Vec<(i64, i64)> = rows.into_iter().filter_map(|(id, p)| p.map(|p| (id, p))).collect();
    avatars.sort_by(|a, b| b.1.cmp(&a.1));
    let user_num_sets = create_user_num(&avatars, &step_sets);

    // create_estimate_rank
    let step_unum_sets: Vec<(i64, i64)> =
        (0..BASE_RANKING_NUM).filter(|i| user_num_sets[*i] != 0).map(|i| (step_sets[i], user_num_sets[i])).collect();
    type Row = (i64, Option<i64>, Option<i64>, Option<f64>, Option<i64>);
    let list: Vec<Row> = sqlx::query_as(
        "SELECT id, ranking, point, user_num, rank_index FROM estimation_rankings WHERE rank_type = ? AND server_type = ? ORDER BY id ASC",
    )
    .bind(RANK_TYPE_TD)
    .bind(server_type)
    .fetch_all(pool)
    .await?;
    let mut c_rank = 1i64;
    for i in 0..BASE_RANKING_NUM {
        let Some(&(id, ranking, point, user_num, rank_index)) = list.get(i) else { continue };
        let (n_ranking, n_point, n_user_num, n_index) = match step_unum_sets.get(i) {
            Some(&(step, num)) => {
                let r = c_rank;
                c_rank += num;
                (r, step, num, i as i64 + 1)
            }
            None => (0, 0, 0, 0),
        };
        // save_changes: only the columns whose value changed are written,
        // nothing when none did.
        let mut set: Vec<String> = Vec::new();
        let mut vals: Vec<f64> = Vec::new();
        if ranking != Some(n_ranking) {
            set.push("ranking = ?".into());
            vals.push(n_ranking as f64);
        }
        if point != Some(n_point) {
            set.push("point = ?".into());
            vals.push(n_point as f64);
        }
        if user_num != Some(n_user_num as f64) {
            set.push("user_num = ?".into());
            vals.push(n_user_num as f64);
        }
        if rank_index != Some(n_index) {
            set.push("rank_index = ?".into());
            vals.push(n_index as f64);
        }
        if !set.is_empty() {
            // An instance save: `before_update` deletes the cached row.
            crate::db::model_cache::delete(pool, &crate::db::model_cache::ESTIMATION_RANKING, id).await?;
            let sql = format!("UPDATE estimation_rankings SET {}, updated_at = ? WHERE id = ?", set.join(", "));
            let mut q = sqlx::query(&sql);
            for (c, v) in set.iter().zip(&vals) {
                // Integer columns get integers; user_num is a double.
                q = if c.starts_with("user_num") { q.bind(*v) } else { q.bind(*v as i64) };
            }
            crate::db::require_one(q.bind(time::format(time::now())).bind(id).execute(pool).await?.rows_affected(), "update")?;
        }
    }
    Ok(())
}

/// `TotalEventRanking::start_up(server_type)` with the shipped flags
/// (`TOTAL_EVENT_RANKING_TYPE_PRF_ALL_DMG`): `start_up_prf_all_dmg`.
pub async fn start_up_total_event(pool: &SqlitePool, server_type: i64) -> anyhow::Result<()> {
    let mut set_damage = Some(0i64);
    let ids: Vec<(i64,)> = sqlx::query_as(&format!(
        "SELECT id FROM profounds WHERE state IN ({PRF_ST_FINISH}, {PRF_ST_VANISH}, 4) AND server_type = ? AND created_at > ?"
    ))
    .bind(server_type)
    .bind(total_event_ranking_check_prf_time())
    .fetch_all(pool)
    .await?;
    if !ids.is_empty() {
        let list = ids.iter().map(|i| i.0.to_string()).collect::<Vec<_>>().join(", ");
        // An aggregate without a group always yields one row; its sum is nil when nothing matches.
        let (sum,): (Option<i64>,) = sqlx::query_as(&format!(
            "SELECT sum(damage_count) FROM profound_inventories WHERE profound_id IN ({list}) AND state = {PRF_INV_ST_SOLVED} AND score > 0"
        ))
        .fetch_one(pool)
        .await?;
        set_damage = sum;
    }
    let set_damage = set_damage.ok_or_else(|| anyhow::anyhow!("comparison of Integer with nil failed"))?;
    update_total_ranking(pool, "total_event_rankings", 1, PRF_DMG_EVENT_RANKING_NAME, set_damage, server_type).await
}

/// `script/update_ranking.rb`.
pub async fn update_ranking(pool: &SqlitePool) -> anyhow::Result<()> {
    const SERVER_SB: i64 = 0;
    update_weekly_duel_ranking(pool, SERVER_SB).await?;
    update_estimation_total_duel(pool, SERVER_SB).await?;
    start_up_total_event(pool, SERVER_SB).await
}
