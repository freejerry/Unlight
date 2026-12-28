//! Entrant (rule/entrant.rb): one side of a duel.


use super::deck::{ARW, DEF, FCS, MOVE, SPC, SWD};
use super::num::Num;
use super::{Obj, World, V};

pub(crate) static DUEL_CONSTANTS: std::sync::LazyLock<serde_json::Value> =
    std::sync::LazyLock::new(|| serde_json::from_str(include_str!("../../../../protocol/duel_constants.json")).unwrap());

pub const DEFAULT_CARD_NUM: i64 = 5;
pub const DISTANCE_MAX: i64 = 3;
pub const POINT_CHECK_MOVE: i64 = 1;
pub const POINT_CHECK_BATTLE: i64 = 0;

pub const DIRECTION_PEND: i64 = 2;
pub const DIRECTION_FORWARD: i64 = -1;
pub const DIRECTION_STAY: i64 = 0;
pub const DIRECTION_BACKWARD: i64 = 1;
pub const DIRECTION_CHARA_CHANGE: i64 = 3;
/// `@direction = nil` (a `cs_set_direction` without its dir): equal to no
/// direction constant, and raises where it is packed.
pub const DIRECTION_NIL: i64 = i64::MIN;

pub const FIELD_FOG: usize = 1;
pub const FIELD_AC_LOCK: usize = 2;

pub const TABLE_HAND: i64 = 0;
pub const TABLE_MOVE: i64 = 1;
pub const TABLE_BATTLE: i64 = 2;

pub const MOVE_RULE_EVENT_CARD_NO: [i64; 6] = [11, 12, 13, 14, 15, 17];
pub const BATTLE_RULE_EVENT_CARD_NO: [i64; 1] = [18];

/// A weapon card's bonuses as the entrant reads them.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct Weapon {
    pub sword_ap: i64,
    pub sword_dice_bonus: i64,
    pub sword_dp: i64,
    pub sword_deffence_dice_bonus: i64,
    pub arrow_ap: i64,
    pub arrow_dice_bonus: i64,
    pub arrow_dp: i64,
    pub arrow_deffence_dice_bonus: i64,
    pub passive: Option<Vec<i64>>,
    /// `WEAPON_EFFECTS[weapon_no]` is nil: every bonus reader returns nil.
    pub nil_effect: bool,
}

/// `@current_chara_card_no`. `chara_change` keeps a negative index as it
/// is: arrays read it from the end, while comparisons with a card's index
/// fail and packets carry the negative number.
#[derive(Clone, Copy, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct CurNo {
    idx: usize,
    raw: i64,
}

impl CurNo {
    /// `raw` must be a valid Ruby index into `len` cards.
    pub fn new(raw: i64, len: usize) -> Self {
        let idx = crate::db::live_avatar::ruby_index(len, raw).expect("chara index out of range");
        Self { idx, raw }
    }

    /// The card the Ruby value points at.
    pub fn idx(self) -> usize {
        self.idx
    }

    /// The Ruby value.
    pub fn raw(self) -> i64 {
        self.raw
    }

    /// `index == @current_chara_card_no`.
    pub fn is(self, i: usize) -> bool {
        self.raw == i as i64
    }
}

/// Entrant state.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct Ent {
    pub cards_max: i64,
    pub cards: Vec<usize>,
    pub weapon_cards: Vec<Option<Vec<Weapon>>>,
    pub event_card_draw_num: i64,
    /// `@hit_points`: Floats once a x1.5 damage landed (see `Num`).
    pub hit_points: Vec<Num>,
    pub hit_points_max: Vec<i64>,
    /// `@trap`, in hash insertion order.
    pub trap: Vec<(i64, super::traps::Trap)>,
    pub table_cards_lock: bool,
    /// Rakshasa stance singleton `greater_check`/`get_battle_table_point` (SWD only).
    pub rakshasa: bool,
    /// sword_ap, sword_dice_bonus, sword_dp, sword_deffence_dice_bonus,
    /// arrow_ap, arrow_dice_bonus, arrow_dp, arrow_deffence_dice_bonus
    /// per chara card (None where the slot has no weapon array).
    pub wb: Vec<Option<[i64; 8]>>,
    pub magnification_hurt_const_damage: i64,
    pub magnification_cause_const_damage: i64,
    pub determined_damage: Num,
    pub weapon_passives: Vec<Option<Vec<i64>>>,
    pub special_gem_bonus_multi: i64,
    pub default_weapon_bonus: Vec<[i64; 8]>,
    pub field_status: Vec<[i64; 2]>,
    pub current_chara_card_no: CurNo,
    pub direction: i64,
    pub move_point: i64,
    pub start_ok: bool,
    pub init_done: bool,
    pub move_done: bool,
    pub distance: i64,
    pub dead: bool,
    pub table: Vec<usize>,
    pub attack_done: bool,
    pub deffence_done: bool,
    pub change_done: bool,
    pub change_need: bool,
    pub tmp_power: Num,
    pub tmp_focus: i64,
    pub instant_kill_damage: i64,
    pub is_indomitable: bool,
    pub is_transforming: bool,
    pub is_highgate: bool,
    pub indomitable_dice_damage: i64,
    pub const_damage_guard: bool,
    pub invincible: bool,
    pub initiative: bool,
    pub transformable: bool,
    pub exit: bool,
    pub bp_calc_unenabled: bool,
    pub bp_calc_range_free: bool,
    pub seconds: bool,
    pub hiding_was_finished: bool,
    pub before_damage: Num,
    pub damaged_times: i64,
    pub locked_cards_id: Vec<i64>,
    pub monitoring: bool,
    pub table_on_list: i64,
    pub feat_battle_table_on_list: Vec<(i64, i64)>,
    pub result_exp: f64,
    pub result_gems: i64,
    pub base_exp: f64,
    pub exp_bonus: f64,
    pub exp_pow: f64,
    pub reward_bonus: i64,
    pub before_on_cards: Option<i64>,
    pub before_point: Option<Num>,
    pub chara_change_index: Option<i64>,
    pub chara_change_force: bool,
    pub damage_pow: i64,
}

/// `ary[i]` with Ruby's index rules on the array's own length (nil past either end).
fn rget<T: Clone>(v: &[Option<T>], i: i64) -> Option<T> {
    rref(v, i).cloned()
}

