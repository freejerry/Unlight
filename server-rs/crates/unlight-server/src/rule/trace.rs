//! Characterization harness shared by the `duel-trace` tool and the tests:
//! the Rust counterpart of tools/legacy-server/duel.rb (frontend branch).
//! It replays a fixture quest duel against the CPU with a fixed seed and a
//! simulated clock and records the same trace as the Ruby script.

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{json, Value};
use super::ai::CPU_AI_OLD;
use super::deck::{ARW, JOKER_EVENT_CARD, SPC, SWD};
use super::duel::{AiType, DeckIn, DuelParams, BATTLE_TIMEOUT_TURN, RESULT_DRAW, RESULT_LOSE, RESULT_WIN, RULE_3VS3, SLOT_MAX_EVENT};
use super::entrant::Weapon;
use super::feat::{Feat, FeatRow};
use super::event::Listener;
use super::{AcRow, CcRow, EcRow, Master, Obj, RubyRandom, World, V};

fn parse_csv(text: &str) -> Vec<HashMap<String, String>> {
    let text = text.trim_start_matches('\u{feff}');
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
            } else {
                field.push(c);
            }
        } else {
            match c {
                '"' => quoted = true,
                ',' => row.push(std::mem::take(&mut field)),
                '\r' => {}
                '\n' => {
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                }
                _ => field.push(c),
            }
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    let header = rows.remove(0);
    rows.into_iter().map(|r| header.iter().cloned().zip(r).collect()).collect()
}

fn int(r: &HashMap<String, String>, k: &str) -> i64 {
    r.get(k).and_then(|v| v.parse().ok()).unwrap_or(0)
}

struct Trace {
    events: Vec<Value>,
    tick: i64,
    /// duel_feat.rb mode: the player also plays special cards.
    feat: bool,
}

fn feat_mode(w: &mut World) -> bool {
    w.ext_data.as_mut().unwrap().downcast_mut::<Trace>().unwrap().feat
}

const START_TURN: u32 = 1;
const DRAW: u32 = 2;
const DRAW_EVENT: u32 = 3;
const MOVE_INPUT: u32 = 4;
const MOVEMENT: u32 = 5;
const ATTACK: u32 = 6;
const DEFENCE: u32 = 7;
const BATTLE_POINTS: u32 = 8;
const DICE: u32 = 9;
const DAMAGE: u32 = 10;
const INITIATIVE: u32 = 11;
const FINISH_TURN: u32 = 12;

fn record(w: &mut World, phase: &str, payload: Value) {
    let hp = json!([w.ents[0].total_hit_point().to_i(), w.ents[1].total_hit_point().to_i()]);
    let turn = w.duel.turn;
    let t = w.ext_data.as_mut().unwrap().downcast_mut::<Trace>().unwrap();
    let mut e = json!({"tick": t.tick, "turn": turn, "phase": phase, "hp": hp});
    if let Value::Object(p) = payload {
        e.as_object_mut().unwrap().extend(p);
    }
    t.events.push(e);
}

fn ids(w: &World, v: &V) -> Value {
    Value::Array(v.arr().iter().map(|h| Value::Array(h.cards().iter().map(|&c| json!(w.cards[c].id)).collect())).collect())
}

fn submit_hand(w: &mut World, role: &str, t: &[i64]) -> Value {
    let mut submitted = Vec::new();
    for c in w.ents[0].cards.clone() {
        let k = &w.cards[c];
        let dir = if t.contains(&k.u_type) {
            true
        } else if t.contains(&k.b_type) {
            false
        } else {
            continue;
        };
        if k.event_no != 0 {
            continue;
        }
        let id = k.id;
        let name: &'static str = if role == "attack" { "attack_card_add_action" } else { "deffence_card_add_action" };
        w.ev(Obj::Ent(0), name, vec![V::A(vec![V::I(id)]), V::A(vec![V::B(dir)])]);
        if w.ents[0].table.contains(&c) {
            submitted.push(json!([id, dir]));
        }
    }
    let done: &'static str = if role == "attack" { "attack_done_action" } else { "deffence_done_action" };
    w.ev(Obj::Ent(0), done, vec![]);
    Value::Array(submitted)
}

