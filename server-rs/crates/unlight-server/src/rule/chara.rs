//! CharaCard (model/chara_card.rb) in a duel: the model part (status arrays,
//! owner) and its CharaCardEvent (feats, passives, state hooks).

use super::num::Num;
use super::defs::{list_events, list_events_rb, DEFS};
use super::entrant::{DIRECTION_BACKWARD, DIRECTION_CHARA_CHANGE, DIRECTION_FORWARD, DIRECTION_PEND, DIRECTION_STAY, FIELD_AC_LOCK, FIELD_FOG};
use super::{CcRow, Obj, World, V};

pub const STATE_POISON: usize = 1;
pub const STATE_PARALYSIS: usize = 2;
pub const STATE_ATK_UP: usize = 3;
pub const STATE_ATK_DOWN: usize = 4;
pub const STATE_DEF_UP: usize = 5;
pub const STATE_DEF_DOWN: usize = 6;
pub const STATE_BERSERK: usize = 7;
pub const STATE_STOP: usize = 8;
pub const STATE_SEAL: usize = 9;
pub const STATE_DEAD_COUNT: usize = 10;
pub const STATE_UNDEAD: usize = 11;
pub const STATE_STONE: usize = 12;
pub const STATE_MOVE_UP: usize = 13;
pub const STATE_MOVE_DOWN: usize = 14;
pub const STATE_REGENE: usize = 15;
pub const STATE_BIND: usize = 16;
pub const STATE_CHAOS: usize = 17;
pub const STATE_STIGMATA: usize = 18;
pub const STATE_STATE_DOWN: usize = 19;
pub const STATE_STICK: usize = 20;
pub const STATE_CURSE: usize = 21;
pub const STATE_BLESS: usize = 22;
pub const STATE_UNDEAD2: usize = 23;
pub const STATE_POISON2: usize = 24;
pub const STATE_CONTROL: usize = 25;
pub const STATE_TARGET: usize = 26;
pub const STATE_DARK: usize = 27;
pub const STATE_DOLL: usize = 28;

pub const SPECIAL_STATE_CAT: usize = 1;
pub const SPECIAL_STATE_ANTISEPTIC: usize = 2;
pub const SPECIAL_STATE_SHARPEN_EDGE: usize = 3;
pub const SPECIAL_STATE_RESERVE_GUARD: usize = 4;
pub const SPECIAL_STATE_DEALING_RESTRICTION: usize = 5;
pub const SPECIAL_STATE_CONSTRAINT: usize = 6;
pub const SPECIAL_STATE_DAMAGE_INSURANCE: usize = 7;
pub const SPECIAL_STATE_OVERRIDE_SKILL: usize = 8;
pub const SPECIAL_STATE_MAGNETIC_FIELD: usize = 9;
pub const SPECIAL_STATE_CONST_COUNTER: usize = 10;
pub const SPECIAL_STATE_STUFFED_TOYS: usize = 11;
/// DUEL_MSGDLG_DOLL_ATK / DUEL_MSGDLG_DOLL_CRASH.
const DUEL_MSGDLG_DOLL_ATK: i64 = 26;
const DUEL_MSGDLG_DOLL_CRASH: i64 = 27;
pub const SPECIAL_STATE_MONITORING: usize = 12;
pub const SPECIAL_STATE_TIME_LAG_DROW: usize = 13;
pub const SPECIAL_STATE_TIME_LAG_BUFF: usize = 14;
pub const SPECIAL_STATE_MACHINE_CELL: usize = 15;
pub const SPECIAL_STATE_AX_GUARD: usize = 16;

pub const CONSTRAINT_FORWARD: i64 = 1;
pub const CONSTRAINT_BACKWARD: i64 = 2;
pub const CONSTRAINT_STAY: i64 = 4;
pub const CONSTRAINT_CHARA_CHANGE: i64 = 8;

/// Statuses `cure_status` leaves alone (STATE_CONTROL).
const IRREMEDIABLE_STATE: [usize; 1] = [STATE_CONTROL];
const HAS_PILOTS: [i64; 2] = [20, 27];

/// A chara card in a duel.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct Chara {
    pub row: CcRow,
    /// Entrant side owning the card.
    pub owner: usize,
    pub index: usize,
    /// `@status`: [power, turn, resistance] per STATE_*.
    pub status: Vec<[Num; 3]>,
    pub special_status: Vec<[i64; 3]>,
    pub using: bool,
    pub status_update: bool,
    pub weapon_passive: Option<Vec<i64>>,
    /// CharaCardEvent `@feats`: feat_no -> feat id, in insertion order.
    pub feats: Vec<(i64, i64)>,
    pub passives: Vec<(i64, i64)>,
    pub feats_enable: Vec<(i64, bool)>,
    pub passives_enable: Vec<(i64, bool)>,
    pub hiding: bool,
    pub check_feat_range_free: bool,
    pub alive: bool,
    /// `@used_feats` keys.
    pub used_feats: Vec<i64>,
    /// `@target_range` (in_the_fog).
    pub target_range: Option<Vec<i64>>,
    /// `@override_feats`: feat inventory index -> the feat put there.
    pub override_feats: Option<Vec<(usize, super::override_feats::OverrideFeat)>>,
    /// `@easing_feat_list`: feat id -> (feat no, eased condition, whether
    /// the generated check is empty and so evaluates to nil).
    pub easing_feat_list: Vec<(i64, i64, super::feat::Cond, bool)>,
    /// Other CharaCardEvent instance variables the feat functions keep
    /// (`@mirage_checked`, ...); missing means nil.
    #[serde(deserialize_with = "super::snapshot::variables")]
    pub vars: std::collections::HashMap<&'static str, V>,
}

