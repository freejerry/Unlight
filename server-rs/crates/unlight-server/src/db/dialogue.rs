//! `DialogueWeight::quest_start_dialogue` / `quest_clear_dialogue` and
//! `CharaCard#parent_id`.

use sqlx::SqlitePool;

use crate::db::live_avatar::n;

const DLG_QUEST_END_CHARA: i64 = 2;
const DLG_QUEST_END_AVATAR: i64 = 3;
const DLG_QUEST_START_CHARA: i64 = 6;

/// `CharaCard[id].parent_id` (raises like Ruby on a missing card or charactor).
pub async fn chara_card_parent_id(pool: &SqlitePool, id: i64) -> anyhow::Result<i64> {
    let cid: Option<Option<i64>> =
        sqlx::query_scalar("SELECT charactor_id FROM chara_cards WHERE id = ?").bind(id).fetch_optional(pool).await?;
    let Some(cid) = cid else { anyhow::bail!("undefined method `parent_id' for nil:NilClass (CharaCard {id})") };
    let parent: Option<Option<i64>> =
        sqlx::query_scalar("SELECT NULLIF(parent_id, '') FROM charactors WHERE id = ?").bind(cid).fetch_optional(pool).await?;
    let Some(parent) = parent else { anyhow::bail!("undefined method `parent_id' for nil:NilClass (Charactor)") };
    Ok(match parent {
        None | Some(0) => n(cid),
        Some(p) => p,
    })
}

async fn content(pool: &SqlitePool, dialogue_id: Option<i64>) -> anyhow::Result<String> {
    let c: Option<Option<String>> =
        sqlx::query_scalar("SELECT content FROM dialogues WHERE id = ?").bind(dialogue_id).fetch_optional(pool).await?;
    match c {
        Some(c) => Ok(c.unwrap_or_default()),
        None => anyhow::bail!("undefined method `content' for nil:NilClass"),
    }
}

/// `DialogueWeight::quest_start_dialogue(chara_id, other_id, map_id, land_id)`.
pub async fn quest_start_dialogue(
    pool: &SqlitePool,
    chara_id: i64,
    other_id: i64,
    map_id: i64,
    land_id: Option<i64>,
) -> anyhow::Result<String> {
    let q = "SELECT dialogue_id FROM dialogue_weights WHERE dialogue_type = ? AND chara_id = ? AND other_chara_id = ? \
             AND weight = ? AND level IS ? LIMIT 1";
    let mut dw: Option<Option<i64>> = sqlx::query_scalar(q)
        .bind(DLG_QUEST_START_CHARA)
        .bind(chara_id)
        .bind(other_id)
        .bind(map_id)
        .bind(land_id)
        .fetch_optional(pool)
        .await?;
    if dw.is_none() {
        dw = sqlx::query_scalar(q)
            .bind(DLG_QUEST_START_CHARA)
            .bind(chara_id)
            .bind(chara_id)
            .bind(map_id)
            .bind(land_id)
            .fetch_optional(pool)
            .await?;
    }
    match dw {
        Some(d) => content(pool, d).await,
        None => Ok(String::new()),
    }
}

/// `DialogueWeight::quest_clear_dialogue(chara_id, map_no)`: `[content, id, type]`.
pub async fn quest_clear_dialogue(pool: &SqlitePool, chara_id: i64, map_no: i64) -> anyhow::Result<Vec<(String, i64, i64)>> {
    let rows: Vec<(i64, Option<i64>, Option<i64>)> = sqlx::query_as(
        "SELECT id, dialogue_id, dialogue_type FROM dialogue_weights WHERE chara_id = ? AND level = ? \
         AND dialogue_type BETWEEN ? AND ? ORDER BY weight",
    )
    .bind(chara_id)
    .bind(map_no)
    .bind(DLG_QUEST_END_CHARA)
    .bind(DLG_QUEST_END_AVATAR)
    .fetch_all(pool)
    .await?;
    let mut ret = Vec::new();
    for (id, d, t) in rows {
        ret.push((content(pool, d).await?, id, n(t)));
    }
    Ok(ret)
}

const DLG_DUEL_START: i64 = 0;

/// `DialogueWeight::select_dialogue_id(a)`: `(id, weight)` rows; `None` is
/// the nil the original picks from an empty list.
fn select_dialogue_id(w: &mut crate::rule::World, a: &[(i64, Option<i64>)]) -> anyhow::Result<Option<i64>> {
    let mut len = 0;
    let mut weights = vec![0];
    let mut ids = Vec::new();
    for (id, weight) in a {
        let Some(weight) = weight else { anyhow::bail!("nil can't be coerced into Integer") };
        len += weight;
        weights.push(len);
        ids.push(*id);
    }
    let r = w.rand(len);
    let idx = weights.iter().rposition(|&x| x <= r).unwrap_or(0);
    Ok(ids.get(idx).copied())
}

/// One element of `default_dialogue`'s array: the `0` it starts with, a row
/// or the nil of an index past the end.
#[derive(Clone, Copy, PartialEq)]
enum Slot {
    Zero,
    Row(i64, Option<i64>),
    Nil,
}

