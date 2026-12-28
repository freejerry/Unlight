//! MultiDuel (rule/multi_duel.rb): the 3 vs 3 duel and its phases.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use super::num::Num;
use super::entrant::{Weapon, FIELD_FOG};
use super::event::Listener;
use super::{CcRow, Chara, Master, Obj, RubyRandom, World, V};

pub const RULE_1VS1: i64 = 0;
pub const RULE_3VS3: i64 = 1;
pub const SLOT_MAX_EVENT: usize = 6;
pub const DEFAULT_DISTANCE: i64 = 2;
pub const BATTLE_TIMEOUT_TURN: i64 = 18;
pub const EXP_POW: i64 = 5;
pub const GEM_POW: i64 = 10;
pub const RESULT_WIN: i64 = 0;
pub const RESULT_LOSE: i64 = 1;
pub const RESULT_DRAW: i64 = 2;
pub const DUEL_BONUS_FIRST_ATTACK: i64 = 1;
pub const DUEL_BONUS_STRIKE_KILL: i64 = 2;
pub const DUEL_BONUS_SURVIVER: i64 = 3;
pub const DUEL_BONUS_POW: f64 = 10.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum AiType {
    None,
    QuestAi,
    DuelAi,
    ProfoundAi,
    ProxyAi,
}

/// One side's deck as MultiDuel.new receives it.
#[derive(Clone, Debug, Default)]
pub struct DeckIn {
    pub cards: Vec<CcRow>,
    /// Event cards per slot (the rows `EventCard[id]` read when the deck loaded).
    pub event_cards: Vec<Vec<super::EcRow>>,
    pub weapon_cards: Vec<Option<Vec<Weapon>>>,
}

#[derive(Clone, Debug)]
pub struct DuelParams {
    pub names: [String; 2],
    pub decks: [DeckIn; 2],
    pub rule: i64,
    pub is_get_bp: bool,
    pub ai: AiType,
    pub stage: i64,
    pub hp_sets: [[i64; 3]; 2],
    pub bonus_level: i64,
    pub wild_items_id: i64,
    pub timeout_turn: i64,
    pub ai_rank: i64,
    pub ups: [i64; 3],
    /// `CpuCardData[wild_items_id].treasure_items` (`None` without one):
    /// (step, [type, id, num]) by step.
    pub wild_items: Option<Vec<(i64, [Option<i64>; 3])>>,
}

/// One entry of `@result`.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct DuelResult {
    pub result: i64,
    pub gems: i64,
    pub exp: i64,
    pub damage: Option<Vec<super::num::Num>>,
    pub remain_hp: Vec<super::num::Num>,
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct DuelSt {
    pub rule: i64,
    pub is_get_bp: bool,
    pub turn: i64,
    pub ai_type: Option<AiType>,
    pub initi: [usize; 2],
    pub result: Vec<DuelResult>,
    pub bp: Vec<super::num::Num>,
    pub tmp_damage: super::num::Num,
    pub tmp_dice: V,
    pub tmp_dice_heads_atk: i64,
    pub tmp_dice_heads_def: i64,
    pub dice_attributes: V,
    pub roll_cancel: bool,
    pub battle_timeout_turn: i64,
    pub first_attack_bonus_done: bool,
    pub bonus_level: i64,
    pub wild_items_id: i64,
    pub wild_items: Option<Vec<(i64, [Option<i64>; 3])>>,
    pub avatar_names: [String; 2],
    pub ai_rank: i64,
    pub finished: bool,
    pub(crate) quest_settlements: u64,
    /// `profound_id` (the raid vortex of this duel; nil elsewhere).
    pub profound_id: Option<i64>,
}

impl World {
    fn commit_quest_phase(&mut self) {
        if self.duel.ai_type == Some(AiType::QuestAi) {
            self.duel.quest_settlements += 1;
        }
    }

