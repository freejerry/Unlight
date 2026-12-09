//! Avatar creation: `Avatar.regist`, `Avatar#rookie_present`,
//! `InviteLog::invite` and `Player#invite_succeed`.

use std::sync::LazyLock;

use serde_json::Value;
use sqlx::SqlitePool;

use crate::db::achievement::{ruby_to_i, Achievements};
use crate::db::avatar::AvatarState;
use crate::db::live_avatar::LiveAvatar;
use crate::time;

/// Constants dumped by `tools/dump_regist_constants.rb`.
static C: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../../../protocol/regist_constants.json")).unwrap());

fn ints(name: &str) -> Vec<i64> {
    C[name].as_array().map(|a| a.iter().filter_map(Value::as_i64).collect()).unwrap_or_default()
}

pub(crate) fn int(name: &str) -> i64 {
    C[name].as_i64().unwrap_or(0)
}

/// `"1,2,3".split(",").map(&:to_i)`.
pub fn split_ints(s: &str) -> Vec<i64> {
    if s.is_empty() {
        return Vec::new();
    }
    let mut v: Vec<&str> = s.split(',').collect();
    // String#split drops trailing empty fields.
    while v.last().is_some_and(|x| x.is_empty()) {
        v.pop();
    }
    v.into_iter().map(ruby_to_i).collect()
}

/// `a & b == a`: every element allowed and none repeated.
fn subset_unique(a: &[i64], allowed: &[i64]) -> bool {
    a.iter().enumerate().all(|(i, x)| allowed.contains(x) && !a[..i].contains(x))
}

async fn insert_deck(pool: &SqlitePool, avatar_id: i64, name: &str) -> anyhow::Result<i64> {
    let (st_c, st_u) = crate::time::save_stamps();
    Ok(sqlx::query("INSERT INTO chara_card_decks (name, avatar_id, created_at, updated_at) VALUES (?, ?, ?, ?)")
        .bind(name)
        .bind(avatar_id)
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?
        .last_insert_rowid())
}

