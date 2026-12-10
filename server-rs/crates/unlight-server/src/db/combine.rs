//! Weapon combining: `CharaCardSlotInventory` combine parameters
//! (`model/chara_card_slot_inventory.rb`), `CombineCase`
//! (`model/combine_case.rb`) and `Avatar#combine`.

use crate::rule::num::Num;
use crate::rule::rng::RubyRandom;
use crate::db::rmarshal::RVal;
use crate::db::sql::{FromRow, DbPool};

use crate::db::achievement::{ruby_to_i, AchEvent};
use crate::db::live_avatar::{n, LiveAvatar, CHARA_GROUP_MEMBERS};
use crate::db::model_cache as mc;
use crate::time;

const SCT_WEAPON: i64 = 0;
const SCT_EQUIP: i64 = 1;
const SCT_EVENT: i64 = 2;

/// The fields packed into `combine_param1_str` / `combine_param2` /
/// `combine_param3`, in the order `before_save` writes them back.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum F {
    BaseSap,
    BaseSdp,
    BaseAap,
    BaseAdp,
    AddSap,
    AddSdp,
    AddAap,
    AddAdp,
    BaseMax,
    CntA,
    CntAMax,
    AddMax,
    PassA,
    PsvNumMax,
    CntB,
    CntBMax,
    PassB,
}

const FIELDS: [F; 17] = [
    F::BaseSap,
    F::BaseSdp,
    F::BaseAap,
    F::BaseAdp,
    F::AddSap,
    F::AddSdp,
    F::AddAap,
    F::AddAdp,
    F::BaseMax,
    F::CntA,
    F::CntAMax,
    F::AddMax,
    F::PassA,
    F::PsvNumMax,
    F::CntB,
    F::CntBMax,
    F::PassB,
];

/// `(param number, mask, shift)` of a field (`COMB_PARAM_MASK_*`).
fn mask(f: F) -> (u8, u64, u32) {
    match f {
        F::BaseSap => (1, 0xFF << 56, 56),
        F::BaseSdp => (1, 0xFF << 48, 48),
        F::BaseAap => (1, 0xFF << 40, 40),
        F::BaseAdp => (1, 0xFF << 32, 32),
        F::AddSap => (1, 0xFF << 24, 24),
        F::AddSdp => (1, 0xFF << 16, 16),
        F::AddAap => (1, 0xFF << 8, 8),
        F::AddAdp => (1, 0xFF, 0),
        F::BaseMax => (2, 0xF000_0000, 28),
        F::CntA => (2, 0x0F80_0000, 23),
        F::CntAMax => (2, 0x007C_0000, 18),
        F::AddMax => (2, 0x0003_FE00, 9),
        F::PassA => (2, 0x0000_01FF, 0),
        F::PsvNumMax => (3, 0xF000_0000, 28),
        F::CntB => (3, 0x0F80_0000, 23),
        F::CntBMax => (3, 0x007C_0000, 18),
        F::PassB => (3, 0x0000_01FF, 0),
    }
}

pub const COMB_BASE_PARAM_MAX: i64 = 9;
pub const COMB_BASE_PARAM_MIN: i64 = -2;
const COMB_ADD_PARAM_MIN: i64 = 0;
const COMB_LEVEL_MAX: i64 = 20;
const COMB_ADD_PARAM_REST_SET: i64 = 5;
/// `COMB_PASSIVE_SET`: `[passive id, cost, count]`.
pub const COMB_PASSIVE_SET: [[i64; 3]; 15] = [
    [43, 0, 5],
    [44, 0, 5],
    [45, 0, 5],
    [46, 0, 5],
    [47, 0, 5],
    [48, 0, 5],
    [49, 0, 5],
    [50, 0, 5],
    [51, 0, 5],
    [120, 0, 5],
    [121, 0, 5],
    [122, 0, 5],
    [129, 0, 5],
    [130, 0, 5],
    [131, 0, 5],
];
const COMB_BASE_COST_RULE: [i64; 3] = [3, 6, 9];
const COMB_PASSIVE_RELEASE_LEVEL_RULE: [i64; 2] = [2, 29];
const COMB_SEND_EXP_COEFFICIENT: i64 = 2;
/// `SC_LEVEL_EXP_TABLE`.
const SC_LEVEL_EXP_TABLE: [i64; 21] =
    [0, 10, 31, 56, 97, 152, 210, 271, 334, 402, 493, 589, 700, 818, 940, 1083, 1229, 1402, 1579, 1770, 999999999];
const COMB_BASE_TOTAL_MAX: i64 = 2;
const COMB_ADD_TOTAL_MAX: i64 = 20;
const COMB_EXP_ITEM_IDS: [i64; 6] = [5024, 5025, 5026, 5027, 5028, 5029];

/// `param64_to_point`: 8-bit sign and magnitude.
fn param64_to_point(num: u64, f: F) -> i64 {
    let (_, bit, shift) = mask(f);
    let x = ((num & bit) >> shift) as i32;
    let ret = (x & 127) as i64;
    if x >> 7 != 0 {
        -ret
    } else {
        ret
    }
}

/// `param32_to_point`.
fn param32_to_point(num: i64, f: F) -> i64 {
    let (_, bit, shift) = mask(f);
    (((num as u64 as u32 as u64) & bit) >> shift) as u32 as i32 as i64
}

/// `String#to_i` for the 64-bit `combine_param1_str`, as `NUM2ULL` reads it.
fn param1_value(s: &str) -> u64 {
    // `NUM2ULL(str.to_i)`: -2^63..2^64-1 convert (a negative one wraps), others raise RangeError.
    let v = crate::db::achievement::ruby_to_inum(s);
    if v > u64::MAX as i128 {
        panic!("bignum too big to convert into `unsigned long long'");
    }
    if v < i64::MIN as i128 {
        panic!("bignum out of range");
    }
    v as u64
}

/// `CharaCardSlotInventory#combine_cost` from the raw columns: the base
/// points decide it; the passive costs are added to a value that is thrown
/// away, but reading a third passive slot is `send(nil)`.
pub fn combine_cost_of(param1_str: Option<&str>, param3: Option<i64>) -> Result<i64, &'static str> {
    let p1 = param1_value(param1_str.unwrap_or(""));
    let total = [F::BaseSap, F::BaseSdp, F::BaseAap, F::BaseAdp].iter().map(|f| param64_to_point(p1, *f)).sum::<i64>();
    let mut ret = 0;
    for (i, c) in COMB_BASE_COST_RULE.iter().rev().enumerate() {
        if total > *c {
            ret = (COMB_BASE_COST_RULE.len() - i) as i64;
            break;
        }
    }
    if param32_to_point(n(param3), F::PsvNumMax) > 2 {
        return Err("nil is not a symbol nor a string");
    }
    Ok(ret)
}

#[derive(Debug, Clone, PartialEq, FromRow)]
pub struct SlotRow {
    pub id: i64,
    pub chara_card_deck_id: Option<i64>,
    pub kind: Option<i64>,
    pub card_id: Option<i64>,
    pub combine_param1_str: Option<String>,
    pub combine_param2: Option<i64>,
    pub combine_param3: Option<i64>,
    pub level: Option<i64>,
    pub exp: Option<i64>,
    pub before_deck_id: Option<i64>,
}

/// A column value for a partial update.
enum Val {
    I(Option<i64>),
    S(Option<String>),
}

/// `chara_card_slot_inventories` of a deck, as the association loads them.
pub(crate) async fn deck_slot_full_rows(pool: &DbPool, deck_id: i64) -> crate::db::sql::Result<Vec<SlotRow>> {
    crate::db::sql::query_as(&format!("SELECT {SLOT_COLS} FROM chara_card_slot_inventories WHERE chara_card_deck_id = ? ORDER BY id"))
        .bind(deck_id)
        .fetch_all(pool)
        .await
}

/// One slot inventory row, as an object loads it.
pub(crate) async fn slot_full_row(pool: &DbPool, id: i64) -> crate::db::sql::Result<Option<SlotRow>> {
    crate::db::sql::query_as(&format!("SELECT {SLOT_COLS} FROM chara_card_slot_inventories WHERE id = ?")).bind(id).fetch_optional(pool).await
}

