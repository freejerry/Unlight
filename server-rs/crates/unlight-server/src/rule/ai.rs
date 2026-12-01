//! The CPU player (rule/ai.rb).

use super::deck::{ARW, DEF, MOVE, SWD};
use super::entrant::{DIRECTION_BACKWARD, DIRECTION_FORWARD, DIRECTION_STAY};
use super::event::Listener;
use super::{Obj, World, V};

pub const CPU_AI_OLD: i64 = 10;
pub const CPU_AI_MEDIUM: i64 = 15;
pub const CPU_AI_FEAT_ON: i64 = 20;

/// A Ruby Hash keyed by ActionCard with `[value, direction]` entries.
pub type Hand = Vec<(usize, [i64; 2])>;

fn hget(h: &Hand, c: usize) -> Option<[i64; 2]> {
    h.iter().find(|e| e.0 == c).map(|e| e.1)
}

fn hset(h: &mut Hand, c: usize, v: [i64; 2]) {
    match h.iter_mut().find(|e| e.0 == c) {
        Some(e) => e.1 = v,
        None => h.push((c, v)),
    }
}

/// Which hash `@hand_value` currently is (Ruby aliases the other hashes).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HandRef {
    Own,
    Move,
    Swd,
    Arw,
    Def,
}

#[derive(Clone, Debug)]
pub struct Ai {
    pub entrant: usize,
    pub rank: i64,
    pub move_p: i64,
    pub swd_p: i64,
    pub arw_p: i64,
    pub hand_ref: HandRef,
    pub hand_own: Hand,
    pub hand_move_value: Hand,
    pub hand_swd_value: Hand,
    pub hand_arw_value: Hand,
    pub hand_def_value: Hand,
    pub hand_useless_value: Vec<(usize, i64)>,
    pub chara_change_value: Vec<i64>,
    /// `@chara_feat_value` (feat inventory -> AI check), unused without feats.
    pub chara_feat_value: Vec<(i64, V)>,
    pub think_num: i64,
    pub alive: bool,
}

fn b(v: i64) -> V {
    V::B(v != 0)
}

impl Ai {
    fn hand(&mut self) -> &mut Hand {
        match self.hand_ref {
            HandRef::Own => &mut self.hand_own,
            HandRef::Move => &mut self.hand_move_value,
            HandRef::Swd => &mut self.hand_swd_value,
            HandRef::Arw => &mut self.hand_arw_value,
            HandRef::Def => &mut self.hand_def_value,
        }
    }

    fn reset_hand(&mut self) {
        self.hand_ref = HandRef::Own;
        self.hand_own = Vec::new();
    }
}

impl World {
    fn ai(&mut self) -> &mut Ai {
        self.ai.as_mut().expect("no AI")
    }

    /// AI.new(context, duel, entrant, cards, foe_cards, rank).
    pub(crate) fn create_ai(&mut self, entrant: usize, rank: i64) {
        self.init_events(Obj::Ai);
        self.ai = Some(Ai {
            entrant,
            rank,
            move_p: 0,
            swd_p: 0,
            arw_p: 0,
            hand_ref: HandRef::Own,
            hand_own: Vec::new(),
            hand_move_value: Vec::new(),
            hand_swd_value: Vec::new(),
            hand_arw_value: Vec::new(),
            hand_def_value: Vec::new(),
            hand_useless_value: Vec::new(),
            chara_change_value: Vec::new(),
            chara_feat_value: Vec::new(),
            think_num: 0,
            alive: true,
        });
        self.add_finish_listener(Obj::Ai, "one_to_one_ai", Listener::Method(Obj::Ai, "finish_ai"));
        self.ents[entrant].start_ok = true;
        let l = |m| Listener::Method(Obj::Ai, m);
        self.add_start_listener(Obj::Duel, "move_card_drop_phase", l("duel_move_card_drop_handler"));
        self.add_start_listener(Obj::Duel, "attack_card_drop_phase", l("duel_attack_card_phase_handler"));
        self.add_start_listener(Obj::Duel, "deffence_card_drop_phase", l("duel_deffence_card_phase_handler"));
        self.add_start_listener(Obj::Duel, "chara_change_phase", l("duel_chara_change_phase_handler"));
        self.add_finish_listener(Obj::Duel, "change_initiative_phase", l("duel_change_initiative_phase_handler"));
        self.add_start_listener(Obj::Duel, "dead_chara_change_phase", l("duel_dead_chara_change_phase_handler"));
    }