impl World {
    pub(crate) fn cur_chara(&self, e: usize) -> &Chara {
        &self.charas[e][self.ents[e].current_chara_card_no.idx()]
    }

    /// `CharaCard#init_card`: binds the card to the duel and registers the
    /// state hooks.
    pub(crate) fn chara_init_card(&mut self, s: usize, i: usize, owner: usize) {
        let o = Obj::Chara(s as u8, i as u8);
        let c = &mut self.charas[s][i];
        c.owner = owner;
        c.index = i;
        c.alive = true;
        // CharaCardEvent.new
        c.feats = Vec::new();
        for &(no, id) in &c.row.feats {
            if let Some(e) = c.feats.iter_mut().find(|f| f.0 == no) {
                e.1 = id;
            } else {
                c.feats.push((no, id));
            }
        }
        c.used_feats.clear();
        c.target_range = None;
        c.override_feats = None;
        c.easing_feat_list.clear();
        c.vars.clear();
        c.passives = Vec::new();
        for &(no, id) in &c.row.passives {
            if let Some(e) = c.passives.iter_mut().find(|p| p.0 == no) {
                e.1 = id;
            } else {
                c.passives.push((no, id));
            }
        }
        if let Some(wp) = self.ents[owner].weapon_passives.get(i).cloned().flatten() {
            for pid in wp {
                let pno = super::live::passive_no(&self.m, pid);
                let c = &mut self.charas[s][i];
                if !c.passives.iter().any(|p| p.0 == pno) {
                    c.passives.push((pno, pid));
                }
            }
        }
        let c = &mut self.charas[s][i];
        c.feats_enable.clear();
        c.passives_enable.clear();
        self.init_events(o);
        let n_state = DEFS.lists["CHARA_STATE_EVENT_NO"].len();
        let n_special = DEFS.lists["CHARA_SPECIAL_STATE_EVENT_NO"].len();
        self.charas[s][i].status = vec![[Num::I(1), Num::I(0), Num::I(0)]; n_state];
        for k in 0..n_state {
            for g in list_events("CHARA_STATE_EVENT_NO", k) {
                self.ev(o, g, vec![]);
            }
        }
        self.charas[s][i].special_status = vec![[1, 0, 0]; n_special];
        for k in 0..n_special {
            for g in list_events("CHARA_SPECIAL_STATE_EVENT_NO", k) {
                self.ev(o, g, vec![]);
            }
        }
        for k in 0..DEFS.lists["CHARA_OTHER_EVENT_NO"].len() {
            for g in list_events("CHARA_OTHER_EVENT_NO", k) {
                self.ev(o, g, vec![]);
            }
        }
        self.charas[s][i].status_update = true;
    }

    /// `CharaCard#init_event`: feat and passive hooks of the card in use.
    pub(crate) fn chara_init_event(&mut self, s: usize, i: usize) {
        let o = Obj::Chara(s as u8, i as u8);
        self.charas[s][i].using = true;
        let fnos: Vec<i64> = self.get_feat_nos(s, i);
        for fno in fnos {
            for g in list_events_rb("CHARA_FEAT_EVENT_NO", fno) {
                self.ev(o, g, vec![]);
            }
        }
        let mut registed = 0;
        let pnos: Vec<i64> = self.charas[s][i].row.passives.iter().map(|p| p.0).collect();
        for pno in pnos {
            if registed >= 4 {
                break;
            }
            let evs = list_events_rb("CHARA_PASSIVE_SKILL_EVENT_NO", pno);
            if super::defs::list_entry("CHARA_PASSIVE_SKILL_EVENT_NO", pno).is_some() {
                for g in evs {
                    self.ev(o, g, vec![]);
                }
                registed += 1;
            }
        }
        if let Some(wp) = self.charas[s][i].weapon_passive.clone() {
            for pid in wp {
                if registed >= 4 {
                    break;
                }
                let pno = super::live::passive_no(&self.m, pid);
                if super::defs::list_entry("CHARA_PASSIVE_SKILL_EVENT_NO", pno).is_some() {
                    for g in list_events_rb("CHARA_PASSIVE_SKILL_EVENT_NO", pno) {
                        self.ev(o, g, vec![]);
                    }
                    registed += 1;
                }
            }
        }
    }

    /// `CharaCard#remove_event`.
    pub(crate) fn chara_remove_event(&mut self, s: usize, i: usize) {
        let c = &mut self.charas[s][i];
        c.using = false;
        c.feats_enable.clear();
        c.passives_enable.clear();
    }

