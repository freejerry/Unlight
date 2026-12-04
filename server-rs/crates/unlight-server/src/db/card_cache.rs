//! The card models' own memcached entries (`cache_store.get/set`, no ttl, no
//! `ignore_exceptions`: with the server unavailable they raise), next to the
//! model cache of the rows themselves (`db::model_cache`).

use serde_json::{json, Value};
use sqlx::SqlitePool;

use super::cache;
use super::model_cache::Row;
use crate::db::achievement::{ruby_split, ruby_to_i};
use crate::db::live_avatar::CHARA_GROUP_MEMBERS;

/// `WeaponCard#restriction_charas` ("weapon_card:restricrt:#{id}").
pub async fn weapon_restriction_charas(pool: &SqlitePool, w: &Row) -> anyhow::Result<Vec<i64>> {
    let key = format!("weapon_card:restricrt:{}", w.i64("id")?);
    if let Some(v) = cache::get(pool, &key).await? {
        return Ok(serde_json::from_value(v)?);
    }
    let restriction: Option<String> = w.get("restriction")?;
    let ret: Vec<i64> = match restriction {
        Some(r) => match CHARA_GROUP_MEMBERS.iter().find(|(k, _)| *k == r) {
            Some((_, m)) => m.to_vec(),
            None => ruby_split(&r, "|").into_iter().map(ruby_to_i).collect(),
        },
        None => Vec::new(),
    };
    cache::set(pool, &key, &json!(ret), 0).await?;
    Ok(ret)
}

/// `WeaponCard#check_using_chara(chara_no)`.
pub async fn weapon_check_using_chara(pool: &SqlitePool, w: &Row, chara_no: Option<i64>) -> anyhow::Result<bool> {
    if !weapon_restriction_charas(pool, w).await?.is_empty() {
        let r = weapon_restriction_charas(pool, w).await?;
        return Ok(chara_no.is_some_and(|c| r.contains(&c)));
    }
    Ok(true)
}

/// `EquipCard#restriction_charas` / `EventCard#restriction_charas`: the split
/// strings ("equip_card:restricrt:#{id}", "event_card:restricrt:#{id}").
pub async fn string_restriction_charas(pool: &SqlitePool, table: &str, c: &Row) -> anyhow::Result<Vec<String>> {
    let prefix = if table == "equip_cards" { "equip_card" } else { "event_card" };
    let key = format!("{prefix}:restricrt:{}", c.i64("id")?);
    if let Some(v) = cache::get(pool, &key).await? {
        return Ok(serde_json::from_value(v)?);
    }
    let restriction: Option<String> = c.get("restriction")?;
    let ret: Vec<String> = match restriction {
        Some(r) => ruby_split(&r, "|").into_iter().map(String::from).collect(),
        // EquipCard: `restriction.split` raises; EventCard keeps `[]`.
        None if table == "equip_cards" => anyhow::bail!("undefined method `split' for nil:NilClass"),
        None => Vec::new(),
    };
    cache::set(pool, &key, &json!(ret), 0).await?;
    Ok(ret)
}

/// `check_using_chara(chara_no)` of an EquipCard / EventCard: the
/// restriction holds strings, so a non-empty one never includes the Integer.
pub async fn string_check_using_chara(pool: &SqlitePool, table: &str, c: &Row) -> anyhow::Result<bool> {
    if !string_restriction_charas(pool, table, c).await?.is_empty() {
        string_restriction_charas(pool, table, c).await?;
        return Ok(false);
    }
    Ok(true)
}

/// `CharaCard#slot_color_num(color_no)` ("CharaCard:color_num:#{id}"): the
/// characters of `slot` compared with an Integer never match, so it is 0,
/// and once set the entry stays.
pub async fn chara_slot_color_num(pool: &SqlitePool, cc_id: i64) -> anyhow::Result<i64> {
    let key = format!("CharaCard:color_num:{cc_id}");
    if let Some(v) = cache::get(pool, &key).await? {
        return Ok(v.as_i64().unwrap_or(0));
    }
    cache::set(pool, &key, &Value::from(0), 0).await?;
    Ok(0)
}

/// `WeaponCard#get_passive_id` ("weapon_card:passive_id:#{id}").
pub async fn weapon_passive_id(pool: &SqlitePool, w: &Row) -> anyhow::Result<Vec<i64>> {
    let key = format!("weapon_card:passive_id:{}", w.i64("id")?);
    if let Some(v) = cache::get(pool, &key).await? {
        if !v.is_null() && v != Value::Bool(false) {
            return Ok(serde_json::from_value(v)?);
        }
    }
    let passive: Option<String> = w.get("passive_id")?;
    let ret: Vec<i64> = match passive {
        Some(p) => ruby_split(&p, "|").into_iter().map(ruby_to_i).collect(),
        None => Vec::new(),
    };
    cache::set(pool, &key, &json!(ret), 0).await?;
    Ok(ret)
}