fn rref<T>(v: &[Option<T>], i: i64) -> Option<&T> {
    crate::db::live_avatar::ruby_index(v.len(), i).and_then(|k| v[k].as_ref())
}

/// `ary[i] = x`: a non-negative index past the end pads with nils, a negative one
/// counts from the end and raises IndexError before the start.
fn rset<T: Clone>(v: &mut Vec<Option<T>>, i: i64, x: Option<T>) {
    let k = if i < 0 {
        match crate::db::live_avatar::ruby_index(v.len(), i) {
            Some(k) => k,
            None => panic!("index {i} too small for array; minimum: -{}", v.len()),
        }
    } else {
        i as usize
    };
    if v.len() <= k {
        v.resize(k + 1, None);
    }
    v[k] = x;
}

impl Ent {
    pub fn current_hit_point(&self) -> Num {
        self.hit_points[self.current_chara_card_no.idx()]
    }

    pub fn current_hit_point_max(&self) -> i64 {
        self.hit_points_max[self.current_chara_card_no.idx()]
    }

    pub fn total_hit_point(&self) -> Num {
        self.hit_points.iter().fold(Num::I(0), |a, h| a + *h)
    }

    pub fn dead(&self) -> bool {
        self.total_hit_point() < 1
    }

    pub fn live(&self) -> bool {
        self.total_hit_point() > 0
    }

    pub fn cards_lack_num(&self) -> i64 {
        (self.cards_max - self.cards.len() as i64).max(0)
    }

    /// `get_direction`: nil for a direction outside the five known ones.
    pub fn get_direction(&self) -> Option<i64> {
        match self.direction {
            DIRECTION_FORWARD => Some(-1),
            DIRECTION_BACKWARD => Some(1),
            DIRECTION_PEND | DIRECTION_STAY | DIRECTION_CHARA_CHANGE => Some(0),
            _ => None,
        }
    }

    pub fn damage_set(&self) -> Vec<Num> {
        self.hit_points_max.iter().zip(&self.hit_points).map(|(m, h)| *m - if *h < 1 { Num::I(1) } else { *h }).collect()
    }

    pub fn remain_hp_set(&self) -> Vec<Num> {
        self.hit_points.iter().map(|h| if *h < 1 { Num::I(0) } else { *h }).collect()
    }

    fn weapon_passives_str(&self, i: i64) -> String {
        match rref(&self.weapon_passives, i) {
            Some(p) => p.iter().map(|x| x.to_string()).collect::<Vec<_>>().join("|"),
            None => String::new(),
        }
    }

    /// `weapon_bonus(i)`: `[[8 values..., passives]]`.
    pub fn weapon_bonus(&self, i: usize) -> V {
        self.weapon_bonus_at(i as i64)
    }

    /// `weapon_bonus(i)` for a Ruby index: each array is read with its own length
    /// (`@weapon_cards` has the deck's slots, the bonus arrays end at the last chara with
    /// a weapon array, `@weapon_passives` at the last one with a weapon).
    pub fn weapon_bonus_at(&self, i: i64) -> V {
        // A weapon slot past the deck's charas has no bonus row (Ruby nils).
        let mut a: Vec<V> = match rref(&self.weapon_cards, i) {
            Some(_) => match rget(&self.wb, i) {
                Some(b) => b.iter().map(|&v| V::I(v)).collect(),
                None => vec![V::Nil; 8],
            },
            None => vec![V::I(0); 8],
        };
        a.push(V::S(self.weapon_passives_str(i)));
        V::A(vec![V::A(a)])
    }

    pub fn weapon_bonuses(&self) -> V {
        V::A((0..self.weapon_cards.len()).map(|i| self.weapon_bonus(i)).collect())
    }

    pub fn unknown_weapon_bonuses(&self) -> V {
        V::A(
            (0..self.weapon_cards.len())
                .map(|i| if self.current_chara_card_no.is(i) { self.weapon_bonus(i) } else { V::A(vec![V::I(0); 9]) })
                .collect(),
        )
    }

    /// `has_weapon`.
    pub fn has_weapon(&self) -> bool {
        matches!(rref(&self.weapon_cards, self.current_chara_card_no.raw()), Some(w) if !w.is_empty())
    }

    /// `has_weapon_status`.
    pub fn has_weapon_status(&self) -> bool {
        self.has_weapon() && {
            // `nil != 0` holds.
            match rget(&self.wb, self.current_chara_card_no.raw()) {
                None => true,
                Some(b) => b[0] != 0 || b[2] != 0 || b[4] != 0 || b[6] != 0,
            }
        }
    }

    /// `set_dummy_weapon`.
    pub fn set_dummy_weapon(&mut self) {
        let cur = self.current_chara_card_no;
        if !self.has_weapon() {
            rset(&mut self.weapon_cards, cur.raw(), Some(vec![Weapon::default()]));
        }
    }

    /// The eight values of `current_weapon_bonus[0]`.
    pub fn current_weapon_bonus8(&self) -> [i64; 8] {
        let cur = self.current_chara_card_no;
        match rref(&self.weapon_cards, cur.raw()) {
            Some(_) => rget(&self.wb, cur.raw()).unwrap_or_else(|| panic!("nil can't be coerced into Integer")),
            None => [0; 8],
        }
    }

    /// `reset_current_weapon_bonus`.
    pub fn reset_current_weapon_bonus(&mut self) {
        let cur = self.current_chara_card_no;
        rset(&mut self.wb, cur.raw(), Some([0; 8]));
        rset(&mut self.weapon_cards, cur.raw(), None);
    }

    /// `reset_current_default_weapon_bonus`.
    pub fn reset_current_default_weapon_bonus(&mut self) {
        let cur = self.current_chara_card_no;
        let Some(d) = self.default_weapon_bonus_mut(cur.raw()) else { panic!("undefined method `[]' for nil:NilClass") };
        *d = [0; 8];
    }

    /// `@default_weapon_bonus[i]`: a Hash keyed by chara index, so a negative index finds nothing.
    fn default_weapon_bonus_mut(&mut self, i: i64) -> Option<&mut [i64; 8]> {
        usize::try_from(i).ok().and_then(|k| self.default_weapon_bonus.get_mut(k))
    }