    /// AI.update.
    pub fn ai_update(&mut self) {
        if self.ai.as_ref().is_some_and(|a| a.alive) {
            self.event_resume(Obj::Ai);
        }
    }

    fn ai_ent(&self) -> usize {
        self.ai.as_ref().unwrap().entrant
    }

    pub(crate) fn ai_pred(&mut self, m: &str) -> bool {
        match m {
            "solved?" => {
                let a = self.ai();
                a.think_num >= a.rank
            }
            "wait?" => false,
            "chance_none?" => !self.ai_chance(),
            _ => panic!("AI#{m} is not ported yet"),
        }
    }

    /// `chance?`: chance cards go to `@hand_value` with value 10.
    fn ai_chance(&mut self) -> bool {
        let e = self.ai_ent();
        let mut n = 0;
        for c in self.ents[e].cards.clone() {
            let ev = self.cards[c].event_no;
            if ev > 0 && ev < 11 {
                n += 1;
                hset(self.ai().hand(), c, [10, 1]);
            }
        }
        n > 0
    }

    /// `carce?`: curse cards go to `@hand_value` with value 10.
    fn ai_carce(&mut self) -> bool {
        let e = self.ai_ent();
        let mut n = 0;
        for c in self.ents[e].cards.clone() {
            if self.cards[c].event_no > 10 {
                n += 1;
                hset(self.ai().hand(), c, [10, 1]);
            }
        }
        n > 0
    }

    /// `@hand_value.delete_if { |k, v| action([k.id], [v[1]]) if in hand && v[0] >= min }`.
    fn ai_drop(&mut self, action: &'static str, min: i64) {
        let e = self.ai_ent();
        let entries = self.ai().hand().clone();
        let mut keep: Hand = Vec::new();
        for (k, v) in entries {
            let mut del = false;
            if self.ents[e].cards.contains(&k) && v[0] >= min {
                let id = self.cards[k].id;
                del = self.ev(Obj::Ent(e as u8), action, vec![V::A(vec![V::I(id)]), V::A(vec![b(v[1])])]).truthy();
            }
            if !del {
                keep.push((k, v));
            }
        }
        // delete_if works on the live hash; entries are only removed here.
        let h = self.ai().hand();
        h.retain(|x| keep.iter().any(|y| y.0 == x.0));
    }

    fn useless_card_mearge(&mut self) {
        let a = self.ai();
        for (l, w) in a.hand_useless_value.clone() {
            let h = a.hand();
            match h.iter_mut().find(|e| e.0 == l) {
                Some(e) => e.1[0] += w,
                None => h.push((l, [w, 1])),
            }
        }
    }

    fn cards_points(&mut self, t: i64, which: HandRef) -> i64 {
        let e = self.ai_ent();
        let mut ret = 0;
        for c in self.ents[e].cards.clone() {
            for u in [false, true] {
                let v = self.cards[c].get_type_value(t, u);
                if v > 0 {
                    ret += v;
                    let a = self.ai();
                    let h = match which {
                        HandRef::Swd => &mut a.hand_swd_value,
                        HandRef::Arw => &mut a.hand_arw_value,
                        HandRef::Def => &mut a.hand_def_value,
                        _ => unreachable!(),
                    };
                    hset(h, c, [5 + v, u as i64]);
                }
            }
        }
        ret
    }