    pub(crate) fn chara_forbidden_direction(&self, e: usize, dir: i64) -> bool {
        let c = self.cur_chara(e);
        if dir == DIRECTION_PEND {
            return false;
        }
        let st = c.special_status[SPECIAL_STATE_CONSTRAINT];
        if st[1] == 0 {
            return false;
        }
        let bit = match dir {
            DIRECTION_FORWARD => CONSTRAINT_FORWARD,
            DIRECTION_BACKWARD => CONSTRAINT_BACKWARD,
            DIRECTION_STAY => CONSTRAINT_STAY,
            DIRECTION_CHARA_CHANGE => CONSTRAINT_CHARA_CHANGE,
            // Any other dir (nil too) keeps `const_bit = 0`, which every flag holds.
            _ => 0,
        };
        st[0] & bit == bit
    }

    pub(crate) fn chara_is_magnetic(&self, s: usize, i: usize) -> bool {
        self.charas[s][i].special_status[SPECIAL_STATE_MAGNETIC_FIELD][1] > 0
    }

    pub(crate) fn chara_hiding(&self, s: usize, i: usize) -> bool {
        self.charas[s][i].hiding
    }

    pub(crate) fn chara_is_dark(&self, s: usize, i: usize) -> bool {
        self.charas[s][i].status[STATE_DARK][1] > 0
    }

    /// `cure_status`.
    pub(crate) fn chara_cure_status(&mut self, s: usize, i: usize) -> V {
        let c = &mut self.charas[s][i];
        if c.status.is_empty() {
            return V::Nil;
        }
        for (k, st) in c.status.iter_mut().enumerate() {
            if !IRREMEDIABLE_STATE.contains(&k) {
                st[1] = Num::I(0);
            }
        }
        if HAS_PILOTS.contains(&c.row.charactor_id) {
            self.feat_func(s, i, "check_unseal_active_armor_feat", &[]);
        }
        V::Nil
    }

    /// `set_state_raid(@status[id], power, turn)`: no probability check.
    pub fn chara_set_state_raid(&mut self, s: usize, i: usize, id: usize, power: i64, turn: i64) {
        if let Some(st) = self.charas[s][i].status.get_mut(id) {
            st[0] = Num::I(power.min(9));
            st[1] = Num::I(turn.min(9));
        }
    }

    /// `reset_feats` (`reset_feats_enable`).
    pub(crate) fn chara_reset_feats(&mut self, s: usize, i: usize) {
        for f in &mut self.charas[s][i].feats_enable {
            f.1 = false;
        }
    }

    /// `off_feat_all`.
    pub(crate) fn chara_off_feat_all(&mut self, s: usize, i: usize) -> V {
        let o = Obj::Chara(s as u8, i as u8);
        let nos: Vec<i64> = self.charas[s][i].feats.iter().map(|f| f.0).collect();
        for no in &nos {
            self.ev(o, "off_feat_event", vec![V::I(*no)]);
        }
        V::A(nos.into_iter().map(V::I).collect())
    }

    /// `regist_dice_attribute`.
    pub(crate) fn chara_regist_dice_attribute(&mut self, s: usize, i: usize) -> V {
        let owner = self.charas[s][i].owner;
        let mut list: Vec<String> = vec![];
        for key in self.get_enable_feats(s, i, None, owner) {
            let fid = self.feat_id(s, i, key).expect("feat id");
            for a in self.m.feat(fid).dice_attribute() {
                if !list.contains(&a) {
                    list.push(a);
                }
            }
        }
        V::A(list.into_iter().map(V::S).collect())
    }

    /// CharaCardEvent#discard(entrant, card).
    pub(crate) fn chara_discard(&mut self, s: usize, i: usize, target: usize, card: usize) -> i64 {
        let owner = self.charas[s][i].owner;
        let lock = self.ents[owner].field_status[FIELD_AC_LOCK][1] > 0 || self.ents[1 - owner].field_status[FIELD_AC_LOCK][1] > 0;
        if !self.ents[target].cards.is_empty() && !lock {
            self.ev(Obj::Ent(target as u8), "discard_event", vec![V::Card(card)]);
            1
        } else {
            0
        }
    }

    pub(crate) fn chara_pred(&mut self, s: usize, i: usize, m: &str) -> bool {
        match m {
            "use_end?" => !self.charas[s][i].using,
            _ => panic!("CharaCardEvent#{m} is not ported yet"),
        }
    }

    /// `update_buff_event(true, id, value)` for the card's own status.
    fn update_buff(&mut self, s: usize, i: usize, id: usize) {
        let v = self.charas[s][i].status[id][0];
        self.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", vec![V::B(true), V::I(id as i64), v.v()]);
    }

    /// The common `finish_*_state`: count the turn down and tell the client.
    fn tick_state(&mut self, s: usize, i: usize, id: usize) {
        if self.charas[s][i].status_update {
            self.charas[s][i].status[id][1] -= 1;
        }
        self.update_buff(s, i, id);
    }

