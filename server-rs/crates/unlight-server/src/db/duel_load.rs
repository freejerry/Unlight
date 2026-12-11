//! What `MultiDuel.new` reads from the database: the master tables the
//! engine needs (`rule::Master`) and the decks (`CharaCardDeck#cards`,
//! `#event_cards`, `#weapon_cards`), including CPU decks
//! (`AI.chara_card_deck` / `CharaCardDeck.get_cpu_deck`).

use std::collections::HashMap;
use std::sync::LazyLock;

use crate::db::sql::DbPool;

use crate::db::combine::{Slot, F};
use crate::db::live_avatar::n;
use crate::rule::duel::{AiType, DeckIn};
use crate::rule::entrant::Weapon;
use crate::rule::feat::{Feat, FeatRow};
use crate::rule::reward::{CcSearch, RewardRow};
use crate::rule::{AcRow, CcRow, EcRow, Master};

const SCT_WEAPON: i64 = 0;
const SCT_EVENT: i64 = 2;
const SCT_EQUIP: i64 = 1;
const ROLE_CPU: i64 = 4;
const QUEST_ALLOC_TYPE_COST: i64 = 1;

/// `WeaponCard::WEAPON_EFFECTS` (weapon_no -> bonus name -> value).
static WEAPON_EFFECTS: LazyLock<HashMap<i64, HashMap<String, i64>>> = LazyLock::new(|| {
    let raw: HashMap<String, HashMap<String, i64>> =
        serde_json::from_str(include_str!("../../../../protocol/weapon_effects.json")).unwrap();
    raw.into_iter().map(|(k, v)| (k.parse().unwrap(), v)).collect()
});

