//! Passive skills (model/chara_card.rb, the *_passive functions registered
//! through CHARA_PASSIVE_SKILL_EVENT_NO).

use super::num::Num;
use super::chara::*;
use super::deck::{ARW, DEF, SPC, SWD};
use super::entrant::POINT_CHECK_BATTLE;
use super::feat_table::*;
use super::feats::*;
use super::{Obj, World, V};

/// TURTLES_ID.
pub const TURTLES_ID: [i64; 7] = [30036, 30037, 30038, 30039, 30119, 30120, 30121];
/// ROCK_SPIRITS_ID.
pub const ROCK_SPIRITS_ID: [i64; 4] = [30125, 30126, 30127, 30128];
const NOICHROME_ID: i64 = 57;
const WIT_PASSIVE_RATES: [[i64; 4]; 4] = [[0, 3, 6, 15], [1, 5, 11, 35], [9, 19, 34, 69], [19, 39, 59, 79]];
const MOVE_EVENT_CARDS: [i64; 5] = [95, 96, 97, 98, 99];
const LONSBROUGH: [i64; 4] = [3, 20, 27, 48];
/// locale_constants.rb_sb.
const EVENT_LEADERS201606: [i64; 3] = [18, 50, 74];
const EVENT_LEADERS201609: [i64; 2] = [76, 77];
const CC_KIND_MONSTAR: i64 = 1;
const CC_KIND_BOSS_MONSTAR: i64 = 6;
const CC_KIND_PROFOUND_BOSS: i64 = 7;
const CC_KIND_REBORN_CHARA: i64 = 8;
const CHARACTOR_ID_OFFSET_REBORN: i64 = 4000;
const DUEL_MSGDLG_LITTLE_PRINCESS: i64 = 19;
const DUEL_MSGDLG_CRIMSON_WITCH: i64 = 20;
const DUEL_MSGDLG_SWORD_DEF_UP: i64 = 24;
const DUEL_MSGDLG_ARROW_DEF_UP: i64 = 25;

/// The card `transform_of_fire` brings in.
pub const TRANSFORM_OF_FIRE_CARD_ID: i64 = 20011;

impl World {
    /// `transform_of_fire`: the current card becomes CharaCard 20011.
    ///
    /// Ruby puts a new CharaCard in the entrant's slot; the old card and its
    /// CharaCardEvent (whose function is running) are never finalized, so
    /// their hooks and listeners go on. The old card moves to
    /// `charas[2 + owner]` at the same index and keeps all of that.
    fn transform_of_fire(&mut self, s: usize, i: usize) {
        let owner = self.charas[s][i].owner;
        self.ev(Obj::Ent(owner as u8), "cured_event", vec![]);
        self.ents[owner].chara_change_force = true;
        let cur = self.ents[owner].current_chara_card_no;
        self.ents[owner].chara_change_index = Some(cur.raw());
        // owner.current_chara_card.remove_event
        self.chara_remove_event(owner, cur.idx());
        // owner.change_current_chara_card(20011)
        let row = match super::live::chara_card(TRANSFORM_OF_FIRE_CARD_ID) {
            Some(r) => r,
            None => self.m.transform_cards.get(&TRANSFORM_OF_FIRE_CARD_ID).cloned(),
        };
        let Some(row) = row else {
            panic!("undefined method `hp' for nil:NilClass")
        };
        let hp = row.hp;
        let new = super::chara::Chara { row, ..Default::default() };
        let old = std::mem::replace(&mut self.charas[owner][cur.idx()], new);
        let ghosts = &mut self.charas[2 + owner];
        while ghosts.len() <= cur.idx() {
            ghosts.push(Default::default());
        }
        ghosts[cur.idx()] = old;
        let ghost = Obj::Chara((2 + owner) as u8, cur.idx() as u8);
        self.rekey_obj(Obj::Chara(owner as u8, cur.idx() as u8), ghost);
        self.ents[owner].hit_points[cur.idx()] = Num::I(hp);
        self.ents[owner].hit_points_max[cur.idx()] = hp;
        // `self` is the old card's event object wherever it lives now.
        let me = if (s, i) == (owner, cur.idx()) { ghost } else { Obj::Chara(s as u8, i as u8) };
        self.ev(me, "change_chara_card_event", vec![V::I(TRANSFORM_OF_FIRE_CARD_ID)]);
        // duel.init_chara_card(owner.current_chara_card, owner, foe, cur):
        // `@cards2[0].finalize_event` then `@cards2[0] = card`. @cards2 is the
        // second entrant's card array, so for its first card this finalizes
        // the new card (which has no event yet) and stores it where it is.
        // Any other owner or index would finalize the second entrant's first
        // card and put the one new object in two slots, which the shipped
        // data (the creator is the only card of CPU deck 10061) never does.
        if owner != 1 || cur.raw() != 0 {
            unimplemented!("transform_of_fire away from the second entrant's first card");
        }
        self.chara_init_card(owner, cur.idx(), owner);
        self.chara_init_event(owner, cur.idx());
        let Obj::Chara(ms, mi) = me else { unreachable!() };
        let pid = self.charas[ms as usize][mi as usize]
            .passives
            .iter()
            .find(|p| p.0 == PASSIVE_CREATOR)
            .map(|p| V::I(p.1))
            .unwrap_or(V::Nil);
        self.ev(me, "use_passive_event", vec![pid]);
    }

    /// `Time.now.min`: the minute in the process's local time zone (the duel
    /// clock `now` is UTC microseconds).
    fn now_min(&self) -> i64 {
        use chrono::Timelike;
        match chrono::DateTime::from_timestamp(self.now.div_euclid(1_000_000), 0) {
            Some(t) => crate::time::local_of(t.naive_utc()).minute() as i64,
            None => (self.now.div_euclid(1_000_000) / 60).rem_euclid(60),
        }
    }

    /// `unlight_charactor_id` of the target's current card.
    pub(crate) fn unlight_charactor_id(&self, target: usize) -> i64 {
        let r = &self.cur_chara(target).row;
        if r.kind == CC_KIND_REBORN_CHARA && r.charactor_id > CHARACTOR_ID_OFFSET_REBORN {
            r.charactor_id - CHARACTOR_ID_OFFSET_REBORN
        } else {
            r.charactor_id
        }
    }

    /// `gen_target_charactor_id(PassiveSkill.pow(@passives[PASSIVE_DAMAGE_MULTIPLIER]))`.
    pub(crate) fn target_charactor_id(&self, s: usize, i: usize) -> i64 {
        self.passive_pow(s, i, PASSIVE_DAMAGE_MULTIPLIER) / 10
    }

    fn on_passive_event(&mut self, s: usize, i: usize, no: i64) {
        self.ev(Obj::Chara(s as u8, i as u8), "on_passive_event", vec![V::B(true), V::I(no)]);
    }

    fn off_passive_event(&mut self, s: usize, i: usize, no: i64) {
        self.ev(Obj::Chara(s as u8, i as u8), "off_passive_event", vec![V::B(true), V::I(no)]);
    }

    fn check_passive(&self, s: usize, i: usize, no: i64) -> bool {
        !self.pe(s, i, no) && self.charas[s][i].special_status[SPECIAL_STATE_CAT][1] <= 0
    }

    fn check_and_on_passive(&mut self, s: usize, i: usize, no: i64) {
        if self.check_passive(s, i, no) {
            self.set_pe(s, i, no, true);
            self.on_passive_event(s, i, no);
        }
    }

    fn force_on_passive(&mut self, s: usize, i: usize, no: i64) {
        self.set_pe(s, i, no, true);
        self.on_passive_event(s, i, no);
    }

    fn force_off_passive(&mut self, s: usize, i: usize, no: i64) {
        self.set_pe(s, i, no, false);
        self.off_passive_event(s, i, no);
    }

    /// The common `off_passive_event(true, X); @passives_enable[X] = false` finish.
    fn finish_passive(&mut self, s: usize, i: usize, no: i64) {
        if self.pe(s, i, no) {
            self.off_passive_event(s, i, no);
            self.set_pe(s, i, no, false);
        }
    }

    fn set_resist(&mut self, s: usize, i: usize, l: &[(usize, i64)]) {
        for &(st, v) in l {
            self.charas[s][i].status[st][2] = Num::from(v);
        }
    }

