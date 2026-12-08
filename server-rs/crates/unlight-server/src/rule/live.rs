//! The cached models the original's duel code reads while it runs
//! (`ActionCard[id]`, `EventCard[id]`, `Feat[id]`, `RewardData[step]`, ...).
//!
//! In a server process (`set_pool`) each read goes through the model cache
//! from inside the synchronous engine (`block_in_place`), so it sees what the
//! original would see and raises where the original raises (a cache error
//! becomes a panic, the engine's Ruby exception). Without a pool (the
//! offline tools, tests) the master data loaded at start stands in.

use std::future::Future;
use std::sync::OnceLock;

use sqlx::SqlitePool;

use super::{AcRow, EcRow, Master};
use crate::db::model_cache::{self as mc, Row};

static POOL: OnceLock<SqlitePool> = OnceLock::new();

/// The server's game database.
pub fn set_pool(pool: SqlitePool) {
    let _ = POOL.set(pool);
}

/// Runs `f` on the server's pool from synchronous code: `None` without a
/// pool or a multi-thread runtime.
pub fn run<T, F: Future<Output = anyhow::Result<T>>>(f: impl FnOnce(SqlitePool) -> F) -> Option<anyhow::Result<T>> {
    let pool = POOL.get()?.clone();
    let h = tokio::runtime::Handle::try_current().ok()?;
    if h.runtime_flavor() != tokio::runtime::RuntimeFlavor::MultiThread {
        return None;
    }
    Some(tokio::task::block_in_place(|| h.block_on(f(pool))))
}

/// `Model[id]`: `None` offline, the lookup otherwise (an error raises).
fn lookup(m: &'static mc::Model, id: i64) -> Option<Option<Row>> {
    run(|p| async move { mc::lookup(&p, m, id).await }).map(|r| r.unwrap_or_else(|e| panic!("{e}")))
}

fn i(r: &Row, c: &str) -> i64 {
    r.opt_i64(c).unwrap_or_else(|e| panic!("{e}")).unwrap_or(0)
}

pub fn ac_of(r: &Row) -> AcRow {
    AcRow {
        id: i(r, "id"),
        u_type: i(r, "u_type"),
        u_value: i(r, "u_value"),
        b_type: i(r, "b_type"),
        b_value: i(r, "b_value"),
        event_no: i(r, "event_no"),
    }
}

pub fn ec_of(r: &Row) -> EcRow {
    let filler = match r.value("filler") {
        serde_json::Value::Bool(b) => *b,
        serde_json::Value::Number(n) => n.as_i64() == Some(1),
        serde_json::Value::String(s) => s == "t" || s == "true" || s == "1",
        _ => false,
    };
    EcRow { id: i(r, "id"), event_no: i(r, "event_no"), max_in_deck: i(r, "max_in_deck"), filler }
}

/// `ActionCard[id]`.
pub fn ac(m: &Master, id: i64) -> Option<AcRow> {
    match lookup(&mc::ACTION_CARD, id) {
        Some(r) => r.as_ref().map(ac_of),
        None => m.action_cards.get(&id).copied(),
    }
}

/// `ActionCard[id]` inside a `rescue => e` (`deck_with_context`): an error
/// is logged and reads as nil.
pub fn ac_rescued(m: &Master, id: i64) -> Option<AcRow> {
    match run(|p| async move { mc::lookup(&p, &mc::ACTION_CARD, id).await }) {
        Some(Ok(r)) => r.as_ref().map(ac_of),
        Some(Err(e)) => {
            tracing::error!("{e}");
            None
        }
        None => m.action_cards.get(&id).copied(),
    }
}

/// `ActionCard#refresh`: the row read again from the database (not the cache).
pub fn ac_refresh(m: &Master, id: i64) -> AcRow {
    let r = run(|p| async move {
        let r: Option<(i64, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>)> =
            sqlx::query_as("SELECT id, u_type, u_value, b_type, b_value, event_no FROM action_cards WHERE id = ?")
                .bind(id)
                .fetch_optional(&p)
                .await?;
        Ok(r)
    });
    match r {
        Some(Ok(Some((id, ut, uv, bt, bv, ev)))) => AcRow {
            id,
            u_type: ut.unwrap_or(0),
            u_value: uv.unwrap_or(0),
            b_type: bt.unwrap_or(0),
            b_value: bv.unwrap_or(0),
            event_no: ev.unwrap_or(0),
        },
        Some(Ok(None)) => panic!("Record not found"),
        Some(Err(e)) => panic!("{e}"),
        None => m.ac(id),
    }
}