fn on_event(w: &mut World, id: u32, src: Obj, ret: Option<&V>) {
    match id {
        START_TURN => record(w, "start_turn", json!({})),
        DRAW => {
            let cards = ids(w, ret.unwrap());
            record(w, "draw", json!({ "cards": cards }));
        }
        DRAW_EVENT => {
            let cards = ids(w, ret.unwrap());
            record(w, "draw_event", json!({ "cards": cards }));
        }
        MOVE_INPUT => {
            record(w, "move_input", json!({}));
            w.ev(Obj::Ent(0), "init_done_action", vec![]);
        }
        MOVEMENT => {
            let p = json!({"initiative": w.duel.initi, "distance": w.ents[0].distance});
            record(w, "movement_resolved", p);
        }
        ATTACK => {
            if w.first_entrant() == 0 {
                let t = if w.ents[0].distance <= 1 { SWD } else { ARW };
                let s = if feat_mode(w) { submit_hand(w, "attack", &[t, SPC]) } else { submit_hand(w, "attack", &[t]) };
                record(w, "player_attack_input", json!({ "submitted": s }));
            } else {
                record(w, "cpu_attack_input", json!({}));
            }
        }
        DEFENCE => {
            if w.second_entrant() == 0 {
                let s = if feat_mode(w) {
                    submit_hand(w, "deffence", &[super::deck::DEF, SPC])
                } else {
                    submit_hand(w, "deffence", &[super::deck::DEF])
                };
                record(w, "player_defence_input", json!({ "submitted": s }));
            } else {
                record(w, "cpu_defence_input", json!({}));
            }
        }
        BATTLE_POINTS => {
            let tables = ids(w, ret.unwrap());
            let p = json!({"points": w.duel.bp.iter().map(|p| p.to_i()).collect::<Vec<_>>(), "tables": tables});
            record(w, "battle_points", p);
        }
        DICE => {
            let dice: Vec<Vec<i64>> = ret.unwrap().arr().iter().map(|d| d.arr().iter().map(|x| x.i()).collect()).collect();
            let p = json!({"dice": dice, "damage": w.duel.tmp_damage.to_i()});
            record(w, "dice", p);
        }
        DAMAGE => record(w, "damage_resolved", json!({})),
        INITIATIVE => {
            let p = json!({"initiative": w.duel.initi});
            record(w, "initiative_changed", p);
        }
        FINISH_TURN => record(w, "finish_turn", json!({})),
        k if (CHARA_BASE..CHARA_BASE + CHARA_EVENTS.len() as u32).contains(&k) => {
            let name = CHARA_EVENTS[(k - CHARA_BASE) as usize].trim_end_matches("_event");
            let Obj::Chara(side, index) = src else { unreachable!() };
            record(w, name, json!({"side": side, "index": index, "ret": plain(ret.unwrap_or(&V::Nil))}));
        }
        k if (ENT_BASE..ENT_BASE + ENT_EVENTS.len() as u32).contains(&k) => {
            let name = ENT_EVENTS[(k - ENT_BASE) as usize].trim_end_matches("_event");
            let Obj::Ent(side) = src else { unreachable!() };
            record(w, name, json!({"side": side, "ret": plain(ret.unwrap_or(&V::Nil))}));
        }
        _ => {}
    }
}

fn now(tick: i64) -> i64 {
    1_700_000_000_000_000 + tick * 100_000
}

/// Plain JSON of an event value, like duel_feat.rb's `plain`.
fn plain(v: &V) -> Value {
    match v {
        V::Nil => Value::Null,
        V::B(b) => json!(b),
        V::I(i) => json!(i),
        V::F(f) => json!(f),
        V::S(s) => json!(s),
        V::A(a) => Value::Array(a.iter().map(plain).collect()),
        V::Card(_) => json!("Unlight::ActionCard"),
        V::Obj(o) => json!(o.class_name()),
    }
}

const CHARA_EVENTS: [&str; 10] = [
    "on_feat_event",
    "off_feat_event",
    "use_feat_event",
    "on_passive_event",
    "off_passive_event",
    "use_passive_event",
    "on_buff_event",
    "off_buff_event",
    "update_buff_event",
    "change_chara_card_event",
];
const ENT_EVENTS: [&str; 3] = ["damaged_event", "healed_event", "party_damaged_event"];
const CHARA_BASE: u32 = 100;
const ENT_BASE: u32 = 200;

/// Real chara cards for `duel_feat.rb`: the CC ids of each side and the AI rank.
#[derive(Clone, Debug)]
pub struct FeatDuel {
    pub sides: [Vec<i64>; 2],
    pub ai_rank: i64,
    /// Also run the DuelController listeners (`DUEL_CTRL=1` in duel_feat.rb).
    pub ctrl: bool,
}

/// Runs the fixture duel; returns `{seed, outcome, trace}` or an error when
/// no result came within `max_ticks` (the Ruby script stops at 3000).
pub fn run(root: &std::path::Path, seed: u64, max_ticks: i64) -> Result<Value, String> {
    run_with(root, seed, max_ticks, None)
}

