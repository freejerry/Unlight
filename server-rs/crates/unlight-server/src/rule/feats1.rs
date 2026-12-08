//! Feat functions ported by hand, feats 1-100 (model/chara_card.rb).

use super::num::Num;
use super::chara::{STATE_ATK_DOWN, STATE_ATK_UP, STATE_BERSERK, STATE_BIND, STATE_CHAOS, STATE_DEAD_COUNT, STATE_DEF_DOWN, STATE_DEF_UP, STATE_MOVE_DOWN, STATE_MOVE_UP, STATE_REGENE, STATE_STICK, STATE_STIGMATA, STATE_STONE, STATE_UNDEAD, STATE_CONTROL, STATE_PARALYSIS, STATE_POISON, STATE_SEAL, STATE_STOP};
use super::deck::{ARW, DEF, MOVE, SPC, SWD};
use super::entrant::{DIRECTION_CHARA_CHANGE, DIRECTION_PEND, DIRECTION_STAY, POINT_CHECK_BATTLE, TABLE_BATTLE};
use super::feat_table::*;
use super::feats::*;
use super::{Obj, World, V};

impl World {
    /// `buffed = set_state(foe.current_chara_card.status[id], power, turn);
    /// on_buff_event(false, ...) if buffed`.
    pub(crate) fn buff_foe(&mut self, s: usize, i: usize, id: usize, power: impl Into<Num>, turn: impl Into<Num>) -> bool {
        let foe = 1 - self.charas[s][i].owner;
        let fc = self.ents[foe].current_chara_card_no;
        let buffed = self.set_state(foe, fc.idx(), id, power, turn);
        if buffed {
            let st = self.charas[foe][fc.idx()].status[id];
            self.on_buff_event(s, i, false, fc.raw(), id, st[0], st[1]);
        }
        buffed
    }

    /// `aca = foe.cards.shuffle; n.times { |a| discard(foe, aca[a]) if aca[a] }`.
    pub(crate) fn discard_foe_random(&mut self, s: usize, i: usize, n: i64) {
        let foe = 1 - self.charas[s][i].owner;
        let mut aca = self.ents[foe].cards.clone();
        self.rng.shuffle(&mut aca);
        for a in 0..n.max(0) as usize {
            if let Some(&c) = aca.get(a) {
                self.chara_discard(s, i, foe, c);
            }
        }
    }

    /// `owner.special_dealed_event(duel.deck.draw_cards_event(n).each { |c| owner.dealed_event(c) })`.
    pub(crate) fn special_deal(&mut self, e: usize, n: impl Into<Num>) {
        let cards = self.ev(Obj::Deck, "draw_cards_event", vec![n.into().v()]);
        for c in cards.arr() {
            self.ev(Obj::Ent(e as u8), "dealed_event", vec![c.clone()]);
        }
        self.ev(Obj::Ent(e as u8), "special_dealed_event", vec![cards]);
    }

    /// `steal_deal(c)`.
    pub(crate) fn steal_deal(&mut self, s: usize, i: usize, c: usize) -> i64 {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let lock = |w: &World, e: usize| w.ents[e].field_status[super::entrant::FIELD_AC_LOCK][1] > 0;
        if !self.ents[foe].cards.is_empty() && !(lock(self, owner) || lock(self, foe)) {
            let pos = self.ents[foe].cards.iter().position(|&x| x == c);
            let taken = match pos {
                Some(p) => V::Card(self.ents[foe].cards.remove(p)),
                None => V::Nil,
            };
            self.ev(Obj::Ent(owner as u8), "steal_dealed_event", vec![V::A(vec![taken])]);
            1
        } else {
            0
        }
    }

    /// `array.sort_by { rand }`.
    pub(crate) fn sort_by_rand<T: Copy>(&mut self, a: Vec<T>) -> Vec<T> {
        let mut k: Vec<(f64, T)> = a.into_iter().map(|x| (self.rng.float(), x)).collect();
        k.sort_by(|x, y| x.0.partial_cmp(&y.0).unwrap());
        k.into_iter().map(|x| x.1).collect()
    }

