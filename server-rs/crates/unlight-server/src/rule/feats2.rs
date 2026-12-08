//! Feat functions ported by hand, feats 146-250 (model/chara_card.rb).

#![allow(unused_imports)]

use super::num::Num;
use super::chara::*;
use super::deck::{ARW, DEF, MOVE, SPC, SWD};
use super::entrant::{FIELD_AC_LOCK, FIELD_FOG, DIRECTION_CHARA_CHANGE, DIRECTION_PEND, DIRECTION_STAY, POINT_CHECK_BATTLE, POINT_CHECK_MOVE, TABLE_BATTLE};
use super::feat_table::*;
use super::feats::*;
use super::{Obj, World, V};

/// constants.rb: the temporary event cards.
const USELESS_EVENT_CARD_ID: i64 = 84;
const S5A5_EVENT_CARD_ID: i64 = 85;
const HP5_EVENT_CARD_ID: i64 = 86;
const CHANCE5_EVENT_CARD_ID: i64 = 87;
const POWER_UP_STATE_SET: [usize; 6] = [STATE_ATK_UP, STATE_ATK_DOWN, STATE_DEF_UP, STATE_DEF_DOWN, STATE_MOVE_UP, STATE_MOVE_DOWN];

impl World {
    fn red_moon_no(&self, s: usize, i: usize) -> i64 {
        if self.feat_id(s, i, FEAT_RED_MOON).is_some() {
            FEAT_RED_MOON
        } else {
            FEAT_EX_RED_MOON
        }
    }

    /// `off_field_effect(player)`.
    pub(crate) fn off_field_effect(&mut self, s: usize, i: usize, player: bool) {
        let owner = self.charas[s][i].owner;
        let target = if player { owner } else { 1 - owner };
        for k in 0..self.ents[target].field_status.len() {
            let val = self.ents[target].field_status[k];
            if val[1] > 0 {
                if k == FIELD_FOG {
                    self.ev(Obj::Chara(s as u8, i as u8), "off_lost_in_the_fog_event", vec![V::B(player)]);
                    self.ev(Obj::Ent(target as u8), "set_field_status_event", vec![V::I(k as i64), V::I(val[0]), V::I(0)]);
                } else if k == FIELD_AC_LOCK {
                    self.ev(Obj::Ent(owner as u8), "clear_card_locks_event", vec![]);
                    self.ev(Obj::Ent(1 - owner as u8), "clear_card_locks_event", vec![]);
                    self.ev(Obj::Ent(target as u8), "set_field_status_event", vec![V::I(k as i64), V::I(val[0]), V::I(0)]);
                }
            }
        }
    }

    /// The self-debuff of the songs: extend STATE_STATE_DOWN by `add`
    /// turns, or set it for `turn` turns.
    fn state_down_self(&mut self, s: usize, i: usize, add: i64, turn: i64) {
        let owner = self.charas[s][i].owner;
        if self.charas[s][i].status[STATE_STATE_DOWN][1] > 0 {
            let st = &mut self.charas[s][i].status[STATE_STATE_DOWN];
            st[1] = (st[1] + add).min(9);
            let st = *st;
            let idx = self.ents[owner].current_chara_card_no;
            self.on_buff_event(s, i, true, idx.raw(), STATE_STATE_DOWN, st[0], st[1]);
        } else {
            self.buff_self(s, i, STATE_STATE_DOWN, 1, turn);
        }
    }

    /// `(foe.current_chara_card.get_enable_feats(PHASE_ATTACK).keys & THIRTEEN_EYES).size > 0`.
    fn foe_thirteen_eyes_on(&self, s: usize, i: usize) -> bool {
        let foe = 1 - self.charas[s][i].owner;
        let fc = self.ents[foe].current_chara_card_no;
        let on = self.get_enable_feats(foe, fc.idx(), Some(PHASE_ATTACK), foe);
        on.iter().any(|k| [FEAT_THIRTEEN_EYES, FEAT_EX_THIRTEEN_EYES, FEAT_THIRTEEN_EYES_R].contains(k))
    }

    /// MultiDuel#set_turn.
    fn duel_set_turn(&mut self, v: i64) {
        self.duel.turn = v.min(super::duel::BATTLE_TIMEOUT_TURN);
        let t = self.duel.turn;
        self.st(Obj::Duel, "three_to_three_duel").counter = t;
        for e in 0..2u8 {
            self.ev(Obj::Ent(e), "set_turn_event", vec![V::I(t)]);
        }
    }

