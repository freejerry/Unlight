//! Feat functions ported by hand, feats 253- (model/chara_card.rb).

#![allow(unused_imports)]

use super::num::Num;
use super::chara::*;
use super::deck::{ARW, DEF, MOVE, SPC, SWD};
use super::entrant::{DIRECTION_BACKWARD, DIRECTION_CHARA_CHANGE, DIRECTION_FORWARD, DIRECTION_PEND, DIRECTION_STAY, POINT_CHECK_BATTLE, POINT_CHECK_MOVE, TABLE_BATTLE};
use super::feat_table::*;
use super::feats::*;
use super::{Obj, World, V};

/// The feats skill drain puts in place (`COFFIN_*`).
const COFFIN_DAMAGE: i64 = 1264;
const COFFIN_BAD_STATUS: i64 = 1266;
const COFFIN_ATK: i64 = 1265;
const BLESS_MAX: i64 = 3;
/// constants.rb
const FOCUS_EVENT_CARD_MOVE20: i64 = 94;
/// TRANSFORM_TYPE_CAT
const TRANSFORM_TYPE_CAT: i64 = 1;
/// constants.rb DUEL_MSGDLG_CONSTRAINT.
const DUEL_MSGDLG_CONSTRAINT: i64 = 22;
const DUEL_MSGDLG_WEAPON_STATUS_UP: i64 = 23;
/// BAD_STATUS_REVOVARE (HIGH, MID, LOW).
const BAD_STATUS_REVOVARE: [&[usize]; 3] = [
    &[STATE_MOVE_DOWN, STATE_BIND],
    &[STATE_PARALYSIS, STATE_ATK_DOWN, STATE_DEF_DOWN, STATE_POISON, STATE_SEAL, STATE_DARK],
    &[STATE_BERSERK, STATE_STONE],
];
const SHADOW_STITCH_TURNS: [i64; 6] = [1, 4, 7, 10, 13, 16];
const RECALC_FEATS: [i64; 3] = [FEAT_RED_MOON, FEAT_EX_RED_MOON, FEAT_WHITE_MOON];

/// `@<feat>_own_hps` / `@<feat>_foe_hps`.
fn hps_key(key: &str, side: &str) -> &'static str {
    match (key, side) {
        ("three_thunder", "own") => "three_thunder_own_hps",
        ("three_thunder", _) => "three_thunder_foe_hps",
        ("prime_heal", "own") => "prime_heal_own_hps",
        ("prime_heal", _) => "prime_heal_foe_hps",
        ("four_comet", "own") => "four_comet_own_hps",
        _ => "four_comet_foe_hps",
    }
}

/// `Prime.prime?`.
fn is_prime(n: i64) -> bool {
    n >= 2 && (2..).take_while(|d| d * d <= n).all(|d| n % d != 0)
}

impl World {
    /// CharaCard#recheck_battle_point(target, phase), called on target's current card.
    pub(crate) fn recheck_battle_point(&mut self, target: usize, phase: &str) {
        let tc = self.ents[target].current_chara_card_no;
        for f in self.get_feats_list_as_for(target, phase) {
            self.ents[target].reset_feat_on_cards(f);
            self.chara_check_feat(target, tc.idx(), f);
        }
        let d = self.ents[1 - target].distance;
        let un = match &self.charas[target][tc.idx()].target_range {
            Some(r) if !r.is_empty() => !r.contains(&d),
            _ => true,
        };
        self.ents[target].bp_calc_unenabled = un;
        self.point_check(target, POINT_CHECK_BATTLE, false);
    }

    /// `current_weapon_bonus_at(k)`.
    pub(crate) fn cur_weapon_bonus_at(&self, e: usize, k: usize) -> i64 {
        let en = &self.ents[e];
        let cur = en.current_chara_card_no;
        match en.weapon_cards_at(cur.raw()) {
            Some(_) => en.wb_at(cur.raw()).unwrap_or_default()[k],
            None => 0,
        }
    }

    /// `get_effective_weapon_status`.
    pub(crate) fn effective_weapon_status(&self, e: usize) -> i64 {
        if self.ignore_weapon_status(e) {
            return 0;
        }
        let en = &self.ents[e];
        let k = match (en.distance == 1, en.initiative) {
            (true, true) => 0,
            (true, false) => 2,
            (false, true) => 4,
            (false, false) => 6,
        };
        en.wbv(k).unwrap_or(0)
    }

    /// `@<key>["#{turn}"]` as card indexes.
    fn turn_list(&self, s: usize, i: usize, key: &str, turn: i64) -> Option<Vec<usize>> {
        match self.charas[s][i].vars.get(key) {
            Some(V::A(turns)) => turns.iter().find_map(|t| match t {
                V::A(p) if p[0] == V::I(turn) => Some(p[1].cards()),
                _ => None,
            }),
            _ => None,
        }
    }

    fn set_turn_list(&mut self, s: usize, i: usize, key: &'static str, turn: i64, list: Vec<usize>) {
        let mut turns = match self.cv(s, i, key) {
            V::A(t) => t,
            _ => vec![],
        };
        match turns.iter_mut().find(|t| matches!(t, V::A(p) if p[0] == V::I(turn))) {
            Some(V::A(p)) => p[1] = V::A(list.into_iter().map(V::Card).collect()),
            _ => turns.push(V::A(vec![V::I(turn), V::A(list.into_iter().map(V::Card).collect())])),
        }
        self.set_cv(s, i, key, V::A(turns));
    }

    /// `get_feat_nos` (no override feats).
    /// `duel.deck.get_grave_card_count(num)`.
    fn grave_card_count(&self, num: i64) -> i64 {
        self.deck.used.iter().filter(|&&c| self.cards[c].get_value_max(None) >= num).count() as i64
    }

    /// `duel.deck.draw_grave_cards(num, type)` (no event).
    fn draw_grave_cards(&mut self, num: i64, ty: i64) -> Vec<usize> {
        let mut ret = vec![];
        while (ret.len() as i64) < num {
            let mut list: Vec<usize> = self.deck.used.iter().copied().filter(|&c| ty == 0 || self.cards[c].get_types().contains(&ty)).collect();
            if list.is_empty() {
                break;
            }
            self.rng.shuffle(&mut list);
            let c = *list.last().unwrap();
            ret.push(c);
            if let Some(p) = self.deck.used.iter().position(|&x| x == c) {
                self.deck.used.remove(p);
                self.deck.using.push(c);
            }
        }
        ret
    }

    /// `cool_down_feat4_feat`.
    fn cool_down_feat4(&mut self, s: usize, i: usize) {
        self.off_feat_event(s, i, FEAT_FEAT4);
        self.set_cv(s, i, "over_drive", V::B(false));
        self.set_fe(s, i, FEAT_FEAT4, false);
    }

    /// The bless bump of feat1 / feat2: `+= rand(3)` up to BLESS_MAX, or
    /// set_state(1, turn()), then on_buff_event.
    fn bless_bump(&mut self, s: usize, i: usize, rand_turn: bool) {
        if self.charas[s][i].status[STATE_BLESS][1] > 0 {
            let r = self.rand(3);
            let st = &mut self.charas[s][i].status[STATE_BLESS];
            st[1] = (st[1] + r).min(BLESS_MAX);
        } else {
            let t = if rand_turn { self.rand(3) } else { 1 };
            self.set_state(s, i, STATE_BLESS, 1, t);
        }
        let owner = self.charas[s][i].owner;
        let idx = self.ents[owner].current_chara_card_no;
        let v = self.charas[s][i].status[STATE_BLESS];
        self.on_buff_event(s, i, true, idx.raw(), STATE_BLESS, v[0], v[1]);
    }

    /// `@feat_weasel_deff_card_list["#{turn}"]` as card indexes (a card's
    /// clone compares equal to it, so the index stands for both).
    fn weasel_list(&self, s: usize, i: usize, turn: i64) -> Option<Vec<usize>> {
        match self.charas[s][i].vars.get("feat_weasel_deff_card_list") {
            Some(V::A(turns)) => turns.iter().find_map(|t| match t {
                V::A(p) if p[0] == V::I(turn) => Some(p[1].cards()),
                _ => None,
            }),
            _ => None,
        }
    }

    fn set_weasel_list(&mut self, s: usize, i: usize, turn: i64, list: Vec<usize>) {
        let mut turns = match self.cv(s, i, "feat_weasel_deff_card_list") {
            V::A(t) => t,
            _ => vec![],
        };
        turns.retain(|t| !matches!(t, V::A(p) if p[0] == V::I(turn)));
        turns.push(V::A(vec![V::I(turn), V::A(list.into_iter().map(V::Card).collect())]));
        self.set_cv(s, i, "feat_weasel_deff_card_list", V::A(turns));
    }

    /// check_table_weasel_feat_*: remember the foe's defence cards on the table.
    fn weasel_keep_table(&mut self, s: usize, i: usize) {
        if !self.cv(s, i, "feat_weasel_deff_card_list").truthy() {
            self.set_cv(s, i, "feat_weasel_deff_card_list", V::A(vec![]));
        }
        let foe = 1 - self.charas[s][i].owner;
        let turn = self.duel.turn;
        let mut keep = self.weasel_list(s, i, turn).unwrap_or_default();
        for c in self.ents[foe].table.clone() {
            if self.cards[c].u_type == DEF || self.cards[c].b_type == DEF {
                keep.push(c);
            }
        }
        self.set_weasel_list(s, i, turn, keep);
    }

    fn feat_big_bragg_pow(&self, s: usize, i: usize) -> Option<i64> {
        match self.cv(s, i, "feat_big_bragg_pow") {
            V::I(x) => Some(x),
            _ => None,
        }
    }
    /// Entrant#get_same_number_both_sides_table_count(num): [count, move, spc].
    fn same_number_both_sides(&mut self, e: usize, num: i64) -> [i64; 3] {
        let mut r = [0; 3];
        for c in self.ents[e].table.clone() {
            let up = self.cards[c].up();
            let cd = &self.cards[c];
            if cd.u_value == num && cd.b_value == num {
                r[0] += 1;
                let t = if up { cd.u_type } else { cd.b_type };
                if t == MOVE {
                    r[1] += 1;
                }
                if t == SPC {
                    r[2] += 1;
                }
            }
        }
        r
    }

    /// `same_card?(pac, fac)`.
    fn same_card(&self, p: usize, f: usize) -> bool {
        let (a, b) = (&self.cards[p], &self.cards[f]);
        (a.u_type == b.u_type && a.b_type == b.b_type && a.u_value == b.u_value && a.b_value == b.b_value)
            || (a.u_type == b.b_type && a.b_type == b.u_type && a.u_value == b.b_value && a.b_value == b.u_value)
    }