    /// `set_current_default_weapon_bonus`.
    pub fn set_current_default_weapon_bonus(&mut self) {
        let cur = self.current_chara_card_no;
        let Some(d) = self.default_weapon_bonus_mut(cur.raw()).copied() else { panic!("undefined method `[]' for nil:NilClass") };
        rset(&mut self.wb, cur.raw(), Some(d));
    }

    /// `add_current_weapon_bonus([b])`, each value kept within -9..9.
    pub fn add_current_weapon_bonus(&mut self, b: [i64; 8]) {
        let cur = self.current_chara_card_no;
        let k = crate::db::live_avatar::ruby_index(self.wb.len(), cur.raw());
        let Some(w) = k.and_then(|k| self.wb[k].as_mut()) else { panic!("undefined method `+' for nil:NilClass") };
        for k in 0..8 {
            let pt = w[k] + b[k];
            w[k] += if pt > 9 {
                0
            } else if pt < -9 {
                -9 - w[k]
            } else {
                b[k]
            };
        }
    }

    pub(crate) fn weapon_cards_at(&self, i: i64) -> Option<&Vec<Weapon>> {
        rref(&self.weapon_cards, i)
    }

    pub(crate) fn wb_at(&self, i: i64) -> Option<[i64; 8]> {
        rget(&self.wb, i)
    }

    pub(crate) fn wbv(&self, k: usize) -> Option<i64> {
        rget(&self.wb, self.current_chara_card_no.raw()).map(|w| w[k])
    }

    pub fn current_on_card_value(&self) -> i64 {
        let mut r = self.table_on_list;
        for (_, v) in &self.feat_battle_table_on_list {
            r |= v;
        }
        r
    }

    pub fn feat_on_list_xor(&mut self, feat_no: i64, bits: i64) {
        match self.feat_battle_table_on_list.iter_mut().find(|(k, _)| *k == feat_no) {
            Some(e) => e.1 ^= bits,
            None => self.feat_battle_table_on_list.push((feat_no, bits)),
        }
    }

    pub fn feat_on_list_or(&mut self, feat_no: i64, bits: i64) {
        match self.feat_battle_table_on_list.iter_mut().find(|(k, _)| *k == feat_no) {
            Some(e) => e.1 |= bits,
            None => self.feat_battle_table_on_list.push((feat_no, bits)),
        }
    }

    pub fn reset_feat_on_cards(&mut self, feat_no: i64) {
        match self.feat_battle_table_on_list.iter_mut().find(|(k, _)| *k == feat_no) {
            Some(e) => e.1 = 0,
            None => self.feat_battle_table_on_list.push((feat_no, 0)),
        }
    }

    pub fn attack_type(&self) -> i64 {
        if self.distance == 1 {
            SWD
        } else {
            ARW
        }
    }
}

fn ids(v: &V) -> Vec<i64> {
    v.arr().iter().map(|x| x.i()).collect()
}

fn dirs(v: &V) -> Vec<Option<bool>> {
    v.arr()
        .iter()
        .map(|x| match x {
            V::B(b) => Some(*b),
            V::Nil => None,
            V::I(i) => Some(*i != 0),
            _ => panic!("direction {x:?}"),
        })
        .collect()
}

fn arg(args: &[V], i: usize) -> V {
    args.get(i).cloned().unwrap_or(V::Nil)
}

impl World {
    /// Entrant.new for side `e` with its chara cards already in `charas[e]`.
    pub(crate) fn create_entrant(
        &mut self,
        e: usize,
        weapon_cards: Vec<Option<Vec<Weapon>>>,
        dist: i64,
        d_set: [i64; 3],
        ups: [i64; 3],
    ) {
        let mut ent = Ent {
            cards_max: DEFAULT_CARD_NUM,
            event_card_draw_num: 1,
            magnification_hurt_const_damage: 1,
            magnification_cause_const_damage: 1,
            special_gem_bonus_multi: 1,
            change_done: true,
            distance: dist,
            direction: DIRECTION_STAY,
            exp_pow: 1.0,
            ..Default::default()
        };
        ent.weapon_cards = weapon_cards;
        let n = self.charas[e].len();
        // Ruby fills `@sword_ap[s]` etc. only for a chara with a weapon array and
        // `@weapon_passives[s]` only for one with a weapon: their lengths end there.
        ent.wb = Vec::new();
        ent.weapon_passives = Vec::new();
        for s in 0..n {
            let c = &mut self.charas[e][s];
            c.row.hp += ups[0];
            c.row.ap += ups[1];
            c.row.dp += ups[2];
            ent.hit_points.push(Num::I(c.row.hp - d_set.get(s).copied().unwrap_or(0)));
            ent.hit_points_max.push(c.row.hp);
            if let Some(Some(ws)) = ent.weapon_cards.get(s) {
                let mut b = [0i64; 8];
                for w in ws {
                    // `@sword_ap[s] += w.sword_ap(ai)` with nil.
                    if w.nil_effect {
                        panic!("nil can't be coerced into Integer");
                    }
                    b[0] += w.sword_ap;
                    b[1] += w.sword_dice_bonus;
                    b[2] += w.sword_dp;
                    b[3] += w.sword_deffence_dice_bonus;
                    b[4] += w.arrow_ap;
                    b[5] += w.arrow_dice_bonus;
                    b[6] += w.arrow_dp;
                    b[7] += w.arrow_deffence_dice_bonus;
                }
                rset(&mut ent.wb, s as i64, Some(b));
                for w in ws {
                    rset(&mut ent.weapon_passives, s as i64, w.passive.clone());
                }
                c.weapon_passive = rget(&ent.weapon_passives, s as i64);
            }
            let dwb = match ent.weapon_cards.get(s) {
                Some(Some(_)) => rget(&ent.wb, s as i64).unwrap(),
                _ => [0; 8],
            };
            ent.default_weapon_bonus.push(dwb);
        }
        ent.field_status = vec![[1, 0]; 3];
        self.ents[e] = ent;
        self.init_events(Obj::Ent(e as u8));
    }

    fn eo(e: usize) -> Obj {
        Obj::Ent(e as u8)
    }

    // ---------------------------------------------------------------- Points