/// `run`, or with `feat` the duel_feat.rb variant.
pub fn run_with(root: &std::path::Path, seed: u64, max_ticks: i64, feat: Option<FeatDuel>) -> Result<Value, String> {
    let consts: Value = serde_json::from_str(include_str!("../../../../protocol/duel_constants.json")).unwrap();
    let stage_deck: Vec<Vec<i64>> = serde_json::from_value(consts["STAGE_DECK"].clone()).unwrap();

    let read = |f: &str| parse_csv(&std::fs::read_to_string(root.join(f)).unwrap());
    let event_rows: Vec<_> =
        read("EventCards.csv").into_iter().filter(|r| r["filler"] == "1" || int(r, "id") == JOKER_EVENT_CARD).collect();
    let mut action_ids = stage_deck[0].clone();
    for r in &event_rows {
        let copies = if int(r, "id") == JOKER_EVENT_CARD { int(r, "max_in_deck") } else { SLOT_MAX_EVENT as i64 * 2 };
        let first = int(r, "event_no");
        action_ids.extend(first..first + copies);
    }
    let mut m = Master { stage_deck, ..Default::default() };
    for r in read("ActionCards.csv") {
        let id = int(&r, "id");
        if action_ids.contains(&id) {
            m.action_cards.insert(
                id,
                AcRow {
                    id,
                    u_type: int(&r, "u_type"),
                    u_value: int(&r, "u_value"),
                    b_type: int(&r, "b_type"),
                    b_value: int(&r, "b_value"),
                    event_no: int(&r, "event_no"),
                },
            );
        }
    }
    for r in &event_rows {
        m.event_cards.push(EcRow {
            id: int(r, "id"),
            event_no: int(r, "event_no"),
            max_in_deck: int(r, "max_in_deck"),
            filler: r["filler"] == "1",
        });
    }
    let cc = |id, name: &str, hp, ap, dp| CcRow { id, name: name.into(), level: 1, hp, ap, dp, ..Default::default() };
    let deck = |c: Vec<CcRow>| {
        let n = c.len();
        DeckIn { cards: c, event_cards: vec![vec![]; n], weapon_cards: vec![Some(Vec::<Weapon>::new()); n] }
    };
    let decks = match &feat {
        None => [deck(vec![cc(1, "Fixture A", 12, 5, 3)]), deck(vec![cc(2, "Fixture B", 10, 4, 3)])],
        Some(fd) => {
            for r in read("Feats.csv") {
                let row = FeatRow {
                    id: int(&r, "id"),
                    feat_no: int(&r, "feat_no"),
                    pow: Some(int(&r, "pow")),
                    dice_attribute: Some(r["dice_attribute"].clone()),
                    caption: Some(r["caption"].clone()),
                    condition: r["condition"].clone(),
                };
                m.feats.insert(row.id, Feat::new(row));
            }
            for r in read("PassiveSkills.csv") {
                m.passive_skills.insert(int(&r, "id"), (int(&r, "passive_skill_no"), int(&r, "pow")));
            }
            for r in read("Charactors.csv") {
                m.charactors.insert(int(&r, "id"), (int(&r, "parent_id"), Some(r["chara_attribute"].clone())));
            }
            let fi = read("FeatInventories.csv");
            let pi = read("PassiveSkillInventories.csv");
            let ccs = read("CharaCards.csv");
            let load = |id: i64| -> CcRow {
                let r = ccs.iter().find(|r| int(r, "id") == id).unwrap_or_else(|| panic!("CharaCard {id}"));
                CcRow {
                    id,
                    name: r["name"].clone(),
                    level: int(r, "level"),
                    hp: int(r, "hp"),
                    ap: int(r, "ap"),
                    dp: int(r, "dp"),
                    rarity: int(r, "rarity"),
                    kind: int(r, "kind"),
                    deck_cost: int(r, "deck_cost"),
                    charactor_id: int(r, "charactor_id"),
                    feats: fi
                        .iter()
                        .filter(|f| int(f, "chara_card_id") == id)
                        .map(|f| (m.feat(int(f, "feat_id")).row.feat_no, int(f, "feat_id")))
                        .collect(),
                    passives: pi
                        .iter()
                        .filter(|p| int(p, "chara_card_id") == id)
                        .map(|p| (m.passive_skills[&int(p, "passive_skill_id")].0, int(p, "passive_skill_id")))
                        .collect(),
                }
            };
            [deck(fd.sides[0].iter().map(|&i| load(i)).collect()), deck(fd.sides[1].iter().map(|&i| load(i)).collect())]
        }
    };
    let p = DuelParams {
        names: ["Fixture A".into(), "AI".into()],
        decks,
        rule: RULE_3VS3,
        is_get_bp: false,
        ai: AiType::QuestAi,
        stage: 0,
        hp_sets: [[0; 3]; 2],
        bonus_level: 0,
        wild_items_id: 0,
        timeout_turn: BATTLE_TIMEOUT_TURN,
        ai_rank: feat.as_ref().map_or(CPU_AI_OLD, |f| f.ai_rank),
        ups: [0; 3],
        wild_items: None,
    };
    simulate(m, p, seed, max_ticks, feat, false)
}

