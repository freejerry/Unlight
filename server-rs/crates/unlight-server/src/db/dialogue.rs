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
        sqlx::query_scalar("SELECT parent_id FROM charactors WHERE id = ?").bind(cid).fetch_optional(pool).await?;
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
