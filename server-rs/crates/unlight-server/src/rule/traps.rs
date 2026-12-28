//! Distance traps (model/chara_card.rb: set_trap, open_trap_check,
//! progress_trap, open_trap) and the feats that set them.

use super::num::Num;
use super::chara::*;
use super::deck::{ARW, DEF, SWD};
use super::entrant::{DIRECTION_PEND, POINT_CHECK_BATTLE, POINT_CHECK_MOVE};
use super::feat_table::*;
use super::feats::*;
use super::{Obj, World, V};

/// TRAP_KEEP_TURN.
pub const TRAP_KEEP_TURN: i64 = 3;
const STABLE_TRAP_KINDS: [i64; 1] = [FEAT_BATAFLY_SLD];
const INSTANT_TRAP_KINDS: [i64; 4] = [FEAT_BATAFLY_ATK, FEAT_BATAFLY_DEF, FEAT_BATAFLY_MOV, FEAT_CLAYMORE];
/// charactor_id of Raul (trap chase / panic chains).
const CHARACTOR_ID_RAUL: i64 = 70;

/// A trap's status hash.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Trap {
    pub distance: i64,
    pub pow: i64,
    pub turn: i64,
    /// TRAP_STATE_READY (true) or TRAP_STATE_WAIT (false).
    pub ready: bool,
    pub visible: bool,
}

impl World {
    fn trap_get(&self, e: usize, kind: i64) -> Option<Trap> {
        self.ents[e].trap.iter().find(|(k, _)| *k == kind).map(|(_, t)| *t)
    }

    fn trap_mut(&mut self, e: usize, kind: i64) -> Option<&mut Trap> {
        self.ents[e].trap.iter_mut().find(|(k, _)| *k == kind).map(|(_, t)| t)
    }

    fn trap_update_event(&mut self, e: usize, kind: i64, distance: i64, turn: i64, visible: bool) {
        self.ev(Obj::Ent(e as u8), "trap_update_event", vec![V::I(kind), V::I(distance), V::I(turn), V::B(visible)]);
    }

    /// `set_trap(target, kind, status)`.
    pub(crate) fn set_trap(&mut self, target: usize, kind: i64, status: Trap) {
        if !status.ready {
            if let Some(t) = self.trap_get(target, kind) {
                if t.turn > 0 {
                    self.trap_update_event(target, kind, t.distance, 0, t.visible);
                }
            }
        }
        match self.trap_mut(target, kind) {
            Some(t) => *t = status,
            None => self.ents[target].trap.push((kind, status)),
        }
    }

    fn check_trap_state(&self, target: usize, kind: i64, distance: i64, ready: bool) -> bool {
        matches!(self.trap_get(target, kind), Some(t) if t.distance == distance && t.turn > 0 && t.ready == ready)
    }

    /// `update_trap_all(target)`.
    pub(crate) fn update_trap_all(&mut self, target: usize) {
        for (k, t) in self.ents[target].trap.clone() {
            self.trap_update_event(target, k, t.distance, t.turn, t.visible);
        }
    }

    /// CharaCardEvent#open_trap_check on chara (s, i).
    pub(crate) fn open_trap_check(&mut self, s: usize, i: usize) {
        let owner = self.charas[s][i].owner;
        let dist = self.ents[owner].distance;
        for kind in STABLE_TRAP_KINDS {
            if self.check_trap_state(owner, kind, dist, true) {
                if !self.ents[owner].invincible {
                    self.ev(Obj::Ent(owner as u8), "trap_action_event", vec![V::I(kind), V::I(dist)]);
                    let t = self.trap_get(owner, kind).unwrap();
                    self.open_trap(s, i, kind, t);
                }
            } else {
                self.ents[owner].invincible = false;
            }
        }
        for kind in INSTANT_TRAP_KINDS {
            if self.trap_get(owner, kind).is_some() {
                let dist = self.ents[owner].distance;
                if self.check_trap_state(owner, kind, dist, true) {
                    self.trap_update_event(owner, kind, dist, 0, false);
                    self.ev(Obj::Ent(owner as u8), "trap_action_event", vec![V::I(kind), V::I(dist)]);
                    let t = self.trap_get(owner, kind).unwrap();
                    self.open_trap(s, i, kind, t);
                }
            }
        }
        for (k, t) in self.ents[owner].trap.clone() {
            if t.turn > 0 && t.ready {
                self.trap_update_event(owner, k, t.distance, t.turn, t.visible);
            }
        }
    }