fn simulate(m: Master, p: DuelParams, seed: u64, max_ticks: i64, feat: Option<FeatDuel>, restore: bool) -> Result<Value, String> {
    let mut w = World::new_multi_duel(Arc::new(m), RubyRandom::new(seed), now(0), p);
    w.ext = Some(on_event);
    w.ext_data = Some(Box::new(Trace { events: Vec::new(), tick: 0, feat: feat.is_some() }));
    // DUEL_CTRL=1: also run the DuelController listeners and record what they send.
    let with_ctrl = feat.as_ref().is_some_and(|f| f.ctrl) || std::env::var("DUEL_CTRL").as_deref() == Ok("1");
    let mut ctrl_log: Vec<Value> = Vec::new();
    if with_ctrl {
        crate::duel_ctrl::set_duel_handler(&mut w, 0, RULE_3VS3);
    }
    let drain = |w: &mut World, log: &mut Vec<Value>, tick: i64| {
        if w.ctrl.is_none() {
            return;
        }
        for (name, vals) in crate::duel_ctrl::ctrl(w).out.drain(..) {
            if name.starts_with('@') {
                continue;
            }
            let vs: Vec<Value> = vals
                .into_iter()
                .map(|v| match v {
                    unlight_protocol::wire::Value::Int(i) => json!(i as i32),
                    unlight_protocol::wire::Value::Char(c) => json!(c),
                    unlight_protocol::wire::Value::Boolean(b) => json!(b),
                    unlight_protocol::wire::Value::String(s) => json!(String::from_utf8_lossy(&s)),
                    unlight_protocol::wire::Value::Nil => Value::Null,
                })
                .collect();
            log.push(json!([tick, name, vs]));
        }
    };
    let d = Obj::Duel;
    w.add_finish_listener(d, "start_turn_phase", Listener::Ext(START_TURN));
    w.add_finish_listener(d, "refill_card_phase", Listener::Ext(DRAW));
    w.add_finish_listener(d, "refill_event_card_phase", Listener::Ext(DRAW_EVENT));
    w.add_start_listener(d, "move_card_drop_phase", Listener::Ext(MOVE_INPUT));
    w.add_finish_listener(d, "determine_move_phase", Listener::Ext(MOVEMENT));
    w.add_start_listener(d, "attack_card_drop_phase", Listener::Ext(ATTACK));
    w.add_start_listener(d, "deffence_card_drop_phase", Listener::Ext(DEFENCE));
    w.add_finish_listener(d, "determine_battle_point_phase", Listener::Ext(BATTLE_POINTS));
    w.add_finish_listener(d, "battle_result_phase", Listener::Ext(DICE));
    w.add_finish_listener(d, "damage_phase", Listener::Ext(DAMAGE));
    w.add_finish_listener(d, "change_initiative_phase", Listener::Ext(INITIATIVE));
    w.add_finish_listener(d, "finish_turn_phase", Listener::Ext(FINISH_TURN));
    if let Some(fd) = &feat {
        for side in 0..2 {
            for index in 0..fd.sides[side].len() {
                for (k, name) in CHARA_EVENTS.iter().enumerate() {
                    w.add_finish_listener(Obj::Chara(side as u8, index as u8), name, Listener::Ext(CHARA_BASE + k as u32));
                }
            }
            for (k, name) in ENT_EVENTS.iter().enumerate() {
                w.add_finish_listener(Obj::Ent(side as u8), name, Listener::Ext(ENT_BASE + k as u32));
            }
        }
    }

    w.now = now(0);
    w.ents[0].start_ok = true;
    w.ev(d, "three_to_three_duel", vec![]);
    drain(&mut w, &mut ctrl_log, 0);
    let mut restored = 0;
    for tick in 1..=max_ticks {
        w.now = now(tick);
        w.ext_data.as_mut().unwrap().downcast_mut::<Trace>().unwrap().tick = tick;
        if tick % 3 == 0 {
            w.duel_update();
        }
        if tick % 10 == 0 {
            w.ai_update();
        }
        drain(&mut w, &mut ctrl_log, tick);
        if restore && tick % 10 == 0 && restored < 16 && w.ai.as_ref().is_some_and(|ai| (1..=3).contains(&ai.think_num)) {
            // The trace listener is test instrumentation. Production Quest
            // restores only its saved rule and DuelController listeners.
            let ext = w.ext.take();
            let trace = w.ext_data.take();
            let saved = super::snapshot::encode(&w).map_err(|err| err.to_string())?;
            let mut restored_world = super::snapshot::decode(&saved, w.m.clone(), w.now)
                .map_err(|err| err.to_string())?;
            assert_ne!(w.serial, restored_world.serial);
            assert_ne!(w.ai.as_ref().unwrap().serial, restored_world.ai.as_ref().unwrap().serial);
            restored_world.ext = ext;
            restored_world.ext_data = trace;
            w = *restored_world;
            restored += 1;
        }
        if !w.duel.result.is_empty() {
            break;
        }
    }
    if restore && restored < 2 { return Err("Fixture did not restore during multiple AI decisions".into()); }
    if w.duel.result.is_empty() {
        return Err(format!("No result after {max_ticks} ticks at turn {}", w.duel.turn));
    }
    let outcome: Vec<&str> = w
        .duel
        .result
        .iter()
        .map(|r| match r.result {
            RESULT_WIN => "won",
            RESULT_LOSE => "lost",
            RESULT_DRAW => "draw",
            _ => "?",
        })
        .collect();
    let remain: Vec<Vec<i64>> = w.duel.result.iter().map(|r| r.remain_hp.iter().map(|h| h.to_i()).collect()).collect();
    record(&mut w, "finished", json!({"outcome": outcome, "remaining_hp": remain}));
    let t = w.ext_data.take().unwrap().downcast::<Trace>().unwrap();
    let mut out = json!({"seed": seed, "outcome": outcome, "trace": t.events});
    if with_ctrl {
        out["ctrl"] = json!(ctrl_log);
    }
    Ok(out)
}