/// `DialogueWeight::default_dialogue(parent_id, chara_id, type, level)`.
async fn default_dialogue(
    pool: &SqlitePool,
    w: &mut crate::rule::World,
    parent_id: i64,
    chara_id: i64,
    level: i64,
) -> anyhow::Result<Option<i64>> {
    if level < 0 {
        anyhow::bail!("negative array size");
    }
    let mut ret = vec![Slot::Zero; level as usize];
    let q = "SELECT id, weight, level FROM dialogue_weights WHERE chara_id = ? AND other_chara_id = ? AND dialogue_type = ? \
             AND CAST(level AS varchar(255)) <= ?";
    let rows = |c: i64| sqlx::query_as::<_, (i64, Option<i64>, Option<i64>)>(q).bind(c).bind(c).bind(DLG_DUEL_START).bind(level);
    if parent_id != chara_id {
        for (id, weight, lv) in rows(chara_id).fetch_all(pool).await? {
            let Some(lv) = lv else { anyhow::bail!("undefined method `-' for nil:NilClass") };
            let i = lv - 1;
            let len = ret.len() as i64;
            if i >= 0 {
                if i >= len {
                    ret.resize(i as usize + 1, Slot::Nil);
                }
                ret[i as usize] = Slot::Row(id, weight);
            } else if i + len >= 0 {
                ret[(i + len) as usize] = Slot::Row(id, weight);
            } else {
                anyhow::bail!("index {i} too small for array; minimum: -{len}");
            }
        }
    }
    for (id, weight, lv) in rows(parent_id).fetch_all(pool).await? {
        let Some(lv) = lv else { anyhow::bail!("undefined method `-' for nil:NilClass") };
        let i = lv - 1;
        let len = ret.len() as i64;
        let k = if i >= 0 { i } else { i + len };
        if k >= 0 && k < len && ret[k as usize] == Slot::Zero {
            ret[k as usize] = Slot::Row(id, weight);
        }
    }
    let mut rows = Vec::new();
    for s in ret {
        match s {
            Slot::Zero => {}
            Slot::Row(id, weight) => rows.push((id, weight)),
            Slot::Nil => anyhow::bail!("undefined method `weight' for nil:NilClass"),
        }
    }
    select_dialogue_id(w, &rows)
}

/// `CharaCard::duel_start_dialogue(chara_id_str, other_id_str)`:
/// `[dialogue id, content]`, `[0, ""]` without one.
pub async fn duel_start_dialogue(
    pool: &SqlitePool,
    w: &mut crate::rule::World,
    chara_id_str: &str,
    other_id_str: &str,
) -> anyhow::Result<(i64, String)> {
    async fn card(pool: &SqlitePool, s: &str) -> anyhow::Result<(i64, i64, Option<i64>, Option<i64>)> {
        let Some(first) = s.split(',').find(|_| true).filter(|_| !s.is_empty()) else {
            anyhow::bail!("undefined method `rarity' for nil:NilClass")
        };
        let id = crate::db::achievement::ruby_to_i(first);
        let r: Option<(i64, Option<i64>, Option<i64>, Option<i64>)> =
            sqlx::query_as("SELECT id, rarity, level, charactor_id FROM chara_cards WHERE id = ?").bind(id).fetch_optional(pool).await?;
        let Some((id, rarity, level, cid)) = r else { anyhow::bail!("undefined method `rarity' for nil:NilClass") };
        let Some(rarity) = rarity else { anyhow::bail!("undefined method `>' for nil:NilClass") };
        Ok((id, rarity, level, cid))
    }
    let a = card(pool, chara_id_str).await?;
    let b = card(pool, other_id_str).await?;
    let level = if a.1 > 5 && b.1 > 5 {
        Some(5)
    } else if a.1 > 5 {
        b.2
    } else if b.1 > 5 {
        a.2
    } else {
        // `a.level > b.level ? b.level : a.level`
        let Some(al) = a.2 else { anyhow::bail!("undefined method `>' for nil:NilClass") };
        let Some(bl) = b.2 else { anyhow::bail!("comparison of Integer with nil failed") };
        Some(if al > bl { bl } else { al })
    };
    // A nil level matches no row (`level <= NULL`), and `Array.new(nil, 0)` in default_dialogue raises.
    let Some(level) = level else { anyhow::bail!("no implicit conversion from nil to integer") };
    let (ap, bp) = (chara_card_parent_id(pool, a.0).await?, chara_card_parent_id(pool, b.0).await?);
    let rows: Vec<(i64, Option<i64>)> = sqlx::query_as(
        "SELECT id, weight FROM dialogue_weights WHERE dialogue_type = ? AND chara_id IN (?, ?) AND other_chara_id IN (?, ?) \
         AND CAST(level AS varchar(255)) <= ? ORDER BY chara_id, other_chara_id",
    )
    .bind(DLG_DUEL_START)
    .bind(ap)
    .bind(a.3)
    .bind(bp)
    .bind(b.3)
    .bind(level)
    .fetch_all(pool)
    .await?;
    let id = if rows.is_empty() {
        default_dialogue(pool, w, ap, n(a.3), level).await?
    } else {
        select_dialogue_id(w, &rows)?
    };
    // DialogueWeight[id].dialogue
    let d: Option<Option<i64>> = match id {
        Some(id) => sqlx::query_scalar("SELECT dialogue_id FROM dialogue_weights WHERE id = ?").bind(id).fetch_optional(pool).await?,
        None => None,
    };
    let row: Option<(i64, Option<String>)> = match d.flatten() {
        Some(did) => sqlx::query_as("SELECT id, content FROM dialogues WHERE id = ?").bind(did).fetch_optional(pool).await?,
        None => None,
    };
    Ok(match row {
        Some((id, c)) => (id, c.unwrap_or_default()),
        None => (0, String::new()),
    })
}
