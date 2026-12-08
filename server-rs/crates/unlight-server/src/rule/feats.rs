//! The feat half of CharaCardEvent (model/chara_card.rb): check_feat and the
//! generic feat events, plus the per-feat functions. Functions whose body is
//! one of the common shapes come from `feat_table` (generated); the rest are
//! ported by hand below.

use super::chara::{SPECIAL_STATE_CAT, STATE_DOLL, STATE_SEAL};
use super::deck::{ARW, DEF, SPC, SWD};
use super::entrant::{POINT_CHECK_BATTLE, POINT_CHECK_MOVE};
use super::feat_table::*;
use super::num::Num;
use super::{Obj, World, V};

pub const PHASE_ATTACK: &str = "攻撃";
pub const PHASE_DEFENSE: &str = "防御";
pub const PHASE_MOVE: &str = "移動";

const DUEL_BONUS_FEAT: i64 = 4;
pub(crate) const GREGOR: i64 = 64;
const COFFIN_ID: i64 = 1264;
const GREGOR_FEAT_BEGIN: i64 = 1255;
const GREGOR_FEAT_END: i64 = 1267;
/// constants.rb DUEL_MSGDLG_AVOID_DAMAGE.
pub const DUEL_MSGDLG_AVOID_DAMAGE: i64 = 21;
/// TORTO_EVENT_CARDS.
pub const TORTO_EVENT_CARDS: [i64; 5] = [100, 101, 102, 103, 104];

impl World {
    /// `@feats_enable[no]` (nil is false).
    pub(crate) fn fe(&self, s: usize, i: usize, no: i64) -> bool {
        self.charas[s][i].feats_enable.iter().any(|f| f.0 == no && f.1)
    }

    /// `@feats_enable[no] = v`, keeping the hash's insertion order.
    pub(crate) fn set_fe(&mut self, s: usize, i: usize, no: i64, v: bool) {
        let fe = &mut self.charas[s][i].feats_enable;
        match fe.iter_mut().find(|f| f.0 == no) {
            Some(f) => f.1 = v,
            None => fe.push((no, v)),
        }
    }

    /// `@feats[no]`.
    pub(crate) fn feat_id(&self, s: usize, i: usize, no: i64) -> Option<i64> {
        self.charas[s][i].feats.iter().find(|f| f.0 == no).map(|f| f.1)
    }

    /// `Feat.pow(@feats[no])`.
    pub(crate) fn feat_pow(&self, s: usize, i: usize, no: i64) -> i64 {
        let id = self.feat_id(s, i, no).unwrap_or_else(|| panic!("feat {no} not on the card"));
        self.m.feat(id).pow()
    }

    fn chara_obj(s: usize, i: usize) -> Obj {
        Obj::Chara(s as u8, i as u8)
    }

    /// `use_feat_event(@feats[no])`.
    pub(crate) fn use_feat_event(&mut self, s: usize, i: usize, no: i64) {
        let id = self.feat_id(s, i, no).map(V::I).unwrap_or(V::Nil);
        self.ev(Self::chara_obj(s, i), "use_feat_event", vec![id]);
    }

    pub(crate) fn on_feat_event(&mut self, s: usize, i: usize, no: i64) {
        self.ev(Self::chara_obj(s, i), "on_feat_event", vec![V::I(no)]);
    }

    pub(crate) fn off_feat_event(&mut self, s: usize, i: usize, no: i64) {
        self.ev(Self::chara_obj(s, i), "off_feat_event", vec![V::I(no)]);
    }

    /// `get_feats_list_as_for(target, phase)`: feat_nos of the target's current
    /// card whose caption carries the phase marker.
    pub(crate) fn get_feats_list_as_for(&self, target: usize, phase: &str) -> Vec<i64> {
        let key = format!("[{phase}:");
        let tc = self.ents[target].current_chara_card_no;
        self.get_feat_ids(target, tc.idx())
            .into_iter()
            .filter_map(|id| {
                let f = super::live::feat(&self.m, id, "caption");
                super::live::boot_caption(&self.m, id).contains(&key).then_some(f.row.feat_no)
            })
            .collect()
    }

