//! What `MultiDuel.new` reads from the database: the master tables the
//! engine needs (`rule::Master`) and the decks (`CharaCardDeck#cards`,
//! `#event_cards`, `#weapon_cards`), including CPU decks
//! (`AI.chara_card_deck` / `CharaCardDeck.get_cpu_deck`).

use std::collections::HashMap;
use std::sync::LazyLock;

use sqlx::SqlitePool;

use crate::db::combine::{Slot, F};
use crate::db::live_avatar::n;
use crate::rule::duel::{AiType, DeckIn};
use crate::rule::entrant::Weapon;
use crate::rule::feat::{Feat, FeatRow};
use crate::rule::reward::{CcSearch, RewardRow};
use crate::rule::{AcRow, CcRow, EcRow, Master};

const SCT_WEAPON: i64 = 0;
const SCT_EVENT: i64 = 2;
const ROLE_CPU: i64 = 4;
const QUEST_ALLOC_TYPE_COST: i64 = 1;

/// `WeaponCard::WEAPON_EFFECTS` (weapon_no -> bonus name -> value).
static WEAPON_EFFECTS: LazyLock<HashMap<i64, HashMap<String, i64>>> = LazyLock::new(|| {
    let raw: HashMap<String, HashMap<String, i64>> =
        serde_json::from_str(include_str!("../../../../protocol/weapon_effects.json")).unwrap();
    raw.into_iter().map(|(k, v)| (k.parse().unwrap(), v)).collect()
});