/// The master tables, read once per server.
pub async fn load_master(pool: &DbPool) -> anyhow::Result<Master> {
    let consts: serde_json::Value =
        serde_json::from_str(include_str!("../../../../protocol/duel_constants.json")).unwrap();
    let stage_deck: Vec<Vec<i64>> = serde_json::from_value(consts["STAGE_DECK"].clone())?;
    let mut m = Master { stage_deck, ..Default::default() };
    type A = (i64, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    for (id, ut, uv, bt, bv, ev) in
        crate::db::sql::query_as::<A>("SELECT id, u_type, u_value, b_type, b_value, event_no FROM action_cards ORDER BY id")
            .fetch_all(pool)
            .await?
    {
        m.action_cards.insert(id, AcRow { id, u_type: n(ut), u_value: n(uv), b_type: n(bt), b_value: n(bv), event_no: n(ev) });
    }
    // The filler pool is `EventCard.filter(:filler => true)`: SQL `filler = 1`, not the read conversion.
    type E = (i64, Option<i64>, Option<i64>, Option<bool>);
    for (id, ev, max, filler) in
        crate::db::sql::query_as::<E>("SELECT id, event_no, max_in_deck, (filler = 1) AS filler FROM event_cards ORDER BY id")
            .fetch_all(pool)
            .await?
    {
        m.event_cards.push(EcRow { id, event_no: n(ev), max_in_deck: n(max), filler: filler.unwrap_or(false) });
    }
    type Fe = (i64, Option<i64>, Option<i64>, Option<Vec<u8>>, Option<Vec<u8>>, Option<Vec<u8>>);
    // A feat_no that is not an Integer matches no feat number (as nil).
    for (id, no, pow, da, cap, cond) in crate::db::sql::query_as::<Fe>(
        "SELECT id, CASE WHEN typeof(feat_no) = 'integer' THEN feat_no END, pow, CAST(dice_attribute AS BLOB), \
         CAST(caption AS BLOB), CAST(condition AS BLOB) FROM feats ORDER BY id",
    )
    .fetch_all(pool)
    .await?
    {
        let no = no.unwrap_or(crate::rule::feat::FEAT_NO_NIL);
        let text = |v: Option<Vec<u8>>| v.map(|b| String::from_utf8_lossy(&b).into_owned());
        let row = FeatRow { id, feat_no: no, pow, dice_attribute: text(da), caption: text(cap), condition: text(cond).unwrap_or_default() };
        m.feats.insert(id, Feat::new(row));
    }
    for (id, no, pow) in crate::db::sql::query_as::<(i64, Option<i64>, Option<i64>)>(
        "SELECT id, passive_skill_no, pow FROM passive_skills",
    )
    .fetch_all(pool)
    .await?
    {
        m.passive_skills.insert(id, (n(no), n(pow)));
    }
    for (id, parent, attr, name) in crate::db::sql::query_as::<(i64, Option<i64>, Option<String>, Option<String>)>(
        "SELECT id, NULLIF(parent_id, ''), chara_attribute, name FROM charactors",
    )
    .fetch_all(pool)
    .await?
    {
        m.charactors.insert(id, (n(parent), attr));
        m.charactor_names.insert(id, name.unwrap_or_default());
    }
    type Rd = (i64, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    type Rd2 = (Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    for (a, b) in crate::db::sql::query_as::<Rd>(
        "SELECT id, exps, gems, item_id, item_num, own_card_lv, own_card_num, random_card_rarity FROM reward_datas ORDER BY id",
    )
    .fetch_all(pool)
    .await?
    .into_iter()
    .zip(
        crate::db::sql::query_as::<Rd2>(
            "SELECT random_card_num, rare_card_lv, event_card_id, event_card_num, weapon_card_id, weapon_card_num \
             FROM reward_datas ORDER BY id",
        )
        .fetch_all(pool)
        .await?,
    ) {
        m.reward_datas.insert(
            a.0,
            RewardRow {
                exps: a.1,
                gems: a.2,
                item_id: a.3,
                item_num: a.4,
                own_card_lv: a.5,
                own_card_num: a.6,
                random_card_rarity: a.7,
                random_card_num: b.0,
                rare_card_lv: b.1,
                event_card_id: b.2,
                event_card_num: b.3,
                weapon_card_id: b.4,
                weapon_card_num: b.5,
            },
        );
    }
    for (id, name, rarity, level, cid) in crate::db::sql::query_as::<(i64, Option<String>, Option<i64>, Option<i64>, Option<i64>)>(
        "SELECT id, name, rarity, level, charactor_id FROM chara_cards WHERE id BETWEEN 1 AND 1000 ORDER BY id",
    )
    .fetch_all(pool)
    .await?
    {
        m.cc_search.push(CcSearch { id, name, rarity, level, charactor_id: cid });
    }
    for id in [crate::rule::passives::TRANSFORM_OF_FIRE_CARD_ID] {
        // Only the offline fallback: online the card is read when the
        // transformation fires, so bad card data fails only that duel.
        if let Ok(Some(row)) = chara_card(pool, &m, id).await {
            m.transform_cards.insert(id, row);
        }
    }
    Ok(m)
}

/// A CharaCard with its feat and passive inventories, read from the
/// database for the master data (offline tools).
pub async fn chara_card(pool: &DbPool, m: &Master, id: i64) -> anyhow::Result<Option<CcRow>> {
    type C = (i64, Option<String>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    let Some(r) = crate::db::sql::query_as::<C>(
        "SELECT id, name, level, hp, ap, dp, rarity, kind, deck_cost, charactor_id FROM chara_cards WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    else {
        return Ok(None);
    };
    let feats: Vec<(i64,)> = crate::db::sql::query_as("SELECT feat_id FROM feat_inventories WHERE chara_card_id = ? ORDER BY id")
        .bind(id)
        .fetch_all(pool)
        .await?;
    let passives: Vec<(i64,)> =
        crate::db::sql::query_as("SELECT passive_skill_id FROM passive_skill_inventories WHERE chara_card_id = ? ORDER BY id")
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
        // `init_card`: `f.feat.feat_no` / `s.passive_skill.passive_skill_no` raise for a missing row.
        feats: feats
            .into_iter()
            .map(|f| match m.feats.get(&f.0) {
                Some(x) => Ok((x.row.feat_no, f.0)),
                None => Err(anyhow::anyhow!("undefined method `feat_no' for nil:NilClass")),
            })
            .collect::<anyhow::Result<_>>()?,
        passives: passives
            .into_iter()
            .map(|p| match m.passive_skills.get(&p.0) {
                Some(x) => Ok((x.0, p.0)),
                None => Err(anyhow::anyhow!("undefined method `passive_skill_no' for nil:NilClass")),
            })
            .collect::<anyhow::Result<_>>()?,
    }))
}

/// A deck's chara card as `init_card` reads it: the cached row, then
/// `feat_inventories` (`f.feat.feat_no`) and `passive_skill_inventories`
/// (`s.passive_skill.passive_skill_no`), each `many_to_one` read through
/// the model cache.
pub async fn cc_row(pool: &DbPool, c: &crate::db::avatar::CharaCardRow) -> anyhow::Result<CcRow> {
    use crate::db::model_cache as mc;
    let r = &c.row;
    let feats: Vec<(Option<i64>,)> = crate::db::sql::query_as("SELECT feat_id FROM feat_inventories WHERE chara_card_id = ? ORDER BY id")
        .bind(c.id)
        .fetch_all(pool)
        .await?;
    let mut fs = Vec::new();
    for (f,) in feats {
        let Some(row) = mc::lookup_opt(pool, &mc::FEAT, f).await? else {
            anyhow::bail!("undefined method `feat_no' for nil:NilClass")
        };
        fs.push((row.opt_i64("feat_no")?.unwrap_or(crate::rule::feat::FEAT_NO_NIL), row.i64("id")?));
    }
    let passives: Vec<(Option<i64>,)> =
        crate::db::sql::query_as("SELECT passive_skill_id FROM passive_skill_inventories WHERE chara_card_id = ? ORDER BY id")
            .bind(c.id)
            .fetch_all(pool)
            .await?;
    let mut ps = Vec::new();
    for (p,) in passives {
        let Some(row) = mc::lookup_opt(pool, &mc::PASSIVE_SKILL, p).await? else {
            anyhow::bail!("undefined method `passive_skill_no' for nil:NilClass")
        };
        ps.push((n(row.opt_i64("passive_skill_no")?), row.i64("id")?));
    }
    Ok(CcRow {
        id: c.id,
        name: r.opt_str("name")?.unwrap_or_default(),
        level: n(r.opt_i64("level")?),
        hp: n(r.opt_i64("hp")?),
        ap: n(r.opt_i64("ap")?),
        dp: n(r.opt_i64("dp")?),
        rarity: n(r.opt_i64("rarity")?),
        kind: n(c.kind),
        deck_cost: n(c.deck_cost),
        charactor_id: n(c.charactor_id),
        feats: fs,
        passives: ps,
    })
}

/// `CharaCardDeck#cards`: chara card ids by inventory position.
pub async fn deck_card_ids(pool: &DbPool, deck_id: i64) -> anyhow::Result<Vec<i64>> {
    Ok(deck_cards(pool, deck_id).await?.into_iter().map(|c| c.id).collect())
}

/// `CharaCardDeck#cards`: `ret << c if c` over `CharaCard[i.chara_card_id]`
/// by inventory position, so inventories whose chara card is missing are left out.
pub async fn deck_cards(pool: &DbPool, deck_id: i64) -> anyhow::Result<Vec<crate::db::avatar::CharaCardRow>> {
    let mut rows: Vec<(Option<i64>, Option<i64>)> = crate::db::sql::query_as(
        "SELECT ci.position, ci.chara_card_id FROM card_inventories ci WHERE ci.chara_card_deck_id = ? ORDER BY ci.id",
    )
    .bind(deck_id)
    .fetch_all(pool)
    .await?;
    // A nil position hits the `positon` typo in the sort, which compares only with two or more.
    if rows.len() > 1 && rows.iter().any(|r| r.0.is_none()) {
        anyhow::bail!("undefined method `positon=' for CardInventory");
    }
    rows.sort_by_key(|r| r.0);
    let cards = crate::db::avatar::deck_cards_of(pool, rows.into_iter().map(|r| r.1).collect()).await?;
    Ok(cards.into_iter().flatten().collect())
}

/// `(WEAPON_EFFECTS[no][k] || 0) if WEAPON_EFFECTS[no]`; a missing entry is
/// marked `nil_effect` and only raises where the entrant adds it up.
fn weapon_effect(no: i64, k: &str) -> i64 {
    WEAPON_EFFECTS.get(&no).map_or(0, |e| e.get(k).copied().unwrap_or(0))
}

/// The deck `MultiDuel.new` gets: `deck.cards`, `deck.event_cards`,
/// `deck.weapon_cards`, `deck.equip_cards` (each reading its cards through
/// the model cache), then the Entrant's `w.get_passive_id(ai)` of each weapon.
pub async fn load_deck(pool: &DbPool, _m: &Master, deck_id: i64, ai: AiType) -> anyhow::Result<DeckIn> {
    use crate::db::model_cache as mc;
    // `deck.cards` refreshes the deck first: a deleted deck raises.
    let alive: Option<i64> = crate::db::sql::query_scalar("SELECT id FROM chara_card_decks WHERE id = ?").bind(deck_id).fetch_optional(pool).await?;
    if alive.is_none() {
        anyhow::bail!("Record not found");
    }
    cpu_deck_cards_reload(pool, deck_id).await?;
    let mut cards = vec![];
    for c in deck_cards(pool, deck_id).await? {
        cards.push(cc_row(pool, &c).await?);
    }
    type S = (i64, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    let mut slots: Vec<S> = crate::db::sql::query_as(
        "SELECT id, kind, card_id, deck_position, card_position, exp FROM chara_card_slot_inventories WHERE chara_card_deck_id = ? \
         ORDER BY id",
    )
    .bind(deck_id)
    .fetch_all(pool)
    .await?;
    // `chara_card_slot_inventories.sort{ |a,b| a.card_position <=> b.card_position}`
    let some = slots.iter().filter(|s| s.4.is_some()).count();
    if some != 0 && some != slots.len() {
        anyhow::bail!("comparison of Unlight::CharaCardSlotInventory with Unlight::CharaCardSlotInventory failed");
    }
    slots.sort_by_key(|s| s.4);
    let pos = |dpos: Option<i64>| dpos.and_then(|dp| crate::db::live_avatar::ruby_index(3, dp));
    // event_cards
    let mut event_cards: Vec<Vec<EcRow>> = vec![vec![]; 3];
    for &(_, kind, cid, dpos, _, _) in &slots {
        if kind != Some(SCT_EVENT) {
            continue;
        }
        let Some(dp) = pos(dpos) else { continue };
        if mc::lookup_opt(pool, &mc::EVENT_CARD, cid).await?.is_some() {
            if let Some(r) = mc::lookup_opt(pool, &mc::EVENT_CARD, cid).await? {
                event_cards[dp].push(crate::rule::live::ec_of(&r));
            }
        }
    }
    // weapon_cards: a combined slot is pushed itself, a plain one as its WeaponCard.
    enum W {
        Slot(i64),
        Card(mc::Row),
    }
    let mut weapons: Vec<Vec<W>> = vec![vec![], vec![], vec![]];
    for &(id, kind, cid, dpos, _, exp) in &slots {
        if kind != Some(SCT_WEAPON) {
            continue;
        }
        let Some(dp) = pos(dpos) else { continue };
        let Some(exp) = exp else { anyhow::bail!("undefined method `>' for nil:NilClass") };
        if exp > 0 {
            if mc::lookup_opt(pool, &mc::WEAPON_CARD, cid).await?.is_some() {
                weapons[dp].push(W::Slot(id));
            }
        } else if mc::lookup_opt(pool, &mc::WEAPON_CARD, cid).await?.is_some() {
            if let Some(r) = mc::lookup_opt(pool, &mc::WEAPON_CARD, cid).await? {
                weapons[dp].push(W::Card(r));
            }
        }
    }
    // equip_cards
    for &(_, kind, cid, dpos, _, _) in &slots {
        if kind != Some(SCT_EQUIP) || pos(dpos).is_none() {
            continue;
        }
        if mc::lookup_opt(pool, &mc::EQUIP_CARD, cid).await?.is_some() {
            mc::lookup_opt(pool, &mc::EQUIP_CARD, cid).await?;
        }
    }
    let quest_like = matches!(ai, AiType::QuestAi | AiType::ProfoundAi);
    let mut weapon_cards: Vec<Option<Vec<Weapon>>> = vec![Some(vec![]), Some(vec![]), Some(vec![])];
    for (dp, ws) in weapons.into_iter().enumerate() {
        for w in ws {
            let w = match w {
                W::Slot(id) => {
                    let Some(mut slot) = Slot::load(pool, id).await? else { continue };
                    let add = |b: i64, a: i64| if quest_like { b + a } else { b };
                    let (sap, sdp, aap, adp) = (slot.get(F::BaseSap), slot.get(F::BaseSdp), slot.get(F::BaseAap), slot.get(F::BaseAdp));
                    let (xs, xd, xa, xad) = (slot.get(F::AddSap), slot.get(F::AddSdp), slot.get(F::AddAap), slot.get(F::AddAdp));
                    // `get_passive_id(ai)`: the card's passives, plus the combine ones for a quest or raid.
                    let passive = if quest_like { slot.all_passive_id(pool).await? } else { slot.card_passive_ids(pool).await? };
                    Weapon {
                        sword_ap: add(sap, xs),
                        sword_dp: add(sdp, xd),
                        arrow_ap: add(aap, xa),
                        arrow_dp: add(adp, xad),
                        passive: Some(passive),
                        ..Default::default()
                    }
                }
                W::Card(r) => {
                    let no = n(r.opt_i64("weapon_no")?);
                    Weapon {
                        sword_ap: weapon_effect(no, "sword_ap"),
                        sword_dice_bonus: weapon_effect(no, "sword_dice_bonus"),
                        sword_dp: weapon_effect(no, "sword_dp"),
                        sword_deffence_dice_bonus: weapon_effect(no, "sword_deffence_dice_bonus"),
                        arrow_ap: weapon_effect(no, "arrow_ap"),
                        arrow_dice_bonus: weapon_effect(no, "arrow_dice_bonus"),
                        arrow_dp: weapon_effect(no, "arrow_dp"),
                        arrow_deffence_dice_bonus: weapon_effect(no, "arrow_deffence_dice_bonus"),
                        passive: Some(crate::db::card_cache::weapon_passive_id(pool, &r).await?),
                        nil_effect: !WEAPON_EFFECTS.contains_key(&no),
                    }
                }
            };
            weapon_cards[dp].as_mut().unwrap().push(w);
        }
    }
    Ok(DeckIn { cards, event_cards, weapon_cards })
}

/// `Player.get_cpu_player.current_avatar.id`: a random CPU player, kept in
/// the shared cache `cpu_player`. Without any CPU player Ruby creates one and
/// then raises in `Avatar.regist("CPU", id, [], [])`.
pub async fn cpu_avatar_id(pool: &DbPool) -> anyhow::Result<Option<i64>> {
    let pid = cpu_player_id(pool).await?;
    // current_avatar: avatars[0], or an unsaved Avatar.new (id nil).
    Ok(crate::db::sql::query_scalar("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1").bind(pid).fetch_optional(pool).await?)
}

/// `Player.get_cpu_player` (`AI.player`): the cached random CPU player's id.
pub async fn cpu_player_id(pool: &DbPool) -> anyhow::Result<i64> {
    let pid = match crate::db::model_cache::cached_id(pool, "cpu_player").await? {
        Some(p) => p,
        None => {
            let ai: Vec<i64> =
                crate::db::sql::query_scalar("SELECT id FROM players WHERE role = ? ORDER BY id").bind(ROLE_CPU).fetch_all(pool).await?;
            if ai.is_empty() {
                let (st_c, st_u) = crate::time::save_stamps();
                crate::db::sql::query(
                    "INSERT INTO players (name, role, email, salt, created_at, updated_at) VALUES ('CPU', ?, 'auto_create_mska@be.to', '6600342d86408afb5b82', ?, ?)",
                )
                .bind(ROLE_CPU)
                .bind(&st_c)
                .bind(&st_u)
                .execute(pool)
                .await?;
                anyhow::bail!("undefined method `charactor_id' for nil:NilClass");
            }
            let p = ai[crate::rule::rng::kernel_below(ai.len() as u64) as usize];
            crate::db::model_cache::set_obj(pool, "cpu_player", "Unlight::Player", "players", p, 0).await?;
            p
        }
    };
    Ok(pid)
}

/// `CharaCardDeck.get_cpu_deck(no, player)`: the deck id of `Monster: <id>`.
/// `deck_cost` is the player's current deck cost (for cost allocation).
/// `AI.init`: the process's first `AI.chara_card_deck` looks decks 0 to 3 up
/// first (deck 0 never is in `@@CPU_DECK`, so it reads the CPU player).
pub async fn ai_init(pool: &DbPool) -> anyhow::Result<()> {
    static INIT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if INIT.load(std::sync::atomic::Ordering::SeqCst) {
        return Ok(());
    }
    for n in 0..4 {
        cpu_deck_id(pool, n, None).await?;
    }
    INIT.store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

/// The player whose deck cost a cost-allocated CPU data reads:
/// `player.current_avatar` (its id and `current_deck`).
#[derive(Clone, Copy)]
pub struct CostAvatar {
    pub avatar_id: i64,
    pub current_deck: Option<i64>,
}

/// `avatar.chara_card_decks[avatar.current_deck].current_cost`.
async fn cost_of(pool: &DbPool, a: CostAvatar) -> anyhow::Result<i64> {
    let Some(cur) = a.current_deck else { anyhow::bail!("no implicit conversion from nil to integer") };
    let decks: Vec<i64> = crate::db::sql::query_scalar("SELECT id FROM chara_card_decks WHERE avatar_id = ? ORDER BY id")
        .bind(a.avatar_id)
        .fetch_all(pool)
        .await?;
    let Some(deck) = crate::db::live_avatar::ruby_index(decks.len(), cur).map(|i| decks[i]) else {
        anyhow::bail!("undefined method `current_cost' for nil:NilClass")
    };
    crate::db::avatar::deck_current_cost(pool, a.avatar_id, deck).await
}

/// `CpuCardData#get_allocation_id(player)` (with a player) and the CPU deck of the result.
pub async fn cpu_deck_id(pool: &DbPool, no: i64, player: Option<CostAvatar>) -> anyhow::Result<Option<i64>> {
    // `CpuCardData[no]`
    let ccd: Option<(Option<i64>, Option<String>)> =
        match crate::db::model_cache::lookup(pool, &crate::db::model_cache::CPU_CARD_DATA, no).await? {
            Some(r) => Some((r.opt_i64("allocation_type")?, r.opt_str("chara_card_id")?)),
            None => None,
        };
    let mut alloc = no;
    if let (Some((Some(QUEST_ALLOC_TYPE_COST), ids)), Some(player)) = (&ccd, player) {
        static COND: std::sync::LazyLock<regex::Regex> =
            // Ruby's `\d` is ASCII only.
            std::sync::LazyLock::new(|| regex::Regex::new(r"([0-9~]+):([0-9]+)").unwrap());
        let Some(ids) = ids.as_deref() else { anyhow::bail!("undefined method `split' for nil:NilClass") };
        // `split(",").map{ |s| s.scan(/([\d~]+):(\d+)/)[0] }`: every condition is scanned first.
        let conds: Vec<Option<(String, String)>> = crate::db::achievement::ruby_split(ids, ",")
            .into_iter()
            .map(|c| COND.captures(c).map(|m| (m[1].to_string(), m[2].to_string())))
            .collect();
        let mut found = 0;
        for cond in conds {
            let Some((range, id)) = cond else { anyhow::bail!("undefined method `[]' for nil:NilClass") };
            let mut r = range.splitn(2, '~').map(crate::db::achievement::ruby_to_i);
            let (lo, hi) = (r.next().unwrap_or(0), r.next());
            let cost = cost_of(pool, player).await?;
            // check_condition: `range[1] == 0`, else `range[0] <= value && value <= range[1]`.
            let hit = match hi {
                Some(0) => lo < cost,
                Some(hi) => lo <= cost && cost <= hi,
                None if lo <= cost => anyhow::bail!("comparison of Integer with nil failed"),
                None => false,
            };
            if hit {
                found = crate::db::achievement::ruby_to_i(&id);
                break;
            }
        }
        alloc = if found > 0 { found } else { no };
    }
    // `@@CPU_DECK[ccd_id] && @@CPU_DECK[ccd_id].card_inventories.length > 0`:
    // the kept object loads its inventories once and answers from them after
    // that, also when another process has deleted the deck (its `cards`
    // refresh raises later, in `load_deck`).
    let cached = CPU_DECK.lock().unwrap().get(&alloc).cloned();
    if let Some(e) = cached {
        let invs = match e.invs {
            Some(v) => v,
            None => {
                let v = cpu_deck_inventories(pool, e.deck).await?;
                if let Some(x) = CPU_DECK.lock().unwrap().get_mut(&alloc) {
                    x.invs = Some(v.clone());
                }
                v
            }
        };
        if !invs.is_empty() {
            return Ok(Some(e.deck));
        }
    }
    let cpu = cpu_avatar_id(pool).await?;
    Ok(crate::db::sql::query_scalar("SELECT id FROM chara_card_decks WHERE avatar_id IS ? AND name = ? ORDER BY id LIMIT 1")
        .bind(cpu)
        .bind(format!("Monster: {alloc}"))
        .fetch_optional(pool)
        .await?)
}

/// Ruby `str.split(/\+/)`: trailing empty fields are dropped.
fn ruby_split<'a>(s: &'a str, sep: char) -> Vec<&'a str> {
    let mut v: Vec<&str> = s.split(sep).collect();
    while v.last() == Some(&"") {
        v.pop();
    }
    v
}

/// `CpuCardData#weapon_cards_id` (and equip/event): `[[],[],[]]` filled from `a/b+c/d`.
fn cpu_slot_ids(s: &str) -> anyhow::Result<Vec<Vec<i64>>> {
    let mut ret = vec![Vec::new(), Vec::new(), Vec::new()];
    for (i, part) in ruby_split(s, '+').into_iter().enumerate() {
        for c in ruby_split(part, '/') {
            let c = crate::db::achievement::ruby_to_i(c);
            if c != 0 {
                let Some(r) = ret.get_mut(i) else { anyhow::bail!("undefined method `<<' for nil:NilClass") };
                r.push(c);
            }
        }
    }
    Ok(ret)
}

/// A deck's `cards_id`: the deck's existing chara cards by `position`
/// (`CharaCard[...]` through the model cache).
pub(crate) async fn deck_cards_id(pool: &DbPool, deck: i64) -> anyhow::Result<Vec<i64>> {
    cpu_deck_cards_reload(pool, deck).await?;
    let rows: Vec<(Option<i64>, Option<i64>)> = crate::db::sql::query_as(
        "SELECT ci.position, ci.chara_card_id FROM card_inventories ci WHERE ci.chara_card_deck_id = ? ORDER BY ci.id",
    )
    .bind(deck)
    .fetch_all(pool)
    .await?;
    let cards = crate::db::avatar::deck_cards_of(pool, deck_cards_order(rows)?).await?;
    Ok(cards.into_iter().flatten().map(|c| c.id).collect())
}

/// The chara card ids of a deck's (position, chara_card_id) rows in `cards`' order.
fn deck_cards_order(rows: Vec<(Option<i64>, Option<i64>)>) -> anyhow::Result<Vec<Option<i64>>> {
    // A nil position hits the `positon` typo in `cards`' sort, which compares only with two or more.
    if rows.len() > 1 && rows.iter().any(|r| r.0.is_none()) {
        anyhow::bail!("undefined method `positon=' for CardInventory");
    }
    let mut set: Vec<(Option<i64>, Option<i64>)> = rows;
    set.sort_by_key(|r| r.0);
    Ok(set.into_iter().map(|r| r.1).collect())
}

/// A deck's `weapon_cards_id` / `equip_cards_id` / `event_cards_id` (slot `kind`).
async fn deck_slot_ids(pool: &DbPool, deck: i64, kind: i64) -> anyhow::Result<Vec<Vec<i64>>> {
    let rows: Vec<(Option<i64>, Option<i64>, Option<i64>, Option<i64>)> = crate::db::sql::query_as(
        "SELECT card_position, deck_position, kind, card_id FROM chara_card_slot_inventories WHERE chara_card_deck_id = ? ORDER BY id",
    )
    .bind(deck)
    .fetch_all(pool)
    .await?;
    slot_ids_of(rows, kind)
}

/// `deck_slot_ids` over a deck's (card_position, deck_position, kind, card_id) rows by id.
fn slot_ids_of(mut rows: Vec<(Option<i64>, Option<i64>, Option<i64>, Option<i64>)>, kind: i64) -> anyhow::Result<Vec<Vec<i64>>> {
    // `sort{ |a,b| a.card_position <=> b.card_position }`: nil against an Integer raises.
    let some = rows.iter().filter(|r| r.0.is_some()).count();
    if some != 0 && some != rows.len() {
        anyhow::bail!("comparison of Unlight::CharaCardSlotInventory with Unlight::CharaCardSlotInventory failed");
    }
    rows.sort_by_key(|r| r.0);
    let mut ret = vec![Vec::new(), Vec::new(), Vec::new()];
    for (_, dp, k, card) in rows {
        let Some(dp) = dp else { continue };
        let idx = if dp < 0 { dp + 3 } else { dp };
        if k == Some(kind) && (0..3).contains(&idx) {
            ret[idx as usize].push(card.unwrap_or(0));
        }
    }
    Ok(ret)
}

/// `CharaCardDeck#complete_destroy`: drops the deck and its chara card
/// inventories (its slot inventories stay behind).
/// Each `destroy` raises when its row is already gone (another server
/// rebuilding the same decks), and so does the `refresh`.
async fn complete_destroy(pool: &DbPool, deck: i64) -> anyhow::Result<()> {
    let cards: Vec<i64> = crate::db::sql::query_scalar("SELECT id FROM card_inventories WHERE chara_card_deck_id = ? ORDER BY id")
        .bind(deck)
        .fetch_all(pool)
        .await?;
    for c in cards {
        crate::db::exec_one(pool, crate::db::sql::query("DELETE FROM card_inventories WHERE id = ?").bind(c), "delete").await?;
    }
    let refresh = |pool: &DbPool| {
        let pool = pool.clone();
        async move {
            let here: Option<i64> = crate::db::sql::query_scalar("SELECT id FROM chara_card_decks WHERE id = ?").bind(deck).fetch_optional(&pool).await?;
            if here.is_none() {
                anyhow::bail!("Record not found");
            }
            anyhow::Ok(())
        }
    };
    refresh(pool).await?;
    // `self.destroy`: before_destroy (no cards left; `refresh`) and the DELETE in one transaction.
    let began = crate::db::transaction_begin(pool).await?;
    let r = async {
        refresh(pool).await?;
        crate::db::exec_one(pool, crate::db::sql::query("DELETE FROM chara_card_decks WHERE id = ?").bind(deck), "delete").await
    }
    .await;
    crate::db::transaction_end(pool, began, r).await
}

/// `CharaCardDeck.initialize_CPU_deck`, run when the Game, Quest, Raid and
/// Watch servers start: keeps one `Monster: <id>` deck of the CPU avatar in
/// step with each `CpuCardData`.
pub async fn initialize_cpu_decks(pool: &DbPool) -> anyhow::Result<()> {
    const SCT_WEAPON: i64 = 0;
    const SCT_EQUIP: i64 = 1;
    const SCT_EVENT: i64 = 2;
    // `CpuCardData.all.each`: with no CPU data the CPU player is never looked up.
    let n_ccd: i64 = crate::db::sql::query_scalar("SELECT count(*) FROM cpu_card_datas").fetch_one(pool).await?;
    if n_ccd == 0 {
        return Ok(());
    }
    // `get_cpu_player.current_avatar.id`: creating the CPU player raises (Avatar.regist with no
    // cards); a CPU player without an avatar gives an unsaved Avatar.new, whose id is nil
    // (`avatar_id IS NULL`).
    let cpu = cpu_avatar_id(pool).await?;
    let ccds: Vec<(i64, Option<String>, Option<String>, Option<String>, Option<String>)> = crate::db::sql::query_as(
        "SELECT id, chara_card_id, weapon_card_id, equip_card_id, event_card_id FROM cpu_card_datas ORDER BY id",
    )
    .fetch_all(pool)
    .await?;
    let pre = CpuDeckPreload::load(pool, cpu).await?;
    for (id, cc, wc, qc, ec) in ccds {
        let s = |v: &Option<String>| -> anyhow::Result<String> {
            v.clone().ok_or_else(|| anyhow::anyhow!("undefined method `split' for nil:NilClass"))
        };
        let name = format!("Monster: {id}");
        let decks: Vec<i64> = pre.decks.get(&name).cloned().unwrap_or_default();
        // `chara_cards_id` is the Integer 1001 for an empty field, never equal to a deck's list;
        // a nil field raises where it is first read (the check of an existing deck, or create_cpu_card).
        let chara_cards_id = || -> anyhow::Result<Option<Vec<i64>>> {
            let cc = s(&cc)?;
            Ok(if cc.is_empty() { None } else { Some(ruby_split(&cc, '+').into_iter().map(crate::db::achievement::ruby_to_i).collect()) })
        };
        let mut keep = None;
        let mut created = false;
        if let Some(&first) = decks.first() {
            let cards = chara_cards_id()?;
            let same = match &cards {
                Some(c) => {
                    pre.deck_cards_id(pool, first).await? == *c
                        && pre.slot_ids(first, SCT_EQUIP)? == cpu_slot_ids(&s(&qc)?)?
                        && pre.slot_ids(first, SCT_WEAPON)? == cpu_slot_ids(&s(&wc)?)?
                        && pre.slot_ids(first, SCT_EVENT)? == cpu_slot_ids(&s(&ec)?)?
                }
                None => false,
            };
            if same {
                keep = Some(first);
                for &d in &decks[1..] {
                    complete_destroy(pool, d).await?;
                }
            } else {
                for &d in &decks {
                    complete_destroy(pool, d).await?;
                }
            }
        }
        if keep.is_none() {
            let now = crate::time::format(crate::time::now());
            let (st_c, st_u) = crate::time::save_stamps();
            let deck = crate::db::sql::query("INSERT INTO chara_card_decks (name, avatar_id, created_at, updated_at) VALUES (?, ?, ?, ?)")
                .bind(&name)
                .bind(cpu)
                .bind(&st_c)
                .bind(&st_u)
                .execute(pool)
                .await?
                .last_insert_rowid();
            // `create` reads the new row back (raising when it is gone), then `ret.save`
            // writes the whole row again with a new updated_at.
            let here: Option<i64> = crate::db::sql::query_scalar("SELECT id FROM chara_card_decks WHERE id = ?").bind(deck).fetch_optional(pool).await?;
            if here.is_none() {
                anyhow::bail!("Record not found");
            }
            crate::db::require_one(
                crate::db::sql::query("UPDATE chara_card_decks SET updated_at = ? WHERE id = ?")
                    .bind(crate::time::format(crate::time::now()))
                    .bind(deck)
                    .execute(pool)
                    .await?
                    .rows_affected(),
                "update",
            )?;
            let Some(cards) = chara_cards_id()? else { anyhow::bail!("undefined method `each_index' for 1001:Integer") };
            for (i, c) in cards.iter().enumerate() {
                let (st_c, st_u) = crate::time::save_stamps();
                crate::db::sql::query("INSERT INTO card_inventories (chara_card_deck_id, chara_card_id, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
                    .bind(deck)
                    .bind(c)
                    .bind(i as i64)
                    .bind(&st_c)
                    .bind(&st_u)
                    .execute(pool)
                    .await?;
            }
            for (kind, src) in [(SCT_WEAPON, &wc), (SCT_EQUIP, &qc), (SCT_EVENT, &ec)] {
                for (i, ids) in cpu_slot_ids(&s(src)?)?.iter().enumerate() {
                    for (j, c) in ids.iter().enumerate() {
                        crate::db::sql::query(
                            "INSERT INTO chara_card_slot_inventories (chara_card_deck_id, card_id, kind, deck_position, card_position, updated_at) \
                             VALUES (?, ?, ?, ?, ?, ?)",
                        )
                        .bind(deck)
                        .bind(c)
                        .bind(kind)
                        .bind(i as i64)
                        .bind(j as i64)
                        .bind(&now)
                        .execute(pool)
                        .await?;
                    }
                }
            }
            keep = Some(deck);
            created = true;
        }
        // `@@CPU_DECK[ccd.id] = ret`. A kept deck loaded its inventories in
        // `check_CPU_deck`; a created one loads them at its first `get_cpu_deck`.
        if let Some(d) = keep {
            let invs = if created { None } else { Some(pre.inventories(d)) };
            CPU_DECK.lock().unwrap().insert(id, CpuDeckEntry { deck: d, invs });
        }
    }
    Ok(())
}

/// The CPU avatar's decks with their card and slot inventories, read in a few queries
/// before `initialize_cpu_decks` walks the CpuCardData. The walk reads a deck only
/// before it changes anything of that deck (a destroyed deck is not read again, a
/// created one is not read at all), so these rows are the ones the per-deck queries
/// read; reading them at once saves about 11,000 database round trips at start.
struct CpuDeckPreload {
    /// `chara_card_decks` of the avatar by name, ids in order.
    decks: HashMap<String, Vec<i64>>,
    /// `card_inventories` by deck: (id, position, chara_card_id) by id.
    cards: HashMap<i64, Vec<(i64, Option<i64>, Option<i64>)>>,
    /// `chara_card_slot_inventories` by deck: (card_position, deck_position, kind, card_id) by id.
    slots: HashMap<i64, Vec<(Option<i64>, Option<i64>, Option<i64>, Option<i64>)>>,
    /// The `CharaCard` rows of those inventories.
    chara_cards: HashMap<i64, crate::db::rmarshal::RVal>,
}

impl CpuDeckPreload {
    async fn load(pool: &DbPool, cpu: Option<i64>) -> anyhow::Result<Self> {
        let mut decks: HashMap<String, Vec<i64>> = HashMap::new();
        let rows: Vec<(i64, Option<String>)> = crate::db::sql::query_as("SELECT id, name FROM chara_card_decks WHERE avatar_id IS ? ORDER BY id")
            .bind(cpu)
            .fetch_all(pool)
            .await?;
        for (id, name) in rows {
            if let Some(name) = name {
                decks.entry(name).or_default().push(id);
            }
        }
        let mut cards: HashMap<i64, Vec<(i64, Option<i64>, Option<i64>)>> = HashMap::new();
        let rows: Vec<(Option<i64>, i64, Option<i64>, Option<i64>)> = crate::db::sql::query_as(
            "SELECT ci.chara_card_deck_id, ci.id, ci.position, ci.chara_card_id FROM card_inventories ci \
             WHERE ci.chara_card_deck_id IN (SELECT id FROM chara_card_decks WHERE avatar_id IS ?) ORDER BY ci.id",
        )
        .bind(cpu)
        .fetch_all(pool)
        .await?;
        let mut card_ids = Vec::new();
        for (deck, id, pos, cc) in rows {
            let Some(deck) = deck else { continue };
            card_ids.extend(cc);
            cards.entry(deck).or_default().push((id, pos, cc));
        }
        let mut slots: HashMap<i64, Vec<(Option<i64>, Option<i64>, Option<i64>, Option<i64>)>> = HashMap::new();
        let rows: Vec<(Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>)> = crate::db::sql::query_as(
            "SELECT chara_card_deck_id, card_position, deck_position, kind, card_id FROM chara_card_slot_inventories \
             WHERE chara_card_deck_id IN (SELECT id FROM chara_card_decks WHERE avatar_id IS ?) ORDER BY id",
        )
        .bind(cpu)
        .fetch_all(pool)
        .await?;
        for (deck, cp, dp, k, card) in rows {
            let Some(deck) = deck else { continue };
            slots.entry(deck).or_default().push((cp, dp, k, card));
        }
        let chara_cards = crate::db::model_cache::prefetch(pool, &crate::db::model_cache::CHARA_CARD, &card_ids).await?;
        Ok(Self { decks, cards, slots, chara_cards })
    }

    /// `deck_cards_id` of a deck read from these rows.
    async fn deck_cards_id(&self, pool: &DbPool, deck: i64) -> anyhow::Result<Vec<i64>> {
        cpu_deck_cards_reload(pool, deck).await?;
        let rows = self.cards.get(&deck).map(|v| v.iter().map(|&(_, pos, cc)| (pos, cc)).collect()).unwrap_or_default();
        let cards = crate::db::avatar::deck_cards_of_prefetched(pool, deck_cards_order(rows)?, &self.chara_cards).await?;
        Ok(cards.into_iter().flatten().map(|c| c.id).collect())
    }

    /// `deck_slot_ids` of a deck read from these rows.
    fn slot_ids(&self, deck: i64, kind: i64) -> anyhow::Result<Vec<Vec<i64>>> {
        slot_ids_of(self.slots.get(&deck).cloned().unwrap_or_default(), kind)
    }

    /// `cpu_deck_inventories` of a deck read from these rows.
    fn inventories(&self, deck: i64) -> Vec<(i64, Option<i64>)> {
        self.cards.get(&deck).map(|v| v.iter().map(|&(id, _, cc)| (id, cc)).collect()).unwrap_or_default()
    }
}

/// An `@@CPU_DECK` object: the deck id and its `card_inventories` once loaded.
#[derive(Clone)]
struct CpuDeckEntry {
    deck: i64,
    invs: Option<Vec<(i64, Option<i64>)>>,
}

/// `@@CPU_DECK`: the CPU deck objects by CpuCardData id.
static CPU_DECK: std::sync::Mutex<std::collections::BTreeMap<i64, CpuDeckEntry>> = std::sync::Mutex::new(std::collections::BTreeMap::new());

/// `deck.card_inventories` loaded now: (id, chara_card_id) by id.
async fn cpu_deck_inventories(pool: &DbPool, deck: i64) -> anyhow::Result<Vec<(i64, Option<i64>)>> {
    Ok(crate::db::sql::query_as("SELECT id, chara_card_id FROM card_inventories WHERE chara_card_deck_id = ? ORDER BY id")
        .bind(deck)
        .fetch_all(pool)
        .await?)
}

/// `cards` on a kept `@@CPU_DECK` object: its refresh clears the
/// association cache and `cards` loads `card_inventories` again, so later
/// `card_inventories.length` tests and boss names read these rows.
/// Once a kept object's rows are empty, `get_cpu_deck` hands out a new object
/// found by name, whose refresh leaves the kept (empty) one as it is.
pub(crate) async fn cpu_deck_cards_reload(pool: &DbPool, deck: i64) -> anyhow::Result<()> {
    let live = |e: &CpuDeckEntry| e.deck == deck && e.invs.as_ref().is_none_or(|v| !v.is_empty());
    let kept = CPU_DECK.lock().unwrap().values().any(live);
    if kept {
        let v = cpu_deck_inventories(pool, deck).await?;
        for e in CPU_DECK.lock().unwrap().values_mut().filter(|e| live(e)) {
            e.invs = Some(v.clone());
        }
    }
    Ok(())
}

/// `get_cpu_deck(...).card_inventories` of a deck `cpu_deck_id` returned: the
/// kept object's loaded rows, or the rows of a deck found by name now.
pub async fn cpu_deck_card_inventories(pool: &DbPool, deck: i64) -> anyhow::Result<Vec<(i64, Option<i64>)>> {
    let kept = CPU_DECK.lock().unwrap().values().find(|e| e.deck == deck && e.invs.as_ref().is_some_and(|v| !v.is_empty())).cloned();
    match kept {
        Some(e) => Ok(e.invs.unwrap()),
        None => cpu_deck_inventories(pool, deck).await,
    }
}

/// `CpuCardData[id].treasure_items` (`None` without the CpuCardData):
/// `MonsterTreasureInventory#get_treasure` of each inventory by step.
/// `MonsterTreasureInventory#get_treasure` of one inventory with its TreasureData:
/// `{:step, :item}`; nil values stay nil.
pub fn treasure_item(tt: Option<i64>, slot: Option<i64>, value: Option<i64>, num: Option<i64>, step: Option<i64>) -> anyhow::Result<(i64, [Option<i64>; 3])> {
    use crate::rule::reward::{EVENT_CARD, ITEM, RANDOM_CARD, WEAPON_CARD};
    const TG_CHARA_CARD: i64 = 1;
    const TG_SLOT_CARD: i64 = 2;
    const TG_AVATAR_ITEM: i64 = 3;
    let step = step.unwrap_or(0);
    Ok(match tt {
        Some(TG_CHARA_CARD) => (step, [Some(RANDOM_CARD), value, num]),
        Some(TG_SLOT_CARD) => {
            // SLOTS2REWARD = [WEAPON_CARD, 0, EVENT_CARD]: a nil slot_type raises, a
            // negative one counts from the end, one past the end gives nil.
            let Some(slot) = slot else { anyhow::bail!("no implicit conversion from nil to integer") };
            const SLOTS2REWARD: [i64; 3] = [WEAPON_CARD, 0, EVENT_CARD];
            match crate::db::live_avatar::ruby_index(3, slot).map(|i| SLOTS2REWARD[i]) {
                Some(0) => (0, [Some(0); 3]),
                k => (step, [k, value, num]),
            }
        }
        Some(TG_AVATAR_ITEM) => (step, [Some(ITEM), value, num]),
        _ => (0, [Some(0); 3]),
    })
}

pub async fn wild_items(pool: &DbPool, ccd_id: i64) -> anyhow::Result<Option<Vec<(i64, [Option<i64>; 3])>>> {
    let exists: Option<i64> = crate::db::sql::query_scalar("SELECT id FROM cpu_card_datas WHERE id = ?").bind(ccd_id).fetch_optional(pool).await?;
    if exists.is_none() {
        return Ok(None);
    }
    let invs: Vec<(Option<i64>, Option<i64>, Option<i64>)> = crate::db::sql::query_as(
        "SELECT treasure_data_id, num, step FROM monster_treasure_inventories WHERE cpu_card_data_id = ? ORDER BY step, id",
    )
    .bind(ccd_id)
    .fetch_all(pool)
    .await?;
    let mut ret = Vec::new();
    for (tid, num, step) in invs {
        let t: Option<(Option<i64>, Option<i64>, Option<i64>)> =
            crate::db::sql::query_as("SELECT treasure_type, slot_type, value FROM treasure_datas WHERE id = ?")
                .bind(tid)
                .fetch_optional(pool)
                .await?;
        let item = match t {
            Some((tt, slot, value)) => treasure_item(tt, slot, value, num, step)?,
            None => (0, [Some(0); 3]),
        };
        ret.push(item);
    }
    Ok(Some(ret))
}