/// `PartInventory.new { avatar_id; avatar_part_id; equip }`.
async fn insert_equipped_part(pool: &SqlitePool, avatar_id: i64, part_id: i64) -> anyhow::Result<()> {
    // `activate`: `self.avatar_part` (`AvatarPart[part_id]`).
    let part = crate::db::model_cache::lookup(pool, &crate::db::model_cache::AVATAR_PART, part_id).await?;
    let duration: Option<(Option<i64>,)> = part.as_ref().map(|r| r.get("duration")).transpose()?.map(|d| (d,));
    let mut used = 1;
    let mut end_at = None;
    if let Some((d,)) = duration {
        if d != Some(0) {
            // `nil != 0` holds, then `nil * 60` raises.
            let Some(d) = d else { anyhow::bail!("undefined method `*' for nil:NilClass") };
            end_at = Some(time::format(time::now() + chrono::Duration::seconds(d * 60)));
            used |= 2;
        }
    }
    crate::db::live_avatar_parts::attach_registered_part(pool, avatar_id, part.as_ref()).await?;
    let (st_c, st_u) = crate::time::save_stamps();
    sqlx::query(
        "INSERT INTO part_inventories (avatar_id, avatar_part_id, used, end_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(avatar_id)
    .bind(part_id)
    .bind(used)
    .bind(end_at)
    .bind(&st_c)
    .bind(&st_u)
    .execute(pool)
    .await?;
    Ok(())
}

/// `InviteLog::invite(pid, name, false)`.
pub async fn invite(pool: &SqlitePool, inviter: i64, name: &str) -> anyhow::Result<()> {
    crate::db::utf8_literal_check(name)?;
    let (st_c, st_u) = crate::time::save_stamps();
    sqlx::query("INSERT INTO invite_logs (invite_player_id, invited_user_id, created_at, updated_at) VALUES (?, CAST(? AS TEXT), ?, ?)")
        .bind(inviter)
        .bind(crate::db::raw(name))
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?;
    Ok(())
}

/// Pending `InviteLog`s of a player name (`check_invited?`).
async fn invited(pool: &SqlitePool, player_name: &str) -> anyhow::Result<Vec<(i64, i64)>> {
    crate::db::utf8_literal_check(player_name)?;
    let rows: Vec<(i64, Option<i64>)> =
        sqlx::query_as("SELECT id, invite_player_id FROM invite_logs WHERE invited_user_id = CAST(? AS TEXT) AND invited = 0 ORDER BY id")
            .bind(crate::db::raw(player_name))
            .fetch_all(pool)
            .await?;
    Ok(rows.into_iter().map(|(i, p)| (i, p.unwrap_or(0))).collect())
}

async fn first_avatar(pool: &SqlitePool, player_id: i64) -> anyhow::Result<Option<i64>> {
    let r: Option<(i64,)> = sqlx::query_as("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
        .bind(player_id)
        .fetch_optional(pool)
        .await?;
    Ok(r.map(|r| r.0))
}

/// `Player#invite_succeed(my_name)` for the new player `player_name`:
/// presents to the current avatar of each inviter (no events reach anyone).
pub(crate) async fn invite_succeed(pool: &SqlitePool, player_name: &str, my_name: &str) -> anyhow::Result<()> {
    let presents = ints("INVITE_PRESENTS");
    let mut counter = 0;
    for (log_id, inviter) in invited(pool, player_name).await? {
        // `Player[id]`: a missing inviter is skipped.
        let exists: Option<(i64,)> = sqlx::query_as("SELECT id FROM players WHERE id = ?").bind(inviter).fetch_optional(pool).await?;
        if exists.is_none() {
            continue;
        }
        let Some(avatar_id) = first_avatar(pool, inviter).await? else {
            // `current_avatar` is an unsaved `Avatar.new`: `get_item` saves
            // inventories without an owner, then `write_notice` refreshes the
            // unsaved avatar and raises, which ends `Avatar.regist` here.
            if counter < int("INVITE_MAX") {
                for pre in &presents {
                    // `get_item`: `if AvatarItem[item_id]`, then `AvatarItem[item_id].id`.
                    let item = crate::db::model_cache::lookup(pool, &crate::db::model_cache::AVATAR_ITEM, *pre).await?;
                    if item.is_some() {
                        crate::db::model_cache::lookup(pool, &crate::db::model_cache::AVATAR_ITEM, *pre)
                            .await?
                            .ok_or_else(|| anyhow::anyhow!("undefined method `id' for nil:NilClass"))?;
                        let (st_c, st_u) = crate::time::save_stamps();
                        sqlx::query(
                            "INSERT INTO item_inventories (avatar_id, avatar_item_id, state, server_type, created_at, updated_at) \
                             VALUES (NULL, ?, 0, NULL, ?, ?)",
                        )
                        .bind(pre)
                        .bind(&st_c)
                        .bind(&st_u)
                        .execute(pool)
                        .await?;
                    }
                }
                anyhow::bail!("Record not found");
            }
            counter += 1;
            crate::db::require_one(sqlx::query("UPDATE invite_logs SET invited = 1, updated_at = ? WHERE id = ?")
                .bind(time::format(time::now()))
                .bind(log_id)
                .execute(pool)
                .await?.rows_affected(), "update")?;
            crate::db::achievement::unsaved_avatar_achievement_check(pool).await?;
            continue;
        };
        let mut ach = Achievements::new(pool, avatar_id).await?;
        ach.no_event = true;
        if counter < int("INVITE_MAX") {
            let mut nums: Vec<(i64, i64)> = Vec::new();
            for pre in &presents {
                ach.get_item(*pre).await?;
                match nums.iter_mut().find(|(k, _)| k == pre) {
                    Some(e) => e.1 += 1,
                    None => nums.push((*pre, 1)),
                }
            }
            let list: Vec<String> = nums.iter().map(|(k, n)| format!("{k}_{n}")).collect();
            let notice = format!("{my_name},{}", list.join(","));
            tracing::info!("<UID:?>: [player.invite_succeed]{inviter}: {notice}");
            ach.write_notice(int("NOTICE_TYPE_INVITE_SUCC"), &notice).await?;
        }
        counter += 1;
        crate::db::require_one(sqlx::query("UPDATE invite_logs SET invited = 1, updated_at = ? WHERE id = ?")
            .bind(time::format(time::now()))
            .bind(log_id)
            .execute(pool)
            .await?.rows_affected(), "update")?;
        ach.achievement_check(Some(ints("INVITE_RECORD_IDS")), None, 0, true, false).await?;
    }
    Ok(())
}

/// `Avatar.regist(name, pid, parts, cards, server_type)`: the new avatar's
/// id, or `None` when the parts, cards or name are refused.
pub async fn regist(
    pool: &SqlitePool,
    name: &str,
    player_id: i64,
    player_name: &str,
    parts: &[i64],
    cards: &[i64],
    server_type: Option<i64>,
) -> anyhow::Result<Option<i64>> {
    if !subset_unique(parts, &ints("REGIST_PARTS")) || !subset_unique(cards, &ints("REGIST_CARDS")) {
        return Ok(None);
    }
    let fav: Option<(Option<i64>,)> = match cards.first() {
        // `CharaCard[cards[0]].charactor_id`
        Some(c) => crate::db::model_cache::cols(pool, &crate::db::model_cache::CHARA_CARD, *c, &["charactor_id"]).await?,
        None => None,
    };
    let Some((fav,)) = fav else { anyhow::bail!("undefined method `charactor_id' for nil:NilClass") };
    // validates uniqueness_of :name
    crate::db::sql_literal_check(name)?;
    let (taken,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM avatars WHERE name = CAST(? AS TEXT)").bind(crate::db::raw(name)).fetch_one(pool).await?;
    if taken > 0 {
        return Ok(None);
    }
    // `save_changes` runs the INSERT and `after_create` (the Binder deck) in one transaction.
    let began = crate::db::transaction_begin(pool).await?;
    let r = async {
    let (st_c, st_u) = crate::time::save_stamps();
    let id = sqlx::query(
        "INSERT INTO avatars (name, player_id, energy, energy_max, gems, current_deck, server_type, favorite_chara_id, \
         part_inventory_max, recovery_interval, created_at, updated_at) VALUES (CAST(? AS TEXT), ?, 5, 5, 100, 1, ?, ?, ?, ?, ?, ?)",
    )
    .bind(crate::db::raw(name))
    .bind(player_id)
    .bind(server_type)
    .bind(fav)
    .bind(int("AP_INV_MAX"))
    .bind(crate::db::avatar::AVATAR_RECOVERY_SEC)
    .bind(&st_c)
    .bind(&st_u)
    .execute(pool)
    .await?
    .last_insert_rowid();
    // after_create: the binder, `if chara_card_decks.size == 0` (rows a deleted avatar left
    // under this id count).
    let left: Vec<i64> = sqlx::query_scalar("SELECT id FROM chara_card_decks WHERE avatar_id = ?").bind(id).fetch_all(pool).await?;
    crate::db::times_ok(pool, "chara_card_decks", &left).await?;
    if left.is_empty() {
        insert_deck(pool, id, "Binder").await?;
    }
    anyhow::Ok(id)
    }
    .await;
    let id = crate::db::transaction_end(pool, began, r).await?;
    let deck = insert_deck(pool, id, "Deck 1").await?;
    insert_deck(pool, id, "Deck 2").await?;
    insert_deck(pool, id, "Deck 3").await?;
    let (st_c, st_u) = crate::time::save_stamps();
    sqlx::query("INSERT INTO card_inventories (chara_card_deck_id, chara_card_id, position, created_at, updated_at) VALUES (?, ?, 0, ?, ?)")
        .bind(deck)
        .bind(cards[0])
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?;
    for p in parts.iter().chain(ints("DEFAULT_CLOTHES").iter()) {
        insert_equipped_part(pool, id, *p).await?;
    }
    // REGIST_EVENT_CARDS is empty in the shipped constants.
    for ev in [int("QUEST_TUTORIAL_ID"), int("QUEST_EVENT_ID"), int("QUEST_CHARA_VOTE_ID")] {
        AvatarState::event_flag(pool, id, ev).await?;
    }
    if !invited(pool, player_name).await?.is_empty() {
        if int("INVITE_SUCC_LEVEL") == 0 {
            invite_succeed(pool, player_name, name).await?;
        }
        let mut ach = Achievements::new(pool, id).await?;
        ach.no_event = true;
        let mut nums: Vec<(i64, i64)> = Vec::new();
        for pre in ints("INVITE_PRESENTS") {
            ach.get_item(pre).await?;
            match nums.iter_mut().find(|(k, _)| *k == pre) {
                Some(e) => e.1 += 1,
                None => nums.push((pre, 1)),
            }
        }
        let tg = int("TG_AVATAR_ITEM");
        let list: Vec<String> = nums.iter().map(|(k, n)| format!("{tg}_{k}_{n}")).collect();
        ach.write_notice(int("NOTICE_TYPE_INVITED_SUCC"), &list.join(",")).await?;
        ach.write_notice(int("NOTICE_TYPE_GET_SELECTABLE_ITEM"), "695").await?;
    }
    // TAG_COLLECT_EVENT_ON and ONE_DAY_SALE_FLAG are false in the shipped locale.
    Ok(Some(id))
}

/// `rookie_present(player, cards)` on the avatar that becomes `@avatar`
/// (before its events are registered, so nothing is sent).
pub async fn rookie_present(av: &mut LiveAvatar, cards: &[i64]) -> anyhow::Result<()> {
    if C["ROOKIE_PRESENT_FLAG"].as_bool() != Some(true) {
        return Ok(());
    }
    let first = cards.first().copied().unwrap_or(0);
    let (gem, item, chara, part) = (int("TG_GEM"), int("TG_AVATAR_ITEM"), int("TG_CHARA_CARD"), int("TG_AVATAR_PART"));
    av.ach.no_event = true;
    let mut set = Vec::new();
    for pre in C["ROOKIE_PRESENTS"].as_array().cloned().unwrap_or_default() {
        let t = pre["type"].as_i64().unwrap_or(0);
        let num = pre["num"].as_i64().unwrap_or(0);
        let mut set_id = String::from("0");
        if t == gem {
            av.ach_live().set_gems(num).await?;
            av.sync().await?;
        } else if t == item {
            let id = pre["id"].as_i64().unwrap_or(0);
            for _ in 0..num {
                av.ach_live().get_item(id).await?;
                av.sync().await?;
            }
            set_id = id.to_string();
        } else if t == chara {
            let id = pre["id"][first.to_string()].as_i64();
            for _ in 0..num {
                if let Some(id) = id {
                    av.ach_live().get_chara_card(id).await?;
                    av.sync().await?;
                }
            }
            set_id = id.map(|i| i.to_string()).unwrap_or_default();
        } else if t == part {
            let id = pre["id"].as_i64().unwrap_or(0);
            for _ in 0..num {
                av.ach_live().get_part(id, false).await?;
            }
            set_id = id.to_string();
        }
        set.push(format!("{t}_{set_id}_{num}"));
    }
    av.ach_live().write_notice(int("NOTICE_TYPE_ROOKIE_START"), &set.join(",")).await?;
    av.ach.no_event = false;
    av.sync().await?;
    Ok(())
}