/// `EventCard[id]`.
pub fn ec(m: &Master, id: i64) -> Option<EcRow> {
    match lookup(&mc::EVENT_CARD, id) {
        Some(r) => r.as_ref().map(ec_of),
        None => m.event_cards.iter().find(|e| e.id == id).cloned(),
    }
}

/// `Model[id]` of any cached model; `None` offline.
pub fn row(m: &'static mc::Model, id: i64) -> Option<Option<Row>> {
    lookup(m, id)
}

/// `Feat[id]` where the duel reads its row (`feat_no`, `pow`, `caption`,
/// `condition`): the cached row over the checker generated at load. A nil
/// raises at the caller's first method (`method`).
pub fn feat(m: &Master, id: i64, method: &str) -> super::feat::Feat {
    match lookup(&mc::FEAT, id) {
        Some(Some(r)) => {
            let s = |c: &str| r.opt_str(c).unwrap_or_else(|e| panic!("{e}"));
            let row = super::feat::FeatRow {
                id: i(&r, "id"),
                feat_no: i(&r, "feat_no"),
                pow: r.opt_i64("pow").unwrap_or_else(|e| panic!("{e}")),
                dice_attribute: s("dice_attribute"),
                caption: s("caption"),
                condition: s("condition").unwrap_or_default(),
            };
            match m.feats.get(&id) {
                Some(f) => super::feat::Feat { row, ..f.clone() },
                None => super::feat::Feat::new(row),
            }
        }
        Some(None) => panic!("undefined method `{method}' for nil:NilClass"),
        None => match m.feats.get(&id) {
            Some(f) => f.clone(),
            None => panic!("undefined method `{method}' for nil:NilClass"),
        },
    }
}

/// `Feat#caption`: `@@condition_str_set[id]`, built once at boot from the
/// rows of that time (nil for a feat added later, so `include?` raises).
pub fn boot_caption(m: &Master, id: i64) -> String {
    m.feats.get(&id).map(|f| f.caption().to_string()).unwrap_or_else(|| panic!("undefined method `include?' for nil:NilClass"))
}

/// `PassiveSkill[id].passive_skill_no`.
pub fn passive_no(m: &Master, id: i64) -> i64 {
    match lookup(&mc::PASSIVE_SKILL, id) {
        Some(Some(r)) => i(&r, "passive_skill_no"),
        Some(None) => panic!("undefined method `passive_skill_no' for nil:NilClass"),
        None => m.passive_skills[&id].0,
    }
}

/// `RewardData[step]` (nil raises at the caller).
pub fn reward(m: &Master, step: i64) -> super::reward::RewardRow {
    match lookup(&mc::REWARD_DATA, step) {
        Some(Some(r)) => {
            let o = |c: &str| r.opt_i64(c).unwrap_or_else(|e| panic!("{e}"));
            super::reward::RewardRow {
                exps: o("exps"),
                gems: o("gems"),
                item_id: o("item_id"),
                item_num: o("item_num"),
                own_card_lv: o("own_card_lv"),
                own_card_num: o("own_card_num"),
                random_card_rarity: o("random_card_rarity"),
                random_card_num: o("random_card_num"),
                rare_card_lv: o("rare_card_lv"),
                event_card_id: o("event_card_id"),
                event_card_num: o("event_card_num"),
                weapon_card_id: o("weapon_card_id"),
                weapon_card_num: o("weapon_card_num"),
            }
        }
        Some(None) => panic!("RewardData[{step}] is nil"),
        None => *m.reward_datas.get(&step).unwrap_or_else(|| panic!("RewardData[{step}] is nil")),
    }
}

/// `CharaCard.filter([[:id, ids], [:rarity, rare], ([:name, n], [:level, level],
/// [:charactor_id, cid] | [:level, level])])`: `(all, count)` read from the
/// database, `None` offline. `rare` is `lo..hi` (`None` is `rarity IS NULL`).
pub fn cc_search(name: Option<&str>, level: i64, rare: Option<(i64, i64)>, cid: i64) -> Option<(Vec<i64>, i64)> {
    let name = name.map(str::to_string);
    let r = run(|p| async move {
        let rare_sql = match rare {
            Some(_) => "(rarity >= ? AND rarity <= ?)",
            None => "rarity IS NULL",
        };
        let w = match &name {
            Some(_) => format!("(id >= 1 AND id <= 1000) AND {rare_sql} AND name = ? AND level = ? AND charactor_id = ?"),
            None => format!("(id >= 1 AND id <= 200) AND {rare_sql} AND level = ?"),
        };
        let all_sql = format!("SELECT id FROM chara_cards WHERE {w}");
        let cnt_sql = format!("SELECT count(*) FROM chara_cards WHERE {w} LIMIT 1");
        macro_rules! bind {
            ($q:expr) => {{
                let mut q = $q;
                if let Some((lo, hi)) = rare {
                    q = q.bind(lo).bind(hi);
                }
                if let Some(n) = &name {
                    q = q.bind(n.clone());
                }
                q = q.bind(level);
                if name.is_some() {
                    q = q.bind(cid);
                }
                q
            }};
        }
        let all: Vec<i64> = bind!(sqlx::query_scalar::<_, i64>(&all_sql)).fetch_all(&p).await?;
        let n: i64 = bind!(sqlx::query_scalar::<_, i64>(&cnt_sql)).fetch_one(&p).await?;
        Ok((all, n))
    })?;
    Some(r.unwrap_or_else(|e| panic!("{e}")))
}