    /// MultiDuel.new.
    pub fn new_multi_duel(m: Arc<Master>, rng: RubyRandom, now: i64, p: DuelParams) -> World {
        let mut w = World {
            serial: super::next_serial(),
            m,
            rng,
            now,
            chains: Vec::new(),
            ctxs: Default::default(),
            states: HashMap::new(),
            resumed: HashSet::new(),
            ext: None,
            ext_data: None,
            ctrl_ext: None,
            prf_chara_ranking: None,
            ctrl: None,
            duel: DuelSt::default(),
            ents: Default::default(),
            deck: Default::default(),
            edecks: Default::default(),
            cards: Vec::new(),
            charas: [Vec::new(), Vec::new(), Vec::new(), Vec::new()],
            rekey_log: Vec::new(),
            ai: None,
            rewards: [None, None],
        };
        w.init_events(Obj::Duel);
        w.duel.rule = p.rule;
        w.duel.is_get_bp = p.is_get_bp;
        w.duel.ai_type = Some(p.ai);
        let fillers = w.m.fillers();
        let mut evs: [Vec<super::EcRow>; 2] = [Vec::new(), Vec::new()];
        let mut weapons: [Vec<Option<Vec<Weapon>>>; 2] = [Vec::new(), Vec::new()];
        for s in 0..2 {
            let d = &p.decks[s];
            if p.rule == RULE_1VS1 {
                w.charas[s] = d.cards.iter().take(1).map(|r| Chara { row: r.clone(), ..Default::default() }).collect();
                // event_cards << deck.event_cards[0].flatten: one element.
                let mut slots = 1;
                evs[s] = d.event_cards.first().cloned().unwrap_or_default();
                while slots < SLOT_MAX_EVENT {
                    let i = w.rand(fillers.len() as i64) as usize;
                    evs[s].push(fillers[i].clone().expect("undefined method `event_no' for nil:NilClass"));
                    slots += 1;
                }
                weapons[s] = vec![d.weapon_cards.first().cloned().flatten()];
            } else {
                w.charas[s] = d.cards.iter().map(|r| Chara { row: r.clone(), ..Default::default() }).collect();
                evs[s] = d.event_cards.iter().flatten().cloned().collect();
                while evs[s].len() < SLOT_MAX_EVENT * d.cards.len() {
                    let i = w.rand(fillers.len() as i64) as usize;
                    evs[s].push(fillers[i].clone().expect("undefined method `event_no' for nil:NilClass"));
                }
                weapons[s] = d.weapon_cards.clone();
            }
        }
        let [w0, w1] = weapons;
        w.create_entrant(0, w0, DEFAULT_DISTANCE, p.hp_sets[0], [0, 0, 0]);
        w.create_entrant(1, w1, DEFAULT_DISTANCE, p.hp_sets[1], p.ups);
        w.create_deck(p.stage);
        for s in 0..2 {
            for i in 0..w.charas[s].len() {
                w.chara_init_card(s, i, s);
            }
            w.chara_init_event(s, 0);
        }
        w.duel.avatar_names = p.names.clone();
        w.duel.initi = [0, 1];
        let [e1, e2] = evs;
        w.create_event_decks(e1, e2);
        w.add_finish_listener(Obj::Duel, "three_to_three_duel", Listener::Method(Obj::Duel, "finish_game"));
        w.duel.tmp_dice = V::A(vec![]);
        w.duel.dice_attributes = V::A(vec![]);
        w.duel.battle_timeout_turn = p.timeout_turn;
        let lv = |w: &World, s: usize| w.charas[s].iter().map(|c| c.row.level * EXP_POW).sum::<i64>();
        w.ents[0].result_exp = lv(&w, 1) as f64;
        w.ents[1].result_exp = lv(&w, 0) as f64;
        w.ents[0].result_gems = w.charas[1].len() as i64 * GEM_POW;
        w.ents[1].result_gems = w.charas[0].len() as i64 * GEM_POW;
        w.duel.ai_rank = p.ai_rank;
        match p.ai {
            AiType::QuestAi => {
                w.create_ai(1, p.ai_rank);
                w.ev(Obj::Ai, "one_to_one_ai", vec![]);
            }
            AiType::DuelAi => {
                // The duel AI plays alpha; `result_exp * 1.0` makes it a Float (already f64 here).
                w.create_ai(0, crate::rule::ai::CPU_AI_FEAT_ON);
                w.ev(Obj::Ai, "one_to_one_ai", vec![]);
            }
            AiType::ProfoundAi => {
                w.create_ai(1, crate::rule::ai::CPU_AI_FEAT_ON);
                w.ev(Obj::Ai, "one_to_one_ai", vec![]);
            }
            _ => {}
        }
        w.duel.bonus_level = p.bonus_level;
        w.duel.wild_items_id = p.wild_items_id;
        w.duel.wild_items = if p.wild_items_id != 0 { p.wild_items.clone() } else { None };
        w
    }