    pub(crate) fn chara_func(&mut self, s: usize, i: usize, f: &str, args: Vec<V>) -> V {
        let owner = self.charas[s][i].owner;
        let foe = 1 - owner;
        let current = self.ents[owner].current_chara_card_no.is(i);
        let st = |w: &World, id: usize| w.charas[s][i].status[id][1] > 0;
        let sp = |w: &World, id: usize| w.charas[s][i].special_status[id][1] > 0;
        let alive = self.charas[s][i].alive;
        let using = self.charas[s][i].using;
        let a = |k: usize| args.get(k).cloned().unwrap_or(V::Nil);
        match f {
            // ------------------------------------------------ plain events
            "on_feat" | "off_feat" => {
                let no = a(0).i();
                self.charas[s][i].feats.iter().find(|x| x.0 == no).map(|x| V::I(x.1)).unwrap_or(V::Nil)
            }
            "update_buff" => {
                let player = a(0).truthy();
                let target = if player { owner } else { foe };
                let idx = match a(3) {
                    V::I(x) if x >= 0 => x,
                    _ => self.ents[target].current_chara_card_no.raw(),
                };
                let turn = match a(4) {
                    V::Nil => V::I(-1),
                    t => t,
                };
                V::A(vec![a(0), a(1), a(2), V::I(idx), turn])
            }
            "off_buff" => V::A(vec![a(0), a(1), a(2), a(3)]),
            "stuffed_toys_set" => V::A(vec![a(0), a(1)]),
            "on_transform" => {
                let t = if a(0).truthy() { owner } else { foe };
                self.ents[t].is_transforming = true;
                V::A(vec![a(0), if a(1) == V::Nil { V::I(0) } else { a(1) }])
            }
            "off_transform" => {
                let t = if a(0).truthy() { owner } else { foe };
                self.ents[t].is_transforming = false;
                a(0)
            }
            "on_buff" => {
                let (player, raw, id, value, turn) = (a(0).truthy(), a(1).i(), a(2).i() as usize, a(3).i(), a(4).i());
                let target = if player { owner } else { foe };
                // `target.chara_cards[index]`: a negative index counts from the end.
                let index = crate::db::live_avatar::ruby_index(self.charas[target].len(), raw)
                    .unwrap_or_else(|| panic!("undefined method `status' for nil:NilClass"));
                // check_exclusive_state
                let excl = match id {
                    STATE_POISON => Some(STATE_POISON2),
                    STATE_POISON2 => Some(STATE_POISON),
                    _ => None,
                };
                if let Some(x) = excl {
                    if self.charas[target][index].status[x][1] > 0 {
                        self.charas[target][index].status[x][1] = Num::I(0);
                        let v = self.charas[target][index].status[x][0];
                        self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event", vec![V::B(player), V::I(raw), V::I(x as i64), v.v()]);
                    }
                }
                // state_adjust
                let mut turn2 = turn;
                if self.pe(target, index, super::feat_table::PASSIVE_CURSE_SIGN) && turn > 0 {
                    match id {
                        STATE_STOP | STATE_STIGMATA | STATE_STATE_DOWN | STATE_STICK | STATE_CURSE | STATE_BLESS | STATE_TARGET => {}
                        _ => {
                            turn2 = (turn + 1).min(9);
                            if turn2 > turn {
                                self.charas[target][index].status[id][1] = Num::I(turn2);
                            }
                        }
                    }
                }
                V::A(vec![a(0), a(1), a(2), V::I(value), V::I(turn2)])
            }
            "update_cat_state" => V::A(vec![a(0), a(1), a(2)]),

            // ------------------------------------------------ state hooks
            "check_poison_state" | "check_seal_state" | "check_dead_count_state" | "check_regene_state"
            | "check_poison2_state" | "check_control_state" | "finish_stigmata_state" | "finish_state_down_state"
            | "finish_stick_state" => V::Nil,
            "finish_poison_state" => {
                if alive && current && st(self, STATE_POISON) {
                    if self.ents[owner].current_hit_point() > 0 {
                        self.ev(Obj::Ent(owner as u8), "damaged_event", vec![V::I(1), V::B(true)]);
                    }
                    self.tick_state(s, i, STATE_POISON);
                }
                V::Nil
            }
            "check_paralysis_state" => {
                if alive && current && st(self, STATE_PARALYSIS) {
                    self.ents[owner].tmp_power = Num::I(0);
                }
                V::Nil
            }
            "check_attack_up_state" | "check_attack_down_state" => {
                let id = if f == "check_attack_up_state" { STATE_ATK_UP } else { STATE_ATK_DOWN };
                if alive && current && st(self, id) && self.ents[owner].initiative && self.ents[owner].tmp_power > 0 {
                    let v = self.charas[s][i].status[id][0];
                    self.ents[owner].tmp_power += if id == STATE_ATK_UP { v } else { -v };
                }
                V::Nil
            }
            "check_deffence_up_state" | "check_deffence_down_state" => {
                let id = if f == "check_deffence_up_state" { STATE_DEF_UP } else { STATE_DEF_DOWN };
                if alive && current && st(self, id) && !self.ents[owner].initiative {
                    let v = self.charas[s][i].status[id][0];
                    self.ents[owner].tmp_power += if id == STATE_DEF_UP { v } else { -v };
                }
                V::Nil
            }
            "finish_paralysis_state" | "finish_attack_up_state" | "finish_attack_down_state"
            | "finish_deffence_up_state" | "finish_deffence_down_state" | "finish_berserk_state"
            | "finish_stop_state" | "finish_seal_state" | "finish_undead_state" | "finish_stone_state"
            | "finish_move_up_state" | "finish_move_down_state" | "finish_bind_state" | "finish_chaos_state"
            | "finish_undead2_state" | "finish_dark_state" | "finish_doll_state" => {
                let id = match f {
                    "finish_paralysis_state" => STATE_PARALYSIS,
                    "finish_attack_up_state" => STATE_ATK_UP,
                    "finish_attack_down_state" => STATE_ATK_DOWN,
                    "finish_deffence_up_state" => STATE_DEF_UP,
                    "finish_deffence_down_state" => STATE_DEF_DOWN,
                    "finish_berserk_state" => STATE_BERSERK,
                    "finish_stop_state" => STATE_STOP,
                    "finish_seal_state" => STATE_SEAL,
                    "finish_undead_state" => STATE_UNDEAD,
                    "finish_stone_state" => STATE_STONE,
                    "finish_move_up_state" => STATE_MOVE_UP,
                    "finish_move_down_state" => STATE_MOVE_DOWN,
                    "finish_bind_state" => STATE_BIND,
                    "finish_chaos_state" => STATE_CHAOS,
                    "finish_undead2_state" => STATE_UNDEAD2,
                    "finish_dark_state" => STATE_DARK,
                    _ => STATE_DOLL,
                };
                if alive && current && st(self, id) {
                    self.tick_state(s, i, id);
                }
                V::Nil
            }
            "check_berserk_state" => {
                if alive && current && st(self, STATE_BERSERK) {
                    self.duel.tmp_damage *= 2;
                }
                V::Nil
            }
            "check_attack_stop_state" | "check_deffence_stop_state" => {
                if alive && current && st(self, STATE_STOP) {
                    let n = if f == "check_attack_stop_state" { "attack_done" } else { "deffence_done" };
                    self.ent_func(owner, n, vec![]);
                }
                V::Nil
            }
            "finish_dead_count_state" => {
                if alive && current && st(self, STATE_DEAD_COUNT) {
                    if self.charas[s][i].status_update {
                        self.charas[s][i].status[STATE_DEAD_COUNT][1] -= 1;
                    }
                    if self.charas[s][i].status[STATE_DEAD_COUNT][1] <= 0 {
                        let d = self.attribute_damage(s, i, super::feats::ATTRIBUTE_DEATH, owner, 0);
                        self.ev(Obj::Ent(owner as u8), "damaged_event", vec![(d).v(), V::B(true)]);
                    }
                    self.update_buff(s, i, STATE_DEAD_COUNT);
                }
                V::Nil
            }
            "check_undead_state" | "check_undead2_state" => {
                let id = if f == "check_undead_state" { STATE_UNDEAD } else { STATE_UNDEAD2 };
                if alive && current && st(self, id) && !self.ents[owner].initiative {
                    self.duel.tmp_damage = Num::I(0);
                }
                V::Nil
            }
            "check_stone_state" => {
                if alive && current && st(self, STATE_STONE) {
                    let aw = super::feat_table::PASSIVE_AWAKENING_ONE;
                    let fc = self.ents[foe].current_chara_card_no;
                    let ini = self.ents[owner].initiative;
                    if !((self.pe(foe, fc.idx(), aw) && !ini) || (self.pe(owner, self.ents[owner].current_chara_card_no.idx(), aw) && ini)) {
                        // (duel.tmp_damage * 0.5).to_i
                        self.duel.tmp_damage = Num::I(self.duel.tmp_damage.mul_f_to_i(0.5));
                    }
                }
                V::Nil
            }
            "check_move_up_state" => {
                if alive && current && st(self, STATE_MOVE_UP) {
                    self.ents[owner].tmp_power += self.charas[s][i].status[STATE_MOVE_UP][0];
                }
                V::Nil
            }
            "check_move_down_state" => {
                if alive && current && st(self, STATE_MOVE_DOWN) {
                    let v = self.charas[s][i].status[STATE_MOVE_DOWN][0];
                    let en = &mut self.ents[owner];
                    if en.tmp_power > 0 {
                        en.tmp_power = (en.tmp_power - v).max(0);
                    } else if en.tmp_power < 0 {
                        en.tmp_power = (en.tmp_power + v).min(0);
                    }
                }
                V::Nil
            }
            "finish_regene_state" => {
                if alive && current && st(self, STATE_REGENE) {
                    self.ev(Obj::Ent(owner as u8), "healed_event", vec![V::I(1)]);
                    self.tick_state(s, i, STATE_REGENE);
                }
                V::Nil
            }
            "check_bind_state" => {
                if alive && current && st(self, STATE_BIND) {
                    let mp = self.ents[owner].move_point.abs();
                    let dmg = if mp > 2 { 2 } else { mp };
                    let p = self.charas[s][i].status[STATE_BIND][0];
                    let add = if p > 1 { p - 1 } else { Num::I(0) };
                    self.ev(Obj::Ent(owner as u8), "damaged_event", vec![(dmg + add).v(), V::B(true)]);
                }
                V::Nil
            }
            "check_chaos_state" => {
                if alive && current && st(self, STATE_CHAOS) {
                    self.ents[owner].tmp_power *= 2;
                }
                V::Nil
            }
            "check_stigmata_state" => {
                if alive && current && st(self, STATE_STIGMATA) && self.ents[owner].tmp_power > 0 {
                    self.ents[owner].tmp_power += self.charas[s][i].status[STATE_STIGMATA][1];
                }
                V::Nil
            }
            "check_state_down_state" => {
                if alive && current && st(self, STATE_STATE_DOWN) && self.ents[owner].tmp_power > 0 {
                    let v = self.charas[s][i].status[STATE_STATE_DOWN][1];
                    self.ents[owner].tmp_power = (self.ents[owner].tmp_power - v).max(0);
                }
                V::Nil
            }
            "check_attack_stick_state" | "check_deffence_stick_state" => {
                let atk = f == "check_attack_stick_state";
                let c = self.charas[s][i].status[STATE_STICK];
                let en = &self.ents[owner];
                let ok = if atk {
                    c[0] == 1 && c[1] > 0 && en.initiative && en.tmp_power > 0
                } else {
                    c[0] == 2 && c[1] > 0 && !en.initiative
                };
                if alive && current && ok {
                    self.ents[owner].tmp_power *= 2;
                }
                V::Nil
            }
            "check_curse_attack_state" => {
                if alive && current && st(self, STATE_CURSE) && self.ents[owner].initiative && self.duel.tmp_damage > 0 {
                    let mut cap = (10 - self.charas[s][i].status[STATE_CURSE][1]).to_i();
                    if self.instant_kill_guard(owner) && cap < 5 {
                        cap = 5;
                    }
                    if self.duel.tmp_damage > cap {
                        self.duel.tmp_damage = Num::I(cap);
                    }
                }
                V::Nil
            }
            "check_bless_state" => {
                if alive && current && st(self, STATE_BLESS) && self.ents[owner].tmp_power > 0 {
                    match self.charas[s][i].status[STATE_BLESS][1].to_i() {
                        n @ 1..=2 => self.ents[owner].tmp_power += n,
                        3 => self.ents[owner].tmp_power += 5,
                        _ => {}
                    }
                }
                V::Nil
            }
            "finish_poison2_state" => {
                if alive && current && st(self, STATE_POISON2) {
                    if self.ents[owner].current_hit_point() > 0 {
                        self.ev(Obj::Ent(owner as u8), "damaged_event", vec![V::I(2), V::B(true)]);
                    }
                    self.tick_state(s, i, STATE_POISON2);
                }
                V::Nil
            }
            "finish_control_state" => {
                let cid = self.charas[s][i].row.charactor_id;
                if alive && st(self, STATE_CONTROL) && !self.m.chara_attribute_includes(cid, "revisers") {
                    if self.charas[s][i].status_update {
                        self.charas[s][i].status[STATE_CONTROL][1] -= 1;
                    }
                    if self.charas[s][i].status[STATE_CONTROL][1] <= 0 {
                        use super::feats::{ATTRIBUTE_DEATH, TARGET_TYPE_SINGLE};
                        self.attribute_party_damage(s, i, owner, vec![i], 99, ATTRIBUTE_DEATH, TARGET_TYPE_SINGLE, 1, true);
                    }
                    let v = self.charas[s][i].status[STATE_CONTROL][0];
                    let mut args = vec![V::B(true), V::I(STATE_CONTROL as i64), v.v()];
                    if !current {
                        args.push(V::I(i as i64));
                    }
                    self.ev(Obj::Chara(s as u8, i as u8), "update_buff_event", args);
                }
                V::Nil
            }
            "check_cat_state_attack" => {
                if alive && current && sp(self, SPECIAL_STATE_CAT) && self.ents[owner].initiative && self.ents[owner].tmp_power > 0 {
                    self.ents[owner].tmp_power = Num::I(13);
                }
                V::Nil
            }
            "check_cat_state_defence" => {
                if alive && current && sp(self, SPECIAL_STATE_CAT) && !self.ents[owner].initiative {
                    self.ents[owner].tmp_power = Num::I(7);
                }
                V::Nil
            }
            "finish_cat_state" => {
                if alive && current && sp(self, SPECIAL_STATE_CAT) {
                    if self.charas[s][i].status_update {
                        self.charas[s][i].special_status[SPECIAL_STATE_CAT][1] -= 1;
                    }
                    if self.charas[s][i].special_status[SPECIAL_STATE_CAT][1] == 0 {
                        self.off_transform_sequence(s, i, true);
                    } else {
                        let idx = self.ents[owner].current_chara_card_no.raw();
                        self.ev(Obj::Chara(s as u8, i as u8), "update_cat_state_event", vec![V::B(true), V::I(idx), V::B(true)]);
                    }
                }
                V::Nil
            }
            "check_dealing_restriction_state" | "finish_dealing_restriction_state" => {
                if alive && using && sp(self, SPECIAL_STATE_DEALING_RESTRICTION) {
                    let v = self.charas[s][i].special_status[SPECIAL_STATE_DEALING_RESTRICTION][0];
                    if f.starts_with("check") {
                        let m = self.ents[foe].cards_max - v;
                        self.set_cards_max(foe, m);
                    } else {
                        let m = self.ents[foe].cards_max + v;
                        self.set_cards_max(foe, m);
                        self.charas[s][i].special_status[SPECIAL_STATE_DEALING_RESTRICTION][1] = 0;
                    }
                }
                V::Nil
            }
            "check_constraint_state" => {
                if alive && using && sp(self, SPECIAL_STATE_CONSTRAINT) {
                    let v = self.charas[s][i].special_status[SPECIAL_STATE_CONSTRAINT][0];
                    self.ev(Obj::Ent(owner as u8), "constraint_event", vec![V::I(v)]);
                }
                V::Nil
            }
            "finish_constraint_state" => {
                if alive && using && sp(self, SPECIAL_STATE_CONSTRAINT) {
                    self.charas[s][i].special_status[SPECIAL_STATE_CONSTRAINT][1] = 0;
                    self.ev(Obj::Ent(owner as u8), "constraint_event", vec![V::I(0)]);
                }
                V::Nil
            }
            "finish_magnetic_field_state" => {
                if alive && current && sp(self, SPECIAL_STATE_MAGNETIC_FIELD) && self.charas[s][i].status_update {
                    self.charas[s][i].special_status[SPECIAL_STATE_MAGNETIC_FIELD][1] -= 1;
                }
                V::Nil
            }
            "check_stuffed_toys_state_damage" => {
                if using && sp(self, SPECIAL_STATE_STUFFED_TOYS) && self.ents[owner].initiative && self.ents[owner].tmp_power > 0 {
                    self.ev(Obj::Ent(owner as u8), "duel_message_event", vec![V::I(DUEL_MSGDLG_DOLL_ATK)]);
                    for _ in 0..self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS][1] {
                        let se = self.second_entrant();
                        let d = self.attribute_damage(s, i, super::feats::ATTRIBUTE_CONSTANT, foe, 1);
                        self.damaged_event(se, d);
                    }
                }
                V::Nil
            }
            "finish_stuffed_toys_state_damage" => {
                if using && !self.ents[owner].initiative && sp(self, SPECIAL_STATE_STUFFED_TOYS) && self.duel.tmp_damage > 0 {
                    self.ev(Obj::Ent(foe as u8), "duel_message_event", vec![V::I(DUEL_MSGDLG_DOLL_CRASH)]);
                    self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS][1] -= 1;
                    let n = self.charas[s][i].special_status[SPECIAL_STATE_STUFFED_TOYS][1];
                    self.ev(Obj::Chara(s as u8, i as u8), "stuffed_toys_set_event", vec![V::B(true), V::I(n)]);
                }
                V::Nil
            }
            "use_monitoring_state_before_check" => {
                if using && sp(self, SPECIAL_STATE_MONITORING) {
                    let h = self.ents[owner].hit_points[self.ents[owner].current_chara_card_no.idx()];
                    self.set_cv(s, i, "monitoring_feat_before_hp", h.v());
                }
                V::Nil
            }
            "use_monitoring_state_after_check" => {
                if using && sp(self, SPECIAL_STATE_MONITORING) {
                    let h = self.ents[owner].hit_points[self.ents[owner].current_chara_card_no.idx()];
                    let b = super::num::Num::of(&self.cv(s, i, "monitoring_feat_before_hp"));
                    if b < h {
                        self.healed_event(foe, h - b);
                    }
                }
                V::Nil
            }
            "finish_monitoring_state" => {
                if using && sp(self, SPECIAL_STATE_MONITORING) {
                    if self.charas[s][i].status_update {
                        self.charas[s][i].special_status[SPECIAL_STATE_MONITORING][1] -= 1;
                    }
                    self.ents[owner].monitoring = false;
                }
                V::Nil
            }
            "finish_time_lag_draw_state" => {
                if sp(self, SPECIAL_STATE_TIME_LAG_DROW) {
                    if self.charas[s][i].status_update {
                        self.charas[s][i].special_status[SPECIAL_STATE_TIME_LAG_DROW][1] -= 1;
                    }
                    if self.ents[owner].initiative {
                        self.special_deal(owner, 4);
                    }
                }
                V::Nil
            }
            "finish_time_lag_buff_state" => {
                if sp(self, SPECIAL_STATE_TIME_LAG_BUFF) {
                    if self.charas[s][i].status_update {
                        self.charas[s][i].special_status[SPECIAL_STATE_TIME_LAG_BUFF][1] -= 1;
                    }
                    if using {
                        let p = self.charas[s][i].special_status[SPECIAL_STATE_TIME_LAG_BUFF][0];
                        if self.set_state(s, i, STATE_ATK_UP, p, 1) {
                            let v = self.charas[s][i].status[STATE_ATK_UP];
                            let oc = self.ents[owner].current_chara_card_no;
                            self.on_buff_event(s, i, true, oc.raw(), STATE_ATK_UP, v[0], v[1]);
                        }
                        self.buff_foe(s, i, STATE_DEF_DOWN, p, 1);
                    }
                }
                V::Nil
            }
            "check_machine_cell_state" | "check_ax_guard_state" => {
                let id = if f == "check_machine_cell_state" { SPECIAL_STATE_MACHINE_CELL } else { SPECIAL_STATE_AX_GUARD };
                if alive && sp(self, id) && self.ents[owner].tmp_power < 1 {
                    self.charas[s][i].special_status[id][1] = 0;
                }
                V::Nil
            }
            "use_machine_cell_state" => {
                if alive && sp(self, SPECIAL_STATE_MACHINE_CELL) && self.ents[owner].initiative && self.ents[owner].distance > 1 {
                    self.duel.tmp_damage += 2;
                }
                V::Nil
            }
            "use_ax_guard_state" => {
                if alive && sp(self, SPECIAL_STATE_AX_GUARD) && !self.ents[owner].initiative {
                    self.duel.tmp_damage = Num::I((self.duel.tmp_damage / 2).to_i());
                }
                V::Nil
            }
            "finish_machine_cell_state" | "finish_ax_guard_state" => {
                let id = if f == "finish_machine_cell_state" { SPECIAL_STATE_MACHINE_CELL } else { SPECIAL_STATE_AX_GUARD };
                if alive && sp(self, id) {
                    self.charas[s][i].special_status[id][1] -= 1;
                }
                V::Nil
            }
            "progress_trap" => {
                if using && current {
                    self.progress_trap(s, i);
                }
                V::Nil
            }
            "open_trap_check" => {
                if using && current {
                    self.open_trap_check(s, i);
                }
                V::Nil
            }
            "check_barrier_state" => {
                if self.ents[owner].invincible && !self.ents[owner].initiative && self.duel.tmp_damage > 0 {
                    self.duel.tmp_damage = Num::I(0);
                }
                V::Nil
            }
            "check_harbour" => {
                if using && !self.ents[owner].initiative && self.ents[owner].is_highgate && self.duel.tmp_damage > 0 {
                    let se = self.second_entrant();
                    let hps: Vec<usize> = (0..self.ents[se].hit_points.len())
                        .filter(|&k| self.ents[se].hit_points[k] > 0 && self.charas[se][k].row.charactor_id == 4010)
                        .collect();
                    if !hps.is_empty() {
                        let d = (self.duel.tmp_damage / 2).to_i();
                        self.attribute_party_damage(s, i, owner, vec![hps[0]], d, super::feats::ATTRIBUTE_CONSTANT,
                                                    super::feats::TARGET_TYPE_SINGLE, 1, false);
                        self.duel.tmp_damage = Num::I(0);
                        self.set_state(owner, hps[0], STATE_SEAL, 1, 0);
                        let v = self.charas[owner][hps[0]].status[STATE_SEAL][0];
                        self.ev(Obj::Chara(s as u8, i as u8), "off_buff_event",
                                vec![V::B(true), V::I(hps[0] as i64), V::I(STATE_SEAL as i64), v.v()]);
                    }
                    self.ents[owner].is_highgate = false;
                }
                V::Nil
            }
            "check_field_status_finish_turn" => {
                if alive && using {
                    for k in 0..self.ents[owner].field_status.len() {
                        let val = self.ents[owner].field_status[k];
                        if val[1] > 0 {
                            self.ents[owner].field_status[k][1] -= 1;
                            let val = self.ents[owner].field_status[k];
                            if k == FIELD_FOG {
                                self.ev(Obj::Ent(foe as u8), "move_action", vec![V::I(0)]);
                                self.ev(Obj::Ent(owner as u8), "move_action", vec![V::I(0)]);
                                self.ev(Obj::Ent(owner as u8), "set_field_status_event", vec![V::I(k as i64), V::I(val[0]), V::I(val[1])]);
                            } else if k == FIELD_AC_LOCK {
                                self.ent_func(owner, "set_field_status", vec![V::I(k as i64), V::I(val[0]), V::I(val[1])]);
                            }
                        }
                    }
                    let fc = self.ents[foe].current_chara_card_no;
                    self.charas[foe][fc.idx()].check_feat_range_free = false;
                    self.ents[foe].bp_calc_range_free = false;
                    self.ev(Obj::Ent(owner as u8), "clear_card_locks_event", vec![]);
                    self.ev(Obj::Ent(foe as u8), "clear_card_locks_event", vec![]);
                }
                V::Nil
            }
            _ => match self.feat_func(s, i, f, &args) {
                Some(v) => v,
                None => panic!("CharaCardEvent#{f} is not ported yet"),
            },
        }
    }
}