    fn table_battle_point(&mut self, e: usize, t: i64) -> i64 {
        let table = self.ents[e].table.clone();
        let mut ret = 0;
        let mut on = 0;
        for (counter, c) in table.into_iter().enumerate() {
            let tmp = self.cards[c].battle_point(t);
            if tmp > 0 {
                on |= 1 << counter;
                ret += tmp;
            }
        }
        self.ents[e].table_on_list = on;
        self.ents[e].tmp_focus = 0;
        ret
    }

    /// `get_battle_table_point`.
    pub fn get_battle_table_point(&mut self, e: usize, t: i64) -> i64 {
        if self.ents[e].rakshasa && t != SWD {
            return 0;
        }
        self.ents[e].table_on_list = 0;
        self.table_battle_point(e, t)
    }

    pub(crate) fn ignore_weapon_status(&self, e: usize) -> bool {
        self.ents[e].bp_calc_range_free || self.ents[1 - e].bp_calc_range_free
    }

    /// `battle_point_calc`.
    pub fn battle_point_calc(&mut self, e: usize, t: i64, point: i64) -> i64 {
        let mut ret = 0;
        if !self.ents[e].bp_calc_unenabled {
            ret += self.get_battle_table_point(e, t);
        }
        if ret > 0 || t == DEF {
            ret += point;
            if !self.ignore_weapon_status(e) {
                let en = &self.ents[e];
                let k = if en.distance == 1 {
                    if t != DEF {
                        0
                    } else {
                        2
                    }
                } else if t != DEF {
                    4
                } else {
                    6
                };
                if let Some(v) = en.wbv(k) {
                    ret += v;
                }
            }
            if ret < 0 {
                ret = 0;
            }
        } else if ret < 1 && t != DEF {
            ret = 0;
        }
        ret
    }

    fn get_table_max_value(&mut self, e: usize, t: i64) -> i64 {
        let mut ret = 0;
        for c in self.ents[e].table.clone() {
            let v = self.cards[c].battle_point(t);
            if ret < v {
                ret = v;
            }
        }
        ret
    }

    /// `get_move_table_point`.
    fn get_move_table_point(&mut self, e: usize) -> i64 {
        let mut ret = 0;
        let mut on = 0;
        let table = self.ents[e].table.clone();
        for (counter, &c) in table.iter().enumerate() {
            let tmp = self.cards[c].move_point();
            if tmp != 0 {
                on |= 1 << counter;
                ret += tmp;
            }
        }
        self.ents[e].table_on_list = on;
        // get_move_table_focus_point
        let focus = self.get_table_max_value(e, FCS);
        self.ents[e].tmp_focus = focus;
        if focus != 0 {
            for (counter, &c) in table.iter().enumerate() {
                let k = &self.cards[c];
                if k.u_type == FCS && k.u_value == focus {
                    self.ents[e].table_on_list |= 1 << counter;
                    break;
                }
            }
        }
        ret
    }

    pub(crate) fn attack_point(&self, e: usize) -> i64 {
        self.cur_chara(e).row.ap
    }

    fn deffence_point(&self, e: usize) -> i64 {
        self.cur_chara(e).row.dp
    }

    /// `distance_appearance`: 4 under fog.
    pub fn distance_appearance(&self, e: usize) -> i64 {
        if self.ents[e].field_status[FIELD_FOG][1] > 0 || self.ents[1 - e].field_status[FIELD_FOG][1] > 0 {
            4
        } else {
            self.ents[e].distance
        }
    }

    /// `point_check`.
    pub fn point_check(&mut self, e: usize, t: i64, update_skip: bool) {
        self.ents[e].table_on_list = 0;
        if t == POINT_CHECK_BATTLE {
            if self.ents[e].initiative {
                self.ev(Self::eo(e), "bp_calc_resolve", vec![]);
            } else {
                self.ev(Self::eo(e), "dp_calc_resolve", vec![]);
            }
        } else {
            self.ent_func(e, "mp_calc", vec![]);
        }
        let cur = self.ents[e].current_on_card_value();
        let changed = self.ents[e].before_on_cards != Some(cur) || self.ents[e].before_point != Some(self.ents[e].tmp_power);
        if changed && !update_skip {
            self.ev(Self::eo(e), "point_update_event", vec![]);
        }
        if !update_skip {
            self.ents[e].before_on_cards = Some(self.ents[e].current_on_card_value());
        }
        self.ents[e].before_point = Some(self.ents[e].tmp_power);
    }

    /// `point_check_silence`.
    pub fn point_check_silence(&mut self, e: usize, t: i64) {
        self.ents[e].table_on_list = 0;
        if t == POINT_CHECK_BATTLE {
            if self.ents[e].initiative {
                self.ev(Self::eo(e), "bp_calc_resolve", vec![]);
            } else {
                self.ev(Self::eo(e), "dp_calc_resolve", vec![]);
            }
        } else {
            self.ent_func(e, "mp_calc", vec![]);
        }
        self.ents[e].before_on_cards = Some(self.ents[e].current_on_card_value());
        self.ents[e].before_point = Some(self.ents[e].tmp_power);
    }

    /// `cards_max=`.
    pub fn set_cards_max(&mut self, e: usize, n: i64) {
        self.ents[e].cards_max = n;
        self.ev(Self::eo(e), "cards_max_update_event", vec![]);
    }

    /// `card_replace` (private): moves cards by id between two lists.
    fn card_replace(&mut self, e: usize, cards: &[i64], from_hand: bool) -> bool {
        let mut ret = false;
        let ent = &mut self.ents[e];
        let (from, dst) = if from_hand { (&mut ent.cards, &mut ent.table) } else { (&mut ent.table, &mut ent.cards) };
        for &a in cards {
            let before = from.len();
            from.retain(|&b| {
                if self.cards[b].id == a {
                    dst.push(b);
                    false
                } else {
                    true
                }
            });
            ret = from.len() != before;
        }
        // `dst.uniq!`: Sequel models are `eql?` when they hold the same values, so
        // a second ActionCard instance with the same id and values (an event card
        // `replace_event_cards` made again) collapses into the first one.
        let key = |k: &super::deck::Card| (k.id, k.u_type, k.u_value, k.b_type, k.b_value, k.event_no);
        let mut seen: Vec<usize> = Vec::new();
        let cards = &self.cards;
        dst.retain(|&c| {
            if seen.iter().any(|&k| k == c || key(&cards[k]) == key(&cards[c])) {
                false
            } else {
                seen.push(c);
                true
            }
        });
        ret
    }