    /// The karmic-phantom reroll: `dice_roll_event(duel.battle_result)` and
    /// keep the old result when the new damage is lower.
    pub(crate) fn reroll_keep_better(&mut self, owner: usize) {
        let (d, atk, def) = (self.duel.tmp_damage, self.duel.tmp_dice_heads_atk, self.duel.tmp_dice_heads_def);
        let dice = self.duel_func("battle_result", vec![]);
        self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![dice]);
        if self.duel.tmp_damage < d {
            self.duel.tmp_damage = d;
            self.duel.tmp_dice_heads_atk = atk;
            self.duel.tmp_dice_heads_def = def;
        }
    }

    fn curse_care_play_cutin(&mut self, s: usize, i: usize) {
        if !self.cv(s, i, "curse_care_cutin_played").truthy() {
            self.use_feat_event(s, i, FEAT_CURSE_CARE);
            self.set_cv(s, i, "curse_care_cutin_played", V::B(true));
        }
    }

    fn curse_care_hp_check(&mut self, s: usize, i: usize, dmg: impl Into<Num>) -> bool {
        let dmg: Num = dmg.into();
        let owner = self.charas[s][i].owner;
        let line = match self.cv(s, i, "curse_care_dead_line") {
            V::I(x) => x,
            v => panic!("curse_care_dead_line is {v:?}"),
        };
        if self.ents[owner].current_hit_point() <= line + dmg {
            self.set_cv(s, i, "curse_care_actuate_ex", V::B(true));
            if dmg > 0 {
                self.set_cv(s, i, "curse_care_actuate_normal", V::B(true));
            }
            true
        } else {
            false
        }
    }

    fn curse_care_healing(&mut self, s: usize, i: usize) {
        let owner = self.charas[s][i].owner;
        if self.cv(s, i, "curse_care_actuate_ex").truthy()
            && !self.cv(s, i, "curse_care_healed").truthy()
            && self.ents[owner].current_hit_point() > 0
        {
            self.healed_event(owner, 3);
            self.set_cv(s, i, "curse_care_healed", V::B(true));
        }
    }

    /// `get_hps(entrant, except_current)`: indexes of living cards.
    pub(crate) fn get_hps(&self, e: usize, except_current: bool) -> Vec<usize> {
        let cur = self.ents[e].current_chara_card_no;
        (0..self.ents[e].hit_points.len()).filter(|&k| !(except_current && cur.is(k)) && self.ents[e].hit_points[k] > 0).collect()
    }

    /// `off_buff_event(true, owner.current_chara_card_no, id, @cc.status[id][0])`.
    pub(crate) fn off_buff_self(&mut self, s: usize, i: usize, id: usize) {
        let owner = self.charas[s][i].owner;
        let idx = self.ents[owner].current_chara_card_no;
        let v = self.charas[s][i].status[id][0];
        let args = vec![V::B(true), V::I(idx.raw()), V::I(id as i64), v.v()];
        self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", args);
    }


    /// `on_transform_sequence(player, type)`.
    pub(crate) fn on_transform_sequence(&mut self, s: usize, i: usize, player: bool, ty: i64) {
        self.ev(Obj::Chara(s as u8, i as u8), "on_transform_event", vec![V::B(player), V::I(ty)]);
        let owner = self.charas[s][i].owner;
        self.update_trap_all(if player { owner } else { 1 - owner });
    }

    /// `off_transform_sequence(player)`.
    pub(crate) fn off_transform_sequence(&mut self, s: usize, i: usize, player: bool) {
        let owner = self.charas[s][i].owner;
        let target = if player { owner } else { 1 - owner };
        let tc = self.ents[target].current_chara_card_no;
        self.charas[target][tc.idx()].special_status[super::chara::SPECIAL_STATE_CAT][1] = 0;
        self.ev(Obj::Chara(s as u8, i as u8), "off_transform_event", vec![V::B(player)]);
        self.update_trap_all(target);
    }

    /// `owner.party_healed_event(i, d)` for every other living card.
    pub(crate) fn party_heal_others(&mut self, owner: usize, d: impl Into<Num>) {
        let d: Num = d.into();
        let cur = self.ents[owner].current_chara_card_no;
        for k in 0..self.ents[owner].hit_points.len() {
            if !cur.is(k) && self.ents[owner].hit_points[k] > 0 {
                self.ev(Obj::Ent(owner as u8), "party_healed_event", vec![V::I(k as i64), d.v()]);
            }
        }
    }

    /// Adds `n` turns of stigmata to the card (or sets it), then on_buff_event.
    pub(crate) fn add_stigmata(&mut self, s: usize, i: usize, n: i64) {
        if self.charas[s][i].status[STATE_STIGMATA][1] > 0 {
            let st = &mut self.charas[s][i].status[STATE_STIGMATA];
            st[1] = (st[1] + n).min(9);
            let owner = self.charas[s][i].owner;
            let idx = self.ents[owner].current_chara_card_no;
            let st = self.charas[s][i].status[STATE_STIGMATA];
            self.on_buff_event(s, i, true, idx.raw(), STATE_STIGMATA, st[0], st[1]);
        } else {
            self.buff_self(s, i, STATE_STIGMATA, 1, n);
        }
    }

    pub(crate) fn feats_1(&mut self, s: usize, i: usize, f: &str, _args: &[V]) -> Option<V> {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let fe = |w: &World, no: i64| w.fe(s, i, no);
        match f {
            "use_strike_feat_damage" => {
                if fe(self, FEAT_STRIKE) {
                    if self.duel.tmp_damage > 0 {
                        // duel.tmp_damage.times { ... }
                        let n = self.duel.tmp_damage.times();
                        self.discard_foe_random(s, i, n);
                    }
                    self.set_fe(s, i, FEAT_STRIKE, false);
                }
            }
            "use_thorn_feat_damage" => {
                if fe(self, FEAT_THORN) {
                    if self.duel.tmp_damage <= 0 && self.ents[foe].tmp_power > 0 {
                        let d = self.duel.tmp_dice_heads_def - self.duel.tmp_dice_heads_atk;
                        if d > 0 {
                            let fe_ = self.first_entrant();
                            let dmg = self.attribute_damage(s, i, ATTRIBUTE_COUNTER, foe, d);
                            self.damaged_event(fe_, dmg);
                        }
                    }
                    self.set_fe(s, i, FEAT_THORN, false);
                }
            }
            "finish_charge_feat" => {
                if fe(self, FEAT_CHARGE) {
                    self.set_fe(s, i, FEAT_CHARGE, false);
                    self.use_feat_event(s, i, FEAT_CHARGE);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-1)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-1)]);
                }
            }
            "check_move_mirage_feat" => {
                if !self.cv(s, i, "mirage_checked").truthy() && !self.ents[owner].initiative {
                    self.ents[owner].reset_feat_on_cards(FEAT_MIRAGE);
                    self.chara_check_feat(s, i, FEAT_MIRAGE);
                    self.set_cv(s, i, "mirage_checked", V::B(true));
                    self.point_check(owner, POINT_CHECK_BATTLE, false);
                }
            }
            "use_mirage_feat" => {
                if fe(self, FEAT_MIRAGE) && !self.ents[owner].initiative {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_MIRAGE);
                }
            }
            "finish_mirage_feat" => {
                self.set_cv(s, i, "mirage_checked", V::B(false));
                if fe(self, FEAT_MIRAGE) && !self.ents[owner].initiative {
                    self.set_fe(s, i, FEAT_MIRAGE, false);
                    self.use_feat_event(s, i, FEAT_MIRAGE);
                }
            }
            "use_frenzy_eyes_feat" | "use_hi_aiming_feat" | "use_hi_frenzy_eyes_feat" | "use_hi_shadow_shot_feat" => {
                let no = match f {
                    "use_frenzy_eyes_feat" => FEAT_FRENZY_EYES,
                    "use_hi_aiming_feat" => FEAT_HI_AIMING,
                    "use_hi_frenzy_eyes_feat" => FEAT_HI_FRENZY_EYES,
                    _ => FEAT_HI_SHADOW_SHOT,
                };
                if fe(self, no) {
                    self.ents[owner].tmp_power += 3;
                }
            }
            "use_hi_smash_feat" => {
                if fe(self, FEAT_HI_SMASH) {
                    self.ents[owner].tmp_power += 5;
                }
            }
            "use_frenzy_eyes_feat_damage" => {
                if fe(self, FEAT_FRENZY_EYES) {
                    let n = self.feat_pow(s, i, FEAT_FRENZY_EYES);
                    self.discard_foe_random(s, i, n);
                    self.set_fe(s, i, FEAT_FRENZY_EYES, false);
                }
            }
            "use_abyss_feat" => {
                if fe(self, FEAT_ABYSS) {
                    self.set_cv(s, i, "feat_abyss_bornus_damage", V::I(0));
                }
            }
            "finish_abyss_feat" => {
                if fe(self, FEAT_ABYSS) {
                    self.set_fe(s, i, FEAT_ABYSS, false);
                    self.use_feat_event(s, i, FEAT_ABYSS);
                    let bonus = match self.cv(s, i, "feat_abyss_bornus_damage") {
                        V::Nil => 0,
                        v => v.i(),
                    };
                    let d = (self.get_battle_table_point(owner, SPC) + 1).div_euclid(2) + bonus;
                    if self.feat_pow(s, i, FEAT_ABYSS) > 0 {
                        let fe_ = self.first_entrant();
                        self.healed_event(fe_, d);
                    }
                    let se = self.second_entrant();
                    let dmg = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                    self.damaged_event(se, dmg);
                }
            }
            "use_rapid_sword_feat" => {
                if fe(self, FEAT_RAPID_SWORD) {
                    let p = self.get_battle_table_point(owner, SWD);
                    let add = if self.feat_pow(s, i, FEAT_RAPID_SWORD) == 2 { (p + 1).div_euclid(2) } else { p };
                    self.ents[owner].tmp_power += add;
                }
            }
            "use_anger_feat" => {
                if fe(self, FEAT_ANGER) {
                    let m = (self.charas[s][i].row.hp - self.ents[owner].current_hit_point()) * 2;
                    let max = self.feat_pow(s, i, FEAT_ANGER);
                    self.ents[owner].tmp_power += if m > max { Num::I(max) } else { m };
                }
            }
            "finish_power_stock_feat" | "finish_hi_power_stock_feat" => {
                let no = if f == "finish_power_stock_feat" { FEAT_POWER_STOCK } else { FEAT_HI_POWER_STOCK };
                if fe(self, no) {
                    self.use_feat_event(s, i, no);
                    self.set_fe(s, i, no, false);
                    if no == FEAT_POWER_STOCK {
                        let p = self.feat_pow(s, i, no);
                        self.buff_self(s, i, STATE_ATK_UP, p, 1);
                    } else {
                        self.buff_self(s, i, STATE_ATK_UP, 5, 1);
                        self.buff_self(s, i, STATE_DEF_UP, 2, 1);
                    }
                }
            }
            "use_shadow_shot_feat_damage" | "use_hi_shadow_shot_feat_damage" => {
                let no = if f == "use_shadow_shot_feat_damage" { FEAT_SHADOW_SHOT } else { FEAT_HI_SHADOW_SHOT };
                if fe(self, no) {
                    if self.duel.tmp_damage > 0 {
                        let turn = if no == FEAT_SHADOW_SHOT { self.feat_pow(s, i, no) } else { 2 };
                        self.buff_foe(s, i, STATE_PARALYSIS, 1, turn);
                    }
                    self.set_fe(s, i, no, false);
                }
            }
            "use_red_fang_feat_damage" => {
                if fe(self, FEAT_RED_FANG) {
                    if self.duel.tmp_damage > 0 {
                        self.buff_foe(s, i, STATE_POISON, 1, 3);
                    }
                    self.set_fe(s, i, FEAT_RED_FANG, false);
                }
            }
            "use_blessing_blood_feat_damage" => {
                if fe(self, FEAT_BLESSING_BLOOD) {
                    if self.duel.tmp_damage <= 0 && self.ents[foe].tmp_power > 0 {
                        let d = self.duel.tmp_dice_heads_def - self.duel.tmp_dice_heads_atk;
                        if d > 0 {
                            self.healed_event(owner, d);
                        }
                    }
                    self.set_fe(s, i, FEAT_BLESSING_BLOOD, false);
                }
            }
            "use_counter_preparation_feat_damage" => {
                if fe(self, FEAT_COUNTER_PREPARATION) {
                    if self.duel.tmp_damage > 0 {
                        let n = self.duel.tmp_damage + self.feat_pow(s, i, FEAT_COUNTER_PREPARATION);
                        self.special_deal(owner, n);
                    }
                    self.set_fe(s, i, FEAT_COUNTER_PREPARATION, false);
                }
            }
            "use_karmic_time_feat" => {
                if fe(self, FEAT_KARMIC_TIME) {
                    self.set_fe(s, i, FEAT_KARMIC_TIME, false);
                    self.use_feat_event(s, i, FEAT_KARMIC_TIME);
                    let mut tmp = std::mem::take(&mut self.ents[foe].table);
                    if self.feat_pow(s, i, FEAT_KARMIC_TIME) > 0 {
                        tmp.extend(std::mem::take(&mut self.ents[owner].table));
                    }
                    let v = V::A(tmp.into_iter().map(V::Card).collect());
                    self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![v]);
                }
            }
            "use_karmic_ring_feat" => {
                if fe(self, FEAT_KARMIC_RING) {
                    self.use_feat_event(s, i, FEAT_KARMIC_RING);
                    let flip = self.feat_pow(s, i, FEAT_KARMIC_RING) > 0;
                    // `foe.battle_table.each` walks the live array
                    let mut k = 0;
                    while k < self.ents[foe].table.len() {
                        let c = self.ents[foe].table[k];
                        let id = self.cards[c].id;
                        let dir = if flip { !self.cards[c].up() } else { self.rand(2) == 1 };
                        let args = vec![V::I(id), V::I(TABLE_BATTLE), V::I(0), V::B(dir)];
                        self.ev(Obj::Ent(foe as u8), "event_card_rotate_action", args);
                        k += 1;
                    }
                    self.set_fe(s, i, FEAT_KARMIC_RING, false);
                }
            }
            "use_karmic_string_feat" | "use_hi_karmic_string_feat" => {
                let no = if f == "use_karmic_string_feat" { FEAT_KARMIC_STRING } else { FEAT_HI_KARMIC_STRING };
                if fe(self, no) {
                    self.use_feat_event(s, i, no);
                    let n = if no == FEAT_KARMIC_STRING { self.feat_pow(s, i, no) } else { 1 };
                    for _ in 0..n {
                        if !self.ents[foe].cards.is_empty() {
                            let r = self.rand(self.ents[foe].cards.len() as i64) as usize;
                            let c = self.ents[foe].cards[r];
                            self.steal_deal(s, i, c);
                        }
                    }
                    self.set_fe(s, i, no, false);
                    if no == FEAT_HI_KARMIC_STRING {
                        self.buff_foe(s, i, STATE_ATK_DOWN, 2, 1);
                    }
                }
            }
            "use_hi_rapid_sword_feat" => {
                if fe(self, FEAT_HI_RAPID_SWORD) {
                    let p = self.get_battle_table_point(owner, SWD);
                    self.ents[owner].tmp_power += ((p + 1) as f64 * 0.75) as i64;
                }
            }
            "use_hi_frenzy_eyes_feat_damage" => {
                if fe(self, FEAT_HI_FRENZY_EYES) {
                    self.discard_foe_random(s, i, 1);
                    self.discard_foe_random(s, i, 1);
                    self.set_fe(s, i, FEAT_HI_FRENZY_EYES, false);
                }
            }
            "use_land_mine_feat" => {
                if fe(self, FEAT_LAND_MINE) {
                    self.set_fe(s, i, FEAT_LAND_MINE, false);
                    self.use_feat_event(s, i, FEAT_LAND_MINE);
                    let p = self.feat_pow(s, i, FEAT_LAND_MINE);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, p);
                    self.damaged_event(foe, d);
                }
            }
            "check_counter_guard_feat" => {
                let no = if self.feat_id(s, i, FEAT_COUNTER_GUARD).is_some() { FEAT_COUNTER_GUARD } else { FEAT_EX_COUNTER_GUARD };
                self.ents[owner].reset_feat_on_cards(no);
                self.chara_check_feat(s, i, no);
                self.point_check(owner, POINT_CHECK_BATTLE, false);
            }
            "use_counter_guard_feat" => {
                if fe(self, FEAT_COUNTER_GUARD) || fe(self, FEAT_EX_COUNTER_GUARD) {
                    if !self.cv(s, i, "lock").truthy() {
                        let fid = self.feat_id(s, i, FEAT_COUNTER_GUARD).or(self.feat_id(s, i, FEAT_EX_COUNTER_GUARD)).unwrap();
                        let p = self.ents[foe].tmp_power + (2 - self.ents[owner].distance) * self.m.feat(fid).pow();
                        self.ents[owner].tmp_power = p.max(0);
                        self.set_cv(s, i, "lock", V::B(true));
                        self.set_cv(s, i, "locked_value", (self.ents[owner].tmp_power).v());
                    } else {
                        self.ents[owner].tmp_power = Num::of(&self.cv(s, i, "locked_value"));
                    }
                }
            }
            "use_counter_guard_feat_dice_attr" => {
                if fe(self, FEAT_COUNTER_GUARD) || fe(self, FEAT_EX_COUNTER_GUARD) {
                    let fid = self.feat_id(s, i, FEAT_COUNTER_GUARD).or(self.feat_id(s, i, FEAT_EX_COUNTER_GUARD)).unwrap();
                    let p = self.ents[foe].tmp_power + (2 - self.ents[owner].distance) * self.m.feat(fid).pow();
                    self.ents[owner].tmp_power = p.max(0);
                    self.ev(Obj::Ent(owner as u8), "point_rewrite_event", vec![]);
                }
                self.set_cv(s, i, "lock", V::B(false));
            }
            "finish_counter_guard_feat" => {
                if fe(self, FEAT_COUNTER_GUARD) || fe(self, FEAT_EX_COUNTER_GUARD) {
                    let no = if self.feat_id(s, i, FEAT_COUNTER_GUARD).is_some() { FEAT_COUNTER_GUARD } else { FEAT_EX_COUNTER_GUARD };
                    self.set_fe(s, i, no, false);
                    self.use_feat_event(s, i, no);
                }
            }
            "finish_pain_flee_feat" => {
                if fe(self, FEAT_PAIN_FLEE) {
                    self.use_feat_event(s, i, FEAT_PAIN_FLEE);
                    self.set_fe(s, i, FEAT_PAIN_FLEE, false);
                    let p = self.feat_pow(s, i, FEAT_PAIN_FLEE);
                    let atk = if p > 3 { 7 } else { 4 };
                    self.buff_self(s, i, STATE_BERSERK, 1, p);
                    self.buff_self(s, i, STATE_ATK_UP, atk, p);
                }
            }
            "finish_body_of_light_feat" => {
                if fe(self, FEAT_BODY_OF_LIGHT) {
                    self.use_feat_event(s, i, FEAT_BODY_OF_LIGHT);
                    self.duel.tmp_damage = Num::I(self.feat_pow(s, i, FEAT_BODY_OF_LIGHT));
                    self.set_fe(s, i, FEAT_BODY_OF_LIGHT, false);
                }
            }
            "use_seal_chain_feat_damage" | "use_spell_chain_feat_damage" => {
                let no = if f == "use_seal_chain_feat_damage" { FEAT_SEAL_CHAIN } else { FEAT_SPELL_CHAIN };
                if fe(self, no) {
                    if self.duel.tmp_damage > 0 {
                        self.buff_foe(s, i, STATE_SEAL, 1, 2);
                    }
                    self.set_fe(s, i, no, false);
                }
            }
            "use_purification_light_feat_damage" => {
                if fe(self, FEAT_PURIFICATION_LIGHT) {
                    if self.duel.tmp_damage > 0 && !self.instant_kill_guard(foe) {
                        self.buff_foe(s, i, STATE_STOP, 1, 1);
                    }
                    self.set_fe(s, i, FEAT_PURIFICATION_LIGHT, false);
                }
            }
            "finish_craftiness_feat" => {
                if fe(self, FEAT_CRAFTINESS) {
                    self.use_feat_event(s, i, FEAT_CRAFTINESS);
                    self.set_fe(s, i, FEAT_CRAFTINESS, false);
                    let n = self.feat_pow(s, i, FEAT_CRAFTINESS);
                    self.special_deal(owner, n);
                }
            }
            "use_land_bomb_feat" => {
                if fe(self, FEAT_LAND_BOMB) {
                    self.set_fe(s, i, FEAT_LAND_BOMB, false);
                    self.use_feat_event(s, i, FEAT_LAND_BOMB);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, 3);
                    self.damaged_event(foe, d);
                }
            }
            "use_reject_blade_feat" => {
                if fe(self, FEAT_REJECT_BLADE) {
                    self.ents[owner].tmp_power += 5;
                }
            }
            "use_spell_chain_feat" => {
                if fe(self, FEAT_SPELL_CHAIN) {
                    self.ents[owner].tmp_power += 3;
                }
            }
            "use_indomitable_mind_feat" => {
                if fe(self, FEAT_INDOMITABLE_MIND) && self.feat_pow(s, i, FEAT_INDOMITABLE_MIND) > 1 {
                    self.ents[owner].is_indomitable = true;
                }
            }
            "use_indomitable_mind_feat_damage" => {
                if fe(self, FEAT_INDOMITABLE_MIND) {
                    self.use_feat_event(s, i, FEAT_INDOMITABLE_MIND);
                    let hp = self.ents[owner].current_hit_point();
                    if hp - self.duel.tmp_damage < 1 {
                        self.duel.tmp_damage = (hp - 1).max(0);
                    }
                    self.ents[owner].table.clear();
                }
            }
            "finish_indomitable_mind_feat" => {
                if fe(self, FEAT_INDOMITABLE_MIND) {
                    if self.feat_pow(s, i, FEAT_INDOMITABLE_MIND) > 1 {
                        self.ents[owner].is_indomitable = false;
                    }
                    self.set_fe(s, i, FEAT_INDOMITABLE_MIND, false);
                    self.off_feat_event(s, i, FEAT_INDOMITABLE_MIND);
                }
            }
            "use_drain_soul_feat" => {
                if fe(self, FEAT_DRAIN_SOUL) {
                    self.use_feat_event(s, i, FEAT_DRAIN_SOUL);
                    if !self.ents[foe].cards.is_empty() {
                        let tmp = self.sort_by_rand(self.ents[foe].cards.clone());
                        let mut n = 0;
                        for c in tmp {
                            if self.cards[c].u_type == SPC || self.cards[c].b_type == SPC {
                                self.steal_deal(s, i, c);
                                n += 1;
                            }
                            if n >= 3 {
                                break;
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_DRAIN_SOUL, false);
                }
            }
            "check_back_stab_feat" => {
                let fc = self.ents[foe].current_chara_card_no;
                if self.charas[foe][fc.idx()].status[STATE_PARALYSIS][1] > 0 {
                    self.ents[owner].reset_feat_on_cards(FEAT_BACK_STAB);
                    self.chara_check_feat(s, i, FEAT_BACK_STAB);
                    self.point_check(owner, POINT_CHECK_BATTLE, false);
                }
            }
            "use_back_stab_feat" => {
                if fe(self, FEAT_BACK_STAB) {
                    let fc = self.ents[foe].current_chara_card_no;
                    if self.charas[foe][fc.idx()].status[STATE_PARALYSIS][1] > 0 {
                        self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_BACK_STAB);
                    }
                }
            }
            "use_enlightened_feat" => {
                if fe(self, FEAT_ENLIGHTENED) {
                    self.use_feat_event(s, i, FEAT_ENLIGHTENED);
                    let p = self.feat_pow(s, i, FEAT_ENLIGHTENED);
                    self.buff_foe(s, i, STATE_SEAL, 1, p);
                    self.set_fe(s, i, FEAT_ENLIGHTENED, false);
                }
            }
            "use_dark_whirlpool_feat_damage" => {
                if fe(self, FEAT_DARK_WHIRLPOOL) {
                    self.use_feat_event(s, i, FEAT_DARK_WHIRLPOOL);
                    self.set_fe(s, i, FEAT_DARK_WHIRLPOOL, false);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(1)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(1)]);
                }
            }
            "finish_karmic_phantom_feat" => {
                if fe(self, FEAT_KARMIC_PHANTOM) {
                    self.set_fe(s, i, FEAT_KARMIC_PHANTOM, false);
                    self.use_feat_event(s, i, FEAT_KARMIC_PHANTOM);
                    self.reroll_keep_better(owner);
                }
            }
            "finish_recovery_wave_feat" => {
                if fe(self, FEAT_RECOVERY_WAVE) {
                    self.use_feat_event(s, i, FEAT_RECOVERY_WAVE);
                    self.set_fe(s, i, FEAT_RECOVERY_WAVE, false);
                    for k in 0..self.ents[owner].hit_points.len() {
                        if self.ents[owner].hit_points[k] > 0 {
                            let p = self.feat_pow(s, i, FEAT_RECOVERY_WAVE);
                            self.ev(Obj::Ent(owner as u8), "party_healed_event", vec![V::I(k as i64), V::I(p)]);
                        }
                    }
                }
            }
            "finish_self_destruction_feat" => {
                if fe(self, FEAT_SELF_DESTRUCTION) {
                    self.set_fe(s, i, FEAT_SELF_DESTRUCTION, false);
                    self.use_feat_event(s, i, FEAT_SELF_DESTRUCTION);
                    let d = self.ents[owner].current_hit_point() * self.feat_pow(s, i, FEAT_SELF_DESTRUCTION);
                    let se = self.second_entrant();
                    let dmg = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                    self.damaged_event(se, dmg);
                    let d = self.ents[owner].current_hit_point() * self.feat_pow(s, i, FEAT_SELF_DESTRUCTION);
                    let fe_ = self.first_entrant();
                    self.damaged_event_nh(fe_, d);
                }
            }
            "use_deffence_shooting_feat" => {
                if fe(self, FEAT_DEFFENCE_SHOOTING) {
                    let p = self.table_point_check(owner, ARW) + self.feat_pow(s, i, FEAT_DEFFENCE_SHOOTING);
                    self.ents[owner].tmp_power += p;
                }
            }
            "finish_recovery_feat" => {
                if fe(self, FEAT_RECOVERY) {
                    self.use_feat_event(s, i, FEAT_RECOVERY);
                    self.set_fe(s, i, FEAT_RECOVERY, false);
                    let p = self.feat_pow(s, i, FEAT_RECOVERY);
                    self.healed_event(owner, p);
                }
            }
            "finish_shadow_attack_feat" => {
                if fe(self, FEAT_SHADOW_ATTACK) {
                    self.set_fe(s, i, FEAT_SHADOW_ATTACK, false);
                    self.use_feat_event(s, i, FEAT_SHADOW_ATTACK);
                    let p = self.rand(3) - 2;
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(p)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(p)]);
                }
            }
            "use_suicidal_tendencies_feat" => {
                if fe(self, FEAT_SUICIDAL_TENDENCIES) {
                    let p = self.feat_pow(s, i, FEAT_SUICIDAL_TENDENCIES) * self.get_battle_table_point(owner, SPC);
                    self.ents[owner].tmp_power += p;
                }
            }
            "finish_suicidal_tendencies_feat" => {
                if fe(self, FEAT_SUICIDAL_TENDENCIES) {
                    self.set_fe(s, i, FEAT_SUICIDAL_TENDENCIES, false);
                    self.use_feat_event(s, i, FEAT_SUICIDAL_TENDENCIES);
                    let d = self.get_battle_table_point(owner, SPC);
                    self.damaged_event_nh(owner, d);
                    if self.ents[owner].current_hit_point() <= 0 {
                        self.ev(Obj::Ent(foe as u8), "sealed_event", vec![]);
                    }
                }
            }
            "use_misfit_feat_damage" => {
                if fe(self, FEAT_MISFIT) {
                    if self.duel.tmp_damage >= self.ents[owner].current_hit_point() && self.charas[s][i].status[STATE_UNDEAD][1] <= 0 {
                        self.duel.tmp_damage = Num::I(0);
                        let p = self.feat_pow(s, i, FEAT_MISFIT);
                        self.buff_self(s, i, STATE_ATK_UP, 7, p);
                        self.buff_self(s, i, STATE_UNDEAD, 1, p);
                        self.buff_self(s, i, STATE_DEAD_COUNT, 1, p);
                    }
                    self.use_feat_event(s, i, FEAT_MISFIT);
                    self.set_fe(s, i, FEAT_MISFIT, false);
                }
            }
            "finish_big_bragg_feat" => {
                if fe(self, FEAT_BIG_BRAGG) {
                    self.use_feat_event(s, i, FEAT_BIG_BRAGG);
                    self.set_fe(s, i, FEAT_BIG_BRAGG, false);
                    let p = self.feat_pow(s, i, FEAT_BIG_BRAGG);
                    self.buff_foe(s, i, STATE_DEF_DOWN, p, 3);
                }
            }
            "use_lets_knife_feat" => {
                if fe(self, FEAT_LETS_KNIFE) {
                    let p = self.feat_pow(s, i, FEAT_LETS_KNIFE) * self.ents[owner].table.len() as i64;
                    self.ents[owner].tmp_power += p;
                }
            }
            "use_single_heart_feat" => {
                if fe(self, FEAT_SINGLE_HEART) {
                    self.use_feat_event(s, i, FEAT_SINGLE_HEART);
                    for _ in 0..self.feat_pow(s, i, FEAT_SINGLE_HEART) {
                        if !self.ents[foe].cards.is_empty() {
                            let mut idx = 0;
                            let mut max = 0;
                            for (k, &c) in self.ents[foe].cards.iter().enumerate() {
                                let v = self.cards[c].get_value_max(None);
                                if max < v {
                                    max = v;
                                    idx = k;
                                }
                            }
                            let c = self.ents[foe].cards[idx];
                            self.steal_deal(s, i, c);
                        }
                    }
                    self.set_fe(s, i, FEAT_SINGLE_HEART, false);
                }
            }
            "use_double_body_feat_damage" => {
                if fe(self, FEAT_DOUBLE_BODY) {
                    if self.duel.tmp_damage > 0 {
                        let fe_ = self.first_entrant();
                        let hps: Vec<usize> = (0..self.ents[fe_].hit_points.len()).filter(|&k| self.ents[fe_].hit_points[k] > 0).collect();
                        let d = if self.feat_pow(s, i, FEAT_DOUBLE_BODY) > 0 {
                            ((self.duel.tmp_damage + 1) / 2).to_i()
                        } else {
                            (self.duel.tmp_damage / 2).to_i()
                        };
                        self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_REFLECTION, TARGET_TYPE_RANDOM, 1, false);
                    }
                    self.set_fe(s, i, FEAT_DOUBLE_BODY, false);
                }
            }
            "finish_nine_soul_feat" => {
                if fe(self, FEAT_NINE_SOUL) {
                    self.set_fe(s, i, FEAT_NINE_SOUL, false);
                    self.use_feat_event(s, i, FEAT_NINE_SOUL);
                    let add = if self.feat_pow(s, i, FEAT_NINE_SOUL) > 10 { 2 } else { 1 };
                    let d = (self.get_battle_table_point(owner, SPC) + add).div_euclid(2);
                    let se = self.second_entrant();
                    self.healed_event(se, d);
                }
            }
            "check_thirteen_eyes_feat" => {
                let no = if self.feat_id(s, i, FEAT_THIRTEEN_EYES).is_some() { FEAT_THIRTEEN_EYES } else { FEAT_EX_THIRTEEN_EYES };
                self.ents[owner].reset_feat_on_cards(no);
                self.chara_check_feat(s, i, no);
                self.point_check(owner, POINT_CHECK_BATTLE, false);
            }
            "use_thirteen_eyes_feat" => {
                if fe(self, FEAT_THIRTEEN_EYES) || fe(self, FEAT_EX_THIRTEEN_EYES) {
                    self.ents[owner].tmp_power = Num::I(13);
                    self.ents[foe].tmp_power = Num::I(0);
                }
            }
            "finish_thirteen_eyes_feat" => {
                if fe(self, FEAT_THIRTEEN_EYES) || fe(self, FEAT_EX_THIRTEEN_EYES) {
                    let id = self.feat_id(s, i, FEAT_THIRTEEN_EYES).or(self.feat_id(s, i, FEAT_EX_THIRTEEN_EYES)).unwrap();
                    self.use_feat_id_event(s, i, id);
                    self.ents[owner].tmp_power = Num::I(13);
                    self.ents[foe].tmp_power = Num::I(0);
                    self.ev(Obj::Ent(owner as u8), "point_rewrite_event", vec![]);
                    self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                }
            }
            "use_thirteen_eyes_feat_damage" => {
                if fe(self, FEAT_THIRTEEN_EYES) || fe(self, FEAT_EX_THIRTEEN_EYES) {
                    let no = if self.feat_id(s, i, FEAT_THIRTEEN_EYES).is_some() { FEAT_THIRTEEN_EYES } else { FEAT_EX_THIRTEEN_EYES };
                    self.set_fe(s, i, no, false);
                    if self.feat_pow(s, i, no) > 13 && self.duel.tmp_damage < 4 {
                        let rec = self.duel.tmp_damage;
                        let dice = self.duel_func("battle_result", vec![]);
                        self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![dice]);
                        let msg = V::S(self.duel.tmp_damage.to_string());
                        self.ev(Obj::Ent(owner as u8), "special_message_event", vec![V::S("EX_THIRTEEN_EYES".into()), msg]);
                        self.duel.tmp_damage += rec;
                    }
                }
            }
            "use_life_drain_feat_damage" => {
                if fe(self, FEAT_LIFE_DRAIN) {
                    if self.duel.tmp_damage > 0 {
                        self.healed_event(owner, 1);
                    }
                    self.set_fe(s, i, FEAT_LIFE_DRAIN, false);
                }
            }
            "use_random_curse_feat_damage" => {
                if fe(self, FEAT_RANDOM_CURSE) {
                    if self.duel.tmp_damage > 0 {
                        let st = match self.rand(3) {
                            0 => STATE_PARALYSIS,
                            1 => STATE_POISON,
                            _ => STATE_SEAL,
                        };
                        let p = self.feat_pow(s, i, FEAT_RANDOM_CURSE);
                        self.buff_foe(s, i, st, 1, p);
                    }
                    self.set_fe(s, i, FEAT_RANDOM_CURSE, false);
                }
            }
            "finish_heal_voice_feat" => {
                if fe(self, FEAT_HEAL_VOICE) {
                    self.set_fe(s, i, FEAT_HEAL_VOICE, false);
                    self.use_feat_event(s, i, FEAT_HEAL_VOICE);
                    let p = self.feat_pow(s, i, FEAT_HEAL_VOICE);
                    let se = self.second_entrant();
                    self.healed_event(se, p);
                }
            }
            "finish_double_attack_feat" => {
                if fe(self, FEAT_DOUBLE_ATTACK) {
                    self.set_fe(s, i, FEAT_DOUBLE_ATTACK, false);
                    self.use_feat_event(s, i, FEAT_DOUBLE_ATTACK);
                    let (d, atk, def) = (self.duel.tmp_damage, self.duel.tmp_dice_heads_atk, self.duel.tmp_dice_heads_def);
                    let dice = self.duel_func("battle_result", vec![]);
                    self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![dice]);
                    self.duel.tmp_damage += d;
                    self.duel.tmp_dice_heads_atk += atk;
                    self.duel.tmp_dice_heads_def += def;
                }
            }
            "finish_party_damage_feat" => {
                if fe(self, FEAT_PARTY_DAMAGE) {
                    self.set_fe(s, i, FEAT_PARTY_DAMAGE, false);
                    self.use_feat_event(s, i, FEAT_PARTY_DAMAGE);
                    let se = self.second_entrant();
                    let hps: Vec<usize> = (0..self.ents[se].hit_points.len()).filter(|&k| self.ents[se].hit_points[k] > 0).collect();
                    let p = self.feat_pow(s, i, FEAT_PARTY_DAMAGE);
                    self.attribute_party_damage(s, i, foe, hps, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                }
            }
            "use_guard_feat_damage" => {
                if fe(self, FEAT_GUARD) {
                    self.duel.tmp_damage = (self.duel.tmp_damage - self.feat_pow(s, i, FEAT_GUARD)).max(0);
                    self.set_fe(s, i, FEAT_GUARD, false);
                }
            }
            "use_death_control_feat_damage" => {
                if fe(self, FEAT_DEATH_CONTROL) {
                    self.use_feat_event(s, i, FEAT_DEATH_CONTROL);
                    if self.duel.tmp_damage > 0 {
                        let fc = self.ents[foe].current_chara_card_no;
                        let oc = self.ents[owner].current_chara_card_no;
                        let foe_n = self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][1];
                        let own_n = self.charas[owner][oc.idx()].status[STATE_DEAD_COUNT][1];
                        let p = self.feat_pow(s, i, FEAT_DEATH_CONTROL);
                        let me = Obj::Chara(s as u8, i as u8);
                        if p != 15 || foe_n == 0 {
                            let n = if p >= 15 { 4 } else { 5 };
                            self.buff_foe(s, i, STATE_DEAD_COUNT, 1, n);
                        } else {
                            let upd = self.charas[s][i].status_update;
                            if !(!upd && foe_n == 1) {
                                self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][1] -= 1;
                            }
                            let v = self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][0];
                            self.ev(me, "update_buff_event", vec![V::B(false), V::I(STATE_DEAD_COUNT as i64), v.v()]);
                            if own_n > 0 && own_n < 9 {
                                self.charas[s][i].status[STATE_DEAD_COUNT][1] += 1;
                                let v = self.charas[s][i].status[STATE_DEAD_COUNT][0];
                                let args = vec![V::B(true), V::I(STATE_DEAD_COUNT as i64), v.v(), V::I(oc.raw()), V::I(1)];
                                self.ev(me, "update_buff_event", args);
                            }
                            if foe_n == 1 {
                                if upd {
                                    let v = self.charas[s][i].status[STATE_DEAD_COUNT][0];
                                    self.ev(me, "off_buff_event", vec![V::B(false), V::I(fc.raw()), V::I(STATE_DEAD_COUNT as i64), v.v()]);
                                    self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][1] = Num::from(0);
                                } else {
                                    let v = self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][0];
                                    self.on_buff_event(s, i, false, fc.raw(), STATE_DEAD_COUNT, v, 0);
                                }
                                let d = self.attribute_damage(s, i, ATTRIBUTE_DEATH, foe, 0);
                                self.damaged_event(foe, d);
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_DEATH_CONTROL, false);
                }
            }
            "use_thorn_care_feat" => {
                if fe(self, FEAT_THORN_CARE) {
                    let p = self.table_point_check(owner, MOVE) * self.feat_pow(s, i, FEAT_THORN_CARE);
                    self.ents[owner].tmp_power += p;
                }
            }
            "use_thorn_care_feat_damage" => {
                if fe(self, FEAT_THORN_CARE) {
                    if self.duel.tmp_damage <= 0 {
                        let b = if self.feat_pow(s, i, FEAT_THORN_CARE) > 3 { 6 } else { 3 };
                        self.buff_self(s, i, STATE_ATK_UP, b, 3);
                        self.buff_self(s, i, STATE_DEF_UP, b, 3);
                    }
                    self.set_fe(s, i, FEAT_THORN_CARE, false);
                }
            }
            "use_liberating_sword_feat_damage" => {
                if fe(self, FEAT_LIBERATING_SWORD) {
                    let fc = self.ents[foe].current_chara_card_no;
                    let mut dmg = self.charas[foe][fc.idx()].status.iter().filter(|x| x[1] > 0).count() as i64;
                    dmg += self.charas[s][i].status.iter().filter(|x| x[1] > 0).count() as i64;
                    if self.feat_pow(s, i, FEAT_LIBERATING_SWORD) == 7 {
                        dmg = (dmg as f64 * 1.5) as i64;
                    }
                    let se = self.second_entrant();
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                    self.damaged_event(se, d);
                    self.set_fe(s, i, FEAT_LIBERATING_SWORD, false);
                }
            }
            "use_one_slash_feat_damage" => {
                if fe(self, FEAT_ONE_SLASH) {
                    let p = self.feat_pow(s, i, FEAT_ONE_SLASH);
                    self.buff_self(s, i, STATE_ATK_UP, p, 3);
                    self.set_fe(s, i, FEAT_ONE_SLASH, false);
                }
            }
            "finish_ten_slash_feat" => {
                if fe(self, FEAT_TEN_SLASH) {
                    self.use_feat_event(s, i, FEAT_TEN_SLASH);
                    self.set_fe(s, i, FEAT_TEN_SLASH, false);
                    let se = self.second_entrant();
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, 1);
                    self.damaged_event(se, d);
                    let p = self.feat_pow(s, i, FEAT_TEN_SLASH);
                    self.buff_self(s, i, STATE_DEF_UP, p, 3);
                }
            }
            "use_handled_slash_feat" => {
                if fe(self, FEAT_HANDLED_SLASH) {
                    self.ents[owner].tmp_power += 6;
                }
            }
            "use_handled_slash_feat_damage" => {
                if fe(self, FEAT_HANDLED_SLASH) {
                    if self.charas[s][i].status[STATE_ATK_UP][1] > 0 && self.charas[s][i].status[STATE_DEF_UP][1] > 0 {
                        let (mut atk, mut def) = (self.duel.tmp_dice_heads_atk, self.duel.tmp_dice_heads_def);
                        for _ in 0..(self.feat_pow(s, i, FEAT_HANDLED_SLASH) - 1).max(0) {
                            let rec = self.duel.tmp_damage;
                            let dice = self.duel_func("battle_result", vec![]);
                            self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![dice]);
                            self.duel.tmp_damage += rec;
                            atk += self.duel.tmp_dice_heads_atk;
                            def += self.duel.tmp_dice_heads_def;
                        }
                        self.duel.tmp_dice_heads_atk = atk;
                        self.duel.tmp_dice_heads_def = def;
                    }
                    self.set_fe(s, i, FEAT_HANDLED_SLASH, false);
                }
            }
            "use_curse_care_feat_damage" => {
                if fe(self, FEAT_CURSE_CARE) {
                    self.curse_care_play_cutin(s, i);
                    let d = self.duel.tmp_damage.max(0);
                    if self.curse_care_hp_check(s, i, d) && self.cv(s, i, "curse_care_is_ex").truthy() {
                        self.curse_care_healing(s, i);
                    }
                }
            }
            "use_curse_care_feat_heal1" => {
                if fe(self, FEAT_CURSE_CARE) {
                    for k in ["curse_care_healed", "curse_care_cutin_played", "curse_care_actuate_ex", "curse_care_actuate_normal"] {
                        self.set_cv(s, i, k, V::B(false));
                    }
                    let ex = self.feat_pow(s, i, FEAT_CURSE_CARE) == 7;
                    self.set_cv(s, i, "curse_care_dead_line", V::I(if ex { 4 } else { 0 }));
                    self.set_cv(s, i, "curse_care_is_ex", V::B(ex));
                    if self.curse_care_hp_check(s, i, 0) {
                        self.curse_care_healing(s, i);
                        self.curse_care_play_cutin(s, i);
                    }
                }
            }
            "use_curse_care_feat_heal2" => {
                if fe(self, FEAT_CURSE_CARE) && self.curse_care_hp_check(s, i, 0) && self.cv(s, i, "curse_care_is_ex").truthy() {
                    self.curse_care_healing(s, i);
                }
            }
            "use_curse_care_feat_heal3" => {
                if fe(self, FEAT_CURSE_CARE) {
                    if self.cv(s, i, "curse_care_actuate_ex").truthy() || self.curse_care_hp_check(s, i, 0) {
                        let ex = self.cv(s, i, "curse_care_is_ex").truthy();
                        let normal = self.cv(s, i, "curse_care_actuate_normal").truthy();
                        let act_ex = self.cv(s, i, "curse_care_actuate_ex").truthy();
                        if (normal && !ex) || (act_ex && ex) {
                            let p = self.feat_pow(s, i, FEAT_CURSE_CARE);
                            self.buff_foe(s, i, STATE_ATK_DOWN, p, 3);
                            self.buff_foe(s, i, STATE_DEF_DOWN, p, 3);
                            if ex {
                                self.buff_foe(s, i, STATE_MOVE_DOWN, 1, 3);
                            }
                        }
                        if ex {
                            self.curse_care_healing(s, i);
                        }
                    }
                    self.set_fe(s, i, FEAT_CURSE_CARE, false);
                }
            }
            "use_moon_shine_feat" => {
                if fe(self, FEAT_MOON_SHINE) {
                    self.ents[owner].tmp_power += 4;
                }
            }
            "finish_moon_shine_feat" => {
                if fe(self, FEAT_MOON_SHINE) {
                    self.use_feat_event(s, i, FEAT_MOON_SHINE);
                    let mut dmg = 0;
                    let mut all = self.ents[foe].cards.clone();
                    self.rng.shuffle(&mut all);
                    let aca: Vec<usize> = all.into_iter().filter(|&c| self.cards[c].u_type == SPC || self.cards[c].b_type == SPC).collect();
                    for a in 0..self.feat_pow(s, i, FEAT_MOON_SHINE).max(0) as usize {
                        if let Some(&c) = aca.get(a) {
                            dmg += self.chara_discard(s, i, foe, c);
                        }
                    }
                    if dmg > 0 {
                        let se = self.second_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                        self.damaged_event(se, d);
                    }
                }
                self.set_fe(s, i, FEAT_MOON_SHINE, false);
            }
            "use_rapture_feat_damage" => {
                if fe(self, FEAT_RAPTURE) {
                    if self.duel.tmp_damage <= 0 {
                        self.buff_foe(s, i, STATE_PARALYSIS, 1, 2);
                    }
                    self.set_fe(s, i, FEAT_RAPTURE, false);
                }
            }
            "finish_doomsday_feat" => {
                if fe(self, FEAT_DOOMSDAY) {
                    self.use_feat_event(s, i, FEAT_DOOMSDAY);
                    self.set_fe(s, i, FEAT_DOOMSDAY, false);
                    let p = self.feat_pow(s, i, FEAT_DOOMSDAY);
                    let turn = if p > 10 { p - 10 } else { p };
                    if p > 10 {
                        self.buff_foe(s, i, STATE_POISON, 1, turn);
                    }
                    match self.ents[foe].distance {
                        1 => {
                            self.buff_foe(s, i, STATE_STONE, 1, turn);
                        }
                        2 => {
                            let st = if p > 10 { STATE_PARALYSIS } else { STATE_POISON };
                            self.buff_foe(s, i, st, 1, turn);
                        }
                        3 => {
                            self.buff_foe(s, i, STATE_BERSERK, 1, turn);
                        }
                        _ => {}
                    }
                }
            }
            "finish_hell_feat" => {
                if fe(self, FEAT_HELL) {
                    self.set_fe(s, i, FEAT_HELL, false);
                    self.use_feat_event(s, i, FEAT_HELL);
                    let p = self.feat_pow(s, i, FEAT_HELL);
                    let sum = self.get_battle_table_point(owner, SWD) + self.get_battle_table_point(owner, ARW);
                    let d = sum as f64 / p as f64;
                    let d = if p < 5 { crate::rule::num::float_to_i(d.ceil()) } else { crate::rule::num::float_to_i(d) };
                    let se = self.second_entrant();
                    let dmg = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                    self.damaged_event(se, dmg);
                }
            }
            "finish_awaking_feat" => {
                if fe(self, FEAT_AWAKING) {
                    self.use_feat_event(s, i, FEAT_AWAKING);
                    self.set_fe(s, i, FEAT_AWAKING, false);
                    let p = self.feat_pow(s, i, FEAT_AWAKING);
                    self.buff_self(s, i, STATE_ATK_UP, 6, p);
                    self.buff_self(s, i, STATE_DEF_UP, 4, p);
                    self.buff_self(s, i, STATE_MOVE_UP, 1, p);
                }
            }
            "use_moving_one_feat" => {
                if fe(self, FEAT_MOVING_ONE) && self.charas[s][i].row.level > self.cur_chara(foe).row.level {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_MOVING_ONE);
                }
            }
            "finish_moving_one_feat" => {
                if fe(self, FEAT_MOVING_ONE) {
                    self.use_feat_event(s, i, FEAT_MOVING_ONE);
                    self.set_fe(s, i, FEAT_MOVING_ONE, false);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-3)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-3)]);
                }
            }
            "finish_arrogant_one_feat" => {
                if fe(self, FEAT_ARROGANT_ONE) {
                    self.use_feat_event(s, i, FEAT_ARROGANT_ONE);
                    self.set_fe(s, i, FEAT_ARROGANT_ONE, false);
                    let c = if self.feat_pow(s, i, FEAT_ARROGANT_ONE) > 4 { 3 } else { 1 };
                    if self.charas[s][i].row.level > self.cur_chara(foe).row.level {
                        let fe_ = self.first_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_COUNTER, foe, c);
                        self.damaged_event(fe_, d);
                    }
                }
            }
            "use_eating_one_feat" => {
                if fe(self, FEAT_EATING_ONE) {
                    let p = self.feat_pow(s, i, FEAT_EATING_ONE);
                    let bonus = if p == 6 && self.cur_chara(foe).status[STATE_STONE][1] > 0 { 2 } else { 0 };
                    let v = self.table_point_check(owner, MOVE) * (p + bonus);
                    self.ents[owner].tmp_power += v;
                }
            }
            "finish_reviving_one_feat" => {
                if fe(self, FEAT_REVIVING_ONE) {
                    self.use_feat_event(s, i, FEAT_REVIVING_ONE);
                    self.set_fe(s, i, FEAT_REVIVING_ONE, false);
                    let p = self.feat_pow(s, i, FEAT_REVIVING_ONE);
                    self.buff_self(s, i, STATE_REGENE, 1, p);
                    if p > 3 {
                        self.buff_self(s, i, STATE_ATK_UP, 4, p);
                        self.buff_self(s, i, STATE_DEF_UP, 4, p);
                        if self.ents[owner].current_hit_point() > 0 {
                            self.healed_event(owner, 1);
                        }
                    }
                    self.buff_foe(s, i, STATE_STONE, 1, p);
                }
            }
            "finish_white_light_feat" => {
                if fe(self, FEAT_WHITE_LIGHT) {
                    self.use_feat_event(s, i, FEAT_WHITE_LIGHT);
                    self.set_fe(s, i, FEAT_WHITE_LIGHT, false);
                    let mut p = self.feat_pow(s, i, FEAT_WHITE_LIGHT);
                    if self.cur_chara(foe).row.hp == self.ents[foe].current_hit_point() {
                        p *= 2;
                    }
                    self.special_deal(owner, p);
                }
            }
            "use_after_crystal_shield_feat" => {
                if fe(self, FEAT_CRYSTAL_SHIELD) {
                    self.use_feat_event(s, i, FEAT_CRYSTAL_SHIELD);
                    let t = std::mem::take(&mut self.ents[owner].table);
                    let v = V::A(t.into_iter().map(V::Card).collect());
                    self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![v]);
                    self.set_fe(s, i, FEAT_CRYSTAL_SHIELD, false);
                }
            }
            "use_snow_balling_feat_damage" => {
                if fe(self, FEAT_SNOW_BALLING) && self.duel.tmp_damage > 0 {
                    self.set_cv(s, i, "snow_balling_const_actuated", V::B(true));
                }
            }
            "use_snow_balling_feat_const_damage" => {
                if fe(self, FEAT_SNOW_BALLING) {
                    if self.cv(s, i, "snow_balling_const_actuated").truthy() {
                        let hps = self.get_hps(foe, false);
                        self.attribute_party_damage(s, i, foe, hps, 2, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                    }
                    self.set_fe(s, i, FEAT_SNOW_BALLING, false);
                    self.set_cv(s, i, "snow_balling_const_actuated", V::B(false));
                }
            }
            "use_solvent_rain_feat" => {
                if fe(self, FEAT_SOLVENT_RAIN) {
                    let mut p = 10;
                    let mut cnt = self.ents[owner].table.len();
                    if self.feat_pow(s, i, FEAT_SOLVENT_RAIN) == 7 {
                        cnt += self.ents[foe].table.len();
                    }
                    if cnt >= 10 {
                        p += 10;
                    }
                    if cnt >= 15 {
                        p += 15;
                    }
                    self.ents[owner].tmp_power += p;
                }
            }
            "finish_solvent_rain_feat" => {
                if fe(self, FEAT_SOLVENT_RAIN) {
                    self.set_fe(s, i, FEAT_SOLVENT_RAIN, false);
                    self.use_feat_event(s, i, FEAT_SOLVENT_RAIN);
                    if self.feat_pow(s, i, FEAT_SOLVENT_RAIN) == 7 {
                        let mut hps: Vec<(bool, usize)> = vec![];
                        for k in 0..self.ents[foe].hit_points.len() {
                            if self.ents[foe].hit_points[k] > 0 {
                                hps.push((false, k));
                            }
                        }
                        let oc = self.ents[owner].current_chara_card_no;
                        for k in 0..self.ents[owner].hit_points.len() {
                            if !oc.is(k) && self.ents[owner].hit_points[k] > 0 {
                                hps.push((true, k));
                            }
                        }
                        let own_buff = self.rand(4) != 0;
                        let single = hps.len() == 1;
                        self.rng.shuffle(&mut hps);
                        if single || own_buff {
                            hps.insert(0, (true, oc.idx()));
                        }
                        for &(player, idx) in hps.iter().take(2) {
                            let target = if player { owner } else { foe };
                            if self.set_state(target, idx, STATE_DEAD_COUNT, 1, 3) {
                                let st = self.charas[target][idx].status[STATE_DEAD_COUNT];
                                self.on_buff_event(s, i, player, idx as i64, STATE_DEAD_COUNT, st[0], st[1]);
                            }
                        }
                    }
                }
            }
            "finish_awaking_door_feat" => {
                if fe(self, FEAT_AWAKING_DOOR) {
                    self.use_feat_event(s, i, FEAT_AWAKING_DOOR);
                    self.set_fe(s, i, FEAT_AWAKING_DOOR, false);
                    let p = self.feat_pow(s, i, FEAT_AWAKING_DOOR);
                    match self.rand(3) {
                        0 => self.buff_self(s, i, STATE_ATK_UP, 5, p),
                        1 => self.buff_self(s, i, STATE_DEF_UP, 5, p),
                        _ => self.buff_self(s, i, STATE_MOVE_UP, 1, p),
                    }
                    if self.ents[owner].current_hit_point() > 0 {
                        self.damaged_event_nh(owner, 1);
                    }
                }
            }
            "use_over_dose_feat" => {
                if fe(self, FEAT_OVER_DOSE) {
                    let m = self.ents[owner].current_hit_point() * 2;
                    let max = self.feat_pow(s, i, FEAT_OVER_DOSE);
                    self.ents[owner].tmp_power += if m > max { Num::I(max) } else { m };
                }
            }
            "check_razors_edge_feat" => {
                let no = if self.feat_id(s, i, FEAT_RAZORS_EDGE).is_some() { FEAT_RAZORS_EDGE } else { FEAT_EX_RAZORS_EDGE };
                self.ents[owner].reset_feat_on_cards(no);
                self.chara_check_feat(s, i, no);
                self.point_check(owner, POINT_CHECK_BATTLE, false);
            }
            "use_razors_edge_feat" => {
                if fe(self, FEAT_RAZORS_EDGE) || fe(self, FEAT_EX_RAZORS_EDGE) {
                    self.ents[foe].tmp_power = self.ents[foe].tmp_power / 2;
                }
            }
            "use_razors_edge_feat_dice_attr" => {
                if fe(self, FEAT_RAZORS_EDGE) || fe(self, FEAT_EX_RAZORS_EDGE) {
                    self.point_check_silence(foe, POINT_CHECK_BATTLE);
                    self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                }
            }
            "finish_razors_edge_feat" => {
                if fe(self, FEAT_RAZORS_EDGE) || fe(self, FEAT_EX_RAZORS_EDGE) {
                    let no = if self.feat_id(s, i, FEAT_RAZORS_EDGE).is_some() { FEAT_RAZORS_EDGE } else { FEAT_EX_RAZORS_EDGE };
                    self.use_feat_event(s, i, no);
                    self.set_fe(s, i, no, false);
                    if fe(self, FEAT_OVER_DOSE) || fe(self, FEAT_THUNDER_STRUCK) {
                        let p = self.feat_pow(s, i, no);
                        self.healed_event(owner, p);
                    }
                }
            }
            "finish_hells_bell_feat" => {
                if fe(self, FEAT_HELLS_BELL) {
                    self.set_fe(s, i, FEAT_HELLS_BELL, false);
                    self.use_feat_event(s, i, FEAT_HELLS_BELL);
                    let p = self.feat_pow(s, i, FEAT_HELLS_BELL);
                    let hf = self.get_hps(foe, false);
                    if !hf.is_empty() {
                        self.attribute_party_damage(s, i, foe, hf, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                    }
                    let ho = self.get_hps(owner, true);
                    if !ho.is_empty() {
                        self.attribute_party_damage(s, i, owner, ho, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, true);
                    }
                    if fe(self, FEAT_OVER_DOSE) || fe(self, FEAT_THUNDER_STRUCK) {
                        self.healed_event(owner, p);
                    }
                }
            }
            "finish_drain_seed_feat" => {
                if fe(self, FEAT_DRAIN_SEED) {
                    self.use_feat_event(s, i, FEAT_DRAIN_SEED);
                    self.set_fe(s, i, FEAT_DRAIN_SEED, false);
                    let p = self.feat_pow(s, i, FEAT_DRAIN_SEED);
                    self.buff_self(s, i, STATE_REGENE, 1, p);
                    self.buff_foe(s, i, STATE_POISON, 1, p);
                }
            }
            "finish_atk_drain_feat" => {
                if fe(self, FEAT_ATK_DRAIN) {
                    self.set_fe(s, i, FEAT_ATK_DRAIN, false);
                    self.use_feat_event(s, i, FEAT_ATK_DRAIN);
                    let p = self.feat_pow(s, i, FEAT_ATK_DRAIN);
                    self.buff_foe(s, i, STATE_ATK_DOWN, p, 3);
                }
            }
            "finish_def_drain_feat" | "finish_mov_drain_feat" => {
                let (no, st) = if f == "finish_def_drain_feat" { (FEAT_DEF_DRAIN, STATE_DEF_DOWN) } else { (FEAT_MOV_DRAIN, STATE_MOVE_DOWN) };
                if fe(self, no) {
                    self.set_fe(s, i, no, false);
                    self.use_feat_event(s, i, no);
                    let p = self.feat_pow(s, i, no);
                    self.buff_foe(s, i, st, p, 3);
                }
            }
            "use_poison_skin_feat_damage" => {
                if fe(self, FEAT_POISON_SKIN) {
                    if self.duel.tmp_damage <= 0 {
                        self.buff_foe(s, i, STATE_POISON, 1, 3);
                    }
                    self.set_fe(s, i, FEAT_POISON_SKIN, false);
                }
            }
            "finish_fire_breath_feat" => {
                if fe(self, FEAT_FIRE_BREATH) {
                    self.set_fe(s, i, FEAT_FIRE_BREATH, false);
                    self.use_feat_event(s, i, FEAT_FIRE_BREATH);
                    let hps = self.get_hps(foe, false);
                    let p = self.feat_pow(s, i, FEAT_FIRE_BREATH);
                    self.attribute_party_damage(s, i, foe, hps, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                }
            }
            "use_whirl_wind_feat" => {
                if fe(self, FEAT_WHIRL_WIND) {
                    self.ents[owner].tmp_power += self.ents[owner].distance * self.feat_pow(s, i, FEAT_WHIRL_WIND);
                }
            }
            "use_active_armor_feat" => {
                if fe(self, FEAT_ACTIVE_ARMOR) {
                    let p = self.table_point_check(owner, DEF) * self.feat_pow(s, i, FEAT_ACTIVE_ARMOR);
                    self.ents[owner].tmp_power += p;
                }
            }
            "use_active_armor_feat_damage" => {
                if fe(self, FEAT_ACTIVE_ARMOR) {
                    self.use_feat_event(s, i, FEAT_ACTIVE_ARMOR);
                    self.buff_self(s, i, STATE_PARALYSIS, 1, 1);
                    self.set_fe(s, i, FEAT_ACTIVE_ARMOR, false);
                }
            }
            "check_seal_active_armor_feat"
            | "check_unseal_active_armor_feat"
            | "set_active_armor_feat_sealing_state" => {
                let sealed = self.charas[s][i].status[STATE_SEAL][1] > 0;
                if self.cv(s, i, "aa_initialized").truthy() {
                    if sealed != self.cv(s, i, "aa_sealing").truthy() {
                        self.set_cv(s, i, "aa_sealing", V::B(sealed));
                        self.set_cv(s, i, "aa_changed", V::B(true));
                    }
                } else {
                    self.set_cv(s, i, "aa_sealing", V::B(sealed));
                    self.set_cv(s, i, "aa_changed", V::B(false));
                    self.set_cv(s, i, "aa_initialized", V::B(true));
                }
                if f == "set_active_armor_feat_sealing_state" {
                    return Some(V::Nil);
                }
                let want = f == "check_seal_active_armor_feat";
                let st = self.charas[s][i].status[STATE_SEAL][1];
                if (if want { st > 0 } else { st == 0 })
                    && self.ents[owner].current_hit_point() > 0
                    && self.cv(s, i, "aa_changed").truthy()
                {
                    if want {
                        self.on_transform_sequence(s, i, true, 0);
                    } else {
                        self.off_transform_sequence(s, i, true);
                    }
                    self.set_cv(s, i, "aa_changed", V::B(false));
                }
            }
            "use_scolor_attack_feat_damage" => {
                if fe(self, FEAT_SCOLOR_ATTACK) {
                    if self.duel.tmp_damage > 0 {
                        let p = self.feat_pow(s, i, FEAT_SCOLOR_ATTACK);
                        let r = self.rand_num(p);
                        self.duel.tmp_damage += self.duel.tmp_damage * r;
                    }
                    self.set_fe(s, i, FEAT_SCOLOR_ATTACK, false);
                }
            }
            "use_heat_seeker_feat" => {
                if fe(self, FEAT_HEAT_SEEKER) && self.feat_pow(s, i, FEAT_HEAT_SEEKER) != 9 {
                    self.ents[owner].tmp_power = Num::I(0);
                }
            }
            "use_heat_seeker_feat_damage" => {
                if fe(self, FEAT_HEAT_SEEKER) {
                    let p = self.feat_pow(s, i, FEAT_HEAT_SEEKER);
                    if p == 9 && self.charas[s][i].status[STATE_PARALYSIS][1] > 0 {
                        self.set_state(s, i, STATE_PARALYSIS, 1, 0);
                        self.off_buff_self(s, i, STATE_PARALYSIS);
                    }
                    let turn = if p == 9 { 5 } else { 3 };
                    self.buff_self(s, i, STATE_ATK_UP, p, turn);
                    self.set_fe(s, i, FEAT_HEAT_SEEKER, false);
                }
            }
            "finish_purge_feat" => {
                if fe(self, FEAT_PURGE) {
                    self.use_feat_event(s, i, FEAT_PURGE);
                    self.set_fe(s, i, FEAT_PURGE, false);
                    let p = self.feat_pow(s, i, FEAT_PURGE);
                    if p == 9 && self.ents[owner].distance == 1 {
                        let d = self.ents[owner].current_hit_point().min(5);
                        let dmg = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                        self.damaged_event(foe, dmg);
                    }
                    self.healed_event(owner, p);
                    self.buff_self(s, i, STATE_MOVE_UP, 1, 9);
                    self.buff_self(s, i, STATE_SEAL, 1, 9);
                }
            }
            "use_high_hand_feat" => {
                if fe(self, FEAT_HIGH_HAND) {
                    let p = self.feat_pow(s, i, FEAT_HIGH_HAND) * self.ents[foe].table.len() as i64;
                    self.ents[owner].tmp_power += p;
                }
            }
            "use_after_jack_pot_feat" => {
                if fe(self, FEAT_JACK_POT) {
                    self.use_feat_event(s, i, FEAT_JACK_POT);
                    let pw = self.feat_pow(s, i, FEAT_JACK_POT);
                    let multi = if pw > 2 { 2 } else { pw };
                    let mut p = self.ents[owner].table.len() as i64 * multi;
                    if pw > 2 {
                        p += 2;
                    }
                    self.special_deal(owner, p);
                    self.set_fe(s, i, FEAT_JACK_POT, false);
                }
            }
            "use_low_ball_feat_damage" => {
                if fe(self, FEAT_LOW_BALL) {
                    self.duel.tmp_damage += self.feat_pow(s, i, FEAT_LOW_BALL);
                    self.set_fe(s, i, FEAT_LOW_BALL, false);
                }
            }
            "use_gamble_feat_damage" => {
                if fe(self, FEAT_GAMBLE) {
                    if self.duel.tmp_damage == 1 || (self.feat_pow(s, i, FEAT_GAMBLE) == 0 && self.duel.tmp_damage == 2) {
                        self.duel.tmp_damage = self.attribute_damage(s, i, ATTRIBUTE_DEATH, foe, 0);
                    }
                    self.set_fe(s, i, FEAT_GAMBLE, false);
                }
            }
            "finish_bird_cage_feat" => {
                if fe(self, FEAT_BIRD_CAGE) {
                    self.use_feat_event(s, i, FEAT_BIRD_CAGE);
                    self.set_fe(s, i, FEAT_BIRD_CAGE, false);
                    let p = self.feat_pow(s, i, FEAT_BIRD_CAGE);
                    self.buff_foe(s, i, STATE_BIND, 1, p);
                }
            }
            "finish_hanging_feat" => {
                if fe(self, FEAT_HANGING) {
                    self.use_feat_event(s, i, FEAT_HANGING);
                    self.set_fe(s, i, FEAT_HANGING, false);
                    let mut d = self.cur_chara(foe).status[STATE_BIND][1];
                    if d > 0 && self.feat_pow(s, i, FEAT_HANGING) > 5 {
                        d += 1;
                    }
                    let se = self.second_entrant();
                    let dmg = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                    self.damaged_event(se, dmg);
                }
            }
            "use_blast_off_feat" => {
                if fe(self, FEAT_BLAST_OFF) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_BLAST_OFF).min(7);
                }
            }
            "ex_blast_off_feat" => {
                if fe(self, FEAT_BLAST_OFF) && self.feat_pow(s, i, FEAT_BLAST_OFF) > 7 {
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-1)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-1)]);
                }
            }
            "finish_blast_off_feat" => {
                if fe(self, FEAT_BLAST_OFF) {
                    self.set_fe(s, i, FEAT_BLAST_OFF, false);
                    self.use_feat_event(s, i, FEAT_BLAST_OFF);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(2)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(2)]);
                }
            }
            "use_puppet_master_feat" => {
                if fe(self, FEAT_PUPPET_MASTER) {
                    self.use_feat_event(s, i, FEAT_PUPPET_MASTER);
                    let t = std::mem::take(&mut self.ents[foe].table);
                    let v = V::A(t.into_iter().map(V::Card).collect());
                    self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![v]);
                    for _ in 0..self.ents[foe].cards.len() {
                        if !self.ents[foe].cards.is_empty() {
                            let r = self.rand(self.ents[foe].cards.len() as i64) as usize;
                            let c = self.ents[foe].cards[r];
                            self.steal_deal(s, i, c);
                        }
                    }
                    self.set_fe(s, i, FEAT_PUPPET_MASTER, false);
                }
            }
            "use_ctl_feat" => {
                if fe(self, FEAT_CTL) {
                    let p = self.feat_pow(s, i, FEAT_CTL);
                    self.ents[owner].tmp_power += p;
                    if self.ents[foe].cards.iter().any(|&c| self.cards[c].u_type == SPC || self.cards[c].b_type == SPC) {
                        self.ents[owner].tmp_power += p;
                    }
                }
            }
            "finish_ctl_feat" => {
                if fe(self, FEAT_CTL) {
                    self.use_feat_event(s, i, FEAT_CTL);
                }
                self.set_fe(s, i, FEAT_CTL, false);
            }
            "finish_bpa_feat" => {
                if fe(self, FEAT_BPA) {
                    self.use_feat_event(s, i, FEAT_BPA);
                    let mut dmg = self.ents[foe].table.len() as i64;
                    if self.feat_pow(s, i, FEAT_BPA) == 5 && dmg > 0 {
                        dmg += 1;
                    }
                    if dmg > 0 {
                        let se = self.second_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                        self.damaged_event(se, d);
                    }
                }
                self.set_fe(s, i, FEAT_BPA, false);
            }
            "use_lar_feat_damage" => {
                if fe(self, FEAT_LAR) {
                    if self.duel.tmp_damage > 0 {
                        let p = self.feat_pow(s, i, FEAT_LAR);
                        self.healed_event(owner, p);
                    }
                    self.set_fe(s, i, FEAT_LAR, false);
                }
            }
            "finish_lar_feat" => {
                if fe(self, FEAT_LAR) {
                    let h = if self.feat_pow(s, i, FEAT_LAR) > 1 && self.charas[s][i].status[STATE_CHAOS][1] > 0 { 2 } else { 1 };
                    self.healed_event(owner, h);
                    self.use_feat_event(s, i, FEAT_LAR);
                }
            }
            "finish_sss_feat" => {
                if fe(self, FEAT_SSS) {
                    self.use_feat_event(s, i, FEAT_SSS);
                    self.set_fe(s, i, FEAT_SSS, false);
                    let p = self.feat_pow(s, i, FEAT_SSS);
                    self.buff_self(s, i, STATE_CHAOS, 1, p);
                }
            }
            "use_counter_rush_feat" => {
                if fe(self, FEAT_COUNTER_RUSH) {
                    self.ents[owner].tmp_power = self.ents[foe].tmp_power + self.feat_pow(s, i, FEAT_COUNTER_RUSH);
                }
            }
            "use_disaster_flame_feat" => {
                if fe(self, FEAT_DISASTER_FLAME) {
                    self.ents[owner].tmp_power += 3;
                }
            }
            "finish_disaster_flame_feat" => {
                if fe(self, FEAT_DISASTER_FLAME) {
                    self.use_feat_event(s, i, FEAT_DISASTER_FLAME);
                    let n = self.feat_pow(s, i, FEAT_DISASTER_FLAME);
                    self.discard_foe_random(s, i, n);
                }
                self.set_fe(s, i, FEAT_DISASTER_FLAME, false);
            }
            "use_hell_fire_feat_damage" => {
                if fe(self, FEAT_HELL_FIRE) && self.duel.tmp_damage > 0 {
                    let se = self.second_entrant();
                    let hps = self.get_hps(se, false);
                    let r = self.rand(hps.len() as i64) as usize;
                    self.set_cv(s, i, "hell_fire_feat_target_index", hps.get(r).map(|&x| V::I(x as i64)).unwrap_or(V::Nil));
                    // ((tmp_damage+1)/2).to_i : (tmp_damage/2).to_i
                    let d = if self.feat_pow(s, i, FEAT_HELL_FIRE) == 15 {
                        ((self.duel.tmp_damage + 1) / 2).to_i()
                    } else {
                        (self.duel.tmp_damage / 2).to_i()
                    };
                    self.set_cv(s, i, "hell_fire_feat_const_damage", V::I(d));
                }
            }
            "use_hell_fire_feat_const_damage" => {
                if fe(self, FEAT_HELL_FIRE) {
                    self.set_fe(s, i, FEAT_HELL_FIRE, false);
                    if let V::I(d) = self.cv(s, i, "hell_fire_feat_const_damage") {
                        if d > 0 {
                            let se = self.second_entrant();
                            let hps: Vec<usize> =
                                (0..self.ents[foe].hit_points.len()).filter(|&k| self.ents[se].hit_points[k] > 0).collect();
                            self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                        }
                    }
                    self.set_cv(s, i, "hell_fire_feat_const_damage", V::I(0));
                    if self.feat_pow(s, i, FEAT_HELL_FIRE) == 14 {
                        self.ev(Obj::Ent(owner as u8), "cured_event", vec![]);
                        self.buff_self(s, i, STATE_ATK_UP, 6, 2);
                    }
                }
            }
            "use_blindness_feat1" => {
                if fe(self, FEAT_BLINDNESS) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_BLINDNESS);
                }
            }
            "use_blindness_feat2" => {
                if fe(self, FEAT_BLINDNESS) {
                    let fc = self.ents[foe].current_chara_card_no;
                    let on = self.get_enable_feats(foe, fc.idx(), Some(PHASE_ATTACK), foe);
                    if !on.iter().any(|k| [FEAT_THIRTEEN_EYES, FEAT_EX_THIRTEEN_EYES, FEAT_THIRTEEN_EYES_R].contains(k)) {
                        let limit = if self.feat_pow(s, i, FEAT_BLINDNESS) > 5 { 2 } else { 0 };
                        if self.ents[foe].cards.len() as i64 <= limit {
                            self.ents[foe].tmp_power = self.ents[foe].tmp_power / 2;
                        }
                        self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                    }
                }
            }
            "use_after_fire_disappear_feat" => {
                if fe(self, FEAT_FIRE_DISAPPEAR) {
                    self.use_feat_event(s, i, FEAT_FIRE_DISAPPEAR);
                    let mut aca = self.ents[foe].cards.clone();
                    self.rng.shuffle(&mut aca);
                    let mut dmg = 0;
                    for c in aca {
                        dmg += self.chara_discard(s, i, foe, c);
                    }
                    let p = dmg * self.feat_pow(s, i, FEAT_FIRE_DISAPPEAR);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_COUNTER, foe, p);
                    self.damaged_event(foe, d);
                }
                self.set_fe(s, i, FEAT_FIRE_DISAPPEAR, false);
            }
            "use_dark_hole_feat" => {
                if fe(self, FEAT_DARK_HOLE) {
                    self.ents[owner].tmp_power = Num::I(self.feat_pow(s, i, FEAT_DARK_HOLE));
                }
            }
            "use_tannhauser_gate_feat" => {
                if fe(self, FEAT_TANNHAUSER_GATE) {
                    self.use_feat_event(s, i, FEAT_TANNHAUSER_GATE);
                    let p = self.feat_pow(s, i, FEAT_TANNHAUSER_GATE);
                    for _ in 0..p {
                        if !self.ents[foe].cards.is_empty() {
                            let r = self.rand(self.ents[foe].cards.len() as i64) as usize;
                            let c = self.ents[foe].cards[r];
                            self.steal_deal(s, i, c);
                        }
                    }
                    let ref_val = if p > 2 { 55 } else { 50 };
                    let r = self.rand(100);
                    if r < ref_val && self.get_feat_nos(s, i).contains(&FEAT_DARK_HOLE) {
                        self.set_fe(s, i, FEAT_DARK_HOLE, true);
                    }
                }
            }
            "use_schwar_blitz_feat_damage" => {
                if fe(self, FEAT_SCHWAR_BLITZ) {
                    let (p, t) = if self.cur_chara(owner).row.charactor_id == 68 { (2, 3) } else { (1, 5) };
                    self.buff_foe(s, i, STATE_MOVE_DOWN, p, t);
                    self.set_fe(s, i, FEAT_SCHWAR_BLITZ, false);
                }
            }
            "use_hi_rounder_feat_const_damage" => {
                if fe(self, FEAT_HI_ROUNDER) {
                    self.set_fe(s, i, FEAT_HI_ROUNDER, false);
                    let se = self.second_entrant();
                    let hps = self.get_hps(se, false);
                    let p = self.feat_pow(s, i, FEAT_HI_ROUNDER);
                    self.attribute_party_damage(s, i, foe, hps, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                }
            }
            "use_blood_retting_feat_damage" => {
                if fe(self, FEAT_BLOOD_RETTING) {
                    if self.duel.tmp_damage > 0 && self.ents[foe].tmp_power > 0 {
                        let d = self.duel.tmp_damage;
                        self.party_heal_others(owner, d);
                    }
                    self.set_fe(s, i, FEAT_BLOOD_RETTING, false);
                }
            }
            "finish_acupuncture_feat" => {
                if fe(self, FEAT_ACUPUNCTURE) {
                    self.use_feat_event(s, i, FEAT_ACUPUNCTURE);
                    self.set_fe(s, i, FEAT_ACUPUNCTURE, false);
                    self.buff_foe(s, i, STATE_MOVE_DOWN, 1, 3);
                    if self.feat_pow(s, i, FEAT_ACUPUNCTURE) > 1 {
                        let d = self.ents[foe].direction;
                        if d == DIRECTION_STAY || d == DIRECTION_CHARA_CHANGE {
                            let dmg = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, 2);
                            self.damaged_event(foe, dmg);
                        }
                    }
                    // `get_direction == 0` holds for PEND, STAY and CHARA_CHANGE.
                    if self.ents[foe].get_direction() == Some(0) {
                        self.ent_func(foe, "set_direction", vec![V::I(DIRECTION_PEND)]);
                    }
                }
            }
            "use_dissection_feat_damage" => {
                if fe(self, FEAT_DISSECTION) {
                    if self.duel.tmp_damage >= self.ents[owner].current_hit_point() {
                        { let v = self.ents[owner].cards_max + 1; self.set_cards_max(owner, v); }
                    }
                    self.set_fe(s, i, FEAT_DISSECTION, false);
                }
            }
            "use_dissection_feat_guard" => {
                if fe(self, FEAT_DISSECTION) {
                    self.use_feat_event(s, i, FEAT_DISSECTION);
                    let p = self.feat_pow(s, i, FEAT_DISSECTION);
                    if p > 1 && self.duel.tmp_damage < 1 {
                        let h = if p == 2 { 2 } else { 4 };
                        self.party_heal_others(owner, h);
                    }
                }
            }
            "use_euthanasia_feat" | "use_blue_eyes_feat" => {
                let no = if f == "use_euthanasia_feat" { FEAT_EUTHANASIA } else { FEAT_BLUE_EYES };
                if fe(self, no) {
                    self.ents[owner].tmp_power = Num::I(0);
                }
            }
            "use_euthanasia_feat_damage" => {
                if fe(self, FEAT_EUTHANASIA) {
                    let t = self.feat_pow(s, i, FEAT_EUTHANASIA);
                    let p = if t == 3 { 7 } else { 3 };
                    self.buff_foe(s, i, STATE_ATK_DOWN, p, t);
                    self.buff_foe(s, i, STATE_DEF_DOWN, p, t);
                    self.buff_foe(s, i, STATE_DEAD_COUNT, 1, t);
                    self.set_fe(s, i, FEAT_EUTHANASIA, false);
                }
            }
            "finish_anger_nail_feat" => {
                if fe(self, FEAT_ANGER_NAIL) {
                    self.use_feat_event(s, i, FEAT_ANGER_NAIL);
                    self.set_fe(s, i, FEAT_ANGER_NAIL, false);
                    let p = self.feat_pow(s, i, FEAT_ANGER_NAIL);
                    self.add_stigmata(s, i, p);
                }
            }
            "use_calm_back_feat_damage" => {
                if fe(self, FEAT_CALM_BACK) {
                    if self.charas[s][i].status[STATE_STIGMATA][1] > 0 {
                        let p = self.feat_pow(s, i, FEAT_CALM_BACK);
                        let bonus = if p > 1 { p } else { 0 };
                        self.duel.tmp_damage += self.charas[s][i].status[STATE_STIGMATA][1] + bonus;
                        let st = &mut self.charas[s][i].status[STATE_STIGMATA];
                        st[1] = (st[1] - 1).max(0);
                        let v = st[0];
                        self.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", vec![V::B(true), V::I(STATE_STIGMATA as i64), v.v()]);
                    }
                    self.set_fe(s, i, FEAT_CALM_BACK, false);
                }
            }
            "finish_blue_eyes_feat" => {
                if fe(self, FEAT_BLUE_EYES) {
                    self.use_feat_event(s, i, FEAT_BLUE_EYES);
                    let p = self.feat_pow(s, i, FEAT_BLUE_EYES);
                    let mut stigma = p;
                    if stigma == 3 && self.get_battle_table_point(owner, SWD) < 8 {
                        stigma -= 1;
                    }
                    self.add_stigmata(s, i, stigma);
                    let mut heal = p;
                    if heal == 3 && self.get_battle_table_point(owner, SWD) < 8 {
                        heal -= 1;
                    }
                    self.healed_event(owner, heal);
                    self.set_fe(s, i, FEAT_BLUE_EYES, false);
                }
            }
            "finish_wolf_fang_feat" => {
                if fe(self, FEAT_WOLF_FANG) {
                    self.use_feat_event(s, i, FEAT_WOLF_FANG);
                    let mut sp = self.charas[s][i].status[STATE_STIGMATA][1];
                    let p = self.feat_pow(s, i, FEAT_WOLF_FANG);
                    if p > 1 && sp > 0 {
                        sp += p;
                    }
                    let dmg = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, sp);
                    self.healed_event(owner, sp);
                    self.damaged_event(foe, dmg);
                    self.ev(Obj::Ent(owner as u8), "cured_event", vec![]);
                    self.ev(Obj::Ent(foe as u8), "cured_event", vec![]);
                    self.set_fe(s, i, FEAT_WOLF_FANG, false);
                }
            }
            "use_hagakure_feat_damage" => {
                if fe(self, FEAT_HAGAKURE) {
                    if self.duel.tmp_damage > 0 {
                        self.duel.tmp_damage = Num::I(if self.feat_pow(s, i, FEAT_HAGAKURE) > 0 {
                            ((self.duel.tmp_damage + 1) / 2).to_i()
                        } else {
                            (self.duel.tmp_damage / 2).to_i()
                        });
                    }
                    self.set_fe(s, i, FEAT_HAGAKURE, false);
                }
            }
            "finish_reppu_feat" => {
                if fe(self, FEAT_REPPU) {
                    self.ent_func(foe, "set_direction", vec![V::I(DIRECTION_CHARA_CHANGE)]);
                }
            }
            "finish_effect_reppu_feat" => {
                if fe(self, FEAT_REPPU) {
                    self.use_feat_event(s, i, FEAT_REPPU);
                    let fc = self.ents[foe].current_chara_card_no;
                    let ret: Vec<usize> = (0..self.ents[foe].hit_points.len()).filter(|&k| self.ents[foe].hit_points[k] > 0 && !fc.is(k)).collect();
                    let r = self.rand(ret.len() as i64) as usize;
                    self.ents[foe].chara_change_index = ret.get(r).map(|&x| x as i64);
                }
            }
            "use_enpi_feat_damage" => {
                if fe(self, FEAT_ENPI) {
                    let p = self.feat_pow(s, i, FEAT_ENPI);
                    let (hp, max) = (self.ents[foe].current_hit_point(), self.cur_chara(foe).row.hp);
                    if (max == hp && p < 7) || (max - 3 <= hp && p >= 7) {
                        let (d, atk, def) = (self.duel.tmp_damage, self.duel.tmp_dice_heads_atk, self.duel.tmp_dice_heads_def);
                        let dice = self.duel_func("battle_result", vec![]);
                        self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![dice]);
                        self.duel.tmp_damage += d;
                        self.duel.tmp_dice_heads_atk += atk;
                        self.duel.tmp_dice_heads_def += def;
                    }
                    self.set_fe(s, i, FEAT_ENPI, false);
                }
            }
            "finish_mikazuki_feat" => {
                if fe(self, FEAT_MIKAZUKI) {
                    self.use_feat_event(s, i, FEAT_MIKAZUKI);
                    let ex = self.feat_pow(s, i, FEAT_MIKAZUKI) == 10;
                    let fc = self.ents[foe].current_chara_card_no;
                    let oc = self.ents[owner].current_chara_card_no;
                    let me = Obj::Chara(s as u8, i as u8);
                    const EX_LIST: [usize; 7] = [STATE_ATK_UP, STATE_DEF_UP, STATE_MOVE_UP, STATE_UNDEAD, STATE_CHAOS, STATE_STIGMATA, STATE_STICK];
                    for k in 0..self.charas[foe][fc.idx()].status.len() {
                        if ex && !EX_LIST.contains(&k) {
                            continue;
                        }
                        let fs = self.charas[foe][fc.idx()].status[k];
                        if fs[1] > 0 && k != STATE_CONTROL {
                            self.charas[s][i].status[k][0] = fs[0];
                            self.charas[s][i].status[k][1] = fs[1];
                            self.on_buff_event(s, i, true, oc.raw(), k, fs[0], fs[1]);
                        }
                        if ex {
                            self.charas[foe][fc.idx()].status[k][1] = Num::from(0);
                            let v = self.charas[foe][fc.idx()].status[k][0];
                            self.ev(me, "off_buff_event", vec![V::B(false), V::I(fc.raw()), V::I(k as i64), v.v()]);
                        }
                    }
                    if !ex {
                        self.ev(Obj::Ent(foe as u8), "cured_event", vec![]);
                    }
                    self.set_fe(s, i, FEAT_MIKAZUKI, false);
                }
            }
            "finish_casablanca_feat" => {
                if fe(self, FEAT_CASABLANCA) {
                    self.use_feat_event(s, i, FEAT_CASABLANCA);
                    self.set_fe(s, i, FEAT_CASABLANCA, false);
                    let p = self.feat_pow(s, i, FEAT_CASABLANCA);
                    let up = self.rand_num(p) + 1;
                    let turn = if p > 1 { 4 } else { 3 };
                    let cur = self.charas[s][i].status[STATE_MOVE_UP];
                    let v = if cur[1] > 0 { cur[0] + up } else { up };
                    self.buff_self(s, i, STATE_MOVE_UP, v, turn);
                }
            }
            "use_rhodesia_feat_damage" => {
                if fe(self, FEAT_RHODESIA) {
                    if self.duel.tmp_damage > 0 {
                        let r = self.rand(100);
                        let rf = if self.feat_pow(s, i, FEAT_RHODESIA) > 8 { 43 } else { 33 };
                        if r < rf {
                            self.duel.tmp_damage = Num::I(0);
                        }
                    }
                    self.set_fe(s, i, FEAT_RHODESIA, false);
                }
            }
            "finish_madripool_feat" => {
                if fe(self, FEAT_MADRIPOOL) {
                    self.set_fe(s, i, FEAT_MADRIPOOL, false);
                    self.use_feat_event(s, i, FEAT_MADRIPOOL);
                    let hps = self.get_hps(foe, false);
                    let p = self.feat_pow(s, i, FEAT_MADRIPOOL);
                    if p == 99 {
                        self.attribute_party_damage(s, i, foe, hps, 1, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 2, false);
                        let hps = self.get_hps(foe, false);
                        let d = 1 + self.charas[s][i].status[STATE_MOVE_UP][0] / 3;
                        self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                    } else if !hps.is_empty() {
                        self.attribute_party_damage(s, i, foe, hps, 1, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, p, false);
                    }
                }
            }
            "finish_asia_feat" => {
                if fe(self, FEAT_ASIA) {
                    self.set_fe(s, i, FEAT_ASIA, false);
                    self.use_feat_event(s, i, FEAT_ASIA);
                    let hps = self.get_hps(foe, false);
                    if !hps.is_empty() {
                        let p = self.feat_pow(s, i, FEAT_ASIA);
                        self.attribute_party_damage(s, i, foe, hps, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                    }
                }
            }
            "use_demonic_feat_damage" => {
                if fe(self, FEAT_DEMONIC) {
                    self.ev(Obj::Ent(foe as u8), "cured_event", vec![]);
                    self.set_fe(s, i, FEAT_DEMONIC, false);
                }
            }
            "use_shadow_sword_feat" => {
                if fe(self, FEAT_SHADOW_SWORD) && self.feat_pow(s, i, FEAT_SHADOW_SWORD) == 1 {
                    self.ents[owner].tmp_power = Num::I(0);
                }
            }
            "finish_shadow_sword_feat" => {
                if fe(self, FEAT_SHADOW_SWORD) {
                    self.set_fe(s, i, FEAT_SHADOW_SWORD, false);
                    self.use_feat_event(s, i, FEAT_SHADOW_SWORD);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_HALF, foe, 0);
                    self.damaged_event(foe, d);
                    let p = self.feat_pow(s, i, FEAT_SHADOW_SWORD);
                    if p == 3 {
                        self.special_deal(owner, p);
                        self.special_deal(foe, p);
                    }
                }
            }
            "use_perfect_dead_feat_damage" => {
                if fe(self, FEAT_PERFECT_DEAD) {
                    if self.ents[owner].current_hit_point() <= self.duel.tmp_damage {
                        let fe_ = self.first_entrant();
                        let d = self.duel.tmp_damage;
                        let dmg = self.attribute_damage(s, i, ATTRIBUTE_REFLECTION, foe, d);
                        self.damaged_event(fe_, dmg);
                    }
                    self.set_fe(s, i, FEAT_PERFECT_DEAD, false);
                }
            }
            "use_destruct_gear_feat_damage" | "use_kill_shot_feat_damage" => {
                let no = if f == "use_destruct_gear_feat_damage" { FEAT_DESTRUCT_GEAR } else { FEAT_KILL_SHOT };
                if fe(self, no) {
                    if self.duel.tmp_damage > 0 {
                        self.duel.tmp_damage *= self.feat_pow(s, i, no);
                    }
                    if no == FEAT_DESTRUCT_GEAR {
                        let hp = self.ents[owner].current_hit_point();
                        self.damaged_event_nh(owner, hp - hp / 2);
                    }
                    self.set_fe(s, i, no, false);
                }
            }
            "use_power_shift_feat_damage" => {
                if fe(self, FEAT_POWER_SHIFT) {
                    if self.duel.tmp_damage > 0 {
                        let se = self.second_entrant();
                        let hps = self.get_hps(se, true);
                        let d = self.duel.tmp_damage;
                        if !hps.is_empty() {
                            self.attribute_party_damage(s, i, owner, hps, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                        } else {
                            let dmg = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, owner, d);
                            self.damaged_event(se, dmg);
                        }
                        self.duel.tmp_damage = Num::I(0);
                    }
                    self.set_fe(s, i, FEAT_POWER_SHIFT, false);
                }
            }
            "use_kill_shot_feat" => {
                if fe(self, FEAT_KILL_SHOT) {
                    self.ents[owner].tmp_power = self.ents[foe].tmp_power;
                }
            }
            "use_defrect_feat_damage" => {
                if fe(self, FEAT_DEFRECT) {
                    let p = self.feat_pow(s, i, FEAT_DEFRECT);
                    if self.duel.tmp_damage > 0 && self.duel.tmp_damage > p {
                        self.duel.tmp_damage = Num::I(p);
                    }
                    self.set_fe(s, i, FEAT_DEFRECT, false);
                }
            }
            "use_flame_offering_feat" => {
                if fe(self, FEAT_FLAME_OFFERING) {
                    self.use_feat_event(s, i, FEAT_FLAME_OFFERING);
                    if !self.ents[owner].cards.is_empty() {
                        let mut ct = 0;
                        for c in self.ents[owner].cards.clone() {
                            if self.cards[c].u_type == ARW || self.cards[c].b_type == ARW {
                                ct += self.chara_discard(s, i, owner, c);
                            }
                        }
                        if ct > 0 {
                            self.special_deal(owner, ct);
                        }
                    }
                    self.set_fe(s, i, FEAT_FLAME_OFFERING, false);
                }
            }
            _ => return None,
        }
        Some(V::Nil)
    }
}