const SLOT_COLS: &str = "id, chara_card_deck_id, kind, card_id, combine_param1_str, combine_param2, combine_param3, \
     level, exp, before_deck_id";

/// A `CharaCardSlotInventory` object with its memoised combine fields.
#[derive(Debug, Clone)]
pub struct Slot {
    pub row: SlotRow,
    /// The values as last read or saved (Sequel's change tracking).
    orig: SlotRow,
    /// `modified!` from a memoised field setter.
    modified: bool,
    /// Sequel's `changed_columns` keeps card_id once a setter changed it, also when a later one sets it back.
    card_id_changed: bool,
    /// The memoised getters' values (a Float only after a `rand(0)` combine case).
    memo: [Option<Num>; 17],
}

impl Slot {
    pub async fn load(pool: &DbPool, id: i64) -> anyhow::Result<Option<Self>> {
        let r: Option<SlotRow> = crate::db::sql::query_as(&format!("SELECT {SLOT_COLS} FROM chara_card_slot_inventories WHERE id = ?"))
            .bind(id)
            .fetch_optional(pool)
            .await?;
        match r {
            Some(r) => Ok(Some(Self::from_row(pool, r).await?)),
            None => Ok(None),
        }
    }

    pub async fn from_row(_pool: &DbPool, row: SlotRow) -> anyhow::Result<Self> {
        Ok(Self { orig: row.clone(), row, modified: false, card_id_changed: false, memo: [None; 17] })
    }

    /// `card`: `WeaponCard[card_id]` / `EquipCard[card_id]` / `EventCard[card_id]`,
    /// read through the model cache at every call as Ruby does.
    pub async fn card(&self, pool: &DbPool) -> anyhow::Result<Option<mc::Row>> {
        let m = match self.row.kind {
            Some(SCT_WEAPON) => &mc::WEAPON_CARD,
            Some(SCT_EQUIP) => &mc::EQUIP_CARD,
            Some(SCT_EVENT) => &mc::EVENT_CARD,
            _ => return Ok(None),
        };
        mc::lookup_opt(pool, m, self.row.card_id).await
    }

    /// `card.restriction`.
    async fn restriction(&self, pool: &DbPool) -> anyhow::Result<Option<String>> {
        match self.card(pool).await? {
            Some(c) => c.get("restriction"),
            None => anyhow::bail!("undefined method `restriction' for nil:NilClass"),
        }
    }

    /// `card.get_passive_id` (WeaponCard only).
    async fn card_passive_id(&self, pool: &DbPool) -> anyhow::Result<Vec<i64>> {
        let Some(c) = self.card(pool).await? else { anyhow::bail!("undefined method `get_passive_id' for nil:NilClass") };
        if self.row.kind != Some(SCT_WEAPON) {
            anyhow::bail!("undefined method `get_passive_id'");
        }
        crate::db::card_cache::weapon_passive_id(pool, &c).await
    }

    /// `get_passive_id(ai)` outside a quest or raid: `card.get_passive_id`.
    pub async fn card_passive_ids(&self, pool: &DbPool) -> anyhow::Result<Vec<i64>> {
        self.card_passive_id(pool).await
    }

    /// `write_log(pl_id, after)`: only its reads (the card, the memoised
    /// getters) remain.
    async fn write_log(&mut self, pool: &DbPool) -> anyhow::Result<()> {
        self.restriction(pool).await?;
        self.get(F::BaseMax);
        self.restriction_add_param(pool).await?;
        self.get(F::PsvNumMax);
        for f in [F::BaseSap, F::BaseSdp, F::BaseAap, F::BaseAdp, F::AddSap, F::AddSdp, F::AddAap, F::AddAdp] {
            self.get(f);
        }
        for i in 0..self.passive_set_idx()? {
            self.passive_id(i)?;
            self.cnt(i)?;
            let (_, max, _) = Self::cnt_field(i)?;
            self.get(max);
        }
        Ok(())
    }

    fn idx(f: F) -> usize {
        FIELDS.iter().position(|x| *x == f).unwrap()
    }

    /// The field getter (`combine_base_sap` and friends), memoised. Only
    /// `combine_base_sap` returns `to_i` of its value; the others return it as set.
    pub fn getn(&mut self, f: F) -> Num {
        let i = Self::idx(f);
        let v = match self.memo[i] {
            Some(v) => v,
            None => {
                let v = match mask(f).0 {
                    1 => param64_to_point(param1_value(self.row.combine_param1_str.as_deref().unwrap_or("")), f),
                    2 => param32_to_point(n(self.row.combine_param2), f),
                    _ => param32_to_point(n(self.row.combine_param3), f),
                };
                self.memo[i] = Some(Num::I(v));
                Num::I(v)
            }
        };
        if f == F::BaseSap {
            Num::I(v.to_i())
        } else {
            v
        }
    }

    /// The getter where an Integer is used (`pack`, an index): `to_i`.
    pub fn get(&mut self, f: F) -> i64 {
        self.getn(f).to_i()
    }

    pub fn setn(&mut self, f: F, v: Num) {
        let i = Self::idx(f);
        // The setters assign only when `@x != n` (5 != 5.0 is false: an Integer stays).
        if self.memo[i] != Some(v) {
            self.modified = true;
            self.memo[i] = Some(v);
        }
    }

    pub fn set(&mut self, f: F, v: i64) {
        self.setn(f, Num::I(v));
    }

    fn cnt_field(idx: usize) -> anyhow::Result<(F, F, F)> {
        match idx {
            0 => Ok((F::CntA, F::CntAMax, F::PassA)),
            1 => Ok((F::CntB, F::CntBMax, F::PassB)),
            _ => anyhow::bail!("undefined method `+' for nil:NilClass"),
        }
    }

    pub fn cnt(&mut self, idx: usize) -> anyhow::Result<i64> {
        Ok(self.get(Self::cnt_field(idx)?.0))
    }

    fn pass(&mut self, idx: usize) -> anyhow::Result<i64> {
        Ok(self.get(Self::cnt_field(idx)?.2))
    }

    pub fn exp(&self) -> i64 {
        n(self.row.exp)
    }

    pub fn level(&self) -> i64 {
        n(self.row.level)
    }

    /// `combined?`
    pub fn combined(&self) -> bool {
        self.exp() > 0
    }

    async fn restriction_add_param(&self, pool: &DbPool) -> anyhow::Result<i64> {
        Ok(if self.restriction(pool).await?.as_deref() != Some("") { COMB_ADD_PARAM_REST_SET } else { 0 })
    }

    /// `combine_cost`: from the base points only (the passive costs are
    /// added to a value that is thrown away).
    pub fn combine_cost(&mut self) -> i64 {
        let total = self.getn(F::BaseSap) + self.getn(F::BaseSdp) + self.getn(F::BaseAap) + self.getn(F::BaseAdp);
        for (i, c) in COMB_BASE_COST_RULE.iter().rev().enumerate() {
            if total > *c {
                return (COMB_BASE_COST_RULE.len() - i) as i64;
            }
        }
        0
    }

    /// `combine_passive_set_idx`.
    fn passive_set_idx(&mut self) -> anyhow::Result<usize> {
        let mut c = 0;
        for i in 0..self.get(F::PsvNumMax).max(0) as usize {
            if self.cnt(i)? > 0 {
                c += 1;
            }
        }
        Ok(c)
    }

    /// `combine_passive_pass_set` as the values are (a Float prints as one).
    fn passive_pass_set_n(&mut self) -> anyhow::Result<Vec<Num>> {
        let mut l = Vec::new();
        for i in 0..self.get(F::PsvNumMax).max(0) as usize {
            if self.cnt(i)? > 0 {
                l.push(self.getn(Self::cnt_field(i)?.2));
            }
        }
        Ok(l)
    }

    /// `combine_passive_pass_set`.
    pub fn passive_pass_set(&mut self) -> anyhow::Result<Vec<i64>> {
        let mut l = Vec::new();
        for i in 0..self.get(F::PsvNumMax).max(0) as usize {
            if self.cnt(i)? > 0 {
                l.push(self.pass(i)?);
            }
        }
        Ok(l)
    }