    fn card_is_enabled(&self, e: usize, id: i64) -> bool {
        !self.ents[e].locked_cards_id.contains(&id)
    }

    fn rotate_on_table(&mut self, e: usize, id: i64, dir: Option<bool>, check: Option<i64>) {
        for c in self.ents[e].table.clone() {
            if self.cards[c].id == id {
                self.cards[c].set_up(dir);
                if let Some(t) = check {
                    self.point_check(e, t, false);
                }
            }
        }
    }

    fn drop_table_cards(&mut self, e: usize, cards: &[i64]) {
        let mut i = 0;
        while let Some(&c) = self.ents[e].table.get(i) {
            if cards.contains(&self.cards[c].id) {
                self.ev(Obj::Card(c as u16), "droped_event", vec![]);
            }
            i += 1;
        }
    }

    /// `damaged` body.
    fn damaged(&mut self, e: usize, d: Num, not_hostile: bool, set_log: V) -> V {
        let mut val = d;
        let cur = self.ents[e].current_chara_card_no;
        if self.ents[e].hit_points[cur.idx()] > 0 {
            if self.ents[e].monitoring && not_hostile {
                self.ev(Self::eo(1 - e), "damaged_event", vec![d.v()]);
            }
            if self.ents[e].hit_points[cur.idx()] - val < 1 {
                val = self.ents[e].hit_points[cur.idx()];
                self.ev(Self::eo(e), "init_done_action", vec![]);
                self.ents[e].hit_points[cur.idx()] = Num::I(0);
                if self.ents[e].hit_points.iter().any(|&v| v > 0) {
                    self.ents[e].change_done = false;
                    self.ents[e].change_need = true;
                    let m = self.ents[e].cards_max + 1;
                    self.set_cards_max(e, m);
                } else {
                    self.ents[e].dead = true;
                }
            } else {
                self.ents[e].hit_points[cur.idx()] -= val;
            }
        } else {
            val = Num::I(0);
        }
        if !not_hostile {
            self.ev(Self::eo(e), "determine_damage_event", vec![val.v()]);
            if val > 0 {
                self.ents[e].before_damage = val;
                self.ents[e].damaged_times += 1;
            }
        }
        V::A(vec![val.v(), V::B(not_hostile), set_log])
    }

    pub(crate) fn ent_pred(&mut self, e: usize, m: &str) -> bool {
        let en = &self.ents[e];
        match m {
            "start_ok?" => en.start_ok,
            "init_done?" => en.init_done,
            "move_done?" => en.move_done,
            "deffence_done?" => en.deffence_done,
            "untill_deffence_done?" => !en.deffence_done,
            "attack_done?" => en.attack_done,
            "untill_attack_done?" => !en.attack_done,
            "change_done?" => en.change_done,
            "not_change_done?" => !en.change_done,
            "change_need?" => en.change_need,
            "dead?" => en.dead(),
            "live?" => en.live(),
            "current_dead?" => en.current_hit_point() < 1,
            "current_live?" => en.current_hit_point() > 0,
            "initiative?" => en.initiative,
            "not_initiative?" => !en.initiative,
            "direction_set?" => true,
            _ => panic!("Entrant#{m} is not ported yet"),
        }
    }