    /// Living cards other than the current one as (index, hp), hp
    /// descending then index ascending.
    fn others_by_hp_desc(&self, e: usize) -> Vec<(usize, Num)> {
        let mut h: Vec<(usize, Num)> = self.get_hps(e, true).into_iter().map(|k| (k, self.ents[e].hit_points[k])).collect();
        h.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap().then(a.0.cmp(&b.0)));
        h
    }

    /// `get_min_values(a)`: the indexes of the smallest values.
    fn min_value_indexes(a: &[Num]) -> Vec<usize> {
        let Some(min) = a.iter().copied().reduce(|x, y| x.min(y)) else { return vec![] };
        a.iter().enumerate().filter(|(_, v)| **v == min).map(|(k, _)| k).collect()
    }

    /// `battle_card_rotate_silence(id, dir)`.
    fn battle_card_rotate_silence(&mut self, e: usize, id: i64, dir: bool) {
        for c in self.ents[e].table.clone() {
            if self.cards[c].id == id {
                self.cards[c].set_up(Some(dir));
            }
        }
    }

    /// The card turning of `finish_burning_tail_feat`: try every card of the
    /// foe's table turned over and turn the one that hurts the foe most.
    fn burning_tail(&mut self, s: usize, i: usize) {
        let foe = 1 - self.charas[s][i].owner;
        let fc = self.ents[foe].current_chara_card_no;
        let mut attack_phase_feats: Vec<i64> = Vec::new();
        for fid in self.get_feat_ids(foe, fc.idx()) {
            let f = super::live::feat(&self.m, fid, "caption");
            if super::live::boot_caption(&self.m, fid).contains("[攻撃:") {
                attack_phase_feats.push(f.row.feat_no);
            }
        }
        let (mut ids, mut feats_nums, mut feats_index_sums, mut powers) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
        for c in self.ents[foe].table.clone() {
            let id = self.cards[c].id;
            let dir = !self.cards[c].up();
            self.battle_card_rotate_silence(foe, id, dir);
            for &f in &attack_phase_feats {
                self.ents[foe].reset_feat_on_cards(f);
                self.chara_check_feat_bg(foe, fc.idx(), f);
            }
            self.point_check_silence(foe, POINT_CHECK_BATTLE);
            let now_on = self.get_enable_feats(foe, fc.idx(), None, foe);
            ids.push(id);
            feats_nums.push(Num::I(now_on.len() as i64));
            let mut sum = 0;
            for key in &now_on {
                for (k, a) in attack_phase_feats.iter().enumerate() {
                    if a == key {
                        sum += k as i64;
                    }
                }
            }
            feats_index_sums.push(Num::I(sum));
            powers.push(self.ents[foe].tmp_power);
            let dir = !self.cards[c].up();
            self.battle_card_rotate_silence(foe, id, dir);
        }
        // Skills first, or power first.
        let guideline: [&Vec<Num>; 3] = if self.cv(s, i, "burning_tail_mode_pow").truthy() {
            [&powers, &feats_nums, &feats_index_sums]
        } else {
            [&feats_nums, &feats_index_sums, &powers]
        };
        let mut selected = Self::min_value_indexes(guideline[0]);
        let mut k = 1;
        while selected.len() > 1 && k < 3 {
            let tmp: Vec<Num> = selected.iter().map(|&idx| guideline[k][idx]).collect();
            selected = Self::min_value_indexes(&tmp).into_iter().map(|j| selected[j]).collect();
            k += 1;
        }
        let pick = selected[self.rand(selected.len() as i64) as usize];
        for c in self.ents[foe].table.clone() {
            if self.cards[c].id == ids[pick] {
                let dir = !self.cards[c].up();
                let args = vec![V::I(ids[pick]), V::I(TABLE_BATTLE), V::I(0), V::B(dir)];
                self.ev(Obj::Ent(foe as u8), "event_card_rotate_action", args);
                break;
            }
        }
        let now_on = self.get_enable_feats(foe, fc.idx(), None, foe);
        for f in attack_phase_feats {
            if !now_on.contains(&f) {
                self.off_feat_event(foe, fc.idx(), f);
            }
        }
    }

    /// `Entrant#convert_to_arrow(type)`: the event cards the table's cards of
    /// that type break up into.
    fn convert_to_arrow(&mut self, e: usize, t: i64) -> Vec<i64> {
        const A1D1: i64 = 88;
        const S1S1: i64 = 89;
        const A1A1: i64 = 90;
        const A1S1: i64 = 91;
        const A1M1: i64 = 92;
        const A1E1: i64 = 93;
        let mut ret = Vec::new();
        for c in self.ents[e].table.clone() {
            let up = self.cards[c].up();
            let a = &self.cards[c];
            if (up && a.u_type == t) || (!up && a.b_type == t) {
                let u_value = if up { a.u_value } else { a.b_value };
                let mut b_value = if up { a.b_value } else { a.u_value };
                let b_type = if up { a.b_type } else { a.u_type };
                for _ in 0..(u_value - b_value).max(0) {
                    ret.push(A1A1);
                }
                if b_value > u_value {
                    if b_type == SWD {
                        for _ in 0..(b_value - u_value) {
                            ret.push(S1S1);
                        }
                    }
                    b_value = u_value;
                }
                for _ in 0..b_value.max(0) {
                    match b_type {
                        DEF => ret.push(A1D1),
                        ARW => ret.push(A1A1),
                        SWD => ret.push(A1S1),
                        MOVE => ret.push(A1M1),
                        SPC => ret.push(A1E1),
                        _ => {}
                    }
                }
            }
        }
        ret.sort();
        ret
    }

    /// `deal_arrow(n, pop)` of the fox zone.
    fn fox_zone_deal_arrow(&mut self, s: usize, i: usize, n: i64, pop: bool) {
        let owner = self.charas[s][i].owner;
        for _ in 0..n {
            let V::A(mut set) = self.cv(s, i, "fox_zone_arrow_set") else { unreachable!() };
            let cid = if pop { set.pop() } else if set.is_empty() { None } else { Some(set.remove(0)) };
            self.set_cv(s, i, "fox_zone_arrow_set", V::A(set));
            let Some(cid) = cid else { panic!("undefined method `max_in_deck' for nil:NilClass") };
            let d = Obj::EvDeck(owner as u8);
            if self.replace_event_cards(d, cid.i(), 1, true) > 0 {
                let cards = self.ev(d, "draw_cards_event", vec![V::I(1)]);
                for c in cards.arr() {
                    self.ev(Obj::Ent(owner as u8), "dealed_event", vec![c.clone()]);
                }
                self.ev(Obj::Ent(owner as u8), "special_event_card_dealed_event", vec![cards]);
            }
        }
    }

    /// `get_battle_table_range(entrant)`.
    fn get_battle_table_range(&mut self, s: usize, i: usize, entrant: bool) -> Vec<i64> {
        let owner = self.charas[s][i].owner;
        let target = if entrant { owner } else { 1 - owner };
        if self.ents[target].initiative {
            let swd = self.get_battle_table_point(target, SWD);
            let arw = self.get_battle_table_point(target, ARW);
            if swd + arw > 0 {
                if swd >= arw {
                    vec![1]
                } else {
                    vec![2, 3]
                }
            } else {
                vec![]
            }
        } else if self.get_battle_table_point(target, DEF) > 0 {
            vec![1, 2, 3]
        } else {
            vec![]
        }
    }

    /// `finish_kirigakure_effect`.
    fn finish_kirigakure_effect(&mut self, s: usize, i: usize) {
        let foe = 1 - self.charas[s][i].owner;
        self.set_fe(s, i, FEAT_KIRIGAKURE, false);
        self.off_feat_event(s, i, FEAT_KIRIGAKURE);
        self.ev(Obj::Chara(s as u8, i as u8), "off_lost_in_the_fog_event", vec![V::B(true)]);
        self.charas[s][i].hiding = false;
        let fc = self.ents[foe].current_chara_card_no;
        self.charas[foe][fc.idx()].check_feat_range_free = false;
        self.ents[foe].bp_calc_range_free = false;
    }

    /// The body of `finish_phantomas_feat` after the feat is used; `false`
    /// where the original returns early.
    fn phantomas(&mut self, s: usize, i: usize) -> bool {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let mut stealed = false;
        if self.ents[foe].has_weapon_status() {
            self.ents[owner].reset_current_weapon_bonus();
            self.ents[owner].set_current_default_weapon_bonus();
            let b = self.ents[foe].current_weapon_bonus8();
            self.ents[owner].add_current_weapon_bonus(b);
            self.ents[foe].reset_current_weapon_bonus();
            self.ents[foe].reset_current_default_weapon_bonus();
            stealed = true;
        } else {
            // ac = foe.cards.shuffle[0]
            let mut aca = self.ents[foe].cards.clone();
            self.rng.shuffle(&mut aca);
            let Some(&ac) = aca.first() else { return false };
            if self.chara_discard(s, i, foe, ac) == 0 {
                return false;
            }
            const SWORD_AP: usize = 0;
            const SWORD_DP: usize = 2;
            const ARROW_AP: usize = 4;
            const ARROW_DP: usize = 6;
            // up_list, in insertion order.
            let mut up: Vec<(usize, i64)> = Vec::new();
            let mut put = |up: &mut Vec<(usize, i64)>, k: usize, v: i64| match up.iter_mut().find(|e| e.0 == k) {
                Some(e) => e.1 = v,
                None => up.push((k, v)),
            };
            let card = self.cards[ac].clone();
            let mut face = |up: &mut Vec<(usize, i64)>, t: i64, v: i64| match t {
                SWD => put(up, SWORD_AP, v),
                ARW => put(up, ARROW_AP, v),
                DEF => {
                    put(up, SWORD_DP, v);
                    put(up, ARROW_DP, v);
                }
                _ => {}
            };
            face(&mut up, card.u_type, card.u_value);
            if card.u_type != card.b_type {
                face(&mut up, card.b_type, card.b_value);
            }
            self.ents[owner].reset_current_weapon_bonus();
            self.ents[owner].set_current_default_weapon_bonus();
            for _ in 0..18 {
                let mut bonus = [0i64; 8];
                let under_nine: Vec<usize> =
                    [SWORD_AP, ARROW_AP, SWORD_DP, ARROW_DP].into_iter().filter(|&k| self.cur_weapon_bonus_at(owner, k) < 9).collect();
                let risable: Vec<usize> = up.iter().filter(|e| e.1 > 0 && under_nine.contains(&e.0)).map(|e| e.0).collect();
                if risable.is_empty() {
                    break;
                }
                let sel = risable[self.rand(risable.len() as i64) as usize];
                for e in up.iter_mut() {
                    let dp = sel == SWORD_DP || sel == ARROW_DP;
                    if (dp && (e.0 == SWORD_DP || e.0 == ARROW_DP)) || (!dp && e.0 == sel) {
                        e.1 -= 1;
                    }
                }
                bonus[sel] += 1;
                self.ents[owner].add_current_weapon_bonus(bonus);
                stealed = true;
            }
        }
        if !self.ents[owner].has_weapon() {
            self.ents[owner].set_dummy_weapon();
        }
        self.ev(Obj::Ent(owner as u8), "update_weapon_event", vec![]);
        self.ev(Obj::Ent(foe as u8), "update_weapon_event", vec![]);
        if stealed {
            self.ev(Obj::Ent(owner as u8), "duel_message_event", vec![V::I(DUEL_MSGDLG_WEAPON_STATUS_UP)]);
            self.ents[owner].special_gem_bonus_multi = 3;
        }
        true
    }

    pub(crate) fn feats_3(&mut self, s: usize, i: usize, f: &str, _args: &[V]) -> Option<V> {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let fe = |w: &World, no: i64| w.fe(s, i, no);
        match f {
            "finish_black_arts_feat" => {
                if fe(self, FEAT_BLACK_ARTS) {
                    self.use_feat_event(s, i, FEAT_BLACK_ARTS);
                    self.set_fe(s, i, FEAT_BLACK_ARTS, false);
                    let p = self.feat_pow(s, i, FEAT_BLACK_ARTS);
                    self.buff_self(s, i, STATE_DEF_UP, p, 3);
                    let t = self.cur_chara(foe).status[STATE_CURSE][1];
                    self.buff_foe(s, i, STATE_CURSE, 1, if t > 0 { (t + 1).to_i()} else { 1 });
                    let alpha = if p == 7 { 10 } else { 5 };
                    let r = self.rand(100);
                    if self.ents[foe].direction == DIRECTION_CHARA_CHANGE && r < 50 + alpha * self.cur_chara(foe).status[STATE_CURSE][1] {
                        self.ent_func(foe, "set_direction", vec![V::I(DIRECTION_PEND)]);
                    }
                }
            }
            "use_blasphemy_curse_feat_damage" => {
                if fe(self, FEAT_BLASPHEMY_CURSE) {
                    let p = self.cur_chara(foe).status[STATE_CURSE][1];
                    if p > 0 {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, p);
                        self.damaged_event(foe, d);
                        self.healed_event(owner, p);
                        let fc = self.ents[foe].current_chara_card_no;
                        self.charas[foe][fc.idx()].status[STATE_CURSE][1] = Num::from(0);
                        let v = self.charas[foe][fc.idx()].status[STATE_CURSE][0];
                        self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", vec![V::B(false), V::I(fc.raw()), V::I(STATE_CURSE as i64), v.v()]);
                    }
                    self.set_fe(s, i, FEAT_BLASPHEMY_CURSE, false);
                }
            }
            "use_end_of_end_feat" => {
                if fe(self, FEAT_END_OF_END) {
                    let v = self.feat_pow(s, i, FEAT_END_OF_END) + self.cur_chara(foe).status[STATE_CURSE][1] * 5;
                    self.ents[owner].tmp_power += v;
                }
            }
            "use_thrones_gate_feat_damage" => {
                if fe(self, FEAT_THRONES_GATE) {
                    self.set_fe(s, i, FEAT_THRONES_GATE, false);
                    if self.duel.turn % self.cur_chara(foe).row.level == 0 {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_DEATH, foe, 0);
                        self.damaged_event(foe, d);
                    }
                }
            }
            "use_ghost_resentment_feat_damage" => {
                if fe(self, FEAT_GHOST_RESENTMENT) {
                    if self.duel.tmp_damage > 0 {
                        let p = self.feat_pow(s, i, FEAT_GHOST_RESENTMENT);
                        self.buff_foe(s, i, STATE_ATK_DOWN, 6, p);
                        self.buff_foe(s, i, STATE_DEF_DOWN, 4, p);
                        self.buff_foe(s, i, STATE_MOVE_DOWN, 1, p);
                    }
                    self.set_fe(s, i, FEAT_GHOST_RESENTMENT, false);
                }
            }
            "use_curse_sword_feat_damage" => {
                if fe(self, FEAT_CURSE_SWORD) {
                    if self.duel.tmp_damage > 0 {
                        let se = self.second_entrant();
                        for k in 0..self.ents[se].hit_points.len() {
                            if self.ents[se].hit_points[k] > 0 && self.set_state(foe, k, STATE_POISON, 1, 3) {
                                let v = self.charas[foe][k].status[STATE_POISON];
                                self.on_buff_event(s, i, false, k as i64, STATE_POISON, v[0], v[1]);
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_CURSE_SWORD, false);
                }
            }
            "finish_curse_sword_feat" => {
                if fe(self, FEAT_CURSE_SWORD) {
                    self.use_feat_event(s, i, FEAT_CURSE_SWORD);
                    self.buff_self(s, i, STATE_POISON, 1, 1);
                }
            }
            "use_rapid_sword_r2_feat" => {
                if fe(self, FEAT_RAPID_SWORD_R2) {
                    let v = self.get_battle_table_point(owner, SWD) + self.feat_pow(s, i, FEAT_RAPID_SWORD_R2);
                    self.ents[owner].tmp_power += v;
                }
            }
            "use_anger_r_feat" => {
                if fe(self, FEAT_ANGER_R) {
                    let m = (self.charas[s][i].row.hp - self.ents[owner].current_hit_point()) * 2 + self.feat_pow(s, i, FEAT_ANGER_R);
                    self.ents[owner].tmp_power += m.min(99);
                }
            }
            "use_volition_deflect_feat" => {
                if fe(self, FEAT_VOLITION_DEFLECT) {
                    self.ents[owner].const_damage_guard = true;
                    self.use_feat_event(s, i, FEAT_VOLITION_DEFLECT);
                }
            }
            "finish_volition_deflect_feat" => {
                if fe(self, FEAT_VOLITION_DEFLECT) {
                    self.ents[owner].const_damage_guard = false;
                    self.set_fe(s, i, FEAT_VOLITION_DEFLECT, false);
                }
            }
            "use_shadow_shot_r_feat" => {
                if fe(self, FEAT_SHAROW_SHOT_R) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_SHAROW_SHOT_R) * self.ents[owner].distance;
                }
            }
            "use_shadow_shot_r_feat_damage" => {
                if fe(self, FEAT_SHAROW_SHOT_R) {
                    if self.duel.tmp_damage > 0 {
                        self.buff_foe(s, i, STATE_PARALYSIS, 1, 3);
                    }
                    self.set_fe(s, i, FEAT_SHAROW_SHOT_R, false);
                }
            }
            "use_burning_tail_feat" => {
                if fe(self, FEAT_BURNING_TAIL) {
                    // owner.greater_check_of_type(ActionCard::SWD, 1)
                    let mut value = 0;
                    let mut ret = false;
                    for c in self.ents[owner].table.clone() {
                        let v = self.cards[c].battle_point(SWD);
                        if v > 0 {
                            value += v;
                        }
                        if value >= 1 {
                            ret = true;
                            break;
                        }
                    }
                    self.set_cv(s, i, "burning_tail_mode_pow", V::B(ret));
                }
            }
            "finish_burning_tail_feat" => {
                if fe(self, FEAT_BURNING_TAIL) {
                    self.use_feat_event(s, i, FEAT_BURNING_TAIL);
                    if !self.ents[foe].table.is_empty() {
                        self.burning_tail(s, i);
                    }
                    self.set_fe(s, i, FEAT_BURNING_TAIL, false);
                }
            }
            "finish_quake_walk_feat" => {
                if fe(self, FEAT_QUAKE_WALK) {
                    self.use_feat_event(s, i, FEAT_QUAKE_WALK);
                    self.set_fe(s, i, FEAT_QUAKE_WALK, false);
                    let d = self.ents[foe].get_direction();
                    if d == Some(DIRECTION_FORWARD) || d == Some(DIRECTION_BACKWARD) {
                        self.ent_func(foe, "set_direction", vec![V::I(DIRECTION_PEND)]);
                    }
                }
            }
            "use_drainage_feat_damage" => {
                if fe(self, FEAT_DRAINAGE) {
                    self.use_feat_event(s, i, FEAT_DRAINAGE);
                    let oc = self.ents[owner].current_chara_card_no;
                    let fc = self.ents[foe].current_chara_card_no;
                    let os = self.charas[owner][oc.idx()].status.clone();
                    for (k, v) in os.iter().enumerate() {
                        if v[1] > 0 && k != STATE_STATE_DOWN && k != STATE_CURSE {
                            self.charas[foe][fc.idx()].status[k][0] = v[0];
                            self.charas[foe][fc.idx()].status[k][1] = v[1];
                            self.on_buff_event(s, i, false, fc.raw(), k, v[0], v[1]);
                        }
                    }
                    self.ev(Obj::Ent(owner as u8), "cured_event", vec![]);
                }
            }
            "use_drainage_feat_const_damage" => {
                if fe(self, FEAT_DRAINAGE) {
                    let hps = self.get_hps(foe, false);
                    self.attribute_party_damage(s, i, foe, hps, 1, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                    self.set_fe(s, i, FEAT_DRAINAGE, false);
                }
            }
            "use_smile_feat" => {
                if fe(self, FEAT_SMILE) {
                    self.ents[owner].tmp_power = Num::I(0);
                }
            }
            "use_smile_feat_damage" => {
                if fe(self, FEAT_SMILE) {
                    self.set_fe(s, i, FEAT_SMILE, false);
                    let p = self.feat_pow(s, i, FEAT_SMILE);
                    self.healed_event(foe, p);
                }
            }
            "use_blutkontamina_feat_damage" => {
                if fe(self, FEAT_BLUTKONTAMINA) {
                    if self.duel.tmp_damage > 0 {
                        let fc = self.ents[foe].current_chara_card_no;
                        let dc = self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT];
                        if dc[1] == 0 {
                            self.buff_foe(s, i, STATE_DEAD_COUNT, 1, 5);
                        } else if dc[1] <= 2 {
                            self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", vec![V::B(false), V::I(fc.raw()), V::I(STATE_DEAD_COUNT as i64), dc[0].v()]);
                            self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][1] = Num::from(0);
                            let d = self.attribute_damage(s, i, ATTRIBUTE_DEATH, foe, 0);
                            self.damaged_event(foe, d);
                        } else {
                            self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][1] -= 2;
                            self.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", vec![V::B(false), V::I(STATE_DEAD_COUNT as i64), dc[0].v()]);
                        }
                    }
                    self.set_fe(s, i, FEAT_BLUTKONTAMINA, false);
                }
            }
            "use_cold_eyes_feat_damage" => {
                if fe(self, FEAT_COLD_EYES) {
                    let d = self.attribute_damage(s, i, ATTRIBUTE_DEATH, foe, 0);
                    self.damaged_event(foe, d);
                    self.set_fe(s, i, FEAT_COLD_EYES, false);
                }
            }
            "use_feat1_feat" => {
                if fe(self, FEAT_FEAT1) {
                    let p = self.feat_pow(s, i, FEAT_FEAT1);
                    self.ents[owner].tmp_power += p;
                    if fe(self, FEAT_FEAT4) {
                        self.ents[owner].tmp_power += p;
                    }
                }
            }
            "use_feat1_feat_damage" => {
                if fe(self, FEAT_FEAT1) {
                    if self.duel.tmp_damage > 0 && fe(self, FEAT_FEAT4) {
                        self.bless_bump(s, i, false);
                    }
                    if fe(self, FEAT_FEAT4) {
                        self.cool_down_feat4(s, i);
                    }
                    self.set_fe(s, i, FEAT_FEAT1, false);
                }
            }
            "finish_feat1_feat" => {
                if fe(self, FEAT_FEAT1) {
                    self.use_feat_event(s, i, FEAT_FEAT1);
                    let reduce = if fe(self, FEAT_FEAT4) { 2 } else { 1 };
                    let fc = self.ents[foe].current_chara_card_no;
                    let min_turn = if self.charas[foe][fc.idx()].row.kind == 7 { 1 } else { 0 };
                    for k in 0..self.charas[foe][fc.idx()].status.len() {
                        let mut n = 0;
                        while self.charas[foe][fc.idx()].status[k][1] > min_turn && n < reduce {
                            self.charas[foe][fc.idx()].status[k][1] -= 1;
                            let v = self.charas[foe][fc.idx()].status[k][0];
                            self.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", vec![V::B(false), V::I(k as i64), v.v()]);
                            if self.charas[foe][fc.idx()].status[k][1] == 0 {
                                let args = vec![V::B(false), V::I(fc.raw()), V::I(k as i64), v.v()];
                                self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", args);
                                if k == STATE_DEAD_COUNT || k == STATE_CONTROL {
                                    let d = self.attribute_damage(s, i, ATTRIBUTE_DEATH, foe, 0);
                                    self.damaged_event(foe, d);
                                }
                            }
                            n += 1;
                        }
                    }
                }
            }
            "finish_feat2_feat" => {
                if fe(self, FEAT_FEAT2) {
                    self.use_feat_event(s, i, FEAT_FEAT2);
                    let p = self.feat_pow(s, i, FEAT_FEAT2);
                    let f4 = fe(self, FEAT_FEAT4);
                    let mut filt = vec![if f4 { 2 } else { p }];
                    if f4 && p == 2 {
                        filt.push(3);
                    }
                    let td = self.duel.tmp_damage;
                    if filt.iter().any(|d| td % *d == 0) {
                        self.duel.tmp_damage = Num::I(0);
                    }
                }
            }
            "use_feat2_feat_damage" => {
                if fe(self, FEAT_FEAT2) {
                    if self.duel.tmp_damage <= 0 && self.cur_chara(owner).row.deck_cost > 20 && fe(self, FEAT_FEAT4) {
                        self.bless_bump(s, i, true);
                    }
                    if fe(self, FEAT_FEAT4) {
                        self.cool_down_feat4(s, i);
                    }
                    self.set_fe(s, i, FEAT_FEAT2, false);
                }
            }
            "finish_feat3_feat" => {
                if fe(self, FEAT_FEAT3) {
                    self.use_feat_event(s, i, FEAT_FEAT3);
                    if fe(self, FEAT_FEAT4) {
                        for k in 0..self.ents[owner].hit_points.len() {
                            if self.ents[owner].hit_points[k] > 0 {
                                self.ev(Obj::Ent(owner as u8), "party_healed_event", vec![V::I(k as i64), V::I(2)]);
                            }
                        }
                        if self.charas[s][i].status[STATE_BLESS][1] > 0 {
                            self.charas[s][i].status[STATE_BLESS][1] -= 1;
                            if self.charas[s][i].status[STATE_BLESS][1] == 0 {
                                self.off_buff_self(s, i, STATE_BLESS);
                            } else {
                                let v = self.charas[s][i].status[STATE_BLESS][0];
                                self.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", vec![V::B(true), V::I(STATE_BLESS as i64), v.v()]);
                            }
                        }
                        self.cool_down_feat4(s, i);
                    } else {
                        self.healed_event(owner, 2);
                    }
                    self.set_fe(s, i, FEAT_FEAT3, false);
                }
            }
            "check_bp_feat4_feat" => {
                if fe(self, FEAT_FEAT4) && self.ents[owner].current_chara_card_no.is(i) && self.cv(s, i, "over_drive_five").truthy() {
                    self.ents[owner].tmp_power *= 2;
                }
            }
            "use_feat4_feat" => {
                if fe(self, FEAT_FEAT4) {
                    self.set_cv(s, i, "over_drive", V::B(true));
                    self.set_cv(s, i, "over_drive_five", V::B(false));
                    self.use_feat_event(s, i, FEAT_FEAT4);
                    self.on_feat_event(s, i, FEAT_FEAT4);
                    let b = self.charas[s][i].status[STATE_BLESS][1];
                    if b > 0 {
                        if b == BLESS_MAX {
                            self.set_cv(s, i, "over_drive_five", V::B(true));
                            self.buff_self(s, i, STATE_SEAL, 1, 1);
                        } else {
                            let p = self.feat_pow(s, i, FEAT_FEAT4);
                            self.charas[s][i].status[STATE_BLESS][1] = (b + p).min(BLESS_MAX);
                            let idx = self.ents[owner].current_chara_card_no;
                            let v = self.charas[s][i].status[STATE_BLESS];
                            self.on_buff_event(s, i, true, idx.raw(), STATE_BLESS, v[0], v[1]);
                        }
                    } else {
                        self.buff_self(s, i, STATE_BLESS, 1, 1);
                    }
                }
            }
            "finish_change_feat4_feat" => {
                if self.cv(s, i, "over_drive").truthy() {
                    self.set_fe(s, i, FEAT_FEAT4, true);
                    self.on_feat_event(s, i, FEAT_FEAT4);
                    self.set_cv(s, i, "over_drive", V::B(false));
                }
            }
            "start_feat4_feat" => {
                self.set_cv(s, i, "over_drive_five", V::B(false));
                self.set_cv(s, i, "over_drive", V::B(false));
            }
            "finish_feat4_feat" => {
                if fe(self, FEAT_FEAT4) {
                    self.cool_down_feat4(s, i);
                    if self.cv(s, i, "over_drive_five").truthy() {
                        self.ev(Obj::Ent(owner as u8), "cured_event", vec![]);
                    }
                    self.set_cv(s, i, "over_drive_five", V::B(false));
                    self.set_cv(s, i, "over_drive", V::B(false));
                }
            }
            "check_table_weasel_feat_move" => {
                if self.feat_pow(s, i, FEAT_WEASEL) != 0 {
                    self.weasel_keep_table(s, i);
                }
            }
            "check_table_weasel_feat_battle" => {
                if !(self.feat_pow(s, i, FEAT_WEASEL) == 0 && self.ents[owner].initiative) {
                    self.weasel_keep_table(s, i);
                }
            }
            "use_weasel_feat_deal" => {
                if self.cv(s, i, "feat_weasel_deff_card_list").truthy() {
                    let t = self.duel.turn - 1;
                    if self.duel.turn > 1 {
                        if let Some(list) = self.weasel_list(s, i, t) {
                            self.ents[owner].table.clear();
                            let deal: Vec<V> = list
                                .into_iter()
                                .filter(|c| !self.deck.deck_cards.contains(&Some(*c)) && !self.ents[foe].cards.contains(c) && !self.ents[owner].cards.contains(c))
                                .map(V::Card)
                                .collect();
                            self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![V::A(deal)]);
                        }
                    }
                }
                self.set_cv(s, i, "feat_weasel_deff_card_list", V::A(vec![]));
            }
            "use_weasel_feat" => {
                if fe(self, FEAT_WEASEL) {
                    self.ents[owner].tmp_power += 2;
                }
            }
            "use_weasel_feat_damage" => {
                if fe(self, FEAT_WEASEL) && !self.ents[owner].initiative {
                    let mut aca = self.ents[foe].cards.clone();
                    self.rng.shuffle(&mut aca);
                    let turn = self.duel.turn;
                    let mut keep = self.weasel_list(s, i, turn).unwrap_or_default();
                    let p0 = self.feat_pow(s, i, FEAT_WEASEL) == 0;
                    for &c in aca.iter().take(8) {
                        let r = self.chara_discard(s, i, foe, c);
                        if p0 && (self.cards[c].u_type == DEF || self.cards[c].b_type == DEF) && r == 1 {
                            keep.push(c);
                        }
                    }
                    self.set_weasel_list(s, i, turn, keep);
                }
            }
            "finish_weasel_feat" => {
                if fe(self, FEAT_WEASEL) && !self.ents[owner].initiative {
                    self.use_feat_event(s, i, FEAT_WEASEL);
                }
            }
            "check_ending_weasel_feat" => {
                if fe(self, FEAT_WEASEL) {
                    self.set_fe(s, i, FEAT_WEASEL, false);
                } else {
                    self.set_cv(s, i, "feat_weasel_deff_card_list", V::A(vec![]));
                }
            }
            "use_dark_profound_feat" => {
                if fe(self, FEAT_DARK_PROFOUND) {
                    self.ents[owner].tmp_power += 4;
                    if self.charas[s][i].using && self.ents[owner].initiative && self.ents[owner].distance == 3 {
                        self.ents[owner].tmp_power += 4 * self.feat_pow(s, i, FEAT_DARK_PROFOUND);
                    }
                }
            }
            "use_dark_profound_feat_bornus" => {
                if fe(self, FEAT_DARK_PROFOUND) && fe(self, FEAT_ABYSS) {
                    self.set_cv(s, i, "feat_abyss_bornus_damage", V::I(1));
                }
            }
            "check_point_karmic_dor_feat" => {
                if fe(self, FEAT_KARMIC_DOR) {
                    let v = self.table_point_check(owner, SPC) >= 8;
                    self.set_cv(s, i, "karmic_dor_eight_and_more", V::B(v));
                }
            }
            "use_karmic_dor_feat" => {
                if fe(self, FEAT_KARMIC_DOR) {
                    self.use_feat_event(s, i, FEAT_KARMIC_DOR);
                    let flip = self.feat_pow(s, i, FEAT_KARMIC_DOR) > 0;
                    let mut k = 0;
                    while k < self.ents[foe].table.len() {
                        let c = self.ents[foe].table[k];
                        let id = self.cards[c].id;
                        let dir = if flip { !self.cards[c].up() } else { self.rand(2) == 1 };
                        let args = vec![V::I(id), V::I(TABLE_BATTLE), V::I(0), V::B(dir)];
                        self.ev(Obj::Ent(foe as u8), "event_card_rotate_action", args);
                        k += 1;
                    }
                }
            }
            "finish_karmic_dor_feat" => {
                if fe(self, FEAT_KARMIC_DOR) {
                    self.set_fe(s, i, FEAT_KARMIC_DOR, false);
                    if self.cv(s, i, "karmic_dor_eight_and_more").truthy() {
                        let mut t = std::mem::take(&mut self.ents[foe].table);
                        t.extend(std::mem::take(&mut self.ents[owner].table));
                        self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![V::A(t.into_iter().map(V::Card).collect())]);
                    }
                    self.set_cv(s, i, "karmic_dor_eight_and_more", V::B(false));
                }
            }
            "use_grace_cocktail_feat" => {
                if fe(self, FEAT_GRACE_COCKTAIL) {
                    self.ents[owner].tmp_power += 4;
                }
            }
            "use_grace_cocktail_feat_damage" => {
                if fe(self, FEAT_GRACE_COCKTAIL) {
                    if self.duel.tmp_damage > 0 {
                        self.buff_foe(s, i, STATE_PARALYSIS, 1, 3);
                    }
                    self.set_fe(s, i, FEAT_GRACE_COCKTAIL, false);
                }
            }
            "finish_grace_cocktail_feat" => {
                if fe(self, FEAT_GRACE_COCKTAIL) {
                    self.use_feat_event(s, i, FEAT_GRACE_COCKTAIL);
                    let cnt = match self.cv(s, i, "feat_grace_cocktail_cnt") {
                        V::I(x) => x + 1,
                        _ => 1,
                    };
                    self.set_cv(s, i, "feat_grace_cocktail_cnt", V::I(cnt));
                    let ra = self.rand(cnt + 1) + cnt;
                    let sa = self.rand(2);
                    let rd = self.rand(cnt + 1) + cnt;
                    let sd = self.rand(2);
                    let on = [(if sa > 0 { STATE_ATK_UP } else { STATE_ATK_DOWN }, ra), (if sd > 0 { STATE_DEF_UP } else { STATE_DEF_DOWN }, rd)];
                    let idx = self.ents[owner].current_chara_card_no;
                    for st in [STATE_ATK_UP, STATE_ATK_DOWN, STATE_DEF_UP, STATE_DEF_DOWN] {
                        if let Some(&(_, v)) = on.iter().find(|x| x.0 == st) {
                            self.buff_self(s, i, st, v, 2);
                        } else if self.charas[owner][idx.idx()].status[st][1] > 0 {
                            let v = self.charas[owner][idx.idx()].status[st][0];
                            let args = vec![V::B(true), V::I(idx.raw()), V::I(st as i64), v.v()];
                            self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", args);
                            self.charas[owner][idx.idx()].status[st][1] = Num::from(0);
                        }
                    }
                }
            }
            "use_land_mine_r_feat" => {
                if fe(self, FEAT_LAND_MINE_R) {
                    self.set_fe(s, i, FEAT_LAND_MINE_R, false);
                    self.use_feat_event(s, i, FEAT_LAND_MINE_R);
                    let p = self.feat_pow(s, i, FEAT_LAND_MINE_R);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, p);
                    self.damaged_event(foe, d);
                }
            }
            "finish_napalm_death_feat" => {
                if fe(self, FEAT_NAPALM_DEATH) {
                    self.set_fe(s, i, FEAT_NAPALM_DEATH, false);
                    self.use_feat_event(s, i, FEAT_NAPALM_DEATH);
                    let total = match self.cv(s, i, "feat_grace_cocktail_cnt") {
                        V::I(x) => x,
                        _ => 0,
                    };
                    let used = match self.cv(s, i, "feat_grace_cocktail_used") {
                        V::I(x) => x,
                        _ => 0,
                    };
                    let n = total - used;
                    if n > 0 {
                        let hps = self.get_hps(foe, false);
                        self.attribute_party_damage(s, i, foe, hps, 2, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, n, false);
                        self.set_cv(s, i, "feat_grace_cocktail_used", V::I(total));
                    }
                }
            }
            "use_suicidal_failure_feat" => {
                if fe(self, FEAT_SUICIDAL_FAILURE) {
                    let v = self.feat_pow(s, i, FEAT_SUICIDAL_FAILURE) * self.get_battle_table_point(owner, SPC);
                    self.ents[owner].tmp_power += v;
                }
            }
            "finish_suicidal_failure_feat" => {
                if fe(self, FEAT_SUICIDAL_FAILURE) {
                    self.set_fe(s, i, FEAT_SUICIDAL_FAILURE, false);
                    self.use_feat_event(s, i, FEAT_SUICIDAL_FAILURE);
                    let b = self.get_battle_table_point(owner, SPC);
                    let p = self.feat_big_bragg_pow(s, i).map_or(b, |x| x + b);
                    self.set_cv(s, i, "feat_big_bragg_pow", V::I(p));
                    let d = self.attribute_damage(s, i, ATTRIBUTE_SELF_INJURY, owner, b);
                    self.damaged_event_nh(owner, d);
                    if self.ents[owner].current_hit_point() <= 0 {
                        self.ev(Obj::Ent(foe as u8), "sealed_event", vec![]);
                    }
                }
            }
            "finish_big_bragg_r_feat" => {
                if fe(self, FEAT_BIG_BRAGG_R) {
                    self.use_feat_event(s, i, FEAT_BIG_BRAGG_R);
                    self.set_fe(s, i, FEAT_BIG_BRAGG_R, false);
                    let p = self.feat_pow(s, i, FEAT_BIG_BRAGG_R);
                    let b = self.feat_big_bragg_pow(s, i);
                    match b {
                        None => {
                            self.buff_foe(s, i, STATE_DEF_DOWN, p, 3);
                        }
                        Some(b) if b < 4 => {
                            self.buff_foe(s, i, STATE_DEF_DOWN, p, 3);
                        }
                        Some(b) if b < 9 => {
                            self.buff_foe(s, i, STATE_DEF_DOWN, p, 3);
                            self.buff_foe(s, i, STATE_ATK_DOWN, 3, 3);
                        }
                        Some(b) if b < 14 => {
                            self.buff_foe(s, i, STATE_DEF_DOWN, p, 3);
                            self.buff_foe(s, i, STATE_ATK_DOWN, p, 3);
                            let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, 1);
                            self.damaged_event(foe, d);
                            self.healed_event(owner, 1);
                        }
                        Some(b) => {
                            self.buff_foe(s, i, STATE_DEF_DOWN, p + 1, 3);
                            self.buff_foe(s, i, STATE_ATK_DOWN, p + 1, 3);
                            let v = if b < 19 { 2 } else { b / 5 };
                            let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, v);
                            self.damaged_event(foe, d);
                            self.healed_event(owner, v);
                        }
                    }
                }
            }
            "use_lets_knife_r_feat" => {
                if fe(self, FEAT_LETS_KNIFE_R) {
                    let v = self.feat_pow(s, i, FEAT_LETS_KNIFE_R) * self.ents[owner].table.len() as i64;
                    self.ents[owner].tmp_power += v;
                }
            }
            "use_prey_feat" => {
                if fe(self, FEAT_PREY) {
                    self.use_feat_event(s, i, FEAT_PREY);
                    self.set_fe(s, i, FEAT_PREY, false);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, 2);
                    self.damaged_event(foe, d);
                    if self.ents[foe].current_hit_point() < 1 {
                        // foe.current_chara_card.set_state(@cc.status[STATE_CHAOS], ...) and
                        // its on_buff_event(false, owner.current_chara_card_no, ...)
                        let p = self.feat_pow(s, i, FEAT_PREY);
                        if self.set_state(s, i, STATE_CHAOS, 1, p) {
                            let fc = self.ents[foe].current_chara_card_no;
                            let idx = self.ents[owner].current_chara_card_no;
                            let v = self.charas[s][i].status[STATE_CHAOS];
                            self.on_buff_event(foe, fc.idx(), false, idx.raw(), STATE_CHAOS, v[0], v[1]);
                        }
                    }
                }
            }
            "use_rumination_feat" => {
                if fe(self, FEAT_RUMINATION) {
                    self.use_feat_event(s, i, FEAT_RUMINATION);
                    self.set_cv(s, i, "feat_rumination_deal_list", V::Nil);
                    if !self.ents[owner].table.is_empty() {
                        let t = std::mem::take(&mut self.ents[owner].table);
                        self.set_cv(s, i, "feat_rumination_deal_list", V::A(t.into_iter().map(V::Card).collect()));
                    }
                    if !self.ents[foe].cards.is_empty() {
                        let tmp = self.ents[foe].cards.clone();
                        let tmp = self.sort_by_rand(tmp);
                        let p = self.feat_pow(s, i, FEAT_RUMINATION);
                        for c in tmp {
                            let cd = &self.cards[c];
                            let ty = [ARW, SWD].contains(&cd.u_type) || [ARW, SWD].contains(&cd.b_type);
                            if ty && (cd.u_value >= p || cd.b_value >= p) {
                                self.steal_deal(s, i, c);
                            }
                        }
                    }
                }
            }
            "finish_rumination_feat" => {
                if fe(self, FEAT_RUMINATION) {
                    let l = self.cv(s, i, "feat_rumination_deal_list");
                    if l.truthy() {
                        self.ev(Obj::Ent(foe as u8), "grave_dealed_event", vec![l]);
                    }
                    self.set_fe(s, i, FEAT_RUMINATION, false);
                }
            }
            "use_pilum_feat" => {
                if fe(self, FEAT_PILUM) {
                    let p = self.feat_pow(s, i, FEAT_PILUM);
                    let sw = self.ent_type_point_table_count(owner, SWD, 5, false);
                    let ar = self.ent_type_point_table_count(owner, ARW, 5, false);
                    self.ents[owner].tmp_power += p + sw * 3 * p + ar * 3 * p;
                }
            }
            "use_pilum_feat_damage" => {
                if fe(self, FEAT_PILUM) {
                    self.set_fe(s, i, FEAT_PILUM, false);
                    let hp = self.ents[foe].current_hit_point();
                    if self.duel.tmp_damage >= hp {
                        self.duel.tmp_damage = hp - 1;
                    }
                }
            }
            "use_fox_shadow_feat" => {
                if fe(self, FEAT_FOX_SHADOW) {
                    let p = self.feat_pow(s, i, FEAT_FOX_SHADOW);
                    let m = if p > 2 { p } else { p + 1 };
                    let r = self.same_number_both_sides(owner, 1);
                    self.ents[owner].tmp_power += p + m * r[0];
                }
            }
            "use_fox_shoot_feat" => {
                if fe(self, FEAT_FOX_SHOOT) {
                    let p = self.feat_pow(s, i, FEAT_FOX_SHOOT);
                    let m = if p > 2 { p } else { p + 1 };
                    let r = self.same_number_both_sides(owner, 1);
                    self.set_cv(s, i, "fox_shoot_feat_paralysis_turn", V::I(r[1]));
                    self.set_cv(s, i, "fox_shoot_feat_poison_turn", V::I(r[2]));
                    self.ents[owner].tmp_power += p * 2 - 2 + m * r[0];
                }
            }
            "use_fox_shoot_feat_damage" => {
                if fe(self, FEAT_FOX_SHOOT) {
                    self.set_fe(s, i, FEAT_FOX_SHOOT, false);
                    if self.duel.tmp_damage > 0 {
                        let pt = self.cv(s, i, "fox_shoot_feat_paralysis_turn").i();
                        if pt > 0 {
                            self.buff_foe(s, i, STATE_PARALYSIS, 1, pt);
                        }
                        let po = self.cv(s, i, "fox_shoot_feat_poison_turn").i();
                        if po > 0 {
                            self.buff_foe(s, i, STATE_POISON, 1, po);
                        }
                    }
                    self.set_cv(s, i, "fox_shoot_feat_paralysis_turn", V::I(0));
                    self.set_cv(s, i, "fox_shoot_feat_poison_turn", V::I(0));
                }
            }
            "check_fox_zone_feat" => {
                self.ents[owner].reset_feat_on_cards(FEAT_FOX_ZONE);
                if self.get_battle_table_point(owner, ARW) > 0 {
                    self.chara_check_feat(s, i, FEAT_FOX_ZONE);
                } else {
                    self.off_feat_event(s, i, FEAT_FOX_ZONE);
                    self.set_fe(s, i, FEAT_FOX_ZONE, false);
                }
                self.point_check(owner, POINT_CHECK_MOVE, false);
            }
            "use_fox_zone_feat" => {
                if fe(self, FEAT_FOX_ZONE) {
                    let set = self.convert_to_arrow(owner, ARW);
                    self.set_cv(s, i, "fox_zone_arrow_set_size", V::I(set.len() as i64));
                    self.set_cv(s, i, "fox_zone_arrow_set", V::A(set.into_iter().map(V::I).collect()));
                    self.use_feat_event(s, i, FEAT_FOX_ZONE);
                    if self.ents[foe].tmp_power > 0 {
                        self.ents[foe].tmp_power -= 1;
                    }
                }
            }
            "use_fox_zone_feat_attack_deal" | "use_fox_zone_feat_defense_deal" => {
                let attack = f == "use_fox_zone_feat_attack_deal";
                if fe(self, FEAT_FOX_ZONE) && (!attack || self.ents[owner].initiative) {
                    let V::A(set) = self.cv(s, i, "fox_zone_arrow_set") else { panic!("undefined method `size' for nil:NilClass") };
                    let size = self.cv(s, i, "fox_zone_arrow_set_size").as_i().unwrap_or(-1);
                    let n = if set.len() as i64 == size { (size + 1) / 2 } else { set.len() as i64 };
                    if n > 0 {
                        self.fox_zone_deal_arrow(s, i, n, attack);
                    }
                }
            }
            "use_arrow_rain_feat" => {
                if fe(self, FEAT_ARROW_RAIN) {
                    let r = self.same_number_both_sides(owner, 1);
                    self.set_cv(s, i, "arrow_rain_feat_num", V::I(r[0]));
                }
            }
            "finish_arrow_rain_feat" => {
                if fe(self, FEAT_ARROW_RAIN) {
                    self.set_fe(s, i, FEAT_ARROW_RAIN, false);
                    self.use_feat_event(s, i, FEAT_ARROW_RAIN);
                    let n = self.cv(s, i, "arrow_rain_feat_num").i().min(self.cur_chara(foe).row.rarity);
                    if n > 0 {
                        let mut par: Vec<usize> = vec![];
                        let mut poi: Vec<usize> = vec![];
                        let se = self.second_entrant();
                        for _ in 0..n {
                            let hps = self.get_hps(se, false);
                            if !hps.is_empty() {
                                let idx = hps[self.rand(hps.len() as i64) as usize];
                                self.attribute_party_damage(s, i, foe, vec![idx], 1, ATTRIBUTE_CONSTANT, TARGET_TYPE_SINGLE, 1, false);
                                if fe(self, FEAT_FOX_SHOOT) {
                                    let pt = self.cv(s, i, "fox_shoot_feat_paralysis_turn").i();
                                    let po = self.cv(s, i, "fox_shoot_feat_poison_turn").i();
                                    if pt > 0 {
                                        if !par.contains(&idx) {
                                            par.push(idx);
                                        }
                                        self.set_cv(s, i, "fox_shoot_feat_paralysis_turn", V::I(pt - 1));
                                    } else if po > 0 {
                                        if !poi.contains(&idx) {
                                            poi.push(idx);
                                        }
                                        self.set_cv(s, i, "fox_shoot_feat_poison_turn", V::I(po - 1));
                                    }
                                }
                            }
                        }
                        for (list, st) in [(par, STATE_PARALYSIS), (poi, STATE_POISON)] {
                            for k in list {
                                if self.set_state(foe, k, st, 1, 1) {
                                    let v = self.charas[foe][k].status[st];
                                    self.on_buff_event(s, i, false, k as i64, st, v[0], v[1]);
                                }
                            }
                        }
                    }
                }
            }
            "use_atemwende_feat" => {
                if fe(self, FEAT_ATEMWENDE) {
                    self.set_cv(s, i, "atemwende_on", V::B(true));
                    self.use_feat_event(s, i, FEAT_ATEMWENDE);
                }
            }
            "finish_change_atemwende_feat" => {
                if self.cv(s, i, "atemwende_on").truthy() {
                    self.set_fe(s, i, FEAT_ATEMWENDE, true);
                    self.on_feat_event(s, i, FEAT_ATEMWENDE);
                }
            }
            "finish_turn_atemwende_feat" => {
                if fe(self, FEAT_ATEMWENDE) {
                    self.set_fe(s, i, FEAT_ATEMWENDE, false);
                    self.set_cv(s, i, "atemwende_on", V::B(false));
                }
            }
            "finish_fadensonnen_feat" => {
                if fe(self, FEAT_FADENSONNEN) {
                    self.use_feat_event(s, i, FEAT_FADENSONNEN);
                    self.set_fe(s, i, FEAT_FADENSONNEN, false);
                    let trigger = if fe(self, FEAT_ATEMWENDE) { 20 * self.feat_pow(s, i, FEAT_ATEMWENDE) } else { 20 };
                    let r = self.rand(100);
                    if trigger > r {
                        let fe_ = self.first_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_COUNTER, foe, 4);
                        self.damaged_event(fe_, d);
                    }
                }
            }
            "finish_lichtzwang_feat" => {
                if fe(self, FEAT_LICHTZWANG) {
                    self.use_feat_event(s, i, FEAT_LICHTZWANG);
                    let trigger = if fe(self, FEAT_ATEMWENDE) { 20 * self.feat_pow(s, i, FEAT_ATEMWENDE) } else { 20 };
                    let mut total = 0;
                    for _ in 0..3 {
                        let r = self.rand(100);
                        if trigger > r {
                            let se = self.second_entrant();
                            let hps = self.get_hps(se, false);
                            if !hps.is_empty() {
                                let idx = hps[self.rand(hps.len() as i64) as usize];
                                self.attribute_party_damage(s, i, foe, vec![idx], 3, ATTRIBUTE_CONSTANT, TARGET_TYPE_SINGLE, 1, false);
                                if fe(self, FEAT_SCHNEEPART) {
                                    total += 3;
                                }
                            }
                        }
                    }
                    let h = total / self.feat_pow(s, i, FEAT_SCHNEEPART);
                    if h > 0 {
                        self.healed_event(owner, h);
                    }
                }
            }
            "use_schneepart_feat_damage" => {
                if fe(self, FEAT_SCHNEEPART) {
                    if self.duel.tmp_damage > 1 && fe(self, FEAT_LICHTZWANG) && self.ents[owner].current_hit_point() > 0 {
                        // Feat.pow(FEAT_SCHNEEPART): the feat number used as a feat id
                        let d = (self.duel.tmp_damage / self.m.feat(FEAT_SCHNEEPART).pow()).to_i();
                        self.healed_event(owner, d);
                    }
                    self.set_fe(s, i, FEAT_SCHNEEPART, false);
                }
            }
            "finish_schneepart_feat" => {
                if fe(self, FEAT_SCHNEEPART) {
                    self.use_feat_event(s, i, FEAT_SCHNEEPART);
                }
            }
            "use_highgate_feat" => {
                if fe(self, FEAT_HIGHGATE) {
                    self.ents[owner].is_highgate = true;
                    self.use_feat_event(s, i, FEAT_HIGHGATE);
                    self.buff_self(s, i, STATE_SEAL, 1, 1);
                    self.set_fe(s, i, FEAT_HIGHGATE, false);
                }
            }
            "use_dorfloft_feat_damage" => {
                if fe(self, FEAT_DORFLOFT) {
                    self.use_feat_event(s, i, FEAT_DORFLOFT);
                    self.set_fe(s, i, FEAT_DORFLOFT, false);
                    let m = self.get_battle_table_point(owner, MOVE);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-m)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-m)]);
                    if self.ents[owner].distance == 1 && !self.instant_kill_guard(foe) {
                        self.buff_foe(s, i, STATE_STOP, 1, 1);
                    }
                }
            }
            "use_lumines_feat" => {
                if fe(self, FEAT_LUMINES) {
                    let v = self.feat_pow(s, i, FEAT_LUMINES) + self.get_battle_table_point(owner, DEF) * 4;
                    self.ents[owner].tmp_power += v;
                }
            }
            "use_lumines_feat_damage" => {
                if fe(self, FEAT_LUMINES) {
                    if self.duel.tmp_damage > 0 {
                        self.buff_foe(s, i, STATE_SEAL, 1, 2);
                    }
                    self.set_fe(s, i, FEAT_LUMINES, false);
                }
            }
            "finish_super_heroine_feat" => {
                if fe(self, FEAT_SUPER_HEROINE) {
                    self.use_feat_event(s, i, FEAT_SUPER_HEROINE);
                    self.set_fe(s, i, FEAT_SUPER_HEROINE, false);
                    let p = self.feat_pow(s, i, FEAT_SUPER_HEROINE);
                    self.buff_self(s, i, STATE_ATK_UP, 6, p);
                    self.buff_self(s, i, STATE_DEF_UP, 4, p);
                    self.buff_self(s, i, STATE_MOVE_UP, 1, p);
                }
            }
            "use_stampede_feat_damage" => {
                if fe(self, FEAT_STAMPEDE) {
                    if self.duel.tmp_damage > 0 {
                        let mut list = vec![(STATE_PARALYSIS, 2), (STATE_POISON, 3), (STATE_SEAL, 2), (STATE_DEAD_COUNT, 4)];
                        if self.cur_chara(foe).status[STATE_DEAD_COUNT][1] > 0 {
                            list.pop();
                        }
                        let cnt = self.rand(2) + 1;
                        let list = self.sort_by_rand(list);
                        for (k, (b, t)) in list.into_iter().enumerate() {
                            self.buff_foe(s, i, b, 1, t);
                            if k as i64 == cnt - 1 {
                                break;
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_STAMPEDE, false);
                }
            }
            "use_death_control2_feat_damage" => {
                if fe(self, FEAT_DEATH_CONTROL2) {
                    self.use_feat_event(s, i, FEAT_DEATH_CONTROL2);
                    if self.duel.tmp_damage > 0 {
                        let fc = self.ents[foe].current_chara_card_no;
                        let fdc = self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][1];
                        let odc = self.cur_chara(owner).status[STATE_DEAD_COUNT][1];
                        let upd = self.charas[s][i].status_update;
                        if fdc == 0 {
                            let t = if self.feat_pow(s, i, FEAT_DEATH_CONTROL2) >= 15 { 4 } else { 5 };
                            self.buff_foe(s, i, STATE_DEAD_COUNT, 1, t);
                        } else {
                            if !(!upd && fdc == 1) {
                                self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][1] -= 1;
                            }
                            let v = self.charas[foe][fc.idx()].status[STATE_DEAD_COUNT][0];
                            self.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", vec![V::B(false), V::I(STATE_DEAD_COUNT as i64), v.v()]);
                            if odc > 0 && odc < 9 {
                                self.charas[s][i].status[STATE_DEAD_COUNT][1] += 1;
                                let v = self.charas[s][i].status[STATE_DEAD_COUNT][0];
                                let idx = self.ents[owner].current_chara_card_no.raw();
                                self.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", vec![V::B(true), V::I(STATE_DEAD_COUNT as i64), v.v(), V::I(idx), V::I(1)]);
                            }
                            if fdc == 1 {
                                if upd {
                                    let v = self.charas[s][i].status[STATE_DEAD_COUNT][0];
                                    self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", vec![V::B(false), V::I(fc.raw()), V::I(STATE_DEAD_COUNT as i64), v.v()]);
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
                    self.set_fe(s, i, FEAT_DEATH_CONTROL2, false);
                }
            }
            "use_kengi_feat" => {
                if fe(self, FEAT_KENGI) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_KENGI);
                    let n = self.ent_type_point_table_count(owner, super::deck::BLNK, 1, true);
                    self.set_cv(s, i, "kengi_feat_count", V::I(n));
                }
            }
            "use_kengi_feat_roll_chancel" => {
                if fe(self, FEAT_KENGI) {
                    self.duel.roll_cancel = true;
                }
            }
            "use_kengi_feat_battle_result" => {
                if fe(self, FEAT_KENGI) {
                    self.use_feat_event(s, i, FEAT_KENGI);
                    let r = self.duel_func("battle_result", vec![]);
                    let mut atk: Vec<i64> = r.arr()[0].arr().iter().map(|v| v.i()).collect();
                    let mut def: Vec<i64> = r.arr()[1].arr().iter().map(|v| v.i()).collect();
                    let mut fumble = 0;
                    for _ in 0..self.cv(s, i, "kengi_feat_count").i() {
                        match def.iter().position(|&e| e > 3) {
                            Some(k) => {
                                def[k] = -1;
                                fumble += 1;
                            }
                            None => break,
                        }
                    }
                    if self.duel.tmp_dice_heads_def > 0 {
                        self.duel.tmp_dice_heads_def -= fumble;
                    }
                    if fe(self, FEAT_HONTOU) {
                        atk = vec![6; atk.len()];
                        self.duel.tmp_dice_heads_atk = atk.len() as i64;
                    }
                    self.rng.shuffle(&mut def);
                    let res = V::A(vec![V::A(atk.into_iter().map(V::I).collect()), V::A(def.into_iter().map(V::I).collect())]);
                    self.duel.tmp_dice = res.clone();
                    self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![res]);
                    let dmg = self.duel.tmp_dice_heads_atk - self.duel.tmp_dice_heads_def;
                    self.duel.tmp_damage = Num::I(dmg.max(0));
                }
            }
            "finish_dokowo_feat" => {
                if fe(self, FEAT_DOKOWO) {
                    self.use_feat_event(s, i, FEAT_DOKOWO);
                    self.set_fe(s, i, FEAT_DOKOWO, false);
                    let d = self.ents[foe].direction;
                    if d == DIRECTION_FORWARD {
                        self.ent_func(foe, "set_direction", vec![V::I(DIRECTION_BACKWARD)]);
                    } else if d == DIRECTION_BACKWARD {
                        self.ent_func(foe, "set_direction", vec![V::I(DIRECTION_FORWARD)]);
                    }
                }
            }
            "finish_mikitta_feat" => {
                if fe(self, FEAT_MIKITTA) {
                    self.use_feat_event(s, i, FEAT_MIKITTA);
                    self.duel.tmp_damage = Num::I(0);
                    self.damaged_event_nh(owner, 1);
                    self.set_fe(s, i, FEAT_MIKITTA, false);
                }
            }
            "use_hontou_feat_roll_chancel" => {
                if fe(self, FEAT_HONTOU) && !fe(self, FEAT_KENGI) {
                    self.duel.roll_cancel = true;
                }
            }
            "use_hontou_feat_battle_result" => {
                if fe(self, FEAT_HONTOU) {
                    self.use_feat_event(s, i, FEAT_HONTOU);
                    if !fe(self, FEAT_KENGI) {
                        let r = self.duel_func("battle_result", vec![]);
                        let n = r.arr()[0].arr().len();
                        let res = V::A(vec![V::A(vec![V::I(6); n]), r.arr()[1].clone()]);
                        self.duel.tmp_dice_heads_atk = n as i64;
                        self.duel.tmp_dice = res.clone();
                        self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![res]);
                        let dmg = self.duel.tmp_dice_heads_atk - self.duel.tmp_dice_heads_def;
                        self.duel.tmp_damage = Num::I(dmg.max(0));
                    }
                }
            }
            "finish_invited_feat" => {
                if fe(self, FEAT_INVITED) {
                    self.use_feat_event(s, i, FEAT_INVITED);
                    self.set_fe(s, i, FEAT_INVITED, false);
                    let p = self.feat_pow(s, i, FEAT_INVITED);
                    let cards = self.ev(Obj::Deck, "draw_low_cards_event", vec![V::I(p)]);
                    for c in cards.arr() {
                        self.ev(Obj::Ent(owner as u8), "dealed_event", vec![c.clone()]);
                    }
                    self.ev(Obj::Ent(owner as u8), "special_dealed_event", vec![cards]);
                }
            }
            "use_through_hand_feat" => {
                if fe(self, FEAT_THROUGH_HAND) {
                    self.use_feat_event(s, i, FEAT_THROUGH_HAND);
                    self.set_fe(s, i, FEAT_THROUGH_HAND, false);
                    let p = self.feat_pow(s, i, FEAT_THROUGH_HAND);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, p);
                    self.damaged_event(foe, d);
                    if self.ents[owner].current_hit_point() > 0 {
                        self.healed_event(owner, 1);
                    }
                }
            }
            "finish_prof_breath_feat" => {
                if fe(self, FEAT_PROF_BREATH) {
                    self.use_feat_event(s, i, FEAT_PROF_BREATH);
                    self.set_fe(s, i, FEAT_PROF_BREATH, false);
                    let d = Obj::EvDeck(owner as u8);
                    if self.replace_event_cards(d, FOCUS_EVENT_CARD_MOVE20, 1, true) > 0 {
                        let cards = self.ev(d, "draw_cards_event", vec![V::I(1)]);
                        for c in cards.arr() {
                            self.ev(Obj::Ent(owner as u8), "dealed_event", vec![c.clone()]);
                        }
                        self.ev(Obj::Ent(owner as u8), "special_event_card_dealed_event", vec![cards]);
                    }
                }
            }
            "use_seven_wish_feat" => {
                if fe(self, FEAT_SEVEN_WISH) {
                    let v = self.get_battle_table_point(owner, SPC) + 1;
                    self.set_cv(s, i, "seven_wish_feat_pow", V::I(v));
                }
            }
            "use_seven_wish_feat_damage" => {
                if fe(self, FEAT_SEVEN_WISH) {
                    let k = self.cur_chara(foe).row.kind;
                    if self.ents[owner].current_hit_point() <= self.feat_pow(s, i, FEAT_SEVEN_WISH) && k != 6 && k != 7 {
                        let fc = self.ents[foe].current_chara_card_no;
                        let t = self.cv(s, i, "seven_wish_feat_pow").i();
                        self.set_special_state(foe, fc.idx(), SPECIAL_STATE_CAT, 1, t);
                        self.on_transform_sequence(s, i, false, TRANSFORM_TYPE_CAT);
                    }
                    self.use_feat_event(s, i, FEAT_SEVEN_WISH);
                    self.set_fe(s, i, FEAT_SEVEN_WISH, false);
                }
            }
            "use_thirteen_eyes_r_feat" => {
                if fe(self, FEAT_THIRTEEN_EYES_R) {
                    self.ents[owner].tmp_power = Num::I(13);
                    self.ents[foe].tmp_power = Num::I(0);
                }
            }
            "finish_thirteen_eyes_r_feat" => {
                if fe(self, FEAT_THIRTEEN_EYES_R) {
                    self.use_feat_event(s, i, FEAT_THIRTEEN_EYES_R);
                    self.ents[owner].tmp_power = Num::I(13);
                    self.ents[foe].tmp_power = Num::I(0);
                    self.ev(Obj::Ent(owner as u8), "point_rewrite_event", vec![]);
                    self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                }
            }
            "use_thirteen_eyes_r_feat_damage" => {
                if fe(self, FEAT_THIRTEEN_EYES_R) {
                    self.set_fe(s, i, FEAT_THIRTEEN_EYES_R, false);
                    if self.duel.tmp_damage <= self.feat_pow(s, i, FEAT_THIRTEEN_EYES_R) {
                        let rec = self.duel.tmp_damage;
                        let dice = self.duel_func("battle_result", vec![]);
                        self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![dice]);
                        let msg = V::S(self.duel.tmp_damage.to_string());
                        self.ev(Obj::Ent(owner as u8), "special_message_event", vec![V::S("EX_THIRTEEN_EYES".into()), msg]);
                        self.duel.tmp_damage += rec;
                    }
                }
            }
            "use_thorn_care_r_feat" => {
                if fe(self, FEAT_THORN_CARE_R) {
                    let v = self.table_point_check(owner, MOVE) * self.feat_pow(s, i, FEAT_THORN_CARE_R);
                    self.ents[owner].tmp_power += v;
                }
            }
            "use_thorn_care_r_feat_damage" => {
                if fe(self, FEAT_THORN_CARE_R) {
                    if self.duel.tmp_damage <= 0 {
                        self.buff_self(s, i, STATE_ATK_UP, 4, 3);
                        self.buff_self(s, i, STATE_DEF_UP, 4, 3);
                    }
                    self.set_fe(s, i, FEAT_THORN_CARE_R, false);
                }
            }
            "use_liberating_sword_r_feat_damage" => {
                if fe(self, FEAT_LIBERATING_SWORD_R) {
                    let n = self.cur_chara(foe).status.iter().filter(|x| x[1] > 0).count() + self.charas[s][i].status.iter().filter(|x| x[1] > 0).count();
                    let dmg = (n as i64 * 3) / 2;
                    let se = self.second_entrant();
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                    self.damaged_event(se, d);
                    self.set_fe(s, i, FEAT_LIBERATING_SWORD_R, false);
                }
            }
            "use_curse_sword_r_feat_damage" => {
                if fe(self, FEAT_CURSE_SWORD_R) {
                    if self.duel.tmp_damage > 0 {
                        let se = self.second_entrant();
                        for k in 0..self.ents[se].hit_points.len() {
                            if self.ents[se].hit_points[k] > 0 {
                                let poison = if self.charas[s][i].status[STATE_POISON2][1] > 0 { STATE_POISON2 } else { STATE_POISON };
                                if self.set_state(foe, k, poison, 1, 3) {
                                    let v = self.charas[foe][k].status[poison];
                                    self.on_buff_event(s, i, false, k as i64, poison, v[0], v[1]);
                                }
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_CURSE_SWORD_R, false);
                }
            }
            "finish_curse_sword_r_feat" => {
                if fe(self, FEAT_CURSE_SWORD_R) {
                    self.use_feat_event(s, i, FEAT_CURSE_SWORD_R);
                    let t = self.charas[s][i].status[STATE_POISON][1];
                    if t > 0 {
                        self.buff_self(s, i, STATE_POISON2, 1, t);
                    } else {
                        self.buff_self(s, i, STATE_POISON, 1, 2);
                    }
                }
            }
            "use_flame_ring_feat" => {
                if fe(self, FEAT_FLAME_RING) {
                    let st = self.cur_chara(foe).status.clone();
                    if st[STATE_ATK_DOWN][1] > 0 {
                        self.ents[owner].tmp_power += st[STATE_ATK_DOWN][0];
                    }
                    if st[STATE_DEF_DOWN][1] > 0 {
                        self.ents[owner].tmp_power += st[STATE_DEF_DOWN][0];
                    }
                    if st[STATE_STATE_DOWN][1] > 0 {
                        self.ents[owner].tmp_power += st[STATE_STATE_DOWN][1] * 2;
                    }
                }
            }
            "finish_flame_ring_feat" => {
                if fe(self, FEAT_FLAME_RING) {
                    self.use_feat_event(s, i, FEAT_FLAME_RING);
                    let p = self.feat_pow(s, i, FEAT_FLAME_RING);
                    for e in [foe, owner] {
                        if self.ents[e].cards.len() as i64 > p {
                            let mut aca = self.ents[e].cards.clone();
                            self.rng.shuffle(&mut aca);
                            let n = self.ents[e].cards.len() as i64 - p;
                            for &c in aca.iter().take(n as usize) {
                                self.chara_discard(s, i, e, c);
                            }
                        }
                    }
                }
                self.set_fe(s, i, FEAT_FLAME_RING, false);
            }
            "use_piano_feat_damage" => {
                if fe(self, FEAT_PIANO) {
                    let n = self.ents[foe].table.len() as i64;
                    if n > 0 {
                        self.buff_foe(s, i, STATE_ATK_DOWN, n, 2);
                    }
                }
            }
            "finish_next_ona_ball_feat" => {
                if fe(self, FEAT_ONA_BALL) {
                    self.use_feat_event(s, i, FEAT_ONA_BALL);
                    let mv: &[i64] = match self.ents[owner].distance {
                        1 => &[1, 2],
                        2 => &[-1, 1],
                        3 => &[-1, -2],
                        _ => &[],
                    };
                    let mp = mv[self.rand(mv.len() as i64) as usize];
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(mp)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(mp)]);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, mp.abs());
                    self.damaged_event(foe, d);
                }
                self.set_fe(s, i, FEAT_ONA_BALL, false);
            }
            "finish_violent_feat" => {
                if fe(self, FEAT_VIOLENT) && self.ents[owner].initiative {
                    self.use_feat_event(s, i, FEAT_VIOLENT);
                    let times = if self.ents[owner].current_hit_point() <= self.cur_chara(owner).row.hp / 2 { 3 } else { 1 };
                    for _ in 0..times {
                        let se = self.second_entrant();
                        let hps = self.get_hps(se, false);
                        if !hps.is_empty() {
                            let t = hps[self.rand(hps.len() as i64) as usize];
                            // (foe.hit_points[target_index]/2).to_i
                            let d = (self.ents[foe].hit_points[t] / 2).to_i();
                            self.attribute_party_damage(s, i, foe, vec![t], d, ATTRIBUTE_HALF, TARGET_TYPE_SINGLE, 1, false);
                        }
                    }
                }
            }
            "use_balance_life_feat" => {
                if fe(self, FEAT_BALANCE_LIFE) {
                    let n = self.get_hps(owner, false).len() as i64;
                    self.ents[owner].tmp_power += n * 3;
                }
            }
            "use_balance_life_feat_damage" => {
                if fe(self, FEAT_BALANCE_LIFE) {
                    self.set_fe(s, i, FEAT_BALANCE_LIFE, false);
                    let hps = self.others_by_hp_desc(owner);
                    if hps.is_empty() {
                        return Some(V::Nil);
                    }
                    let td = self.duel.tmp_damage;
                    if td > 0 {
                        let n = hps.len() as i64 + 1;
                        // d = (tmp_damage / (hps.size + 1)).to_i
                        let d = (td / n).to_i();
                        let p = self.feat_pow(s, i, FEAT_BALANCE_LIFE);
                        let mut m = if p < 2 { td % n } else { Num::I(0) };
                        self.duel.tmp_damage = Num::I(d);
                        for (k, hp) in hps {
                            let mut dd = if m > 0 {
                                m -= 1;
                                Num::I(d + 1)
                            } else {
                                Num::I(d)
                            };
                            if p > 2 && hp <= dd {
                                dd = hp - 1;
                            }
                            self.attribute_party_damage(s, i, owner, vec![k], dd, ATTRIBUTE_CONSTANT, TARGET_TYPE_SINGLE, 1, false);
                        }
                    }
                }
            }
            "check_lifetime_sound_feat" => {
                self.ents[owner].reset_feat_on_cards(FEAT_LIFETIME_SOUND);
                if self.get_battle_table_point(owner, SPC) > 0 {
                    self.chara_check_feat(s, i, FEAT_LIFETIME_SOUND);
                } else {
                    self.off_feat_event(s, i, FEAT_LIFETIME_SOUND);
                    self.set_fe(s, i, FEAT_LIFETIME_SOUND, false);
                }
                self.point_check(owner, POINT_CHECK_BATTLE, false);
            }
            "use_lifetime_sound_feat" => {
                if fe(self, FEAT_LIFETIME_SOUND) {
                    let others = self.get_hps(owner, true).len();
                    let sp = self.get_battle_table_point(owner, SPC);
                    self.set_cv(s, i, "lifetime_sound_sp_count", V::I(sp));
                    if others > 0 {
                        self.ents[owner].tmp_power += sp * 4;
                    }
                }
            }
            "finish_lifetime_sound_feat" => {
                if fe(self, FEAT_LIFETIME_SOUND) {
                    self.use_feat_event(s, i, FEAT_LIFETIME_SOUND);
                    let save = if self.feat_pow(s, i, FEAT_LIFETIME_SOUND) > 0 { 1 } else { 0 };
                    let hps = self.others_by_hp_desc(owner);
                    let mut absorb = Num::I(0);
                    if let Some(&(k, hp)) = hps.first() {
                        let cnt = self.cv(s, i, "lifetime_sound_sp_count").i();
                        absorb = if hp - save < cnt { hp - save } else { Num::I(cnt) };
                        if absorb > 0 {
                            self.attribute_party_damage(s, i, owner, vec![k], absorb, ATTRIBUTE_CONSTANT, TARGET_TYPE_SINGLE, 1, true);
                        }
                    }
                    if absorb > 0 {
                        self.healed_event(owner, absorb);
                    }
                }
            }
            "use_coma_white_feat" => {
                if fe(self, FEAT_COMA_WHITE) {
                    let en = &self.ents[owner];
                    let d = (0..en.hit_points.len())
                        .filter(|&k| en.hit_points[k] > 0)
                        .fold(Num::I(0), |a, k| a + (en.hit_points_max[k] - en.hit_points[k]));
                    self.ents[owner].tmp_power += d;
                }
            }
            "check_goes_to_dark_feat" => {
                self.ents[owner].reset_feat_on_cards(FEAT_GOES_TO_DARK);
                if !self.cv(s, i, "goes_to_dark_used").truthy() {
                    self.chara_check_feat(s, i, FEAT_GOES_TO_DARK);
                }
                self.point_check(owner, POINT_CHECK_MOVE, false);
            }
            "finish_goes_to_dark_feat" => {
                if fe(self, FEAT_GOES_TO_DARK) && !self.get_hps(owner, false).is_empty() {
                    self.set_cv(s, i, "goes_to_dark_used", V::B(true));
                    self.use_feat_event(s, i, FEAT_GOES_TO_DARK);
                    { let v = self.ents[owner].cards_max - 1; self.set_cards_max(owner, v); }
                    let cur = self.ents[owner].current_chara_card_no;
                    let dead: Vec<usize> = (0..self.ents[owner].hit_points.len()).filter(|&k| !cur.is(k) && self.ents[owner].hit_points[k] < 1).collect();
                    for k in dead {
                        self.ev(Obj::Ent(owner as u8), "revive_event", vec![V::I(k as i64), V::I(1)]);
                        self.set_state(owner, k, STATE_CONTROL, 1, 2);
                        let v = self.charas[owner][k].status[STATE_CONTROL];
                        self.on_buff_event(s, i, true, k as i64, STATE_CONTROL, v[0], v[1]);
                        let cid = self.charas[owner][k].row.charactor_id;
                        let revisers = self.m.chara_attribute_includes(cid, "revisers");
                        if !revisers && self.set_state(owner, k, STATE_SEAL, 1, 3) {
                            let v = self.charas[owner][k].status[STATE_SEAL];
                            self.on_buff_event(s, i, true, k as i64, STATE_SEAL, v[0], v[1]);
                        }
                    }
                }
                self.set_fe(s, i, FEAT_GOES_TO_DARK, false);
            }
            "finish_hassen_feat" => {
                if fe(self, FEAT_HASSEN) {
                    self.use_feat_event(s, i, FEAT_HASSEN);
                    let mut l = vec![STATE_ATK_UP, STATE_DEF_UP];
                    let (a, d) = (self.charas[s][i].status[STATE_ATK_UP][1], self.charas[s][i].status[STATE_DEF_UP][1]);
                    if a == d {
                        self.rng.shuffle(&mut l);
                    } else if a > d {
                        l.reverse();
                    }
                    let p = self.feat_pow(s, i, FEAT_HASSEN);
                    self.buff_self(s, i, l[0], p, 3);
                    let se = self.second_entrant();
                    let dm = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, 1);
                    self.damaged_event(se, dm);
                    self.set_fe(s, i, FEAT_HASSEN, false);
                }
            }
            "use_handled_slash_r_feat" => {
                if fe(self, FEAT_HANDLED_SLASH_R) {
                    self.ents[owner].tmp_power += 5;
                }
            }
            "use_handled_slash_r_feat_damage" => {
                if fe(self, FEAT_HANDLED_SLASH_R) {
                    let (a, d) = (self.charas[s][i].status[STATE_ATK_UP][1] > 0, self.charas[s][i].status[STATE_DEF_UP][1] > 0);
                    let add = if a && d {
                        self.feat_pow(s, i, FEAT_HANDLED_SLASH_R) - 1
                    } else if a || d {
                        1 + self.rand(2)
                    } else {
                        0
                    };
                    let (mut ta, mut td) = (self.duel.tmp_dice_heads_atk, self.duel.tmp_dice_heads_def);
                    for _ in 0..add {
                        let rec = self.duel.tmp_damage;
                        let dice = self.duel_func("battle_result", vec![]);
                        self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![dice]);
                        self.duel.tmp_damage += rec;
                        ta += self.duel.tmp_dice_heads_atk;
                        td += self.duel.tmp_dice_heads_def;
                    }
                    self.duel.tmp_dice_heads_atk = ta;
                    self.duel.tmp_dice_heads_def = td;
                    self.set_fe(s, i, FEAT_HANDLED_SLASH_R, false);
                }
            }
            "check_rakshasa_stance_state_change" => {
                if fe(self, FEAT_RAKSHASA_STANCE) {
                    self.ents[owner].rakshasa = true;
                    self.on_feat_event(s, i, FEAT_RAKSHASA_STANCE);
                }
            }
            "on_rakshasa_stance_feat" => {
                if self.charas[s][i].using && fe(self, FEAT_RAKSHASA_STANCE) {
                    self.ents[owner].rakshasa = true;
                }
            }
            "use_rakshasa_stance_feat_result" => {
                if self.charas[s][i].using && self.ents[owner].initiative && fe(self, FEAT_RAKSHASA_STANCE) {
                    self.duel.tmp_damage *= 2;
                }
            }
            "off_rakshasa_stance_feat" => {
                if self.charas[s][i].using && fe(self, FEAT_RAKSHASA_STANCE) {
                    self.ents[owner].rakshasa = false;
                }
            }
            "finish_rakshasa_stance_feat" => {
                if self.charas[s][i].using && fe(self, FEAT_RAKSHASA_STANCE) {
                    self.ents[owner].rakshasa = false;
                    self.set_fe(s, i, FEAT_RAKSHASA_STANCE, false);
                }
            }
            "use_obituary_feat" => {
                if fe(self, FEAT_OBITUARY) {
                    let cur = self.ents[owner].current_chara_card_no;
                    let n = self.ents[foe].hit_points.iter().filter(|h| **h == 0).count()
                        + (0..self.ents[owner].hit_points.len()).filter(|&k| !cur.is(k) && self.ents[owner].hit_points[k] == 0).count();
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_OBITUARY) * n as i64;
                }
            }
            "use_obituary_feat_damage" => {
                if fe(self, FEAT_OBITUARY) {
                    if self.duel.tmp_damage > 0 {
                        self.edecks[foe].deck_cards.push(None);
                    }
                    self.set_fe(s, i, FEAT_OBITUARY, false);
                }
            }
            "use_solvent_rain_r_feat" => {
                if fe(self, FEAT_SOLVENT_RAIN_R) {
                    let n = self.ents[owner].table.len() + self.ents[foe].table.len();
                    let mut p = 10;
                    if n >= 10 {
                        p += 10;
                    }
                    if n >= 15 {
                        p += 15;
                    }
                    self.ents[owner].tmp_power += p;
                }
            }
            "check_kirigakure_feat_foe" => {
                if fe(self, FEAT_KIRIGAKURE) {
                    let phase = if self.ents[foe].initiative { PHASE_ATTACK } else { PHASE_DEFENSE };
                    let fc = self.ents[foe].current_chara_card_no;
                    if self.get_enable_feats(foe, fc.idx(), Some(phase), foe).is_empty() {
                        let range = self.get_battle_table_range(s, i, false);
                        let r = V::A(range.into_iter().map(V::I).collect());
                        self.ev(Obj::Chara(foe as u8, fc.idx() as u8), "in_the_fog_event", vec![V::B(true), r]);
                    }
                }
            }
            "use_kirigakure_feat_calc" => {
                if fe(self, FEAT_KIRIGAKURE) {
                    self.ents[owner].seconds = self.ents[owner].tmp_power > 0;
                    // owner.get_type_point_cards_both_faces(ActionCard::MOVE)
                    let mut p = 0;
                    for &c in &self.ents[owner].cards {
                        let card = &self.cards[c];
                        if card.u_type == MOVE {
                            p += card.u_value;
                        } else if card.b_type == MOVE {
                            p += card.b_value;
                        }
                    }
                    if self.feat_pow(s, i, FEAT_KIRIGAKURE) == 2 {
                        p += 1;
                    }
                    self.ents[owner].tmp_power = Num::I(p);
                }
            }
            "use_kirigakure_feat" => {
                if fe(self, FEAT_KIRIGAKURE) {
                    self.use_feat_event(s, i, FEAT_KIRIGAKURE);
                    self.on_feat_event(s, i, FEAT_KIRIGAKURE);
                    self.ents[owner].hiding_was_finished = false;
                    if self.ents[owner].direction != DIRECTION_CHARA_CHANGE {
                        self.set_cv(s, i, "kirigakure_cc_selected", V::B(false));
                        self.ev(Obj::Ent(owner as u8), "set_field_status_event", vec![V::I(super::entrant::FIELD_FOG as i64), V::I(1), V::I(1)]);
                    } else {
                        self.set_cv(s, i, "kirigakure_cc_selected", V::B(true));
                    }
                }
            }
            "use_kirigakure_feat_det_change" => {
                if fe(self, FEAT_KIRIGAKURE) {
                    if self.cv(s, i, "kirigakure_cc_selected").truthy() {
                        self.on_feat_event(s, i, FEAT_KIRIGAKURE);
                        self.ev(Obj::Ent(owner as u8), "set_field_status_event", vec![V::I(super::entrant::FIELD_FOG as i64), V::I(1), V::I(1)]);
                    }
                    self.ev(Obj::Chara(s as u8, i as u8), "on_lost_in_the_fog_event", vec![V::B(true)]);
                    self.charas[s][i].hiding = true;
                    let fc = self.ents[foe].current_chara_card_no;
                    self.charas[foe][fc.idx()].check_feat_range_free = true;
                    self.ents[foe].bp_calc_range_free = true;
                }
            }
            "use_kirigakure_feat_phase_init" => {
                if fe(self, FEAT_KIRIGAKURE) && self.charas[s][i].hiding {
                    let fc = self.ents[foe].current_chara_card_no;
                    self.ev(Obj::Chara(foe as u8, fc.idx() as u8), "in_the_fog_event", vec![V::B(true), V::A(vec![])]);
                    self.charas[foe][fc.idx()].check_feat_range_free = true;
                    self.ents[foe].bp_calc_range_free = true;
                }
            }
            "finish_kirigakure_feat_owner_damaged" => {
                if fe(self, FEAT_KIRIGAKURE) && self.charas[s][i].hiding && self.ents[owner].determined_damage > 0 {
                    self.finish_kirigakure_effect(s, i);
                }
            }
            "finish_kirigakure_feat_do_damage" => {
                if fe(self, FEAT_KIRIGAKURE)
                    && self.charas[s][i].hiding
                    && self.ents[owner].initiative
                    && self.ents[foe].determined_damage > 0
                {
                    self.finish_kirigakure_effect(s, i);
                }
            }
            "finish_kirigakure_feat_finish_turn" => {
                if fe(self, FEAT_KIRIGAKURE) || self.charas[s][i].hiding {
                    self.finish_kirigakure_effect(s, i);
                }
            }
            "use_kirigakure_feat_defense_done" => {
                let fc = self.ents[foe].current_chara_card_no;
                if self.charas[s][i].using && self.charas[foe][fc.idx()].check_feat_range_free {
                    self.charas[foe][fc.idx()].check_feat_range_free = false;
                    self.ents[foe].bp_calc_range_free = false;
                    let phase = if self.ents[owner].initiative { PHASE_DEFENSE } else { PHASE_ATTACK };
                    self.recheck_battle_point(foe, phase);
                }
            }
            "use_mikagami_feat" => {
                if fe(self, FEAT_MIKAGAMI) {
                    let n = self.ents[owner].table.len() as i64;
                    if !matches!(self.cv(s, i, "my_table_size"), V::I(_)) || n < 2 {
                        self.set_cv(s, i, "my_table_size", V::I(0));
                        self.set_cv(s, i, "mikagami_match_cnt", V::I(0));
                    }
                    let size = self.cv(s, i, "my_table_size").i();
                    let mut cnt = self.cv(s, i, "mikagami_match_cnt").i();
                    let ft = self.ents[foe].table.clone();
                    if size == n {
                    } else if size + 1 == n {
                        let pac = *self.ents[owner].table.last().unwrap();
                        cnt += ft.iter().filter(|&&f| self.same_card(pac, f)).count() as i64;
                    } else {
                        cnt = 0;
                        for &pac in &self.ents[owner].table {
                            cnt += ft.iter().filter(|&&f| self.same_card(pac, f)).count() as i64;
                        }
                    }
                    self.set_cv(s, i, "mikagami_match_cnt", V::I(cnt));
                    self.set_cv(s, i, "my_table_size", V::I(n));
                    self.ents[owner].tmp_power += cnt * 5;
                }
            }
            "finish_mikagami_feat" => {
                if fe(self, FEAT_MIKAGAMI) {
                    self.use_feat_event(s, i, FEAT_MIKAGAMI);
                    let cnt = self.cv(s, i, "mikagami_match_cnt").i();
                    if self.duel.tmp_damage < 1 && cnt > 0 {
                        let v = cnt + self.feat_pow(s, i, FEAT_MIKAGAMI);
                        let d = self.attribute_damage(s, i, ATTRIBUTE_COUNTER, foe, v);
                        self.damaged_event(foe, d);
                    }
                    self.set_fe(s, i, FEAT_MIKAGAMI, false);
                }
            }
            "use_mutual_love_feat_damage" => {
                if fe(self, FEAT_MUTUAL_LOVE) {
                    if fe(self, FEAT_KIRIGAKURE) && self.duel.tmp_damage > 0 {
                        self.set_cv(s, i, "mutual_love_damage", (self.duel.tmp_damage).v());
                        self.duel.tmp_damage = Num::I(0);
                    } else {
                        self.set_cv(s, i, "mutual_love_damage", V::I(0));
                    }
                }
            }
            "use_mutual_love_feat_const_damage" => {
                if fe(self, FEAT_MUTUAL_LOVE) {
                    for p in [PASSIVE_ROCK_CRUSHER, PASSIVE_DAMAGE_MULTIPLIER] {
                        if self.pe(s, i, p) {
                            self.set_pe(s, i, p, false);
                        }
                    }
                    if let Some(d) = self.cv(s, i, "mutual_love_damage").as_num() {
                        if d > 0 {
                            let hps = self.get_hps(foe, true);
                            if !hps.is_empty() {
                                self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                            } else {
                                let se = self.second_entrant();
                                let dm = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                                self.damaged_event(se, dm);
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_MUTUAL_LOVE, false);
                    self.set_cv(s, i, "mutual_love_damage", V::I(0));
                }
            }
            "use_mere_shadow_feat" => {
                if fe(self, FEAT_MERE_SHADOW) {
                    let p = if fe(self, FEAT_KIRIGAKURE) { 5 + self.feat_pow(s, i, FEAT_MERE_SHADOW) } else { 5 };
                    self.ents[owner].tmp_power += p;
                }
            }
            "finish_mere_shadow_feat" => {
                if fe(self, FEAT_MERE_SHADOW) {
                    self.use_feat_event(s, i, FEAT_MERE_SHADOW);
                    if fe(self, FEAT_KIRIGAKURE) {
                        let num = if self.feat_pow(s, i, FEAT_MERE_SHADOW) > 10 { 3 } else { 1 };
                        let mut aca = self.ents[foe].table.clone();
                        self.rng.shuffle(&mut aca);
                        for c in aca.into_iter().take(num) {
                            self.ev(Obj::Ent(foe as u8), "discard_table_event", vec![V::Card(c)]);
                        }
                        self.recheck_battle_point(foe, PHASE_DEFENSE);
                    }
                }
            }
            "finish_mere_shadow_feat_dice_attr" => {
                if fe(self, FEAT_MERE_SHADOW) {
                    self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                    self.set_fe(s, i, FEAT_MERE_SHADOW, false);
                }
            }
            "finish_scapulimancy_feat" => {
                if fe(self, FEAT_SCAPULIMANCY) {
                    self.use_feat_event(s, i, FEAT_SCAPULIMANCY);
                    self.set_fe(s, i, FEAT_SCAPULIMANCY, false);
                    let cid = TORTO_EVENT_CARDS[self.rand(TORTO_EVENT_CARDS.len() as i64) as usize];
                    let pow = self.feat_pow(s, i, FEAT_SCAPULIMANCY);
                    for e in [owner, foe] {
                        let d = Obj::EvDeck(e as u8);
                        let ret = self.replace_event_cards(d, cid, pow, true);
                        if ret > 0 {
                            let cards = self.ev(d, "draw_cards_event", vec![V::I(ret)]);
                            for c in cards.arr() {
                                self.ev(Obj::Ent(e as u8), "dealed_event", vec![c.clone()]);
                            }
                            self.ev(Obj::Ent(e as u8), "special_event_card_dealed_event", vec![cards]);
                        }
                    }
                }
            }
            "use_soil_guard_feat" => {
                if fe(self, FEAT_SOIL_GUARD) {
                    let v = self.table_point_check(owner, DEF) * self.feat_pow(s, i, FEAT_SOIL_GUARD);
                    self.ents[owner].tmp_power += v;
                }
            }
            "use_soil_guard_feat_damage" => {
                if fe(self, FEAT_SOIL_GUARD) {
                    self.use_feat_event(s, i, FEAT_SOIL_GUARD);
                    // Ruby sets the paralysis on @cc (its own card) and sends
                    // the buff from the foe's card.
                    self.set_state(s, i, STATE_PARALYSIS, 1, 1);
                    let fc = self.ents[foe].current_chara_card_no;
                    let oc = self.ents[owner].current_chara_card_no;
                    let st = self.charas[s][i].status[STATE_PARALYSIS];
                    self.on_buff_event(foe, fc.idx(), false, oc.raw(), STATE_PARALYSIS, st[0], st[1]);
                    self.set_fe(s, i, FEAT_SOIL_GUARD, false);
                }
            }
            "finish_carapace_spin_feat" => {
                if fe(self, FEAT_CARAPACE_SPIN) {
                    self.set_fe(s, i, FEAT_CARAPACE_SPIN, false);
                    self.use_feat_event(s, i, FEAT_CARAPACE_SPIN);
                    let hps = self.get_hps(foe, false);
                    let p = self.feat_pow(s, i, FEAT_CARAPACE_SPIN);
                    self.attribute_party_damage(s, i, foe, hps, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                }
            }
            "use_vendetta_feat" => {
                if fe(self, FEAT_VENDETTA) {
                    let v = self.ents[owner].before_damage * self.feat_pow(s, i, FEAT_VENDETTA);
                    self.ents[owner].tmp_power += v;
                }
            }
            "finish_avengers_feat" => {
                if fe(self, FEAT_AVENGERS) {
                    self.use_feat_event(s, i, FEAT_AVENGERS);
                    let div = if self.charas[s][i].status[STATE_CONTROL][1] > 0 { 5 } else { 10 };
                    if self.ents[foe].tmp_power >= div {
                        // After the battle result a Float power has already raised (`@bp.times`).
                        let buff = (self.ents[foe].tmp_power / div).to_i();
                        let se = self.second_entrant();
                        let n = self.ents[se].hit_points.len();
                        let cur = self.ents[owner].current_chara_card_no;
                        for k in 0..n {
                            let st = self.charas[owner][k].status[STATE_ATK_UP];
                            let pow = if st[1] > 0 { st[0] + buff } else { Num::from(buff)};
                            let turn = if cur.is(k) { 3 } else { 2 };
                            self.set_state(owner, k, STATE_ATK_UP, pow, turn);
                            let st = self.charas[owner][k].status[STATE_ATK_UP];
                            self.on_buff_event(s, i, true, k as i64, STATE_ATK_UP, st[0], st[1]);
                        }
                    }
                    self.set_fe(s, i, FEAT_AVENGERS, false);
                }
            }
            "check_sharpen_edge_feat" => {
                self.ents[owner].reset_feat_on_cards(FEAT_SHARPEN_EDGE);
                if self.charas[s][i].special_status[SPECIAL_STATE_SHARPEN_EDGE][1] < 1 {
                    self.chara_check_feat(s, i, FEAT_SHARPEN_EDGE);
                }
                self.point_check(owner, POINT_CHECK_MOVE, false);
            }
            "use_sharpen_edge_feat" => {
                if fe(self, FEAT_SHARPEN_EDGE) {
                    let cur = self.ents[owner].current_chara_card_no;
                    let fp = self.feat_pow(s, i, FEAT_SHARPEN_EDGE);
                    let st = self.charas[owner][cur.idx()].status[STATE_ATK_UP];
                    let pow = if st[1] > 0 { st[0] + fp } else { Num::from(fp)};
                    self.set_state(owner, cur.idx(), STATE_ATK_UP, pow, 3);
                    let st = self.charas[owner][cur.idx()].status[STATE_ATK_UP];
                    self.on_buff_event(s, i, true, cur.raw(), STATE_ATK_UP, st[0], st[1]);
                    self.set_special_state(s, i, SPECIAL_STATE_SHARPEN_EDGE, 1, fp);
                    self.use_feat_event(s, i, FEAT_SHARPEN_EDGE);
                    self.on_feat_event(s, i, FEAT_SHARPEN_EDGE);
                }
            }
            "check_sharpen_edge_state_change" => {
                if fe(self, FEAT_SHARPEN_EDGE) {
                    self.on_feat_event(s, i, FEAT_SHARPEN_EDGE);
                } else {
                    self.charas[s][i].special_status[SPECIAL_STATE_SHARPEN_EDGE][1] = 0;
                }
            }
            "use_sharpen_edge_state_damage" => {
                if self.ents[owner].current_chara_card_no.is(i)
                    && !self.ents[owner].initiative
                    && self.charas[s][i].special_status[SPECIAL_STATE_SHARPEN_EDGE][1] > 0
                    && fe(self, FEAT_SHARPEN_EDGE)
                    && self.duel.tmp_damage > 0
                {
                    let d = self.duel.tmp_damage;
                    self.ev(Obj::Ent(owner as u8), "duel_message_event", vec![V::I(DUEL_MSGDLG_AVOID_DAMAGE), (d).v()]);
                    self.duel.tmp_damage = Num::I(0);
                    let t = self.charas[s][i].special_status[SPECIAL_STATE_SHARPEN_EDGE][1] - 1;
                    self.set_special_state(s, i, SPECIAL_STATE_SHARPEN_EDGE, 1, t);
                    if self.charas[s][i].special_status[SPECIAL_STATE_SHARPEN_EDGE][1] == 0 {
                        self.off_feat_event(s, i, FEAT_SHARPEN_EDGE);
                        self.set_fe(s, i, FEAT_SHARPEN_EDGE, false);
                    }
                }
            }
            "finish_sharpen_edge_state" => {
                if self.charas[s][i].using && self.charas[s][i].special_status[SPECIAL_STATE_SHARPEN_EDGE][1] > 0 {
                    self.charas[s][i].special_status[SPECIAL_STATE_SHARPEN_EDGE][1] = 0;
                    self.off_feat_event(s, i, FEAT_SHARPEN_EDGE);
                    self.set_fe(s, i, FEAT_SHARPEN_EDGE, false);
                }
            }
            "finish_hacknine_feat" => {
                if fe(self, FEAT_HACKNINE) {
                    self.use_feat_event(s, i, FEAT_HACKNINE);
                    let fp = self.feat_pow(s, i, FEAT_HACKNINE);
                    let aim = if self.charas[s][i].status[STATE_CONTROL][1] > 0 {
                        if fp < 13 { 0 } else { 1 }
                    } else {
                        (fp - self.ents[owner].damaged_times).max(1)
                    };
                    if self.ents[foe].current_hit_point() > aim {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_DYING, foe, aim);
                        self.damaged_event(foe, d);
                    }
                    self.set_fe(s, i, FEAT_HACKNINE, false);
                }
            }
            "finish_black_mageia_feat" => {
                if fe(self, FEAT_BLACK_MAGEIA) {
                    self.set_fe(s, i, FEAT_BLACK_MAGEIA, false);
                    self.use_feat_event(s, i, FEAT_BLACK_MAGEIA);
                    let hf = self.get_hps(owner, true);
                    let hs = self.get_hps(foe, false);
                    let p = self.feat_pow(s, i, FEAT_BLACK_MAGEIA);
                    if !hf.is_empty() {
                        self.attribute_party_damage(s, i, owner, hf, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, true);
                    } else if !hs.is_empty() {
                        self.attribute_party_damage(s, i, foe, hs, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                    }
                }
            }
            "use_corps_drain_feat_damage" => {
                if fe(self, FEAT_CORPS_DRAIN) {
                    self.set_fe(s, i, FEAT_CORPS_DRAIN, false);
                    let cur = self.ents[owner].current_chara_card_no;
                    let mut n = self.ents[owner].hit_points.iter().enumerate().filter(|(k, &h)| !cur.is(*k) && h <= 0).count() as i64;
                    n += self.ents[foe].hit_points.iter().filter(|&&h| h <= 0).count() as i64;
                    let before = self.ents[foe].current_hit_point();
                    if n > 0 {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, n);
                        self.damaged_event(foe, d);
                    }
                    let after = self.ents[foe].current_hit_point();
                    self.healed_event(owner, before - after);
                }
            }
            "finish_invert_feat" => {
                if fe(self, FEAT_INVERT) {
                    self.set_fe(s, i, FEAT_INVERT, false);
                    self.use_feat_event(s, i, FEAT_INVERT);
                    let hp = self.cur_chara(owner).row.hp;
                    let h = self.ents[owner].current_hit_point();
                    if hp.div_euclid(2) > h && h > 0 {
                        let se = self.second_entrant();
                        self.healed_event(se, hp - h * 2);
                    }
                }
            }
            "use_night_hawk_feat" => {
                if fe(self, FEAT_NIGHT_HAWK) {
                    let mut mp = self.feat_pow(s, i, FEAT_NIGHT_HAWK);
                    if mp > 1 {
                        mp -= 1;
                    }
                    self.ents[owner].tmp_power += mp;
                }
            }
            "use_night_hawk_feat_det_mp_before1" => {
                if fe(self, FEAT_NIGHT_HAWK) {
                    self.use_feat_event(s, i, FEAT_NIGHT_HAWK);
                    if self.cur_chara(foe).status[STATE_TARGET][1] == 0 {
                        self.buff_foe(s, i, STATE_TARGET, 1, 1);
                        self.set_cv(s, i, "night_hawk_already_targeted", V::B(false));
                    } else {
                        self.set_cv(s, i, "night_hawk_already_targeted", V::B(true));
                    }
                }
            }
            "use_night_hawk_feat_det_mp_before2" => {
                if fe(self, FEAT_NIGHT_HAWK) && self.cv(s, i, "night_hawk_already_targeted").truthy() && self.ents[owner].initiative {
                    self.ent_func(foe, "set_direction", vec![V::I(DIRECTION_CHARA_CHANGE)]);
                }
            }
            "use_night_hawk_feat_change" => {
                if fe(self, FEAT_NIGHT_HAWK) && self.cv(s, i, "night_hawk_already_targeted").truthy() && self.ents[owner].initiative {
                    let fc = self.ents[foe].current_chara_card_no;
                    let hps: Vec<usize> = (0..self.ents[foe].hit_points.len())
                        .filter(|&k| !fc.is(k) && self.charas[foe][k].status[STATE_TARGET][1] == 0 && self.ents[foe].hit_points[k] > 0)
                        .collect();
                    if !hps.is_empty() {
                        let r = self.rand(hps.len() as i64) as usize;
                        self.ents[foe].chara_change_index = Some(hps[r] as i64);
                    }
                    if hps.len() == 1 {
                        self.ents[foe].chara_change_force = true;
                    }
                }
                self.set_fe(s, i, FEAT_NIGHT_HAWK, false);
                self.set_cv(s, i, "night_hawk_already_targeted", V::B(false));
            }
            "finish_night_hawk_feat_change" => {
                self.ents[foe].chara_change_index = None;
                self.ents[foe].chara_change_force = false;
            }
            "finish_phantom_barrett_feat" => {
                if fe(self, FEAT_PHANTOM_BARRETT) {
                    self.set_fe(s, i, FEAT_PHANTOM_BARRETT, false);
                    self.use_feat_event(s, i, FEAT_PHANTOM_BARRETT);
                    if self.duel.tmp_damage > 0 {
                        let mut hps: Vec<usize> = (0..self.ents[foe].hit_points.len())
                            .filter(|&k| self.charas[foe][k].status[STATE_TARGET][1] > 0 && self.ents[foe].hit_points[k] > 0)
                            .collect();
                        if !hps.is_empty() {
                            let n = hps.len() as i64;
                            let dmg = (self.duel.tmp_damage + n - 1) / n;
                            let fc = self.ents[foe].current_chara_card_no;
                            if let Some(p) = hps.iter().position(|&k| fc.is(k)) {
                                self.duel.tmp_damage = dmg;
                                hps.remove(p);
                            } else {
                                self.duel.tmp_damage = Num::I(0);
                            }
                            if !hps.is_empty() {
                                self.attribute_party_damage(s, i, foe, hps, dmg, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                            }
                        }
                    }
                }
            }
            "use_one_act_feat" => {
                if fe(self, FEAT_ONE_ACT) {
                    self.ents[owner].tmp_power += 4;
                    let mut t = self.table_card_types(owner);
                    t.retain(|&x| x != DEF);
                    self.set_cv(s, i, "one_act_card_types", V::A(t.into_iter().map(V::I).collect()));
                }
            }
            "finish_one_act_feat" => {
                if fe(self, FEAT_ONE_ACT) {
                    self.use_feat_event(s, i, FEAT_ONE_ACT);
                    self.set_fe(s, i, FEAT_ONE_ACT, false);
                    let mine: Vec<i64> = self.cv(s, i, "one_act_card_types").arr().iter().map(|v| v.i()).collect();
                    if !mine.is_empty() && !self.ents[foe].table.is_empty() {
                        let mut ft = self.table_card_types(foe);
                        ft.retain(|&x| x != DEF);
                        let tt: Vec<i64> = mine.iter().copied().filter(|x| ft.contains(x)).fold(vec![], |mut a, x| {
                            if !a.contains(&x) {
                                a.push(x);
                            }
                            a
                        });
                        if !tt.is_empty() {
                            let target = tt[self.rand(tt.len() as i64) as usize];
                            let mut sh = self.ents[foe].table.clone();
                            self.rng.shuffle(&mut sh);
                            let aca: Vec<usize> = sh
                                .into_iter()
                                .filter(|&c| {
                                    let k = &mut self.cards[c];
                                    let up = k.up();
                                    (if up { k.u_type } else { k.b_type }) == target
                                })
                                .collect();
                            let p = self.feat_pow(s, i, FEAT_ONE_ACT).max(0) as usize;
                            for c in aca.into_iter().take(p) {
                                self.ev(Obj::Ent(foe as u8), "discard_table_event", vec![V::Card(c)]);
                            }
                            let fc = self.ents[foe].current_chara_card_no;
                            for f in self.get_feats_list_as_for(foe, PHASE_ATTACK) {
                                self.ents[foe].reset_feat_on_cards(f);
                                self.chara_check_feat(foe, fc.idx(), f);
                            }
                            self.point_check(foe, POINT_CHECK_BATTLE, false);
                            self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                        }
                    }
                }
            }
            "finish_final_barrett_feat" => {
                if fe(self, FEAT_FINAL_BARRETT) {
                    self.set_fe(s, i, FEAT_FINAL_BARRETT, false);
                    self.use_feat_event(s, i, FEAT_FINAL_BARRETT);
                    let n = self.ents[foe].hit_points.len();
                    let tc = (0..n).filter(|&k| self.charas[foe][k].status[STATE_TARGET][1] > 0).count();
                    let hps: Vec<usize> = (0..n)
                        .filter(|&k| self.charas[foe][k].status[STATE_TARGET][1] > 0 && self.ents[foe].hit_points[k] > 0)
                        .collect();
                    let mut dmg = self.feat_pow(s, i, FEAT_FINAL_BARRETT);
                    if tc == n {
                        dmg += 1;
                    }
                    if !hps.is_empty() {
                        self.attribute_party_damage(s, i, foe, hps, dmg, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                    }
                }
            }
            "use_grimmdead_feat_calc" => {
                if fe(self, FEAT_GRIMMDEAD) && self.ents[owner].direction == DIRECTION_BACKWARD {
                    self.ents[owner].tmp_power += 1;
                }
            }
            "use_grimmdead_feat_move_before" => {
                if fe(self, FEAT_GRIMMDEAD) {
                    self.set_cv(s, i, "grimmdead_tmp_dist", V::I(self.ents[owner].distance));
                }
            }
            "use_grimmdead_feat_move_after" => {
                if fe(self, FEAT_GRIMMDEAD) {
                    let mut dmg = self.ents[owner].distance - self.cv(s, i, "grimmdead_tmp_dist").i();
                    if dmg > 0 {
                        dmg += self.feat_pow(s, i, FEAT_GRIMMDEAD);
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                        self.damaged_event(foe, d);
                    }
                }
            }
            "use_wunderkammer_feat_damage" => {
                if fe(self, FEAT_WUNDERKAMMER) {
                    if self.duel.tmp_damage > 0 {
                        let fp = self.feat_pow(s, i, FEAT_WUNDERKAMMER);
                        let pow = if self.charas[s][i].status[STATE_CONTROL][1] > 0 {
                            (self.ents[foe].cards_max + if fp > 6 { 1 } else { 0 }) / 2
                        } else if fp > 6 {
                            2
                        } else {
                            1
                        };
                        let cur = self.ents[owner].current_chara_card_no;
                        self.set_special_state(owner, cur.idx(), SPECIAL_STATE_DEALING_RESTRICTION, pow, 1);
                    }
                    self.set_fe(s, i, FEAT_WUNDERKAMMER, false);
                }
            }
            "use_constraint_feat_damage" => {
                if fe(self, FEAT_CONSTRAINT) {
                    if self.duel.tmp_damage <= 0 {
                        let c_num = match self.feat_pow(s, i, FEAT_CONSTRAINT) {
                            7 => 2,
                            12 => 3,
                            _ => 1,
                        };
                        let mut list = vec![CONSTRAINT_FORWARD, CONSTRAINT_BACKWARD, CONSTRAINT_STAY, CONSTRAINT_CHARA_CHANGE];
                        if self.get_hps(foe, false).len() == 1 {
                            list.retain(|&x| x != CONSTRAINT_CHARA_CHANGE);
                        }
                        let mut bits = 0;
                        for _ in 0..c_num {
                            let r = self.rand(list.len() as i64) as usize;
                            // delete_at on an empty list returns nil; `|= nil` would raise.
                            bits |= list.remove(r);
                        }
                        let fc = self.ents[foe].current_chara_card_no;
                        self.charas[foe][fc.idx()].special_status[SPECIAL_STATE_CONSTRAINT][0] = bits;
                        self.charas[foe][fc.idx()].special_status[SPECIAL_STATE_CONSTRAINT][1] = 1;
                        self.ev(Obj::Ent(foe as u8), "duel_message_event", vec![V::I(DUEL_MSGDLG_CONSTRAINT), V::I(bits)]);
                    }
                    self.set_fe(s, i, FEAT_CONSTRAINT, false);
                }
            }
            "use_renovate_atrandom_feat_damage" => {
                if fe(self, FEAT_RENOVATE_ATRANDOM) {
                    let mut status_list = vec![];
                    for grp in BAD_STATUS_REVOVARE {
                        let mut g = grp.to_vec();
                        self.rng.shuffle(&mut g);
                        status_list.extend(g);
                    }
                    let cur = self.ents[owner].current_chara_card_no;
                    let mut others: Vec<usize> = (0..self.ents[owner].hit_points.len()).filter(|&k| !cur.is(k)).collect();
                    self.rng.shuffle(&mut others);
                    // proc_order: the Ruby value of the current card, then the others.
                    let len = self.ents[owner].hit_points.len();
                    let mut order = vec![cur];
                    order.extend(others.into_iter().map(|k| super::entrant::CurNo::new(k as i64, len)));
                    let fc = self.ents[foe].current_chara_card_no;
                    if self.charas[s][i].status[STATE_CONTROL][1] == 0 {
                        'exit: for &st in &status_list {
                            for &k in &order {
                                let v = self.charas[owner][k.idx()].status[st];
                                if v[1] > 0 {
                                    self.charas[foe][fc.idx()].status[st][0] = v[0];
                                    self.charas[foe][fc.idx()].status[st][1] = v[1];
                                    self.on_buff_event(s, i, false, fc.raw(), st, v[0], v[1]);
                                    self.charas[owner][k.idx()].status[st][1] = Num::from(0);
                                    self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", vec![V::B(true), V::I(k.raw()), V::I(st as i64), v[0].v()]);
                                    break 'exit;
                                }
                            }
                        }
                    } else {
                        let mut proc: Vec<(usize, [Num; 2])> = status_list.iter().map(|&st| (st, [Num::I(1), Num::I(0)])).collect();
                        for (st, val) in proc.iter_mut() {
                            for &k in &order {
                                let v = self.charas[owner][k.idx()].status[*st];
                                if v[1] > 0 {
                                    if val[0] < v[0] {
                                        val[0] = v[0];
                                    }
                                    if val[1] < v[1] {
                                        val[1] = v[1];
                                    }
                                    self.charas[owner][k.idx()].status[*st][1] = Num::from(0);
                                    self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", vec![V::B(true), V::I(k.raw()), V::I(*st as i64), v[0].v()]);
                                }
                            }
                        }
                        for (st, val) in proc {
                            if val[1] > 0 {
                                self.charas[foe][fc.idx()].status[st][0] = val[0];
                                self.charas[foe][fc.idx()].status[st][1] = val[1];
                                self.on_buff_event(s, i, false, fc.raw(), st, val[0], val[1]);
                            }
                        }
                    }
                    self.set_fe(s, i, FEAT_RENOVATE_ATRANDOM, false);
                }
            }
            "finish_renovate_atrandom_feat" => {
                if fe(self, FEAT_RENOVATE_ATRANDOM) {
                    self.use_feat_event(s, i, FEAT_RENOVATE_ATRANDOM);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-3)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-3)]);
                }
            }
            "use_backbeard_feat_damage" => {
                if fe(self, FEAT_BACKBEARD) {
                    if self.duel.tmp_damage > 0 {
                        let hps = self.get_hps(foe, false);
                        let d = self.duel.tmp_damage;
                        self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                        self.duel.tmp_damage = Num::I(0);
                    }
                    self.set_fe(s, i, FEAT_BACKBEARD, false);
                }
            }
            "use_shadow_stitch_feat" => {
                if fe(self, FEAT_SHADOW_STITCH) {
                    let p = self.feat_pow(s, i, FEAT_SHADOW_STITCH);
                    let en = &mut self.ents[owner];
                    en.tmp_power = (en.tmp_power - p).max(0);
                }
            }
            "use_shadow_stitch_feat_damage" => {
                if fe(self, FEAT_SHADOW_STITCH) {
                    if SHADOW_STITCH_TURNS.contains(&self.duel.turn) {
                        let t = if self.feat_pow(s, i, FEAT_SHADOW_STITCH) > 10 { 3 } else { 2 };
                        self.buff_foe(s, i, STATE_PARALYSIS, 1, t);
                    }
                    self.set_fe(s, i, FEAT_SHADOW_STITCH, false);
                }
            }
            "use_mextli_feat" => {
                if fe(self, FEAT_MEXTLI) {
                    let p = self.feat_pow(s, i, FEAT_MEXTLI);
                    self.set_special_state(s, i, SPECIAL_STATE_DAMAGE_INSURANCE, p, 1);
                    self.use_feat_event(s, i, FEAT_MEXTLI);
                    self.on_feat_event(s, i, FEAT_MEXTLI);
                }
            }
            "check_damage_insurance_change" => {
                if fe(self, FEAT_MEXTLI) {
                    self.on_feat_event(s, i, FEAT_MEXTLI);
                } else {
                    self.charas[s][i].special_status[SPECIAL_STATE_DAMAGE_INSURANCE][1] = 0;
                }
            }
            "use_damage_insurance_damage" => {
                let sp = self.charas[s][i].special_status[SPECIAL_STATE_DAMAGE_INSURANCE];
                if self.ents[owner].current_chara_card_no.is(i) && self.ents[owner].initiative && sp[1] > 0 && fe(self, FEAT_MEXTLI) {
                    if self.ents[owner].tmp_power > 0 && self.duel.tmp_damage <= 0 {
                        let (a, b) = if self.ents[owner].distance == 1 { (0, 4) } else { (4, 0) };
                        let mut dmg = self.cur_weapon_bonus_at(owner, a);
                        if sp[0] > 1 {
                            dmg += self.cur_weapon_bonus_at(owner, b);
                        }
                        dmg = if dmg < 1 { 0 } else { (dmg + 1).div_euclid(2) };
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                        self.damaged_event(foe, d);
                    }
                    self.off_feat_event(s, i, FEAT_MEXTLI);
                    self.charas[s][i].special_status[SPECIAL_STATE_DAMAGE_INSURANCE][1] = 0;
                    self.set_fe(s, i, FEAT_MEXTLI, false);
                }
            }
            "use_rivet_and_surge_feat" => {
                if fe(self, FEAT_RIVET_AND_SURGE) {
                    let p = self.feat_pow(s, i, FEAT_RIVET_AND_SURGE);
                    let add = if self.ents[owner].initiative { p * 2 + 1 } else { 0 };
                    let w = self.effective_weapon_status(owner);
                    self.ents[owner].tmp_power += w * (p - 1) + add;
                }
            }
            "cutin_rivet_and_surge_feat" => {
                if fe(self, FEAT_RIVET_AND_SURGE) && self.ents[owner].initiative {
                    self.use_feat_event(s, i, FEAT_RIVET_AND_SURGE);
                    self.on_feat_event(s, i, FEAT_RIVET_AND_SURGE);
                }
            }
            "finish_rivet_and_surge_feat" => {
                self.set_fe(s, i, FEAT_RIVET_AND_SURGE, false);
                self.off_feat_event(s, i, FEAT_RIVET_AND_SURGE);
            }
            "finish_phantomas_feat" => {
                if fe(self, FEAT_PHANTOMAS) {
                    self.set_fe(s, i, FEAT_PHANTOMAS, false);
                    self.use_feat_event(s, i, FEAT_PHANTOMAS);
                    if !self.phantomas(s, i) {
                        return Some(V::Nil);
                    }
                }
            }
            "finish_danger_drug_feat" => {
                if fe(self, FEAT_DANGER_DRUG) {
                    self.use_feat_event(s, i, FEAT_DANGER_DRUG);
                    self.set_fe(s, i, FEAT_DANGER_DRUG, false);
                    let p = self.feat_pow(s, i, FEAT_DANGER_DRUG);
                    self.buff_self(s, i, STATE_REGENE, 1, p);
                    self.buff_self(s, i, STATE_STONE, 1, p);
                }
            }
            "use_three_thunder_feat" | "use_prime_heal_feat" | "use_four_comet_feat" => {
                let (no, key, pred): (i64, &str, fn(Num) -> bool) = match f {
                    "use_three_thunder_feat" => (FEAT_THREE_THUNDER, "three_thunder", |h| h % 3 == 0),
                    // Prime.prime?(hp) takes Integers only
                    "use_prime_heal_feat" => {
                        (FEAT_PRIME_HEAL, "prime_heal", |h| is_prime(h.int_or(|_| format!("Expected an integer, got {h}"))))
                    }
                    _ => (FEAT_FOUR_COMET, "four_comet", |h| h % 4 == 0),
                };
                if fe(self, no) {
                    for (e, side) in [(owner, "own"), (foe, "foe")] {
                        let l: Vec<V> = self.ents[e].hit_points.iter().enumerate().filter(|(_, &h)| h > 0 && pred(h)).map(|(k, _)| V::I(k as i64)).collect();
                        self.set_cv(s, i, hps_key(key, side), V::A(l));
                    }
                }
            }
            "finish_three_thunder_feat" | "finish_four_comet_feat" => {
                let (no, key, add) = if f == "finish_three_thunder_feat" { (FEAT_THREE_THUNDER, "three_thunder", 2) } else { (FEAT_FOUR_COMET, "four_comet", 3) };
                if fe(self, no) {
                    self.set_fe(s, i, no, false);
                    self.use_feat_event(s, i, no);
                    let mut d = self.feat_pow(s, i, no);
                    if self.charas[s][i].status[STATE_CONTROL][1] > 0 {
                        d += add;
                    }
                    for (e, side) in [(owner, "own"), (foe, "foe")] {
                        let l: Vec<usize> = self.cv(s, i, hps_key(key, side)).arr().iter().map(|v| v.i() as usize).collect();
                        if !l.is_empty() {
                            self.attribute_party_damage(s, i, e, l, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                        }
                    }
                }
            }
            "finish_prime_heal_feat" => {
                if fe(self, FEAT_PRIME_HEAL) {
                    self.set_fe(s, i, FEAT_PRIME_HEAL, false);
                    self.use_feat_event(s, i, FEAT_PRIME_HEAL);
                    let p = self.feat_pow(s, i, FEAT_PRIME_HEAL);
                    let heal = self.get_battle_table_point(owner, SPC).min(p);
                    for (e, side) in [(owner, "own"), (foe, "foe")] {
                        let l: Vec<usize> = self.cv(s, i, hps_key("prime_heal", side)).arr().iter().map(|v| v.i() as usize).collect();
                        for k in l {
                            if self.charas[e][k].status[STATE_DARK][1] > 0 {
                                self.attribute_party_damage(s, i, e, vec![k], heal, ATTRIBUTE_CONSTANT, TARGET_TYPE_SINGLE, 1, false);
                            } else {
                                self.ev(Obj::Ent(e as u8), "party_healed_event", vec![V::I(k as i64), V::I(heal)]);
                            }
                        }
                    }
                }
            }
            "use_club_jugg_feat_deal" | "use_knife_jugg_feat_deal" => {
                let (no, key, ty) = if f == "use_club_jugg_feat_deal" { (FEAT_CLUB_JUGG, "club_jugg_phase_count", DEF) } else { (FEAT_KNIFE_JUGG, "knife_jugg_phase_count", SWD) };
                let n = match self.cv(s, i, key) {
                    V::I(n) => n + 1,
                    _ => 1,
                };
                self.set_cv(s, i, key, V::I(n));
                if fe(self, no) {
                    self.use_feat_event(s, i, no);
                    if n == 2 {
                        let mut t = self.ents[owner].table.clone();
                        self.rng.shuffle(&mut t);
                        let mut deal = vec![];
                        for ac in t {
                            if self.cards[ac].u_type == ty || self.cards[ac].b_type == ty {
                                deal.push(ac);
                            }
                            if deal.len() > 2 {
                                break;
                            }
                        }
                        self.ents[owner].table.clear();
                        if !deal.is_empty() {
                            let v = V::A(deal.into_iter().map(V::Card).collect());
                            self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![v]);
                        }
                        self.set_fe(s, i, no, false);
                        self.set_cv(s, i, key, V::Nil);
                    }
                }
            }
            "finish_club_jugg_feat" => {
                self.set_fe(s, i, FEAT_CLUB_JUGG, false);
                self.set_cv(s, i, "club_jugg_phase_count", V::Nil);
            }
            "finish_knife_jugg_feat" => {
                self.set_fe(s, i, FEAT_KNIFE_JUGG, false);
                self.set_cv(s, i, "knife_jugg_phase_count", V::Nil);
            }
            "finish_blowing_fire_feat" => {
                if fe(self, FEAT_BLOWING_FIRE) {
                    self.use_feat_event(s, i, FEAT_BLOWING_FIRE);
                    let mut h = self.ents[foe].cards.clone();
                    self.rng.shuffle(&mut h);
                    let aca: Vec<usize> = h.into_iter().filter(|&c| self.cards[c].u_type == SWD || self.cards[c].b_type == SWD).collect();
                    let p = self.feat_pow(s, i, FEAT_BLOWING_FIRE);
                    let num = if p > 6 { 2 } else { 1 };
                    let mut dmg = 0;
                    for c in aca.into_iter().take(num) {
                        let r = self.chara_discard(s, i, foe, c);
                        if p > 8 {
                            dmg += r;
                        }
                    }
                    if dmg > 0 {
                        let se = self.second_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                        self.damaged_event(se, d);
                    }
                }
                self.set_fe(s, i, FEAT_BLOWING_FIRE, false);
            }
            "use_balance_ball_feat" => {
                if fe(self, FEAT_BALANCE_BALL) {
                    self.use_feat_event(s, i, FEAT_BALANCE_BALL);
                    // `get_direction` is nil for a nil @direction, which no `when` matches.
                    let od = self.ents[owner].get_direction();
                    let fd = self.ents[foe].get_direction();
                    let keep = match od {
                        Some(DIRECTION_FORWARD) => {
                            self.use_feat_event(s, i, FEAT_BALANCE_BALL);
                            fd == Some(DIRECTION_BACKWARD)
                        }
                        Some(DIRECTION_BACKWARD) => fd == Some(DIRECTION_FORWARD),
                        Some(_) => fd != Some(DIRECTION_FORWARD) && fd != Some(DIRECTION_BACKWARD),
                        None => false,
                    };
                    if !keep {
                        self.set_fe(s, i, FEAT_BALANCE_BALL, false);
                    }
                }
            }
            "finish_balance_ball_feat" => {
                if fe(self, FEAT_BALANCE_BALL) {
                    self.set_fe(s, i, FEAT_BALANCE_BALL, false);
                    let p = self.feat_pow(s, i, FEAT_BALANCE_BALL);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, p);
                    self.damaged_event(foe, d);
                }
            }
            "use_bad_milk_feat" | "use_ex_bad_milk_feat" => {
                if fe(self, FEAT_BAD_MILK) {
                    let c = self.cur_chara(foe);
                    let v = if f == "use_bad_milk_feat" { c.row.ap } else { c.row.dp };
                    let p = self.feat_pow(s, i, FEAT_BAD_MILK);
                    let en = &mut self.ents[owner];
                    en.tmp_power = (en.tmp_power + (v - p) * 2).max(0);
                }
            }
            "use_bad_milk_feat_recalc" => {
                if fe(self, FEAT_BAD_MILK) && self.get_enable_feats(s, i, Some(PHASE_ATTACK), owner).iter().any(|k| RECALC_FEATS.contains(k)) {
                    let v = self.cur_chara(foe).row.ap;
                    let p = self.feat_pow(s, i, FEAT_BAD_MILK);
                    let en = &mut self.ents[owner];
                    en.tmp_power = (en.tmp_power + (v - p) * 2).max(0);
                    self.ev(Obj::Ent(owner as u8), "point_rewrite_event", vec![]);
                }
            }
            "finish_change_bad_milk_feat" => {
                if fe(self, FEAT_BAD_MILK)
                    && self.ents[owner].hit_points.iter().filter(|&&h| h > 0).count() <= 1
                    && self.ents[owner].direction == DIRECTION_CHARA_CHANGE
                {
                    self.ent_func(owner, "set_direction", vec![V::I(DIRECTION_STAY)]);
                }
            }
            "finish_bad_milk_feat" => {
                if fe(self, FEAT_BAD_MILK) {
                    self.use_feat_event(s, i, FEAT_BAD_MILK);
                    self.on_feat_event(s, i, FEAT_BAD_MILK);
                }
            }
            "finish_turn_bad_milk_feat" => {
                if fe(self, FEAT_BAD_MILK) {
                    self.set_fe(s, i, FEAT_BAD_MILK, false);
                    self.off_feat_event(s, i, FEAT_BAD_MILK);
                }
            }
            "use_mira_hp_feat_damage" => {
                if fe(self, FEAT_MIRA_HP) {
                    let b = Num::of(&self.cv(s, i, "mira_hp_before_hp"));
                    if self.ents[owner].current_hit_point() > b {
                        self.ev(Obj::Ent(owner as u8), "hit_point_changed_event", vec![b.v()]);
                    }
                    self.set_fe(s, i, FEAT_MIRA_HP, false);
                }
            }
            "finish_mira_hp_feat" => {
                if fe(self, FEAT_MIRA_HP) {
                    let oh = self.ents[owner].current_hit_point();
                    self.set_cv(s, i, "mira_hp_before_hp", (oh).v());
                    let heal = self.ents[foe].current_hit_point() - oh;
                    if heal > 0 {
                        self.healed_event(owner, heal);
                    }
                    if heal < 0 {
                        self.damaged_event_nh(owner, -heal);
                    }
                    self.use_feat_event(s, i, FEAT_MIRA_HP);
                }
            }
            "use_skill_drain_feat_damage" => {
                if fe(self, FEAT_SKILL_DRAIN) && self.ents[owner].initiative {
                    let v = if self.duel.tmp_damage > 0 { V::I(self.ents[foe].current_chara_card_no.raw()) } else { V::Nil };
                    self.set_cv(s, i, "skill_drain_target_chara_index", v);
                }
            }
            "finish_skill_drain_feat" => {
                if fe(self, FEAT_SKILL_DRAIN) && self.ents[owner].initiative {
                    self.use_feat_event(s, i, FEAT_SKILL_DRAIN);
                }
            }
            "finish_skill_drain_feat_finish" => {
                if let (true, V::I(t)) = (fe(self, FEAT_SKILL_DRAIN), self.cv(s, i, "skill_drain_target_chara_index")) {
                    // `foe.chara_cards[index]`: a negative index counts from the end.
                    let t = crate::db::live_avatar::ruby_index(self.charas[foe].len(), t)
                        .unwrap_or_else(|| panic!("undefined method `get_feat_ids' for nil:NilClass"));
                    self.set_fe(s, i, FEAT_SKILL_DRAIN, false);
                    if self.get_feat_ids(foe, t).is_empty() {
                        return Some(V::Nil);
                    }
                    let oc = self.ents[owner].current_chara_card_no;
                    if self.charas[foe][t].row.charactor_id == 64 {
                        self.override_my_feats(owner, oc.idx(), 3, COFFIN_ATK, true);
                    } else {
                        match self.feat_pow(s, i, FEAT_SKILL_DRAIN) {
                            4 => {
                                self.override_my_feats(owner, oc.idx(), 3, 0, true);
                                let target_index = self.rand(self.charas[foe][t].row.feats.len() as i64) as usize;
                                self.override_my_feats(foe, t, target_index, COFFIN_BAD_STATUS, false);
                            }
                            5 => {
                                let target_index = self.rand(self.charas[foe][t].row.feats.len() as i64) as usize;
                                let fid = self.charas[foe][t].row.feats[target_index].1;
                                self.override_my_feats(owner, oc.idx(), 3, fid, true);
                                self.override_my_feats(foe, t, target_index, COFFIN_DAMAGE, false);
                            }
                            _ => {}
                        }
                    }
                }
            }
            "finish_override_skill_state" => {
                if self.charas[s][i].special_status[SPECIAL_STATE_OVERRIDE_SKILL][1] > 0 {
                    if self.charas[s][i].status_update {
                        self.charas[s][i].special_status[SPECIAL_STATE_OVERRIDE_SKILL][1] -= 1;
                    }
                    if self.charas[s][i].special_status[SPECIAL_STATE_OVERRIDE_SKILL][1] <= 0 {
                        self.reset_override_feats(s, i);
                    }
                }
            }
            "use_coffin_feat" => {
                if fe(self, FEAT_COFFIN) && self.feat_pow(s, i, FEAT_COFFIN) == 1 {
                    self.ents[owner].tmp_power += 10;
                }
            }
            "finish_coffin_feat" => {
                if fe(self, FEAT_COFFIN) {
                    self.set_fe(s, i, FEAT_COFFIN, false);
                    if self.cur_chara(owner).row.charactor_id == GREGOR {
                        self.use_feat_event(s, i, FEAT_COFFIN);
                    } else {
                        self.off_feat_event(s, i, FEAT_COFFIN);
                    }
                    match self.feat_pow(s, i, FEAT_COFFIN) {
                        0 => self.damaged_event_nh(owner, 1),
                        1 => self.damaged_event_nh(owner, 2),
                        2 => {
                            let l = [STATE_PARALYSIS, STATE_POISON, STATE_SEAL, STATE_BIND];
                            let st = l[self.rand(4) as usize];
                            let cur = self.ents[owner].current_chara_card_no;
                            if self.set_state(owner, cur.idx(), st, 1, 3) {
                                let v = self.charas[owner][cur.idx()].status[st];
                                self.on_buff_event(s, i, true, cur.raw(), st, v[0], v[1]);
                            }
                        }
                        _ => {}
                    }
                    if self.ents[owner].current_hit_point() <= 0 {
                        self.ev(Obj::Ent(foe as u8), "sealed_event", vec![]);
                    }
                }
            }
            "use_dark_eyes_feat" => {
                if fe(self, FEAT_DARK_EYES) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_DARK_EYES);
                }
            }
            "use_dark_eyes_feat_move" => {
                if fe(self, FEAT_DARK_EYES) {
                    self.use_feat_event(s, i, FEAT_DARK_EYES);
                    let m = if self.feat_pow(s, i, FEAT_DARK_EYES) == 15 { -2 } else { -1 };
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(m)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(m)]);
                }
            }
            "use_dark_eyes_feat_damage" => {
                if fe(self, FEAT_DARK_EYES) {
                    if !self.ents[owner].initiative && self.duel.tmp_damage > 0 {
                        self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(1)]);
                        self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(1)]);
                    }
                    self.set_fe(s, i, FEAT_DARK_EYES, false);
                }
            }
            "use_crows_claw_feat" => {
                if fe(self, FEAT_CROWS_CLAW) {
                    let mut lvl = 0;
                    if self.ent_type_point_table_count(owner, super::deck::BLNK, 1, true) > 1 {
                        lvl += 1;
                        if self.ent_type_point_table_count(owner, super::deck::BLNK, 2, true) > 1 {
                            lvl += 1;
                            if self.feat_pow(s, i, FEAT_CROWS_CLAW) > 0 && self.ent_type_point_table_count(owner, super::deck::BLNK, 3, true) > 1 {
                                lvl += 1;
                            }
                        }
                    }
                    self.set_cv(s, i, "feat_crows_clow_level", V::I(lvl));
                    if lvl > 0 {
                        self.ents[owner].tmp_power = Num::I(5 * (3 + lvl));
                    }
                }
            }
            "finish_crows_claw_feat" => {
                if fe(self, FEAT_CROWS_CLAW) {
                    let nos = self.get_feat_nos(s, i);
                    let lvl = self.cv(s, i, "feat_crows_clow_level").i();
                    if nos.contains(&FEAT_DARK_EYES) && lvl > 1 {
                        self.set_fe(s, i, FEAT_DARK_EYES, true);
                    }
                    if nos.contains(&FEAT_DARK_EYES) && nos.contains(&FEAT_SUNSET) && lvl > 2 {
                        self.set_fe(s, i, FEAT_SUNSET, true);
                    }
                    self.set_fe(s, i, FEAT_CROWS_CLAW, false);
                    self.use_feat_event(s, i, FEAT_CROWS_CLAW);
                }
            }
            "use_mole_feat_damage" => {
                if fe(self, FEAT_MOLE) {
                    if self.duel.tmp_damage <= 0 {
                        let c = self.feat_pow(s, i, FEAT_MOLE) / 2;
                        let d = self.attribute_damage(s, i, ATTRIBUTE_COUNTER, foe, c);
                        self.damaged_event(foe, d);
                        self.buff_foe(s, i, STATE_MOVE_DOWN, 1, 2);
                    }
                    self.set_fe(s, i, FEAT_MOLE, false);
                }
            }
            "use_sunset_feat_damage_check" => {
                if fe(self, FEAT_SUNSET) {
                    self.set_cv(s, i, "feat_sunset_damage", (self.duel.tmp_damage).v());
                }
            }
            "use_sunset_feat_const_damage" => {
                if fe(self, FEAT_SUNSET) {
                    self.set_fe(s, i, FEAT_SUNSET, false);
                    let se = self.second_entrant();
                    let fc = self.ents[foe].current_chara_card_no;
                    let hps: Vec<usize> = (0..self.ents[se].hit_points.len()).filter(|&k| self.ents[se].hit_points[k] > 0 && !fc.is(k)).collect();
                    let d = Num::of(&self.cv(s, i, "feat_sunset_damage")).min(self.feat_pow(s, i, FEAT_SUNSET));
                    if d > 0 {
                        self.attribute_party_damage(s, i, foe, hps, d, ATTRIBUTE_CONSTANT, TARGET_TYPE_RANDOM, 1, false);
                    }
                }
            }
            "use_vine_feat" => {
                if fe(self, FEAT_VINE) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_VINE);
                    self.set_cv(s, i, "feat_vine_distance", V::I(self.ents[owner].distance));
                }
            }
            "use_vine_feat_damage" => {
                if fe(self, FEAT_VINE) {
                    self.buff_foe(s, i, STATE_MOVE_DOWN, 1, 5);
                }
            }
            "finish_vine_feat_turn" => {
                if fe(self, FEAT_VINE) {
                    self.set_cv(s, i, "feat_vine_distance", V::Nil);
                    self.set_fe(s, i, FEAT_VINE, false);
                }
            }
            "use_grape_vine_feat" => {
                if fe(self, FEAT_GRAPE_VINE) {
                    if self.cv(s, i, "feat_vine_distance") == V::I(self.ents[owner].distance) {
                        self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_GRAPE_VINE);
                    } else {
                        self.off_feat_event(s, i, FEAT_GRAPE_VINE);
                        self.set_fe(s, i, FEAT_GRAPE_VINE, false);
                    }
                }
            }
            "use_grape_vine_feat_foe" => {
                if fe(self, FEAT_GRAPE_VINE) {
                    let p = self.feat_pow(s, i, FEAT_GRAPE_VINE);
                    let en = &mut self.ents[foe];
                    en.tmp_power = (en.tmp_power - p).max(0);
                    self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                    self.use_feat_event(s, i, FEAT_GRAPE_VINE);
                }
            }
            "use_thunder_struck_feat" => {
                if fe(self, FEAT_THUNDER_STRUCK) {
                    let m = self.ents[owner].current_hit_point() * 2;
                    let max = self.feat_pow(s, i, FEAT_THUNDER_STRUCK);
                    self.ents[owner].tmp_power += m.min(max);
                }
            }
            "finish_thunder_struck_feat" => {
                if fe(self, FEAT_THUNDER_STRUCK) {
                    self.use_feat_event(s, i, FEAT_THUNDER_STRUCK);
                    self.damaged_event_nh(owner, 1);
                }
            }
            "use_weave_world_feat" => {
                if fe(self, FEAT_WEAVE_WORLD) {
                    self.ents[owner].tmp_power += 5;
                }
            }
            "finish_weave_world_feat" => {
                if fe(self, FEAT_WEAVE_WORLD) {
                    self.set_fe(s, i, FEAT_WEAVE_WORLD, false);
                    self.use_feat_event(s, i, FEAT_WEAVE_WORLD);
                    let mut dmg = self.get_battle_table_point(owner, ARW);
                    for &c in &self.ents[foe].cards {
                        let k = &self.cards[c];
                        if k.u_type == SWD {
                            dmg += k.u_value;
                        } else if k.b_type == SWD {
                            dmg += k.b_value;
                        }
                    }
                    let v = dmg.div_euclid(self.feat_pow(s, i, FEAT_WEAVE_WORLD));
                    let se = self.second_entrant();
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, v);
                    self.damaged_event(se, d);
                }
            }
            "check_table_collection_feat_move" | "check_table_collection_feat_battle" => {
                if !self.cv(s, i, "feat_collection_card_list").truthy() {
                    self.set_cv(s, i, "feat_collection_card_list", V::A(vec![]));
                }
                let turn = self.duel.turn;
                let mut keep = self.turn_list(s, i, "feat_collection_card_list", turn).unwrap_or_default();
                keep.extend(self.ents[foe].table.clone());
                self.set_turn_list(s, i, "feat_collection_card_list", turn, keep);
            }
            "use_collection_feat_deal" => {
                if self.cv(s, i, "feat_collection_card_list").truthy() {
                    let turn = self.duel.turn;
                    if turn > 1 {
                        if let Some(mut l) = self.turn_list(s, i, "feat_collection_card_list", turn - 1) {
                            self.ents[owner].table.clear();
                            l.sort_by_key(|&c| self.cards[c].get_value_max(None));
                            let mut deal = vec![];
                            for &c in l.iter().rev() {
                                let in_deck = self.deck.deck_cards.contains(&Some(c));
                                if !in_deck && !self.ents[foe].cards.contains(&c) && !self.ents[owner].cards.contains(&c) {
                                    deal.push(c);
                                }
                                if deal.len() > 1 {
                                    break;
                                }
                            }
                            let v = V::A(deal.into_iter().map(V::Card).collect());
                            self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![v]);
                        }
                    }
                }
                self.set_cv(s, i, "feat_collection_card_list", V::A(vec![]));
            }
            "finish_collection_feat" => {
                if fe(self, FEAT_COLLECTION) && self.ents[owner].initiative {
                    self.use_feat_event(s, i, FEAT_COLLECTION);
                }
            }
            "check_ending_collection_feat" => {
                if fe(self, FEAT_COLLECTION) {
                    self.set_fe(s, i, FEAT_COLLECTION, false);
                } else {
                    self.set_cv(s, i, "feat_collection_card_list", V::A(vec![]));
                }
            }
            "use_restriction_feat" => {
                if fe(self, FEAT_RESTRICTION) {
                    let n = self.ents[owner].table.clone().into_iter().filter(|&c| self.cards[c].battle_point(DEF) != 0).count() as i64;
                    self.ents[owner].tmp_power += n;
                }
            }
            "finish_restriction_feat" | "finish_dabs_feat" => {
                let no = if f == "finish_dabs_feat" { FEAT_DABS } else { FEAT_RESTRICTION };
                if fe(self, no) {
                    self.use_feat_event(s, i, no);
                    let ty = if no == FEAT_DABS {
                        DEF
                    } else if self.ents[owner].distance == 1 {
                        SWD
                    } else {
                        ARW
                    };
                    let num = self.grave_card_count(1) / 15 + 1;
                    let cards = self.draw_grave_cards(num, ty);
                    let v = V::A(cards.into_iter().map(V::Card).collect());
                    self.ev(Obj::Ent(owner as u8), "grave_dealed_event", vec![v]);
                    self.set_fe(s, i, no, false);
                }
            }
            "use_vibration_feat" => {
                if fe(self, FEAT_VIBRATION) {
                    let v = self.grave_card_count(4) * self.feat_pow(s, i, FEAT_VIBRATION);
                    self.ents[owner].tmp_power += v;
                }
            }
            "use_tot_feat_damage" => {
                if fe(self, FEAT_TOT) {
                    let target = if self.ents[owner].distance == 1 { SWD } else { ARW };
                    let mut aca = self.ents[foe].cards.clone();
                    self.rng.shuffle(&mut aca);
                    let mut cnt = 0;
                    for ac in aca {
                        if self.cards[ac].get_types().contains(&target) {
                            cnt += self.chara_discard(s, i, foe, ac);
                        }
                        if cnt >= 2 {
                            break;
                        }
                    }
                    if cnt < 2 {
                        let p = self.feat_pow(s, i, FEAT_TOT);
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, p);
                        self.damaged_event(foe, d);
                        self.buff_foe(s, i, STATE_STONE, 1, 3);
                    }
                    self.set_fe(s, i, FEAT_TOT, false);
                }
            }
            "finish_duck_apple_feat" => {
                if fe(self, FEAT_DUCK_APPLE) {
                    self.use_feat_event(s, i, FEAT_DUCK_APPLE);
                    self.set_fe(s, i, FEAT_DUCK_APPLE, false);
                    let exist = |w: &World, c: usize| {
                        let k = &w.cards[c];
                        if k.u_type == SWD {
                            k.u_value
                        } else if k.b_type == SWD {
                            k.b_value
                        } else {
                            0
                        }
                    };
                    let mut tp: i64 = self.ents[owner].cards.iter().map(|&c| exist(self, c)).sum();
                    let p = self.feat_pow(s, i, FEAT_DUCK_APPLE);
                    let max = 6 + if p == 5 { 2 } else { 0 } + if p == 7 { 4 } else { 0 };
                    let mut dealt = 0;
                    while tp < p {
                        let cards = self.ev(Obj::Deck, "draw_cards_event", vec![V::I(1)]);
                        for c in cards.cards() {
                            tp += exist(self, c);
                            self.ev(Obj::Ent(owner as u8), "dealed_event", vec![V::Card(c)]);
                        }
                        self.ev(Obj::Ent(owner as u8), "special_dealed_event", vec![cards]);
                        dealt += 1;
                        if dealt >= max {
                            break;
                        }
                    }
                }
            }
            "use_rampage_feat_damage" => {
                if fe(self, FEAT_RAMPAGE) {
                    // `*_DAMAGE_SET[pow]`: a negative pow counts from the end, any other raises on nil.
                    let set: Vec<i64> = match self.feat_pow(s, i, FEAT_RAMPAGE) {
                        0 | -3 => (-2..=5).collect(),
                        1 | -2 => (-1..=5).collect(),
                        2 | -1 => (1..=8).collect(),
                        _ => panic!("undefined method `sample' for nil:NilClass"),
                    };
                    let mut add = *self.rng.sample(&set).unwrap();
                    let mut msg = add.to_string();
                    if self.charas[s][i].status[STATE_CONTROL][1] > 0 {
                        add += 4;
                        msg.push_str("+4");
                    }
                    self.ev(Obj::Ent(owner as u8), "special_message_event", vec![V::S("EX_THIRTEEN_EYES".into()), V::S(msg)]);
                    self.duel.tmp_damage = (self.duel.tmp_damage + add).max(0);
                    self.set_fe(s, i, FEAT_RAMPAGE, false);
                }
            }
            "check_scratch_fire_feat" | "check_blue_ruin_feat" => {
                let (no, ty) = if f == "check_scratch_fire_feat" { (FEAT_SCRATCH_FIRE, SWD) } else { (FEAT_BLUE_RUIN, ARW) };
                self.ents[owner].reset_feat_on_cards(no);
                if self.get_battle_table_point(owner, ty) > 0 {
                    self.chara_check_feat(s, i, no);
                } else {
                    self.off_feat_event(s, i, no);
                    self.set_fe(s, i, no, false);
                }
                self.point_check(owner, POINT_CHECK_BATTLE, false);
            }
            "use_scratch_fire_feat" => {
                if fe(self, FEAT_SCRATCH_FIRE) {
                    let v = self.table_point_check(owner, SWD);
                    self.ents[owner].tmp_power += v;
                }
            }
            "use_scratch_fire_feat_damage" => {
                if fe(self, FEAT_SCRATCH_FIRE) {
                    // `*_DAMAGE_SET[pow]`: a negative pow counts from the end, any other raises on nil.
                    let set: Vec<i64> = match self.feat_pow(s, i, FEAT_SCRATCH_FIRE) {
                        0 | -3 => (0..=2).collect(),
                        1 | -2 => (0..=3).collect(),
                        2 | -1 => (1..=4).collect(),
                        _ => panic!("undefined method `sample' for nil:NilClass"),
                    };
                    let add = *self.rng.sample(&set).unwrap();
                    self.duel.tmp_damage += add;
                    self.ev(Obj::Ent(owner as u8), "special_message_event", vec![V::S("EX_THIRTEEN_EYES".into()), V::I(add)]);
                    self.set_fe(s, i, FEAT_SCRATCH_FIRE, false);
                }
            }
            "finish_scratch_fire_feat" => {
                if fe(self, FEAT_SCRATCH_FIRE) {
                    self.use_feat_event(s, i, FEAT_SCRATCH_FIRE);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(1)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(1)]);
                }
            }
            "finish_blue_ruin_feat" => {
                if fe(self, FEAT_BLUE_RUIN) {
                    self.set_fe(s, i, FEAT_BLUE_RUIN, false);
                    self.use_feat_event(s, i, FEAT_BLUE_RUIN);
                    let t = self.table_point_check(owner, ARW);
                    let bullets = if t > 0 {
                        let l: Vec<i64> = (1..=t).collect();
                        *self.rng.sample(&l).unwrap()
                    } else {
                        0
                    };
                    let mut targets: Vec<usize> = vec![];
                    for _ in 0..bullets {
                        let hps: Vec<usize> = (0..self.ents[foe].hit_points.len()).filter(|&k| self.ents[foe].hit_points[k] > 0).collect();
                        if hps.is_empty() {
                            break;
                        }
                        let idx = hps[self.rand(hps.len() as i64) as usize];
                        if !targets.contains(&idx) {
                            targets.push(idx);
                        }
                        self.attribute_party_damage(s, i, foe, vec![idx], 1, ATTRIBUTE_CONSTANT, TARGET_TYPE_SINGLE, 1, false);
                    }
                    let turn = if self.feat_pow(s, i, FEAT_BLUE_RUIN) > 1 { 5 } else { 4 };
                    for k in targets {
                        if self.set_state(foe, k, STATE_DARK, 1, turn) {
                            let v = self.charas[foe][k].status[STATE_DARK];
                            self.on_buff_event(s, i, false, k as i64, STATE_DARK, v[0], v[1]);
                        }
                    }
                }
            }
            "use_third_step_feat_damage" => {
                if fe(self, FEAT_THIRD_STEP) {
                    let lo = self.feat_pow(s, i, FEAT_THIRD_STEP);
                    let hi = self.table_point_check(owner, DEF);
                    let l: Vec<i64> = (lo..=hi).collect();
                    let Some(&red0) = self.rng.sample(&l) else {
                        // `[].sample` is nil: `nil + 3` raises under CONTROL; otherwise the
                        // message goes out with "" and `tmp_damage -= nil` raises.
                        if self.charas[s][i].status[STATE_CONTROL][1] > 0 {
                            panic!("undefined method `+' for nil:NilClass");
                        }
                        self.ev(Obj::Ent(owner as u8), "special_message_event", vec![V::S("THIRD_STEP".into()), V::S(String::new())]);
                        panic!("nil can't be coerced into Integer");
                    };
                    let mut red = red0;
                    let mut msg = red.to_string();
                    if self.charas[s][i].status[STATE_CONTROL][1] > 0 {
                        red += 3;
                        msg.push_str("+3");
                    }
                    self.ev(Obj::Ent(owner as u8), "special_message_event", vec![V::S("THIRD_STEP".into()), V::S(msg)]);
                    self.duel.tmp_damage = (self.duel.tmp_damage - red).max(0);
                    self.set_fe(s, i, FEAT_THIRD_STEP, false);
                }
            }
            "finish_third_step_feat" => {
                if fe(self, FEAT_THIRD_STEP) {
                    self.use_feat_event(s, i, FEAT_THIRD_STEP);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-1)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-1)]);
                }
            }
            "use_metal_shield_feat" => {
                if fe(self, FEAT_METAL_SHIELD) && !self.ents[owner].initiative {
                    let awcs = match self.cv(s, i, "awcs") {
                        V::A(a) => a,
                        _ => panic!("undefined method `include?' for nil:NilClass"),
                    };
                    let p = if awcs.contains(&V::I(self.ents[owner].distance)) { self.feat_pow(s, i, FEAT_METAL_SHIELD) } else { 1 };
                    self.ents[owner].tmp_power += p;
                }
            }
            "finish_metal_shield_feat" => {
                self.set_cv(s, i, "metal_shield_checked", V::B(false));
                if fe(self, FEAT_METAL_SHIELD) {
                    self.set_fe(s, i, FEAT_METAL_SHIELD, false);
                    self.use_feat_event(s, i, FEAT_METAL_SHIELD);
                }
            }
            "use_magnetic_field_feat" => {
                if fe(self, FEAT_MAGNETIC_FIELD) && !self.ents[owner].initiative {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_MAGNETIC_FIELD);
                }
            }
            "finish_magnetic_field_feat" => {
                if fe(self, FEAT_MAGNETIC_FIELD) {
                    self.use_feat_event(s, i, FEAT_MAGNETIC_FIELD);
                    let fc = self.ents[foe].current_chara_card_no;
                    self.set_special_state(foe, fc.idx(), SPECIAL_STATE_MAGNETIC_FIELD, 1, 1);
                }
            }
            "use_afterglow_feat_damage" => {
                if fe(self, FEAT_AFTERGLOW) {
                    let pt = self.table_point_check(owner, DEF);
                    let td = self.duel.tmp_damage;
                    if td >= pt && td <= pt + self.feat_pow(s, i, FEAT_AFTERGLOW) {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_REFLECTION, foe, td);
                        self.damaged_event(foe, d);
                        self.duel.tmp_damage = Num::I(0);
                    }
                    self.set_fe(s, i, FEAT_AFTERGLOW, false);
                }
            }
            "use_keeper_feat" => {
                if fe(self, FEAT_KEEPER) {
                    let v = self.table_point_check(owner, SPC);
                    self.set_special_state(s, i, SPECIAL_STATE_CONST_COUNTER, v, 1);
                    self.use_feat_event(s, i, FEAT_KEEPER);
                }
            }
            "finish_keeper_feat" => {
                if fe(self, FEAT_KEEPER) {
                    self.charas[s][i].special_status[SPECIAL_STATE_CONST_COUNTER][1] = 0;
                    self.set_fe(s, i, FEAT_KEEPER, false);
                }
            }
            "finish_healing_schock_feat" => {
                if fe(self, FEAT_HEALING_SCHOCK) {
                    self.set_fe(s, i, FEAT_HEALING_SCHOCK, false);
                    self.use_feat_event(s, i, FEAT_HEALING_SCHOCK);
                    let se = self.second_entrant();
                    let sc = self.ents[se].current_chara_card_no;
                    let hps: Vec<usize> = (0..self.ents[se].hit_points.len()).filter(|&k| !sc.is(k) && self.ents[se].hit_points[k] > 0).collect();
                    let p = self.feat_pow(s, i, FEAT_HEALING_SCHOCK);
                    for k in hps {
                        self.ev(Obj::Ent(se as u8), "party_healed_event", vec![V::I(k as i64), V::I(p)]);
                    }
                    let m = self.ents[owner].cards_max + 1;
                    self.set_cards_max(owner, m);
                    self.damaged_event_nh(owner, 99);
                    if self.ents[owner].current_hit_point() <= 0 {
                        self.ev(Obj::Ent(foe as u8), "sealed_event", vec![]);
                    }
                }
            }
            "use_trap_chase_feat_damage" => {
                if fe(self, FEAT_TRAP_CHASE) {
                    if self.duel.tmp_damage > 0 {
                        let mut aca = self.ents[foe].cards.clone();
                        self.rng.shuffle(&mut aca);
                        // duel.tmp_damage.times { ... }
                        for c in aca.into_iter().take(self.duel.tmp_damage.times() as usize) {
                            self.chara_discard(s, i, foe, c);
                        }
                    }
                    self.set_fe(s, i, FEAT_TRAP_CHASE, false);
                }
            }
            "use_panic_feat_damage" | "use_tailoring_feat_damage" => {
                let no = if f == "use_panic_feat_damage" { FEAT_PANIC } else { FEAT_TAILORING };
                if fe(self, no) {
                    if self.duel.tmp_damage > 0 {
                        self.buff_foe(s, i, STATE_POISON, 1, 3);
                    }
                    self.set_fe(s, i, no, false);
                }
            }
            "finish_bullet_counter_feat" => {
                if fe(self, FEAT_BULLET_COUNTER) {
                    self.use_feat_event(s, i, FEAT_BULLET_COUNTER);
                    self.set_fe(s, i, FEAT_BULLET_COUNTER, false);
                    if self.duel.tmp_damage <= 0 {
                        let hps: Vec<usize> = (0..self.ents[foe].hit_points.len())
                            .filter(|&k| {
                                let st = &self.charas[foe][k].status;
                                (st[STATE_POISON][1] > 0 || st[STATE_POISON2][1] > 0) && self.ents[foe].hit_points[k] > 0
                            })
                            .collect();
                        if !hps.is_empty() {
                            self.attribute_party_damage(s, i, foe, hps, 3, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                        }
                    }
                }
            }
            "use_bean_storm_feat" => {
                if fe(self, FEAT_BEAN_STORM) {
                    let mut v = self.feat_pow(s, i, FEAT_BEAN_STORM);
                    if self.cur_chara(foe).status[STATE_BIND][1] > 0 {
                        v += 5;
                    }
                    self.ents[owner].tmp_power += v;
                }
            }
            "finish_joker_feat" => {
                if fe(self, FEAT_JOKER) {
                    self.ev(Obj::Deck, "append_joker_card_event", vec![]);
                    self.use_feat_event(s, i, FEAT_JOKER);
                    self.set_fe(s, i, FEAT_JOKER, false);
                }
            }
            "use_familiar_feat" => {
                if fe(self, FEAT_FAMILIAR) {
                    let n = self.ents[owner].cards.iter().filter(|&&c| self.cards[c].joker()).count() as i64;
                    let v = self.feat_pow(s, i, FEAT_FAMILIAR) + 6 * n;
                    self.ents[owner].tmp_power += v;
                }
            }
            "finish_familiar_feat" | "use_crown_crown_feat_damage" => {
                let no = if f == "finish_familiar_feat" { FEAT_FAMILIAR } else { FEAT_CROWN_CROWN };
                if fe(self, no) {
                    if no == FEAT_FAMILIAR {
                        self.use_feat_event(s, i, no);
                    } else {
                        let n = self.ents[owner].cards.iter().filter(|&&c| self.cards[c].joker()).count() as i64;
                        self.duel.tmp_damage += n * 2;
                    }
                    if let Some(&c) = self.ents[owner].cards.iter().find(|&&c| self.cards[c].joker()) {
                        self.chara_discard(s, i, owner, c);
                    }
                    self.set_fe(s, i, no, false);
                }
            }
            "use_riddle_box_feat_damage" => {
                if fe(self, FEAT_RIDDLE_BOX) {
                    let p = self.feat_pow(s, i, FEAT_RIDDLE_BOX);
                    for e in [owner, foe] {
                        let n = self.ents[e].cards.iter().filter(|&&c| self.cards[c].joker()).count() as i64;
                        let num = if n * p > 15 { 15 - n } else { n * (p - 1) };
                        if num > 0 {
                            for _ in 0..num {
                                self.ev(Obj::Deck, "append_joker_card_event", vec![V::B(true)]);
                            }
                            self.special_deal(e, num);
                        }
                    }
                }
                self.set_fe(s, i, FEAT_RIDDLE_BOX, false);
            }
            "finish_flutter_sword_dance_feat" => {
                if fe(self, FEAT_FLUTTER_SWORD_DANCE) {
                    self.use_feat_event(s, i, FEAT_FLUTTER_SWORD_DANCE);
                    self.set_fe(s, i, FEAT_FLUTTER_SWORD_DANCE, false);
                    let o = self.ents[owner].tmp_power;
                    self.ents[owner].tmp_power = if self.charas[s][i].status[STATE_PARALYSIS][1] > 0 { Num::I(0) } else { self.ents[foe].tmp_power };
                    self.ents[foe].tmp_power = o;
                }
            }
            "use_ritual_of_bravery_feat" => {
                if fe(self, FEAT_RITUAL_OF_BRAVERY) {
                    let v = self.feat_pow(s, i, FEAT_RITUAL_OF_BRAVERY) + (self.ents[owner].cards.len() as i64 - self.ents[foe].cards.len() as i64).abs() * 2;
                    self.ents[owner].tmp_power += v;
                }
            }
            "finish_ritual_of_bravery_feat" => {
                if fe(self, FEAT_RITUAL_OF_BRAVERY) {
                    self.use_feat_event(s, i, FEAT_RITUAL_OF_BRAVERY);
                }
                self.set_fe(s, i, FEAT_RITUAL_OF_BRAVERY, false);
            }
            "use_hunting_cheetah_feat" => {
                if fe(self, FEAT_HUNTING_CHEETAH) {
                    self.ents[owner].tmp_power += self.ents[owner].table.len() as i64;
                }
            }
            "use_hunting_cheetah_feat_damage" => {
                if fe(self, FEAT_HUNTING_CHEETAH) {
                    if self.ents[owner].table.len() as i64 - self.ents[foe].table.len() as i64 >= 2 {
                        let (d, atk, def) = (self.duel.tmp_damage, self.duel.tmp_dice_heads_atk, self.duel.tmp_dice_heads_def);
                        let dice = self.duel_func("battle_result", vec![]);
                        self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![dice]);
                        self.duel.tmp_damage += d;
                        self.duel.tmp_dice_heads_atk += atk;
                        self.duel.tmp_dice_heads_def += def;
                    }
                    self.set_fe(s, i, FEAT_HUNTING_CHEETAH, false);
                }
            }
            "use_probe_feat" => {
                if fe(self, FEAT_PROBE) {
                    self.use_feat_event(s, i, FEAT_PROBE);
                    self.set_fe(s, i, FEAT_PROBE, false);
                    if !self.ents[owner].cards.is_empty() {
                        // sort_by { swd*10 + spc > 1 ? spc*9 : 3 + arw } (Ruby precedence)
                        let mut sorted = self.ents[owner].cards.clone();
                        sorted.sort_by_key(|&c| {
                            let k = &self.cards[c];
                            if k.get_value_max(Some(SWD)) * 10 + k.get_value_max(Some(SPC)) > 1 {
                                k.get_value_max(Some(SPC)) * 9
                            } else {
                                3 + k.get_value_max(Some(ARW))
                            }
                        });
                        let fc = self.ents[foe].current_chara_card_no;
                        let mut it = sorted.into_iter();
                        for _ in 0..3 {
                            if !self.ents[owner].cards.is_empty() {
                                let c = it.next();
                                let c = c.filter(|c| self.ents[owner].cards.contains(c)).expect("probe: card left the hand");
                                self.steal_deal(foe, fc.idx(), c);
                            }
                        }
                    }
                }
            }
            "finish_tailoring_feat" => {
                if fe(self, FEAT_TAILORING) {
                    let sp = &mut self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS];
                    if sp[1] < 3 {
                        sp[1] += 1;
                    }
                    let n = sp[1];
                    self.ev(Obj::Chara(s as u8, i as u8), "stuffed_toys_set_event", vec![V::B(true), V::I(n)]);
                    self.use_feat_event(s, i, FEAT_TAILORING);
                }
            }
            "use_cut_feat" => {
                if fe(self, FEAT_CUT) {
                    let m = if self.charas[s][i].status[STATE_CONTROL][1] > 0 { 3 } else { 2 };
                    self.ents[owner].tmp_power += self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS][1] * m;
                }
            }
            "finish_cut_feat" => {
                if fe(self, FEAT_CUT) {
                    if self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS][1] > 1 {
                        self.buff_foe(s, i, STATE_BIND, 1, 3);
                    }
                    self.set_fe(s, i, FEAT_CUT, false);
                    self.use_feat_event(s, i, FEAT_CUT);
                }
            }
            "use_sewing_feat" => {
                if fe(self, FEAT_SEWING) {
                    let v = self.feat_pow(s, i, FEAT_SEWING) + self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS][1] * 3;
                    self.ents[owner].tmp_power += v;
                }
            }
            "finish_sewing_feat" => {
                if fe(self, FEAT_SEWING) {
                    self.set_fe(s, i, FEAT_SEWING, false);
                    self.use_feat_event(s, i, FEAT_SEWING);
                    if self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS][1] == 3 {
                        let se = self.second_entrant();
                        self.healed_event(se, 3);
                        self.buff_foe(s, i, STATE_DOLL, 1, 3);
                        self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS][1] = 0;
                    }
                    let sp = &mut self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS];
                    if sp[1] < 3 {
                        sp[1] += 1;
                    }
                    let n = sp[1];
                    self.ev(Obj::Chara(s as u8, i as u8), "stuffed_toys_set_event", vec![V::B(true), V::I(n)]);
                }
            }
            "finish_cancellation_feat" => {
                if fe(self, FEAT_CANCELLATION) {
                    self.set_fe(s, i, FEAT_CANCELLATION, false);
                    self.use_feat_event(s, i, FEAT_CANCELLATION);
                    let n = self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS][1];
                    if n > 0 {
                        self.buff_foe(s, i, STATE_DEF_DOWN, 6, 5);
                    }
                    if n > 1 {
                        self.buff_foe(s, i, STATE_ATK_DOWN, 6, 5);
                    }
                    if n > 2 {
                        self.buff_foe(s, i, STATE_MOVE_DOWN, 2, 5);
                    }
                    let m = if self.charas[s][i].status[STATE_CONTROL][1] > 0 { 3 } else { 2 };
                    let se = self.second_entrant();
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, n * m);
                    self.damaged_event(se, d);
                    self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS][1] = 0;
                    self.ev(Obj::Chara(s as u8, i as u8), "stuffed_toys_set_event", vec![V::B(true), V::I(0)]);
                }
            }
            "finish_seiho_feat" | "use_dokko_feat_damage" | "use_nyoi_feat_damage" => {
                let no = match f {
                    "finish_seiho_feat" => FEAT_SEIHO,
                    "use_dokko_feat_damage" => FEAT_DOKKO,
                    _ => FEAT_NYOI,
                };
                if fe(self, no) {
                    if no == FEAT_SEIHO {
                        self.use_feat_event(s, i, no);
                    }
                    self.set_fe(s, i, no, false);
                    let rule = |v: i64| -> Option<i64> {
                        match no {
                            FEAT_SEIHO => (v < 4).then_some(v + 1),
                            FEAT_DOKKO => (v == 4 || v == 5).then_some(6),
                            _ => (v == 6).then_some(9),
                        }
                    };
                    for c in self.ents[owner].cards.clone() {
                        if (1..=60).contains(&self.cards[c].id) {
                            let k = self.cards[c].clone();
                            if k.u_type == SWD {
                                if let Some(v) = rule(k.u_value) {
                                    self.rewrite_value(c, true, v);
                                }
                            }
                            if k.b_type == SWD {
                                if let Some(v) = rule(self.cards[c].b_value) {
                                    self.rewrite_value(c, false, v);
                                }
                            }
                        }
                    }
                    if no == FEAT_NYOI && self.duel.tmp_damage > 0 {
                        for c in self.ents[foe].cards.clone() {
                            if (1..=60).contains(&self.cards[c].id) {
                                if self.cards[c].u_value > 1 {
                                    let v = self.cards[c].u_value - 1;
                                    self.rewrite_value(c, true, v);
                                }
                                if self.cards[c].b_value > 1 {
                                    let v = self.cards[c].b_value - 1;
                                    self.rewrite_value(c, false, v);
                                }
                            }
                        }
                    }
                }
            }
            "use_kongo_feat" => {
                if fe(self, FEAT_KONGO) && self.ents[owner].distance == 3 {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_KONGO);
                }
            }
            "use_kongo_feat_damage" => {
                if fe(self, FEAT_KONGO) {
                    if self.ents[owner].distance == 1 {
                        let se = self.second_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, 8);
                        self.damaged_event(se, d);
                    }
                    if !self.instant_kill_guard(foe) {
                        self.buff_foe(s, i, STATE_STOP, 1, 1);
                    }
                    self.set_fe(s, i, FEAT_KONGO, false);
                }
            }
            "finish_carp_quake_feat" => {
                if fe(self, FEAT_CARP_QUAKE) {
                    self.use_feat_event(s, i, FEAT_CARP_QUAKE);
                    self.set_fe(s, i, FEAT_CARP_QUAKE, false);
                    let p = self.feat_pow(s, i, FEAT_CARP_QUAKE);
                    let r = self.rand_num(p) + 1;
                    self.special_deal(foe, r);
                    let r = self.rand_num(p) + 1;
                    self.special_deal(owner, r);
                }
            }
            "use_carp_lightning_feat" => {
                if fe(self, FEAT_CARP_LIGHTNING) {
                    self.ents[owner].tmp_power += 4 + self.feat_pow(s, i, FEAT_CARP_LIGHTNING) * 4;
                }
            }
            "use_carp_lightning_feat_damage" => {
                if fe(self, FEAT_CARP_LIGHTNING) {
                    self.set_fe(s, i, FEAT_CARP_LIGHTNING, false);
                    let p = self.feat_pow(s, i, FEAT_CARP_LIGHTNING);
                    let up = self.duel.tmp_damage < 5;
                    let mut h = self.ents[foe].cards.clone();
                    self.rng.shuffle(&mut h);
                    let mut cnt = 0;
                    for c in h {
                        if cnt >= 7 {
                            break;
                        }
                        if (1..=60).contains(&self.cards[c].id) {
                            let mut rw = false;
                            for u in [true, false] {
                                let v = if u { self.cards[c].u_value } else { self.cards[c].b_value };
                                if up && v < 9 {
                                    self.rewrite_value(c, u, (v + p).min(9));
                                    rw = true;
                                } else if !up && v > 1 {
                                    self.rewrite_value(c, u, (v - p).max(1));
                                    rw = true;
                                }
                            }
                            if rw {
                                cnt += 1;
                            }
                        }
                    }
                }
            }
            "use_field_lock_feat" => {
                if fe(self, FEAT_FIELD_LOCK) {
                    self.ev(Obj::Ent(owner as u8), "set_field_status_event", vec![V::I(super::entrant::FIELD_AC_LOCK as i64), V::I(1), V::I(1)]);
                    self.use_feat_event(s, i, FEAT_FIELD_LOCK);
                    self.set_fe(s, i, FEAT_FIELD_LOCK, false);
                }
            }
            "use_arrest_feat" => {
                if fe(self, FEAT_ARREST) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_ARREST) * self.ents[owner].distance;
                }
            }
            "use_arrest_feat_damage" => {
                if fe(self, FEAT_ARREST) {
                    self.set_fe(s, i, FEAT_ARREST, false);
                    if self.duel.tmp_damage <= 0 && self.ents[foe].tmp_power > 0 {
                        let n = self.duel.tmp_dice_heads_def - self.duel.tmp_dice_heads_atk;
                        let mut ids: Vec<i64> = self.ents[foe].cards.iter().map(|&c| self.cards[c].id).collect();
                        if n >= 1 && !ids.is_empty() {
                            self.rng.shuffle(&mut ids);
                            for id in ids.into_iter().take(n as usize) {
                                self.ev(Obj::Ent(foe as u8), "card_lock_event", vec![V::I(id)]);
                            }
                        }
                    }
                }
            }
            "use_quick_draw_feat" => {
                if fe(self, FEAT_QUICK_DRAW) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_QUICK_DRAW) + self.ents[owner].distance * 2;
                }
            }
            "use_gaze_feat" => {
                if fe(self, FEAT_GAZE) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_GAZE) * self.ents[foe].table.len() as i64;
                }
            }
            "finish_gaze_feat" => {
                if fe(self, FEAT_GAZE) {
                    self.set_fe(s, i, FEAT_GAZE, false);
                    self.use_feat_event(s, i, FEAT_GAZE);
                    let mut t = self.ents[foe].table.clone();
                    t.sort_by_key(|&c| (self.cards[c].u_value, self.cards[c].b_value));
                    let draw: Vec<usize> = t.into_iter().take(2).collect();
                    self.ents[foe].table.clear();
                    let ids: Vec<i64> = draw.iter().map(|&c| self.cards[c].id).collect();
                    let v = V::A(draw.into_iter().map(V::Card).collect());
                    self.ev(Obj::Ent(foe as u8), "grave_dealed_event", vec![v]);
                    for id in ids {
                        self.ev(Obj::Ent(foe as u8), "card_lock_event", vec![V::I(id)]);
                    }
                }
            }
            "use_monitoring_feat" => {
                if fe(self, FEAT_MONITORING) && self.ents[owner].distance == 1 {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_MONITORING);
                }
            }
            "use_monitoring_feat_damage" => {
                if fe(self, FEAT_MONITORING) {
                    self.ents[foe].monitoring = true;
                    let fc = self.ents[foe].current_chara_card_no;
                    self.set_special_state(foe, fc.idx(), SPECIAL_STATE_MONITORING, 0, 1);
                }
            }
            "finish_time_lag_draw_feat" => {
                if fe(self, FEAT_TIME_LAG_DRAW) {
                    self.use_feat_event(s, i, FEAT_TIME_LAG_DRAW);
                    self.set_fe(s, i, FEAT_TIME_LAG_DRAW, false);
                    self.set_special_state(s, i, SPECIAL_STATE_TIME_LAG_DROW, 0, 1);
                }
            }
            "finish_time_lag_buff_feat" => {
                if fe(self, FEAT_TIME_LAG_BUFF) {
                    self.use_feat_event(s, i, FEAT_TIME_LAG_BUFF);
                    self.set_fe(s, i, FEAT_TIME_LAG_BUFF, false);
                    let p = self.feat_pow(s, i, FEAT_TIME_LAG_BUFF);
                    for k in 0..self.ents[owner].hit_points.len() {
                        if self.ents[owner].hit_points[k] > 0 {
                            self.set_special_state(owner, k, SPECIAL_STATE_TIME_LAG_BUFF, p, 1);
                        }
                    }
                }
            }
            "finish_damage_transfer_feat" => {
                if fe(self, FEAT_DAMAGE_TRANSFER) {
                    self.set_fe(s, i, FEAT_DAMAGE_TRANSFER, false);
                    self.use_feat_event(s, i, FEAT_DAMAGE_TRANSFER);
                    let se = self.second_entrant();
                    let mut hps: Vec<(usize, Num, Num)> = (0..self.ents[se].hit_points.len())
                        .filter(|&k| self.ents[se].hit_points[k] > 0)
                        .map(|k| (k, self.ents[se].hit_points[k], self.charas[se][k].row.hp - self.ents[se].hit_points[k]))
                        .collect();
                    if hps.len() > 1 {
                        if hps.len() == 2 && hps[0].1 == hps[1].1 {
                            self.rng.shuffle(&mut hps);
                        }
                        // sort! with <=> on hp (Ruby's sort is not stable in general; ties are resolved by the shuffle above)
                        hps.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
                        let chp = hps.remove(0);
                        let mut dmg = Num::I(0);
                        for h in hps {
                            self.ev(Obj::Ent(owner as u8), "party_healed_event", vec![V::I(h.0 as i64), h.2.v()]);
                            dmg += h.2;
                        }
                        self.ev(Obj::Ent(se as u8), "party_damaged_event", vec![V::I(chp.0 as i64), dmg.v()]);
                    }
                }
            }
            "finish_cigarette_feat" => {
                if fe(self, FEAT_CIGARETTE) {
                    self.use_feat_event(s, i, FEAT_CIGARETTE);
                    self.set_fe(s, i, FEAT_CIGARETTE, false);
                    if self.duel.tmp_damage >= 1 {
                        let mut h = self.ents[owner].cards.clone();
                        self.rng.shuffle(&mut h);
                        let mut aca = vec![];
                        for c in h {
                            if self.cards[c].u_value < 3 && self.cards[c].b_value < 3 {
                                self.duel.tmp_damage -= 1;
                                aca.push(c);
                            }
                            if self.duel.tmp_damage == 0 || aca.len() == 2 {
                                break;
                            }
                        }
                        for c in aca {
                            self.chara_discard(s, i, owner, c);
                        }
                    }
                }
            }
            "use_three_card_feat" => {
                if fe(self, FEAT_THREE_CARD) {
                    let mut add = 0;
                    if self.ent_type_point_table_count(owner, ARW, 2, true) > 2 {
                        add = 14;
                    }
                    if self.ent_type_point_table_count(owner, ARW, 1, true) > 2 {
                        add += 7;
                    }
                    self.ents[owner].tmp_power += add;
                }
            }
            "finish_three_card_feat" => {
                if fe(self, FEAT_THREE_CARD) {
                    self.set_fe(s, i, FEAT_THREE_CARD, false);
                    self.use_feat_event(s, i, FEAT_THREE_CARD);
                    let cur = self.ents[owner].current_chara_card_no;
                    for (ty, st, hi, lo) in [(SWD, STATE_ATK_UP, (7, 4), (5, 3)), (DEF, STATE_DEF_UP, (7, 4), (5, 3)), (MOVE, STATE_MOVE_UP, (2, 4), (1, 3))] {
                        let pt = if self.ent_type_point_table_count(owner, ty, 2, true) > 2 {
                            Some(hi)
                        } else if self.ent_type_point_table_count(owner, ty, 1, true) > 2 {
                            Some(lo)
                        } else {
                            None
                        };
                        if let Some((p, t)) = pt {
                            self.set_state(owner, cur.idx(), st, p, t);
                            let v = self.charas[s][i].status[st];
                            self.on_buff_event(s, i, true, cur.raw(), st, v[0], v[1]);
                        }
                    }
                    let mut d = 0;
                    if self.ent_type_point_table_count(owner, SPC, 2, true) > 2 {
                        d += 7;
                    }
                    if self.ent_type_point_table_count(owner, SPC, 1, true) > 2 {
                        d += 3;
                    }
                    if d > 0 {
                        let se = self.second_entrant();
                        let dm = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                        self.damaged_event(se, dm);
                    }
                }
            }
            "finish_card_search_feat" => {
                if fe(self, FEAT_CARD_SEARCH) {
                    self.use_feat_event(s, i, FEAT_CARD_SEARCH);
                    self.set_fe(s, i, FEAT_CARD_SEARCH, false);
                    let p = self.feat_pow(s, i, FEAT_CARD_SEARCH);
                    let cards = self.ev(Obj::Deck, "draw_low_cards_event", vec![V::I(p), V::I(2)]);
                    for c in cards.arr() {
                        self.ev(Obj::Ent(owner as u8), "dealed_event", vec![c.clone()]);
                    }
                    self.ev(Obj::Ent(owner as u8), "special_dealed_event", vec![cards]);
                }
            }
            "use_all_in_one_feat" => {
                if fe(self, FEAT_ALL_IN_ONE) {
                    let mut k = 0;
                    while k < self.ents[owner].table.len() {
                        let c = self.ents[owner].table[k];
                        let id = self.cards[c].id;
                        let dir = self.rand(2) == 1;
                        let args = vec![V::I(id), V::I(TABLE_BATTLE), V::I(0), V::B(dir)];
                        self.ev(Obj::Ent(owner as u8), "event_card_rotate_action", args);
                        k += 1;
                    }
                }
            }
            "finish_all_in_one_feat" => {
                if fe(self, FEAT_ALL_IN_ONE) {
                    self.use_feat_event(s, i, FEAT_ALL_IN_ONE);
                    self.duel.tmp_damage *= 2;
                    self.set_fe(s, i, FEAT_ALL_IN_ONE, false);
                }
            }
            "use_after_fire_bird_feat" => {
                if fe(self, FEAT_FIRE_BIRD) {
                    self.use_feat_event(s, i, FEAT_FIRE_BIRD);
                    let mut aca = self.ents[foe].cards.clone();
                    self.rng.shuffle(&mut aca);
                    let mut dmg = 0;
                    for c in aca {
                        dmg += self.chara_discard(s, i, foe, c);
                    }
                    let p = dmg * self.feat_pow(s, i, FEAT_FIRE_BIRD);
                    let d = self.attribute_damage(s, i, ATTRIBUTE_COUNTER, foe, p);
                    self.damaged_event(foe, d);
                    if self.ents[owner].current_hit_point() > 0 {
                        self.healed_event(owner, p);
                    }
                }
                self.set_fe(s, i, FEAT_FIRE_BIRD, false);
            }
            "use_brambles_feat_move_before" => {
                if fe(self, FEAT_BRAMBLES) {
                    self.set_cv(s, i, "brambles_tmp_dist", V::I(self.ents[owner].distance));
                }
            }
            "use_brambles_feat_move_after" => {
                if fe(self, FEAT_BRAMBLES) {
                    let dmg = (self.ents[owner].distance - self.cv(s, i, "brambles_tmp_dist").i()).abs() * 2;
                    if dmg > 0 {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, dmg);
                        self.damaged_event(foe, d);
                    }
                }
            }
            "use_franken_tackle_feat" => {
                if fe(self, FEAT_FRANKEN_TACKLE) && self.ents[owner].table.len() >= self.ents[foe].table.len() {
                    self.ents[foe].tmp_power = self.ents[foe].tmp_power / 2;
                }
            }
            "use_franken_tackle_feat_dice_attr" => {
                if fe(self, FEAT_FRANKEN_TACKLE) {
                    self.point_check_silence(foe, POINT_CHECK_BATTLE);
                    self.ev(Obj::Ent(foe as u8), "point_rewrite_event", vec![]);
                }
            }
            "use_franken_charging_feat" => {
                if fe(self, FEAT_FRANKEN_CHARGING) {
                    self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_FRANKEN_CHARGING) * self.ents[owner].table.len() as i64;
                }
            }
            "use_franken_charging_feat_damage" => {
                if fe(self, FEAT_FRANKEN_CHARGING) {
                    if self.ents[owner].table.len() > 3 {
                        let (d, atk, def) = (self.duel.tmp_damage, self.duel.tmp_dice_heads_atk, self.duel.tmp_dice_heads_def);
                        let dice = self.duel_func("battle_result", vec![]);
                        self.ev(Obj::Ent(owner as u8), "dice_roll_event", vec![dice]);
                        self.duel.tmp_damage += d;
                        self.duel.tmp_dice_heads_atk += atk;
                        self.duel.tmp_dice_heads_def += def;
                    }
                    self.set_fe(s, i, FEAT_FRANKEN_CHARGING, false);
                }
            }
            "use_moving_one_r_feat" => {
                if fe(self, FEAT_MOVING_ONE_R) {
                    let h = self.ents[owner].current_hit_point();
                    self.set_cv(s, i, "moving_one_r_feat_tmp_hp", (h).v());
                    let mv = self.table_point_check(owner, MOVE);
                    self.set_cv(s, i, "moving_one_r_feat_tmp_mv", V::I(mv));
                    if self.ents[foe].current_hit_point() > h {
                        self.ents[owner].tmp_power += self.feat_pow(s, i, FEAT_MOVING_ONE_R);
                    }
                }
            }
            "use_moving_one_r_feat_attack" => {
                if fe(self, FEAT_MOVING_ONE_R) {
                    self.ents[owner].tmp_power += 10;
                }
            }
            "use_moving_one_r_feat_defense" => {
                if fe(self, FEAT_MOVING_ONE_R) {
                    self.ents[owner].tmp_power -= 5;
                }
            }
            "finish_moving_one_r_feat" => {
                if fe(self, FEAT_MOVING_ONE_R) {
                    self.use_feat_event(s, i, FEAT_MOVING_ONE_R);
                    if self.cv(s, i, "moving_one_r_feat_tmp_mv").i() > 0 {
                        self.set_fe(s, i, FEAT_MOVING_ONE_R, false);
                    } else {
                        self.on_transform_sequence(s, i, true, 0);
                    }
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-3)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-3)]);
                }
            }
            "finish_turn_moving_one_r_feat" => {
                if fe(self, FEAT_MOVING_ONE_R) {
                    self.set_fe(s, i, FEAT_MOVING_ONE_R, false);
                    let b = Num::of(&self.cv(s, i, "moving_one_r_feat_tmp_hp"));
                    let h = self.ents[owner].current_hit_point();
                    if b > h && h > 0 {
                        self.healed_event(owner, (b - h + 1) / 2);
                    }
                    self.off_transform_sequence(s, i, true);
                }
            }
            "finish_arrogant_one_r_feat" => {
                if fe(self, FEAT_ARROGANT_ONE_R) {
                    self.use_feat_event(s, i, FEAT_ARROGANT_ONE_R);
                    self.set_fe(s, i, FEAT_ARROGANT_ONE_R, false);
                    self.buff_foe(s, i, STATE_STONE, 1, 3);
                    if self.ents[foe].current_hit_point() > self.ents[owner].current_hit_point() {
                        let fe_ = self.first_entrant();
                        let d = self.attribute_damage(s, i, ATTRIBUTE_COUNTER, foe, 2);
                        self.damaged_event(fe_, d);
                    }
                }
            }
            "use_eating_one_r_feat" => {
                if fe(self, FEAT_EATING_ONE_R) {
                    let v = self.table_point_check(owner, MOVE) * self.feat_pow(s, i, FEAT_EATING_ONE_R);
                    self.ents[owner].tmp_power += v;
                }
            }
            "use_harf_dead_feat" => {
                if fe(self, FEAT_HARF_DEAD) {
                    self.use_feat_event(s, i, FEAT_HARF_DEAD);
                    let dir = self.ents[foe].direction;
                    if dir == DIRECTION_STAY || dir == DIRECTION_CHARA_CHANGE {
                        let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, 4);
                        self.damaged_event(foe, d);
                        // get_direction == 0 holds for STAY and CHARA_CHANGE.
                        let dir = self.ents[foe].direction;
                        if dir != DIRECTION_FORWARD && dir != DIRECTION_BACKWARD {
                            self.ent_func(foe, "set_direction", vec![V::I(DIRECTION_PEND)]);
                        }
                    }
                }
            }
            "finish_harf_dead_feat" => {
                if fe(self, FEAT_HARF_DEAD) {
                    self.set_fe(s, i, FEAT_HARF_DEAD, false);
                    let half = self.ents[owner].current_hit_point_max().div_euclid(2);
                    let h = self.ents[owner].current_hit_point();
                    if half > h {
                        self.healed_event(owner, half - h);
                    }
                }
            }
            "finish_machine_cell_feat" => {
                if fe(self, FEAT_MACHINE_CELL) {
                    self.use_feat_event(s, i, FEAT_MACHINE_CELL);
                    self.set_fe(s, i, FEAT_MACHINE_CELL, false);
                    let p = self.feat_pow(s, i, FEAT_MACHINE_CELL);
                    self.healed_event(owner, p);
                    self.buff_self(s, i, STATE_MOVE_UP, 2, 2);
                    self.set_special_state(s, i, SPECIAL_STATE_MACHINE_CELL, 0, 1);
                }
            }
            "use_heat_seeker_r_feat_damage" => {
                if fe(self, FEAT_HEAT_SEEKER_R) {
                    self.use_feat_event(s, i, FEAT_HEAT_SEEKER_R);
                    if self.charas[s][i].status[STATE_DEF_DOWN][1] > 0 {
                        self.charas[s][i].status[STATE_DEF_DOWN][1] = Num::from(0);
                        self.off_buff_self(s, i, STATE_DEF_DOWN);
                    }
                    let p = self.feat_pow(s, i, FEAT_HEAT_SEEKER_R);
                    self.buff_self(s, i, STATE_ATK_UP, p, 4);
                }
            }
            "finish_heat_seeker_r_feat_damage" => {
                if fe(self, FEAT_HEAT_SEEKER_R) {
                    self.ev(Obj::Ent(owner as u8), "point_rewrite_event", vec![]);
                    self.set_fe(s, i, FEAT_HEAT_SEEKER_R, false);
                }
            }
            "use_directional_beam_feat_damage" => {
                if fe(self, FEAT_DIRECTIONAL_BEAM) {
                    if self.duel.tmp_damage > 0 {
                        let r = self.rand_num(self.feat_pow(s, i, FEAT_DIRECTIONAL_BEAM));
                        self.duel.tmp_damage += self.duel.tmp_damage * r;
                    }
                    self.set_fe(s, i, FEAT_DIRECTIONAL_BEAM, false);
                }
            }
            "finish_delta_feat" => {
                if fe(self, FEAT_DELTA) {
                    self.use_feat_event(s, i, FEAT_DELTA);
                    self.set_fe(s, i, FEAT_DELTA, false);
                    let mut d = self.cur_chara(foe).status[STATE_BIND][1];
                    if d > 0 {
                        d += 1;
                    }
                    let se = self.second_entrant();
                    let dm = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, d);
                    self.damaged_event(se, dm);
                }
            }
            "ex_sigma0_feat" => {
                if fe(self, FEAT_SIGMA) {
                    let spp = self.get_battle_table_point(owner, SPC);
                    if spp > 0 && self.cur_chara(foe).status[STATE_BIND][1] > 0 {
                        self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(spp)]);
                        self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(spp)]);
                    }
                }
            }
            "ex_sigma_feat" => {
                if fe(self, FEAT_SIGMA) {
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(-2)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(-2)]);
                }
            }
            "finish_sigma_feat" => {
                if fe(self, FEAT_SIGMA) {
                    self.set_fe(s, i, FEAT_SIGMA, false);
                    self.use_feat_event(s, i, FEAT_SIGMA);
                    self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(2)]);
                    self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(2)]);
                }
            }
            "finish_stamp_feat" => {
                if fe(self, FEAT_STAMP) {
                    self.set_special_state(s, i, SPECIAL_STATE_AX_GUARD, 1, 1);
                    self.use_feat_event(s, i, FEAT_STAMP);
                    self.set_fe(s, i, FEAT_STAMP, false);
                }
            }
            "use_acceleration_feat" => {
                if fe(self, FEAT_ACCELERATION) {
                    self.ents[owner].tmp_power = Num::I(0);
                }
            }
            "finish_acceleration_feat" => {
                if fe(self, FEAT_ACCELERATION) {
                    self.use_feat_event(s, i, FEAT_ACCELERATION);
                    self.set_fe(s, i, FEAT_ACCELERATION, false);
                    self.buff_self(s, i, STATE_MOVE_UP, 2, 3);
                    self.buff_self(s, i, STATE_DEF_UP, 6, 3);
                }
            }
            "finish_foab_feat" => {
                if fe(self, FEAT_FOAB) {
                    self.set_fe(s, i, FEAT_FOAB, false);
                    self.use_feat_event(s, i, FEAT_FOAB);
                    let hps = self.get_hps(foe, false);
                    let p = self.feat_pow(s, i, FEAT_FOAB);
                    self.attribute_party_damage(s, i, foe, hps, p, ATTRIBUTE_CONSTANT, TARGET_TYPE_ALL, 1, false);
                    let own = if self.charas[s][i].special_status[SPECIAL_STATE_AX_GUARD][1] > 0 { p / 2 } else { p };
                    let fe_ = self.first_entrant();
                    self.damaged_event_nh(fe_, own);
                }
            }
            "check_white_moon_feat" => {
                self.ents[owner].reset_feat_on_cards(FEAT_WHITE_MOON);
                self.chara_check_feat(s, i, FEAT_WHITE_MOON);
                self.point_check(owner, POINT_CHECK_BATTLE, false);
            }
            "use_white_moon_feat" => {
                if fe(self, FEAT_WHITE_MOON) {
                    if !self.cv(s, i, "lock").truthy() {
                        let v = self.ents[foe].tmp_power + self.feat_pow(s, i, FEAT_WHITE_MOON);
                        self.ents[owner].tmp_power += v;
                        self.set_cv(s, i, "lock", V::B(true));
                        self.set_cv(s, i, "locked_value", (v).v());
                    } else {
                        self.ents[owner].tmp_power += Num::of(&self.cv(s, i, "locked_value"));
                    }
                }
            }
            "use_white_moon_feat_dice_attr" => {
                if fe(self, FEAT_WHITE_MOON) {
                    let t = self.ents[owner].attack_type();
                    let ap = self.attack_point(owner);
                    let b = self.battle_point_calc(owner, t, ap);
                    self.ents[owner].tmp_power = b + self.ents[foe].tmp_power + self.feat_pow(s, i, FEAT_WHITE_MOON);
                    self.set_cv(s, i, "lock", V::B(false));
                    self.ev(Obj::Ent(owner as u8), "point_rewrite_event", vec![]);
                }
            }
            "use_white_moon_feat_damage" => {
                if fe(self, FEAT_WHITE_MOON) {
                    self.set_fe(s, i, FEAT_WHITE_MOON, false);
                }
            }
            "finish_white_moon_feat" => {
                if fe(self, FEAT_WHITE_MOON) {
                    self.use_feat_event(s, i, FEAT_WHITE_MOON);
                    let spc = self.get_battle_table_point(owner, SPC);
                    let h = self.ents[owner].current_hit_point();
                    let fe_ = self.first_entrant();
                    if spc >= h && self.charas[s][i].status[STATE_BERSERK][1] > 0 {
                        self.damaged_event_nh(fe_, h - 1);
                    } else {
                        self.damaged_event_nh(fe_, spc);
                    }
                    let spc = self.get_battle_table_point(owner, SPC);
                    let se = self.second_entrant();
                    let d = self.attribute_damage(s, i, ATTRIBUTE_CONSTANT, foe, spc);
                    self.damaged_event(se, d);
                }
            }
            "use_anger_back_feat" => {
                if fe(self, FEAT_ANGER_BACK) {
                    let sp = self.get_battle_table_point(owner, SPC).min(6);
                    if sp > 0 {
                        let cur = self.ents[owner].current_chara_card_no;
                        if self.charas[s][i].status[STATE_STIGMATA][1] > 0 {
                            self.charas[s][i].status[STATE_STIGMATA][1] = Num::from(sp);
                        } else {
                            self.set_state(s, i, STATE_STIGMATA, 1, sp);
                        }
                        let v = self.charas[s][i].status[STATE_STIGMATA];
                        self.on_buff_event(s, i, true, cur.raw(), STATE_STIGMATA, v[0], v[1]);
                    }
                }
            }
            "use_anger_back_feat_damage" => {
                if fe(self, FEAT_ANGER_BACK) {
                    if self.charas[s][i].status[STATE_STIGMATA][1] > 0 {
                        let b = self.feat_pow(s, i, FEAT_ANGER_BACK);
                        self.duel.tmp_damage += self.charas[s][i].status[STATE_STIGMATA][1] + b;
                        let st = &mut self.charas[s][i].status[STATE_STIGMATA];
                        st[1] = (st[1] - 1).max(0);
                        let v = st[0];
                        self.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", vec![V::B(true), V::I(STATE_STIGMATA as i64), v.v()]);
                    }
                    self.set_fe(s, i, FEAT_ANGER_BACK, false);
                }
            }
            _ => return None,
        }
        Some(V::Nil)
    }
}