/// `Charactor[id]`'s `parent_id` (nil or blank is 0); a nil charactor raises.
pub fn charactor_parent(m: &Master, id: i64) -> i64 {
    match lookup(&mc::CHARACTOR, id) {
        Some(Some(r)) => match r.value("parent_id") {
            serde_json::Value::Number(n) => n.as_i64().unwrap_or(0),
            serde_json::Value::String(s) => s.trim().parse().unwrap_or(0),
            _ => 0,
        },
        Some(None) => panic!("undefined method `parent_id' for nil:NilClass"),
        None => m.charactors.get(&id).unwrap_or_else(|| panic!("Charactor {id} is nil")).0,
    }
}

/// `Charactor[id].name`.
pub fn charactor_name(m: &Master, id: i64) -> Option<String> {
    match lookup(&mc::CHARACTOR, id) {
        Some(Some(r)) => r.opt_str("name").unwrap_or_else(|e| panic!("{e}")),
        Some(None) => panic!("undefined method `name' for nil:NilClass"),
        None => Some(m.charactor_names.get(&id).cloned().unwrap_or_else(|| panic!("Charactor[{id}] is nil"))),
    }
}

/// `ccd = CpuCardData[id]` and, when `ccd && get`, `ccd.treasure_items`
/// (the inventories read from the database, each `treasure_data` through the
/// cache). `None` offline; `Some(None)` leaves `@wild_items` empty.
pub fn wild_items(ccd_id: i64, get: bool) -> Option<Option<Vec<(i64, [i64; 3])>>> {
    use super::reward::{EVENT_CARD, ITEM, RANDOM_CARD, WEAPON_CARD};
    let r = run(|p| async move {
        let Some(_) = mc::lookup(&p, &mc::CPU_CARD_DATA, ccd_id).await? else { return Ok(None) };
        if !get {
            return Ok(None);
        }
        let invs: Vec<(Option<i64>, Option<i64>, Option<i64>)> = sqlx::query_as(
            "SELECT treasure_data_id, num, step FROM monster_treasure_inventories WHERE cpu_card_data_id = ? ORDER BY step, id",
        )
        .bind(ccd_id)
        .fetch_all(&p)
        .await?;
        let mut ret = Vec::new();
        for (tid, num, step) in invs {
            let t = match tid {
                Some(t) => mc::lookup(&p, &mc::TREASURE_DATA, t).await?,
                None => None,
            };
            let mut item = (0, [0, 0, 0]);
            if let Some(t) = t {
                let g = |c: &str| t.opt_i64(c);
                let (tt, slot, value) = (g("treasure_type")?, g("slot_type")?, g("value")?);
                let (step, value, num) = (step.unwrap_or(0), value.unwrap_or(0), num.unwrap_or(0));
                match tt.unwrap_or(0) {
                    1 => item = (step, [RANDOM_CARD, value, num]),
                    2 => {
                        // SLOTS2REWARD = [WEAPON_CARD, 0, EVENT_CARD]
                        let k = match slot.unwrap_or(0) {
                            0 => WEAPON_CARD,
                            2 => EVENT_CARD,
                            _ => 0,
                        };
                        if k != 0 {
                            item = (step, [k, value, num]);
                        }
                    }
                    3 => item = (step, [ITEM, value, num]),
                    _ => {}
                }
            }
            ret.push(item);
        }
        Ok(Some(ret))
    })?;
    Some(r.unwrap_or_else(|e| panic!("{e}")))
}

/// `CharaCard[id]` as a duel card (its feats and passives read with it);
/// `None` offline.
pub fn chara_card(id: i64) -> Option<Option<super::CcRow>> {
    let r = run(|p| async move {
        let Some(row) = mc::lookup(&p, &mc::CHARA_CARD, id).await? else { return Ok(None) };
        let c = crate::db::avatar::CharaCardRow::from_row(row)?;
        Ok(Some(crate::db::duel_load::cc_row(&p, &c).await?))
    })?;
    Some(r.unwrap_or_else(|e| panic!("{e}")))
}