    /// CharaCardEvent#progress_trap on chara (s, i).
    pub(crate) fn progress_trap(&mut self, s: usize, i: usize) {
        let owner = self.charas[s][i].owner;
        self.set_cv(s, i, "trap_updated", V::B(false));
        if self.ents[owner].trap.is_empty() {
            return;
        }
        let mut delete = vec![];
        for n in 0..self.ents[owner].trap.len() {
            let (k, t) = &mut self.ents[owner].trap[n];
            t.turn -= 1;
            if t.turn < 1 {
                delete.push(*k);
            }
            t.ready = true;
            let (k, t) = (*k, *t);
            self.trap_update_event(owner, k, t.distance, t.turn, t.visible);
        }
        self.ents[owner].trap.retain(|(k, _)| !delete.contains(k));
        self.ents[owner].invincible = false;
    }

    /// `open_trap(kind, status)` on the trapped chara (s, i).
    fn open_trap(&mut self, s: usize, i: usize, kind: i64, t: Trap) {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let fc = self.ents[foe].current_chara_card_no;
        let oc = self.ents[owner].current_chara_card_no;
        match kind {
            FEAT_BATAFLY_MOV | FEAT_BATAFLY_DEF => {
                // foe.current_chara_card.set_state(@cc.status[X]) and its on_buff_event.
                let (st, turn) = if kind == FEAT_BATAFLY_MOV { (STATE_SEAL, t.pow) } else { (STATE_STONE, 2) };
                if self.set_state(s, i, st, 1, turn) {
                    let v = self.charas[s][i].status[st];
                    self.on_buff_event(foe, fc.idx(), false, oc.raw(), st, v[0], v[1]);
                }
                if kind == FEAT_BATAFLY_DEF {
                    let mut aca = self.ents[owner].cards.clone();
                    self.rng.shuffle(&mut aca);
                    for c in aca.into_iter().take(t.pow.max(0) as usize) {
                        self.chara_discard(s, i, owner, c);
                    }
                }
            }
            FEAT_BATAFLY_ATK => {
                let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, owner, t.pow);
                self.damaged_event(owner, d);
            }
            FEAT_BATAFLY_SLD => self.ents[owner].invincible = true,
            FEAT_CLAYMORE => {
                let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, owner, t.pow);
                self.damaged_event(owner, d);
                let count = |w: &World, ty: i64| w.ents[foe].cards.iter().filter(|&&c| w.cards[c].u_type == ty || w.cards[c].b_type == ty).count();
                let (sw, ar) = (count(self, SWD), count(self, ARW));
                let d = if sw > ar {
                    -1
                } else if sw < ar {
                    1
                } else {
                    let mut l = [-1, 1];
                    self.rng.shuffle(&mut l);
                    l[1]
                };
                self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(d)]);
                self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(d)]);
                let fc = self.ents[foe].current_chara_card_no;
                self.raul_chain(foe, fc.idx(), d == -1);
            }
            _ => {}
        }
        if !t.visible {
            self.ents[owner].trap.retain(|(k, _)| *k != kind);
        }
    }

    /// `use_trap_chase_feat_chain` (sword) / `use_panic_feat_chain` (arrow)
    /// on chara (s, i).
    fn raul_chain(&mut self, s: usize, i: usize, chase: bool) {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let has_chase = self.get_feat_nos(s, i).contains(&FEAT_TRAP_CHASE);
        if self.charas[s][i].row.charactor_id != CHARACTOR_ID_RAUL || !has_chase || self.ents[owner].cards.is_empty() {
            return;
        }
        let (no, dmg, st, ty) = if chase { (FEAT_TRAP_CHASE, 2, STATE_DEF_DOWN, SWD) } else { (FEAT_PANIC, 3, STATE_ATK_DOWN, ARW) };
        if self.feat_id(s, i, no).is_none() {
            return;
        }
        self.use_feat_event(s, i, no);
        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
        self.damaged_event(foe, d);
        let p = self.feat_pow(s, i, no);
        self.buff_foe(s, i, st, p, 2);
        let mut sel: Vec<usize> = self.ents[owner].cards.iter().copied().filter(|&c| self.cards[c].get_types().contains(&ty)).collect();
        let ac = if !sel.is_empty() {
            sel.sort_by_key(|&c| self.cards[c].get_value_max(Some(ty)));
            Some(sel[0])
        } else {
            let mut h = self.ents[owner].cards.clone();
            self.rng.shuffle(&mut h);
            h.first().copied()
        };
        if let Some(ac) = ac {
            self.chara_discard(s, i, owner, ac);
        }
    }

    fn reset_on_list_by_type_set(&mut self, e: usize, no: i64, signs: &str, point: i64, min: bool) {
        let l = self.get_max_value_type(e, signs, point, min);
        if l.is_empty() {
            return;
        }
        self.ents[e].table_on_list = 0;
        for t in l {
            self.on_card_by_type(e, no, t);
        }
    }

    /// `batafly_feat_type_to_distance(types)`.
    fn batafly_distance(&mut self, types: &[i64]) -> i64 {
        if types.is_empty() {
            return 0;
        }
        match types[self.rand(types.len() as i64) as usize] {
            SWD => 1,
            ARW => 3,
            _ => 2,
        }
    }

    fn batafly_min_val(&self, s: usize, i: usize) -> i64 {
        match self.feat_id(s, i, FEAT_BATAFLY_ATK) {
            Some(fid) if self.charas[s][i].easing_feat_list.iter().any(|e| e.0 == fid) => 2,
            _ => 3,
        }
    }

    pub(crate) fn traps_feat(&mut self, s: usize, i: usize, f: &str) -> Option<V> {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let fe = |w: &World, no: i64| w.fe(s, i, no);
        match f {
            "check_batafly_mov_feat" | "check_batafly_atk_feat" | "check_batafly_def_feat" | "check_batafly_sld_feat" => {
                let (no, pc) = match f {
                    "check_batafly_mov_feat" => (FEAT_BATAFLY_MOV, POINT_CHECK_MOVE),
                    "check_batafly_atk_feat" => (FEAT_BATAFLY_ATK, POINT_CHECK_BATTLE),
                    "check_batafly_def_feat" => (FEAT_BATAFLY_DEF, POINT_CHECK_BATTLE),
                    _ => (FEAT_BATAFLY_SLD, POINT_CHECK_BATTLE),
                };
                self.ents[owner].reset_feat_on_cards(no);
                self.chara_check_feat(s, i, no);
                if fe(self, no) {
                    self.ents[owner].table_cards_lock = true;
                    let (pt, min) = match no {
                        FEAT_BATAFLY_ATK => (self.batafly_min_val(s, i), false),
                        FEAT_BATAFLY_SLD => (1, true),
                        _ => (3, false),
                    };
                    self.reset_on_list_by_type_set(owner, no, "SAD", pt, min);
                    self.ev(Obj::Ent(owner as u8), "point_update_event", vec![]);
                } else {
                    match no {
                        FEAT_BATAFLY_DEF => {
                            if !fe(self, FEAT_BATAFLY_SLD) {
                                self.ents[owner].table_cards_lock = false;
                            }
                        }
                        // Ruby checks @feats (the feat id), not @feats_enable.
                        FEAT_BATAFLY_SLD => {
                            if self.feat_id(s, i, FEAT_BATAFLY_DEF).is_none() {
                                self.ents[owner].table_cards_lock = false;
                            }
                        }
                        _ => {}
                    }
                    self.ents[owner].reset_feat_on_cards(no);
                    if no == FEAT_BATAFLY_MOV || no == FEAT_BATAFLY_ATK {
                        self.ents[owner].table_cards_lock = false;
                    }
                }
                self.point_check(owner, pc, false);
            }
            "determine_distance_batafly_mov_feat" => {
                if fe(self, FEAT_BATAFLY_MOV) {
                    self.use_feat_event(s, i, FEAT_BATAFLY_MOV);
                    let l = self.get_max_value_type(owner, "SAD", 3, false);
                    let d = self.batafly_distance(&l);
                    let pow = self.feat_pow(s, i, FEAT_BATAFLY_MOV);
                    self.set_trap(foe, FEAT_BATAFLY_MOV, Trap { distance: d, pow, turn: TRAP_KEEP_TURN - 1, ready: true, visible: false });
                }
            }
            "finish_batafly_mov_feat" => {
                if fe(self, FEAT_BATAFLY_MOV) {
                    self.set_fe(s, i, FEAT_BATAFLY_MOV, false);
                    self.ents[owner].table_cards_lock = false;
                }
            }
            "use_batafly_atk_feat" => {
                if fe(self, FEAT_BATAFLY_ATK) {
                    self.ents[owner].tmp_power = Num::I((self.ents[owner].table.len() as i64 * 4).min(16));
                }
            }
            "use_batafly_def_feat" => {
                if fe(self, FEAT_BATAFLY_DEF) {
                    let v = self.ents[owner].table.len() as i64 * 2 - self.table_point_check(owner, DEF);
                    self.ents[owner].tmp_power += v;
                }
            }
            "use_batafly_sld_feat" => {
                if fe(self, FEAT_BATAFLY_SLD) {
                    self.ents[owner].tmp_power += 4;
                }
            }
            "finish_batafly_atk_feat" | "finish_batafly_def_feat" | "finish_batafly_sld_feat" => {
                let no = match f {
                    "finish_batafly_atk_feat" => FEAT_BATAFLY_ATK,
                    "finish_batafly_def_feat" => FEAT_BATAFLY_DEF,
                    _ => FEAT_BATAFLY_SLD,
                };
                if fe(self, no) {
                    self.set_fe(s, i, no, false);
                    self.use_feat_event(s, i, no);
                    let (pt, min) = match no {
                        FEAT_BATAFLY_ATK => (self.batafly_min_val(s, i), false),
                        FEAT_BATAFLY_SLD => (1, true),
                        _ => (3, false),
                    };
                    let l = self.get_max_value_type(owner, "SAD", pt, min);
                    let d = self.batafly_distance(&l);
                    let pow = self.feat_pow(s, i, no);
                    let sld = no == FEAT_BATAFLY_SLD;
                    let target = if sld { owner } else { foe };
                    self.set_trap(target, no, Trap { distance: d, pow, turn: TRAP_KEEP_TURN, ready: false, visible: sld });
                    if sld {
                        self.ents[owner].invincible = false;
                    }
                }
            }
            "use_road_of_underground_feat" => {
                if self.trap_get(foe, FEAT_BATAFLY_ATK).is_some() {
                    self.ent_func(owner, "set_direction", vec![V::I(DIRECTION_PEND)]);
                }
            }
            "use_road_of_underground_feat_finish_move" => {
                if let Some(t) = self.trap_mut(foe, FEAT_BATAFLY_ATK) {
                    t.ready = false;
                    t.turn = 1;
                }
            }
            "finish_road_of_underground_feat" => {
                if fe(self, FEAT_ROAD_OF_UNDERGROUND) {
                    self.buff_foe(s, i, STATE_PARALYSIS, 1, 1);
                    self.set_fe(s, i, FEAT_ROAD_OF_UNDERGROUND, false);
                    self.use_feat_event(s, i, FEAT_ROAD_OF_UNDERGROUND);
                    let d = self.ents[owner].distance;
                    let pow = self.feat_pow(s, i, FEAT_ROAD_OF_UNDERGROUND);
                    self.set_trap(foe, FEAT_BATAFLY_ATK, Trap { distance: d, pow, turn: 2, ready: false, visible: false });
                }
            }
            "finish_claymore_feat" => {
                if fe(self, FEAT_CLAYMORE) {
                    self.set_fe(s, i, FEAT_CLAYMORE, false);
                    self.use_feat_event(s, i, FEAT_CLAYMORE);
                    let pow = self.feat_pow(s, i, FEAT_CLAYMORE);
                    self.set_trap(foe, FEAT_CLAYMORE, Trap { distance: 2, pow, turn: 1, ready: true, visible: false });
                }
            }
            _ => return None,
        }
        Some(V::Nil)
    }
}