    pub(crate) fn ent_func(&mut self, e: usize, f: &str, args: Vec<V>) -> V {
        let me = Self::eo(e);
        match f {
            "set_direction" => {
                let dir = match &args[0] {
                    V::Nil => DIRECTION_NIL,
                    v => v.i(),
                };
                let forbidden = self.chara_forbidden_direction(e, dir);
                self.ents[e].direction = if forbidden { DIRECTION_PEND } else { dir };
                match self.ents[e].direction {
                    DIRECTION_NIL => V::Nil,
                    d => V::I(d),
                }
            }
            "move_card_add" => {
                let cards = ids(&args[0]);
                let dir = dirs(&args[1]);
                // A nil index (from `cs_move_card_add`) is passed on as it is.
                let index = args.get(2).cloned().unwrap_or(V::I(0));
                if !self.card_is_enabled(e, cards[0]) {
                    return V::B(false);
                }
                // `ActionCard[cards[0]].event_no`
                let ev = super::live::ac(&self.m, cards[0]).unwrap_or_else(|| panic!("undefined method `event_no' for nil:NilClass")).event_no;
                if MOVE_RULE_EVENT_CARD_NO.contains(&ev) {
                    return V::I(0);
                }
                if self.card_replace(e, &cards, true) {
                    for (i, &c) in cards.iter().enumerate() {
                        self.rotate_on_table(e, c, dir.get(i).copied().flatten(), Some(POINT_CHECK_MOVE));
                    }
                    self.ev(me, "move_card_add_succes_event", vec![index.clone(), V::I(cards[0])]);
                    self.drop_table_cards(e, &cards);
                    self.point_check(e, POINT_CHECK_MOVE, false);
                } else {
                    self.ev(me, "move_card_add_succes_event", vec![V::I(-1), V::I(0)]);
                }
                index
            }
            "move_card_remove" => {
                let cards = ids(&args[0]);
                let index = args.get(1).cloned().unwrap_or(V::I(0));
                if self.card_replace(e, &cards, false) {
                    self.point_check(e, POINT_CHECK_MOVE, false);
                    V::A(vec![index, V::I(cards[0])])
                } else {
                    V::A(vec![V::I(-1), V::I(0)])
                }
            }
            "battle_card_add" => {
                let cards = ids(&args[0]);
                let dir = dirs(&args[1]);
                let index = args.get(2).map(|v| v.i()).unwrap_or(0);
                if !self.card_is_enabled(e, cards[0]) {
                    return V::B(false);
                }
                // `ActionCard[cards[0]].event_no`
                let ev = super::live::ac(&self.m, cards[0]).unwrap_or_else(|| panic!("undefined method `event_no' for nil:NilClass")).event_no;
                if BATTLE_RULE_EVENT_CARD_NO.contains(&ev) {
                    return V::I(0);
                }
                if self.card_replace(e, &cards, true) {
                    for (i, &c) in cards.iter().enumerate() {
                        self.rotate_on_table(e, c, dir.get(i).copied().flatten(), Some(POINT_CHECK_BATTLE));
                    }
                    self.ev(me, "battle_card_add_succes_event", vec![V::I(index), V::I(cards[0])]);
                    self.drop_table_cards(e, &cards);
                    self.point_check(e, POINT_CHECK_BATTLE, false);
                } else {
                    self.ev(me, "battle_card_add_succes_event", vec![V::I(-1), V::I(0)]);
                }
                V::I(index)
            }
            "battle_card_remove" => {
                let cards = ids(&args[0]);
                let index = args.get(1).map(|v| v.i()).unwrap_or(0);
                if self.card_replace(e, &cards, false) {
                    self.point_check(e, POINT_CHECK_BATTLE, false);
                    V::A(vec![V::I(index), V::I(cards[0])])
                } else {
                    V::A(vec![V::I(-1), V::I(0)])
                }
            }
            "battle_card_rotate" => {
                let id = args[0].i();
                let d = dirs(&V::A(vec![arg(&args, 1)]))[0];
                self.rotate_on_table(e, id, d, Some(POINT_CHECK_BATTLE));
                V::Nil
            }
            "move_card_rotate" => {
                let id = args[0].i();
                let d = dirs(&V::A(vec![arg(&args, 1)]))[0];
                self.rotate_on_table(e, id, d, Some(POINT_CHECK_MOVE));
                V::Nil
            }
            "card_rotate" => {
                // A nil id or table (from `cs_card_rotate`) matches no card and no `when`.
                let opt = |v: V| match v {
                    V::Nil => None,
                    v => Some(v.i()),
                };
                let (id_v, table_v) = (arg(&args, 0), arg(&args, 1));
                let (id, table) = (opt(id_v.clone()), opt(table_v.clone()));
                let d = dirs(&V::A(vec![arg(&args, 3)]))[0];
                if id.is_some_and(|id| !self.card_is_enabled(e, id)) {
                    return V::B(false);
                }
                let id = id.unwrap_or(0);
                match table.unwrap_or(i64::MIN) {
                    TABLE_HAND => {
                        for c in self.ents[e].cards.clone() {
                            if self.cards[c].id == id {
                                self.cards[c].set_up(d);
                            }
                        }
                    }
                    TABLE_MOVE => {
                        self.ev(me, "move_card_rotate_action", vec![V::I(id), arg(&args, 3)]);
                    }
                    TABLE_BATTLE => {
                        let name = if self.ents[e].initiative { "attack_card_rotate_action" } else { "deffence_card_rotate_action" };
                        self.ev(me, name, vec![V::I(id), arg(&args, 3)]);
                    }
                    _ => {}
                }
                V::A(vec![table_v, arg(&args, 2), id_v, arg(&args, 3)])
            }
            "card_lock" => {
                let id = args[0].i();
                if !self.ents[e].locked_cards_id.contains(&id) {
                    self.ents[e].locked_cards_id.push(id);
                }
                V::I(id)
            }
            "clear_card_locks" => {
                let ret = !self.ents[e].locked_cards_id.is_empty();
                self.ents[e].locked_cards_id.clear();
                V::B(ret)
            }
            "move" => {
                let mut i = match &args[0] {
                    V::Nil => None,
                    v => Some(v.i()),
                };
                let (fs, fi) = (1 - e, self.ents[1 - e].current_chara_card_no);
                if self.chara_is_magnetic(e, self.ents[e].current_chara_card_no.idx()) || self.chara_is_magnetic(fs, fi.idx()) {
                    i = Some(0);
                }
                if self.ents[e].direction == DIRECTION_CHARA_CHANGE
                    && self.ents[e].hit_points.iter().filter(|&&v| v > 0).count() > 1
                {
                    self.ents[e].change_done = false;
                    self.ents[e].change_need = true;
                } else if self.ents[e].direction == DIRECTION_STAY {
                    self.ev(me, "healed_event", vec![V::I(1)]);
                }
                // A nil move point raises at `i.abs`, after the direction effects.
                let Some(i) = i else { panic!("undefined method `abs' for nil:NilClass") };
                let mp = i.abs().min(DISTANCE_MAX) * i.signum();
                let old = self.ents[e].distance;
                let en = &mut self.ents[e];
                en.distance += mp;
                if en.distance <= 0 {
                    en.distance = 1;
                } else if en.distance > DISTANCE_MAX {
                    en.distance = DISTANCE_MAX;
                }
                en.move_done = true;
                en.feat_battle_table_on_list.clear();
                en.move_point = old - en.distance;
                let fog = en.field_status[FIELD_FOG][1] == 0 && self.ents[1 - e].field_status[FIELD_FOG][1] == 0;
                let en = &self.ents[e];
                if fog || en.hiding_was_finished || self.ents[1 - e].hiding_was_finished {
                    V::I(en.distance)
                } else {
                    let d = en.distance;
                    if self.chara_hiding(e, en.current_chara_card_no.idx()) {
                        self.ev(me, "hide_move_action", vec![V::I(d)]);
                    }
                    V::I(0)
                }
            }
            "hide_move" => arg(&args, 0),
            "chara_change" => {
                let mut i = match arg(&args, 0) {
                    V::Nil => None,
                    v => Some(v.i()),
                };
                if self.ents[e].transformable {
                    self.ents[e].chara_change_force = true;
                }
                let cur = self.ents[e].current_chara_card_no.raw();
                if self.ents[e].chara_change_index.is_some() && i == Some(cur) {
                    i = self.ents[e].chara_change_index;
                }
                if self.ents[e].chara_change_force {
                    i = self.ents[e].chara_change_index;
                }
                if i.is_none() {
                    i = self.ents[e].hit_points.iter().position(|&v| v > 0).map(|p| p as i64);
                }
                if !self.ents[e].change_done {
                    // @chara_cards[nil] raises; a negative index counts from the end.
                    let Some(i) = i else { panic!("no implicit conversion from nil to integer") };
                    let len = self.charas[e].len();
                    if let Some(ix) = crate::db::live_avatar::ruby_index(len, i) {
                        if self.ents[e].hit_points[ix] > 0 {
                            if i != self.ents[e].current_chara_card_no.raw() || self.ents[e].transformable {
                                let cur = self.ents[e].current_chara_card_no;
                                self.chara_remove_event(e, cur.idx());
                                self.ents[e].current_chara_card_no = CurNo::new(i, len);
                                self.chara_init_event(e, ix);
                            }
                            self.ents[e].change_done = true;
                            self.ents[e].feat_battle_table_on_list.clear();
                        }
                    }
                }
                let en = &mut self.ents[e];
                en.chara_change_index = None;
                en.chara_change_force = false;
                en.is_transforming = false;
                en.table_cards_lock = false;
                en.monitoring = false;
                let cur = en.current_chara_card_no;
                V::A(vec![V::I(cur.raw()), V::I(self.charas[e][cur.idx()].row.id), self.ents[e].weapon_bonus_at(cur.raw())])
            }
            "init_done" => {
                self.ents[e].init_done = true;
                self.ents[e].feat_battle_table_on_list.clear();
                V::Nil
            }
            "move_done" => {
                self.ents[e].move_done = true;
                self.ents[e].feat_battle_table_on_list.clear();
                V::Nil
            }
            "attack_done" => {
                self.ents[e].attack_done = true;
                self.ents[e].feat_battle_table_on_list.clear();
                V::Nil
            }
            "deffence_done" => {
                self.ents[e].deffence_done = true;
                self.ents[e].feat_battle_table_on_list.clear();
                V::Nil
            }
            "change_done" => {
                self.ents[e].change_done = true;
                self.ents[e].feat_battle_table_on_list.clear();
                V::Nil
            }
            "move_card_add_succes" | "battle_card_add_succes" => V::A(vec![arg(&args, 0), arg(&args, 1)]),
            "damaged" => {
                let d = Num::of(&args[0]);
                let nh = arg(&args, 1).truthy();
                let sl = if args.len() > 2 { args[2].clone() } else { V::B(true) };
                self.damaged(e, d, nh, sl)
            }
            "determine_damage" => {
                self.ents[e].determined_damage = Num::of(&args[0]);
                args[0].clone()
            }
            "revive" => {
                let (idx, rhp) = (args[0].i() as usize, Num::of(&args[1]));
                if self.ents[e].hit_points[idx] < 1 {
                    self.ents[e].hit_points[idx] = rhp;
                }
                V::A(vec![args[0].clone(), args[1].clone()])
            }
            "constraint" | "set_damage_log" | "hide" | "set_turn" | "dice_roll" | "special_dealed"
            | "special_event_card_dealed" => arg(&args, 0),
            "party_damaged" => {
                let idx = args[0].i() as usize;
                let d = Num::of(&args[1]);
                let nh = arg(&args, 2).truthy();
                let sl = if args.len() > 3 { args[3].clone() } else { V::B(true) };
                let mut val = Num::I(0);
                if self.ents[e].hit_points[idx] > 0 {
                    if self.ents[e].hit_points[idx] - d < 1 {
                        val = self.ents[e].hit_points[idx];
                        self.ents[e].hit_points[idx] = Num::I(0);
                        let any = self.ents[e].hit_points.iter().any(|&v| v > 0);
                        if self.ents[e].current_chara_card_no.is(idx) && any {
                            self.ents[e].change_done = false;
                            self.ents[e].change_need = true;
                            let m = self.ents[e].cards_max + 1;
                            self.set_cards_max(e, m);
                        } else if any {
                            let m = self.ents[e].cards_max + 1;
                            self.set_cards_max(e, m);
                        } else {
                            self.ents[e].dead = true;
                        }
                    } else {
                        val = d;
                        self.ents[e].hit_points[idx] -= d;
                    }
                }
                if !nh {
                    self.ev(me, "determine_damage_event", vec![val.v()]);
                    if val > 0 {
                        self.ents[e].before_damage = val;
                        self.ents[e].damaged_times += 1;
                    }
                }
                V::A(vec![V::I(idx as i64), val.v(), V::B(nh), sl])
            }
            "healed" => {
                let d = Num::of(&args[0]);
                let sl = if args.len() > 1 { args[1].clone() } else { V::B(true) };
                let cur = self.ents[e].current_chara_card_no;
                if self.chara_is_dark(e, cur.idx()) {
                    return V::A(vec![V::I(0), sl]);
                }
                let en = &mut self.ents[e];
                let mut ret = d;
                if en.hit_points[cur.idx()] > 0 || en.transformable {
                    if en.hit_points[cur.idx()] + d > en.hit_points_max[cur.idx()] {
                        ret = en.hit_points_max[cur.idx()] - en.hit_points[cur.idx()];
                        en.hit_points[cur.idx()] = Num::I(en.hit_points_max[cur.idx()]);
                    } else {
                        en.hit_points[cur.idx()] += d;
                    }
                } else {
                    ret = Num::I(0);
                }
                V::A(vec![ret.v(), sl])
            }
            "hit_point_changed" => {
                let pt = Num::of(&args[0]);
                let sl = if args.len() > 1 { args[1].clone() } else { V::B(true) };
                let en = &mut self.ents[e];
                let max = en.current_hit_point_max();
                let set = if pt > max { Num::I(max) } else { pt };
                let cur = en.current_chara_card_no;
                en.hit_points[cur.idx()] = set;
                V::A(vec![set.v(), sl])
            }
            "party_healed" => {
                let idx = args[0].i() as usize;
                let d = Num::of(&args[1]);
                let sl = if args.len() > 2 { args[2].clone() } else { V::B(true) };
                if self.chara_is_dark(e, idx) {
                    return V::A(vec![V::I(idx as i64), V::I(0), sl]);
                }
                let en = &mut self.ents[e];
                let mut val = Num::I(0);
                if en.hit_points[idx] > 0 {
                    if en.hit_points[idx] + d > en.hit_points_max[idx] {
                        val = en.hit_points_max[idx] - en.hit_points[idx];
                        en.hit_points[idx] = Num::I(en.hit_points_max[idx]);
                    } else {
                        val = d;
                        en.hit_points[idx] += d;
                    }
                }
                V::A(vec![V::I(idx as i64), val.v(), sl])
            }
            "cured" => {
                let cur = self.ents[e].current_chara_card_no;
                self.chara_cure_status(e, cur.idx())
            }
            "sealed" => {
                let cur = self.ents[e].current_chara_card_no;
                self.chara_reset_feats(e, cur.idx());
                self.chara_off_feat_all(e, cur.idx())
            }
            "dealed" => {
                if let V::Card(c) = args[0] {
                    self.ents[e].cards.push(c);
                    // `card.dealed_event(self) if card`
                    if c != super::deck::NIL_CARD {
                        self.ev(Obj::Card(c as u16), "dealed_event", vec![V::Obj(me)]);
                    }
                }
                args[0].clone()
            }
            "use_action_card" => {
                let V::Card(ac) = args[0] else { panic!() };
                let id = self.cards[ac].id;
                let t = &mut self.ents[e].table;
                let bi = t.iter().position(|&a| self.cards[a].id == id);
                if let Some(bi) = bi {
                    t.remove(bi);
                }
                let mi = t.iter().position(|&a| self.cards[a].id == id);
                if let Some(mi) = mi {
                    t.remove(mi);
                }
                if bi.is_some() || mi.is_some() {
                    self.throw_card(ac);
                }
                V::I(id)
            }
            "discard" | "discard_table" => {
                let V::Card(ac) = args[0] else { panic!() };
                let id = self.cards[ac].id;
                let list = if f == "discard" { &mut self.ents[e].cards } else { &mut self.ents[e].table };
                match list.iter().position(|&a| self.cards[a].id == id) {
                    Some(i) => {
                        list.remove(i);
                        self.throw_card(ac);
                        V::I(id)
                    }
                    None => V::I(0),
                }
            }
            "point_update" | "point_rewrite" => (self.ents[e].tmp_power).v(),
            "grave_dealed" => {
                for c in args[0].cards() {
                    self.ev(me, "dealed_event", vec![V::Card(c)]);
                }
                args[0].clone()
            }
            "update_weapon" => V::A(vec![self.ents[e].weapon_bonuses(), self.ents[1 - e].unknown_weapon_bonuses()]),
            "update_card_value" => {
                let V::Card(c) = args[0] else { panic!() };
                let k = &self.cards[c];
                V::A(vec![V::I(k.id), V::I(k.u_value), V::I(k.b_value), V::B(arg(&args, 1).truthy())])
            }
            "battle_phase_init" => {
                for c in std::mem::take(&mut self.ents[e].table) {
                    self.throw_card(c);
                }
                let en = &mut self.ents[e];
                en.attack_done = false;
                en.deffence_done = false;
                en.bp_calc_unenabled = false;
                V::B(false)
            }
            "cards_max_update" => V::I(self.ents[e].cards_max),
            "duel_bonus" => {
                self.ents[e].reward_bonus += args[1].i();
                V::A(vec![args[0].clone(), args[1].clone()])
            }
            "duel_message" => V::A(vec![arg(&args, 0), arg(&args, 1)]),
            "special_message" => {
                let key = match arg(&args, 0) {
                    V::S(k) => k,
                    v => panic!("special_message {v:?}"),
                };
                let mut m = DUEL_CONSTANTS["SPECIAL_MESSAGE_SET"][&key].as_str().map(str::to_string);
                if let (Some(t), a) = (&m, arg(&args, 1)) {
                    if a != V::Nil {
                        let a = match a {
                            V::S(x) => x,
                            V::I(x) => x.to_string(),
                            v => panic!("special_message arg {v:?}"),
                        };
                        m = Some(t.replace("__DAMAGE__", &a));
                    }
                }
                m.map(V::S).unwrap_or(V::Nil)
            }
            "attribute_regist_message" => {
                let key = match arg(&args, 0) {
                    V::S(k) => k,
                    v => panic!("attribute_regist_message {v:?}"),
                };
                DUEL_CONSTANTS["ATTRIBUTE_REGIST_MESSAGE_SET"][&key].as_str().map(|x| V::S(x.to_string())).unwrap_or(V::Nil)
            }
            "alter_mp" | "mp_evaluation" | "set_initiative" => V::Nil,
            "bp_calc" => {
                let ap = self.attack_point(e);
                let p = if self.ents[e].bp_calc_range_free {
                    let s = self.battle_point_calc(e, SWD, ap);
                    let a = self.battle_point_calc(e, ARW, ap);
                    if a > s {
                        a
                    } else {
                        s
                    }
                } else {
                    let t = self.ents[e].attack_type();
                    self.battle_point_calc(e, t, ap)
                };
                self.ents[e].tmp_power = Num::I(p);
                V::I(p)
            }
            "dp_calc" => {
                let dp = self.deffence_point(e);
                let p = self.battle_point_calc(e, DEF, dp);
                self.ents[e].tmp_power = Num::I(p);
                V::I(p)
            }
            "mp_calc" => {
                let p = self.get_move_table_point(e);
                self.ents[e].tmp_power = Num::I(p);
                V::I(p)
            }
            "move_phase_init" => {
                for c in std::mem::take(&mut self.ents[e].table) {
                    self.throw_card(c);
                }
                let en = &mut self.ents[e];
                en.init_done = false;
                en.move_done = false;
                en.direction = DIRECTION_PEND;
                V::I(DIRECTION_PEND)
            }
            "trap_action" => V::A(vec![arg(&args, 0), arg(&args, 1)]),
            "trap_update" => V::A(vec![arg(&args, 0), arg(&args, 1), arg(&args, 2), arg(&args, 3)]),
            "dice_attribute_regist" => {
                let cur = self.ents[e].current_chara_card_no;
                self.chara_regist_dice_attribute(e, cur.idx())
            }
            "set_field_status" => {
                let k = args[0].i() as usize;
                self.ents[e].field_status[k] = [args[1].i(), args[2].i()];
                V::A(vec![args[0].clone(), args[1].clone(), args[2].clone()])
            }
            _ => panic!("Entrant#{f} is not ported yet"),
        }
    }

    /// Ruby's `table_point_check`.
    pub fn table_point_check(&mut self, e: usize, t: i64) -> i64 {
        let mut ret = 0;
        for c in self.ents[e].table.clone() {
            let v = self.cards[c].battle_point(t);
            if v > 0 {
                ret += v;
            }
        }
        ret
    }

    /// `on_card_by_type`.
    pub fn on_card_by_type(&mut self, e: usize, feat_no: i64, t: i64) {
        for (counter, c) in self.ents[e].table.clone().into_iter().enumerate() {
            if self.cards[c].battle_point(t) > 0 {
                self.ents[e].feat_on_list_or(feat_no, 1 << counter);
            }
        }
    }

    #[allow(dead_code)]
    fn spc_types() -> [i64; 5] {
        [SWD, ARW, SPC, DEF, MOVE]
    }
}