    /// MultiDuel#change_player_to_ai(index): the AI takes over the other side.
    pub fn change_player_to_ai(&mut self, index: usize) {
        let e = if index == 0 { 1 } else { 0 };
        self.create_ai(e, crate::rule::ai::CPU_AI_FEAT_ON);
        self.ev(Obj::Ai, "one_to_one_ai", vec![]);
        self.duel.ai_type = Some(AiType::ProxyAi);
    }

    /// MultiDuel#set_over_turn: ends a raid duel at once.
    pub fn set_over_turn(&mut self) {
        let t = self.duel.battle_timeout_turn;
        self.duel.turn = t;
        self.st(Obj::Duel, "three_to_three_duel").counter = t;
    }

    pub fn first_entrant(&self) -> usize {
        self.duel.initi[0]
    }

    pub fn second_entrant(&self) -> usize {
        self.duel.initi[1]
    }

    /// MultiDuel#update.
    /// `MultiDuel.update` under the server loop's `rescue`: an exception
    /// leaves the context active, so later updates do nothing, and comes
    /// back as the message to log.
    pub fn duel_update_rescued(&mut self) -> Result<(), String> {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.duel_update())).map_err(super::panic_message)
    }

    /// `AI.update` under the server loop's `rescue`.
    pub fn ai_update_rescued(&mut self) -> Result<(), String> {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.ai_update())).map_err(super::panic_message)
    }

    pub fn duel_update(&mut self) {
        if !self.duel.finished {
            self.event_resume(Obj::Duel);
        }
    }

    pub(crate) fn duel_pred(&mut self, m: &str) -> bool {
        match m {
            "timeout?" => self.duel.turn >= self.duel.battle_timeout_turn,
            _ => panic!("MultiDuel#{m} is not ported yet"),
        }
    }

    /// `set_initiative(alpha)`.
    fn set_initiative(&mut self, alpha: bool) {
        self.duel.initi = if alpha { [0, 1] } else { [1, 0] };
        self.ents[0].initiative = alpha;
        self.ents[1].initiative = !alpha;
        self.ents[0].seconds = false;
        self.ents[1].seconds = false;
        self.ev(Obj::Ent(0), "set_initiative_event", vec![]);
        self.ev(Obj::Ent(1), "set_initiative_event", vec![]);
    }

    fn deal_alternately(&mut self, mut ret: [Vec<usize>; 2]) {
        while !(ret[0].is_empty() && ret[1].is_empty()) {
            for (e, r) in ret.iter_mut().enumerate() {
                if !r.is_empty() {
                    let c = r.remove(0);
                    self.ev(Obj::Ent(e as u8), "dealed_event", vec![V::Card(c)]);
                }
            }
        }
    }

    fn table_v(&self, e: usize) -> V {
        V::A(self.ents[e].table.iter().map(|&c| V::Card(c)).collect())
    }

    pub(crate) fn duel_func(&mut self, f: &str, args: Vec<V>) -> V {
        let _ = &args;
        match f {
            "start" => V::A(vec![]),
            "start_turn" => {
                let (a, b) = (self.first_entrant(), self.second_entrant());
                self.ent_func(a, "sealed", vec![]);
                self.ent_func(b, "sealed", vec![]);
                if self.duel.turn == 0 {
                    self.ev(Obj::Ent(0), "update_weapon_event", vec![]);
                    self.ev(Obj::Ent(1), "update_weapon_event", vec![]);
                }
                self.duel.turn += 1;
                V::I(self.duel.turn)
            }
            "refill_card" => {
                let mut ret = [Vec::new(), Vec::new()];
                for (e, r) in ret.iter_mut().enumerate() {
                    let n = self.ents[e].cards_lack_num();
                    *r = self.draw_cards(Obj::Deck, n);
                }
                let res = V::A(ret.iter().map(|r| V::A(r.iter().map(|&c| V::Card(c)).collect())).collect());
                self.deal_alternately(ret);
                for e in 0..2u8 {
                    self.ev(Obj::Ent(e), "move_phase_init_event", vec![]);
                }
                res
            }
            "refill_event_card" => {
                let mut ret = [Vec::new(), Vec::new()];
                for (e, r) in ret.iter_mut().enumerate() {
                    let n = self.ents[e].event_card_draw_num;
                    *r = self.draw_cards(Obj::EvDeck(e as u8), n);
                }
                let res = V::A(ret.iter().map(|r| V::A(r.iter().map(|&c| V::Card(c)).collect())).collect());
                self.deal_alternately(ret);
                res
            }
            "move_card_drop" | "finish_move" | "chara_change" | "dead_chara_change" => V::Nil,
            "determine_move" => {
                self.commit_quest_phase();
                let mut ret = Vec::new();
                for e in 0..2 {
                    ret.push(self.table_v(e));
                    self.ev(Obj::Ent(e as u8), "mp_calc_resolve", vec![]);
                }
                for e in 0..2u8 {
                    self.ev(Obj::Ent(e), "alter_mp_event", vec![]);
                }
                for e in 0..2u8 {
                    self.ev(Obj::Ent(e), "mp_evaluation_event", vec![]);
                }
                let (a, b) = (&self.ents[0], &self.ents[1]);
                if b.seconds && !a.seconds {
                    self.set_initiative(true);
                } else if a.seconds && !b.seconds {
                    self.set_initiative(false);
                } else if a.tmp_power.abs() > b.tmp_power.abs() {
                    self.set_initiative(true);
                } else if a.tmp_power.abs() < b.tmp_power.abs() {
                    self.set_initiative(false);
                } else {
                    let r = self.rand(2) == 1;
                    self.set_initiative(r);
                }
                // nil * move_point raises: the chain stays active and the duel stops.
                let dir = |w: &World, e: usize| w.ents[e].get_direction().unwrap_or_else(|| panic!("undefined method `*' for nil:NilClass"));
                let ap = dir(self, 0) * self.ents[0].tmp_power.abs();
                let bp = dir(self, 1) * self.ents[1].tmp_power.abs();
                let det = ap + bp;
                let appear = |w: &World, e: usize, mp: Num| if w.ents[e].field_status[FIELD_FOG][1] > 0 { Num::I(0) } else { mp };
                ret.push(appear(self, 0, ap).v());
                ret.push(appear(self, 1, bp).v());
                for e in 0..2u8 {
                    self.ev(Obj::Ent(e), "move_action", vec![(det).v()]);
                    self.ev(Obj::Ent(e), "move_phase_init_event", vec![]);
                }
                V::A(ret)
            }
            "determine_chara_change" | "determine_dead_chara_change" => {
                self.commit_quest_phase();
                for e in 0..2 {
                    self.ents[e].change_done = true;
                    self.ents[e].change_need = false;
                    self.ev(Obj::Ent(e as u8), "battle_phase_init_event", vec![]);
                    self.ev(Obj::Ent(e as u8), "move_phase_init_event", vec![]);
                }
                V::Nil
            }
            "battle_card_drop" => V::A(vec![self.table_v(0), self.table_v(1)]),
            "determine_battle_point" => {
                let ret = V::A(vec![self.table_v(0), self.table_v(1)]);
                let (a, b) = (self.first_entrant(), self.second_entrant());
                self.duel.bp = vec![Num::I(0), Num::I(0)];
                self.ev(Obj::Ent(a as u8), "bp_calc_resolve", vec![]);
                self.ev(Obj::Ent(b as u8), "dp_calc_resolve", vec![]);
                self.duel.dice_attributes = self.ev(Obj::Ent(a as u8), "dice_attribute_regist_event", vec![]);
                self.duel.bp[a] = self.ents[a].tmp_power;
                self.duel.bp[b] = self.ents[b].tmp_power;
                ret
            }
            "battle_result" => {
                let mut ret = Vec::new();
                let mut d = [0i64; 2];
                for i in self.duel.initi {
                    let mut res = Vec::new();
                    // `@bp[i].times`
                    let bp = self.duel.bp[i];
                    let n = bp.int_or(|_| format!("undefined method `times' for {bp}:Float"));
                    for _ in 0..n.max(0) {
                        res.push(self.rand(6));
                    }
                    d[i] += res.iter().filter(|&&x| x > 3).count() as i64;
                    ret.push(V::A(res.into_iter().map(V::I).collect()));
                }
                let [a, b] = self.duel.initi;
                self.duel.tmp_damage = Num::I(d[a] - d[b]);
                self.duel.tmp_dice_heads_atk = d[a];
                self.duel.tmp_dice_heads_def = d[b];
                if self.duel.roll_cancel {
                    ret[1] = V::A(vec![]);
                    self.duel.roll_cancel = false;
                }
                // @tmp_dice is the returned array itself
                self.duel.tmp_dice = V::A(ret.clone());
                V::A(ret)
            }
            "damage" => {
                let [a, b] = self.duel.initi;
                let dmg = self.duel.tmp_damage;
                let max = self.ents[b].current_hit_point_max();
                let striked = max == self.ents[b].current_hit_point() && max <= dmg;
                if dmg > 0 {
                    self.ev(Obj::Ent(b as u8), "damaged_event", vec![(dmg).v()]);
                }
                if !self.duel.first_attack_bonus_done && self.duel.tmp_damage > 0 {
                    self.ev(Obj::Ent(a as u8), "duel_bonus_event", vec![V::I(DUEL_BONUS_FIRST_ATTACK), V::I(1)]);
                    self.duel.first_attack_bonus_done = true;
                }
                if striked {
                    let p = self.ents[b].current_hit_point_max() / 2;
                    self.ev(Obj::Ent(a as u8), "duel_bonus_event", vec![V::I(DUEL_BONUS_STRIKE_KILL), V::I(p)]);
                }
                self.commit_quest_phase();
                self.duel.tmp_damage = Num::I(0);
                self.ev(Obj::Ent(a as u8), "battle_phase_init_event", vec![]);
                self.ev(Obj::Ent(b as u8), "battle_phase_init_event", vec![]);
                V::Nil
            }
            "change_initiative" => {
                let (a, b) = (self.first_entrant(), self.second_entrant());
                self.ents[a].initiative = false;
                self.ents[b].initiative = true;
                self.duel.initi = [b, a];
                V::A(vec![V::I(b as i64), V::I(a as i64)])
            }
            "finish_turn" => V::I(self.duel.turn),
            "finish_game" => {
                self.finish_game();
                V::Nil
            }
            _ => panic!("MultiDuel#{f} is not ported yet"),
        }
    }

    /// `dice(pow, num)` of Entrant#update_gems.
    fn gem_dice(&mut self, pow: f64, num: i64) -> f64 {
        let mut r = 0.0;
        for _ in 0..num {
            r += self.rng.float() * pow;
        }
        r
    }

    fn update_gems(&mut self, e: usize, result: i64) -> i64 {
        let g = self.ents[e].result_gems as f64;
        let m = self.ents[e].special_gem_bonus_multi as f64;
        let d = self.gem_dice(0.3, 4);
        match result {
            RESULT_WIN => (g * 1.0 * (0.4 + d) * m).ceil() as i64,
            RESULT_LOSE => (g * 0.3 * (0.4 + d) * m).trunc() as i64,
            _ => (g * 0.5 * (0.4 + d) * m).round() as i64,
        }
    }

    fn update_exp(&mut self, e: usize, result: i64) -> i64 {
        let en = &mut self.ents[e];
        match result {
            RESULT_WIN => {
                en.base_exp = en.result_exp * en.exp_pow;
                en.exp_bonus = DUEL_BONUS_POW * en.reward_bonus as f64;
                (en.base_exp + en.exp_bonus).ceil() as i64
            }
            RESULT_LOSE => {
                en.base_exp = (en.result_exp * 0.3 * en.exp_pow).round();
                en.exp_bonus = 0.0;
                en.base_exp as i64
            }
            _ => {
                en.base_exp = (en.result_exp * 0.5 * en.exp_pow).round();
                en.exp_bonus = 0.0;
                en.base_exp as i64
            }
        }
    }

    /// `get_reward_result(r)`.
    fn get_reward_result(&self, r: i64) -> i64 {
        use super::reward::*;
        match self.duel.ai_type {
            Some(AiType::None | AiType::DuelAi | AiType::ProxyAi) | None => {
                if self.duel.rule == RULE_1VS1 {
                    if r == RESULT_WIN { RESULT_1VS1_WIN } else { RESULT_1VS1_LOSE }
                } else if self.duel.rule == RULE_3VS3 {
                    if r == RESULT_WIN { RESULT_3VS3_WIN } else { RESULT_3VS3_LOSE }
                } else {
                    RESULT_1VS1_LOSE
                }
            }
            _ => {
                if r == RESULT_WIN { RESULT_CPU_WIN } else { RESULT_CPU_LOSE }
            }
        }
    }

    /// `finish_game`.
    fn finish_game(&mut self) {
        let (t0, t1) = (self.ents[0].total_hit_point(), self.ents[1].total_hit_point());
        let (r0, r1) = if t0 == t1 {
            (RESULT_DRAW, RESULT_DRAW)
        } else if t0 > t1 {
            if t0 == 1 {
                let p = self.charas[1].len() as i64 + 2;
                self.ev(Obj::Ent(0), "duel_bonus_event", vec![V::I(DUEL_BONUS_SURVIVER), V::I(p)]);
            }
            (RESULT_WIN, RESULT_LOSE)
        } else {
            if t1 == 1 {
                let p = self.charas[0].len() as i64 + 2;
                self.ev(Obj::Ent(1), "duel_bonus_event", vec![V::I(DUEL_BONUS_SURVIVER), V::I(p)]);
            }
            (RESULT_LOSE, RESULT_WIN)
        };
        // Reward.new for each side draws its own and the foe's chara card.
        let (n0, n1) = (self.charas[0].len(), self.charas[1].len());
        let rr = |r: i64| self.get_reward_result(r);
        let (g0, g1) = (rr(r0), rr(r1));
        let lv = self.duel.bonus_level;
        // Only the winner's reward gets the wild items (neither on a draw).
        self.reward_new(0, n1, g0, lv, r0 == RESULT_WIN && t0 != t1);
        self.reward_new(1, n0, g1, lv, r1 == RESULT_WIN && t0 != t1);
        let mut ret = Vec::new();
        for (e, r) in [(0, r0), (1, r1)] {
            let gems = self.update_gems(e, r);
            let exp = self.update_exp(e, r);
            let damage = if e == 1 && r1 == RESULT_WIN && t0 != t1 { None } else { Some(self.ents[e].damage_set()) };
            ret.push(DuelResult { result: r, gems, exp, damage, remain_hp: self.ents[e].remain_hp_set() });
        }
        self.duel.finished = true;
        self.duel.result = ret;
    }
}