/// The master tables, read once per server.
pub async fn load_master(pool: &SqlitePool) -> anyhow::Result<Master> {
    let consts: serde_json::Value =
        serde_json::from_str(include_str!("../../../../protocol/duel_constants.json")).unwrap();
    let stage_deck: Vec<Vec<i64>> = serde_json::from_value(consts["STAGE_DECK"].clone())?;
    let mut m = Master { stage_deck, ..Default::default() };
    type A = (i64, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    for (id, ut, uv, bt, bv, ev) in
        sqlx::query_as::<_, A>("SELECT id, u_type, u_value, b_type, b_value, event_no FROM action_cards ORDER BY id")
            .fetch_all(pool)
            .await?
    {
        m.action_cards.insert(id, AcRow { id, u_type: n(ut), u_value: n(uv), b_type: n(bt), b_value: n(bv), event_no: n(ev) });
    }
    type E = (i64, Option<i64>, Option<i64>, Option<bool>);
    for (id, ev, max, filler) in
        sqlx::query_as::<_, E>("SELECT id, event_no, max_in_deck, filler FROM event_cards ORDER BY id").fetch_all(pool).await?
    {
        m.event_cards.push(EcRow { id, event_no: n(ev), max_in_deck: n(max), filler: filler.unwrap_or(false) });
    }
    type Fe = (i64, Option<i64>, Option<i64>, Option<String>, Option<String>, Option<String>);
    for (id, no, pow, da, cap, cond) in sqlx::query_as::<_, Fe>(
        "SELECT id, feat_no, pow, dice_attribute, caption, condition FROM feats ORDER BY id",
    )
    .fetch_all(pool)
    .await?
    {
        let row = FeatRow {
            id,
            feat_no: n(no),
            pow: n(pow),
            dice_attribute: da.unwrap_or_default(),
            caption: cap.unwrap_or_default(),
            condition: cond.unwrap_or_default(),
        };
        m.feats.insert(id, Feat::new(row));
    }
    for (id, no, pow) in sqlx::query_as::<_, (i64, Option<i64>, Option<i64>)>(
        "SELECT id, passive_skill_no, pow FROM passive_skills",
    )
    .fetch_all(pool)
    .await?
    {
        m.passive_skills.insert(id, (n(no), n(pow)));
    }
    for (id, parent, attr, name) in sqlx::query_as::<_, (i64, Option<i64>, Option<String>, Option<String>)>(
        "SELECT id, parent_id, chara_attribute, name FROM charactors",
    )
    .fetch_all(pool)
    .await?
    {
        m.charactors.insert(id, (n(parent), attr.unwrap_or_default()));
        m.charactor_names.insert(id, name.unwrap_or_default());
    }
    type Rd = (i64, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    type Rd2 = (Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    for (a, b) in sqlx::query_as::<_, Rd>(
        "SELECT id, exps, gems, item_id, item_num, own_card_lv, own_card_num, random_card_rarity FROM reward_datas ORDER BY id",
    )
    .fetch_all(pool)
    .await?
    .into_iter()
    .zip(
        sqlx::query_as::<_, Rd2>(
            "SELECT random_card_num, rare_card_lv, event_card_id, event_card_num, weapon_card_id, weapon_card_num \
             FROM reward_datas ORDER BY id",
        )
        .fetch_all(pool)
        .await?,
    ) {
        m.reward_datas.insert(
            a.0,
            RewardRow {
                exps: n(a.1),
                gems: n(a.2),
                item_id: n(a.3),
                item_num: n(a.4),
                own_card_lv: n(a.5),
                own_card_num: n(a.6),
                random_card_rarity: n(a.7),
                random_card_num: n(b.0),
                rare_card_lv: n(b.1),
                event_card_id: n(b.2),
                event_card_num: n(b.3),
                weapon_card_id: n(b.4),
                weapon_card_num: n(b.5),
            },
        );
    }
    for (id, name, rarity, level, cid) in sqlx::query_as::<_, (i64, Option<String>, Option<i64>, Option<i64>, Option<i64>)>(
        "SELECT id, name, rarity, level, charactor_id FROM chara_cards WHERE id BETWEEN 1 AND 1000 ORDER BY id",
    )
    .fetch_all(pool)
    .await?
    {
        m.cc_search.push(CcSearch { id, name: name.unwrap_or_default(), rarity: n(rarity), level: n(level), charactor_id: n(cid) });
    }
    Ok(m)
}

/// A CharaCard with its feat and passive inventories.
pub async fn chara_card(pool: &SqlitePool, m: &Master, id: i64) -> anyhow::Result<Option<CcRow>> {
    type C = (i64, Option<String>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    let Some(r) = sqlx::query_as::<_, C>(
        "SELECT id, name, level, hp, ap, dp, rarity, kind, deck_cost, charactor_id FROM chara_cards WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    else {
        return Ok(None);
    };
    let feats: Vec<(i64,)> = sqlx::query_as("SELECT feat_id FROM feat_inventories WHERE chara_card_id = ? ORDER BY id")
        .bind(id)
        .fetch_all(pool)
        .await?;
    let passives: Vec<(i64,)> =
        sqlx::query_as("SELECT passive_skill_id FROM passive_skill_inventories WHERE chara_card_id = ? ORDER BY id")
            .bind(id)
            .fetch_all(pool)
            .await?;
    Ok(Some(CcRow {
        id: r.0,
        name: r.1.unwrap_or_default(),
        level: n(r.2),
        hp: n(r.3),
        ap: n(r.4),
        dp: n(r.5),
        rarity: n(r.6),
        kind: n(r.7),
        deck_cost: n(r.8),
        charactor_id: n(r.9),
        feats: feats.into_iter().filter(|f| m.feats.contains_key(&f.0)).map(|f| (m.feat(f.0).row.feat_no, f.0)).collect(),
        passives: passives
            .into_iter()
            .filter_map(|p| m.passive_skills.get(&p.0).map(|x| (x.0, p.0)))
            .collect(),
    }))
}

/// `CharaCardDeck#cards`: chara card ids by inventory position.
pub async fn deck_card_ids(pool: &SqlitePool, deck_id: i64) -> anyhow::Result<Vec<i64>> {
    let rows: Vec<(i64,)> = sqlx::query_as(
        "SELECT chara_card_id FROM card_inventories WHERE chara_card_deck_id = ? ORDER BY COALESCE(position, 2), id",
    )
    .bind(deck_id)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(|r| r.0).collect())
}

fn weapon_effect(no: i64, k: &str) -> i64 {
    WEAPON_EFFECTS.get(&no).map(|e| e.get(k).copied().unwrap_or(0)).unwrap_or_else(|| panic!("WEAPON_EFFECTS[{no}] is nil"))
}

/// The deck `MultiDuel.new` gets (`cards`, `event_cards`, `weapon_cards`).
pub async fn load_deck(pool: &SqlitePool, m: &Master, deck_id: i64, ai: AiType) -> anyhow::Result<DeckIn> {
    let mut cards = vec![];
    for id in deck_card_ids(pool, deck_id).await? {
        if let Some(c) = chara_card(pool, m, id).await? {
            cards.push(c);
        }
    }
    let mut event_cards = vec![vec![]; 3];
    let mut weapon_cards: Vec<Option<Vec<Weapon>>> = vec![Some(vec![]), Some(vec![]), Some(vec![])];
    type S = (i64, Option<i64>, Option<i64>, Option<i64>);
    let slots: Vec<S> = sqlx::query_as(
        "SELECT id, kind, card_id, deck_position FROM chara_card_slot_inventories WHERE chara_card_deck_id = ? \
         ORDER BY card_position, id",
    )
    .bind(deck_id)
    .fetch_all(pool)
    .await?;
    let quest_like = matches!(ai, AiType::QuestAi | AiType::ProfoundAi);
    for (id, kind, card_id, dpos) in slots {
        let (Some(dp), Some(cid)) = (dpos, card_id) else { continue };
        if !(0..3).contains(&dp) {
            continue;
        }
        let dp = dp as usize;
        match n(kind) {
            SCT_EVENT => {
                if m.event_cards.iter().any(|e| e.id == cid) {
                    event_cards[dp].push(cid);
                }
            }
            SCT_WEAPON => {
                let wc: Option<(Option<i64>, Option<String>)> =
                    sqlx::query_as("SELECT weapon_no, passive_id FROM weapon_cards WHERE id = ?")
                        .bind(cid)
                        .fetch_optional(pool)
                        .await?;
                let Some((wno, passive)) = wc else { continue };
                let Some(mut slot) = Slot::load(pool, id).await? else { continue };
                let w = if slot.combined() {
                    let add = |b: i64, a: i64| if quest_like { b + a } else { b };
                    let (sap, sdp, aap, adp) = (slot.get(F::BaseSap), slot.get(F::BaseSdp), slot.get(F::BaseAap), slot.get(F::BaseAdp));
                    let (xs, xd, xa, xad) = (slot.get(F::AddSap), slot.get(F::AddSdp), slot.get(F::AddAap), slot.get(F::AddAdp));
                    let passive = if quest_like {
                        slot.all_passive_id()?
                    } else {
                        split_passive(passive.as_deref().unwrap_or(""))
                    };
                    Weapon {
                        sword_ap: add(sap, xs),
                        sword_dp: add(sdp, xd),
                        arrow_ap: add(aap, xa),
                        arrow_dp: add(adp, xad),
                        passive: Some(passive),
                        ..Default::default()
                    }
                } else {
                    let no = n(wno);
                    Weapon {
                        sword_ap: weapon_effect(no, "sword_ap"),
                        sword_dice_bonus: weapon_effect(no, "sword_dice_bonus"),
                        sword_dp: weapon_effect(no, "sword_dp"),
                        sword_deffence_dice_bonus: weapon_effect(no, "sword_deffence_dice_bonus"),
                        arrow_ap: weapon_effect(no, "arrow_ap"),
                        arrow_dice_bonus: weapon_effect(no, "arrow_dice_bonus"),
                        arrow_dp: weapon_effect(no, "arrow_dp"),
                        arrow_deffence_dice_bonus: weapon_effect(no, "arrow_deffence_dice_bonus"),
                        passive: Some(split_passive(passive.as_deref().unwrap_or(""))),
                    }
                };
                weapon_cards[dp].as_mut().unwrap().push(w);
            }
            _ => {}
        }
    }
    Ok(DeckIn { cards, event_cards, weapon_cards })
}

/// `WeaponCard#get_passive_id`: `passive_id.split("|").map(&:to_i)`.
fn split_passive(s: &str) -> Vec<i64> {
    s.split('|').filter(|x| !x.is_empty()).map(crate::db::achievement::ruby_to_i).collect()
}

/// `Player.get_cpu_player.current_avatar.id` (the first CPU player).
pub async fn cpu_avatar_id(pool: &SqlitePool) -> anyhow::Result<Option<i64>> {
    Ok(sqlx::query_scalar(
        "SELECT a.id FROM avatars a JOIN players p ON a.player_id = p.id WHERE p.role = ? ORDER BY p.id, a.id LIMIT 1",
    )
    .bind(ROLE_CPU)
    .fetch_optional(pool)
    .await?)
}

/// `CharaCardDeck.get_cpu_deck(no, player)`: the deck id of `Monster: <id>`.
/// `deck_cost` is the player's current deck cost (for cost allocation).
pub async fn cpu_deck_id(pool: &SqlitePool, no: i64, deck_cost: Option<i64>) -> anyhow::Result<Option<i64>> {
    let ccd: Option<(Option<i64>, Option<String>)> =
        sqlx::query_as("SELECT allocation_type, chara_card_id FROM cpu_card_datas WHERE id = ?")
            .bind(no)
            .fetch_optional(pool)
            .await?;
    let mut alloc = no;
    if let (Some((Some(QUEST_ALLOC_TYPE_COST), ids)), Some(cost)) = (&ccd, deck_cost) {
        let mut found = 0;
        for cond in ids.as_deref().unwrap_or("").split(',') {
            let Some((range, id)) = cond.split_once(':') else { continue };
            let range: String = range.chars().rev().take_while(|c| c.is_ascii_digit() || *c == '~').collect();
            let range: String = range.chars().rev().collect();
            let mut r = range.splitn(2, '~').map(crate::db::achievement::ruby_to_i);
            let (lo, hi) = (r.next().unwrap_or(0), r.next().unwrap_or(0));
            if if hi == 0 { lo < cost } else { lo <= cost && cost <= hi } {
                found = crate::db::achievement::ruby_to_i(id);
                break;
            }
        }
        alloc = if found > 0 { found } else { no };
    }
    let Some(cpu) = cpu_avatar_id(pool).await? else { return Ok(None) };
    Ok(sqlx::query_scalar("SELECT id FROM chara_card_decks WHERE avatar_id = ? AND name = ? ORDER BY id LIMIT 1")
        .bind(cpu)
        .bind(format!("Monster: {alloc}"))
        .fetch_optional(pool)
        .await?)
}