#[cfg(test)]
mod snapshot_tests {
    use super::*;
    use crate::rule::deck::{DEF, MOVE};

    #[test]
    fn restoring_in_the_middle_of_ai_decisions_preserves_the_entire_duel() {
        let card_ids = 1..=48;
        let kinds = [MOVE, SWD, ARW, DEF, SPC];
        let action_cards = card_ids.clone().map(|id| {
            let slot = id as usize;
            (id, AcRow {
                id,
                u_type: kinds[slot % kinds.len()],
                b_type: kinds[(slot + 2) % kinds.len()],
                u_value: 1 + id % 3,
                b_value: 1 + (id + 1) % 3,
                event_no: 0,
            })
        }).collect();
        let master = Master {
            stage_deck: vec![card_ids.collect()],
            action_cards,
            event_cards: vec![EcRow { id: 1, event_no: 1000, max_in_deck: 0, filler: true }],
            ..Default::default()
        };
        let card = |id| CcRow { id, name: format!("Fixture {id}"), level: 1, hp: 20, ap: 5, dp: 4, ..Default::default() };
        for (seed, ai_rank) in [(1, 10), (11, 15), (15, 20)] {
            let params = DuelParams {
                names: ["Fixture".into(), "AI".into()],
                decks: std::array::from_fn(|side| DeckIn {
                    cards: vec![card(side as i64 + 1)],
                    event_cards: vec![vec![]],
                    weapon_cards: vec![Some(vec![])],
                }),
                rule: RULE_3VS3,
                ai: AiType::QuestAi,
                ai_rank,
                is_get_bp: false,
                stage: 0,
                hp_sets: [[0; 3]; 2],
                bonus_level: 0,
                wild_items_id: 0,
                timeout_turn: BATTLE_TIMEOUT_TURN,
                ups: [0; 3],
                wild_items: None,
            };
            let controls = FeatDuel { sides: [vec![1], vec![2]], ai_rank, ctrl: true };
            let baseline = simulate(master.clone(), params.clone(), seed, 30_000, Some(controls.clone()), false).unwrap();
            let restored = simulate(master.clone(), params, seed, 30_000, Some(controls), true).unwrap();
            for key in ["trace", "ctrl"] {
                let before = baseline[key].as_array().unwrap();
                let after = restored[key].as_array().unwrap();
                assert_eq!(before.len(), after.len(), "seed {seed}, {key} length");
                for (index, (before, after)) in before.iter().zip(after).enumerate() {
                    assert_eq!(before, after, "seed {seed}, {key} event {index}");
                }
            }
            assert_eq!(baseline["outcome"], restored["outcome"], "seed {seed}");
        }
    }
}