    /// `get_enable_feats(phase)` keys, in hash order.
    pub(crate) fn get_enable_feats(&self, s: usize, i: usize, phase: Option<&str>, target: usize) -> Vec<i64> {
        let list = phase.map(|p| self.get_feats_list_as_for(target, p));
        self.charas[s][i]
            .feats_enable
            .iter()
            .filter(|(k, v)| *v && list.as_ref().is_none_or(|l| l.contains(k)))
            .map(|(k, _)| *k)
            .collect()
    }

    fn move_feat_forbidden(&self, s: usize, i: usize, no: i64) -> bool {
        let owner = self.charas[s][i].owner;
        if self.cur_chara(owner).status[STATE_DOLL][1] > 0 {
            return self.get_feats_list_as_for(owner, PHASE_MOVE).contains(&no);
        }
        false
    }

    /// `owner.get_table_card_types`.
    pub(crate) fn table_card_types(&mut self, e: usize) -> Vec<i64> {
        let mut r = vec![];
        for c in self.ents[e].table.clone() {
            let card = &mut self.cards[c];
            let up = card.up();
            let t = if up { card.u_type } else { card.b_type };
            if !r.contains(&t) {
                r.push(t);
            }
        }
        r
    }

    /// `skip_check_feat`.
    fn skip_check_feat(&mut self, s: usize, i: usize, no: i64) -> bool {
        if self.move_feat_forbidden(s, i, no) {
            return true;
        }
        let owner = self.charas[s][i].owner;
        match no {
            FEAT_CARAPACE_SPIN => !self.pe(s, i, PASSIVE_CARAPACE),
            FEAT_ASIA => self.duel.turn % self.feat_pow(s, i, FEAT_ASIA) != 0,
            FEAT_SMILE | FEAT_COLD_EYES => {
                // `Charactor.attribute(foe.current_chara_card.charactor_id).include?(...)`
                let cid = self.cur_chara(1 - owner).row.charactor_id;
                let want = if no == FEAT_SMILE { "female" } else { "male" };
                !self.m.chara_attribute_includes(cid, want)
            }
            FEAT_INVERT => self.cur_chara(owner).row.hp <= self.ents[owner].current_hit_point() * 2,
            FEAT_ONE_ACT => {
                let mut t = self.table_card_types(owner);
                t.retain(|x| *x != DEF);
                t.len() != 1
            }
            FEAT_FOX_ZONE | FEAT_BLUE_RUIN => !self.table_card_types(owner).contains(&ARW),
            FEAT_SCRATCH_FIRE => !self.table_card_types(owner).contains(&SWD),
            FEAT_KEEPER => !self.table_card_types(owner).contains(&SPC),
            FEAT_THREE_CARD => {
                for t in SWD..=SPC {
                    if self.ent_type_point_table_count(owner, t, 1, true) > 2
                        || self.ent_type_point_table_count(owner, t, 2, true) > 2
                    {
                        return false;
                    }
                }
                true
            }
            _ => false,
        }
    }

    /// `@passives_enable[no] = v`, keeping the hash's insertion order.
    pub(crate) fn set_pe(&mut self, s: usize, i: usize, no: i64, v: bool) {
        let pe = &mut self.charas[s][i].passives_enable;
        match pe.iter_mut().find(|p| p.0 == no) {
            Some(p) => p.1 = v,
            None => pe.push((no, v)),
        }
    }

    /// `@passives_enable[no]`.
    pub(crate) fn pe(&self, s: usize, i: usize, no: i64) -> bool {
        self.charas[s][i].passives_enable.iter().any(|p| p.0 == no && p.1)
    }

    /// `Entrant#get_type_point_table_count(type, point, equal)`.
    pub(crate) fn ent_type_point_table_count(&mut self, e: usize, t: i64, point: i64, equal: bool) -> i64 {
        let mut ret = 0;
        for c in self.ents[e].table.clone() {
            let a = &mut self.cards[c];
            let up = a.up();
            let (ty, v) = if up { (a.u_type, a.u_value) } else { (a.b_type, a.b_value) };
            let type_ok = t == 0 || ty == t;
            let val_ok = if equal { v == point } else { v >= point };
            if type_ok && val_ok {
                ret += 1;
            }
        }
        ret
    }