    fn cards_move_points(&mut self) -> i64 {
        let e = self.ai_ent();
        let mut ret = 0;
        for c in self.ents[e].cards.clone() {
            if ret > 3 {
                break;
            }
            for u in [false, true] {
                let v = self.cards[c].get_type_value(MOVE, u);
                if v > 0 {
                    ret += v;
                    hset(&mut self.ai().hand_move_value, c, [12 - ret, u as i64]);
                }
            }
        }
        ret
    }

    fn feat_hand_set(&mut self) -> V {
        if !self.ai().chara_feat_value.is_empty() {
            unimplemented!("AI feat hands");
        }
        V::Nil
    }

    pub(crate) fn ai_func(&mut self, f: &str, args: Vec<V>) -> V {
        let _ = args;
        let e = self.ai_ent();
        let eo = Obj::Ent(e as u8);
        match f {
            "think" | "waiting" => V::Nil,
            "finish_ai" => {
                self.remove_all_hook(Obj::Ai);
                self.remove_all_event_listener(Obj::Ai);
                self.ai().alive = false;
                V::Nil
            }
            "duel_move_card_drop_handler" => {
                self.ai().chara_feat_value.clear();
                self.ev(Obj::Ai, "choice_move_card_action", vec![])
            }
            "duel_attack_card_phase_handler" => {
                if self.ents[e].initiative {
                    self.ev(Obj::Ai, "choice_attack_card_action", vec![]);
                }
                V::Nil
            }
            "duel_deffence_card_phase_handler" => {
                if !self.ents[e].initiative {
                    self.ev(Obj::Ai, "choice_deffence_card_action", vec![]);
                }
                V::Nil
            }
            "duel_chara_change_phase_handler" | "duel_dead_chara_change_phase_handler" => {
                self.ev(Obj::Ai, "choice_chara_card_action", vec![])
            }
            "duel_change_initiative_phase_handler" => {
                if self.ai().rank < CPU_AI_MEDIUM {
                    return V::Nil;
                }
                let s = self.ents[e].cards.len() as i64;
                let mut useless = Vec::new();
                for c in self.ents[e].cards.clone() {
                    useless.push((c, s - self.cards[c].get_value_max(None)));
                }
                self.ai().hand_useless_value = useless;
                if !self.ai().chara_feat_value.is_empty() {
                    unimplemented!("AI feat hands");
                }
                V::Nil
            }
            "choice_move_card" | "choice_attack_card" | "choice_deffence_card" | "choice_chara_card" | "reset_think_num" => {
                self.ai().think_num = 0;
                V::Nil
            }
            "drop_chance_card" => {
                self.ai_chance();
                self.ai_drop("move_card_add_action", 10);
                V::Nil
            }
            "drop_move_card" => {
                self.ai_drop("move_card_add_action", 9);
                V::Nil
            }
            "drop_attack_card" => {
                self.ai_carce();
                self.useless_card_mearge();
                self.ai_drop("attack_card_add_action", 3);
                V::Nil
            }
            "drop_deffence_card" => {
                self.ai_carce();
                self.useless_card_mearge();
                self.ai_drop("deffence_card_add_action", 3);
                V::Nil
            }
            "set_chara_card" => {
                let v = self.ai().chara_change_value.clone();
                let max = v.iter().copied().max();
                let idx = max.and_then(|m| v.iter().position(|&x| x == m));
                self.ev(eo, "chara_change_action", vec![idx.map(|i| V::I(i as i64)).unwrap_or(V::Nil)]);
                self.ai().chara_change_value.clear();
                V::Nil
            }
            "done_init" => {
                self.ev(eo, "init_done_action", vec![]);
                self.ai().reset_hand();
                V::Nil
            }
            "done_attack" => {
                self.ev(eo, "attack_done_action", vec![]);
                self.ai().reset_hand();
                V::Nil
            }
            "done_deffence" => {
                self.ev(eo, "deffence_done_action", vec![]);
                self.ai().reset_hand();
                V::Nil
            }
            "move_feat_hand_set" | "attack_feat_hand_set" | "deffence_feat_hand_set" => self.feat_hand_set(),
            "decision_feat" => {
                if self.ai().rank < CPU_AI_FEAT_ON {
                    let r = self.ai().rank;
                    self.ai().think_num = r;
                }
                if (0..=4).contains(&self.ai().think_num) {
                    unimplemented!("AI feat decisions");
                }
                V::Nil
            }
            "decision_dist" => {
                match self.ai().think_num {
                    0 => {
                        self.ev(eo, "set_direction_action", vec![V::I(DIRECTION_STAY)]);
                        let p = self.cards_move_points();
                        let a = self.ai();
                        a.move_p = p;
                        a.think_num += 1;
                    }
                    1 => {
                        let p = self.cards_points(SWD, HandRef::Swd);
                        let a = self.ai();
                        a.swd_p = p;
                        a.think_num += 1;
                    }
                    2 => {
                        let p = self.cards_points(ARW, HandRef::Arw);
                        let a = self.ai();
                        a.arw_p = p;
                        a.think_num += 1;
                    }
                    3 => {
                        let (move_p, swd_p, arw_p) = {
                            let a = self.ai();
                            (a.move_p, a.swd_p, a.arw_p)
                        };
                        if move_p > 0 {
                            let fwd = swd_p > arw_p;
                            let n = self.ai().hand_move_value.len();
                            for j in 0..n {
                                let a = self.ai();
                                let k = a.hand_move_value[j].0;
                                let sub = if fwd { hget(&a.hand_swd_value, k) } else { hget(&a.hand_arw_value, k) };
                                if let Some(s) = sub {
                                    a.hand_move_value[j].1[0] -= s[0];
                                }
                                let dir = if fwd { DIRECTION_FORWARD } else { DIRECTION_BACKWARD };
                                self.ev(eo, "set_direction_action", vec![V::I(dir)]);
                            }
                        }
                        self.ai().think_num += 1;
                    }
                    4 => {
                        // `case [v][1]` is always nil: no direction change.
                        self.ai().think_num += 1;
                    }
                    5 => {
                        let a = self.ai();
                        a.hand_ref = HandRef::Move;
                        a.think_num = a.rank;
                    }
                    _ => {}
                }
                V::Nil
            }
            "decision_attack" => {
                match self.ai().think_num {
                    0 => {
                        if self.ents[e].distance == 1 {
                            self.cards_points(SWD, HandRef::Swd);
                        } else {
                            self.cards_points(ARW, HandRef::Arw);
                        }
                        self.ai().think_num += 1;
                    }
                    1 => {
                        let d = self.ents[e].distance;
                        let a = self.ai();
                        a.hand_ref = if d == 1 { HandRef::Swd } else { HandRef::Arw };
                        a.think_num = a.rank;
                    }
                    _ => {}
                }
                V::Nil
            }
            "decision_deffence" => {
                match self.ai().think_num {
                    0 => {
                        self.cards_points(DEF, HandRef::Def);
                        self.ai().think_num += 1;
                    }
                    1 => {
                        let a = self.ai();
                        a.hand_ref = HandRef::Def;
                        a.think_num = a.rank;
                    }
                    _ => {}
                }
                V::Nil
            }
            "decision_chara_change" => {
                match self.ai().think_num {
                    0..=3 => self.ai().think_num += 1,
                    4 => {
                        let v = self.ents[e].hit_points.iter().map(|&h| if h == 0 { 0 } else { 100 - h }).collect();
                        let a = self.ai();
                        a.chara_change_value = v;
                        a.think_num = a.rank;
                    }
                    _ => {}
                }
                V::Nil
            }
            _ => panic!("AI#{f} is not ported yet"),
        }
    }
}
