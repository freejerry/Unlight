//! Feat functions ported by hand, feats 1-100 (model/chara_card.rb).

use super::chara::{STATE_ATK_DOWN, STATE_ATK_UP, STATE_DEF_UP, STATE_PARALYSIS, STATE_POISON};
use super::deck::{SPC, SWD};
use super::entrant::{POINT_CHECK_BATTLE, TABLE_BATTLE};
use super::feat_table::*;
use super::feats::*;
use super::{Obj, World, V};

impl World {
    /// `buffed = set_state(foe.current_chara_card.status[id], power, turn);
    /// on_buff_event(false, ...) if buffed`.
    pub(crate) fn buff_foe(&mut self, s: usize, i: usize, id: usize, power: i64, turn: i64) -> bool {
        let foe = 1 - self.charas[s][i].owner;
        let fc = self.ents[foe].current_chara_card_no;
        let buffed = self.set_state(foe, fc, id, power, turn);
        if buffed {
            let st = self.charas[foe][fc].status[id];
            self.on_buff_event(s, i, false, fc, id, st[0], st[1]);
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
    pub(crate) fn special_deal(&mut self, e: usize, n: i64) {
        let cards = self.ev(Obj::Deck, "draw_cards_event", vec![V::I(n)]);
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

    pub(crate) fn feats_1(&mut self, s: usize, i: usize, f: &str, _args: &[V]) -> Option<V> {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let fe = |w: &World, no: i64| w.fe(s, i, no);
        match f {
            "use_strike_feat_damage" => {
                if fe(self, FEAT_STRIKE) {
                    if self.duel.tmp_damage > 0 {
                        let n = self.duel.tmp_damage;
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
                    self.ents[owner].tmp_power += if m > max { max } else { m };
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
                        let p = self.ents[foe].tmp_power + (2 - self.ents[owner].distance) * self.m.feat(fid).row.pow;
                        self.ents[owner].tmp_power = p.max(0);
                        self.set_cv(s, i, "lock", V::B(true));
                        self.set_cv(s, i, "locked_value", V::I(self.ents[owner].tmp_power));
                    } else {
                        self.ents[owner].tmp_power = self.cv(s, i, "locked_value").i();
                    }
                }
            }
            "use_counter_guard_feat_dice_attr" => {
                if fe(self, FEAT_COUNTER_GUARD) || fe(self, FEAT_EX_COUNTER_GUARD) {
                    let fid = self.feat_id(s, i, FEAT_COUNTER_GUARD).or(self.feat_id(s, i, FEAT_EX_COUNTER_GUARD)).unwrap();
                    let p = self.ents[foe].tmp_power + (2 - self.ents[owner].distance) * self.m.feat(fid).row.pow;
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
            _ => return None,
        }
        Some(V::Nil)
    }
}