    /// `check_feat_bg(feat_no)`: whether the feat could be used, without
    /// the on/off events.
    pub(crate) fn chara_check_feat_bg(&mut self, s: usize, i: usize, no: i64) {
        let owner = self.charas[s][i].owner;
        if self.charas[s][i].using {
            let fid = self.feat_id(s, i, no).unwrap_or_else(|| panic!("feat {no} not on the card"));
            if self.check_feat(fid, owner, false) && self.charas[s][i].status[STATE_SEAL][1] <= 0 && !self.skip_check_feat(s, i, no) {
                if !self.fe(s, i, no) {
                    self.set_fe(s, i, no, true);
                }
            } else {
                self.ents[owner].reset_feat_on_cards(no);
                if self.fe(s, i, no) {
                    self.set_fe(s, i, no, false);
                }
            }
        } else {
            self.ents[owner].reset_feat_on_cards(no);
        }
    }

    /// CharaCardEvent#check_feat.
    /// `check_feat_core`: the eased condition when the card has one for the
    /// feat (the singleton method `easing_card_condition` defines).
    fn check_feat_core(&mut self, s: usize, i: usize, fid: i64, target: usize, range_free: bool) -> bool {
        match self.charas[s][i].easing_feat_list.iter().find(|e| e.0 == fid).cloned() {
            Some((_, _, _, true)) => false,
            Some((_, f_no, cond, false)) => self.check_cond(&cond, f_no, target, range_free),
            None => self.check_feat(fid, target, range_free),
        }
    }

    /// `easing_card_condition(f_no, pow)`.
    pub(crate) fn easing_card_condition(&mut self, s: usize, i: usize, f_no: i64, pow: i64) {
        let mut f_no = f_no;
        if f_no == FEAT_RAZORS_EDGE && self.feat_id(s, i, FEAT_EX_RAZORS_EDGE).is_some() {
            f_no = FEAT_EX_RAZORS_EDGE;
        } else if self.feat_id(s, i, f_no).is_none() {
            return;
        }
        let f_id = self.feat_id(s, i, f_no).unwrap();
        if !self.charas[s][i].easing_feat_list.iter().any(|e| e.0 == f_id) {
            let eased = super::feat::easing_condition_all_type(&super::live::feat(&self.m, f_id, "condition").row.condition, pow);
            let code = super::feat::gen_check(&eased);
            let cond = super::feat::Cond::parse(&code);
            let owner = self.charas[s][i].owner;
            let no = self.ents[owner].current_chara_card_no.raw();
            let feats = &self.charas[s][i].feats;
            let idx = feats.iter().position(|f| f.1 == f_id).unwrap_or(feats.len()) as i64;
            self.ev(
                Self::chara_obj(s, i),
                "update_feat_condition_event",
                vec![V::B(true), V::I(no), V::I(idx), V::S(eased)],
            );
            self.charas[s][i].easing_feat_list.push((f_id, f_no, cond, code.is_empty()));
        }
    }

    pub(crate) fn chara_check_feat(&mut self, s: usize, i: usize, no: i64) {
        let owner = self.charas[s][i].owner;
        if self.charas[s][i].using {
            if self.skip_check_feat(s, i, no) {
                self.off_feat_event(s, i, no);
                self.set_fe(s, i, no, false);
                return;
            }
            let fid = self.feat_id(s, i, no).unwrap_or_else(|| panic!("feat {no} not on the card"));
            let range_free = self.charas[s][i].check_feat_range_free;
            if self.check_feat_core(s, i, fid, owner, range_free)
                && self.charas[s][i].status[STATE_SEAL][1] <= 0
                && self.charas[s][i].special_status[SPECIAL_STATE_CAT][1] <= 0
            {
                if !self.fe(s, i, no) {
                    self.set_fe(s, i, no, true);
                    self.on_feat_event(s, i, no);
                }
            } else {
                self.ents[owner].reset_feat_on_cards(no);
                if self.fe(s, i, no) {
                    self.set_fe(s, i, no, false);
                    self.off_feat_event(s, i, no);
                }
            }
        } else {
            self.ents[owner].reset_feat_on_cards(no);
        }
        if self.charas[s][i].check_feat_range_free {
            let phase = if self.ents[owner].initiative { PHASE_ATTACK } else { PHASE_DEFENSE };
            let range = self.get_feats_range(s, i, true, phase);
            if !range.is_empty() {
                let r = V::A(range.into_iter().map(V::I).collect());
                self.ev(Self::chara_obj(s, i), "in_the_fog_event", vec![V::B(true), r]);
            }
        }
    }