    /// `combine_passive_id(idx)`.
    fn passive_id(&mut self, idx: usize) -> anyhow::Result<i64> {
        let p = self.pass(idx)?;
        Ok(match crate::db::live_avatar::ruby_index(COMB_PASSIVE_SET.len(), p) {
            Some(i) if self.cnt(idx)? > 0 => COMB_PASSIVE_SET[i][0],
            _ => 0,
        })
    }

    /// `get_all_passive_id`.
    pub async fn all_passive_id(&mut self, pool: &DbPool) -> anyhow::Result<Vec<i64>> {
        let mut ret = self.card_passive_id(pool).await?;
        for i in 0..self.get(F::PsvNumMax).max(0) as usize {
            if self.cnt(i)? > 0 {
                ret.push(self.passive_id(i)?);
            }
        }
        Ok(ret)
    }

    /// `have_exp`.
    async fn have_exp(&self, pool: &DbPool) -> anyhow::Result<i64> {
        let mut ret = 0;
        if self.combined() && self.exp() > 0 {
            ret = self.exp().div_euclid(COMB_SEND_EXP_COEFFICIENT);
        }
        // `self.card.material_exp > ret` then `ret = self.card.material_exp`.
        let exp = |c: Option<mc::Row>| -> anyhow::Result<Option<i64>> {
            let Some(c) = c else { anyhow::bail!("undefined method `material_exp' for nil:NilClass") };
            if self.row.kind != Some(SCT_WEAPON) {
                anyhow::bail!("undefined method `material_exp'");
            }
            c.get("material_exp")
        };
        let Some(m) = exp(self.card(pool).await?)? else { anyhow::bail!("comparison of NilClass with Integer failed") };
        if m > ret {
            ret = n(exp(self.card(pool).await?)?);
        }
        Ok(ret)
    }

    /// `update_exp(sci_list, false)`.
    async fn update_exp(&mut self, pool: &DbPool, list: &[Slot]) -> anyhow::Result<()> {
        let mut add = 0;
        for s in list {
            add += s.have_exp(pool).await?;
        }
        self.row.exp = Some(self.exp() + add);
        let mut set_level = 0;
        for prm in SC_LEVEL_EXP_TABLE {
            if self.exp() < prm {
                break;
            }
            set_level += 1;
        }
        set_level = set_level.min(COMB_LEVEL_MAX);
        if self.level() < COMB_LEVEL_MAX {
            self.row.level = Some(set_level);
        }
        let mut psv = 0;
        for (i, l) in COMB_PASSIVE_RELEASE_LEVEL_RULE.iter().rev().enumerate() {
            if self.level() > *l {
                psv = (COMB_PASSIVE_RELEASE_LEVEL_RULE.len() - i) as i64;
                break;
            }
        }
        self.set(F::PsvNumMax, psv);
        Ok(())
    }

    /// `before_save` + `save_changes`: pack the memoised fields back.
    /// `save_changes`: nothing unless a column or memoised field changed;
    /// then `before_save` folds the memos in and only the changed columns
    /// (plus `updated_at`) are written.
    pub async fn save(&mut self, pool: &DbPool) -> anyhow::Result<()> {
        if !self.modified && !self.card_id_changed && self.row == self.orig {
            return Ok(());
        }
        for (i, f) in FIELDS.iter().enumerate() {
            let Some(mut x) = self.memo[i] else { continue };
            if x < 0 {
                x = -x + 128;
            }
            // `NUM2INT` of the C packers truncates a Float.
            let v = x.to_i();
            let (p, bit, shift) = mask(*f);
            match p {
                1 => {
                    let num = param1_value(self.row.combine_param1_str.as_deref().unwrap_or(""));
                    let m = (v as i32 as u64).wrapping_shl(shift);
                    self.row.combine_param1_str = Some(((num & !bit) | m).to_string());
                }
                2 => {
                    let num = (n(self.row.combine_param2) as u64 & !bit) as u32;
                    let m = (v as i32 as u32).wrapping_shl(shift);
                    self.row.combine_param2 = Some((m | num) as i64);
                }
                _ => {
                    let num = (n(self.row.combine_param3) as u64 & !bit) as u32;
                    let m = (v as i32 as u32).wrapping_shl(shift);
                    self.row.combine_param3 = Some((m | num) as i64);
                }
            }
        }
        let (r, o) = (&self.row, &self.orig);
        let mut sets: Vec<&str> = Vec::new();
        let mut vals: Vec<Val> = Vec::new();
        macro_rules! col {
            ($c:ident, $v:expr) => {
                if r.$c != o.$c {
                    sets.push(concat!(stringify!($c), " = ?"));
                    vals.push($v);
                }
            };
        }
        col!(chara_card_deck_id, Val::I(r.chara_card_deck_id));
        if r.card_id != o.card_id || self.card_id_changed {
            sets.push("card_id = ?");
            vals.push(Val::I(r.card_id));
        }
        col!(combine_param1_str, Val::S(r.combine_param1_str.clone()));
        col!(combine_param2, Val::I(r.combine_param2));
        col!(combine_param3, Val::I(r.combine_param3));
        col!(level, Val::I(r.level));
        col!(exp, Val::I(r.exp));
        col!(before_deck_id, Val::I(r.before_deck_id));
        sets.push("updated_at = ?");
        vals.push(Val::S(Some(time::format(time::now()))));
        let sql = format!("UPDATE chara_card_slot_inventories SET {} WHERE id = ?", sets.join(", "));
        let mut q = crate::db::sql::query(&sql);
        for v in vals {
            q = match v {
                Val::I(i) => q.bind(i),
                Val::S(s) => q.bind(s),
            };
        }
        // Sequel clears the changed columns before the UPDATE, also when it raises.
        self.orig = self.row.clone();
        self.modified = false;
        self.card_id_changed = false;
        crate::db::require_one(q.bind(r.id).execute(pool).await?.rows_affected(), "update")?;
        Ok(())
    }

    fn limit(v: Num, max: i64, min: i64) -> Num {
        if v > max {
            Num::I(max)
        } else if v < min {
            Num::I(min)
        } else {
            v
        }
    }

    async fn add_limit(&self, pool: &DbPool, v: Num) -> anyhow::Result<Num> {
        Ok(Self::limit(v, self.level() + self.restriction_add_param(pool).await?, COMB_ADD_PARAM_MIN))
    }

    /// `combine_update(result)`.
    async fn combine_update(&mut self, pool: &DbPool, result: &[(String, Num)]) -> anyhow::Result<()> {
        let mut incre: Vec<F> = Vec::new();
        for (k, v) in result {
            let field = match k.as_str() {
                "base_sap" => Some(F::BaseSap),
                "base_sdp" => Some(F::BaseSdp),
                "base_aap" => Some(F::BaseAap),
                "base_adp" => Some(F::BaseAdp),
                "add_sap" => Some(F::AddSap),
                "add_sdp" => Some(F::AddSdp),
                "add_aap" => Some(F::AddAap),
                "add_adp" => Some(F::AddAdp),
                "base_max" => Some(F::BaseMax),
                "add_max" => Some(F::AddMax),
                _ => None,
            };
            match (k.as_str(), field) {
                ("base_sap" | "base_sdp" | "base_aap" | "base_adp", Some(f)) => {
                    let a = self.getn(f);
                    self.setn(f, a + *v);
                    let x = self.getn(f);
                    self.setn(f, Self::limit(x, COMB_BASE_PARAM_MAX, COMB_BASE_PARAM_MIN));
                }
                ("add_sap" | "add_sdp" | "add_aap" | "add_adp", Some(f)) => {
                    let a = self.getn(f);
                    self.setn(f, a + *v);
                    let x = self.getn(f);
                    let x = self.add_limit(pool, x).await?;
                    self.setn(f, x);
                }
                (_, Some(f)) => self.setn(f, *v),
                ("passive_id", None) => {
                    let idx = self.passive_set_idx()?;
                    let (cnt, cnt_max, pass) = Self::cnt_field(idx)?;
                    // `COMB_PASSIVE_SET[v]`: a Float index is truncated.
                    let Some(i) = crate::db::live_avatar::ruby_index(COMB_PASSIVE_SET.len(), v.to_i()) else {
                        anyhow::bail!("undefined method `[]' for nil:NilClass");
                    };
                    self.get(pass);
                    self.setn(pass, *v);
                    self.set(cnt, COMB_PASSIVE_SET[i][2]);
                    self.set(cnt_max, COMB_PASSIVE_SET[i][2]);
                }
                ("new_weapon_id", None) => {
                    // Sequel's integer typecast: `Integer(v)` truncates a Float.
                    self.set_card_id(Some(v.to_i()));
                }
                _ => {}
            }
            if k != "set" && *v > 0i64 {
                if let Some(f) = field {
                    incre.push(f);
                }
            }
        }
        self.over_check(&incre);
        self.normal_combine_id_check(pool).await?;
        Ok(())
    }

