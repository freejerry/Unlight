//! Rankings read by the Data server: `TotalRanking` (total duel / quest /
//! event), `WeeklyDuelRanking`, `WeeklyQuestRanking` and
//! `EstimationRanking::get_ranking`.
//!
//! The queries keep the original SQL. Some of it compares `CAST(x AS
//! varchar(255))` with a number, which SQLite evaluates as a string
//! comparison; the Ruby server on SQLite behaves the same way.
//!
//! Rank arrows come from a "previous ranking" snapshot that the original
//! keeps in memcached and only fills when another server updates a ranking.
//! The Data server never fills it, so its arrows are `nil` (empty in the
//! lists, not sent with `sc_update_rank`).

use sqlx::SqlitePool;

pub const RANK_TYPE_WD: i64 = 0;
pub const RANK_TYPE_TD: i64 = 1;
pub const RANK_TYPE_WQ: i64 = 2;
pub const RANK_TYPE_TQ: i64 = 3;
pub const RANK_TYPE_TE: i64 = 4;
pub const RANK_TYPE_TV: i64 = 5;
const RANKING_COUNT_NUM: i64 = 1000;

/// `{:rank, :point}` of `Avatar#get_rank`.
pub struct Rank {
    pub rank: i64,
    pub point: i64,
}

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

/// `get_order_ranking`: the top `RANKING_COUNT_NUM` rows by point.
async fn order_ranking(pool: &SqlitePool, table: &str, server_type: i64) -> sqlx::Result<Vec<(i64, String, i64)>> {
    let rows: Vec<(Option<i64>, Option<String>, Option<i64>)> = sqlx::query_as(&format!(
        "SELECT avatar_id, name, point FROM {table} WHERE server_type = ? ORDER BY point DESC LIMIT {RANKING_COUNT_NUM}"
    ))
    .bind(server_type)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(|(a, n, p)| (a.unwrap_or(0), n.unwrap_or_default(), p.unwrap_or(0))).collect())
}

/// `last_ranking`.
async fn last_ranking(pool: &SqlitePool, table: &str, server_type: i64) -> sqlx::Result<i64> {
    let (n,): (i64,) = sqlx::query_as(&format!("SELECT COUNT(*) FROM {table} WHERE server_type = ?"))
        .bind(server_type)
        .fetch_one(pool)
        .await?;
    if n < RANKING_COUNT_NUM {
        return Ok(0);
    }
    let (m,): (Option<i64>,) = sqlx::query_as(&format!("SELECT MIN(point) FROM {table} WHERE server_type = ?"))
        .bind(server_type)
        .fetch_one(pool)
        .await?;
    Ok(m.unwrap_or(0))
}

/// `EstimationRanking::get_ranking(t, stype, p)`.
pub async fn estimation(pool: &SqlitePool, kind: i64, server_type: i64, p: i64) -> sqlx::Result<i64> {
    if p <= 0 {
        return Ok(0);
    }
    type Row = (i64, Option<i64>, Option<i64>, Option<f64>, Option<i64>);
    let er: Option<Row> = sqlx::query_as(
        "SELECT id, point, ranking, user_num, rank_index FROM estimation_rankings WHERE rank_type = ? AND server_type = ? \
         AND CAST(point AS varchar(255)) <= ? AND CAST(point AS varchar(255)) > 0 ORDER BY rank_index LIMIT 1",
    )
    .bind(kind)
    .bind(server_type)
    .bind(p)
    .fetch_optional(pool)
    .await?;
    let Some((id, point, ranking, user_num, rank_index)) = er else { return Ok(0) };
    let (point, rank_index) = (point.unwrap_or(0), rank_index.unwrap_or(0));
    if rank_index > 1 && point > 0 {
        let before: Option<(Option<i64>,)> =
            sqlx::query_as("SELECT point FROM estimation_rankings WHERE id = ?").bind(id - 1).fetch_optional(pool).await?;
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

/// `Avatar#get_rank(kind, server_type)` for an avatar with the given duel
/// point and quest point. `None` for an unknown kind.
pub async fn rank_of(
    pool: &SqlitePool,
    kind: i64,
    server_type: i64,
    avatar_id: i64,
    point: i64,
    quest_point: i64,
) -> sqlx::Result<Option<Rank>> {
    if let Some(table) = total_table(kind) {
        // TOTAL_EVENT_RANKING_TYPE_PRF_ALL_DMG: an avatar's own event point is 0.
        let point = match kind {
            RANK_TYPE_TD => point,
            RANK_TYPE_TQ => quest_point,
            _ => 0,
        };
        let ids: Vec<i64> = order_ranking(pool, table, server_type).await?.into_iter().map(|r| r.0).collect();
        let index = ids.iter().position(|a| *a == avatar_id).map(|i| i as i64);
        let lr = last_ranking(pool, table, server_type).await?;
        let top = if kind == RANK_TYPE_TE { RANKING_COUNT_NUM } else { 100 };
        let rank = if lr >= point && point > 0 {
            estimation(pool, kind, server_type, point).await?
        } else if let Some(i) = index.filter(|i| *i < top) {
            i + 1
        } else if kind == RANK_TYPE_TE {
            0
        } else {
            estimation(pool, kind, server_type, point).await?
        };
        return Ok(Some(Rank { rank, point }));
    }
    if let Some((table, _)) = weekly_table(kind) {
        let row: Option<(i64, Option<i64>)> =
            sqlx::query_as(&format!("SELECT id, point FROM {table} WHERE avatar_id = ? AND server_type = ? LIMIT 1"))
                .bind(avatar_id)
                .bind(server_type)
                .fetch_optional(pool)
                .await?;
        return Ok(Some(row.map_or(Rank { rank: 0, point: 0 }, |(id, p)| Rank { rank: id, point: p.unwrap_or(0) })));
    }
    if kind == RANK_TYPE_TV {
        return Ok(Some(Rank { rank: 0, point: 0 }));
    }
    Ok(None)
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
pub async fn ranking_str(pool: &SqlitePool, kind: i64, server_type: i64, st: i64, en: i64) -> sqlx::Result<String> {
    let mut out: Vec<String> = Vec::new();
    if let Some(table) = total_table(kind) {
        let all = order_ranking(pool, table, server_type).await?;
        for (_, name, point) in ruby_range(&all, st, en).unwrap_or(&[]) {
            // The arrow set is empty in the Data server, so every arrow is nil.
            out.extend([name.clone(), String::new(), point.to_string()]);
        }
    } else if let Some((table, cond)) = weekly_table(kind) {
        let all: Vec<(Option<String>, Option<i64>, Option<i64>)> =
            sqlx::query_as(&format!("SELECT name, arrow, point FROM {table} WHERE server_type = ? AND {cond}"))
                .bind(server_type)
                .fetch_all(pool)
                .await?;
        for (name, arrow, point) in ruby_range(&all, st, en).unwrap_or(&[]) {
            out.extend([
                name.clone().unwrap_or_default(),
                arrow.map_or(String::new(), |a| a.to_string()),
                point.map_or(String::new(), |p| p.to_string()),
            ]);
        }
    }
    Ok(out.join(","))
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