    /// `get_feats_range(entrant, phase)`.
    fn get_feats_range(&self, s: usize, i: usize, entrant: bool, phase: &str) -> Vec<i64> {
        let owner = self.charas[s][i].owner;
        let target = if entrant { owner } else { 1 - owner };
        let tc = self.ents[target].current_chara_card_no;
        let mut range = vec![];
        for key in self.get_enable_feats(target, tc.idx(), Some(phase), target) {
            let fid = self.feat_id(s, i, key).expect("feat id");
            range.extend(self.m.feat(fid).ai_dist.iter().copied());
        }
        let mut out: Vec<i64> = vec![];
        for r in range {
            if !out.contains(&r) {
                out.push(r);
            }
        }
        out.sort();
        out
    }

    /// The generic feat events and the per-feat functions; `None` when `f`
    /// is not a feat function.
    pub(crate) fn feat_func(&mut self, s: usize, i: usize, f: &str, args: &[V]) -> Option<V> {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let a = |k: usize| args.get(k).cloned().unwrap_or(V::Nil);
        if let Some((shape, no)) = shape(f) {
            match shape {
                Shape::CheckBattle | Shape::CheckMove => {
                    self.ents[owner].reset_feat_on_cards(no);
                    self.chara_check_feat(s, i, no);
                    let t = if shape == Shape::CheckBattle { POINT_CHECK_BATTLE } else { POINT_CHECK_MOVE };
                    self.point_check(owner, t, false);
                }
                Shape::UsePow => {
                    if self.fe(s, i, no) {
                        self.ents[owner].tmp_power += self.feat_pow(s, i, no);
                    }
                }
                Shape::Use => {
                    if self.fe(s, i, no) {
                        self.use_feat_event(s, i, no);
                    }
                }
                Shape::OffUse | Shape::OffUseMove1 => {
                    if self.fe(s, i, no) {
                        self.set_fe(s, i, no, false);
                        self.use_feat_event(s, i, no);
                        if shape == Shape::OffUseMove1 {
                            self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(1)]);
                            self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(1)]);
                        }
                    }
                }
                Shape::UseOff => {
                    if self.fe(s, i, no) {
                        self.use_feat_event(s, i, no);
                        self.set_fe(s, i, no, false);
                    }
                }
                Shape::Off => {
                    if self.fe(s, i, no) {
                        self.set_fe(s, i, no, false);
                    }
                }
                Shape::Nop => {}
            }
            return Some(V::Nil);
        }
        Some(match f {
            "use_feat" => {
                let id = a(0).i();
                self.chara_use_feat(s, i, id)
            }
            "use_passive" | "change_chara_card" | "on_rage_against" => a(0),
            "on_passive" | "off_passive" => V::A(vec![a(0), a(1)]),
            "change_feat" => V::A(vec![a(0), a(1), a(2), a(3)]),
            "update_feat_condition" => {
                let c = match a(3) {
                    V::S(c) => c,
                    v => panic!("update_feat_condition {v:?}"),
                };
                V::A(vec![a(0), a(1), a(2), V::S(super::feat::sign_to_string(&c))])
            }
            "on_lost_in_the_fog" | "off_lost_in_the_fog" => {
                let owner = self.charas[s][i].owner;
                let target = if a(0).truthy() { owner } else { 1 - owner };
                let d = V::I(self.ents[owner].distance);
                if f == "on_lost_in_the_fog" {
                    self.ents[target].hiding_was_finished = false;
                    V::A(vec![a(0), V::I(4), d])
                } else {
                    self.ents[target].hiding_was_finished = true;
                    V::A(vec![a(0), d])
                }
            }
            "in_the_fog" => {
                let range: Vec<i64> = a(1).arr().iter().map(|v| v.i()).collect();
                if self.charas[s][i].target_range.as_ref() != Some(&range) {
                    let joined = range.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(",");
                    self.charas[s][i].target_range = Some(range);
                    V::A(vec![a(0), V::S(joined)])
                } else {
                    V::A(vec![a(0), V::Nil])
                }
            }
            _ => return self.feat_func_manual(s, i, f, args),
        })
    }

    /// `use_feat(id)`.
    fn chara_use_feat(&mut self, s: usize, i: usize, id: i64) -> V {
        let owner = self.charas[s][i].owner;
        if !self.charas[s][i].used_feats.contains(&id) {
            if self.charas[s][i].row.feats.iter().any(|f| f.1 == id) {
                let n = self.charas[s][i].used_feats.len() as i64 + 1;
                self.ev(Obj::Ent(owner as u8), "duel_bonus_event", vec![V::I(DUEL_BONUS_FEAT), V::I(n)]);
            }
            self.charas[s][i].used_feats.push(id);
        }
        if self.charas[s][i].row.charactor_id == GREGOR && !(GREGOR_FEAT_BEGIN..=GREGOR_FEAT_END).contains(&id) {
            let no = super::live::feat(&self.m, id, "feat_no").row.feat_no;
            self.off_feat_event(s, i, no);
            return self.chara_use_feat(s, i, COFFIN_ID);
        }
        V::I(id)
    }

    /// Feat functions ported by hand.
    fn feat_func_manual(&mut self, s: usize, i: usize, f: &str, args: &[V]) -> Option<V> {
        self.feats_1(s, i, f, args).or_else(|| self.feats_2(s, i, f, args)).or_else(|| self.feats_3(s, i, f, args)).or_else(|| self.traps_feat(s, i, f)).or_else(|| self.passives_fn(s, i, f))
    }
}