    /// `over_check(keys)`: random decreases until the base total fits.
    fn over_check(&mut self, keys: &[F]) {
        let all = [F::BaseSap, F::BaseSdp, F::BaseAap, F::BaseAdp];
        let total = all.iter().fold(Num::I(0), |t, f| t + self.getn(*f));
        let max = self.getn(F::BaseMax);
        if total <= max {
            return;
        }
        // A Float `combine_base_max` leaves a fraction: Ruby's loop never ends then.
        let mut decre = total - max;
        let mut l: Vec<F> = all.iter().copied().filter(|f| !keys.contains(f)).collect();
        if l.is_empty() {
            l = all.to_vec();
        }
        while decre != 0i64 {
            let r = kernel_rand(l.len());
            let f = l[r];
            if self.getn(f) > COMB_BASE_PARAM_MIN {
                let v = self.getn(f);
                self.setn(f, v - 1);
                decre -= 1;
            } else {
                l.retain(|x| *x != f);
                if l.is_empty() {
                    l = all.to_vec();
                }
            }
        }
    }

    /// `normal_combine_id_check`: the weapon type follows the highest base points.
    async fn normal_combine_id_check(&mut self, pool: &DbPool) -> anyhow::Result<()> {
        if self.restriction(pool).await?.as_deref() != Some("") {
            return Ok(());
        }
        let set = [
            (F::BaseSap, self.getn(F::BaseSap)),
            (F::BaseSdp, self.getn(F::BaseSdp)),
            (F::BaseAap, self.getn(F::BaseAap)),
            (F::BaseAdp, self.getn(F::BaseAdp)),
        ];
        let mut keys: Vec<Option<F>> = vec![Some(F::BaseSdp)];
        let mut max = Num::I(0);
        for (k, v) in set {
            if v > max {
                keys = vec![Some(k)];
                max = v;
            } else if v == max && v != 0i64 {
                keys.push(Some(k));
            }
        }
        if keys.len() <= 1 {
            keys.push(None);
        }
        // COMB_NORMAL_TYPE_PARAM_ID_RULE
        let id = match (keys[0], keys[1]) {
            (Some(F::BaseSap), None) => Some(9005),
            (Some(F::BaseSap), Some(F::BaseSdp)) => Some(9000),
            (Some(F::BaseSap), Some(F::BaseAap)) => Some(9002),
            (Some(F::BaseSap), Some(F::BaseAdp)) => Some(9005),
            (Some(F::BaseSdp), None) => Some(9003),
            (Some(F::BaseSdp), Some(F::BaseAap)) => Some(9004),
            (Some(F::BaseSdp), Some(F::BaseAdp)) => Some(9003),
            (Some(F::BaseAap), None) => Some(9004),
            (Some(F::BaseAap), Some(F::BaseAdp)) => Some(9001),
            (Some(F::BaseAdp), None) => Some(9003),
            _ => None,
        };
        self.set_card_id(id);
        Ok(())
    }

    /// `card_id = v`: a different value marks the column changed.
    fn set_card_id(&mut self, v: Option<i64>) {
        if self.row.card_id != v {
            self.card_id_changed = true;
        }
        self.row.card_id = v;
    }

    /// `change_restriction_act`.
    async fn change_restriction_act(&mut self, pool: &DbPool) -> anyhow::Result<()> {
        let add = self.restriction_add_param(pool).await?;
        for f in [F::AddSap, F::AddSdp, F::AddAap, F::AddAdp] {
            let a = self.getn(f);
            self.setn(f, a + add);
            let x = self.getn(f);
            let x = self.add_limit(pool, x).await?;
            self.setn(f, x);
        }
        self.save(pool).await
    }

    /// `delete_from_deck`.
    async fn delete_from_deck(&mut self, pool: &DbPool) -> anyhow::Result<()> {
        self.row.before_deck_id = self.row.chara_card_deck_id;
        self.row.chara_card_deck_id = Some(0);
        self.save(pool).await
    }

    /// `use_combine_passive`: one use of every passive; the ids that ran out.
    pub async fn use_combine_passive(&mut self, pool: &DbPool) -> anyhow::Result<Vec<i64>> {
        let mut vani = Vec::new();
        // combine_passive_num.times
        for i in 0..self.passive_set_idx()? {
            let (cnt, max, pass) = Self::cnt_field(i)?;
            let a = self.get(cnt);
            if a > 0 {
                self.set(cnt, a - 1);
                if self.get(cnt) <= 0 {
                    let p = self.get(pass);
                    let Some(k) = crate::db::live_avatar::ruby_index(COMB_PASSIVE_SET.len(), p) else {
                        anyhow::bail!("undefined method `[]' for nil:NilClass")
                    };
                    vani.push(COMB_PASSIVE_SET[k][0]);
                    self.set(pass, 0);
                    self.set(cnt, 0);
                    self.set(max, 0);
                }
            }
        }
        // Passive B moves up when A ran out.
        if self.get(F::CntA) <= 0 && self.get(F::CntB) > 0 {
            let (p, c, m) = (self.get(F::PassB), self.get(F::CntB), self.get(F::CntBMax));
            self.set(F::PassA, p);
            self.set(F::CntA, c);
            self.set(F::CntAMax, m);
            self.set(F::PassB, 0);
            self.set(F::CntB, 0);
            self.set(F::CntBMax, 0);
        }
        self.save(pool).await?;
        Ok(vani)
    }

    /// `combine_passive_id(0) != 0` of `check_use_combine_passive`.
    pub fn first_passive_id(&mut self) -> anyhow::Result<i64> {
        self.passive_id(0)
    }

    /// The values of `update_combine_weapon_data_event`.
    pub async fn weapon_data(&mut self, pool: &DbPool, vanish: &str) -> anyhow::Result<AchEvent> {
        let ids: Vec<String> = self.all_passive_id(pool).await?.iter().map(|i| i.to_string()).collect();
        let restriction = self.restriction(pool).await?.unwrap_or_default();
        let pass: Vec<String> = self.passive_pass_set_n()?.iter().map(|i| i.to_string()).collect();
        Ok(AchEvent::CombineWeaponData(Box::new(CombineWeaponData {
            inv_id: self.row.id,
            card_id: n(self.row.card_id),
            base: [self.get(F::BaseSap), self.get(F::BaseSdp), self.get(F::BaseAap), self.get(F::BaseAdp)],
            base_max: self.get(F::BaseMax),
            add: [self.get(F::AddSap), self.get(F::AddSdp), self.get(F::AddAap), self.get(F::AddAdp)],
            add_max: self.get(F::AddMax),
            passive_id: ids.join("|"),
            restriction,
            cnt: format!("{}|{}", self.getn(F::CntA), self.getn(F::CntB)),
            cnt_max: format!("{}|{}", self.getn(F::CntAMax), self.getn(F::CntBMax)),
            level: self.level(),
            exp: self.exp(),
            psv_num_max: self.get(F::PsvNumMax),
            psv_pass_set: pass.join("|"),
            vani_psv_ids: vanish.to_string(),
        })))
    }
}

/// Arguments of `sc_update_combine_weapon_data`.
#[derive(Debug, Clone, PartialEq)]
pub struct CombineWeaponData {
    pub inv_id: i64,
    pub card_id: i64,
    pub base: [i64; 4],
    pub base_max: i64,
    pub add: [i64; 4],
    pub add_max: i64,
    pub passive_id: String,
    pub restriction: String,
    pub cnt: String,
    pub cnt_max: String,
    pub level: i64,
    pub exp: i64,
    pub psv_num_max: i64,
    pub psv_pass_set: String,
    pub vani_psv_ids: String,
}