    fn set_all_resist(&mut self, s: usize, i: usize, v: i64) {
        if self.charas[s][i].using {
            for (k, st) in self.charas[s][i].status.iter_mut().enumerate() {
                if k != STATE_CONTROL {
                    st[2] = Num::from(v);
                }
            }
        }
    }

    /// `set_state(@cc.status[id], p, t)` + on_buff_event(true, ...) always.
    fn buff_self_always(&mut self, s: usize, i: usize, id: usize, p: impl Into<Num>, t: impl Into<Num>) {
        self.buff_self(s, i, id, p, t);
    }

    /// The "stigmata +pow" of guardian of life.
    fn stigmata_add(&mut self, s: usize, i: usize, p: i64) {
        let owner = self.charas[s][i].owner;
        let cur = self.ents[owner].current_chara_card_no;
        if self.charas[s][i].status[STATE_STIGMATA][1] > 0 {
            let st = &mut self.charas[s][i].status[STATE_STIGMATA];
            st[1] = (st[1] + p).min(9);
            let v = *st;
            self.on_buff_event(s, i, true, cur.raw(), STATE_STIGMATA, v[0], v[1]);
        } else {
            self.buff_self(s, i, STATE_STIGMATA, 1, p);
        }
    }

    /// `owner.battle_table` cards of `ty` (id 1..60) kept by cooly / burning embers.
    fn keep_table_cards(&mut self, s: usize, i: usize, key: &'static str, ty: i64) {
        let owner = self.charas[s][i].owner;
        let mut l = self.cv(s, i, key).cards();
        for c in self.ents[owner].table.clone() {
            let k = &self.cards[c];
            if (k.u_type == ty || k.b_type == ty) && (1..=60).contains(&k.id) {
                l.push(c);
            }
        }
        self.set_cv(s, i, key, V::A(l.into_iter().map(V::Card).collect()));
    }