pub const ATTRIBUTE_DEATH: i64 = 1;
pub const ATTRIBUTE_HALF: i64 = 2;
pub const ATTRIBUTE_CONSTANT: i64 = 3;
pub const ATTRIBUTE_DYING: i64 = 4;
pub const ATTRIBUTE_ZAKURO: i64 = 5;
pub const ATTRIBUTE_HP_EXCHANGE: i64 = 6;
pub const ATTRIBUTE_DIFF: i64 = 7;
pub const ATTRIBUTE_SELF_INJURY: i64 = 8;
pub const ATTRIBUTE_REFLECTION: i64 = 9;
pub const ATTRIBUTE_COUNTER: i64 = 10;
pub const ATTRIBUTE_SPECIAL_COUNTER: i64 = 11;

pub const TARGET_TYPE_SINGLE: i64 = 0;
pub const TARGET_TYPE_RANDOM: i64 = 1;
pub const TARGET_TYPE_ALL: i64 = 2;
pub const TARGET_TYPE_HP_MIN: i64 = 3;

impl World {
    /// A CharaCardEvent instance variable (nil when unset).
    pub(crate) fn cv(&self, s: usize, i: usize, k: &'static str) -> V {
        self.charas[s][i].vars.get(k).cloned().unwrap_or(V::Nil)
    }

    pub(crate) fn set_cv(&mut self, s: usize, i: usize, k: &'static str, v: V) {
        self.charas[s][i].vars.insert(k, v);
    }

    /// `set_state(@cc.status[id], power, turn)` on chara `idx` of entrant `e`.
    pub(crate) fn set_state(&mut self, e: usize, idx: usize, id: usize, power: impl Into<Num>, turn: impl Into<Num>) -> bool {
        let r = self.rand(100) + 1;
        let st = &mut self.charas[e][idx].status[id];
        if st[2] > r {
            return false;
        }
        st[0] = power.into().min(9);
        st[1] = turn.into().min(9);
        true
    }

    /// `set_state(@cc.special_status[id], power, turn)`.
    #[allow(dead_code)]
    pub(crate) fn set_special_state(&mut self, e: usize, idx: usize, id: usize, power: i64, turn: i64) -> bool {
        let r = self.rand(100) + 1;
        let st = &mut self.charas[e][idx].special_status[id];
        if st[2] > r {
            return false;
        }
        st[0] = power.min(9);
        st[1] = turn.min(9);
        true
    }