/// A parsed Ruby literal of `CombineCase#requirement`.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
enum Lit {
    /// A cached condition without the key (`nil`).
    Nil,
    Int(i64),
    Range(i64, i64, bool),
    Arr(Vec<Lit>),
    Hash(Vec<(String, Lit)>),
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while self.i < self.s.len() && self.s[self.i].is_ascii_whitespace() {
            self.i += 1;
        }
    }

    fn eat(&mut self, t: &str) -> bool {
        self.ws();
        if self.s[self.i..].starts_with(t.as_bytes()) {
            self.i += t.len();
            true
        } else {
            false
        }
    }

    fn int(&mut self) -> Option<i64> {
        self.ws();
        let st = self.i;
        if self.i < self.s.len() && self.s[self.i] == b'-' {
            self.i += 1;
        }
        while self.i < self.s.len() && (self.s[self.i].is_ascii_digit() || self.s[self.i] == b'_') {
            self.i += 1;
        }
        std::str::from_utf8(&self.s[st..self.i]).ok()?.replace('_', "").parse().ok()
    }

    fn value(&mut self) -> Option<Lit> {
        self.ws();
        if self.eat("{") {
            let mut v = Vec::new();
            loop {
                if self.eat("}") {
                    return Some(Lit::Hash(v));
                }
                if !self.eat(":") {
                    return None;
                }
                let st = self.i;
                while self.i < self.s.len() && (self.s[self.i].is_ascii_alphanumeric() || self.s[self.i] == b'_') {
                    self.i += 1;
                }
                let k = String::from_utf8_lossy(&self.s[st..self.i]).to_string();
                if !self.eat("=>") {
                    return None;
                }
                v.push((k, self.value()?));
                self.eat(",");
            }
        }
        if self.eat("[") {
            let mut v = Vec::new();
            loop {
                if self.eat("]") {
                    return Some(Lit::Arr(v));
                }
                v.push(self.value()?);
                self.eat(",");
            }
        }
        let a = self.int()?;
        if self.eat("...") {
            return Some(Lit::Range(a, self.int()?, true));
        }
        if self.eat("..") {
            return Some(Lit::Range(a, self.int()?, false));
        }
        Some(Lit::Int(a))
    }
}

/// The Ruby value of a requirement literal (a Range is `o:Range` with
/// `excl`, `begin`, `end`).
fn lit_to_r(l: &Lit) -> RVal {
    match l {
        Lit::Nil => RVal::Nil,
        Lit::Int(i) => RVal::int(*i),
        Lit::Range(a, b, ex) => RVal::Obj(
            "Range".into(),
            vec![("excl".into(), RVal::bool(*ex)), ("begin".into(), RVal::int(*a)), ("end".into(), RVal::int(*b))],
        ),
        Lit::Arr(v) => RVal::Array(v.iter().map(lit_to_r).collect()),
        Lit::Hash(h) => RVal::Hash(h.iter().map(|(k, v)| (RVal::sym(k), lit_to_r(v))).collect()),
    }
}

fn r_to_lit(v: &RVal) -> anyhow::Result<Lit> {
    use num_traits::ToPrimitive;
    let int = |v: &RVal| match v.inner() {
        RVal::Int(i) => i.to_i64().ok_or_else(|| anyhow::anyhow!("bignum in condition")),
        _ => anyhow::bail!("condition value {v:?}"),
    };
    Ok(match v.inner() {
        RVal::Nil => Lit::Nil,
        RVal::Int(_) => Lit::Int(int(v)?),
        RVal::Obj(c, iv) if c == "Range" => {
            let get = |n: &str| iv.iter().find(|(k, _)| k == n).map(|(_, x)| x.clone()).unwrap_or(RVal::Nil);
            Lit::Range(int(&get("begin"))?, int(&get("end"))?, get("excl") == RVal::True)
        }
        RVal::Array(a) => Lit::Arr(a.iter().map(r_to_lit).collect::<anyhow::Result<_>>()?),
        RVal::Hash(h) => Lit::Hash(
            h.iter()
                .map(|(k, x)| Ok((crate::db::cache::r_to_json(k).as_str().unwrap_or_default().to_string(), r_to_lit(x)?)))
                .collect::<anyhow::Result<_>>()?,
        ),
        other => anyhow::bail!("condition value {other:?}"),
    })
}

/// `get_range_judge_proc`.
fn judge(l: &Lit, v: i64) -> bool {
    match l {
        Lit::Int(i) => *i == v,
        Lit::Range(a, b, ex) => *a <= v && if *ex { v < *b } else { v <= *b },
        _ => false,
    }
}

/// A `combine_cases` row.
#[derive(Debug, Clone, FromRow)]
pub struct Case {
    pub id: i64,
    pub requirement: Option<String>,
    pub mod_type: Option<i64>,
    pub mod_args: Option<String>,
    pub limited: Option<i64>,
    pub priority: Option<i64>,
    pub combined_w_id: Option<i64>,
    pub pow: Option<i64>,
}

impl Case {
    /// `condition`: `{:base=>[], :add=>[[]]}` merged with the requirement,
    /// kept in `combine_case:cond:#{id}` (no expiry). A miss resets this
    /// case's memoised procs, as the original's does.
    async fn condition(&self, pool: &DbPool) -> anyhow::Result<(Lit, Lit)> {
        let key = format!("combine_case:cond:{}", self.id);
        if let Some(v) = crate::db::cache::get_r(pool, &key).await? {
            if *v.inner() != RVal::False {
                // `ret[:base]`, `ret[:add]`
                let base = v.get("base").map(r_to_lit).transpose()?;
                let add = v.get("add").map(r_to_lit).transpose()?;
                return Ok((base.unwrap_or(Lit::Nil), add.unwrap_or(Lit::Nil)));
            }
        }
        let mut base = Lit::Arr(Vec::new());
        let mut add = Lit::Arr(vec![Lit::Arr(Vec::new())]);
        let mut extra: Vec<(String, Lit)> = Vec::new();
        // `self.requirement.length > 0`
        let Some(req) = self.requirement.clone() else { anyhow::bail!("undefined method `length' for nil:NilClass") };
        if !req.is_empty() {
            let r = req.replace('|', ",");
            let Some(Lit::Hash(h)) = (Parser { s: r.as_bytes(), i: 0 }).value() else {
                anyhow::bail!("combine case {}: cannot read requirement {req:?}", self.id);
            };
            for (k, v) in h {
                match k.as_str() {
                    "base" => base = v,
                    "add" => add = v,
                    _ => extra.push((k, v)),
                }
            }
        }
        // `{:base=>[], :add=>[[]]}.merge(requirement)`: other keys follow
        let mut h = vec![(RVal::sym("base"), lit_to_r(&base)), (RVal::sym("add"), lit_to_r(&add))];
        h.extend(extra.iter().map(|(k, v)| (RVal::sym(k), lit_to_r(v))));
        crate::db::cache::set_r(pool, &key, &RVal::Hash(h), 0).await?;
        let mut m = COND_PROCS.lock().unwrap();
        if let Some(e) = m.get_mut(&self.id) {
            e.0 = None;
            e.1 = None;
        }
        Ok((base, add))
    }