    /// The red pomegranate effects (random_hp, random_hand, ...).
    fn red_pomegranate_effect(&mut self, s: usize, i: usize, no: usize) {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let hp = |w: &World, e: usize| w.ents[e].current_hit_point();
        match no {
            0..=2 => {
                let v = [1, 5, 99][no];
                if hp(self, owner) > v {
                    let d = hp(self, owner) - v;
                    self.damaged_event_nh(owner, d);
                } else if hp(self, owner) < v {
                    let d = v - hp(self, owner);
                    self.healed_event(owner, d);
                }
                if v == 99 {
                    let d = self.attribute_damage(s, i, ATTRIBUTE_ZAKURO, foe, v);
                    self.healed_event(foe, d);
                } else if hp(self, foe) > v {
                    let d = self.attribute_damage(s, i, ATTRIBUTE_ZAKURO, foe, v);
                    self.damaged_event(foe, d);
                } else if hp(self, foe) < v {
                    let d = v - hp(self, foe);
                    self.healed_event(foe, d);
                }
            }
            3..=5 => {
                let v = [0, 8, 15][no - 3];
                for e in [owner, foe] {
                    let n = self.ents[e].cards.len() as i64;
                    if n < v {
                        self.special_deal(e, v - n);
                    } else if n > v {
                        let mut aca = self.ents[e].cards.clone();
                        self.rng.shuffle(&mut aca);
                        for &c in aca.iter().take((n - v) as usize) {
                            self.chara_discard(s, i, e, c);
                        }
                    }
                }
            }
            6 => {
                let mp = self.rand(4) - 2;
                self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(mp)]);
                self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(mp)]);
                let m = ["RED_POMEGRANATE_RANDOME_MOVE_M2", "RED_POMEGRANATE_RANDOME_MOVE_M1", "RED_POMEGRANATE_RANDOME_MOVE_0", "RED_POMEGRANATE_RANDOME_MOVE_2", "RED_POMEGRANATE_RANDOME_MOVE_1"];
                self.ev(Obj::Ent(owner as u8), "special_message_event", vec![V::S(m[(mp + 2) as usize].into())]);
            }
            7..=9 => {
                let v = [1, 3, 5][no - 7];
                let hps = self.get_hps(owner, false);
                self.attribute_party_damage(s, i, owner, hps, v, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, true);
                let hps = self.get_hps(foe, false);
                self.attribute_party_damage(s, i, foe, hps, v, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
            }
            _ => {
                let v = [1, 3, 5][no - 10];
                for e in [owner, foe] {
                    for k in 0..self.ents[e].hit_points.len() {
                        if self.ents[e].hit_points[k] > 0 {
                            self.ev(Obj::Ent(e as u8), "party_healed_event", vec![V::I(k as i64), V::I(v)]);
                        }
                    }
                }
            }
        }
    }

    /// `change_stick_state`.
    fn change_stick_state(&mut self, s: usize, i: usize) {
        let st = &mut self.charas[s][i].status[STATE_STICK];
        if st[0] == 1 {
            st[0] = Num::from(2);
        } else if st[0] == 2 {
            st[0] = Num::from(1);
        }
    }

    /// `change_stick_state; on_buff_event(true, ..., STATE_STICK, ...)`.
    fn flip_stick(&mut self, s: usize, i: usize) {
        self.change_stick_state(s, i);
        let owner = self.charas[s][i].owner;
        let idx = self.ents[owner].current_chara_card_no;
        let st = self.charas[s][i].status[STATE_STICK];
        self.on_buff_event(s, i, true, idx.raw(), STATE_STICK, st[0], st[1]);
    }

    pub(crate) fn feats_2(&mut self, s: usize, i: usize, f: &str, _args: &[V]) -> Option<V> {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let fe = |w: &World, no: i64| w.fe(s, i, no);
        match f {
            "use_drain_hand_feat_damage" => {
                if fe(self, FEAT_DRAIN_HAND) {
                    if self.duel.tmp_damage > 0 {
                        let d = self.duel.tmp_damage;
                        self.healed_event(owner, d);
                    }
                    self.set_fe(s, i, FEAT_DRAIN_HAND, false);
                }
            }
            "use_fire_prizon_feat" => {
                if fe(self, FEAT_FIRE_PRIZON) {
                    self.use_feat_event(s, i, FEAT_FIRE_PRIZON);
                    let p = self.feat_pow(s, i, FEAT_FIRE_PRIZON);
                    if self.ents[foe].cards.len() as i64 > p {
                        let mut ct = 0;
                        let mut tmp = self.ents[foe].cards.clone();
                        self.rng.shuffle(&mut tmp);
                        for c in tmp {
                            ct += self.chara_discard(s, i, foe, c);
                            if self.ents[foe].cards.len() as i64 <= p {
                                break;
                            }
                        }
                        self.special_deal(owner, ct);
                    }
                    self.set_fe(s, i, FEAT_FIRE_PRIZON, false);
                }
            }
            "finish_time_stop_feat" => {
                if fe(self, FEAT_TIME_STOP) {
                    self.use_feat_event(s, i, FEAT_TIME_STOP);
                    self.set_fe(s, i, FEAT_TIME_STOP, false);
                    if !self.instant_kill_guard(foe) {
                        let p = self.feat_pow(s, i, FEAT_TIME_STOP);
                        self.buff_foe(s, i, STATE_STOP, 1, p);
                    }
                }
            }
            "use_dead_guard_feat_damage" => {
                if fe(self, FEAT_DEAD_GUARD) {
                    if self.duel.tmp_damage >= self.ents[owner].current_hit_point() + self.feat_pow(s, i, FEAT_DEAD_GUARD) {
                        self.duel.tmp_damage = Num::I(0);
                    }
                    self.set_fe(s, i, FEAT_DEAD_GUARD, false);
                }
            }
            "use_dead_blue_feat_damage" => {
                if fe(self, FEAT_DEAD_BLUE) {
                    if self.cur_chara(foe).row.level % 2 == 1 {
                        let fe_ = self.first_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_DEATH, foe, 0);
                        self.damaged_event(fe_, d);
                    }
                    self.set_fe(s, i, FEAT_DEAD_BLUE, false);
                }
            }
            "use_evil_guard_feat_damage" => {
                if fe(self, FEAT_EVIL_GUARD) {
                    if self.duel.tmp_damage < 0 && self.ents[foe].tmp_power > 0 {
                        let fe_ = self.first_entrant();
                        let hps = self.get_hps(fe_, false);
                        self.attribute_party_damage(s, i, foe, hps, 2, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                    }
                    self.set_fe(s, i, FEAT_EVIL_GUARD, false);
                }
            }
            "use_abyss_eyes_feat_damage" => {
                if fe(self, FEAT_ABYSS_EYES) {
                    if self.duel.tmp_damage >= self.ents[owner].current_hit_point() {
                        let fe_ = self.first_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_DYING, foe, 1);
                        self.damaged_event(fe_, d);
                    }
                    self.set_fe(s, i, FEAT_ABYSS_EYES, false);
                }
            }
            "finish_dead_red_feat" => {
                if fe(self, FEAT_DEAD_RED) {
                    self.set_fe(s, i, FEAT_DEAD_RED, false);
                    self.use_feat_event(s, i, FEAT_DEAD_RED);
                    if self.cur_chara(foe).row.level % 2 == 0 {
                        let se = self.second_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_DEATH, foe, 0);
                        self.damaged_event(se, d);
                    }
                }
            }
            "use_night_ghost_feat_damage" => {
                if fe(self, FEAT_NIGHT_GHOST) {
                    if self.duel.tmp_damage > 0 {
                        { let v = self.ents[owner].cards_max + 1; self.set_cards_max(owner, v); }
                    }
                    self.set_fe(s, i, FEAT_NIGHT_GHOST, false);
                }
            }
            "use_avatar_war_feat_damage" => {
                if fe(self, FEAT_AVATAR_WAR) {
                    let p = self.feat_pow(s, i, FEAT_AVATAR_WAR);
                    self.buff_foe(s, i, STATE_PARALYSIS, 1, p);
                    self.buff_foe(s, i, STATE_DEAD_COUNT, 1, p);
                    self.buff_foe(s, i, STATE_STONE, 1, p);
                    self.set_fe(s, i, FEAT_AVATAR_WAR, false);
                }
            }
            "use_confuse_pool_feat_damage" => {
                if fe(self, FEAT_CONFUSE_POOL) {
                    let mut aca = self.ents[owner].cards.clone();
                    self.rng.shuffle(&mut aca);
                    let mut dmg = 0;
                    for c in aca {
                        dmg += self.chara_discard(s, i, owner, c);
                    }
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                    self.damaged_event(foe, d);
                    self.set_fe(s, i, FEAT_CONFUSE_POOL, false);
                }
            }
            "use_prominence_feat" => {
                if fe(self, FEAT_PROMINENCE) {
                    self.use_feat_event(s, i, FEAT_PROMINENCE);
                    self.set_fe(s, i, FEAT_PROMINENCE, false);
                    let p = self.feat_pow(s, i, FEAT_PROMINENCE);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, p);
                    self.damaged_event(foe, d);
                    if self.ents[owner].current_hit_point() > 0 {
                        self.healed_event(owner, p);
                    }
                }
            }
            "finish_prominence_feat" => {
                if fe(self, FEAT_PROMINENCE) {
                    let p = self.feat_pow(s, i, FEAT_PROMINENCE);
                    self.special_deal(owner, p);
                }
            }
            "use_battle_axe_feat_damage" => {
                if fe(self, FEAT_BATTLE_AXE) {
                    if self.charas[s][i].status[STATE_PARALYSIS][1] > 0 {
                        self.duel.tmp_damage *= 2;
                    }
                    self.set_fe(s, i, FEAT_BATTLE_AXE, false);
                }
            }
            "finish_moab_feat" => {
                if fe(self, FEAT_MOAB) {
                    self.set_fe(s, i, FEAT_MOAB, false);
                    self.use_feat_event(s, i, FEAT_MOAB);
                    let hps = self.get_hps(foe, false);
                    let p = self.feat_pow(s, i, FEAT_MOAB);
                    self.attribute_party_damage(s, i, foe, hps, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                    let fe_ = self.first_entrant();
                    self.damaged_event_nh(fe_, p);
                }
            }
            "finish_over_heat_feat" => {
                if fe(self, FEAT_OVER_HEAT) {
                    self.use_feat_event(s, i, FEAT_OVER_HEAT);
                    self.set_fe(s, i, FEAT_OVER_HEAT, false);
                    let p = self.feat_pow(s, i, FEAT_OVER_HEAT);
                    self.buff_self(s, i, STATE_PARALYSIS, 1, if p == 8 { 3 } else { 9 });
                    self.buff_self(s, i, STATE_DEF_UP, p, 9);
                }
            }
            "use_blue_rose_feat" => {
                if fe(self, FEAT_BLUE_ROSE) {
                    let t = self.ents[foe].current_hit_point() + self.feat_pow(s, i, FEAT_BLUE_ROSE);
                    self.ents[owner].tmp_power += t.min(99);
                }
            }
            "use_blue_rose_feat_damage" => {
                if fe(self, FEAT_BLUE_ROSE) {
                    if self.duel.tmp_damage <= 0 {
                        let fe_ = self.first_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_HALF, fe_, 0);
                        let d = self.attribute_damage(s, i, ATTRIBUTE_SPECIAL_COUNTER, fe_, d);
                        self.damaged_event(fe_, d);
                    }
                    self.set_fe(s, i, FEAT_BLUE_ROSE, false);
                }
            }
            "finish_white_crow_feat" => {
                if fe(self, FEAT_WHITE_CROW) {
                    self.set_fe(s, i, FEAT_WHITE_CROW, false);
                    self.use_feat_event(s, i, FEAT_WHITE_CROW);
                    let cnt = |v: &Vec<[Num; 3]>| v.iter().enumerate().filter(|(k, c)| c[1] > 0 && *k != STATE_CONTROL).count() as i64;
                    let fc = self.ents[foe].current_chara_card_no;
                    let point = cnt(&self.charas[s][i].status) + cnt(&self.charas[foe][fc.idx()].status);
                    self.ev(Obj::Ent(owner as u8), "cured_event", vec![]);
                    self.ev(Obj::Ent(foe as u8), "cured_event", vec![]);
                    let p = point * self.feat_pow(s, i, FEAT_WHITE_CROW);
                    self.healed_event(owner, p);
                }
            }
            "check_red_moon_feat" => {
                let no = self.red_moon_no(s, i);
                self.ents[owner].reset_feat_on_cards(no);
                self.chara_check_feat(s, i, no);
                self.point_check(owner, POINT_CHECK_BATTLE, false);
            }
            "use_red_moon_feat" => {
                if fe(self, FEAT_RED_MOON) || fe(self, FEAT_EX_RED_MOON) {
                    if !self.cv(s, i, "lock").truthy() {
                        let no = self.red_moon_no(s, i);
                        let v = self.ents[foe].tmp_power + self.feat_pow(s, i, no);
                        self.ents[owner].tmp_power += v;
                        self.set_cv(s, i, "lock", V::B(true));
                        self.set_cv(s, i, "locked_value", (v).v());
                    } else {
                        self.ents[owner].tmp_power += Num::of(&self.cv(s, i, "locked_value"));
                    }
                }
            }
            "use_red_moon_feat_dice_attr" => {
                if fe(self, FEAT_RED_MOON) || fe(self, FEAT_EX_RED_MOON) {
                    let no = self.red_moon_no(s, i);
                    let t = self.ents[owner].attack_type();
                    let ap = self.attack_point(owner);
                    let b = self.battle_point_calc(owner, t, ap);
                    self.ents[owner].tmp_power = b + self.ents[foe].tmp_power + self.feat_pow(s, i, no);
                    self.set_cv(s, i, "lock", V::B(false));
                    self.ev(Obj::Ent(owner as u8), "point_rewrite_event", vec![]);
                }
            }
            "use_red_moon_feat_damage" => {
                if fe(self, FEAT_RED_MOON) || fe(self, FEAT_EX_RED_MOON) {
                    if self.duel.tmp_damage > 1 {
                        let d = (self.duel.tmp_damage / 2).to_i();
                        self.healed_event(owner, d);
                    }
                    let no = self.red_moon_no(s, i);
                    self.set_fe(s, i, no, false);
                }
            }
            "finish_red_moon_feat" => {
                if fe(self, FEAT_RED_MOON) || fe(self, FEAT_EX_RED_MOON) {
                    let no = self.red_moon_no(s, i);
                    self.use_feat_event(s, i, no);
                }
            }
            "finish_black_sun_feat" => {
                if fe(self, FEAT_BLACK_SUN) {
                    self.set_fe(s, i, FEAT_BLACK_SUN, false);
                    self.use_feat_event(s, i, FEAT_BLACK_SUN);
                    let fe_ = self.first_entrant();
                    let hp = self.ents[owner].current_hit_point();
                    let spc = self.get_battle_table_point(owner, SPC);
                    if self.feat_pow(s, i, FEAT_BLACK_SUN) == 4 {
                        if hp > 8 {
                            let dmg = (hp - 8).min(spc + 4);
                            self.damaged_event_nh(fe_, dmg);
                        }
                    } else if spc >= hp {
                        self.damaged_event_nh(fe_, hp - 1);
                    } else {
                        self.damaged_event_nh(fe_, spc);
                    }
                    let se = self.second_entrant();
                    let d = self.get_battle_table_point(owner, SPC) + self.feat_pow(s, i, FEAT_BLACK_SUN);
                    let dmg = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                    self.damaged_event(se, dmg);
                }
            }
            "use_girasole_feat_damage" => {
                if fe(self, FEAT_GIRASOLE) && self.duel.tmp_damage > 0 {
                    self.set_cv(s, i, "girasole_damage", (self.duel.tmp_damage).v());
                    self.duel.tmp_damage = Num::I(0);
                }
            }
            "use_girasole_feat_const_damage" => {
                if fe(self, FEAT_GIRASOLE) {
                    for p in [PASSIVE_ROCK_CRUSHER, PASSIVE_DAMAGE_MULTIPLIER] {
                        if self.pe(s, i, p) {
                            self.set_pe(s, i, p, false);
                        }
                    }
                    if let Some(d) = self.cv(s, i, "girasole_damage").as_num() {
                        if d > 0 {
                            let se = self.second_entrant();
                            let hps = self.get_hps(se, true);
                            if !hps.is_empty() {
                                self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                            } else {
                                let dmg = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                                self.damaged_event(se, dmg);
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_GIRASOLE, false);
                    self.set_cv(s, i, "girasole_damage", V::I(0));
                }
            }
            "finish_violetta_feat" => {
                if fe(self, FEAT_VIOLETTA) {
                    self.use_feat_event(s, i, FEAT_VIOLETTA);
                    self.set_fe(s, i, FEAT_VIOLETTA, false);
                    let mut buffs = vec![
                        (STATE_POISON, 1, 2),
                        (STATE_PARALYSIS, 1, 2),
                        (STATE_ATK_DOWN, 5, 2),
                        (STATE_DEF_DOWN, 5, 2),
                        (STATE_SEAL, 1, 1),
                        (STATE_STONE, 1, 2),
                        (STATE_BIND, 1, 2),
                        (STATE_DEAD_COUNT, 1, 5),
                    ];
                    let p = self.feat_pow(s, i, FEAT_VIOLETTA);
                    if p > 2 && self.cur_chara(foe).status[STATE_DEAD_COUNT][1] > 0 {
                        buffs.pop();
                    }
                    self.rng.shuffle(&mut buffs);
                    for _ in 0..p {
                        let (st, pw, t) = buffs.pop().expect("violetta buffs");
                        self.buff_foe(s, i, st, pw, t);
                    }
                }
            }
            "use_digitale_feat" => {
                if fe(self, FEAT_DIGITALE) {
                    let p = self.feat_pow(s, i, FEAT_DIGITALE);
                    self.ents[owner].tmp_power += if p == 9 { 7 } else { p };
                }
            }
            "use_digitale_feat_damage" => {
                if fe(self, FEAT_DIGITALE) {
                    let fc = self.ents[foe].current_chara_card_no;
                    let p = self.feat_pow(s, i, FEAT_DIGITALE);
                    for k in 0..self.charas[foe][fc.idx()].status.len() {
                        if k == STATE_TARGET {
                            continue;
                        }
                        let st = self.charas[foe][fc.idx()].status[k];
                        if st[1] > 0 {
                            let mut add = if p == 9 { 3 } else { 2 };
                            if k == STATE_BLESS && add + st[1] > 3 {
                                add = (3 - st[1]).to_i();
                            }
                            let buffed = self.set_state(foe, fc.idx(), k, st[0], st[1] + add);
                            if buffed {
                                let v = self.charas[foe][fc.idx()].status[k];
                                if self.charas[foe][fc.idx()].status_update {
                                    let args = vec![V::B(false), V::I(k as i64), v[0].v(), V::I(fc.raw()), V::I(add)];
                                    self.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", args);
                                } else {
                                    self.on_buff_event(s, i, false, fc.raw(), k, v[0], v[1]);
                                }
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_DIGITALE, false);
                }
            }
            "finish_rosmarino_feat" => {
                if fe(self, FEAT_ROSMARINO) {
                    self.set_fe(s, i, FEAT_ROSMARINO, false);
                    self.use_feat_event(s, i, FEAT_ROSMARINO);
                    let (a, b) = (self.first_entrant(), self.second_entrant());
                    let (ha, hb) = (self.ents[a].current_hit_point(), self.ents[b].current_hit_point());
                    let dmg = (ha - hb).abs();
                    if ha > hb {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_HP_EXCHANGE, a, dmg);
                        self.damaged_event_nh(a, d);
                        self.healed_event(b, dmg);
                    } else {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_HP_EXCHANGE, b, dmg);
                        self.damaged_event(b, d);
                        self.healed_event(a, dmg);
                    }
                }
            }
            "finish_hachiyou_feat" => {
                if fe(self, FEAT_HACHIYOU) {
                    self.use_feat_event(s, i, FEAT_HACHIYOU);
                    self.set_fe(s, i, FEAT_HACHIYOU, false);
                    let mhp: i64 = self.ents[owner].hit_points_max.iter().sum();
                    let p = self.feat_pow(s, i, FEAT_HACHIYOU);
                    let crit: Vec<i64> = if p != 4 { vec![20, 27, 34, 40] } else { vec![1, 20, 27, 34, 40] };
                    let mut upd = vec![];
                    if mhp >= crit[0] {
                        self.set_state(s, i, STATE_ATK_UP, p, p);
                        upd.push(STATE_ATK_UP);
                    }
                    if mhp >= crit[1] {
                        self.set_state(s, i, STATE_DEF_UP, p, p);
                        upd.push(STATE_DEF_UP);
                    }
                    if mhp >= crit[2] {
                        self.set_state(s, i, STATE_REGENE, 1, p);
                        upd.push(STATE_REGENE);
                    }
                    if mhp >= crit[3] {
                        self.set_state(s, i, STATE_ATK_UP, p + 2, p);
                        self.set_state(s, i, STATE_DEF_UP, p + 1, p);
                    }
                    if p == 4 && mhp >= crit[4] {
                        self.set_state(s, i, STATE_MOVE_UP, 1, p);
                        upd.push(STATE_MOVE_UP);
                    }
                    upd.sort();
                    let idx = self.ents[owner].current_chara_card_no;
                    for st in upd {
                        let v = self.charas[s][i].status[st];
                        self.on_buff_event(s, i, true, idx.raw(), st, v[0], v[1]);
                    }
                }
            }
            "finish_stone_care_feat" => {
                if fe(self, FEAT_STONE_CARE) {
                    self.set_fe(s, i, FEAT_STONE_CARE, false);
                    self.use_feat_event(s, i, FEAT_STONE_CARE);
                    let se = self.second_entrant();
                    let mut hps: Vec<(usize, Num)> = self.get_hps(se, true).into_iter().map(|k| (k, self.ents[se].hit_points[k])).collect();
                    if !hps.is_empty() {
                        hps.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
                        self.ev(Obj::Ent(se as u8), "party_healed_event", vec![V::I(hps[0].0 as i64), V::I(3)]);
                    }
                }
            }
            "use_dust_sword_feat_damage" => {
                if fe(self, FEAT_DUST_SWORD) {
                    if self.duel.tmp_damage > 1 {
                        let fe_ = self.first_entrant();
                        let cur = self.ents[owner].current_chara_card_no;
                        let d = (self.duel.tmp_damage / 2).to_i();
                        for k in 0..self.ents[fe_].hit_points.len() {
                            if !cur.is(k) && self.ents[owner].hit_points[k] > 0 {
                                self.ev(Obj::Ent(owner as u8), "party_healed_event", vec![V::I(k as i64), V::I(d)]);
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_DUST_SWORD, false);
                }
            }
            "use_illusion_feat" => {
                if fe(self, FEAT_ILLUSION) {
                    let mhp: i64 = self.ents[owner].hit_points_max.iter().sum();
                    self.ents[owner].tmp_power += mhp + self.feat_pow(s, i, FEAT_ILLUSION);
                }
            }
            "use_illusion_feat_damage" => {
                if fe(self, FEAT_ILLUSION) {
                    let fe_ = self.first_entrant();
                    let hps = self.get_hps(fe_, false);
                    if !hps.is_empty() {
                        self.attribute_party_damage(s, i, owner, hps, 99, ATTRIBUTE_DEATH, TARGET_TYPE_HP_MIN, 1, false);
                    }
                    self.set_fe(s, i, FEAT_ILLUSION, false);
                }
            }
            "finish_despair_shout_feat" => {
                if fe(self, FEAT_DESPAIR_SHOUT) {
                    self.use_feat_event(s, i, FEAT_DESPAIR_SHOUT);
                    self.set_fe(s, i, FEAT_DESPAIR_SHOUT, false);
                    let p = self.feat_pow(s, i, FEAT_DESPAIR_SHOUT);
                    for st in [STATE_ATK_DOWN, STATE_DEF_DOWN] {
                        let cur = self.cur_chara(foe).status[st];
                        let v = if cur[1] > 0 { cur[0] + p } else { Num::from(p)};
                        self.buff_foe(s, i, st, v, 3);
                    }
                }
            }
            "use_darkness_song_feat" => {
                if fe(self, FEAT_DARKNESS_SONG) {
                    let p = self.feat_pow(s, i, FEAT_DARKNESS_SONG);
                    self.ents[foe].tmp_power = Num::I((self.ents[foe].tmp_power / p).to_i());
                }
            }
            "finish_guard_spirit_feat" => {
                if fe(self, FEAT_GUARD_SPIRIT) {
                    self.use_feat_event(s, i, FEAT_GUARD_SPIRIT);
                    self.set_fe(s, i, FEAT_GUARD_SPIRIT, false);
                    let p = self.feat_pow(s, i, FEAT_GUARD_SPIRIT);
                    let cur = self.charas[s][i].status[STATE_DEF_UP];
                    let v = if cur[1] > 0 { cur[0] + p } else { Num::from(p)};
                    self.buff_self(s, i, STATE_DEF_UP, v, 3);
                }
            }
            "use_slaughter_organ_feat" => {
                if fe(self, FEAT_SLAUGHTER_ORGAN) {
                    self.ents[owner].tmp_power += self.ents[owner].tmp_power;
                }
            }
            "finish_slaughter_organ_feat" => {
                if fe(self, FEAT_SLAUGHTER_ORGAN) {
                    self.use_feat_event(s, i, FEAT_SLAUGHTER_ORGAN);
                    self.on_transform_sequence(s, i, true, 0);
                }
            }
            "finish_turn_slaughter_organ_feat" => {
                if fe(self, FEAT_SLAUGHTER_ORGAN) {
                    self.set_fe(s, i, FEAT_SLAUGHTER_ORGAN, false);
                    self.off_transform_sequence(s, i, true);
                }
            }
            "use_fools_hand_feat" => {
                if fe(self, FEAT_FOOLS_HAND) {
                    let n = self.ents[foe].hit_points.iter().filter(|h| **h > 0).count() as i64;
                    self.ents[owner].tmp_power += n * self.feat_pow(s, i, FEAT_FOOLS_HAND);
                }
            }
            "use_fools_hand_feat_damage" => {
                if fe(self, FEAT_FOOLS_HAND) {
                    if fe(self, FEAT_SLAUGHTER_ORGAN) {
                        let n = self.ents[foe].hit_points.iter().filter(|h| **h > 0).count() as i64;
                        self.damaged_event_nh(owner, n);
                    }
                    self.set_fe(s, i, FEAT_FOOLS_HAND, false);
                }
            }
            "finish_time_seed_feat" => {
                if fe(self, FEAT_TIME_SEED) {
                    self.set_fe(s, i, FEAT_TIME_SEED, false);
                    self.use_feat_event(s, i, FEAT_TIME_SEED);
                    let p = self.feat_pow(s, i, FEAT_TIME_SEED);
                    let mut h = (self.duel.turn / 2).min(p);
                    if fe(self, FEAT_SLAUGHTER_ORGAN) {
                        h /= 2;
                    }
                    if self.ents[owner].current_hit_point() > 0 {
                        let se = self.second_entrant();
                        self.healed_event(se, h);
                    }
                }
            }
            "use_irongate_of_fate_feat_damage" => {
                if fe(self, FEAT_IRONGATE_OF_FATE) {
                    let pairs = |w: &World, e: usize, skip: Option<usize>| {
                        let mut v: Vec<(usize, Num)> = (0..w.ents[e].hit_points.len())
                            .filter(|&k| Some(k) != skip && w.ents[e].hit_points[k] > 0)
                            .map(|k| (k, w.ents[e].hit_points[k]))
                            .collect();
                        v.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
                        v
                    };
                    let hps_f = pairs(self, owner, Some(self.ents[owner].current_chara_card_no.idx()));
                    let hps_s = pairs(self, foe, None);
                    if !hps_f.is_empty() && hps_f[0].1 <= hps_s.first().expect("irongate foe hps").1 {
                        self.attribute_party_damage(s, i, owner, vec![hps_f[0].0], 99, ATTRIBUTE_DEATH, TARGET_TYPE_SINGLE, 1, true);
                    } else if !hps_s.is_empty() {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_DEATH, foe, 0);
                        self.ev(Obj::Ent(foe as u8), "party_damaged_event", vec![V::I(hps_s[0].0 as i64), (d).v()]);
                    }
                    if fe(self, FEAT_SLAUGHTER_ORGAN) && self.ents[owner].current_hit_point() > 0 {
                        let p = self.feat_pow(s, i, FEAT_IRONGATE_OF_FATE);
                        self.healed_event(owner, p);
                    }
                    self.set_fe(s, i, FEAT_IRONGATE_OF_FATE, false);
                }
            }
            "use_gatherer_feat" => {
                if fe(self, FEAT_GATHERER) {
                    self.use_feat_event(s, i, FEAT_GATHERER);
                    let p = self.feat_pow(s, i, FEAT_GATHERER);
                    if self.ents[owner].current_hit_point() > 0 {
                        self.healed_event(owner, p);
                    }
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, p);
                    self.damaged_event(foe, d);
                }
            }
            "use_next_gatherer_feat" => {
                if fe(self, FEAT_GATHERER) {
                    let t = std::mem::take(&mut self.ents[owner].table);
                    self.set_cv(s, i, "gatherer_tmp_table", V::A(t.into_iter().map(V::Card).collect()));
                }
            }
            "finish_gatherer_feat" => {
                if fe(self, FEAT_GATHERER) {
                    let t = self.cv(s, i, "gatherer_tmp_table");
                    if t.truthy() {
                        self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![t]);
                    }
                    self.set_cv(s, i, "gatherer_tmp_table", V::Nil);
                    self.set_fe(s, i, FEAT_GATHERER, false);
                }
            }
            "finish_judge_feat" => {
                if fe(self, FEAT_JUDGE) {
                    self.use_feat_event(s, i, FEAT_JUDGE);
                    if self.ents[foe].tmp_power >= 10 {
                        // (foe.tmp_power*0.1).to_i
                        let tp = self.ents[foe].tmp_power.mul_f_to_i(0.1);
                        let d = self.attribute_damage(s, i, ATTRIBUTE_COUNTER, foe, tp);
                        self.damaged_event(foe, d);
                    }
                    self.set_fe(s, i, FEAT_JUDGE, false);
                }
            }
            "use_dream_feat" => {
                if fe(self, FEAT_DREAM) {
                    let n = self.ents[foe].table.len() as i64;
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_DREAM) * n;
                }
            }
            "use_dream_feat_damage" => {
                if fe(self, FEAT_DREAM) {
                    let n = self.ents[foe].cards.len() as i64;
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, n);
                    self.damaged_event(foe, d);
                    self.set_fe(s, i, FEAT_DREAM, false);
                }
            }
            "use_one_above_all_feat" => {
                if fe(self, FEAT_ONE_ABOVE_ALL) {
                    self.use_feat_event(s, i, FEAT_ONE_ABOVE_ALL);
                    for _ in 0..99 {
                        if let Some(&c) = self.ents[foe].cards.last() {
                            self.steal_deal(s, i, c);
                        }
                    }
                    let d = self.ents[owner].current_hit_point_max() / 2;
                    self.damaged_event_nh(owner, d);
                    self.set_fe(s, i, FEAT_ONE_ABOVE_ALL, false);
                }
            }
            "check_antiseptic_feat" => {
                self.ents[owner].reset_feat_on_cards(FEAT_ANTISEPTIC);
                if self.charas[s][i].special_status[SPECIAL_STATE_ANTISEPTIC][1] < 1 {
                    self.chara_check_feat(s, i, FEAT_ANTISEPTIC);
                }
                self.point_check(owner, POINT_CHECK_MOVE, false);
            }
            "use_antiseptic_feat" => {
                if fe(self, FEAT_ANTISEPTIC) && self.feat_pow(s, i, FEAT_ANTISEPTIC) > 0 {
                    let n = self.get_battle_table_point(owner, SPC);
                    self.set_cv(s, i, "antiseptic_sp_count", V::I(n));
                }
            }
            "finish_antiseptic_feat" => {
                if fe(self, FEAT_ANTISEPTIC) {
                    if self.feat_pow(s, i, FEAT_ANTISEPTIC) > 0 {
                        if self.cv(s, i, "antiseptic_sp_count").i() >= 2 {
                            self.set_special_state(s, i, SPECIAL_STATE_ANTISEPTIC, 1, 3);
                        }
                    } else {
                        self.set_special_state(s, i, SPECIAL_STATE_ANTISEPTIC, 1, 1);
                    }
                }
            }
            "finish_turn_antiseptic_feat" => {
                if fe(self, FEAT_ANTISEPTIC) {
                    self.use_feat_event(s, i, FEAT_ANTISEPTIC);
                    self.ev(Obj::Ent(owner as u8), "cured_event", vec![]);
                    for k in 0..self.ents[owner].hit_points.len() {
                        if self.ents[owner].hit_points[k] > 0 {
                            self.ev(Obj::Ent(owner as u8), "party_healed_event", vec![V::I(k as i64), V::I(1)]);
                        }
                    }
                }
            }
            "check_antiseptic_state_change" => {
                if fe(self, FEAT_ANTISEPTIC) {
                    self.on_feat_event(s, i, FEAT_ANTISEPTIC);
                } else {
                    self.charas[s][i].special_status[SPECIAL_STATE_ANTISEPTIC][1] = 0;
                }
            }
            "finish_antiseptic_state" => {
                if self.charas[s][i].using && self.charas[s][i].special_status[SPECIAL_STATE_ANTISEPTIC][1] > 0 {
                    if self.charas[s][i].status_update {
                        self.charas[s][i].special_status[SPECIAL_STATE_ANTISEPTIC][1] -= 1;
                    }
                    if self.charas[s][i].special_status[SPECIAL_STATE_ANTISEPTIC][1] > 0 {
                        self.set_fe(s, i, FEAT_ANTISEPTIC, true);
                        self.on_feat_event(s, i, FEAT_ANTISEPTIC);
                    }
                }
            }
            "finish_turn_silver_machine_feat" => {
                if fe(self, FEAT_SILVER_MACHINE) {
                    self.use_feat_event(s, i, FEAT_SILVER_MACHINE);
                    for k in 0..self.ents[foe].hit_points.len() {
                        let mut dmg = Num::I(self.rand(3));
                        let hp = self.ents[foe].hit_points[k];
                        if self.ents[foe].current_chara_card_no.is(k) && hp <= dmg {
                            dmg = hp - 1;
                        }
                        if dmg > 0 {
                            self.attribute_party_damage(s, i, foe, vec![k], dmg, ATTRIBUTE_CONSTANT, TARGET_TYPE_SINGLE, 1, false);
                        }
                    }
                    self.set_fe(s, i, FEAT_SILVER_MACHINE, false);
                }
            }
            "use_next_atom_heart_feat" => {
                if fe(self, FEAT_ATOM_HEART) {
                    self.use_feat_event(s, i, FEAT_ATOM_HEART);
                    self.off_transform_sequence(s, i, false);
                }
            }
            "finish_atom_heart_feat" => {
                if fe(self, FEAT_ATOM_HEART) {
                    let foe_pow_before = self.ents[foe].tmp_power;
                    let owner_pow_before = self.ents[owner].tmp_power;
                    let fc = self.ents[foe].current_chara_card_no;
                    self.reset_override_feats(foe, fc.idx());
                    for st in self.charas[foe][fc.idx()].special_status.iter_mut() {
                        st[1] = 0;
                    }
                    self.off_field_effect(s, i, false);
                    self.ents[foe].rakshasa = false;
                    self.ev(Obj::Ent(foe as u8), "sealed_event", vec![]);
                    self.point_check(foe, POINT_CHECK_BATTLE, false);
                    self.point_check(owner, POINT_CHECK_BATTLE, false);
                    if foe_pow_before != self.ents[foe].tmp_power {
                        self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                    }
                    if owner_pow_before != self.ents[owner].tmp_power {
                        self.ev(Obj::Ent(owner as u8), "point_rewrite_event", vec![]);
                    }
                }
            }
            "use_electric_surgery_feat_damage" => {
                if fe(self, FEAT_ELECTRIC_SURGERY) {
                    self.buff_self(s, i, STATE_PARALYSIS, 1, 3);
                    self.buff_foe(s, i, STATE_PARALYSIS, 1, 3);
                    self.set_fe(s, i, FEAT_ELECTRIC_SURGERY, false);
                }
            }
            "finish_used_acid_eater_feat" => {
                if fe(self, FEAT_ACID_EATER) {
                    self.set_cv(s, i, "acid_eater_used", V::B(true));
                }
            }
            "finish_acid_eater_feat" => {
                if self.cv(s, i, "acid_eater_used").truthy() {
                    self.ev(Obj::Ent(foe as u8), "sealed_event", vec![]);
                }
            }
            "finish_next_acid_eater_feat" => {
                if self.cv(s, i, "acid_eater_used").truthy() {
                    self.use_feat_event(s, i, FEAT_ACID_EATER);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-1)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-1)]);
                }
                self.set_fe(s, i, FEAT_ACID_EATER, false);
                self.set_cv(s, i, "acid_eater_used", V::B(false));
            }
            "use_dead_lock_feat_damage" => {
                if fe(self, FEAT_DEAD_LOCK) {
                    if !self.instant_kill_guard(foe) {
                        self.buff_foe(s, i, STATE_STOP, 1, 1);
                    }
                    self.set_fe(s, i, FEAT_DEAD_LOCK, false);
                }
            }
            "use_beggars_banquet_feat" => {
                if fe(self, FEAT_BEGGARS_BANQUET) {
                    let p = self.feat_pow(s, i, FEAT_BEGGARS_BANQUET);
                    if p != 50 {
                        self.set_fe(s, i, FEAT_BEGGARS_BANQUET, false);
                    }
                    self.use_feat_event(s, i, FEAT_BEGGARS_BANQUET);
                    let hps = self.get_hps(foe, false);
                    let d = if p == 50 { 5 } else { p };
                    if !hps.is_empty() {
                        self.attribute_party_damage(s, i, foe, hps, 1, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, d, false);
                    }
                }
            }
            "ex_beggars_banquet_tmp_feat" => {
                if fe(self, FEAT_BEGGARS_BANQUET) && self.feat_pow(s, i, FEAT_BEGGARS_BANQUET) == 50 {
                    let mut t = std::mem::take(&mut self.ents[owner].table);
                    // sort_by is a stable merge sort in Ruby 2.7; pop takes the last
                    t.sort_by_key(|&c| self.cards[c].get_value_max(None));
                    self.set_cv(s, i, "beggars_keep_card", t.pop().map_or(V::Nil, V::Card));
                }
            }
            "finish_ex_beggars_banquet_feat" => {
                if fe(self, FEAT_BEGGARS_BANQUET) && self.feat_pow(s, i, FEAT_BEGGARS_BANQUET) == 50 {
                    let k = self.cv(s, i, "beggars_keep_card");
                    if k.truthy() {
                        self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![V::A(vec![k])]);
                    }
                    self.set_cv(s, i, "beggars_keep_card", V::Nil);
                    self.set_fe(s, i, FEAT_BEGGARS_BANQUET, false);
                }
            }
            "finish_swan_song_feat" => {
                if fe(self, FEAT_SWAN_SONG) {
                    self.use_feat_event(s, i, FEAT_SWAN_SONG);
                    let hp = self.ents[owner].current_hit_point();
                    if hp >= self.feat_pow(s, i, FEAT_SWAN_SONG) {
                        self.damaged_event_nh(owner, hp - 1);
                        let d = self.attribute_damage(s, i, ATTRIBUTE_DYING, foe, 1);
                        self.damaged_event(foe, d);
                    }
                    self.set_fe(s, i, FEAT_SWAN_SONG, false);
                }
            }
            "use_idle_grave_feat" => {
                if fe(self, FEAT_IDLE_GRAVE) {
                    self.use_feat_event(s, i, FEAT_IDLE_GRAVE);
                    let mut tmp = self.ents[foe].cards.clone();
                    self.rng.shuffle(&mut tmp);
                    let before = self.ents[owner].cards.len();
                    let mut deal = 0;
                    if !self.ents[foe].cards.is_empty() {
                        for c in tmp {
                            if deal >= 2 {
                                break;
                            }
                            let has = |w: &World, t: i64| w.cards[c].u_type == t || w.cards[c].b_type == t;
                            let dist = self.ents[owner].distance;
                            if (dist == 1 && has(self, SWD)) || (dist > 1 && has(self, ARW)) {
                                self.steal_deal(s, i, c);
                                deal += 1;
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_IDLE_GRAVE, false);
                    if self.feat_pow(s, i, FEAT_IDLE_GRAVE) > 2 && (deal < 2 || before + 2 != self.ents[owner].cards.len()) {
                        return Some(V::Nil);
                    }
                    self.state_down_self(s, i, 1, 1);
                }
            }
            "use_sorrow_song_feat" => {
                if fe(self, FEAT_SORROW_SONG) && !self.foe_thirteen_eyes_on(s, i) {
                    self.ents[foe].tmp_power = Num::I((self.ents[foe].tmp_power / 2).to_i());
                    self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                }
            }
            "finish_sorrow_song_feat" => {
                if fe(self, FEAT_SORROW_SONG) {
                    self.use_feat_event(s, i, FEAT_SORROW_SONG);
                    let p = self.feat_pow(s, i, FEAT_SORROW_SONG);
                    if p == 0 {
                        return Some(V::Nil);
                    }
                    self.set_fe(s, i, FEAT_SORROW_SONG, false);
                    self.state_down_self(s, i, p, p);
                }
            }
            "finish_ex_sorrow_song_feat" => {
                if fe(self, FEAT_SORROW_SONG) {
                    self.set_fe(s, i, FEAT_SORROW_SONG, false);
                    if self.feat_pow(s, i, FEAT_SORROW_SONG) == 0 && self.duel.tmp_damage <= 0 {
                        self.state_down_self(s, i, 1, 1);
                    }
                }
            }
            "use_red_wheel_feat_damage" => {
                if fe(self, FEAT_RED_WHEEL) {
                    let se = self.second_entrant();
                    let hps = self.get_hps(se, false);
                    let d = (self.ents[owner].tmp_power / 10).to_i();
                    self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_HP_MIN, 1, false);
                    self.state_down_self(s, i, 1, 1);
                    self.set_fe(s, i, FEAT_RED_WHEEL, false);
                }
            }
            "finish_red_pomegranate_feat" => {
                if fe(self, FEAT_RED_POMEGRANATE) {
                    self.set_fe(s, i, FEAT_RED_POMEGRANATE, false);
                    self.use_feat_event(s, i, FEAT_RED_POMEGRANATE);
                    self.ev(Obj::Ent(owner as u8), "cured_event", vec![]);
                    let mut no = self.rand(13) as usize;
                    self.red_pomegranate_effect(s, i, no);
                    if no < 3 && self.instant_kill_guard(foe) {
                        no += 13;
                    }
                    let msgs = [
                        Some("RED_POMEGRANATE_RANDOM_HP_1"),
                        Some("RED_POMEGRANATE_RANDOM_HP_5"),
                        Some("RED_POMEGRANATE_RANDOM_HP_MAX"),
                        Some("RED_POMEGRANATE_RANDOME_HAND_0"),
                        Some("RED_POMEGRANATE_RANDOME_HAND_8"),
                        Some("RED_POMEGRANATE_RANDOME_HAND_15"),
                        None,
                        Some("RED_POMEGRANATE_RANDOME_DAMEGE_ALL_1"),
                        Some("RED_POMEGRANATE_RANDOME_DAMEGE_ALL_3"),
                        Some("RED_POMEGRANATE_RANDOME_DAMEGE_ALL_5"),
                        Some("RED_POMEGRANATE_RANDOME_HEAL_ALL_1"),
                        Some("RED_POMEGRANATE_RANDOME_HEAL_ALL_3"),
                        Some("RED_POMEGRANATE_RANDOME_HEAL_ALL_5"),
                        Some("RED_POMEGRANATE_RANDOM_BOSS_HP_1"),
                        Some("RED_POMEGRANATE_RANDOM_BOSS_HP_5"),
                        Some("RED_POMEGRANATE_RANDOM_BOSS_HP_MAX"),
                    ];
                    if let Some(m) = msgs[no] {
                        self.ev(Obj::Ent(owner as u8), "special_message_event", vec![V::S(m.into())]);
                    }
                }
            }
            "finish_clock_works_feat" => {
                if fe(self, FEAT_CLOCK_WORKS) {
                    self.use_feat_event(s, i, FEAT_CLOCK_WORKS);
                    self.set_fe(s, i, FEAT_CLOCK_WORKS, false);
                    let p = self.feat_pow(s, i, FEAT_CLOCK_WORKS);
                    let num = if p == 1 { self.get_battle_table_point(owner, SPC) } else { p }.min(2);
                    let cards = self.ev(Obj::EvDeck(owner as u8), "draw_cards_event", vec![V::I(num)]);
                    for c in cards.arr() {
                        self.ev(Obj::Ent(owner as u8), "dealed_event", vec![c.clone()]);
                    }
                    self.ev(Obj::Ent(owner as u8), "special_event_card_dealed_event", vec![cards]);
                    let t = self.duel.turn + num;
                    self.duel_set_turn(t);
                }
            }
            "use_ex_time_hunt_feat" => {
                if fe(self, FEAT_TIME_HUNT) && self.feat_pow(s, i, FEAT_TIME_HUNT) == 5 {
                    self.ents[owner].tmp_power += 5;
                }
            }
            "use_time_hunt_feat" => {
                if fe(self, FEAT_TIME_HUNT) && !self.foe_thirteen_eyes_on(s, i) {
                    self.ents[foe].tmp_power = (self.ents[foe].tmp_power - self.duel.turn).max(0);
                    self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                }
            }
            "use_time_bomb_feat" => {
                if fe(self, FEAT_TIME_BOMB) {
                    let p = self.feat_pow(s, i, FEAT_TIME_BOMB);
                    let prime = [2, 3, 5, 7, 11, 13, 17].contains(&self.duel.turn);
                    self.ents[owner].tmp_power += if p == 11 && !prime { 7 } else { p };
                }
            }
            "finish_time_bomb_feat" => {
                if fe(self, FEAT_TIME_BOMB) {
                    self.set_fe(s, i, FEAT_TIME_BOMB, false);
                    self.use_feat_event(s, i, FEAT_TIME_BOMB);
                    if [2, 3, 5, 7, 11, 13, 17].contains(&self.duel.turn) {
                        let d = if self.feat_pow(s, i, FEAT_TIME_BOMB) > 7 { 4 } else { 3 };
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                        self.damaged_event(foe, d);
                    }
                }
            }
            "finish_in_the_evening_feat" => {
                if fe(self, FEAT_IN_THE_EVENING) {
                    self.use_feat_event(s, i, FEAT_IN_THE_EVENING);
                    self.set_fe(s, i, FEAT_IN_THE_EVENING, false);
                    for k in 0..self.charas[owner].len() {
                        let r = self.charas[owner][k].row.rarity;
                        if self.ents[owner].hit_points[k] > 0 && r > 5 {
                            self.ev(Obj::Ent(owner as u8), "party_healed_event", vec![V::I(k as i64), V::I((r - 4) / 2)]);
                        }
                    }
                }
            }
            "use_final_waltz_feat" => {
                if fe(self, FEAT_FINAL_WALTZ) {
                    self.ents[owner].tmp_power += 5;
                }
            }
            "use_final_waltz_feat_damage" => {
                if fe(self, FEAT_FINAL_WALTZ) {
                    let fc = self.ents[foe].current_chara_card_no;
                    let dc = self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT];
                    let upd = |w: &mut World, n: i64| {
                        for _ in 0..n {
                            let v = w.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][0];
                            w.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", vec![V::B(false), V::I(STATE_DEAD_COUNT as i64), v.v()]);
                        }
                    };
                    if dc[1] > 0 {
                        if dc[1] <= 3 {
                            if self.charas[s][i].status_update {
                                let v = self.charas[s][i].status[STATE_DEAD_COUNT][0];
                                let args = vec![V::B(false), V::I(fc.raw()), V::I(STATE_DEAD_COUNT as i64), v.v()];
                                self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", args);
                                self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][1] = Num::from(0);
                            } else {
                                upd(self, (dc[1]).to_i());
                                self.on_buff_event(s, i, false, fc.raw(), STATE_DEAD_COUNT, dc[0], 0);
                            }
                            let d = self.attribute_damage(s, i, ATTRIBUTE_DEATH, foe, 0);
                            self.damaged_event(foe, d);
                        } else {
                            upd(self, 3);
                            self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][1] -= 3;
                            if !self.charas[s][i].status_update {
                                self.buff_foe(s, i, STATE_DEAD_COUNT, 1, 3);
                            }
                        }
                    } else {
                        let p = self.feat_pow(s, i, FEAT_FINAL_WALTZ);
                        self.buff_foe(s, i, STATE_DEAD_COUNT, 1, p);
                    }
                    self.set_fe(s, i, FEAT_FINAL_WALTZ, false);
                }
            }
            "use_desperate_sonata_feat" => {
                if fe(self, FEAT_DESPERATE_SONATA) {
                    self.ents[owner].tmp_power += 1;
                }
            }
            "finish_desperate_sonata_feat" => {
                if fe(self, FEAT_DESPERATE_SONATA) {
                    if self.ents[foe].get_direction() == Some(DIRECTION_STAY) {
                        let t = if self.feat_pow(s, i, FEAT_DESPERATE_SONATA) == 2 { 5 } else { 3 };
                        self.buff_foe(s, i, STATE_SEAL, 1, t);
                    }
                    self.use_feat_event(s, i, FEAT_DESPERATE_SONATA);
                }
            }
            "finish_gladiator_march_feat" => {
                if fe(self, FEAT_GLADIATOR_MARCH) {
                    self.set_fe(s, i, FEAT_GLADIATOR_MARCH, false);
                    self.use_feat_event(s, i, FEAT_GLADIATOR_MARCH);
                    let heal = (self.duel.turn - 1).div_euclid(6) + 1;
                    for (e, h) in [(owner, heal), (foe, 1)] {
                        for k in 0..self.ents[e].hit_points.len() {
                            if self.ents[e].hit_points[k] > 0 {
                                self.ev(Obj::Ent(e as u8), "party_healed_event", vec![V::I(k as i64), V::I(h)]);
                            }
                        }
                    }
                }
            }
            "use_requiem_of_revenge_feat" => {
                if fe(self, FEAT_REQUIEM_OF_REVENGE) {
                    self.ents[owner].tmp_power += 5;
                }
            }
            "finish_requiem_of_revenge_feat" => {
                if fe(self, FEAT_REQUIEM_OF_REVENGE) {
                    self.set_fe(s, i, FEAT_REQUIEM_OF_REVENGE, false);
                    self.use_feat_event(s, i, FEAT_REQUIEM_OF_REVENGE);
                    if self.duel.turn == super::duel::BATTLE_TIMEOUT_TURN {
                        let hps = self.get_hps(foe, false);
                        let p = self.feat_pow(s, i, FEAT_REQUIEM_OF_REVENGE);
                        self.attribute_party_damage(s, i, foe, hps, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                    }
                }
            }
            "use_ex_delicious_milk_feat" => {
                if fe(self, FEAT_DELICIOUS_MILK) && self.feat_pow(s, i, FEAT_DELICIOUS_MILK) > 10 {
                    self.ents[owner].tmp_power += 4;
                }
            }
            "finish_change_delicious_milk_feat" => {
                if fe(self, FEAT_DELICIOUS_MILK)
                    && self.ents[owner].hit_points.iter().filter(|h| **h > 0).count() <= 1
                    && self.ents[owner].direction == DIRECTION_CHARA_CHANGE
                {
                    self.ent_func(owner, "set_direction", vec![V::I(DIRECTION_STAY)]);
                }
            }
            "finish_delicious_milk_feat" => {
                if fe(self, FEAT_DELICIOUS_MILK) {
                    self.use_feat_event(s, i, FEAT_DELICIOUS_MILK);
                    self.on_transform_sequence(s, i, true, 0);
                    let hps = self.get_hps(owner, true);
                    self.attribute_party_damage(s, i, owner, hps, 1, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, true);
                }
            }
            "finish_turn_delicious_milk_feat" => {
                if fe(self, FEAT_DELICIOUS_MILK) {
                    self.set_fe(s, i, FEAT_DELICIOUS_MILK, false);
                    self.off_transform_sequence(s, i, true);
                }
            }
            "finish_easy_injection_feat" => {
                if fe(self, FEAT_EASY_INJECTION) {
                    self.set_fe(s, i, FEAT_EASY_INJECTION, false);
                    self.use_feat_event(s, i, FEAT_EASY_INJECTION);
                    let se = self.second_entrant();
                    let mut hps: Vec<(usize, Num)> = self.get_hps(se, true).into_iter().map(|k| (k, self.ents[se].hit_points[k])).collect();
                    if !hps.is_empty() {
                        if hps.len() == 2 && hps[0].1 == hps[1].1 {
                            self.rng.shuffle(&mut hps);
                        }
                        hps.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
                        let (k, h) = hps[0];
                        let ohp = self.ents[owner].current_hit_point();
                        if h < ohp {
                            self.ev(Obj::Ent(se as u8), "party_healed_event", vec![V::I(k as i64), (ohp - h).v()]);
                        } else if h > ohp {
                            self.ev(Obj::Ent(se as u8), "party_damaged_event", vec![V::I(k as i64), (h - ohp).v()]);
                        }
                    }
                }
            }
            "use_blood_collecting_feat" => {
                if fe(self, FEAT_BLOOD_COLLECTING) {
                    let p = self.feat_pow(s, i, FEAT_BLOOD_COLLECTING) * self.get_battle_table_point(owner, SPC);
                    self.ents[owner].tmp_power += p;
                }
            }
            "finish_blood_collecting_feat" => {
                if fe(self, FEAT_BLOOD_COLLECTING) {
                    self.set_fe(s, i, FEAT_BLOOD_COLLECTING, false);
                    self.use_feat_event(s, i, FEAT_BLOOD_COLLECTING);
                    let mut hps: Vec<(usize, Num)> = self.get_hps(owner, true).into_iter().map(|k| (k, self.ents[owner].hit_points[k])).collect();
                    let d = self.get_battle_table_point(owner, SPC);
                    if !hps.is_empty() {
                        if hps.len() == 2 && hps[0].1 == hps[1].1 {
                            self.rng.shuffle(&mut hps);
                        }
                        hps.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
                        self.attribute_party_damage(s, i, owner, vec![hps[0].0], d, ATTRIBUTE_CONSTANT, TARGET_TYPE_SINGLE, 1, true);
                    } else {
                        self.damaged_event_nh(owner, d);
                    }
                    if self.ents[owner].current_hit_point() <= 0 {
                        self.ev(Obj::Ent(foe as u8), "sealed_event", vec![]);
                    }
                }
            }
            "finish_secret_medicine_feat" => {
                if fe(self, FEAT_SECRET_MEDICINE) {
                    self.set_fe(s, i, FEAT_SECRET_MEDICINE, false);
                    self.use_feat_event(s, i, FEAT_SECRET_MEDICINE);
                    let se = self.second_entrant();
                    let p = self.feat_pow(s, i, FEAT_SECRET_MEDICINE);
                    for k in self.get_hps(se, true) {
                        self.ev(Obj::Ent(se as u8), "party_healed_event", vec![V::I(k as i64), V::I(p)]);
                    }
                    if fe(self, FEAT_DELICIOUS_MILK) {
                        { let v = self.ents[owner].cards_max + 1; self.set_cards_max(owner, v); }
                    }
                    self.damaged_event_nh(owner, 99);
                    if self.ents[owner].current_hit_point() <= 0 {
                        self.ev(Obj::Ent(foe as u8), "sealed_event", vec![]);
                    }
                }
            }
            "finish_ice_gate_feat" | "finish_fire_gate_feat" => {
                let (no, odd) = if f == "finish_ice_gate_feat" { (FEAT_ICE_GATE, 1) } else { (FEAT_FIRE_GATE, 0) };
                if fe(self, no) {
                    self.set_fe(s, i, no, false);
                    self.use_feat_event(s, i, no);
                    if self.cur_chara(foe).row.level.rem_euclid(2) == odd && self.duel.turn.rem_euclid(2) == odd {
                        let p = self.feat_pow(s, i, no);
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, p);
                        self.damaged_event(foe, d);
                    }
                }
            }
            "finish_break_gate_feat" => {
                if fe(self, FEAT_BREAK_GATE) {
                    self.set_fe(s, i, FEAT_BREAK_GATE, false);
                    self.use_feat_event(s, i, FEAT_BREAK_GATE);
                    let mp = self.rand(4) - 2;
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(mp)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(mp)]);
                    if self.duel.turn % 5 == 0 {
                        let p = self.feat_pow(s, i, FEAT_BREAK_GATE);
                        self.damaged_event_nh(owner, p);
                    }
                }
            }
            "use_shout_of_gate_feat_damage" => {
                if fe(self, FEAT_SHOUT_OF_GATE) {
                    if self.duel.tmp_damage <= 0 {
                        let hps = self.get_hps(foe, false);
                        let p = self.feat_pow(s, i, FEAT_SHOUT_OF_GATE);
                        self.attribute_party_damage(s, i, foe, hps, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                    }
                    self.set_fe(s, i, FEAT_SHOUT_OF_GATE, false);
                }
            }
            "use_ferreous_anger_feat_damage" => {
                if fe(self, FEAT_FERREOUS_ANGER) {
                    self.use_feat_event(s, i, FEAT_FERREOUS_ANGER);
                    let st = self.charas[s][i].status[STATE_STICK];
                    if st[1] > 0 {
                        if st[0] == 1 {
                            self.ev(Obj::Ent(foe as u8), "cured_event", vec![]);
                        } else if self.feat_pow(s, i, FEAT_FERREOUS_ANGER) == 10 && st[0] == 2 {
                            let idx = self.ents[owner].current_chara_card_no;
                            for k in 0..self.charas[s][i].status.len() {
                                let v = self.charas[s][i].status[k];
                                if v[1] > 0 && k != STATE_STICK && k != STATE_CONTROL {
                                    self.charas[s][i].status[k][1] = Num::from(0);
                                    let args = vec![V::B(true), V::I(idx.raw()), V::I(k as i64), v[0].v()];
                                    self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", args);
                                }
                            }
                        }
                        self.flip_stick(s, i);
                    }
                    self.set_fe(s, i, FEAT_FERREOUS_ANGER, false);
                }
            }
            "use_name_of_charity_feat" => {
                if fe(self, FEAT_NAME_OF_CHARITY) {
                    self.use_feat_event(s, i, FEAT_NAME_OF_CHARITY);
                    let fc = self.cur_chara(foe);
                    if [1, 6, 7, 11].contains(&fc.row.kind) || fc.special_status[SPECIAL_STATE_CAT][1] > 0 {
                        let p = self.feat_pow(s, i, FEAT_NAME_OF_CHARITY);
                        self.buff_foe(s, i, STATE_SEAL, 1, p);
                    }
                    if self.charas[s][i].status[STATE_STICK][1] > 0 {
                        self.flip_stick(s, i);
                    } else {
                        let v = 1 + self.rand(2);
                        self.buff_self(s, i, STATE_STICK, v, 1);
                    }
                    self.set_fe(s, i, FEAT_NAME_OF_CHARITY, false);
                }
            }
            "use_good_will_feat" => {
                if fe(self, FEAT_GOOD_WILL) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_GOOD_WILL) + 1;
                }
            }
            "finish_good_will_feat" => {
                if fe(self, FEAT_GOOD_WILL) {
                    self.set_fe(s, i, FEAT_GOOD_WILL, false);
                    self.use_feat_event(s, i, FEAT_GOOD_WILL);
                    if self.charas[s][i].status[STATE_STICK][1] > 0 {
                        if self.charas[s][i].status[STATE_STICK][0] == 2 {
                            let p = self.feat_pow(s, i, FEAT_GOOD_WILL);
                            self.healed_event(owner, p);
                        }
                        self.flip_stick(s, i);
                    }
                }
            }
            "use_great_vengeance_feat_damage" => {
                if fe(self, FEAT_GREAT_VENGEANCE) {
                    self.use_feat_event(s, i, FEAT_GREAT_VENGEANCE);
                    self.set_cv(s, i, "great_vengence_const_damage", V::I(0));
                    let st = self.charas[s][i].status[STATE_STICK];
                    if st[1] > 0 {
                        if st[0] == 1 && self.duel.tmp_damage > 0 {
                            self.set_cv(s, i, "great_vengence_const_damage", (self.duel.tmp_damage).v());
                        }
                        self.flip_stick(s, i);
                    }
                }
            }
            "use_great_vengeance_feat_const_damage" => {
                if fe(self, FEAT_GREAT_VENGEANCE) {
                    if let Some(d) = self.cv(s, i, "great_vengence_const_damage").as_num() {
                        if d > 0 {
                            let hps = self.get_hps(foe, false);
                            self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                        }
                    }
                    self.set_fe(s, i, FEAT_GREAT_VENGEANCE, false);
                    self.set_cv(s, i, "great_vengence_const_damage", V::I(0));
                }
            }
            "finish_innocent_soul_feat" => {
                if fe(self, FEAT_INNOCENT_SOUL) {
                    self.use_feat_event(s, i, FEAT_INNOCENT_SOUL);
                    self.set_fe(s, i, FEAT_INNOCENT_SOUL, false);
                    let p = self.feat_pow(s, i, FEAT_INNOCENT_SOUL);
                    self.special_deal(owner, p);
                    let d = if p > 4 { 3 } else { p - 1 };
                    self.damaged_event_nh(owner, d);
                }
            }
            "finish_infallible_deed_feat" => {
                // `Entrant#move_point` is `tmp_power` (the @move_point ivar is the distance change).
                if fe(self, FEAT_INFALLIBLE_DEED) && self.ents[owner].tmp_power > self.ents[foe].tmp_power {
                    self.ent_func(foe, "set_direction", vec![V::I(DIRECTION_CHARA_CHANGE)]);
                }
            }
            "finish_chara_change_infallible_deed_feat" => {
                self.ents[foe].chara_change_index = None;
                self.ents[foe].chara_change_force = false;
            }
            "finish_change_infallible_deed_feat" => {
                if fe(self, FEAT_INFALLIBLE_DEED) && self.ents[owner].tmp_power > self.ents[foe].tmp_power {
                    let mut hps: Vec<(usize, Num)> = self.get_hps(foe, false).into_iter().map(|k| (k, self.ents[foe].hit_points[k])).collect();
                    hps.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
                    self.ents[foe].chara_change_index = Some(hps.first().expect("infallible deed hps").0 as i64);
                    self.ents[foe].chara_change_force = true;
                }
                self.set_fe(s, i, FEAT_INFALLIBLE_DEED, false);
            }
            "use_idle_fate_feat_damage" => {
                if fe(self, FEAT_IDLE_FATE) {
                    if self.duel.tmp_damage >= self.ents[foe].current_hit_point() {
                        { let v = self.ents[foe].cards_max - 1; self.set_cards_max(foe, v); }
                    }
                    self.set_fe(s, i, FEAT_IDLE_FATE, false);
                }
            }
            "use_regrettable_judgment_feat_damage" => {
                if fe(self, FEAT_REGRETTABLE_JUDGMENT) && self.duel.tmp_damage >= self.ents[owner].current_hit_point() {
                    let fe_ = self.first_entrant();
                    let d = self.attribute_damage(s, i, ATTRIBUTE_DEATH, fe_, 0);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_SPECIAL_COUNTER, fe_, d);
                    self.damaged_event(fe_, d);
                }
                self.set_fe(s, i, FEAT_REGRETTABLE_JUDGMENT, false);
            }
            "use_sin_wriggle_feat_damage" => {
                if fe(self, FEAT_SIN_WRIGGLE) {
                    if self.duel.tmp_damage > 0 {
                        let d = self.duel.tmp_damage;
                        self.replace_event_cards(Obj::EvDeck(foe as u8), USELESS_EVENT_CARD_ID, d, false);
                    }
                    self.set_fe(s, i, FEAT_SIN_WRIGGLE, false);
                }
            }
            "use_idle_groan_feat_damage" => {
                if fe(self, FEAT_IDLE_GROAN) {
                    let power = if self.feat_pow(s, i, FEAT_IDLE_GROAN) == 10 { 7 } else { 5 };
                    let st = if self.deck.deck_cards.len() % 2 == 1 { STATE_ATK_DOWN } else { STATE_DEF_DOWN };
                    self.buff_foe(s, i, st, power, 3);
                    self.set_fe(s, i, FEAT_IDLE_GROAN, false);
                }
            }
            "finish_contamination_sorrow_feat" => {
                if fe(self, FEAT_CONTAMINATION_SORROW) {
                    self.set_fe(s, i, FEAT_CONTAMINATION_SORROW, false);
                    self.use_feat_event(s, i, FEAT_CONTAMINATION_SORROW);
                    let (no, nf) = (self.ents[owner].cards.len() as i64, self.ents[foe].cards.len() as i64);
                    let num = ((no - nf).abs() + 1) / 2;
                    let before = self.ents[foe].cards.len();
                    // steal_deal(from.cards[rand(size)]) by `by`'s current chara card
                    // (an empty hand gives rand(0) and steal_deal(nil): no-op)
                    let steal = |w: &mut World, by: usize, from: usize| {
                        let r = w.rand(w.ents[from].cards.len() as i64) as usize;
                        if let Some(&c) = w.ents[from].cards.get(r) {
                            let bc = w.ents[by].current_chara_card_no;
                            w.steal_deal(by, bc.idx(), c);
                        }
                    };
                    if no < nf {
                        for _ in 0..num {
                            steal(self, owner, foe);
                        }
                    } else if no > nf {
                        for _ in 0..num {
                            steal(self, foe, owner);
                        }
                    }
                    if before != self.ents[foe].cards.len() {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, num);
                        self.damaged_event(foe, d);
                    }
                }
            }
            "finish_failure_groan_feat" => {
                if fe(self, FEAT_FAILURE_GROAN) {
                    self.set_fe(s, i, FEAT_FAILURE_GROAN, false);
                    self.use_feat_event(s, i, FEAT_FAILURE_GROAN);
                    let dmg = self.feat_pow(s, i, FEAT_FAILURE_GROAN) - self.deck.deck_cards.len() as i64;
                    if dmg > 0 {
                        let se = self.second_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                        self.damaged_event(se, d);
                    }
                }
            }
            "finish_cathedral_feat" => {
                if fe(self, FEAT_CATHEDRAL) {
                    self.set_fe(s, i, FEAT_CATHEDRAL, false);
                    self.use_feat_event(s, i, FEAT_CATHEDRAL);
                    let (d, atk) = (self.duel.tmp_damage, self.duel.tmp_dice_heads_atk);
                    let dice = self.duel_func("battle_result", vec![]);
                    self.ev(Obj::Ent(foe as u8), "dice_roll_event", vec![dice]);
                    if self.duel.tmp_damage > d {
                        self.duel.tmp_damage = d;
                        self.duel.tmp_dice_heads_atk = atk;
                    }
                }
            }
            "use_winter_dream_feat_damage" => {
                if fe(self, FEAT_WINTER_DREAM) {
                    let n = if self.feat_pow(s, i, FEAT_WINTER_DREAM) == 10 { 3 } else { 2 };
                    self.replace_event_cards(Obj::EvDeck(owner as u8), S5A5_EVENT_CARD_ID, n, false);
                    self.set_fe(s, i, FEAT_WINTER_DREAM, false);
                }
            }
            "finish_tender_night_feat" => {
                if fe(self, FEAT_TENDER_NIGHT) {
                    self.use_feat_event(s, i, FEAT_TENDER_NIGHT);
                    self.set_fe(s, i, FEAT_TENDER_NIGHT, false);
                    let n = if self.feat_pow(s, i, FEAT_TENDER_NIGHT) == 2 { 3 } else { 1 };
                    self.replace_event_cards(Obj::EvDeck(owner as u8), HP5_EVENT_CARD_ID, n, false);
                    self.healed_event(owner, 1);
                }
            }
            "finish_fortunate_reason_feat" => {
                if fe(self, FEAT_FORTUNATE_REASON) {
                    self.use_feat_event(s, i, FEAT_FORTUNATE_REASON);
                    self.set_fe(s, i, FEAT_FORTUNATE_REASON, false);
                    let n = self.feat_pow(s, i, FEAT_FORTUNATE_REASON);
                    self.replace_event_cards(Obj::EvDeck(owner as u8), CHANCE5_EVENT_CARD_ID, n, false);
                    if self.ents[owner].cards_max > 1 {
                        { let v = self.ents[owner].cards_max - 1; self.set_cards_max(owner, v); }
                    }
                }
            }
            "finish_rud_num_feat" => {
                if fe(self, FEAT_RUD_NUM) {
                    self.set_fe(s, i, FEAT_RUD_NUM, false);
                    self.use_feat_event(s, i, FEAT_RUD_NUM);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(2)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(2)]);
                }
            }
            "use_von_num_feat_damage" => {
                if fe(self, FEAT_VON_NUM) {
                    let line = if self.feat_pow(s, i, FEAT_VON_NUM) == 6 { 8 } else { 10 };
                    if self.duel.tmp_damage >= line {
                        let td = self.duel.tmp_damage;
                        let d = self.attribute_damage(s, i, ATTRIBUTE_REFLECTION, foe, td);
                        self.damaged_event(foe, d);
                        self.duel.tmp_damage = Num::I(0);
                    }
                    self.set_fe(s, i, FEAT_VON_NUM, false);
                }
            }
            "finish_chr_num_feat" => {
                if fe(self, FEAT_CHR_NUM) {
                    self.set_fe(s, i, FEAT_CHR_NUM, false);
                    let sets = [(STATE_ATK_UP, STATE_ATK_DOWN, 3), (STATE_DEF_UP, STATE_DEF_DOWN, 3), (STATE_MOVE_UP, STATE_MOVE_DOWN, 1)];
                    let ds = sets[self.rand(3) as usize];
                    self.use_feat_event(s, i, FEAT_CHR_NUM);
                    self.buff_self(s, i, ds.0, ds.2, 5);
                    self.buff_foe(s, i, ds.1, ds.2, 5);
                }
            }
            "finish_wil_num_feat" => {
                if fe(self, FEAT_WIL_NUM) {
                    self.set_fe(s, i, FEAT_WIL_NUM, false);
                    self.use_feat_event(s, i, FEAT_WIL_NUM);
                    let se = self.second_entrant();
                    let p = self.feat_pow(s, i, FEAT_WIL_NUM);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, p);
                    self.damaged_event(se, d);
                    for st in POWER_UP_STATE_SET {
                        let t = self.charas[s][i].status[st][1];
                        if t > 0 {
                            self.buff_self(s, i, st, 9, t);
                        }
                        let t = self.cur_chara(foe).status[st][1];
                        if t > 0 {
                            self.buff_foe(s, i, st, 9, (t).to_i());
                        }
                    }
                }
            }
            "use_precision_fire_feat" => {
                if fe(self, FEAT_PRECISION_FIRE) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_PRECISION_FIRE);
                    let m = self.ents[owner].table.clone().into_iter().map(|c| self.cards[c].battle_point(ARW)).fold(0, i64::max);
                    self.set_cv(s, i, "precision_fire_arrow_const", V::I(m));
                }
            }
            "use_precision_fire_feat_damage" => {
                if fe(self, FEAT_PRECISION_FIRE) {
                    self.set_fe(s, i, FEAT_PRECISION_FIRE, false);
                    // `foe.distance == 3 && @precision_fire_arrow_const > 2` reads the constant only at distance 3.
                    if self.ents[foe].distance == 3 && self.cv(s, i, "precision_fire_arrow_const").i() > 2 {
                        let c = self.cv(s, i, "precision_fire_arrow_const").i();
                        let se = self.second_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, c - 2);
                        self.damaged_event(se, d);
                    }
                }
            }
            "use_purple_lightning_feat_damage" => {
                if fe(self, FEAT_PURPLE_LIGHTNING) {
                    let td = self.duel.tmp_damage;
                    if td > 0 {
                        let cnt = self.ents[foe].cards.len() as i64;
                        let mut aca = self.ents[foe].cards.clone();
                        self.rng.shuffle(&mut aca);
                        // duel.tmp_damage.times { ... }
                        for a in 0..td.times().max(0) as usize {
                            if let Some(&c) = aca.get(a) {
                                self.chara_discard(s, i, foe, c);
                            }
                        }
                        let mut deal = td;
                        if ![1, 6, 7].contains(&self.cur_chara(foe).row.kind) && td > cnt {
                            deal = Num::I(cnt);
                        }
                        self.special_deal(owner, deal);
                    }
                    self.set_fe(s, i, FEAT_PURPLE_LIGHTNING, false);
                }
            }
            "finish_mortal_style_feat" => {
                if fe(self, FEAT_MORTAL_STYLE) {
                    self.use_feat_event(s, i, FEAT_MORTAL_STYLE);
                    self.set_fe(s, i, FEAT_MORTAL_STYLE, false);
                    let r = self.rand(2) + 1;
                    let p = self.feat_pow(s, i, FEAT_MORTAL_STYLE);
                    let idx = self.ents[owner].current_chara_card_no;
                    for up in [STATE_ATK_UP, STATE_DEF_UP] {
                        let st = self.charas[s][i].status[up];
                        self.charas[s][i].status[up][0] = if st[1] > 0 { st[0] + r } else { Num::from(p)};
                    }
                    for (up, down, check_buffed) in [(STATE_ATK_UP, STATE_ATK_DOWN, false), (STATE_DEF_UP, STATE_DEF_DOWN, true)] {
                        let u = self.charas[s][i].status[up][0];
                        let dn = self.charas[s][i].status[down];
                        if u > 9 && dn[1] > 0 {
                            let rem = u - 9;
                            if rem >= dn[0] {
                                self.charas[s][i].status[down][1] = Num::from(0);
                                let args = vec![V::B(true), V::I(idx.raw()), V::I(down as i64), dn[0].v()];
                                self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", args);
                            } else {
                                let buffed = self.set_state(s, i, down, dn[0] - rem, dn[1]);
                                if buffed || !check_buffed {
                                    let v = self.charas[s][i].status[down];
                                    self.on_buff_event(s, i, true, idx.raw(), down, v[0], v[1]);
                                }
                            }
                        }
                    }
                    for up in [STATE_ATK_UP, STATE_DEF_UP] {
                        let v = self.charas[s][i].status[up][0];
                        self.buff_self(s, i, up, v, 3);
                    }
                }
            }
            "use_bloody_howl_feat_damage" => {
                if fe(self, FEAT_BLOODY_HOWL) {
                    self.set_fe(s, i, FEAT_BLOODY_HOWL, false);
                    let before = self.ents[foe].current_hit_point();
                    let tp = (self.ents[owner].tmp_power / 10).to_i();
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, tp);
                    self.damaged_event(foe, d);
                    let after = self.ents[foe].current_hit_point();
                    self.healed_event(owner, before - after);
                }
            }
            "finish_charged_thrust_feat" => {
                if fe(self, FEAT_CHARGED_THRUST) {
                    self.set_fe(s, i, FEAT_CHARGED_THRUST, false);
                    self.use_feat_event(s, i, FEAT_CHARGED_THRUST);
                    let m = self.get_battle_table_point(owner, MOVE);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-m)]);
                    let m = self.get_battle_table_point(owner, MOVE);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-m)]);
                }
            }
            "use_sword_dance_feat" => {
                if fe(self, FEAT_SWORD_DANCE) {
                    let table = self.ents[owner].table.clone();
                    let n = table.iter().filter(|&&c| self.cards[c].battle_point(SWD) != 0).count() as i64;
                    self.ents[owner].tmp_power += n * self.feat_pow(s, i, FEAT_SWORD_DANCE);
                    // get_card_points_set: `ret = Array.new(9, false); ret[bp - 1] = true`.
                    // An index past the end grows the array with nils; a negative one counts from the end.
                    let mut set: Vec<Option<bool>> = vec![Some(false); 9];
                    for &c in &table {
                        let idx = self.cards[c].battle_point(SWD) - 1;
                        let j = if idx >= 0 { idx } else { set.len() as i64 + idx };
                        if j < 0 {
                            panic!("index {idx} too small for array; minimum: -{}", set.len());
                        }
                        let j = j as usize;
                        if j >= set.len() {
                            set.resize(j + 1, None);
                        }
                        set[j] = Some(true);
                    }
                    let t = |k: usize| set[k] == Some(true);
                    if t(0) && t(2) && t(4) && t(6) {
                        self.ents[owner].tmp_power *= 3;
                    } else if t(0) && t(2) && t(4) {
                        self.ents[owner].tmp_power *= 2;
                    }
                    self.set_cv(s, i, "sword_dance_card_set", V::A(set.iter().map(|b| b.map_or(V::Nil, V::B)).collect()));
                }
            }
            "use_sword_dance_feat_damage" => {
                if fe(self, FEAT_SWORD_DANCE) {
                    self.set_fe(s, i, FEAT_SWORD_DANCE, false);
                    let set = self.cv(s, i, "sword_dance_card_set").arr().to_vec();
                    for (k, a) in set.iter().enumerate() {
                        if !a.truthy() {
                            break;
                        }
                        if k > 0 {
                            let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, k as i64);
                            self.damaged_event(foe, d);
                        }
                    }
                }
            }
            "use_sword_avoid_feat_damage" => {
                if fe(self, FEAT_SWORD_AVOID) && self.duel.tmp_damage > 0 {
                    // ((duel.tmp_damage+1)/2).to_i
                    let od = Num::I(((self.duel.tmp_damage + 1) / 2).to_i());
                    self.set_cv(s, i, "sword_avoid_foe_damage", (self.duel.tmp_damage - od).v());
                    self.duel.tmp_damage = od;
                }
            }
            "finish_sword_avoid_feat" => {
                if fe(self, FEAT_SWORD_AVOID) {
                    self.set_fe(s, i, FEAT_SWORD_AVOID, false);
                    self.use_feat_event(s, i, FEAT_SWORD_AVOID);
                    if let Some(x) = self.cv(s, i, "sword_avoid_foe_damage").as_num() {
                        let fe_ = self.first_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_REFLECTION, foe, x);
                        self.damaged_event(fe_, d);
                    }
                    self.set_cv(s, i, "sword_avoid_foe_damage", V::I(0));
                }
            }
            "use_kutunesirka_feat_damage" => {
                if fe(self, FEAT_KUTUNESIRKA) {
                    let t = if self.feat_pow(s, i, FEAT_KUTUNESIRKA) > 6 { 5 } else { 3 };
                    self.buff_foe(s, i, STATE_BIND, 1, t);
                    self.set_fe(s, i, FEAT_KUTUNESIRKA, false);
                }
            }
            "use_feet_of_hermes_feat_damage" => {
                if fe(self, FEAT_FEET_OF_HERMES) {
                    self.use_feat_event(s, i, FEAT_FEET_OF_HERMES);
                    self.set_fe(s, i, FEAT_FEET_OF_HERMES, false);
                    let p9 = self.feat_pow(s, i, FEAT_FEET_OF_HERMES) == 9;
                    let fc = self.ents[foe].current_chara_card_no;
                    if p9 && self.charas[foe][fc.idx()].status[STATE_BIND][1] > 0 {
                        self.charas[foe][fc.idx()].status[STATE_BIND][0] += 1;
                    }
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-3)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-3)]);
                    let fc = self.ents[foe].current_chara_card_no;
                    if p9 && self.charas[foe][fc.idx()].status[STATE_BIND][1] > 0 {
                        self.charas[foe][fc.idx()].status[STATE_BIND][0] -= 1;
                    }
                }
            }
            "use_aegis_wing_feat_damage" => {
                if fe(self, FEAT_AEGIS_WING) {
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(2)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(2)]);
                    if self.duel.tmp_damage < 1 {
                        let h = if self.feat_pow(s, i, FEAT_AEGIS_WING) == 9 { 2 } else { 1 };
                        self.healed_event(owner, h);
                    }
                    self.set_fe(s, i, FEAT_AEGIS_WING, false);
                }
            }
            "use_claiomh_solais_feat" => {
                if fe(self, FEAT_CLAIOMH_SOLAIS) {
                    let p = self.feat_pow(s, i, FEAT_CLAIOMH_SOLAIS);
                    let table = self.ents[owner].table.clone();
                    let n = table.iter().filter(|&&c| self.cards[c].battle_point(SWD) != 0).count() as i64;
                    self.ents[owner].tmp_power += p + (p / 8 + 4) * n;
                }
            }
            "use_mutation_feat" => {
                if fe(self, FEAT_MUTATION) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_MUTATION).min(2);
                }
            }
            "finish_mutation_feat" => {
                if fe(self, FEAT_MUTATION) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_MUTATION).min(2);
                    self.ev(Obj::Ent(owner as u8), "mp_calc_resolve", vec![]);
                    self.ev(Obj::Ent(foe as u8), "mp_calc_resolve", vec![]);
                }
            }
            "finish_effect_mutation_feat" => {
                if fe(self, FEAT_MUTATION) {
                    self.use_feat_event(s, i, FEAT_MUTATION);
                    let mut r = 1 + self.rand(2);
                    if self.feat_pow(s, i, FEAT_MUTATION) > 2 {
                        r = 2;
                    }
                    self.set_fe(s, i, FEAT_MUTATION, false);
                    self.state_down_self(s, i, r, r);
                }
            }
            "finish_rampancy_feat" => {
                if fe(self, FEAT_RAMPANCY) {
                    let dmg = (self.ents[owner].current_hit_point_max() - self.duel.tmp_dice_heads_atk).max(0);
                    if self.charas[s][i].status[STATE_UNDEAD][1] > 0 {
                        let v = (dmg + self.feat_pow(s, i, FEAT_RAMPANCY)).div_euclid(2);
                        let d = self.attribute_damage(s, i, ATTRIBUTE_COUNTER, foe, v);
                        self.damaged_event(foe, d);
                    } else {
                        self.duel.tmp_damage = if self.ents[foe].tmp_power > 0 { Num::I(dmg) } else { self.ents[owner].current_hit_point() - 1 };
                    }
                    self.set_fe(s, i, FEAT_RAMPANCY, false);
                }
            }
            "use_sacrifice_of_soul_feat_heal" => {
                if fe(self, FEAT_SACRIFICE_OF_SOUL) && self.charas[s][i].status[STATE_UNDEAD][1] < 1 {
                    self.healed_event(owner, 2);
                }
            }
            "use_sacrifice_of_soul_feat_damage" => {
                if fe(self, FEAT_SACRIFICE_OF_SOUL) {
                    self.use_feat_event(s, i, FEAT_SACRIFICE_OF_SOUL);
                    let v = self.duel.tmp_dice_heads_atk * 2;
                    self.duel.tmp_damage = self.attribute_damage(s, i, ATTRIBUTE_DIFF, foe, v);
                    let down = self.charas[s][i].status[STATE_STATE_DOWN][1];
                    if self.rand(100) < down * 10 {
                        self.charas[s][i].status[STATE_STATE_DOWN][1] = Num::from(0);
                        self.off_buff_self(s, i, STATE_STATE_DOWN);
                        let t = self.cur_chara(foe).status[STATE_STATE_DOWN][1];
                        self.buff_foe(s, i, STATE_STATE_DOWN, 1, if t > 0 { (t + down).to_i()} else { (down).to_i()});
                    }
                    self.set_fe(s, i, FEAT_SACRIFICE_OF_SOUL, false);
                }
            }
            "finish_silver_bullet_feat" => {
                if fe(self, FEAT_SILVER_BULLET) {
                    self.set_fe(s, i, FEAT_SILVER_BULLET, false);
                    self.use_feat_event(s, i, FEAT_SILVER_BULLET);
                    self.damaged_event_nh(owner, 3);
                    let p = self.feat_pow(s, i, FEAT_SILVER_BULLET);
                    self.buff_self(s, i, STATE_UNDEAD, 1, p);
                }
            }
            "use_pumpkin_drop_feat" => {
                if fe(self, FEAT_PUMPKIN_DROP) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_PUMPKIN_DROP);
                    if [2, 3, 5, 7, 11, 13, 17].contains(&self.duel.turn) {
                        self.ents[owner].tmp_power += self.duel.turn;
                    }
                }
            }
            "use_pumpkin_drop_feat_damage" => {
                if fe(self, FEAT_PUMPKIN_DROP) {
                    let td = self.duel.tmp_damage;
                    let v = if [2, 3, 5, 7, 11, 13, 17].contains(&self.duel.turn) && td > 0 {
                        let se = self.second_entrant();
                        // (((hp < tmp_damage ? hp : tmp_damage)+1)/2).to_i
                        ((self.ents[se].current_hit_point().min(td) + 1) / 2).to_i()
                    } else {
                        0
                    };
                    self.set_cv(s, i, "pumpkin_drop_const_damage", V::I(v));
                }
            }
            "use_pumpkin_drop_feat_const_damage" => {
                if fe(self, FEAT_PUMPKIN_DROP) {
                    let v = self.cv(s, i, "pumpkin_drop_const_damage").i();
                    if v > 0 {
                        let hps = self.get_hps(foe, false);
                        self.attribute_party_damage(s, i, foe, hps, v, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                    }
                    self.set_fe(s, i, FEAT_PUMPKIN_DROP, false);
                }
            }
            "finish_wandering_feather_feat" => {
                if fe(self, FEAT_WANDERING_FEATHER) {
                    if self.duel.tmp_damage < 1 {
                        let p = self.feat_pow(s, i, FEAT_WANDERING_FEATHER);
                        self.buff_foe(s, i, STATE_DEF_DOWN, if p < 5 { 3 } else { p }, 3);
                    }
                    self.set_fe(s, i, FEAT_WANDERING_FEATHER, false);
                }
            }
            "cutin_wandering_feather_feat" => {
                if fe(self, FEAT_WANDERING_FEATHER) {
                    self.use_feat_event(s, i, FEAT_WANDERING_FEATHER);
                    let r = self.rand(100);
                    let p = self.feat_pow(s, i, FEAT_WANDERING_FEATHER);
                    let m = if r < p * 2 { 4 } else if r < p * 8 { 2 } else { 1 };
                    self.ents[owner].tmp_power *= m;
                    let msg = match m {
                        2 => Some("DREAM_STICK_X2"),
                        4 => Some("DREAM_STICK_X4"),
                        _ => None,
                    };
                    if let Some(msg) = msg {
                        self.ev(Obj::Ent(owner as u8), "special_message_event", vec![V::S(msg.into())]);
                    }
                }
            }
            "use_sheep_song_feat" => {
                if fe(self, FEAT_SHEEP_SONG) {
                    self.ents[owner].tmp_power += if self.feat_pow(s, i, FEAT_SHEEP_SONG) < 5 { 0 } else { 3 };
                }
            }
            "finish_sheep_song_feat" => {
                if fe(self, FEAT_SHEEP_SONG) {
                    let p = self.feat_pow(s, i, FEAT_SHEEP_SONG);
                    self.healed_event(owner, (p + 1) / 3);
                    self.use_feat_event(s, i, FEAT_SHEEP_SONG);
                    let r = self.rand(100);
                    let ini = self.duel.initi[0];
                    let div;
                    if r < p * 2 {
                        div = 0;
                        self.duel.bp[ini] = Num::I(0);
                        self.ents[foe].tmp_power = Num::I(0);
                        if p > 4 {
                            let h = self.ents[owner].current_hit_point_max() - self.ents[owner].current_hit_point();
                            self.healed_event(owner, h);
                        }
                    } else if r < p * 8 {
                        div = if p < 5 { 2 } else { 3 };
                        self.ents[foe].tmp_power = Num::I((self.ents[foe].tmp_power / div).to_i());
                        self.duel.bp[ini] = self.ents[foe].tmp_power;
                    } else {
                        div = 4;
                        self.ents[foe].tmp_power = Num::I((self.ents[foe].tmp_power * 2 / 3).to_i());
                        self.duel.bp[ini] = self.ents[foe].tmp_power;
                    }
                    let msg = match div {
                        0 => "WANDERING_FEATHER_0",
                        2 => "WANDERING_FEATHER_1D2",
                        3 => "WANDERING_FEATHER_1D3",
                        _ => "WANDERING_FEATHER_2D3",
                    };
                    self.ev(Obj::Ent(owner as u8), "special_message_event", vec![V::S(msg.into())]);
                    self.set_fe(s, i, FEAT_SHEEP_SONG, false);
                }
            }
            "finish_dream_of_ovuerya_feat" => {
                if fe(self, FEAT_DREAM_OF_OVUERYA) {
                    self.use_feat_event(s, i, FEAT_DREAM_OF_OVUERYA);
                    self.set_fe(s, i, FEAT_DREAM_OF_OVUERYA, false);
                    let n = if self.ents[owner].current_hit_point() >= self.feat_pow(s, i, FEAT_DREAM_OF_OVUERYA) { 4 } else { 2 };
                    self.special_deal(owner, n);
                    self.damaged_event_nh(owner, 1);
                }
            }
            "use_marys_sheep_feat_damage" => {
                if fe(self, FEAT_MARYS_SHEEP) {
                    let mut d = if self.ents[owner].current_hit_point() < 3 { 4 } else { 1 };
                    if self.feat_pow(s, i, FEAT_MARYS_SHEEP) > 4 {
                        d += 1;
                    }
                    let hps = self.get_hps(foe, false);
                    self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                    self.set_fe(s, i, FEAT_MARYS_SHEEP, false);
                }
            }
            "use_evil_eye_feat_damage" => {
                if fe(self, FEAT_EVIL_EYE) {
                    if self.duel.tmp_damage > 0 {
                        let add = if self.feat_pow(s, i, FEAT_EVIL_EYE) == 9 { 2 } else { 1 };
                        let t = self.cur_chara(foe).status[STATE_CURSE][1];
                        self.buff_foe(s, i, STATE_CURSE, 1, if t > 0 { (t + add).to_i()} else { add });
                    }
                    self.set_fe(s, i, FEAT_EVIL_EYE, false);
                }
            }
            "finish_evil_eye_feat" => {
                if fe(self, FEAT_EVIL_EYE) {
                    self.use_feat_event(s, i, FEAT_EVIL_EYE);
                    if self.feat_pow(s, i, FEAT_EVIL_EYE) > 5 {
                        let t = self.cur_chara(foe).status[STATE_CURSE][1];
                        self.buff_foe(s, i, STATE_CURSE, 1, if t > 0 { (t + 1).to_i()} else { 1 });
                    }
                }
            }
            _ => return None,
        }
        Some(V::Nil)
    }
}