    /// `on_buff_event(player, index, id, value, turn)` from chara (s, i).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn on_buff_event(&mut self, s: usize, i: usize, player: bool, index: i64, id: usize, value: impl Into<Num>, turn: impl Into<Num>) {
        let args = vec![V::B(player), V::I(index), V::I(id as i64), value.into().v(), turn.into().v()];
        self.ev(Obj::Chara(s as u8, i as u8), "on_buff_event", args);
    }

    /// Sets state `id` on the owner's current card and sends on_buff_event
    /// (the common `set_state(@cc.status[X], pow, turn); on_buff_event(true, ...)`).
    pub(crate) fn buff_self(&mut self, s: usize, i: usize, id: usize, power: impl Into<Num>, turn: impl Into<Num>) {
        let owner = self.charas[s][i].owner;
        self.set_state(s, i, id, power, turn);
        let st = self.charas[s][i].status[id];
        let idx = self.ents[owner].current_chara_card_no;
        self.on_buff_event(s, i, true, idx.raw(), id, st[0], st[1]);
    }

    pub(crate) fn damaged_event(&mut self, e: usize, d: impl Into<Num>) {
        self.ev(Obj::Ent(e as u8), "damaged_event", vec![d.into().v()]);
    }

    /// `damaged_event(d, IS_NOT_HOSTILE_DAMAGE)`.
    pub(crate) fn damaged_event_nh(&mut self, e: usize, d: impl Into<Num>) {
        self.ev(Obj::Ent(e as u8), "damaged_event", vec![d.into().v(), V::B(true)]);
    }

    /// `use_feat_event(id)` with a feat id.
    pub(crate) fn use_feat_id_event(&mut self, s: usize, i: usize, id: i64) {
        self.ev(Obj::Chara(s as u8, i as u8), "use_feat_event", vec![V::I(id)]);
    }

    /// `attribute_party_damage(target, indexies, damage, attribute, type, attack_times, is_not_hostile)`.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn attribute_party_damage(
        &mut self,
        s: usize,
        i: usize,
        target: usize,
        idxs: Vec<usize>,
        damage: impl Into<Num>,
        attribute: i64,
        ty: i64,
        times: i64,
        not_hostile: bool,
    ) {
        let damage: Num = damage.into();
        let mut idxs = idxs;
        if idxs.is_empty() {
            return;
        }
        match ty {
            TARGET_TYPE_SINGLE => {
                for _ in 0..times {
                    self.damage_to_index(s, i, target, idxs[0], damage, attribute, ty, not_hostile);
                }
            }
            TARGET_TYPE_RANDOM => {
                for _ in 0..times {
                    let t = idxs[self.rand(idxs.len() as i64) as usize];
                    self.damage_to_index(s, i, target, t, damage, attribute, ty, not_hostile);
                    if self.ents[target].hit_points[t] < 1 {
                        idxs.retain(|x| *x != t);
                    }
                    if idxs.is_empty() {
                        break;
                    }
                }
            }
            TARGET_TYPE_ALL => {
                for _ in 0..times {
                    for &t in &idxs.clone() {
                        self.damage_to_index(s, i, target, t, damage, attribute, ty, not_hostile);
                    }
                }
            }
            TARGET_TYPE_HP_MIN => {
                let mut hps: Vec<(usize, Num)> = idxs.iter().map(|&k| (k, self.ents[target].hit_points[k])).collect();
                for _ in 0..times {
                    // Ruby 2.7 sorts with glibc qsort_r (merge sort): stable
                    hps.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
                    let t = hps[0].0;
                    self.damage_to_index(s, i, target, t, damage, attribute, ty, not_hostile);
                }
            }
            _ => {}
        }
    }

    /// `damage_to_index`.
    #[allow(clippy::too_many_arguments)]
    fn damage_to_index(&mut self, s: usize, i: usize, target: usize, index: usize, damage: Num, attribute: i64, ty: i64, not_hostile: bool) {
        let mut index = index as i64;
        let foe = 1 - self.charas[s][i].owner;
        let tc = self.ents[target].current_chara_card_no;
        if ty != TARGET_TYPE_ALL
            && self.ents[target].current_hit_point() > 0
            && self.pe(target, tc.idx(), PASSIVE_LOYALTY)
            && index == self.ents[target].hit_points.len() as i64 - 1
            && !not_hostile
        {
            index = tc.raw();
        }
        if index == tc.raw() {
            let d = self.attribute_damage(s, i, attribute, foe, damage);
            self.ev(Obj::Ent(target as u8), "damaged_event", vec![d.v(), V::B(not_hostile)]);
        } else if self.charas[target][index as usize].status[super::chara::STATE_UNDEAD2][1] <= 0 {
            self.ev(Obj::Ent(target as u8), "party_damaged_event", vec![V::I(index), damage.v(), V::B(not_hostile)]);
        }
    }

    pub(crate) fn healed_event(&mut self, e: usize, d: impl Into<Num>) {
        self.ev(Obj::Ent(e as u8), "healed_event", vec![d.into().v()]);
    }

    /// `instant_kill_guard?(target)`.
    pub(crate) fn instant_kill_guard(&mut self, target: usize) -> bool {
        let tc = self.ents[target].current_chara_card_no;
        let found = self.charas[target][tc.idx()].row.passives.iter().find(|p| [PASSIVE_INSTANT_KILL_GUARD, PASSIVE_LINKAGE, PASSIVE_CREATOR].contains(&p.0)).map(|p| p.0);
        match found {
            Some(no) => {
                // set_instant_kill_base_damage(target, no)
                self.ents[target].instant_kill_damage = self.passive_pow(target, tc.idx(), no);
                true
            }
            None => false,
        }
    }

    /// `PassiveSkill.pow(@passives[no])`.
    pub(crate) fn passive_pow(&self, s: usize, i: usize, no: i64) -> i64 {
        let id = self.charas[s][i].passives.iter().find(|p| p.0 == no).map(|p| p.1).unwrap_or_else(|| panic!("passive {no} not on the card"));
        self.m.passive_skills[&id].1
    }

    fn attribute_regist_message(&mut self, e: usize, key: &str) {
        self.ev(Obj::Ent(e as u8), "attribute_regist_message_event", vec![V::S(key.into())]);
    }

    /// CharaCardEvent#attribute_damage(attribute, target, d).
    pub(crate) fn attribute_damage(&mut self, s: usize, i: usize, attribute: i64, target: usize, d: impl Into<Num>) -> Num {
        self.attribute_damage_num(s, i, attribute, target, d.into())
    }

    fn attribute_damage_num(&mut self, s: usize, i: usize, attribute: i64, target: usize, d: Num) -> Num {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let tc = self.ents[target].current_chara_card_no;
        let sharpen = super::chara::SPECIAL_STATE_SHARPEN_EDGE;
        if self.charas[target][tc.idx()].special_status[sharpen][1] > 0 && d > 0 && attribute != ATTRIBUTE_DEATH && attribute != ATTRIBUTE_DIFF {
            let st = self.charas[target][tc.idx()].special_status[sharpen];
            let r = self.rand(100) + 1;
            if st[2] <= r {
                let sp = &mut self.charas[target][tc.idx()].special_status[sharpen];
                sp[0] = 1;
                sp[1] = (st[1] - 1).min(9);
            }
            // Ruby checks the caller's own card here (@cc), not the target's.
            if self.charas[s][i].special_status[sharpen][1] == 0 {
                self.off_feat_event(target, tc.idx(), FEAT_SHARPEN_EDGE);
                self.set_fe(target, tc.idx(), FEAT_SHARPEN_EDGE, false);
            }
            self.ev(Obj::Ent(target as u8), "duel_message_event", vec![V::I(DUEL_MSGDLG_AVOID_DAMAGE), d.v()]);
            return Num::I(0);
        }
        let undead2 = |w: &World| w.cur_chara(target).status[super::chara::STATE_UNDEAD2][1] > 0;
        let hp = self.ents[target].current_hit_point();
        let zero = Num::I(0);
        let mut ret: Num = match attribute {
            ATTRIBUTE_DEATH => {
                if self.instant_kill_guard(target) {
                    self.attribute_regist_message(owner, "ATTRIBUTE_REGIST_MESSAGE_DEATH");
                    Num::I(self.ents[target].instant_kill_damage)
                } else {
                    Num::I(99)
                }
            }
            ATTRIBUTE_HALF => {
                if self.instant_kill_guard(target) {
                    self.attribute_regist_message(owner, "ATTRIBUTE_REGIST_MESSAGE_HALF");
                    // (instant_kill_damage*0.5).to_i
                    Num::I((self.ents[target].instant_kill_damage as f64 * 0.5) as i64)
                } else {
                    // (hit_point/2).to_i
                    Num::I((hp / 2).to_i())
                }
            }
            ATTRIBUTE_CONSTANT => {
                let sc = super::chara::SPECIAL_STATE_CONST_COUNTER;
                if self.ents[target].invincible {
                    zero
                } else if self.ents[target].is_indomitable {
                    let dmg = if hp - d < 1 { hp - 1 } else { d };
                    if dmg < 0 {
                        zero
                    } else {
                        dmg
                    }
                } else if self.ents[target].const_damage_guard {
                    // use_volition_deflect_feat_damage(d)
                    if self.rand(100) < 33 {
                        let r = self.attribute_damage_num(s, i, ATTRIBUTE_REFLECTION, owner, d);
                        self.damaged_event(owner, r);
                    }
                    zero
                } else if self.charas[target][tc.idx()].special_status[sc][1] > 0 && d <= self.charas[target][tc.idx()].special_status[sc][0] {
                    let r = self.attribute_damage_num(s, i, ATTRIBUTE_REFLECTION, owner, d);
                    self.damaged_event(owner, r);
                    zero
                } else if undead2(self) {
                    zero
                } else {
                    d
                }
            }
            ATTRIBUTE_DYING => {
                let r = if self.instant_kill_guard(target) {
                    self.attribute_regist_message(owner, "ATTRIBUTE_REGIST_MESSAGE_DYING");
                    self.ents[target].instant_kill_damage - d
                } else {
                    hp - d
                };
                if r < 0 {
                    zero
                } else {
                    r
                }
            }
            ATTRIBUTE_ZAKURO => {
                let g = self.instant_kill_guard(target);
                if d == 99 {
                    if g {
                        d
                    } else {
                        d - hp
                    }
                } else if self.instant_kill_guard(target) {
                    self.ents[target].instant_kill_damage * (8 - d)
                } else {
                    hp - d
                }
            }
            ATTRIBUTE_HP_EXCHANGE => {
                if self.instant_kill_guard(target) {
                    self.attribute_regist_message(owner, "ATTRIBUTE_REGIST_MESSAGE_EXCHANGE");
                    self.ents[owner].current_hit_point_max() - self.ents[owner].current_hit_point()
                } else {
                    d
                }
            }
            ATTRIBUTE_DIFF => {
                let max = self.ents[target].current_hit_point_max();
                let dmg = max - d;
                if self.instant_kill_guard(target) {
                    self.attribute_regist_message(owner, "ATTRIBUTE_REGIST_MESSAGE_DIFF");
                    self.ents[target].instant_kill_damage - d
                } else if self.ents[target].is_indomitable {
                    let dmg = if hp - dmg < 1 { hp - 1 } else { dmg };
                    if dmg < 0 {
                        zero
                    } else {
                        dmg
                    }
                } else {
                    max - d
                }
            }
            ATTRIBUTE_SELF_INJURY => {
                if undead2(self) {
                    zero
                } else {
                    d
                }
            }
            ATTRIBUTE_REFLECTION | ATTRIBUTE_COUNTER | ATTRIBUTE_SPECIAL_COUNTER => {
                let mut dmg = if attribute != ATTRIBUTE_SPECIAL_COUNTER && undead2(self) { zero } else { d };
                if self.pe(target, tc.idx(), PASSIVE_SENKOU) {
                    dmg *= 7;
                }
                if self.pe(target, tc.idx(), PASSIVE_CARAPACE) {
                    dmg *= 5;
                }
                dmg
            }
            _ => zero,
        };
        ret += self.ents[owner].tmp_focus;
        ret *= self.ents[target].magnification_hurt_const_damage;
        if target == foe {
            ret *= self.ents[owner].magnification_cause_const_damage;
            let tid = self.cur_chara(target).row.id;
            if self.pe(s, i, PASSIVE_DAMAGE_MULTIPLIER) && self.target_charactor_id(s, i) == self.unlight_charactor_id(target) {
                let p = self.passive_pow(s, i, PASSIVE_DAMAGE_MULTIPLIER);
                ret = mul_pow_digit(ret, p % 10);
            }
            if super::passives::TURTLES_ID.contains(&tid) && self.pe(s, i, PASSIVE_CARAPACE_BREAKE) {
                ret = mul_pow_digit(ret, self.passive_pow(s, i, PASSIVE_CARAPACE_BREAKE));
            }
            if super::passives::ROCK_SPIRITS_ID.contains(&tid) && self.pe(s, i, PASSIVE_ROCK_CRUSHER) {
                ret = mul_pow_digit(ret, self.passive_pow(s, i, PASSIVE_ROCK_CRUSHER));
            }
        }
        ret
    }
}

/// `ret *= (n == 1 ? 1.5 : n)`: the 1.5 case makes the damage a Float.
fn mul_pow_digit(ret: Num, n: i64) -> Num {
    if n == 1 {
        ret * 1.5
    } else {
        ret * n
    }
}