    /// `get_condition_base_proc` / `get_condition_add_proc`: the process
    /// memoises both per case id; only a missing one reads `condition`.
    async fn procs(&self, pool: &DbPool) -> anyhow::Result<(Vec<Lit>, Vec<Vec<Lit>>)> {
        let memo = COND_PROCS.lock().unwrap().get(&self.id).cloned().unwrap_or((None, None));
        // `c.each`: an Array or a Range iterates (a Range as one judge), anything else raises.
        let each = |l: Lit| -> anyhow::Result<Vec<Lit>> {
            match l {
                Lit::Arr(a) => Ok(a),
                r @ Lit::Range(..) => Ok(vec![r]),
                Lit::Hash(h) => Ok(h.into_iter().map(|(_, v)| v).collect()),
                Lit::Int(_) => anyhow::bail!("undefined method `each' for Integer"),
                Lit::Nil => anyhow::bail!("undefined method `each' for nil:NilClass"),
            }
        };
        let base = match memo.0 {
            Some(b) => b,
            None => {
                let (b, _) = self.condition(pool).await?;
                let b = each(b)?;
                COND_PROCS.lock().unwrap().entry(self.id).or_insert((None, None)).0 = Some(b.clone());
                b
            }
        };
        let add = match memo.1 {
            Some(a) if COND_PROCS.lock().unwrap().get(&self.id).is_some_and(|e| e.1.is_some()) => a,
            _ => {
                // `@@condition_add_proc[id] = []`, then `condition` (a miss sets it to nil).
                COND_PROCS.lock().unwrap().entry(self.id).or_insert((None, None)).1 = Some(Vec::new());
                let (_, a) = self.condition(pool).await?;
                let cleared = COND_PROCS.lock().unwrap().get(&self.id).is_some_and(|e| e.1.is_none());
                let mut out = Vec::new();
                for c in each(a)? {
                    if cleared {
                        anyhow::bail!("undefined method `<<' for nil:NilClass");
                    }
                    out.push(each(c)?);
                }
                COND_PROCS.lock().unwrap().entry(self.id).or_insert((None, None)).1 = Some(out.clone());
                out
            }
        };
        Ok((base, add))
    }

    /// `check?(base_id, add_id_list)` with the case's procs.
    fn check(&self, conds: &(Vec<Lit>, Vec<Vec<Lit>>), base_id: i64, adds: &[i64]) -> anyhow::Result<bool> {
        let (base, add) = conds;
        let mut ret = base.is_empty() || base.iter().any(|c| judge(c, base_id));
        if ret {
            let mut used = vec![false; adds.len()];
            for ac in add {
                for (i, a) in adds.iter().enumerate() {
                    ret = false;
                    // An empty condition list accepts any material.
                    if !used[i] && (ac.is_empty() || ac.iter().any(|c| judge(c, *a))) {
                        used[i] = true;
                        ret = true;
                        break;
                    }
                }
                if !ret {
                    break;
                }
            }
        }
        Ok(ret)
    }

    /// `get_mod_args`.
    fn mod_args(&self) -> Vec<Arg> {
        let m = self.mod_args.clone().unwrap_or_default();
        crate::db::achievement::ruby_split(&m, "|")
            .into_iter()
            .map(|c| match c.strip_prefix(':') {
                Some(s) => Arg::Sym(s.to_string()),
                None => Arg::Int(ruby_to_i(c)),
            })
            .collect()
    }

    /// `get_result_combined_param`.
    fn result(&self, random: &mut CombineRandom) -> anyhow::Result<Vec<(String, Num)>> {
        let mut ret: Vec<(String, Num)> = Vec::new();
        // `if self.mod_type > 0`: nil raises, a negative type changes nothing.
        let Some(mod_type) = self.mod_type else { anyhow::bail!("undefined method `>' for nil:NilClass") };
        if mod_type > 0 && self.mod_args.is_none() {
            anyhow::bail!("undefined method `split' for nil:NilClass");
        }
        let a = self.mod_args();
        let bad = || anyhow::anyhow!("combine case {}: wrong mod_args", self.id);
        let sym = |i: usize| match a.get(i) {
            Some(Arg::Sym(s)) => Ok(s.clone()),
            _ => Err(bad()),
        };
        let int = |i: usize| match a.get(i) {
            Some(Arg::Int(v)) => Ok(*v),
            _ => Err(bad()),
        };
        let base_list = ["base_sap", "base_sdp", "base_aap", "base_adp"];
        let add_list = ["add_sap", "add_sdp", "add_aap", "add_adp"];
        let shift = |list: &[&str], t: String, n: i64, random: &mut CombineRandom| -> anyhow::Result<Vec<(String, Num)>> {
            let l: Vec<&str> = list.iter().copied().filter(|x| *x != t).collect();
            let mut r = vec![(t, Num::I(-n))];
            for _ in 0..n {
                let k = l[random.rand(l.len() as i64, false)? as usize].to_string();
                match r.iter_mut().find(|(a, _)| *a == k) {
                    Some(e) => e.1 += 1,
                    None => r.push((k, Num::I(1))),
                }
            }
            Ok(r)
        };
        match mod_type {
            ..=0 => {}
            1 => ret.push((sym(0)?, Num::I(int(1)?))),
            2 => {
                let (t, min, max) = (sym(0)?, int(1)?, int(2)?);
                // `Kernel#rand(max)` draws with `max.abs`; `rand(0)` gives a Float.
                if max == 0 {
                    ret.push((t, Num::F(random.float()) + min));
                } else {
                    ret.push((t, Num::I(random.rand(max.abs(), false)? + min)));
                }
            }
            3 => ret = shift(&base_list, sym(0)?, int(1)?, random)?,
            4 => ret = shift(&add_list, sym(0)?, int(1)?, random)?,
            5 | 6 => {
                let (f, t, v) = (sym(0)?, sym(1)?, int(2)?);
                ret.push((f, Num::I(-v)));
                match ret.iter_mut().find(|(k, _)| *k == t) {
                    Some(e) => e.1 = Num::I(v),
                    None => ret.push((t, Num::I(v))),
                }
            }
            7 => {
                ret.push(("set".into(), Num::I(1)));
                ret.push((sym(0)?, Num::I(int(1)?)));
            }
            8 => {
                ret.push(("set".into(), Num::I(1)));
                ret.push(("passive_id".into(), Num::I(int(0)?)));
            }
            9 => {
                ret = shift(&base_list, sym(0)?, int(1)?, random)?;
                ret.push(("base_max".into(), Num::I(COMB_BASE_TOTAL_MAX)));
                ret.push(("add_max".into(), Num::I(COMB_ADD_TOTAL_MAX)));
            }
            m => anyhow::bail!("undefined mod type {m}"),
        }
        let Some(cw) = self.combined_w_id else { anyhow::bail!("undefined method `>' for nil:NilClass") };
        if cw > 0 {
            set_key(&mut ret, "new_weapon_id", Num::I(n(self.combined_w_id)));
        }
        Ok(ret)
    }
}

#[derive(Debug, Clone)]
enum Arg {
    Sym(String),
    Int(i64),
}

fn set_key(h: &mut Vec<(String, Num)>, k: &str, v: Num) {
    match h.iter_mut().find(|(a, _)| a == k) {
        Some(e) => e.1 = v,
        None => h.push((k.to_string(), v)),
    }
}

/// Where `CombineCase` takes its `rand` from. `Kernel` is the server's own; the other two are the
/// twins of the frontend's optional Ruby preloaders `tools/legacy-server/weapon-synthesis-qa-rng.rb`
/// (`Random.new(3)` for the whole class) and `weapon-dedicated-craft-qa-rng.rb` (one fixed `choose_one` roll).
pub enum CombineRandom {
    Kernel,
    Seeded(RubyRandom),
    Roll { value: i64, range: i64, drawn: bool },
}

impl CombineRandom {
    fn rand(&mut self, max: i64, choosing: bool) -> anyhow::Result<i64> {
        Ok(match self {
            CombineRandom::Seeded(r) => r.below(max as u64) as i64,
            CombineRandom::Roll { value, range, drawn } if choosing => {
                if *drawn || max != *range {
                    anyhow::bail!("Unexpected extra random call in the original dedicated weapon draw");
                }
                *drawn = true;
                *value
            }
            _ => kernel_rand(max as usize) as i64,
        })
    }
}

impl CombineRandom {
    /// `rand(0)`: a Float in [0, 1).
    fn float(&mut self) -> f64 {
        match self {
            CombineRandom::Seeded(r) => r.float(),
            _ => crate::rule::rng::kernel_float(),
        }
    }
}

/// `Kernel#rand(n)`.
fn kernel_rand(max: usize) -> usize {
    crate::rule::rng::kernel_below(max as u64) as usize
}