    /// cooly / burning embers: return one kept card from the graveyard.
    fn return_kept_card(&mut self, s: usize, i: usize, key: &'static str, no: i64) {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        self.ents[owner].table.clear();
        let mut l = self.cv(s, i, key).cards();
        self.rng.shuffle(&mut l);
        for c in l {
            let in_deck = self.deck.deck_cards.contains(&Some(c));
            if !in_deck && !self.ents[foe].cards.contains(&c) && !self.ents[owner].cards.contains(&c) {
                self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![V::A(vec![V::Card(c)])]);
                break;
            }
        }
        self.force_off_passive(s, i, no);
    }

    /// `discard(foe, ...)` of `n` shuffled hand cards matching `pred`; returns the sum.
    fn discard_foe_cards(&mut self, s: usize, i: usize, n: i64, pred: impl Fn(&World, usize) -> bool) -> i64 {
        let foe = 1 - self.charas[s][i].owner;
        let mut h = self.ents[foe].cards.clone();
        self.rng.shuffle(&mut h);
        let aca: Vec<usize> = h.into_iter().filter(|&c| pred(self, c)).collect();
        let mut dmg = 0;
        for c in aca.into_iter().take(n.max(0) as usize) {
            dmg += self.chara_discard(s, i, foe, c);
        }
        dmg
    }

    pub(crate) fn passives_fn(&mut self, s: usize, i: usize, f: &str) -> Option<V> {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let using = self.charas[s][i].using;
        let pe = |w: &World, no: i64| w.pe(s, i, no);
        let pow = |w: &World, no: i64| w.passive_pow(s, i, no);
        let stop = |w: &World| w.charas[s][i].status[STATE_STOP][1] != 0;
        let hp = |w: &World, e: usize| w.ents[e].current_hit_point();
        let hp_max = |w: &World, e: usize| w.ents[e].current_hit_point_max();
        match f {
            // -------------------------------------------------- 1 additional draw
            "check_additional_draw_passive" => {
                if using {
                    self.check_and_on_passive(s, i, PASSIVE_ADDITIONAL_DRAW);
                }
            }
            "finish_additional_draw_passive" => {
                if pe(self, PASSIVE_ADDITIONAL_DRAW) {
                    let n = pow(self, PASSIVE_ADDITIONAL_DRAW);
                    self.special_deal(owner, n);
                    self.off_passive_event(s, i, PASSIVE_ADDITIONAL_DRAW);
                }
                self.set_pe(s, i, PASSIVE_ADDITIONAL_DRAW, false);
            }
            // -------------------------------------------------- 2 indomitable mind
            "check_indomitable_mind_passive" => {
                if using && !self.ents[owner].initiative && self.ents[owner].distance != 2 && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_INDOMITABLE_MIND);
                }
            }
            "use_indomitable_mind_passive_damage" => {
                if pe(self, PASSIVE_INDOMITABLE_MIND) {
                    let p = pow(self, PASSIVE_INDOMITABLE_MIND);
                    let h = hp(self, owner);
                    if h - self.duel.tmp_damage < p {
                        self.duel.tmp_damage = (h - p).max(0);
                    }
                }
            }
            "finish_indomitable_mind_passive" => self.finish_passive(s, i, PASSIVE_INDOMITABLE_MIND),
            // -------------------------------------------------- 3 drain soul
            "check_drain_soul_passive" => {
                if using {
                    self.check_and_on_passive(s, i, PASSIVE_DRAIN_SOUL);
                }
            }
            "finish_drain_soul_passive" => {
                if pe(self, PASSIVE_DRAIN_SOUL) {
                    let kind = self.cur_chara(foe).row.kind;
                    let count = |w: &World, e: usize| w.ents[e].cards.iter().filter(|&&c| w.cards[c].u_type == SPC || w.cards[c].b_type == SPC).count();
                    let (cond, p) = if [CC_KIND_MONSTAR, CC_KIND_BOSS_MONSTAR, CC_KIND_PROFOUND_BOSS].contains(&kind) {
                        (true, pow(self, PASSIVE_DRAIN_SOUL) + 2)
                    } else {
                        (count(self, owner) <= count(self, foe), pow(self, PASSIVE_DRAIN_SOUL))
                    };
                    if !self.ents[foe].cards.is_empty() && cond {
                        let tmp = self.ents[foe].cards.clone();
                        let tmp = self.sort_by_rand(tmp);
                        let mut n = 0;
                        for c in tmp {
                            if self.cards[c].u_type == SPC || self.cards[c].b_type == SPC {
                                self.steal_deal(s, i, c);
                                n += 1;
                            }
                            if n >= p {
                                break;
                            }
                        }
                    }
                    self.off_passive_event(s, i, PASSIVE_DRAIN_SOUL);
                }
                self.set_pe(s, i, PASSIVE_DRAIN_SOUL, false);
            }
            // -------------------------------------------------- 4 sealing attack
            "check_sealing_attack_passive" => {
                if using && self.ents[owner].initiative && self.ents[owner].distance == 1 && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_SEALING_ATTACK);
                }
            }
            "finish_sealing_attack_passive" => {
                if pe(self, PASSIVE_SEALING_ATTACK) {
                    if self.ents[foe].is_transforming {
                        self.off_transform_sequence(s, i, false);
                    }
                    let fc = self.ents[foe].current_chara_card_no;
                    self.reset_override_feats(foe, fc.idx());
                    for st in self.charas[foe][fc.idx()].special_status.iter_mut() {
                        st[1] = 0;
                    }
                    self.ents[foe].rakshasa = false;
                    self.ev(Obj::Ent(foe as u8), "sealed_event", vec![]);
                    self.off_passive_event(s, i, PASSIVE_SEALING_ATTACK);
                }
                self.set_pe(s, i, PASSIVE_SEALING_ATTACK, false);
            }
            // -------------------------------------------------- 5 instant kill guard
            "check_instant_kill_guard_passive" => {
                if using {
                    self.ents[owner].instant_kill_damage = pow(self, PASSIVE_INSTANT_KILL_GUARD);
                    self.force_on_passive(s, i, PASSIVE_INSTANT_KILL_GUARD);
                }
            }
            // -------------------------------------------------- 6 rage against
            "check_rage_against_only_first_turn_passive" | "check_rage_against_passive" => {
                if f == "check_rage_against_passive" || self.duel.turn == 0 {
                    // duel.profound_id is nil outside raids.
                    match self.duel.profound_id.filter(|_| using) {
                        Some(prf_id) => {
                            let limit = pow(self, PASSIVE_RAGE_AGAINST);
                            let chara_set = match self.prf_chara_ranking {
                                Some(f) => f(self, prf_id, limit),
                                None => Vec::new(),
                            };
                            let foe_chara = self.cur_chara(foe).row.charactor_id;
                            if chara_set.contains(&Some(foe_chara)) {
                                if !pe(self, PASSIVE_RAGE_AGAINST) {
                                    self.on_passive_event(s, i, PASSIVE_RAGE_AGAINST);
                                }
                                self.set_pe(s, i, PASSIVE_RAGE_AGAINST, true);
                                let set = V::A(chara_set.into_iter().map(|c| c.map_or(V::Nil, V::I)).collect());
                                self.ev(Obj::Chara(s as u8, i as u8), "on_rage_against_event", vec![set]);
                            } else {
                                if pe(self, PASSIVE_RAGE_AGAINST) {
                                    self.off_passive_event(s, i, PASSIVE_RAGE_AGAINST);
                                }
                                self.set_pe(s, i, PASSIVE_RAGE_AGAINST, false);
                            }
                        }
                        None => {
                            if pe(self, PASSIVE_RAGE_AGAINST) {
                                self.set_pe(s, i, PASSIVE_RAGE_AGAINST, false);
                            }
                            self.off_passive_event(s, i, PASSIVE_RAGE_AGAINST);
                        }
                    }
                }
            }
            "finish_rage_against_passive" => {
                if pe(self, PASSIVE_RAGE_AGAINST) && self.ents[owner].tmp_power > 0 {
                    self.ents[owner].tmp_power += self.charas[s][i].row.ap;
                }
            }
            // -------------------------------------------------- 7 creator
            "check_creator_passive" => {
                if using {
                    self.ents[owner].transformable = true;
                    self.ents[owner].instant_kill_damage = pow(self, PASSIVE_CREATOR);
                    if !pe(self, PASSIVE_CREATOR) {
                        self.on_passive_event(s, i, PASSIVE_CREATOR);
                    }
                    self.set_pe(s, i, PASSIVE_CREATOR, true);
                    if self.duel.turn == 18 && self.cur_chara(owner).row.id != 20011 {
                        self.transform_of_fire(s, i);
                    }
                }
            }
            "use_creator_passive" => {
                if pe(self, PASSIVE_CREATOR) && hp(self, owner) <= 0 && self.cur_chara(owner).row.id != 20011 {
                    self.transform_of_fire(s, i);
                }
            }
            "finish_creator_passive" => {
                if !using {
                    self.ents[owner].transformable = false;
                    self.ents[owner].instant_kill_damage = 0;
                    if pe(self, PASSIVE_CREATOR) {
                        self.off_passive_event(s, i, PASSIVE_CREATOR);
                    }
                    self.set_pe(s, i, PASSIVE_CREATOR, false);
                }
            }
            // -------------------------------------------------- 8 bounce back
            "check_bounce_back_passive" => {
                if using && !self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_BOUNCE_BACK);
                }
            }
            "use_bounce_back_passive_damage" => {
                if pe(self, PASSIVE_BOUNCE_BACK) && self.duel.tmp_damage > 0 {
                    let n = self.duel.tmp_damage + pow(self, PASSIVE_BOUNCE_BACK);
                    self.special_deal(owner, n);
                }
            }
            "finish_bounce_back_passive" => self.finish_passive(s, i, PASSIVE_BOUNCE_BACK),
            // -------------------------------------------------- 9 linkage
            "check_linkage_passive" => {
                if using {
                    self.ents[owner].instant_kill_damage = pow(self, PASSIVE_LINKAGE);
                    if !pe(self, PASSIVE_LINKAGE) {
                        self.on_passive_event(s, i, PASSIVE_LINKAGE);
                    }
                    self.set_pe(s, i, PASSIVE_LINKAGE, true);
                }
            }
            // -------------------------------------------------- 10 liberation
            "use_liberation_passive" => {
                if using && self.rand(99) < 5 {
                    self.force_on_passive(s, i, PASSIVE_LIBERATION);
                    if self.charas[s][i].status[STATE_SEAL][1] > 0 {
                        self.charas[s][i].status[STATE_SEAL][1] = Num::from(0);
                        self.off_buff_self(s, i, STATE_SEAL);
                    }
                }
            }
            "finish_liberation_passive" => {
                if using {
                    self.finish_passive(s, i, PASSIVE_LIBERATION);
                }
            }
            // -------------------------------------------------- 11/12 harden, absorp
            "check_harden_passive" => {
                if using {
                    let m = self.now_min();
                    if (10..=19).contains(&m) || (40..=49).contains(&m) {
                        self.force_on_passive(s, i, PASSIVE_HARDEN);
                    }
                }
            }
            "use_harden_passive_damage" => {
                if pe(self, PASSIVE_HARDEN) && !self.ents[owner].initiative {
                    let ats = self.duel.dice_attributes.arr().to_vec();
                    let has = |k: &str| ats.contains(&V::S(k.into()));
                    if has("special") && !has("physical") {
                        self.duel.tmp_damage *= 2;
                    } else if !has("special") {
                        self.duel.tmp_damage = Num::I((self.duel.tmp_damage / 4).to_i());
                    }
                }
            }
            "finish_harden_passive" => self.finish_passive(s, i, PASSIVE_HARDEN),
            "check_absorp_passive" => {
                if using {
                    let m = self.now_min();
                    if ((20..=29).contains(&m) || (50..=59).contains(&m)) && !pe(self, PASSIVE_HARDEN) {
                        self.force_on_passive(s, i, PASSIVE_ABSORP);
                    }
                }
            }
            "use_absorp_passive_damage" => {
                if pe(self, PASSIVE_ABSORP) && !self.ents[owner].initiative {
                    let ats = self.duel.dice_attributes.arr().to_vec();
                    let has = |k: &str| ats.contains(&V::S(k.into()));
                    let heal = self.duel.tmp_damage.min(5);
                    if has("special") && !has("physical") {
                        self.healed_event(owner, heal);
                        self.duel.tmp_damage = Num::I(0);
                    } else if has("special") && has("physical") {
                        self.healed_event(owner, heal);
                    } else {
                        self.duel.tmp_damage *= 2;
                    }
                }
            }
            "finish_absorp_passive" => self.finish_passive(s, i, PASSIVE_ABSORP),
            // -------------------------------------------------- 13 moondog
            "check_moondog_passive" => {
                if using && !self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_MOONDOG);
                }
            }
            "use_moondog_passive" => {
                if pe(self, PASSIVE_MOONDOG) {
                    let n = self.ents[owner].table.clone().into_iter().filter(|&c| self.cards[c].battle_point(DEF) != 0).count() as i64;
                    self.ents[owner].tmp_power += pow(self, PASSIVE_MOONDOG) * self.ents[owner].distance * n;
                }
            }
            "finish_moondog_passive" => self.finish_passive(s, i, PASSIVE_MOONDOG),
            // -------------------------------------------------- 14 jump
            "check_jump_passive" => {
                let reduce = self.cv(s, i, "jump_passive_reduce").as_i().unwrap_or(0);
                self.set_cv(s, i, "jump_passive_reduce", V::I(reduce));
                let spc = |w: &World, l: &[usize]| l.iter().filter(|&&c| w.cards[c].u_type == SPC || w.cards[c].b_type == SPC).count() as i64;
                let n = spc(self, &self.ents[owner].table) + spc(self, &self.ents[owner].cards);
                let r = self.rand(100);
                let cap = 100 - reduce * 2;
                let jr = (n * 15 + 5 - reduce).min(cap);
                if using && !self.ents[owner].initiative && r < jr && self.check_passive(s, i, PASSIVE_JUMP) {
                    self.set_pe(s, i, PASSIVE_JUMP, true);
                    self.set_cv(s, i, "jump_passive_pre_hp", (hp(self, owner)).v());
                    let cur = self.ents[owner].current_chara_card_no;
                    let st = V::A(self.charas[owner][cur.idx()].status.iter().map(|x| V::A(x.iter().map(|&v| v.v()).collect())).collect());
                    self.set_cv(s, i, "jump_passive_pre_status", st);
                    self.set_cv(s, i, "jump_passive_pre_cards_max", V::I(self.ents[owner].cards_max));
                }
            }
            "use_jump_passive" => {
                if pe(self, PASSIVE_JUMP) && hp(self, owner) < 1 {
                    self.on_passive_event(s, i, PASSIVE_JUMP);
                    self.off_transform_sequence(s, i, true);
                    // jump_passive_restore
                    let pre_hp = self.cv(s, i, "jump_passive_pre_hp");
                    self.ev(Obj::Ent(owner as u8), "hit_point_changed_event", vec![pre_hp]);
                    let pre: Vec<[Num; 2]> = self.cv(s, i, "jump_passive_pre_status").arr().iter().map(|x| [Num::of(&x.arr()[0]), Num::of(&x.arr()[1])]).collect();
                    let cur = self.ents[owner].current_chara_card_no;
                    for (k, p) in pre.into_iter().enumerate() {
                        let st = self.charas[s][i].status[k];
                        if st[0] != p[0] || st[1] != p[1] {
                            if p[1] == 0 {
                                self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", vec![V::B(true), V::I(cur.raw()), V::I(k as i64), st[0].v()]);
                                self.charas[s][i].status[k][0] = p[0];
                                self.charas[s][i].status[k][1] = p[1];
                            } else {
                                self.charas[s][i].status[k][0] = p[0];
                                self.charas[s][i].status[k][1] = p[1];
                                self.on_buff_event(s, i, true, cur.raw(), k, p[0], p[1]);
                            }
                        }
                    }
                    self.ents[owner].change_need = false;
                    self.ents[owner].change_done = true;
                    let pre_max = self.cv(s, i, "jump_passive_pre_cards_max").i();
                    if self.ents[owner].cards_max != pre_max {
                        self.set_cards_max(owner, pre_max);
                    }
                    let r = self.cv(s, i, "jump_passive_reduce").i();
                    self.set_cv(s, i, "jump_passive_reduce", V::I(r + 15));
                    // jump_passive_card_reset
                    let ex = (self.ents[owner].cards.len() as i64 + 1) / 2;
                    let mut aca = self.ents[owner].cards.clone();
                    self.rng.shuffle(&mut aca);
                    let before = self.ents[owner].cards.len();
                    for c in aca.into_iter().take(ex as usize) {
                        self.chara_discard(s, i, owner, c);
                    }
                    if self.ents[owner].cards.len() != before {
                        self.special_deal(owner, ex);
                    }
                }
            }
            "finish_jump_passive" => self.finish_passive(s, i, PASSIVE_JUMP),
            // -------------------------------------------------- 15 protection aim
            "check_protection_aim_passive" => {
                if using && !self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_PROTECTION_AIM);
                }
            }
            "use_protection_aim_passive" => {
                if pe(self, PASSIVE_PROTECTION_AIM) {
                    let a = self.get_battle_table_point(owner, ARW);
                    if a > 0 {
                        self.ents[owner].tmp_power += a + 3;
                    }
                }
            }
            "finish_protection_aim_passive" => self.finish_passive(s, i, PASSIVE_PROTECTION_AIM),
            // -------------------------------------------------- 16 mistake
            "check_mistake_passive" => {
                if using && !self.ents[owner].initiative && self.charas[s][i].status[STATE_UNDEAD2][1] <= 0 {
                    let cnt = self.cv(s, i, "passive_mistake_count").as_i().unwrap_or(0);
                    let mut mr = Num::I(100);
                    if cnt > 0 {
                        let h = hp(self, owner);
                        mr = h * 2 / h * 100;
                        mr = mr.min(100 - cnt * 30);
                    }
                    let r = self.rand(100);
                    // return if r >= mistake_r || !check_passive
                    #[allow(clippy::neg_cmp_op_on_partial_ord)]
                    if !(r >= mr) && self.check_passive(s, i, PASSIVE_MISTAKE) {
                        self.set_pe(s, i, PASSIVE_MISTAKE, true);
                    }
                }
            }
            "use_mistake_passive_damage" => {
                if pe(self, PASSIVE_MISTAKE) && self.duel.tmp_damage >= hp(self, owner) && self.charas[s][i].status[STATE_UNDEAD][1] <= 0 {
                    self.on_passive_event(s, i, PASSIVE_MISTAKE);
                    self.duel.tmp_damage = Num::I(0);
                    let p = pow(self, PASSIVE_MISTAKE);
                    self.buff_self_always(s, i, STATE_ATK_UP, 7, p);
                    self.buff_self_always(s, i, STATE_UNDEAD2, 1, p);
                    self.buff_self_always(s, i, STATE_DEAD_COUNT, 1, p);
                    let c = self.cv(s, i, "passive_mistake_count").as_i().unwrap_or(0);
                    self.set_cv(s, i, "passive_mistake_count", V::I(c + 1));
                }
            }
            "finish_mistake_passive" => self.finish_passive(s, i, PASSIVE_MISTAKE),
            // -------------------------------------------------- 17 / 24 / 43 / 45 / 51 / 54 resistances
            "check_status_resistance_passive" => {
                if using && self.duel.turn < 2 {
                    self.force_on_passive(s, i, PASSIVE_STATE_RESISTANCE);
                    self.set_resist(s, i, &[(STATE_STONE, 100), (STATE_POISON, 50), (STATE_PARALYSIS, 75), (STATE_SEAL, 90)]);
                }
            }
            "check_resist_skylla_passive" => {
                if using && self.duel.turn < 2 {
                    self.force_on_passive(s, i, PASSIVE_RESIST_SKYLLA);
                    self.set_resist(s, i, &[(STATE_BERSERK, 50), (STATE_PARALYSIS, 80), (STATE_SEAL, 90)]);
                }
            }
            "check_resist_pumpkin_passive" => {
                if using && self.duel.turn < 2 {
                    self.force_on_passive(s, i, PASSIVE_RESIST_PUMPKIN);
                    self.set_resist(s, i, &[(STATE_SEAL, 70)]);
                }
            }
            "check_resist_dw_passive" => {
                if using && self.duel.turn < 2 {
                    self.force_on_passive(s, i, PASSIVE_RESIST_DW);
                    self.set_resist(s, i, &[(STATE_POISON, 100), (STATE_POISON2, 100), (STATE_PARALYSIS, 70), (STATE_SEAL, 90)]);
                }
            }
            "check_status_resistance_aquamarine_passive" => {
                if using && self.duel.turn < 2 {
                    self.force_on_passive(s, i, PASSIVE_STATE_RESISTANCE_AQUAMARINE);
                    self.set_resist(s, i, &[(STATE_BIND, 75), (STATE_PARALYSIS, 80), (STATE_SEAL, 90)]);
                }
            }
            "check_resist_byakhee_passive" => {
                if using && self.duel.turn < 2 {
                    self.force_on_passive(s, i, PASSIVE_RESIST_BYAKHEE);
                    self.set_resist(s, i, &[(STATE_POISON, 100), (STATE_POISON2, 100), (STATE_BIND, 70), (STATE_SEAL, 90)]);
                }
            }
            // -------------------------------------------------- 18 senkou
            "check_senkou_passive" => {
                let (h, m) = (hp(self, owner), hp_max(self, owner));
                if using && m * 3 / 5 >= h && h > m * 2 / 5 {
                    self.force_on_passive(s, i, PASSIVE_SENKOU);
                }
            }
            "use_senkou_passive" => {
                if pe(self, PASSIVE_SENKOU) {
                    self.ents[owner].tmp_power += pow(self, PASSIVE_SENKOU);
                }
            }
            "finish_senkou_passive" => self.finish_passive(s, i, PASSIVE_SENKOU),
            // -------------------------------------------------- 19 hate
            "check_hate_passive" => {
                if using {
                    let p = pow(self, PASSIVE_HATE);
                    let (h, m) = (hp(self, owner), hp_max(self, owner));
                    let (fh, fm) = (hp(self, foe), hp_max(self, foe));
                    if (p == 7 && m * 2 / 5 >= h) || (p == 5 && m / 2 >= h && fm / 2 >= fh) {
                        self.force_on_passive(s, i, PASSIVE_HATE);
                    }
                }
            }
            "use_hate_passive" => {
                if pe(self, PASSIVE_HATE) {
                    self.ents[owner].tmp_power += pow(self, PASSIVE_HATE);
                }
            }
            "use_hate_passive_damage" => {
                if pe(self, PASSIVE_HATE) && self.ents[owner].current_chara_card_no.is(i) && !self.ents[owner].initiative {
                    self.duel.tmp_damage *= 2;
                }
            }
            "finish_hate_passive" => self.finish_passive(s, i, PASSIVE_HATE),
            // -------------------------------------------------- 20/21 little princess, crimson witch
            "check_little_princess_passive" => {
                if using && hp(self, owner) >= 5 && !pe(self, PASSIVE_CRIMSON_WITCH) {
                    self.check_and_on_passive(s, i, PASSIVE_LITTLE_PRINCESS);
                }
            }
            "use_little_princess_passive" | "use_crimson_witch_passive" => {
                let lp = f == "use_little_princess_passive";
                let no = if lp { PASSIVE_LITTLE_PRINCESS } else { PASSIVE_CRIMSON_WITCH };
                if pe(self, no) && self.ents[owner].initiative != lp && self.duel.tmp_damage > 0 {
                    let trigger = if self.fe(s, i, FEAT_ATEMWENDE) { 20 * self.feat_pow(s, i, FEAT_ATEMWENDE) } else { 20 };
                    let r = self.rand(100);
                    if trigger > r {
                        if lp {
                            self.duel.tmp_damage = Num::I(0);
                        } else {
                            self.duel.tmp_damage *= 2;
                        }
                        let msg = if lp { DUEL_MSGDLG_LITTLE_PRINCESS } else { DUEL_MSGDLG_CRIMSON_WITCH };
                        self.ev(Obj::Ent(owner as u8), "duel_message_event", vec![V::I(msg)]);
                    }
                }
            }
            "finish_little_princess_passive" => self.finish_passive(s, i, PASSIVE_LITTLE_PRINCESS),
            "check_crimson_witch_passive" => {
                if using && hp(self, owner) < 5 && !pe(self, PASSIVE_LITTLE_PRINCESS) {
                    self.check_and_on_passive(s, i, PASSIVE_CRIMSON_WITCH);
                }
            }
            "finish_crimson_witch_passive" => self.finish_passive(s, i, PASSIVE_CRIMSON_WITCH),
            // -------------------------------------------------- 22 aegis
            "check_aegis_passive" => {
                if using && !self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_AEGIS);
                }
            }
            "use_aegis_passive" => {
                if pe(self, PASSIVE_AEGIS) && self.duel.tmp_damage > 0 {
                    self.duel.tmp_damage = (self.duel.tmp_damage - 2).max(0);
                }
            }
            "finish_aegis_passive" => self.finish_passive(s, i, PASSIVE_AEGIS),
            // -------------------------------------------------- 23 ocean
            "check_ocean_passive" => {
                if using && self.duel.turn % pow(self, PASSIVE_OCEAN) == 0 {
                    self.force_on_passive(s, i, PASSIVE_OCEAN);
                } else if pe(self, PASSIVE_OCEAN) {
                    self.force_off_passive(s, i, PASSIVE_OCEAN);
                }
            }
            "finish_ocean_passive" => {
                if pe(self, PASSIVE_OCEAN) {
                    if self.duel.turn % pow(self, PASSIVE_OCEAN) == 0 && hp(self, owner) > 0 {
                        self.healed_event(owner, 1);
                    }
                    self.off_passive_event(s, i, PASSIVE_OCEAN);
                    self.set_pe(s, i, PASSIVE_OCEAN, false);
                }
            }
            // -------------------------------------------------- 25 night fog
            "check_night_fog_passive" => {
                if using && hp_max(self, owner) / 2 >= hp(self, owner) {
                    self.force_on_passive(s, i, PASSIVE_NIGHT_FOG);
                    self.ents[owner].magnification_hurt_const_damage = 2;
                }
            }
            "use_night_fog_passive" => {
                if pe(self, PASSIVE_NIGHT_FOG) {
                    self.ents[owner].magnification_hurt_const_damage = 1;
                }
            }
            "use_night_fog_passive_damage" => {
                if pe(self, PASSIVE_NIGHT_FOG) && self.ents[owner].current_chara_card_no.is(i) && !self.ents[owner].initiative {
                    let p = pow(self, PASSIVE_NIGHT_FOG);
                    if self.duel.tmp_damage > p {
                        self.duel.tmp_damage = Num::I(p);
                    }
                }
            }
            "finish_night_fog_passive" => self.finish_passive(s, i, PASSIVE_NIGHT_FOG),
            // -------------------------------------------------- 26 double boddy
            "check_double_boddy_passive" => {
                if using && !self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_DOUBLE_BODDY);
                }
            }
            "use_double_boddy_passive" => {
                if pe(self, PASSIVE_DOUBLE_BODDY) && !self.ents[owner].initiative && self.duel.tmp_damage > 0 {
                    let hps = self.get_hps(foe, false);
                    // ((duel.tmp_damage)/2).to_i
                    let d = (self.duel.tmp_damage / 2).to_i();
                    self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_REFLECTION, TARGET_TYPE_RANDOM, 1, false);
                }
            }
            "finish_double_boddy_passive" => self.finish_passive(s, i, PASSIVE_DOUBLE_BODDY),
            // -------------------------------------------------- 27 wit
            "check_wit_passive" => {
                if using {
                    self.check_and_on_passive(s, i, PASSIVE_WIT);
                }
            }
            "use_wit_passive_draw" => {
                if pe(self, PASSIVE_WIT) && hp(self, owner) <= 4 {
                    let rate = WIT_PASSIVE_RATES[(4 - hp(self, owner)).to_i() as usize];
                    for _ in 0..2 {
                        let r = self.rand(100);
                        let card = if r <= rate[0] {
                            MOVE_EVENT_CARDS[4]
                        } else if r <= rate[1] {
                            MOVE_EVENT_CARDS[3]
                        } else if r <= rate[2] {
                            MOVE_EVENT_CARDS[2]
                        } else if r <= rate[3] {
                            MOVE_EVENT_CARDS[1]
                        } else {
                            MOVE_EVENT_CARDS[0]
                        };
                        let d = Obj::EvDeck(owner as u8);
                        if self.replace_event_cards(d, card, 1, true) > 0 {
                            let cards = self.ev(d, "draw_cards_event", vec![V::I(1)]);
                            for c in cards.arr() {
                                self.ev(Obj::Ent(owner as u8), "dealed_event", vec![c.clone()]);
                            }
                            self.ev(Obj::Ent(owner as u8), "special_event_card_dealed_event", vec![cards]);
                        }
                    }
                }
            }
            "use_wit_passive" => {
                if pe(self, PASSIVE_WIT) {
                    let mut v = pow(self, PASSIVE_WIT);
                    if hp(self, owner) < 3 {
                        v += 1;
                    }
                    self.ents[owner].tmp_power += v;
                }
            }
            "finish_wit_passive" => {
                if pe(self, PASSIVE_WIT) {
                    self.off_passive_event(s, i, PASSIVE_WIT);
                }
                self.set_pe(s, i, PASSIVE_WIT, false);
            }
            // -------------------------------------------------- 28 curse care
            "check_curse_care_passive" => {
                if using && !self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_CURSE_CARE);
                    self.set_cv(s, i, "healed", V::B(false));
                    self.set_cv(s, i, "debuffed", V::B(false));
                }
            }
            "use_curse_care_passive" => {
                if pe(self, PASSIVE_CURSE_CARE)
                    && !self.ents[owner].initiative
                    && self.cv(s, i, "healed").truthy()
                    && !self.cv(s, i, "debuffed").truthy()
                {
                    self.debuff_curse_care(s, i);
                }
            }
            "recover_curse_care_passive" => {
                if pe(self, PASSIVE_CURSE_CARE) && !self.ents[owner].initiative && !self.cv(s, i, "healed").truthy() && hp(self, owner) < 5 {
                    if hp(self, owner) > 0 {
                        self.healed_event(owner, 3);
                    }
                    self.set_cv(s, i, "healed", V::B(true));
                    if hp(self, owner) < 1 {
                        self.debuff_curse_care(s, i);
                        self.set_cv(s, i, "debuffed", V::B(true));
                    }
                }
            }
            "finish_curse_care_passive" => self.finish_passive(s, i, PASSIVE_CURSE_CARE),
            // -------------------------------------------------- 29 white light
            "check_white_light_passive" => {
                if using {
                    self.check_and_on_passive(s, i, PASSIVE_WHITE_LIGHT);
                }
            }
            "finish_white_light_passive" => {
                if pe(self, PASSIVE_WHITE_LIGHT) {
                    let n = if self.cur_chara(foe).row.hp == hp(self, foe) { 1 + pow(self, PASSIVE_WHITE_LIGHT) } else { 1 };
                    self.special_deal(owner, n);
                    self.off_passive_event(s, i, PASSIVE_WHITE_LIGHT);
                }
                self.set_pe(s, i, PASSIVE_WHITE_LIGHT, false);
            }
            // -------------------------------------------------- 30/47 carapace break, rock crusher
            "check_carapace_break_passive" | "check_rock_crusher_passive" => {
                let (no, ids): (i64, &[i64]) = if f == "check_carapace_break_passive" { (PASSIVE_CARAPACE_BREAKE, &TURTLES_ID) } else { (PASSIVE_ROCK_CRUSHER, &ROCK_SPIRITS_ID) };
                if using && ids.contains(&self.cur_chara(foe).row.id) {
                    self.check_and_on_passive(s, i, no);
                }
            }
            "use_carapace_break_passive" | "use_rock_crusher_passive" => {
                let (no, ids): (i64, &[i64]) = if f == "use_carapace_break_passive" { (PASSIVE_CARAPACE_BREAKE, &TURTLES_ID) } else { (PASSIVE_ROCK_CRUSHER, &ROCK_SPIRITS_ID) };
                if pe(self, no) && self.ents[owner].initiative && self.duel.tmp_damage > 0 && ids.contains(&self.cur_chara(foe).row.id) {
                    let p = pow(self, no);
                    let d = self.duel.tmp_damage;
                    // (duel.tmp_damage * multi_num).to_i, multi_num is 1.5 for pow 1
                    self.duel.tmp_damage = Num::I(if p == 1 { d.mul_f_to_i(1.5) } else { (d * p).to_i() });
                }
            }
            "finish_carapace_break_passive" => self.finish_passive(s, i, PASSIVE_CARAPACE_BREAKE),
            "finish_rock_crusher_passive" => self.finish_passive(s, i, PASSIVE_ROCK_CRUSHER),
            // -------------------------------------------------- 31 carapace
            "check_carapace_passive" => {
                if using && hp_max(self, owner) / 3 >= hp(self, owner) {
                    self.force_on_passive(s, i, PASSIVE_CARAPACE);
                }
            }
            "use_carapace_passive" => {
                if pe(self, PASSIVE_CARAPACE) {
                    self.ents[owner].tmp_power += pow(self, PASSIVE_CARAPACE);
                }
            }
            "finish_carapace_passive" => self.finish_passive(s, i, PASSIVE_CARAPACE),
            // -------------------------------------------------- 32 resist kamuy
            "check_resist_kamuy_passive" => {
                if using {
                    self.force_on_passive(s, i, PASSIVE_RESIST_KAMUY);
                    self.charas[s][i].status[STATE_SEAL][2] = Num::from(92);
                }
            }
            "check_chara_resist_kamuy_passive" | "restore_resist_kamuy_passive" => {
                if using && self.cur_chara(foe).row.charactor_id == 10 {
                    self.charas[s][i].status[STATE_SEAL][2] = if f == "check_chara_resist_kamuy_passive" { Num::from(75)} else { Num::from(92)};
                }
            }
            // -------------------------------------------------- 33 revisers
            "check_revisers_passive" => {
                if using && self.charas[owner].iter().any(|c| c.row.charactor_id == NOICHROME_ID) {
                    self.force_on_passive(s, i, PASSIVE_REVISERS);
                }
            }
            // -------------------------------------------------- 34 resist wall
            "check_resist_wall_passive" | "check_resist_wall_passive_move" => {
                if f == "check_resist_wall_passive_move" || using {
                    if using && self.ents[owner].distance != 1 {
                        self.check_and_on_passive(s, i, PASSIVE_RESIST_WALL);
                        self.set_all_resist(s, i, 100);
                    } else {
                        self.set_pe(s, i, PASSIVE_RESIST_WALL, false);
                        self.off_passive_event(s, i, PASSIVE_RESIST_WALL);
                        self.set_all_resist(s, i, 0);
                    }
                }
            }
            // -------------------------------------------------- 35 curse sign, 36 loyalty
            "check_curse_sign_passive" => {
                if using {
                    self.force_on_passive(s, i, PASSIVE_CURSE_SIGN);
                }
            }
            "finish_curse_sign_passive" => self.finish_passive(s, i, PASSIVE_CURSE_SIGN),
            "check_loyalty_passive" => {
                if using {
                    self.check_and_on_passive(s, i, PASSIVE_LOYALTY);
                }
            }
            "finish_loyalty_passive" => self.finish_passive(s, i, PASSIVE_LOYALTY),
            // -------------------------------------------------- 37 aiming plus
            "check_aiming_plus_passive" => {
                if using && self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_AIMING_PLUS);
                }
            }
            "use_aiming_plus_passive" => {
                if pe(self, PASSIVE_AIMING_PLUS) && self.fe(s, i, FEAT_AIMING) {
                    self.ents[owner].tmp_power += pow(self, PASSIVE_AIMING_PLUS);
                }
            }
            "finish_aiming_plus_passive" => self.finish_passive(s, i, PASSIVE_AIMING_PLUS),
            // -------------------------------------------------- 38 easing card condition
            "check_easing_card_condition_passive" => {
                if using {
                    self.force_on_passive(s, i, PASSIVE_EASING_CARD_CONDITION);
                    if !self.cv(s, i, "easing_card_condition_passive_used").truthy() {
                        let f_no = pow(self, PASSIVE_EASING_CARD_CONDITION);
                        self.easing_card_condition(s, i, f_no, -1);
                        self.set_cv(s, i, "easing_card_condition_passive_used", V::B(true));
                    }
                }
            }
            // -------------------------------------------------- 39 harvest
            "check_harvest_passive" => {
                if using && hp_max(self, owner) / 2 >= hp(self, owner) {
                    self.check_and_on_passive(s, i, PASSIVE_HARVEST);
                }
            }
            "finish_harvest_passive" => {
                if pe(self, PASSIVE_HARVEST) {
                    let n = pow(self, PASSIVE_HARVEST);
                    let cards = self.ev(Obj::Deck, "draw_cards_event", vec![V::I(n)]);
                    let dealt = cards.cards();
                    for c in cards.arr() {
                        self.ev(Obj::Ent(owner as u8), "dealed_event", vec![c.clone()]);
                    }
                    self.ev(Obj::Ent(owner as u8), "special_dealed_event", vec![cards]);
                    self.off_passive_event(s, i, PASSIVE_HARVEST);
                    let fc = self.ents[foe].current_chara_card_no;
                    for c in dealt {
                        if self.cards[c].u_type != ARW && self.cards[c].b_type != ARW {
                            self.steal_deal(foe, fc.idx(), c);
                        }
                    }
                }
                self.set_pe(s, i, PASSIVE_HARVEST, false);
            }
            // -------------------------------------------------- 40 td
            "check_td_passive" => {
                if using {
                    self.check_and_on_passive(s, i, PASSIVE_TD);
                }
            }
            "finish_td_passive" => {
                if pe(self, PASSIVE_TD) {
                    self.set_pe(s, i, PASSIVE_TD, false);
                    let p = pow(self, PASSIVE_TD);
                    match self.rand(3) {
                        0 => self.buff_self_always(s, i, STATE_ATK_UP, 5, p),
                        1 => self.buff_self_always(s, i, STATE_DEF_UP, 5, p),
                        _ => self.buff_self_always(s, i, STATE_MOVE_UP, 1, p),
                    }
                    self.off_passive_event(s, i, PASSIVE_TD);
                }
            }
            // -------------------------------------------------- 41 moon shine, 55 disaster flame
            "check_moon_shine_passive" | "check_disaster_flame_passive" => {
                let no = if f == "check_moon_shine_passive" { PASSIVE_MOON_SHINE } else { PASSIVE_DISASTER_FLAME };
                if using && self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, no);
                }
            }
            "finish_moon_shine_passive" => {
                if pe(self, PASSIVE_MOON_SHINE) && self.ents[owner].tmp_power > 0 {
                    let p = pow(self, PASSIVE_MOON_SHINE);
                    let dmg = self.discard_foe_cards(s, i, p, |w, c| w.cards[c].u_type == SPC || w.cards[c].b_type == SPC);
                    if dmg > 0 {
                        let se = self.second_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                        self.damaged_event(se, d);
                    }
                    self.off_passive_event(s, i, PASSIVE_MOON_SHINE);
                }
                self.set_pe(s, i, PASSIVE_MOON_SHINE, false);
            }
            "finish_disaster_flame_passive" => {
                if pe(self, PASSIVE_DISASTER_FLAME) && self.ents[owner].tmp_power > 0 {
                    let p = pow(self, PASSIVE_DISASTER_FLAME);
                    self.discard_foe_cards(s, i, p, |_, _| true);
                }
                self.off_passive_event(s, i, PASSIVE_DISASTER_FLAME);
                self.set_pe(s, i, PASSIVE_DISASTER_FLAME, false);
            }
            // -------------------------------------------------- 42 fertility
            "check_fertility_passive" => {
                if using {
                    self.force_on_passive(s, i, PASSIVE_FERTILITY);
                }
            }
            "finish_fertility_passive_pre" => {
                if pe(self, PASSIVE_FERTILITY) {
                    let l = V::A(self.ents[owner].cards.iter().map(|&c| V::Card(c)).collect());
                    self.set_cv(s, i, "fertility_reserved_cards", l);
                }
            }
            "finish_fertility_passive" => {
                if pe(self, PASSIVE_FERTILITY) {
                    let kept = self.cv(s, i, "fertility_reserved_cards").cards();
                    let n = self.ents[owner].cards.iter().filter(|&&c| self.cards[c].get_types().contains(&ARW) && !kept.contains(&c)).count() as i64;
                    if n > 0 {
                        self.buff_self_always(s, i, STATE_ATK_UP, (n + 1) / 2, 1);
                    }
                    self.off_passive_event(s, i, PASSIVE_FERTILITY);
                }
                self.set_pe(s, i, PASSIVE_FERTILITY, false);
                self.set_cv(s, i, "fertility_reserved_cards", V::A(vec![]));
            }
            // -------------------------------------------------- 44 awcs
            "check_awcs_passive" => {
                if using {
                    if !self.cv(s, i, "awcs_stack").truthy() {
                        self.set_cv(s, i, "awcs", V::A(vec![V::I(2), V::I(3)]));
                        self.set_cv(s, i, "awcs_stack", V::I(0));
                    }
                    let stack = self.cv(s, i, "awcs_stack").i() + 1;
                    self.set_cv(s, i, "awcs_stack", V::I(stack));
                    self.force_on_passive(s, i, PASSIVE_AWCS);
                    if self.rand(11 - stack) < 3 {
                        let near = self.cv(s, i, "awcs") == V::A(vec![V::I(2), V::I(3)]);
                        let nv = if near { V::A(vec![V::I(1)]) } else { V::A(vec![V::I(2), V::I(3)]) };
                        self.set_cv(s, i, "awcs", nv);
                        self.set_cv(s, i, "awcs_stack", V::I(0));
                        let m = if near { DUEL_MSGDLG_SWORD_DEF_UP } else { DUEL_MSGDLG_ARROW_DEF_UP };
                        self.ev(Obj::Ent(owner as u8), "duel_message_event", vec![V::I(m)]);
                    } else if self.duel.turn == 0 {
                        self.ev(Obj::Ent(owner as u8), "duel_message_event", vec![V::I(DUEL_MSGDLG_ARROW_DEF_UP)]);
                    }
                }
            }
            "use_awcs_passive_damage" => {
                if pe(self, PASSIVE_AWCS) && self.ents[owner].current_chara_card_no.is(i) && !self.ents[owner].initiative {
                    let d = V::I(self.ents[owner].distance);
                    if !self.cv(s, i, "awcs").arr().contains(&d) {
                        self.duel.tmp_damage *= 2;
                    }
                }
            }
            // -------------------------------------------------- 46 lonsbrough
            "check_lonsbrough_event_passive" => {
                if using {
                    if LONSBROUGH.contains(&self.cur_chara(foe).row.charactor_id) {
                        self.force_on_passive(s, i, PASSIVE_LONSBROUGH_EVENT);
                    } else {
                        self.force_off_passive(s, i, PASSIVE_LONSBROUGH_EVENT);
                    }
                }
            }
            "use_lonsbrough_event_passive_damage" => {
                if pe(self, PASSIVE_LONSBROUGH_EVENT) && self.ents[owner].current_chara_card_no.is(i) && !self.ents[owner].initiative {
                    // (d * 1.5).ceil
                    let d = self.duel.tmp_damage;
                    self.duel.tmp_damage = Num::I((d.f() * 1.5).ceil() as i64);
                }
            }
            // -------------------------------------------------- 48 projection
            "check_projection_passive" => {
                let (h, fh) = (hp(self, owner), hp(self, foe));
                if using && h > 0 && fh > 0 && fh > h {
                    self.force_on_passive(s, i, PASSIVE_PROJECTION);
                    self.healed_event(owner, fh - h);
                }
            }
            "finish_projection_passive" => {
                if pe(self, PASSIVE_PROJECTION) {
                    self.force_off_passive(s, i, PASSIVE_PROJECTION);
                }
            }
            // -------------------------------------------------- 49 damage multiplier
            "check_damage_multiplier_passive" => {
                if using && self.target_charactor_id(s, i) == self.unlight_charactor_id(foe) {
                    self.check_and_on_passive(s, i, PASSIVE_DAMAGE_MULTIPLIER);
                }
            }
            "use_damage_multiplier_passive" => {
                if pe(self, PASSIVE_DAMAGE_MULTIPLIER)
                    && self.ents[owner].initiative
                    && self.duel.tmp_damage > 0
                    && self.target_charactor_id(s, i) == self.unlight_charactor_id(foe)
                {
                    let n = pow(self, PASSIVE_DAMAGE_MULTIPLIER) % 10;
                    let d = self.duel.tmp_damage;
                    // (duel.tmp_damage * gen_multipler_num(pow)).to_i
                    self.duel.tmp_damage = Num::I(if n == 1 { d.mul_f_to_i(1.5) } else { (d * n).to_i() });
                }
            }
            "finish_damage_multiplier_passive" => self.finish_passive(s, i, PASSIVE_DAMAGE_MULTIPLIER),
            // -------------------------------------------------- 50/53 events 2016
            "check_ev201606_passive" | "check_ev201609_passive" => {
                let (no, l): (i64, &[i64]) = if f == "check_ev201606_passive" { (PASSIVE_EV201606, &EVENT_LEADERS201606) } else { (PASSIVE_EV201609, &EVENT_LEADERS201609) };
                if using && l.contains(&self.unlight_charactor_id(foe)) {
                    self.force_on_passive(s, i, no);
                } else {
                    self.force_off_passive(s, i, no);
                }
            }
            "use_ev201606_passive" | "use_ev201609_passive" => {
                let no = if f == "use_ev201606_passive" { PASSIVE_EV201606 } else { PASSIVE_EV201609 };
                if pe(self, no) && !self.ents[owner].initiative && self.ents[foe].tmp_power > 0 {
                    self.ents[foe].tmp_power += pow(self, no);
                }
            }
            "finish_ev201606_passive" => self.finish_passive(s, i, PASSIVE_EV201606),
            "finish_ev201609_passive" => self.finish_passive(s, i, PASSIVE_EV201609),
            // -------------------------------------------------- 52 cooly, 65 burning embers
            "check_cooly_passive" | "check_burning_embers_passive" => {
                let (no, key) = if f == "check_cooly_passive" { (PASSIVE_COOLY, "passive_cooly_card_list") } else { (PASSIVE_BURNING_EMBERS, "passive_burning_embers_card_list") };
                if using && !pe(self, no) {
                    self.set_cv(s, i, key, V::A(vec![]));
                    self.force_on_passive(s, i, no);
                }
            }
            "use_cooly_passive_move" => {
                if pe(self, PASSIVE_COOLY) {
                    self.keep_table_cards(s, i, "passive_cooly_card_list", DEF);
                }
            }
            "use_cooly_passive_attack" => {
                if pe(self, PASSIVE_COOLY) && self.ents[owner].initiative {
                    self.keep_table_cards(s, i, "passive_cooly_card_list", DEF);
                }
            }
            "use_cooly_passive_defense" => {
                if pe(self, PASSIVE_COOLY) && !self.ents[owner].initiative {
                    self.return_kept_card(s, i, "passive_cooly_card_list", PASSIVE_COOLY);
                }
            }
            "use_burning_embers_passive_move" => {
                if pe(self, PASSIVE_BURNING_EMBERS) {
                    self.keep_table_cards(s, i, "passive_burning_embers_card_list", SWD);
                }
            }
            "use_burning_embers_passive_attack" => {
                if pe(self, PASSIVE_BURNING_EMBERS) && !self.ents[owner].initiative {
                    self.keep_table_cards(s, i, "passive_burning_embers_card_list", SWD);
                }
            }
            "use_burning_embers_passive_defense" => {
                if pe(self, PASSIVE_BURNING_EMBERS) && self.ents[owner].initiative {
                    self.return_kept_card(s, i, "passive_burning_embers_card_list", PASSIVE_BURNING_EMBERS);
                }
            }
            // -------------------------------------------------- 56 brambles card
            "check_brambles_card_passive" => {
                if using {
                    self.force_on_passive(s, i, PASSIVE_BRAMBLES_CARD);
                }
            }
            "use_brambles_card_passive" => {
                if self.ents[owner].current_chara_card_no.is(i) && pe(self, PASSIVE_BRAMBLES_CARD) {
                    let dmg = self.ents[owner].move_point.abs().min(2);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, owner, dmg);
                    self.damaged_event_nh(owner, d);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                    self.damaged_event(foe, d);
                }
            }
            "finish_brambles_card_passive" => self.finish_passive(s, i, PASSIVE_BRAMBLES_CARD),
            // -------------------------------------------------- 57 awakening one
            "check_awakening_one_passive" => {
                if using && self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_AWAKENING_ONE);
                }
            }
            "finish_awakening_one_passive" => self.finish_passive(s, i, PASSIVE_AWAKENING_ONE),
            // -------------------------------------------------- 58 servo skull, 59 ev201612
            "check_servo_skull_passive" => {
                if using && self.ents[owner].initiative && hp_max(self, owner) / 2 <= hp(self, owner) {
                    self.force_on_passive(s, i, PASSIVE_SERVO_SKULL);
                } else {
                    self.force_off_passive(s, i, PASSIVE_SERVO_SKULL);
                }
            }
            "check_ev201612_passive" => {
                if using && self.ents[owner].initiative && self.cur_chara(foe).row.kind == CC_KIND_PROFOUND_BOSS {
                    self.force_on_passive(s, i, PASSIVE_EV201612);
                } else {
                    self.force_off_passive(s, i, PASSIVE_EV201612);
                }
            }
            "use_servo_skull_passive" | "use_ev201612_passive" => {
                let no = if f == "use_servo_skull_passive" { PASSIVE_SERVO_SKULL } else { PASSIVE_EV201612 };
                if pe(self, no) {
                    self.ents[owner].tmp_power += pow(self, no);
                }
            }
            "finish_servo_skull_passive" => self.finish_passive(s, i, PASSIVE_SERVO_SKULL),
            "finish_ev201612_passive" => self.finish_passive(s, i, PASSIVE_EV201612),
            // -------------------------------------------------- 60 high protection
            "check_high_protection_passive" => {
                if using && !self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_HIGH_PROTECTION);
                }
            }
            "use_high_protection_passive" => {
                if pe(self, PASSIVE_HIGH_PROTECTION) {
                    let v = self.table_point_check(owner, DEF);
                    self.set_cv(s, i, "high_protection_def_card_point", V::I(v));
                    self.ents[owner].tmp_power += v * pow(self, PASSIVE_HIGH_PROTECTION);
                }
            }
            "finish_high_protection_passive" => {
                if pe(self, PASSIVE_HIGH_PROTECTION) {
                    let v = self.cv(s, i, "high_protection_def_card_point").i();
                    if v > 0 {
                        self.buff_self_always(s, i, STATE_DEF_DOWN, v * 2, 2);
                    }
                }
                self.off_passive_event(s, i, PASSIVE_HIGH_PROTECTION);
                self.set_pe(s, i, PASSIVE_HIGH_PROTECTION, false);
            }
            // -------------------------------------------------- 61 puppet master
            "check_puppet_master_passive" => {
                if using && !self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_PUPPET_MASTER);
                }
            }
            "use_puppet_master_passive" => {
                if pe(self, PASSIVE_PUPPET_MASTER) && self.cur_chara(foe).status[STATE_BIND][1] != 0 {
                    let p = pow(self, PASSIVE_PUPPET_MASTER);
                    for _ in 0..p {
                        if self.ents[foe].cards.is_empty() {
                            break;
                        }
                        let r = self.rand(self.ents[foe].cards.len() as i64) as usize;
                        let c = self.ents[foe].cards[r];
                        self.steal_deal(s, i, c);
                    }
                    for _ in 0..p {
                        if self.ents[foe].table.is_empty() {
                            break;
                        }
                        let r = self.rand(self.ents[foe].table.len() as i64) as usize;
                        let c = self.ents[foe].table.remove(r);
                        self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![V::A(vec![V::Card(c)])]);
                    }
                }
            }
            "finish_puppet_master_passive" => self.finish_passive(s, i, PASSIVE_PUPPET_MASTER),
            // -------------------------------------------------- 62 ogre arm
            "check_ogre_arm_passive" => {
                if using && self.ents[owner].initiative && !stop(self) && self.ents[owner].distance == 1 {
                    self.check_and_on_passive(s, i, PASSIVE_OGRE_ARM);
                }
            }
            "use_ogre_arm_passive" => {
                if pe(self, PASSIVE_OGRE_ARM) && self.ents[owner].initiative && self.duel.tmp_damage > 0 {
                    // `(duel.tmp_damage * pow).to_i`
                    self.duel.tmp_damage = Num::I((self.duel.tmp_damage * pow(self, PASSIVE_OGRE_ARM)).to_i());
                }
            }
            "finish_ogre_arm_passive" => self.finish_passive(s, i, PASSIVE_OGRE_ARM),
            // -------------------------------------------------- 63 crimson will
            "check_crimson_will_passive" => {
                if using && !self.ents[owner].initiative && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_CRIMSON_WILL);
                }
            }
            "use_crimson_will_passive_damage" => {
                if pe(self, PASSIVE_CRIMSON_WILL) && self.duel.tmp_damage >= 1 && self.duel.tmp_damage <= pow(self, PASSIVE_CRIMSON_WILL) {
                    self.buff_self_always(s, i, STATE_BERSERK, 1, 1);
                }
            }
            "finish_crimson_will_passive" => self.finish_passive(s, i, PASSIVE_CRIMSON_WILL),
            // -------------------------------------------------- 64 guardian of life
            "check_guardian_of_life_passive" => {
                if using && !stop(self) {
                    self.check_and_on_passive(s, i, PASSIVE_GUARDIAN_OF_LIFE);
                }
            }
            "use_guardian_of_life_passive_attack" => {
                if pe(self, PASSIVE_GUARDIAN_OF_LIFE) && self.ents[owner].initiative && self.duel.tmp_damage <= 0 {
                    let p = pow(self, PASSIVE_GUARDIAN_OF_LIFE);
                    self.stigmata_add(s, i, p);
                }
            }
            "use_guardian_of_life_passive_defense" => {
                if pe(self, PASSIVE_GUARDIAN_OF_LIFE) && !self.ents[owner].initiative && self.duel.tmp_damage > 0 {
                    let p = pow(self, PASSIVE_GUARDIAN_OF_LIFE);
                    self.stigmata_add(s, i, p);
                }
            }
            "finish_guardian_of_life_passive" => self.finish_passive(s, i, PASSIVE_GUARDIAN_OF_LIFE),
            _ => return None,
        }
        let _ = POINT_CHECK_BATTLE;
        Some(V::Nil)
    }

    fn debuff_curse_care(&mut self, s: usize, i: usize) {
        let p = self.passive_pow(s, i, PASSIVE_CURSE_CARE);
        self.buff_foe(s, i, STATE_ATK_DOWN, p, 2);
        self.buff_foe(s, i, STATE_DEF_DOWN, p, 2);
        self.buff_foe(s, i, STATE_MOVE_DOWN, 1, 2);
    }
}