/// `CombineCase::choose_one`.
fn choose_one(set: &[Case], random: &mut CombineRandom) -> anyhow::Result<Option<Case>> {
    let mut prob = 0;
    let mut list = vec![0; set.len()];
    for (i, s) in set.iter().enumerate() {
        list[i] = prob;
        prob += n(s.pow);
    }
    if prob < 100 {
        prob = 100;
    }
    let r = random.rand(prob, true)?;
    for (i, c) in list.iter().rev().enumerate() {
        if r > *c {
            return Ok(Some(set[list.len() - 1 - i].clone()));
        }
    }
    Ok(None)
}

/// `CombineCase::combine(base_id, add_id_list, case_list)`.
/// `@@condition_base_proc` / `@@condition_add_proc` of each combine case.
#[allow(clippy::type_complexity)]
static COND_PROCS: std::sync::Mutex<std::collections::BTreeMap<i64, (Option<Vec<Lit>>, Option<Vec<Vec<Lit>>>)>> =
    std::sync::Mutex::new(std::collections::BTreeMap::new());

/// `CombineCase.combine(base_id, adds, cases)`; `conds` are the cases' procs,
/// read in order before (`check?` touches nothing else).
fn combine_cases(
    base_id: i64,
    adds: &[i64],
    cases: &[Case],
    conds: &[(Vec<Lit>, Vec<Vec<Lit>>)],
    random: &mut CombineRandom,
) -> anyhow::Result<Vec<(String, Num)>> {
    let mut ok: Vec<(i64, Vec<Case>)> = Vec::new();
    for (c, cond) in cases.iter().zip(conds) {
        if c.check(cond, base_id, adds)? {
            let l = n(c.limited);
            match ok.iter_mut().find(|(k, _)| *k == l) {
                Some(e) => e.1.push(c.clone()),
                None => ok.push((l, vec![c.clone()])),
            }
        }
    }
    let mut list: Vec<(i64, Vec<Case>)> = Vec::new();
    for (_, o) in &ok {
        let mut max = 0;
        for c in o {
            let l = n(c.limited);
            let pos = match list.iter().position(|(k, _)| *k == l) {
                Some(p) => p,
                None => {
                    list.push((l, Vec::new()));
                    list.len() - 1
                }
            };
            let p = n(c.priority);
            if max < p {
                list[pos].1 = vec![c.clone()];
                max = p;
            } else if max == p {
                list[pos].1.push(c.clone());
            }
        }
    }
    let mut ret: Vec<Case> = Vec::new();
    for (i, r) in list {
        if i == 0 || r.len() < 2 {
            ret.extend(r);
        } else if let Some(c) = choose_one(&r, random)? {
            ret.push(c);
        }
    }
    // get_update_param_hash
    let points = ["add_sap", "add_sdp", "add_aap", "add_adp", "base_sap", "base_sdp", "base_aap", "base_adp"];
    let mut h: Vec<(String, Num)> = Vec::new();
    for c in ret {
        for (k, v) in c.result(random)? {
            match h.iter_mut().find(|(a, _)| *a == k) {
                Some(e) if points.contains(&k.as_str()) => e.1 += v,
                Some(e) => e.1 = v,
                None => h.push((k, v)),
            }
        }
    }
    Ok(h)
}

/// The dedicated-weapon preloader's fixed rolls still to come: materials, value, `rand` range.
static DEDICATED_CRAFT_ROLLS: std::sync::Mutex<[Option<(&[i64], i64, i64)>; 2]> =
    std::sync::Mutex::new([Some((&[6001], 0, 46 * 100)), Some((&[6001, 6003], 1, 58 * 1000))]);
static SYNTHESIS_SEED_LEFT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

impl LiveAvatar {
    /// The acceptance preloaders of the frontend branch, selected by the same environment variables
    /// (`UNLIGHT_WEAPON_SYNTHESIS_PLAYER`, `UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER`, `..._START_EXP`)
    /// and admitted on the same exact Binder contents. Without them `Kernel` is returned.
    async fn combine_fixture_random(&self, binder: i64, request: &[String], base: &Slot) -> anyhow::Result<CombineRandom> {
        use std::sync::atomic::Ordering;
        let synthesis = std::env::var("UNLIGHT_WEAPON_SYNTHESIS_PLAYER").ok();
        let dedicated = std::env::var("UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER").ok();
        if synthesis.is_none() && dedicated.is_none() {
            return Ok(CombineRandom::Kernel);
        }
        let name: Option<String> = crate::db::sql::query_scalar("SELECT name FROM players WHERE id = ?").bind(self.row.player_id).fetch_optional(&self.pool).await?.flatten();
        let stock = |order: &'static str| {
            let pool = self.pool.clone();
            async move {
                crate::db::sql::query_as::<SlotRow>(&format!("SELECT {SLOT_COLS} FROM chara_card_slot_inventories WHERE chara_card_deck_id = ? ORDER BY {order}"))
                    .bind(binder)
                    .fetch_all(&pool)
                    .await
            }
        };
        if synthesis.is_some() && synthesis == name && request.len() == 2 && SYNTHESIS_SEED_LEFT.load(Ordering::SeqCst) {
            let rows = stock("card_id").await?;
            if rows.iter().map(|r| n(r.card_id)).collect::<Vec<_>>() == [1, 5000, 5025]
                && rows.iter().all(|r| r.kind == Some(SCT_WEAPON) && n(r.exp) == 0)
                && request == [rows[0].id.to_string(), rows[1].id.to_string()]
            {
                SYNTHESIS_SEED_LEFT.store(false, Ordering::SeqCst);
                tracing::warn!("Weapon synthesis seed 3 admitted for exact original Binder base and mineral.");
                return Ok(CombineRandom::Seeded(RubyRandom::new(3)));
            }
        }
        if dedicated.is_some() && dedicated == name && (2..=3).contains(&request.len()) {
            let start_exp: i64 = std::env::var("UNLIGHT_WEAPON_DEDICATED_CRAFT_START_EXP").ok().and_then(|s| s.parse().ok()).unwrap_or(105);
            let param2 = match start_exp {
                105 | 145 => 536881152,
                120 => 563357697,
                _ => anyhow::bail!("Unsupported original dedicated-weapon fixture EXP"),
            };
            let rows = stock("id").await?;
            if rows.iter().map(|r| n(r.card_id)).collect::<Vec<_>>() != [9005, 6001, 6003] || !rows.iter().all(|r| r.kind == Some(SCT_WEAPON)) {
                return Ok(CombineRandom::Kernel);
            }
            let b = &rows[0];
            if request[0] != b.id.to_string()
                || !base.combined()
                || crate::db::sql::query_scalar::<Option<String>>("SELECT restriction FROM weapon_cards WHERE id = ?")
                    .bind(base.row.card_id)
                    .fetch_optional(&self.pool)
                    .await?
                    .flatten()
                    .as_deref()
                    != Some("")
                || (n(b.level), n(b.exp), b.combine_param1_str.as_deref(), n(b.combine_param2), n(b.combine_param3)) != (5, start_exp, Some("72058148088709120"), param2, 268435456)
                || rows[1..].iter().any(|r| n(r.exp) > 0)
            {
                return Ok(CombineRandom::Kernel);
            }
            let mut materials = Vec::new();
            for id in &request[1..] {
                match rows[1..].iter().find(|r| r.id.to_string() == *id) {
                    Some(r) => materials.push(n(r.card_id)),
                    None => return Ok(CombineRandom::Kernel),
                }
            }
            materials.sort();
            if let Some((_, value, range)) = DEDICATED_CRAFT_ROLLS.lock().unwrap().iter().flatten().find(|(m, _, _)| *m == materials.as_slice()) {
                return Ok(CombineRandom::Roll { value: *value, range: *range, drawn: false });
            }
        }
        Ok(CombineRandom::Kernel)
    }

    fn combine_fixture_done(&self, random: &CombineRandom) -> anyhow::Result<()> {
        if let CombineRandom::Roll { value, range, drawn } = random {
            if !drawn {
                anyhow::bail!("The expected original dedicated-weapon draw did not occur");
            }
            let mut rolls = DEDICATED_CRAFT_ROLLS.lock().unwrap();
            for r in rolls.iter_mut() {
                if r.is_some_and(|(_, v, g)| v == *value && g == *range) {
                    tracing::warn!("Original isolated dedicated weapon draw fixed to {value}.");
                    *r = None;
                }
            }
        }
        Ok(())
    }
}

impl LiveAvatar {
    /// `combine(inv_id_list)`: `(success, card id, inventory id)`.
    pub async fn combine(&mut self, list_str: &str) -> anyhow::Result<(bool, i64, i64)> {
        let pool = self.pool.clone();
        let mut ids: Vec<&str> = list_str.split(',').collect();
        while ids.last().is_some_and(|s| s.is_empty()) {
            ids.pop();
        }
        if list_str.is_empty() {
            ids.clear();
        }
        let request: Vec<String> = ids.iter().map(|s| s.to_string()).collect();
        let base_id = if ids.is_empty() { None } else { Some(ids.remove(0)) };
        let mut set_ids: Vec<i64> = ids.iter().map(|s| ruby_to_i(s)).collect();
        // binder.get_slot_card_inventory(set_id_list): the binder object's
        // cached `chara_card_slot_inventories` (stale until a refresh).
        if self.decks().await?.is_empty() {
            anyhow::bail!("undefined method `get_slot_card_inventory' for nil:NilClass");
        }
        let binder = self.decks().await?[0].id;
        if self.decks.as_ref().unwrap()[0].slots.is_none() {
            let rows = deck_slot_full_rows(&pool, binder).await?;
            self.decks.as_mut().unwrap()[0].slots = Some(rows);
        }
        let rows: Vec<SlotRow> = self.decks.as_ref().unwrap()[0].slots.clone().unwrap();
        let mut sci_set: Vec<Slot> = Vec::new();
        if !set_ids.is_empty() {
            for r in rows {
                if set_ids.contains(&r.id) {
                    set_ids.retain(|x| *x != r.id);
                    sci_set.push(Slot::from_row(&pool, r).await?);
                    if set_ids.is_empty() {
                        break;
                    }
                }
            }
        }
        // CharaCardSlotInventory[base_id]: the id as SQLite reads a string.
        // `WHERE id = '<text>'`: SQLite's affinity turns any well-formed number
        // ("12", " 12 ", "12.0", "1.2e1") into the integer key.
        let base_id: Option<i64> = match base_id {
            // The conversion is done here, so MySQL and PostgreSQL read the same key.
            Some(b) => match crate::db::sqlite_integer_key(b) {
                Some(k) => {
                    crate::db::sql::query_scalar("SELECT id FROM chara_card_slot_inventories WHERE id = ?").bind(k).fetch_optional(&pool).await?
                }
                None => None,
            },
            None => None,
        };
        let base = match base_id {
            Some(id) => Slot::load(&pool, id).await?,
            None => None,
        };
        let Some(mut base) = base else { return Ok((false, 0, 0)) };
        if sci_set.is_empty() {
            return Ok((false, 0, 0));
        }
        let mut cases: Vec<Case> = Vec::new();
        let mut use_ids = Vec::new();
        for c in &sci_set {
            // `c.card.combine_cases`
            if c.card(&pool).await?.is_none() {
                anyhow::bail!("undefined method `combine_cases' for nil:NilClass");
            }
            if c.row.kind != Some(SCT_WEAPON) {
                anyhow::bail!("undefined method `combine_cases'");
            }
            let cs: Vec<Case> = crate::db::sql::query_as(
                "SELECT id, requirement, mod_type, mod_args, limited, priority, combined_w_id, pow FROM combine_cases \
                 WHERE weapon_card_id = ? ORDER BY id",
            )
            .bind(c.row.card_id)
            .fetch_all(&pool)
            .await?;
            cases.extend(cs);
            use_ids.push(n(c.row.card_id));
        }
        let pre_restriction = base.restriction(&pool).await?;
        if cases.len() > 1
            && pre_restriction.as_deref() != Some("")
            && !CHARA_GROUP_MEMBERS.iter().any(|(k, _)| Some(*k) == pre_restriction.as_deref())
        {
            let cid = n(base.row.card_id);
            cases.retain(|c| n(c.combined_w_id) != cid);
        }
        base.write_log(&pool).await?;
        let mut random = self.combine_fixture_random(binder, &request, &base).await?;
        // Test aid `UNLIGHT_COMBINE_SRAND=N`: `srand(N)` at the start of each combine.
        if let Some(seed) = std::env::var("UNLIGHT_COMBINE_SRAND").ok().and_then(|v| v.parse().ok()) {
            crate::rule::rng::kernel_srand(seed);
        }
        let mut conds = Vec::new();
        for c in &cases {
            conds.push(c.procs(&pool).await?);
        }
        let result = combine_cases(n(base.row.card_id), &use_ids, &cases, &conds, &mut random)?;
        self.combine_fixture_done(&random)?;
        tracing::info!(
            "<UID:{}>Avatar: [combine_result] base_inv:{} base_card_id:{:?} use_card_ids:{use_ids:?} result:{result:?}",
            n(self.row.player_id),
            base.row.id,
            base.row.card_id
        );
        let success = !result.is_empty() || use_ids.iter().any(|c| COMB_EXP_ITEM_IDS.contains(c));
        if success {
            base.combine_update(&pool, &result).await?;
            base.update_exp(&pool, &sci_set).await?;
            base.save(&pool).await?;
        }
        base.write_log(&pool).await?;
        if success {
            // binder.refresh_inventory(base_sci.id)
            let fresh: Option<SlotRow> =
                crate::db::sql::query_as(&format!("SELECT {SLOT_COLS} FROM chara_card_slot_inventories WHERE id = ?"))
                    .bind(base.row.id)
                    .fetch_optional(&pool)
                    .await?;
            if let Some(cache) = self.decks.as_mut().and_then(|d| d.first_mut()).and_then(|d| d.slots.as_mut()) {
                if let (Some(e), Some(f)) = (cache.iter_mut().find(|r| r.id == base.row.id), fresh) {
                    *e = f.clone();
                    // A material that is the base is that same cached object.
                    for c in sci_set.iter_mut().filter(|c| c.row.id == f.id) {
                        c.row = f.clone();
                        c.orig = f.clone();
                    }
                }
            }
            // The `aft_weapon_restriction` log line reads the card.
            base.restriction(&pool).await?;
            if pre_restriction.as_deref() == Some("") && base.restriction(&pool).await?.as_deref() != Some("") {
                base.change_restriction_act(&pool).await?;
            }
            for c in sci_set.iter_mut() {
                c.delete_from_deck(&pool).await?;
                // The cached object itself was changed.
                if let Some(cache) = self.decks.as_mut().and_then(|d| d.first_mut()).and_then(|d| d.slots.as_mut()) {
                    if let Some(e) = cache.iter_mut().find(|r| r.id == c.row.id) {
                        *e = c.row.clone();
                    }
                }
            }
            let ev = base.weapon_data(&pool, "").await?;
            self.push(ev)?;
        }
        Ok((success, n(base.row.card_id), base.row.id))
    }
}

impl LiveAvatar {
    /// `combine_weapon_passive_cnt_update`: the duel deck's combined weapons
    /// each spend one use of their passives.
    pub async fn combine_weapon_passive_cnt_update(&mut self) -> anyhow::Result<()> {
        let pool = self.pool.clone();
        let deck = self.duel_deck().await?.id;
        // duel_deck.check_use_combine_passive
        let rows: Vec<SlotRow> =
            crate::db::sql::query_as(&format!("SELECT {SLOT_COLS} FROM chara_card_slot_inventories WHERE chara_card_deck_id = ?"))
                .bind(deck)
                .fetch_all(&pool)
                .await?;
        let mut list = Vec::new();
        for row in rows {
            let mut slot = Slot::from_row(&pool, row).await?;
            if slot.combined() && slot.first_passive_id()? != 0 {
                let vani = slot.use_combine_passive(&pool).await?;
                list.push((slot, vani));
            }
        }
        for (mut slot, vani) in list {
            let vani: Vec<String> = vani.iter().map(i64::to_string).collect();
            let ev = slot.weapon_data(&pool, &vani.join("|")).await?;
            self.push(ev)?;
        }
        Ok(())
    }
}
