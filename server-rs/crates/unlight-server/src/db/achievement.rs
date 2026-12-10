//! Achievement records: `model/achievement.rb`, `model/achievement_inventory.rb`
//! and the achievement and reward methods of `model/avatar.rb`
//! (`achievement_check`, `check_new_achievement`, `get_treasures`,
//! `get_achievement_info_set`, `get_apology_items`).
//!
//! The order of the client messages depends on how Sequel caches
//! `avatar.achievement_inventories`: a loop keeps iterating the array it
//! started with while nested calls `refresh` the avatar and reload the
//! association, and objects of a stale array keep the state they were loaded
//! with. The engine keeps the same cache (`invs`, cleared by `refresh`) and
//! shares inventory objects between a cached array and its loops.
/// A nil treasure count, carried to `num.times`.
const NIL_NUM: i64 = i64::MIN;

use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, LazyLock, Mutex};

use chrono::NaiveDateTime;
use serde_json::Value;
use num_bigint::BigInt;
use crate::db::sql::{FromRow, DbPool};

use crate::db::scenario::{IntBind, Lit};
use crate::time;

pub const ACHIEVEMENT_STATE_START: i64 = 0;
pub const ACHIEVEMENT_STATE_FINISH: i64 = 1;
pub const ACHIEVEMENT_STATE_FAILED: i64 = 2;

pub const TG_CHARA_CARD: i64 = 1;
pub const TG_SLOT_CARD: i64 = 2;
pub const TG_AVATAR_ITEM: i64 = 3;
pub const TG_AVATAR_PART: i64 = 4;
pub const TG_GEM: i64 = 5;
pub const TG_OWN_CARD: i64 = 6;
pub const ERROR_PARTS_DUPE: i64 = 22;

pub(crate) const SCT_WEAPON: i64 = 0;
const SCT_EQUIP: i64 = 1;
pub(crate) const SCT_EVENT: i64 = 2;
const ITEM_STATE_NOT_USE: i64 = 0;
const QS_NEW: i64 = 0;
const QS_UNSOLVE: i64 = 1;
const CC_KINDS_FOR_LEVEL_RECORD: [i64; 4] = [0, 6, 8, 13]; // CHARA, BOSS_MONSTAR, REBORN_CHARA, EPISODE

const NOTICE_TYPE_SALE_START: i64 = 13;
const NOTICE_TYPE_APOLOGY: i64 = 21;
const NOTICE_TYPE_ACHI_SUCC: i64 = 1;
const NOTICE_TYPE_GET_SELECTABLE_ITEM: i64 = 26;
const SALE_TYPE_ROOKIE: i64 = 0;
const ROOKIE_SALE_TIME: i64 = 60 * 60 * 24;
const ROOKIE_SALE_START_COND_AT_TIME: i64 = 60 * 60 * 24 * 30;
const ROOKIE_SALE_CHECK_ACHEVEMENT_ID: i64 = 43;
const LOGIN_BONUS_OFFSET_TIME: i64 = 0;
const END_AT_TYPE_DAY: i64 = 1;
const END_AT_TYPE_HOUR: i64 = 2;
const EVENT_DUEL_05: [i64; 1] = [1087];
const LOW_AVATAR_DUEL_RECORD_LV: i64 = 20;
const GET_WEAPON_ACHIEVEMENT_IDS: [i64; 2] = [376, 377];
const EVENT_GET_PART: [(i64, i64); 3] = [(555, 696), (640, 860), (641, 861)];
const EVENT_ITEM_FULL_CHECK_IDS: (i64, [i64; 5]) = (379, [851, 852, 853, 854, 855]);
const RARE_CARD_RECORD_IDS: [i64; 20] =
    [306, 308, 310, 312, 314, 316, 318, 320, 322, 324, 326, 328, 330, 332, 334, 336, 338, 340, 342, 344];
const WEEK_DUEL_ACHIEVEMENT_IDS: [i64; 14] = [288, 289, 290, 291, 292, 293, 294, 295, 296, 297, 298, 299, 300, 301];
const WEEK_QUEST_ACHIEVEMENT_IDS: [i64; 14] = [429, 430, 431, 432, 433, 434, 435, 436, 437, 438, 439, 440, 441, 442];
const WEEK_DUEL_ACHIEVEMENT_CHECK_IDS: [i64; 7] = [288, 289, 290, 291, 292, 293, 294];
const WEEK_QUEST_ACHIEVEMENT_CHECK_IDS: [i64; 7] = [429, 430, 431, 432, 433, 434, 435];
const DAILY_ACHIEVEMENT_IDS: [i64; 43] = [
    890, 891, 892, 942, 983, 984, 985, 986, 1000, 1001, 1002, 1031, 1032, 1047, 1048, 1049, 1050, 1051, 1080, 1081, 1082,
    1083, 1084, 1085, 1086, 1089, 1090, 1091, 1101, 1102, 1103, 1104, 1105, 1129, 1130, 1131, 1145, 1146, 1147, 1149,
    1183, 1194, 1205,
];
const CLEAR_CODE_STATE_UNUSE: i64 = 0;
const CLEAR_CODE_STATE_USED: i64 = 1;

const CHARA_CARD_CHECK_SHIFT_BIT: i64 = 8;
const CHARA_CARD_CHECK_COMP_NUM: i64 = 0b1111_1111;
const ITEM_SET_CALC_CHECK_SHIFT_BIT: i64 = 6;
const ITEM_SET_CALC_CHECK_COMP_NUM: i64 = 0b11_1111;

/// One entry of `Achievement::CONDITION_SET`.
#[derive(Debug)]
pub struct Condition {
    pub check: String,
    pub args: Value,
    pub any_time: bool,
}

struct ConditionSet {
    by_id: HashMap<i64, Condition>,
    /// Ids in the order of the Ruby hash literal.
    order: Vec<i64>,
}

static CONDITIONS: LazyLock<ConditionSet> = LazyLock::new(|| {
    let list: Vec<Value> = serde_json::from_str(include_str!("../../../../protocol/achievement_conditions.json"))
        .expect("protocol/achievement_conditions.json");
    let mut by_id = HashMap::new();
    let mut order = Vec::new();
    for e in list {
        let id = e["id"].as_i64().unwrap_or(0);
        let Some(check) = e["check"].as_str() else {
            continue;
        };
        order.push(id);
        by_id.insert(
            id,
            Condition {
                check: check.to_string(),
                args: e["args"].clone(),
                any_time: e["any_time"].as_bool().unwrap_or(false),
            },
        );
    }
    ConditionSet { by_id, order }
});

pub fn condition(id: i64) -> Option<&'static Condition> {
    CONDITIONS.by_id.get(&id)
}

fn is_chara_card_check(id: i64) -> bool {
    condition(id).is_some_and(|c| c.check == "chara_card_check")
}

fn is_any_time_check(id: i64) -> bool {
    condition(id).is_some_and(|c| c.any_time)
}

/// `Achievement::get_card_check_achievement_ids(card_ids)`.
pub fn card_check_achievement_ids(card_ids: Option<&[i64]>) -> Vec<i64> {
    CONDITIONS
        .order
        .iter()
        .copied()
        .filter(|id| {
            let c = &CONDITIONS.by_id[id];
            c.check == "chara_card_check"
                && match card_ids {
                    None => true,
                    Some(ids) => arr(&c.args).iter().any(|v| ids.contains(&vi(&v[0]))),
                }
        })
        .collect()
}

fn vi(v: &Value) -> i64 {
    v.as_i64().unwrap_or(0)
}

fn arr(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}

fn ints(v: &Value) -> Vec<i64> {
    arr(v).iter().map(vi).collect()
}

fn truthy(v: &Value) -> bool {
    !matches!(v, Value::Null | Value::Bool(false))
}

/// Ruby's `ISSPACE`: the ASCII whitespace `String#to_i` / `to_f` / `hex` skip.
fn ruby_isspace(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\n' | 0x0b | 0x0c | b'\r')
}

/// Ruby `String#to_i` as a wide integer (saturating at the `i128` bounds, past any
/// value the callers keep): ASCII whitespace, a sign, then digits where a single
/// `_` may sit between two digits (rb_cstr_to_inum). The one parser every
/// `to_i` port uses.
pub fn ruby_to_inum(s: &str) -> i128 {
    let b = s.as_bytes();
    let mut k = 0;
    while k < b.len() && ruby_isspace(b[k]) {
        k += 1;
    }
    let neg = match b.get(k) {
        Some(b'-') => {
            k += 1;
            true
        }
        Some(b'+') => {
            k += 1;
            false
        }
        _ => false,
    };
    // An optional `0d`/`0D` decimal prefix, when a digit follows it.
    if b.get(k) == Some(&b'0') && matches!(b.get(k + 1), Some(b'd' | b'D')) && b.get(k + 2).is_some_and(|c| c.is_ascii_digit()) {
        k += 2;
    }
    let mut n: i128 = 0;
    let mut seen = false;
    while k < b.len() {
        match b[k] {
            c @ b'0'..=b'9' => {
                n = n.saturating_mul(10).saturating_add((c - b'0') as i128);
                seen = true;
                k += 1;
            }
            b'_' if seen && b.get(k + 1).is_some_and(|c| c.is_ascii_digit()) => k += 1,
            _ => break,
        }
    }
    if neg {
        -n
    } else {
        n
    }
}

/// Ruby `String#to_i` of any size (`ruby_to_inum`'s rules, unbounded), on raw bytes.
pub fn ruby_to_big(b: &[u8]) -> num_bigint::BigInt {
    let mut k = 0;
    while k < b.len() && ruby_isspace(b[k]) {
        k += 1;
    }
    let neg = match b.get(k) {
        Some(b'-') => {
            k += 1;
            true
        }
        Some(b'+') => {
            k += 1;
            false
        }
        _ => false,
    };
    if b.get(k) == Some(&b'0') && matches!(b.get(k + 1), Some(b'd' | b'D')) && b.get(k + 2).is_some_and(|c| c.is_ascii_digit()) {
        k += 2;
    }
    let mut digits = String::new();
    while k < b.len() {
        match b[k] {
            c @ b'0'..=b'9' => {
                digits.push(c as char);
                k += 1;
            }
            b'_' if !digits.is_empty() && b.get(k + 1).is_some_and(|c| c.is_ascii_digit()) => k += 1,
            _ => break,
        }
    }
    let n: num_bigint::BigInt = digits.parse().unwrap_or_default();
    if neg {
        -n
    } else {
        n
    }
}

/// Ruby `String#to_i` (a Bignum saturates at the `i64` bounds).
pub fn ruby_to_i(s: &str) -> i64 {
    ruby_to_inum(s).clamp(i64::MIN as i128, i64::MAX as i128) as i64
}

/// ruby_strtod's hexadecimal path after the `0x`: hex digits, then a fraction
/// only together with a `p` exponent. `None` when it fails outright (Ruby then
/// gives 0.0); else the unsigned value and the bytes it read.
fn hex_strtod(b: &[u8]) -> Option<(f64, usize)> {
    let mut k = 0;
    let hex = |k: &mut usize| -> Vec<u32> {
        let mut d = Vec::new();
        while let Some(v) = b.get(*k).and_then(|c| (*c as char).to_digit(16)) {
            d.push(v);
            *k += 1;
        }
        d
    };
    let int = hex(&mut k);
    if int.is_empty() {
        return None;
    }
    let mut v = int.iter().fold(0.0f64, |a, &d| a * 16.0 + d as f64);
    let mut frac = Vec::new();
    if b.get(k) == Some(&b'.') {
        k += 1;
        frac = hex(&mut k);
        if frac.is_empty() || !matches!(b.get(k), Some(b'p' | b'P')) {
            return None;
        }
    }
    let mut scale = 1.0;
    for d in &frac {
        scale /= 16.0;
        v += *d as f64 * scale;
    }
    if matches!(b.get(k), Some(b'p' | b'P')) {
        k += 1;
        let eneg = match b.get(k) {
            Some(b'-') => {
                k += 1;
                true
            }
            Some(b'+') => {
                k += 1;
                false
            }
            _ => false,
        };
        let st = k;
        let mut e: i32 = 0;
        while k < b.len() && b[k].is_ascii_digit() {
            e = e.saturating_mul(10).saturating_add((b[k] - b'0') as i32);
            k += 1;
        }
        if k == st {
            return None;
        }
        // ldexp: a zero stays zero, and the scaling goes in steps so a large
        // mantissa with a large negative exponent does not underflow early.
        let mut e = if eneg { -e } else { e };
        while v != 0.0 && v.is_finite() && e != 0 {
            let step = e.clamp(-1000, 1000);
            v *= 2f64.powi(step);
            e -= step;
        }
    }
    Some((v, k))
}

/// `String#to_f` of a signed `0x` (`b` starts at the sign): `rb_cstr_to_dbl`
/// parses it; when bytes are left it copies the string again into a 70-byte
/// buffer, dropping a `_` only between two decimal digits and stopping at
/// anything but decimal digits, one `.` and an exponent letter, then parses
/// that copy.
fn ruby_hex_float(b: &[u8]) -> f64 {
    let neg = b[0] == b'-';
    let Some((v, used)) = hex_strtod(&b[3..]) else { return 0.0 };
    let end = 3 + used;
    let sign = |v: f64| if neg { -v } else { v };
    // A C string: a NUL ends it.
    if b.get(end).is_none_or(|c| *c == 0) {
        return sign(v);
    }
    const DBL_DIG: usize = 15;
    let init_e = DBL_DIG * 4;
    let size = DBL_DIG * 4 + 10;
    let mut buf: Vec<u8> = Vec::with_capacity(size);
    let mut e = init_e;
    let mut p = 0;
    let at = |i: usize| b.get(i).copied().unwrap_or(0);
    let mut prev;
    // The sign.
    buf.push(b[p]);
    p += 1;
    // `0` and the zeros after it (the next byte is the `x`).
    buf.push(b'0');
    p += 1;
    while at(p) == b'0' {
        p += 1;
    }
    while p < end && buf.len() < e {
        buf.push(b[p]);
        p += 1;
    }
    prev = buf.last().copied().unwrap_or(0);
    let mut dot_seen = 0;
    while at(p) != 0 {
        if at(p) == b'_' {
            p += 1;
            if !prev.is_ascii_digit() || !at(p).is_ascii_digit() {
                break;
            }
        }
        prev = at(p);
        p += 1;
        if e == init_e && matches!(prev, b'e' | b'E' | b'p' | b'P') {
            e = size - 1;
            buf.push(prev);
            if matches!(at(p), b'+' | b'-') {
                prev = at(p);
                buf.push(prev);
                p += 1;
            }
            if at(p) == b'0' {
                prev = b'0';
                buf.push(b'0');
                p += 1;
                while at(p) == b'0' {
                    p += 1;
                }
            }
            continue;
        } else if ruby_isspace(prev) {
            while ruby_isspace(at(p)) {
                p += 1;
            }
            if at(p) != 0 {
                break;
            }
        } else if if prev == b'.' {
            dot_seen += 1;
            dot_seen > 1
        } else {
            !prev.is_ascii_digit()
        } {
            break;
        }
        if buf.len() < e {
            buf.push(prev);
        }
    }
    // The copy starts with the sign and `0x`.
    match hex_strtod(&buf[3..]) {
        Some((v, _)) => sign(v),
        None => 0.0,
    }
}

/// Ruby `String#to_f`: ASCII whitespace, a sign, digits (single `_` between
/// digits), an optional fraction (`.5` too) and exponent; else 0.0.
pub fn ruby_to_f(s: &str) -> f64 {
    let b = s.as_bytes();
    let mut k = 0;
    while k < b.len() && ruby_isspace(b[k]) {
        k += 1;
    }
    let mut out = String::new();
    if let Some(&c @ (b'+' | b'-')) = b.get(k) {
        out.push(c as char);
        k += 1;
    }
    // A signed `0x` goes through ruby_strtod's hexadecimal path (an unsigned one is 0.0).
    if !out.is_empty() && b.get(k) == Some(&b'0') && matches!(b.get(k + 1), Some(b'x' | b'X')) {
        return ruby_hex_float(&b[k - 1..]);
    }
    let digits = |k: &mut usize, out: &mut String| -> bool {
        let mut seen = false;
        while *k < b.len() {
            match b[*k] {
                c @ b'0'..=b'9' => {
                    out.push(c as char);
                    seen = true;
                    *k += 1;
                }
                b'_' if seen && b.get(*k + 1).is_some_and(|c| c.is_ascii_digit()) => *k += 1,
                _ => break,
            }
        }
        seen
    };
    let int = digits(&mut k, &mut out);
    let mut frac = false;
    if b.get(k) == Some(&b'.') && b.get(k + 1).is_some_and(|c| c.is_ascii_digit()) {
        let mut f = String::from(".");
        let mut j = k + 1;
        frac = digits(&mut j, &mut f);
        if frac {
            out.push_str(&f);
            k = j;
        }
    }
    if !int && !frac {
        return 0.0;
    }
    if matches!(b.get(k), Some(b'e' | b'E')) {
        let mut e = String::from("e");
        let mut j = k + 1;
        if let Some(&c @ (b'+' | b'-')) = b.get(j) {
            e.push(c as char);
            j += 1;
        }
        if digits(&mut j, &mut e) {
            out.push_str(&e);
        }
    }
    out.parse().unwrap_or(0.0)
}

/// Ruby `String#split(sep)` for a non-empty separator (trailing empties dropped).
pub(crate) fn ruby_split<'a>(s: &'a str, sep: &str) -> Vec<&'a str> {
    let mut v: Vec<&str> = s.split(sep).collect();
    while v.last() == Some(&"") {
        v.pop();
    }
    v
}

/// `Time#strftime("%a %b %d %H:%M:%S %Z %Y")` of a UTC time.
fn end_at_str(end_at: Option<&str>) -> String {
    end_at.and_then(time::parse).map_or(String::new(), |t| t.strftime("%a %b %d %H:%M:%S UTC %Y"))
}

/// A row of `achievements`.
#[derive(Debug, Clone, FromRow)]
pub struct Achievement {
    pub id: i64,
    pub cond: Option<i64>,
    pub items: Option<String>,
    pub prerequisite: Option<i64>,
    pub exclusion: Option<String>,
    #[db(rename = "loop")]
    pub loop_count: Option<i64>,
    pub success_cond: Option<i64>,
    pub set_loop: Option<String>,
    pub set_end_type: Option<String>,
    #[db(try_from = "crate::db::DbTime")]
    pub event_start_at: Option<String>,
    #[db(try_from = "crate::db::DbTime")]
    pub event_end_at: Option<String>,
    pub clear_code_type: Option<i64>,
    pub clear_code_max: Option<i64>,
}

impl Achievement {
    /// The cached row (`Achievement[id]`).
    pub fn from_row(r: &crate::db::model_cache::Row) -> anyhow::Result<Self> {
        Ok(Self {
            id: r.i64("id")?,
            cond: r.get("cond")?,
            items: r.get("items")?,
            prerequisite: r.get("prerequisite")?,
            exclusion: r.get("exclusion")?,
            loop_count: r.get("loop")?,
            success_cond: r.get("success_cond")?,
            set_loop: r.get("set_loop")?,
            set_end_type: r.get("set_end_type")?,
            event_start_at: r.get("event_start_at")?,
            event_end_at: r.get("event_end_at")?,
            clear_code_type: r.get("clear_code_type")?,
            clear_code_max: r.get("clear_code_max")?,
        })
    }

    fn items_str(&self) -> &str {
        self.items.as_deref().unwrap_or("")
    }

    /// `get_items`: `[type, id, num, slot_type]` of each fixed reward.
    pub fn get_items(&self) -> Vec<Vec<i64>> {
        ruby_split(self.items_str(), "+")
            .into_iter()
            .filter(|i| !i.starts_with('S'))
            .map(|i| ruby_split(i, "/").into_iter().map(ruby_to_i).collect())
            .collect()
    }

    fn get_selectable_items(&self) -> bool {
        self.items_str().contains('S')
    }

    fn get_selectable_array(&self) -> Vec<Vec<i64>> {
        let mut ret = Vec::new();
        for ii in ruby_split(self.items_str(), "+") {
            if let Some(rest) = ii.strip_prefix('S') {
                for i in ruby_split(rest, "|") {
                    ret.push(ruby_split(i, "/").into_iter().map(ruby_to_i).collect());
                }
            }
        }
        ret
    }

    fn get_exclusion_list(&self) -> Vec<String> {
        ruby_split(self.exclusion.as_deref().unwrap_or(""), "+").into_iter().map(String::from).collect()
    }

    fn get_set_loop_list(&self) -> Vec<String> {
        ruby_split(self.set_loop.as_deref().unwrap_or(""), "+").into_iter().map(String::from).collect()
    }

    /// `get_end_at`.
    fn get_end_at(&self, now: NaiveDateTime) -> anyhow::Result<Option<NaiveDateTime>> {
        // `set_end_type.split(":")`: nil raises.
        let Some(t) = self.set_end_type.as_deref() else { anyhow::bail!("undefined method `split' for nil:NilClass") };
        let mut parts = t.splitn(2, ':');
        let kind = ruby_to_i(parts.next().unwrap_or(""));
        let val = ruby_to_i(parts.next().unwrap_or(""));
        Ok(match kind {
            END_AT_TYPE_DAY => {
                let d = now.date() + chrono::Duration::days(val);
                Some(d.and_hms_opt(0, 0, 0).unwrap() + chrono::Duration::seconds(LOGIN_BONUS_OFFSET_TIME))
            }
            END_AT_TYPE_HOUR => Some(now + chrono::Duration::seconds(val * 60)),
            _ => None,
        })
    }

    /// `check_expiration`.
    pub fn check_expiration(&self, now: NaiveDateTime) -> bool {
        let mut ret = true;
        if let Some(s) = self.event_start_at.as_deref().and_then(time::parse) {
            ret = now > s;
        }
        if let Some(e) = self.event_end_at.as_deref().and_then(time::parse) {
            if ret {
                ret = e > now;
            }
        }
        ret
    }

    /// `get_inheriting_progress`.
    fn get_inheriting_progress(&self) -> i64 {
        match condition(self.cond.unwrap_or(0)) {
            Some(c)
                if matches!(
                    c.check.as_str(),
                    "invite_count_check" | "raid_boss_defeat_check" | "other_duel_cnt_check" | "item_full_num_check"
                ) =>
            {
                self.prerequisite.unwrap_or(0)
            }
            _ => 0,
        }
    }

    /// `get_progress`: only card and item-set records report a value other
    /// than the stored progress.
    /// `inv.progress & ...` raises on a nil progress (when there is at least one condition).
    fn get_progress(&self, progress: Option<&BigInt>, has_inv: bool) -> anyhow::Result<Option<String>> {
        let Some(c) = condition(self.id) else { return Ok(None) };
        let bits = |n: usize, shift: i64, mask: i64| -> anyhow::Result<String> {
            let mut out = Vec::new();
            for i in 0..n {
                if has_inv {
                    let Some(progress) = progress else { anyhow::bail!("undefined method `&' for nil:NilClass") };
                    let sh = (shift * i as i64) as usize;
                    out.push(((progress & (BigInt::from(mask) << sh)) >> sh).to_string());
                } else {
                    out.push("0".to_string());
                }
            }
            Ok(out.join(","))
        };
        Ok(match c.check.as_str() {
            "chara_card_check" => Some(bits(arr(&c.args).len(), CHARA_CARD_CHECK_SHIFT_BIT, CHARA_CARD_CHECK_COMP_NUM)?),
            "item_set_calc_check" => {
                Some(bits(arr(&c.args[0]).len(), ITEM_SET_CALC_CHECK_SHIFT_BIT, ITEM_SET_CALC_CHECK_COMP_NUM)?)
            }
            _ => None,
        })
    }
}

/// A row of `achievement_inventories`.
#[derive(Debug, Clone, FromRow)]
pub struct InvRow {
    /// The `achievement` association once loaded (`Achievement[achievement_id]`
    /// through the model cache, nil included); a refresh drops it.
    #[db(skip)]
    pub ach: Option<Option<Achievement>>,
    pub id: i64,
    pub avatar_id: Option<i64>,
    pub achievement_id: Option<i64>,
    pub state: i64,
    #[db(try_from = "crate::db::DbBig")]
    pub progress: Option<BigInt>,
    pub before_avatar_id: Option<i64>,
    #[db(try_from = "crate::db::DbTime")]
    pub end_at: Option<String>,
    pub code: Option<String>,
    #[db(try_from = "crate::db::DbTime")]
    pub created_at: Option<String>,
}

impl InvRow {
    fn ach_id(&self) -> i64 {
        self.achievement_id.unwrap_or(0)
    }
    /// `inv.progress` used with `op`: nil raises NoMethodError.
    fn progress(&self, op: &str) -> anyhow::Result<BigInt> {
        self.progress.clone().ok_or_else(|| anyhow::anyhow!("undefined method `{op}' for nil:NilClass"))
    }
}

type Inv = Arc<Mutex<InvRow>>;

const INV_COLS: &str = "id, avatar_id, achievement_id, state, progress, before_avatar_id, end_at, code, created_at";

/// Avatar events (`AvatarEvent`), in the order the Ruby code fires them.
/// Each server forwards only the ones its controller listens to.
#[derive(Debug, Clone, PartialEq)]
pub enum AchEvent {
    /// `sc_drop_achievement`
    Drop(i64),
    /// `item_get_event(inv_id, item_id)`
    ItemGet(i64, i64),
    /// `part_get_event(inv_id, part_id)`
    PartGet(i64, i64),
    /// `slot_card_get_event(inv_id, kind, card_id)`
    SlotCardGet(i64, i64, i64),
    /// `chara_card_get_event(inv_id, card_id)`
    CharaCardGet(i64, i64),
    /// `update_gems_event` (the new total)
    Gems(i128),
    /// `use_energy_event`: `[energy, remain]`
    Energy(i64, i64),
    /// `update_remain_time_event`: `[energy, remain]`
    RemainTime(i64, i64),
    /// `use_free_duel_count_event`
    FreeDuelCount(i64),
    /// `update_energy_max_event`
    EnergyMax(i64),
    /// `get_exp_event`
    Exp(i64),
    /// `level_up_event`
    LevelUp(i64),
    /// `get_deck_exp_event`
    DeckExp(i64),
    /// `deck_level_up_event`
    DeckLevelUp(i64),
    /// `update_result_event`: `[point, win, lose, draw]`
    Result([i64; 4]),
    /// `start_sale_event(type, rest)`
    StartSale(i64, i64),
    /// `change_favorite_chara_id_event`
    FavoriteChara(i64),
    /// `coin_use_event(inv_ids)`
    CoinUse(Vec<i64>),
    /// `item_use_event(inv_id)`
    ItemUse(i64),
    /// `update_friend_max_event`
    FriendMax(i64),
    /// `update_part_max_event`
    PartMax(i64),
    /// `deck_get_event(name, kind, level, exp, status, cost, max_cost, cards)`
    DeckGet(String, [i64; 6], String),
    /// `vanish_part_event(inv_id, alert)`
    VanishPart(i64, bool),
    /// `update_recovery_interval_event` and the other part effect updates:
    /// `(which, value)` with `which` one of the `PartStat` names.
    PartStat(&'static str, i64),
    /// `update_combine_weapon_data`.
    CombineWeaponData(Box<crate::db::combine::CombineWeaponData>),
    /// Quest server events.
    Quest(crate::db::live_avatar_quest::QuestEvent),
    /// `send_profound_info_event`.
    ProfoundInfo(Box<crate::db::live_avatar_profound::PrfInfo>),
    /// `resend_profound_inventory_finish_event`
    ProfoundInventoryFinish,
    /// `sc_achievement_clear(achi_id, item_type, item_id, item_num, slot_type)`
    Clear([i64; 5]),
    /// `sc_add_new_achievement`
    AddNew(i64),
    /// `sc_delete_achievement`
    Delete(i64),
    /// `sc_update_achievement_info` / `sc_achievement_info` fields
    Update(InfoLists),
}

/// The five comma lists of `sc_update_achievement_info`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct InfoLists {
    ids: Vec<String>,
    states: Vec<String>,
    progress: Vec<String>,
    end_at: Vec<String>,
    codes: Vec<String>,
}

impl InfoLists {
    /// `inv.achievement.get_progress(avatar, inv) || inv.progress`; `join`
    /// prints nil as "".
    fn push(&mut self, ach: Option<&Achievement>, inv: &InvRow) -> anyhow::Result<()> {
        let Some(ach) = ach else { anyhow::bail!("undefined method `get_progress' for nil:NilClass") };
        self.ids.push(inv.ach_id().to_string());
        self.states.push(inv.state.to_string());
        let p = match ach.get_progress(inv.progress.as_ref(), true)? {
            Some(p) => p,
            None => inv.progress.as_ref().map_or(String::new(), |v| v.to_string()),
        };
        self.progress.push(p);
        self.end_at.push(end_at_str(inv.end_at.as_deref()));
        self.codes.push(inv.code.clone().unwrap_or_default());
        Ok(())
    }

    /// Lists already joined (`get_achievement_info_set`).
    pub fn from_strings([a, b, c, d, e]: [String; 5]) -> Self {
        let one = |s: String| vec![s];
        Self { ids: one(a), states: one(b), progress: one(c), end_at: one(d), codes: one(e) }
    }

    /// `[ids, states, progress, end_at, codes]` joined like the Ruby code.
    pub fn strings(&self) -> [String; 5] {
        [
            self.ids.join(","),
            self.states.join(","),
            self.progress.join("_"),
            self.end_at.join(","),
            self.codes.join(","),
        ]
    }
}

/// `card_list` argument of `achievement_check` (`{:is_update, :list}`).
#[derive(Debug, Clone)]
pub struct CardList {
    pub is_update: bool,
    pub list: Vec<i64>,
}

/// Date label and rewards of one apology entry.
type Apology = (String, Vec<Vec<i64>>);

/// `Time.new(y, m, d)` with the strings of an apology date: the normalised
/// date, or the error Ruby raises.
fn apology_time(y: Option<&str>, m: Option<&str>, d: Option<&str>) -> anyhow::Result<(i64, i64, i64)> {
    let Some(y) = y else { anyhow::bail!("no implicit conversion of nil into Integer") };
    let y = ruby_to_i(y);
    const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    let mon = match m {
        None => 1,
        Some(s) if !s.is_empty() => {
            let name = (s.len() == 3).then(|| MONTHS.iter().position(|n| n.eq_ignore_ascii_case(s))).flatten();
            match name {
                Some(i) => i as i64 + 1,
                None if s.as_bytes()[0].is_ascii_digit() => {
                    let v = ruby_to_i(s);
                    if !(0..16).contains(&v) {
                        anyhow::bail!("argument out of range");
                    }
                    v
                }
                None => 0,
            }
        }
        Some(_) => 0,
    };
    let mday = match d {
        None => 1,
        Some(s) => {
            let v = ruby_to_i(s);
            if !(0..32).contains(&v) {
                anyhow::bail!("argument out of range");
            }
            v
        }
    };
    if !(1..=12).contains(&mon) {
        anyhow::bail!("mon out of range");
    }
    if mday < 1 {
        anyhow::bail!("mday out of range");
    }
    // A day past the end of the month rolls over into the next one.
    let first = chrono::NaiveDate::from_ymd_opt(y as i32, mon as u32, 1)
        .ok_or_else(|| anyhow::anyhow!("argument out of range"))?;
    let date = first + chrono::Duration::days(mday - 1);
    use chrono::Datelike;
    Ok((date.year() as i64, date.month() as i64, date.day() as i64))
}

type BoxFut<'a, T> = Pin<Box<dyn Future<Output = anyhow::Result<T>> + Send + 'a>>;

/// The achievement side of one avatar, with Sequel's association cache.
pub struct Achievements {
    pool: DbPool,
    avatar_id: i64,
    invs: Option<Vec<Inv>>,
    /// `avatar.part_inventories` (cached until `refresh`): avatar_part_id, used.
    pub parts: Option<Vec<(Option<i64>, Option<i64>)>>,
    /// `avatar.chara_card_decks` as the engine loaded it (the owning
    /// LiveAvatar adopts it when it has none).
    pub decks_snap: Option<Vec<crate::db::live_avatar::DeckRow>>,
    /// Deck objects refreshed by `cards` here, for the owning LiveAvatar.
    pub deck_reloads: Vec<crate::db::live_avatar::DeckRow>,
    get_weapon_record_check: bool,
    pub events: Vec<AchEvent>,
    /// Set whenever the avatar was refreshed, so a caller holding its own
    /// copy of the avatar row knows to reload it.
    pub refreshed: bool,
    /// The avatar row the last `refresh` read.
    pub pending_row: Option<Box<crate::db::live_avatar::Row>>,
    /// The in-memory avatar of the connection that owns this engine, as it
    /// stood when the check was called (`ach_live`): the checks read the
    /// object's columns, which may be older than the table.
    pub mem_row: Option<Box<crate::db::live_avatar::Row>>,
    /// `avatar_notice` as `write_notice` left it cached on the avatar: the
    /// row it found after its refresh, with the body it wrote (`None` inside:
    /// there was no row yet, and the avatar keeps seeing none until its next
    /// refresh).
    pub notice_seen: Option<Option<(i64, String)>>,
    /// The avatar object has no `@event` (one not registered with a
    /// controller): cleared records are written to its notices instead.
    pub no_event: bool,
    /// The `AvatarEvent` context chain of the avatar object.
    pub chain: crate::db::ev_chain::EvChain,
}

#[derive(Debug, FromRow)]
struct AvatarCols {
    level: Option<i64>,
    win: Option<i64>,
    quest_flag: Option<i64>,
    quest_point: Option<i64>,
    server_type: Option<i64>,
    player_id: Option<i64>,
    #[db(try_from = "crate::db::DbTime")]
    created_at: Option<String>,
}

/// `Achievement::get_new_list(clear_id)`.
async fn get_new_list(pool: &DbPool, a_id: i64) -> anyhow::Result<Vec<crate::db::model_cache::Row>> {
    // Achievement::get_new_list keeps the list in the cache with no
    // expiry (until a server start flushes it), so an event that starts
    // or ends later does not change it.
    let key = format!("achi_new_list{a_id}");
    // The cached list holds the Achievement objects as they were then.
    use crate::db::model_cache as mc;
    let cached = crate::db::cache::get_r(pool, &key).await?;
    Ok(match cached {
        Some(l) => mc::rows_of(&l).ok_or_else(|| anyhow::anyhow!("undefined method `each' for the cached list"))?,
        None => {
            let now = time::now();
            let mut l = Vec::new();
            let mut objs = Vec::new();
            // `Achievement.all`
            let raw = crate::db::sql::query("SELECT * FROM achievements").fetch_all(pool).await?;
            let all = mc::objs(pool, "Unlight::Achievement", "achievements", &raw).await?;
            for (r, o) in raw.iter().zip(all) {
                let r = mc::to_row(r)?;
                let a = Achievement::from_row(&r)?;
                if a.check_expiration(now) && (a.prerequisite == Some(0) || a.prerequisite == Some(a_id)) {
                    l.push(r);
                    objs.push(o);
                }
            }
            crate::db::cache::set_r(pool, &key, &crate::db::rmarshal::RVal::Array(objs), 0).await?;
            l
        }
    })
}

/// `achievement_check` on an unsaved `Avatar.new` (a player without avatars): `check_new_achievement`
/// saves the first new record with a nil avatar_id, then `refresh` of the unsaved avatar raises.
pub async fn unsaved_avatar_achievement_check(pool: &DbPool) -> anyhow::Result<()> {
    let Some(r) = get_new_list(pool, 0).await?.into_iter().next() else { return Ok(()) };
    let a = Achievement::from_row(&r)?;
    if EVENT_DUEL_05.contains(&a.id) {
        // `self.level` is nil: Sequel 4 sets no column defaults on `new`.
        anyhow::bail!("undefined method `>' for nil:NilClass");
    }
    let mut cols = vec!["avatar_id", "achievement_id", "state"];
    let end_at = a.get_end_at(time::now())?;
    if end_at.is_some() {
        cols.push("end_at");
    }
    cols.extend(["created_at", "updated_at"]);
    let sql = format!("INSERT INTO achievement_inventories ({}) VALUES (NULL, {})", cols.join(", "), vec!["?"; cols.len() - 1].join(", "));
    let mut q = crate::db::sql::query(&sql).bind(a.id).bind(ACHIEVEMENT_STATE_START);
    if let Some(e) = end_at {
        q = q.bind(time::format(e));
    }
    let (st_c, st_u) = time::save_stamps();
    let id = q.bind(&st_c).bind(&st_u).execute(pool).await?.last_insert_rowid();
    if a.get_inheriting_progress() != 0 {
        let prev: Option<(crate::db::DbBig,)> = crate::db::sql::query_as(
            "SELECT progress FROM achievement_inventories WHERE avatar_id IS NULL AND achievement_id = ? ORDER BY id LIMIT 1",
        )
        .bind(a.get_inheriting_progress())
        .fetch_optional(pool)
        .await?;
        let Some((crate::db::DbBig(p),)) = prev else { anyhow::bail!("undefined method `progress' for nil:NilClass") };
        // save_changes writes only a changed value (the new row holds the column default).
        let cur: crate::db::DbBig = crate::db::sql::query_scalar("SELECT progress FROM achievement_inventories WHERE id = ?").bind(id).fetch_one(pool).await?;
        if cur.0 != p {
            crate::db::require_one(crate::db::bind_big(crate::db::sql::query("UPDATE achievement_inventories SET progress = ?, updated_at = ? WHERE id = ?"), p.as_ref())
                .bind(time::format(time::now()))
                .bind(id)
                .execute(pool)
                .await?.rows_affected(), "update")?;
        }
    }
    anyhow::bail!("Record not found")
}

impl Achievements {
    pub async fn new(pool: &DbPool, avatar_id: i64) -> anyhow::Result<Self> {
        Ok(Self {
            pool: pool.clone(),
            avatar_id,
            invs: None,
            parts: None,
            decks_snap: None,
            deck_reloads: Vec::new(),
            get_weapon_record_check: false,
            events: Vec::new(),
            refreshed: false,
            pending_row: None,
            mem_row: None,
            notice_seen: None,
            no_event: false,
            chain: Default::default(),
        })
    }

    /// Fire an avatar event through the context chain (see `ev_chain`).
    pub fn fire(&mut self, e: AchEvent) -> anyhow::Result<()> {
        if self.chain.idle() || self.chain.fire(crate::db::ev_chain::ev_name(&e), false)? {
            self.events.push(e);
        }
        Ok(())
    }

    /// `ai.achievement`: loaded once per inventory object.
    async fn ach(&self, inv: &Inv) -> anyhow::Result<Option<Achievement>> {
        let id = {
            let r = inv.lock().unwrap();
            if let Some(a) = &r.ach {
                return Ok(a.clone());
            }
            r.achievement_id
        };
        let a = self.ach_lookup_opt(id).await?;
        inv.lock().unwrap().ach = Some(a.clone());
        Ok(a)
    }

    /// `Achievement[id]`.
    async fn ach_lookup(&self, id: i64) -> anyhow::Result<Option<Achievement>> {
        self.ach_lookup_opt(Some(id)).await
    }

    async fn ach_lookup_opt(&self, id: Option<i64>) -> anyhow::Result<Option<Achievement>> {
        match crate::db::model_cache::lookup_opt(&self.pool, &crate::db::model_cache::ACHIEVEMENT, id).await? {
            Some(r) => Ok(Some(Achievement::from_row(&r)?)),
            None => Ok(None),
        }
    }

    /// `Achievement#get_selectable_array`: kept in "selectable_items#{id}" for good.
    async fn selectable_array_of(&self, a: &Achievement) -> anyhow::Result<Vec<Vec<i64>>> {
        let key = format!("selectable_items{}", a.id);
        if let Some(v) = crate::db::cache::get(&self.pool, &key).await? {
            return Ok(serde_json::from_value(v)?);
        }
        let ret = a.get_selectable_array();
        crate::db::cache::set(&self.pool, &key, &serde_json::json!(ret), 0).await?;
        Ok(ret)
    }

    /// `Avatar#refresh`: drops the cached associations.
    /// The row is read again right here, as Sequel does (it raises when the
    /// row is gone); the holder of the avatar applies it on its next `sync`.
    pub async fn refresh(&mut self) -> anyhow::Result<()> {
        let r = crate::db::live_avatar::LiveAvatar::refreshed_row(&self.pool, self.avatar_id).await?;
        self.pending_row = Some(Box::new(r));
        self.reset();
        self.refreshed = true;
        Ok(())
    }

    /// The cached associations a refresh drops.
    pub fn reset(&mut self) {
        self.invs = None;
        self.parts = None;
        self.decks_snap = None;
        self.deck_reloads.clear();
        self.notice_seen = None;
    }

    /// The ids of `avatar.chara_card_decks` (loaded here when not yet).
    async fn deck_ids(&mut self) -> anyhow::Result<Vec<i64>> {
        if self.decks_snap.is_none() {
            let d: Vec<crate::db::live_avatar::DeckRow> =
                crate::db::sql::query_as("SELECT id, name, level, exp, status FROM chara_card_decks WHERE avatar_id = ? ORDER BY id")
                    .bind(self.avatar_id)
                    .fetch_all(&self.pool)
                    .await?;
            self.decks_snap = Some(d);
        }
        Ok(self.decks_snap.as_ref().unwrap().iter().map(|d| d.id).collect())
    }

    /// `cards` on the deck object `id`: its refresh (a deleted row raises).
    async fn reload_deck(&mut self, id: i64) -> anyhow::Result<()> {
        let r: Option<crate::db::live_avatar::DeckRow> =
            crate::db::sql::query_as("SELECT id, name, level, exp, status FROM chara_card_decks WHERE id = ?")
                .bind(id)
                .fetch_optional(&self.pool)
                .await?;
        let Some(r) = r else { anyhow::bail!("Record not found") };
        crate::db::live_avatar::apply_deck_reload(self.decks_snap.as_mut(), r.clone());
        self.deck_reloads.push(r);
        Ok(())
    }

    /// `avatar.part_inventories`, loaded once until the next `refresh`.
    pub async fn part_inventories(&mut self) -> anyhow::Result<&Vec<(Option<i64>, Option<i64>)>> {
        if self.parts.is_none() {
            let rows = crate::db::sql::query_as("SELECT avatar_part_id, used FROM part_inventories WHERE avatar_id = ? ORDER BY id")
                .bind(self.avatar_id)
                .fetch_all(&self.pool)
                .await?;
            self.parts = Some(rows);
        }
        Ok(self.parts.as_ref().unwrap())
    }

    /// `avatar.achievement_inventories` (cached until `refresh`).
    async fn inventories(&mut self) -> anyhow::Result<Vec<Inv>> {
        if self.invs.is_none() {
            let rows: Vec<InvRow> = crate::db::sql::query_as(&format!(
                "SELECT {INV_COLS} FROM achievement_inventories WHERE avatar_id = ? ORDER BY id"
            ))
            .bind(self.avatar_id)
            .fetch_all(&self.pool)
            .await?;
            crate::db::times_ok(&self.pool, "achievement_inventories", &rows.iter().map(|r| r.id).collect::<Vec<_>>()).await?;
            self.invs = Some(rows.into_iter().map(|r| Arc::new(Mutex::new(r))).collect());
        }
        Ok(self.invs.clone().unwrap())
    }

    async fn avatar(&self) -> anyhow::Result<AvatarCols> {
        // The avatar object: as its last refresh read it, else as its owner holds it.
        if let Some(r) = self.pending_row.as_deref().filter(|_| self.refreshed).or(self.mem_row.as_deref()) {
            return Ok(AvatarCols {
                level: r.level,
                win: r.win,
                quest_flag: r.quest_flag,
                quest_point: r.quest_point,
                server_type: r.server_type,
                player_id: r.player_id,
                created_at: r.created_at.clone(),
            });
        }
        let r = crate::db::sql::query_as(
            "SELECT level, win, quest_flag, quest_point, server_type, player_id, created_at FROM avatars WHERE id = ?",
        )
        .bind(self.avatar_id)
        .fetch_one(&self.pool)
        .await?;
        crate::db::times_ok(&self.pool, "avatars", &[self.avatar_id]).await?;
        Ok(r)
    }

    // ---- AchievementInventory -------------------------------------------

    /// `save_changes` of the given columns of an inventory row.
    async fn save_inv(&self, inv: &Inv, cols: &[&str]) -> anyhow::Result<()> {
        if cols.is_empty() {
            return Ok(());
        }
        let r = inv.lock().unwrap().clone();
        let set: Vec<String> = cols.iter().map(|c| format!("{c} = ?")).collect();
        let sql = format!("UPDATE achievement_inventories SET {}, updated_at = ? WHERE id = ?", set.join(", "));
        let mut q = crate::db::sql::query(&sql);
        for c in cols {
            q = match *c {
                "avatar_id" => q.bind(r.avatar_id),
                "state" => q.bind(r.state),
                "progress" => crate::db::bind_big(q, r.progress.as_ref()),
                "before_avatar_id" => q.bind(r.before_avatar_id),
                "code" => q.bind(r.code.clone()),
                other => unreachable!("column {other}"),
            };
        }
        crate::db::require_one(q.bind(time::format(time::now())).bind(r.id).execute(&self.pool).await?.rows_affected(), "update")?;
        Ok(())
    }

    /// Set `progress` and `save_changes` (no write when unchanged).
    async fn set_progress(&self, inv: &Inv, v: impl Into<BigInt>) -> anyhow::Result<()> {
        let v: BigInt = v.into();
        let changed = {
            let mut r = inv.lock().unwrap();
            let changed = r.progress.as_ref() != Some(&v);
            r.progress = Some(v);
            changed
        };
        if changed {
            self.save_inv(inv, &["progress"]).await?;
        }
        Ok(())
    }

    /// `CACHE.set("achi_check_inv:#{avatar.id}_#{inv.achievement_id}", inv)`,
    /// kept as the progress `event_point_cnt_check` reads from it. Only after a
    /// save that wrote: Sequel's update clears `@this`, so Marshal succeeds.
    async fn cache_check_inv(&self, inv: &Inv) -> anyhow::Result<()> {
        let (id, ach, progress) = {
            let r = inv.lock().unwrap();
            (r.id, r.ach_id(), r.progress.clone())
        };
        let key = format!("achi_check_inv:{}_{ach}", self.avatar_id);
        use crate::db::{model_cache as mc, rmarshal::RVal};
        let row = crate::db::sql::query("SELECT * FROM achievement_inventories WHERE id = ? LIMIT 1").bind(id).fetch_one(&self.pool).await?;
        let mut o = mc::objs(&self.pool, "Unlight::AchievementInventory", "achievement_inventories", std::slice::from_ref(&row)).await?.pop().unwrap_or(RVal::Nil);
        // the in-memory Integer, exact past 64 bits
        mc::set_value(&mut o, "progress", progress.map_or(RVal::Nil, RVal::Int));
        crate::db::cache::set_r(&self.pool, &key, &mc::loaded_saved(o), 0).await
    }

    /// `inv.progress = v; inv.save_changes`, then the caller compares the
    /// value: a nil one raises there.
    async fn set_progress_opt(&self, inv: &Inv, v: Option<i64>) -> anyhow::Result<i64> {
        match v {
            Some(v) => {
                self.set_progress(inv, v).await?;
                Ok(v)
            }
            None => {
                let changed = inv.lock().unwrap().progress.take().is_some();
                if changed {
                    self.save_inv(inv, &["progress"]).await?;
                }
                anyhow::bail!("undefined method `>=' for nil:NilClass")
            }
        }
    }

    async fn add_progress(&self, inv: &Inv, n: i64) -> anyhow::Result<BigInt> {
        let v = inv.lock().unwrap().progress("+")? + n;
        self.set_progress(inv, v.clone()).await?;
        Ok(v)
    }

    async fn set_state(&self, inv: &Inv, state: i64) -> anyhow::Result<bool> {
        let mut r = inv.lock().unwrap();
        let changed = r.state != state;
        r.state = state;
        Ok(changed)
    }

    /// `ai.refresh`.
    async fn reload_inv(&self, inv: &Inv) -> anyhow::Result<()> {
        let id = inv.lock().unwrap().id;
        let row: Option<InvRow> =
            crate::db::sql::query_as(&format!("SELECT {INV_COLS} FROM achievement_inventories WHERE id = ?"))
                .bind(id)
                .fetch_optional(&self.pool)
                .await?;
        // `refresh` raises when the row is gone.
        let Some(row) = row else { anyhow::bail!("Record not found") };
        crate::db::times_ok(&self.pool, "achievement_inventories", &[row.id]).await?;
        *inv.lock().unwrap() = row;
        Ok(())
    }

    /// `restart`.
    async fn inv_restart(&self, inv: &Inv) -> anyhow::Result<()> {
        let mut cols = Vec::new();
        if self.set_state(inv, ACHIEVEMENT_STATE_START).await? {
            cols.push("state");
        }
        {
            let mut r = inv.lock().unwrap();
            if r.progress != Some(BigInt::from(0)) {
                r.progress = Some(BigInt::from(0));
                cols.push("progress");
            }
        }
        self.save_inv(inv, &cols).await
    }

    /// `finish`.
    async fn inv_finish(&self, inv: &Inv) -> anyhow::Result<()> {
        let mut cols = Vec::new();
        if self.set_state(inv, ACHIEVEMENT_STATE_FINISH).await? {
            cols.push("state");
        }
        if let Some(a) = self.ach(inv).await? {
            let code = self.clear_code(a.clear_code_type, a.clear_code_max).await?;
            let mut r = inv.lock().unwrap();
            if r.code != code {
                r.code = code;
                cols.push("code");
            }
        }
        self.save_inv(inv, &cols).await
    }

    /// `failed`.
    async fn inv_failed(&self, inv: &Inv) -> anyhow::Result<()> {
        if self.set_state(inv, ACHIEVEMENT_STATE_FAILED).await? {
            self.save_inv(inv, &["state"]).await?;
        }
        Ok(())
    }

    /// Detach from the avatar (`finish_delete` / the time-over branch).
    async fn inv_detach(&self, inv: &Inv, force_failed: bool) -> anyhow::Result<()> {
        let mut cols = Vec::new();
        {
            let mut r = inv.lock().unwrap();
            if r.before_avatar_id != r.avatar_id {
                r.before_avatar_id = r.avatar_id;
                cols.push("before_avatar_id");
            }
            if r.avatar_id != Some(0) {
                r.avatar_id = Some(0);
                cols.push("avatar_id");
            }
            if (force_failed || r.state != ACHIEVEMENT_STATE_FINISH) && r.state != ACHIEVEMENT_STATE_FAILED {
                r.state = ACHIEVEMENT_STATE_FAILED;
                cols.push("state");
            }
        }
        self.save_inv(inv, &cols).await
    }

    /// `check_time_over?`.
    async fn check_time_over(&self, inv: &Inv) -> anyhow::Result<bool> {
        let end_at = inv.lock().unwrap().end_at.clone();
        let Some(a) = self.ach(inv).await? else {
            return Ok(false);
        };
        let now = time::now();
        let mut ret = false;
        if let Some(e) = end_at.as_deref() {
            ret = time::parse(e).is_none_or(|e| e < now);
        }
        if !ret {
            ret = !a.check_expiration(now);
        }
        if ret {
            self.inv_detach(inv, true).await?;
        }
        Ok(ret)
    }

    /// `progress_inheriting`.
    async fn progress_inheriting(&self, inv: &Inv) -> anyhow::Result<()> {
        let avatar_id = inv.lock().unwrap().avatar_id;
        let Some(a) = self.ach(inv).await? else {
            anyhow::bail!("undefined method `get_inheriting_progress' for nil:NilClass");
        };
        let prev_id = a.get_inheriting_progress();
        if prev_id != 0 {
            let prev: Option<(crate::db::DbBig,)> = crate::db::sql::query_as(
                "SELECT progress FROM achievement_inventories WHERE avatar_id = ? AND achievement_id = ? ORDER BY id LIMIT 1",
            )
            .bind(avatar_id)
            .bind(prev_id)
            .fetch_optional(&self.pool)
            .await?;
            let Some((crate::db::DbBig(p),)) = prev else { anyhow::bail!("undefined method `progress' for nil:NilClass") };
            // `self.progress = prev_ai.progress` copies a nil too.
            let changed = {
                let mut r = inv.lock().unwrap();
                let changed = r.progress != p;
                r.progress = p;
                changed
            };
            if changed {
                self.save_inv(inv, &["progress"]).await?;
            }
        }
        Ok(())
    }

    /// `AchievementInventory.new { ... ; save_changes }`.
    async fn create_inv(&self, ach_id: i64, state: Option<i64>, end_at: Option<NaiveDateTime>) -> anyhow::Result<Inv> {
        let mut cols = vec!["avatar_id", "achievement_id"];
        if state.is_some() {
            cols.push("state");
        }
        if end_at.is_some() {
            cols.push("end_at");
        }
        cols.extend(["created_at", "updated_at"]);
        let sql = format!(
            "INSERT INTO achievement_inventories ({}) VALUES ({})",
            cols.join(", "),
            vec!["?"; cols.len()].join(", ")
        );
        let mut q = crate::db::sql::query(&sql).bind(self.avatar_id).bind(ach_id);
        if let Some(s) = state {
            q = q.bind(s);
        }
        if let Some(e) = end_at {
            q = q.bind(time::format(e));
        }
        let (st_c, st_u) = time::save_stamps();
        let id = q.bind(&st_c).bind(&st_u).execute(&self.pool).await?.last_insert_rowid();
        let row: InvRow = crate::db::sql::query_as(&format!("SELECT {INV_COLS} FROM achievement_inventories WHERE id = ?"))
            .bind(id)
            .fetch_one(&self.pool)
            .await?;
        crate::db::times_ok(&self.pool, "achievement_inventories", &[row.id]).await?;
        Ok(Arc::new(Mutex::new(row)))
    }

    /// `ClearCode::get_code(kind, max)`.
    /// `filter(:kind => nil)` is `kind IS NULL`; `count > nil` raises; the code
    /// itself may be nil.
    async fn clear_code(&self, kind: Option<i64>, max: Option<i64>) -> anyhow::Result<Option<String>> {
        let (used,): (i64,) = crate::db::sql::query_as("SELECT COUNT(*) FROM clear_codes WHERE kind IS ? AND state = ?")
            .bind(kind)
            .bind(CLEAR_CODE_STATE_USED)
            .fetch_one(&self.pool)
            .await?;
        let Some(max) = max else { anyhow::bail!("comparison of Integer with nil failed") };
        if used > max {
            return Ok(Some(String::new()));
        }
        let first: Option<(i64, Option<String>)> =
            crate::db::sql::query_as("SELECT id, code FROM clear_codes WHERE kind IS ? AND state = ? ORDER BY id LIMIT 1")
                .bind(kind)
                .bind(CLEAR_CODE_STATE_UNUSE)
                .fetch_optional(&self.pool)
                .await?;
        let Some((id, code)) = first else {
            return Ok(Some(String::new()));
        };
        // An instance `save_changes`: `before_update` deletes the cached row.
        crate::db::model_cache::delete(&self.pool, &crate::db::model_cache::CLEAR_CODE, id).await?;
        crate::db::require_one(crate::db::sql::query("UPDATE clear_codes SET state = ?, updated_at = ? WHERE id = ?")
            .bind(CLEAR_CODE_STATE_USED)
            .bind(time::format(time::now()))
            .bind(id)
            .execute(&self.pool)
            .await?.rows_affected(), "update")?;
        Ok(code)
    }

    // ---- Avatar#achievement_check and friends -----------------------------

    /// `achievement_check(no, card_list, point, zero_check, loop_stop)`.
    /// `no == None` is Ruby's `false` (check every running record).
    pub fn achievement_check<'a>(
        &'a mut self,
        no: Option<Vec<i64>>,
        card_list: Option<CardList>,
        point: i64,
        zero_check: bool,
        loop_stop: bool,
    ) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let mut lists = InfoLists::default();
            let mut now_exclusion: Vec<String> = Vec::new();
            if zero_check {
                self.check_new_achievement(0, None).await?;
            }
            for ai in self.inventories().await? {
                let state = ai.lock().unwrap().state;
                let Some(ach) = self.ach(&ai).await? else {
                    // `ai.achievement` is nil: `.id` raises in the exclusion check, and
                    // `.cond_check` raises for a started record when every id is checked.
                    if !now_exclusion.is_empty() || (state == ACHIEVEMENT_STATE_START && no.is_none()) {
                        anyhow::bail!("undefined method `id' for nil:NilClass");
                    }
                    continue;
                };
                if !now_exclusion.is_empty() && now_exclusion.contains(&ach.id.to_string()) {
                    continue;
                }
                let targeted = no.as_ref().is_none_or(|n| n.contains(&ach.id));
                if state != ACHIEVEMENT_STATE_START || !targeted {
                    continue;
                }
                if !self.check_time_over(&ai).await? {
                    self.reload_inv(&ai).await?;
                    let state = ai.lock().unwrap().state;
                    if state == ACHIEVEMENT_STATE_START
                        && self.cond_check(&ach, no.as_deref(), &ai, card_list.as_ref(), point).await?
                    {
                        self.clear(&ach, &ai, card_list.clone(), loop_stop, &mut now_exclusion).await?;
                    }
                }
                let r = ai.lock().unwrap().clone();
                lists.push(Some(&ach), &r)?;
            }
            self.fire(AchEvent::Update(lists))?;
            Ok(())
        })
    }

    /// The success branch of `achievement_check`.
    async fn clear(
        &mut self,
        ach: &Achievement,
        ai: &Inv,
        card_list: Option<CardList>,
        loop_stop: bool,
        now_exclusion: &mut Vec<String>,
    ) -> anyhow::Result<()> {
        let mut notice_items: Vec<String> = Vec::new();
        for i in ach.get_items() {
            let g = |n: usize| i.get(n).copied();
            let r = self.get_treasures(g(0).unwrap_or(0), g(1).unwrap_or(0), g(3), g(2).unwrap_or(0), false).await?;
            if r != ERROR_PARTS_DUPE && self.no_event {
                // `"#{i[0]}_#{i[1]}_#{i[2]}_#{i[3]}"`: a missing entry interpolates as "".
                let s = |k: usize| g(k).map(|v| v.to_string()).unwrap_or_default();
                notice_items.push(format!("{}_{}_{}_{}", s(0), s(1), s(2), s(3)));
            } else if r != ERROR_PARTS_DUPE {
                self.fire(AchEvent::Clear([
                    ach.id,
                    g(0).unwrap_or(0),
                    g(1).unwrap_or(0),
                    g(2).unwrap_or(0),
                    g(3).unwrap_or(0),
                ]))?;
            }
        }
        if ach.get_selectable_items() {
            let mut can = 0;
            for item in self.selectable_array_of(&ach).await? {
                if item.first() == Some(&TG_AVATAR_PART) {
                    if !self.parts_dupe_check(item.get(1).copied().unwrap_or(0)).await? {
                        can += 1;
                    }
                } else {
                    can += 1;
                }
            }
            if can > 0 {
                self.write_notice(NOTICE_TYPE_GET_SELECTABLE_ITEM, &ach.id.to_string()).await?;
            }
        }
        if !notice_items.is_empty() {
            notice_items.insert(0, ach.id.to_string());
            self.write_notice(NOTICE_TYPE_ACHI_SUCC, &notice_items.join(",")).await?;
        }
        if ach.id == ROOKIE_SALE_CHECK_ACHEVEMENT_ID && self.can_sale_start().await? {
            self.write_notice(NOTICE_TYPE_SALE_START, &format!("{SALE_TYPE_ROOKIE},{ROOKIE_SALE_TIME}")).await?;
        }
        self.inv_finish(ai).await?;
        let exclusion = ach.get_exclusion_list();
        self.check_exclusion_achievement(exclusion.clone(), card_list.clone()).await?;
        for e in exclusion {
            if !now_exclusion.contains(&e) {
                now_exclusion.push(e);
            }
        }
        self.check_new_achievement(ach.id, card_list.clone()).await?;
        if ach.loop_count.unwrap_or(0) > 0 {
            if loop_stop {
                self.inv_failed(ai).await?;
                self.fire(AchEvent::Delete(ach.id))?;
            } else {
                self.inv_restart(ai).await?;
                self.fire(AchEvent::AddNew(ach.id))?;
            }
        }
        self.check_set_loop_achievement(ach.get_set_loop_list(), card_list).await?;
        if self.get_weapon_record_check {
            self.achievement_check(Some(GET_WEAPON_ACHIEVEMENT_IDS.to_vec()), None, 0, true, false).await?;
            self.get_weapon_record_check = false;
        }
        Ok(())
    }

    /// `check_new_achievement(a_id, card_list)`.
    pub fn check_new_achievement(&mut self, a_id: i64, card_list: Option<CardList>) -> BoxFut<'_, ()> {
        Box::pin(async move {
            let mut lists = InfoLists::default();
            let new_list = get_new_list(&self.pool, a_id).await?;
            for r in new_list {
                let a = Achievement::from_row(&r)?;
                if self.inventories().await?.iter().any(|ai| ai.lock().unwrap().ach_id() == a.id) {
                    continue;
                }
                let mut state = ACHIEVEMENT_STATE_START;
                if EVENT_DUEL_05.contains(&a.id) {
                    let Some(level) = self.avatar().await?.level else { anyhow::bail!("undefined method `>' for nil:NilClass") };
                    if level > LOW_AVATAR_DUEL_RECORD_LV {
                        state = ACHIEVEMENT_STATE_FAILED;
                    }
                }
                let new_ai = self.create_inv(a.id, Some(state), a.get_end_at(time::now())?).await?;
                self.progress_inheriting(&new_ai).await?;
                if state == ACHIEVEMENT_STATE_START {
                    self.fire(AchEvent::AddNew(a.id))?;
                }
                self.refresh().await?;
                if is_any_time_check(a.id) {
                    if is_chara_card_check(a.id) {
                        self.achievement_check(Some(vec![a.id]), card_list.clone(), 0, true, false).await?;
                    } else {
                        self.achievement_check(Some(vec![a.id]), None, 0, false, false).await?;
                    }
                }
                let r = new_ai.lock().unwrap().clone();
                lists.push(Some(&a), &r)?;
            }
            self.fire(AchEvent::Update(lists))?;
            Ok(())
        })
    }

    /// `check_exclusion_achievement(a_set, card_list)`.
    fn check_exclusion_achievement(&mut self, a_set: Vec<String>, card_list: Option<CardList>) -> BoxFut<'_, ()> {
        Box::pin(async move {
            if a_set.is_empty() {
                return Ok(());
            }
            for a in self.inventories().await? {
                let id = a.lock().unwrap().ach_id();
                if !a_set.contains(&id.to_string()) {
                    continue;
                }
                self.inv_failed(&a).await?;
                self.fire(AchEvent::Delete(id))?;
                self.refresh().await?;
                if is_chara_card_check(id) {
                    self.achievement_check(Some(vec![id]), card_list.clone(), 0, true, false).await?;
                } else {
                    self.achievement_check(None, None, 0, true, false).await?;
                }
            }
            Ok(())
        })
    }

    /// `check_set_loop_achievement(a_set, card_list)`.
    fn check_set_loop_achievement(&mut self, a_set: Vec<String>, card_list: Option<CardList>) -> BoxFut<'_, ()> {
        Box::pin(async move {
            if a_set.is_empty() {
                return Ok(());
            }
            for a in self.inventories().await? {
                let id = a.lock().unwrap().ach_id();
                if a_set.contains(&id.to_string()) {
                    self.inv_detach(&a, false).await?;
                    self.fire(AchEvent::Drop(id))?;
                }
            }
            let new_id = a_set.iter().map(|s| ruby_to_i(s)).min().unwrap_or(0);
            let new_ai = self.create_inv(new_id, None, None).await?;
            self.progress_inheriting(&new_ai).await?;
            self.fire(AchEvent::AddNew(new_id))?;
            self.refresh().await?;
            if is_chara_card_check(new_id) {
                self.achievement_check(Some(vec![new_id]), card_list, 0, true, false).await?;
            } else {
                self.achievement_check(None, None, 0, true, false).await?;
            }
            Ok(())
        })
    }

    /// `achievement_check(n)` with an Integer `n`, as `cs_achievement_special_clear_check`
    /// passes it: `no.include?` raises at the first running record.
    pub async fn achievement_check_integer(&mut self) -> anyhow::Result<()> {
        self.check_new_achievement(0, None).await?;
        for ai in self.inventories().await? {
            if ai.lock().unwrap().state == ACHIEVEMENT_STATE_START {
                anyhow::bail!("undefined method `include?' for Integer");
            }
        }
        self.achievement_check(Some(Vec::new()), None, 0, false, false).await
    }

    /// `AchievementInventory#is_end`.
    fn inv_is_end(r: &InvRow) -> bool {
        match r.end_at.as_deref() {
            None => true,
            Some(e) => time::parse(e).is_some_and(|e| e < time::now()),
        }
    }

    /// `check_set_end_at_records`: once one daily record has expired, every
    /// daily record is dropped.
    pub async fn check_set_end_at_records(&mut self) -> anyhow::Result<()> {
        let mut invs = self.inventories().await?;
        invs.sort_by_key(|a| a.lock().unwrap().ach_id());
        let mut drop = Vec::new();
        let mut reset = false;
        for ai in invs {
            let r = ai.lock().unwrap().clone();
            if DAILY_ACHIEVEMENT_IDS.contains(&r.ach_id()) {
                reset |= Self::inv_is_end(&r);
                drop.push(ai);
            }
        }
        if reset {
            for ai in drop {
                self.inv_detach(&ai, false).await?;
                let id = ai.lock().unwrap().ach_id();
                self.fire(AchEvent::Drop(id))?;
            }
        }
        Ok(())
    }

    /// `all_week_record_check` (`CONDITIONS_DAILY_ACHIEVEMENT_FLAG` is false
    /// and `DAILY_ACHIEVEMENT_CHECK_IDS` empty in the shipped locale).
    pub async fn all_week_record_check(&mut self) -> anyhow::Result<()> {
        self.week_record_check(&WEEK_DUEL_ACHIEVEMENT_CHECK_IDS, &WEEK_DUEL_ACHIEVEMENT_IDS).await?;
        self.week_record_check(&WEEK_QUEST_ACHIEVEMENT_CHECK_IDS, &WEEK_QUEST_ACHIEVEMENT_IDS).await
    }

    /// `week_record_check(check_list, all_list)`: keeps one record of the
    /// chain running until tomorrow, moving on to the next one after a clear.
    async fn week_record_check(&mut self, check_list: &[i64], all_list: &[i64]) -> anyhow::Result<()> {
        let Some(&first) = check_list.first() else { return Ok(()) };
        let day = |t: NaiveDateTime| t.date().and_hms_opt(0, 0, 0).unwrap() + chrono::Duration::days(1);
        let next_end_at = day(time::now()) + chrono::Duration::seconds(LOGIN_BONUS_OFFSET_TIME);
        let mut invs = self.inventories().await?;
        invs.sort_by_key(|a| a.lock().unwrap().ach_id());
        let mut records: Vec<Inv> =
            invs.into_iter().filter(|a| all_list.contains(&a.lock().unwrap().ach_id())).collect();
        let mut new_ai = None;
        if records.is_empty() {
            new_ai = Some(self.create_inv(first, None, Some(next_end_at)).await?);
        } else {
            let last = records.last().unwrap().lock().unwrap().clone();
            if Self::inv_is_end(&last) {
                let mut reset = true;
                if last.state == ACHIEVEMENT_STATE_FINISH {
                    let Some(last_end) = last.end_at.as_deref().and_then(time::parse) else {
                        anyhow::bail!("week_record_check: finished record without end_at");
                    };
                    let check_end_at = crate::rtime::next_day_utc(&last_end)
                        .ok_or_else(|| anyhow::anyhow!("invalid date"))?
                        + chrono::Duration::seconds(LOGIN_BONUS_OFFSET_TIME + 1);
                    if check_end_at > next_end_at {
                        let next_idx =
                            check_list.iter().rposition(|id| *id == last.ach_id()).map_or(0, |i| i + 1);
                        let next = check_list.get(next_idx).filter(|_| next_idx != 0).copied();
                        if let Some(next) = next.filter(|n| n <= check_list.last().unwrap()) {
                            new_ai = Some(self.create_inv(next, None, Some(next_end_at)).await?);
                            reset = false;
                        }
                    }
                }
                if reset {
                    let ids: Vec<i64> = records.iter().map(|r| r.lock().unwrap().ach_id()).collect();
                    for r in records.drain(..) {
                        self.inv_detach(&r, false).await?;
                    }
                    self.events.extend(ids.into_iter().map(AchEvent::Drop));
                    new_ai = Some(self.create_inv(first, None, Some(next_end_at)).await?);
                }
            }
        }
        if let Some(ai) = new_ai {
            let id = ai.lock().unwrap().ach_id();
            self.fire(AchEvent::AddNew(id))?;
            records.push(ai);
        }
        let mut lists = InfoLists::default();
        for ai in &records {
            let a = self.ach(ai).await?;
            let r = ai.lock().unwrap().clone();
            lists.push(a.as_ref(), &r)?;
        }
        self.fire(AchEvent::Update(lists))?;
        Ok(())
    }

    /// `get_achievement_info_set` (refreshes first).
    pub async fn info_set(&mut self) -> anyhow::Result<[String; 5]> {
        self.refresh().await?;
        let mut lists = InfoLists::default();
        for p in self.inventories().await? {
            let a = self.ach(&p).await?;
            let r = p.lock().unwrap().clone();
            lists.push(a.as_ref(), &r)?;
        }
        Ok(lists.strings())
    }

    /// `Avatar#cleared_achievement_progress_update`: `Achievement#progress_update`
    /// of every inventory that is not in progress any more.
    pub async fn cleared_achievement_progress_update(&mut self) -> anyhow::Result<()> {
        for inv in self.inventories().await? {
            self.reload_inv(&inv).await?;
            if inv.lock().unwrap().state == ACHIEVEMENT_STATE_START {
                continue;
            }
            if self.check_time_over(&inv).await? {
                continue;
            }
            // `Achievement[ai.achievement_id]`
            let ach_id = inv.lock().unwrap().ach_id();
            let Some(ach) = self.ach_lookup(ach_id).await? else { continue };
            let Some(c) = condition(ach.cond.unwrap_or(0)) else { continue };
            if !c.any_time {
                continue;
            }
            match c.check.as_str() {
                // card_list is nil here.
                "chara_card_check" => anyhow::bail!("undefined method `[]' for nil:NilClass"),
                // inv.progress += 0. save_changes writes nothing, so the inventory
                // still holds the dataset `ai.refresh` memoised, Marshal fails and
                // Dalli logs it and stores nothing: the cache entry is left as is.
                "event_point_check" => {
                    // `nil + 0` raises first.
                    inv.lock().unwrap().progress("+")?;
                }
                // The raw success_cond, zero included.
                _ => {
                    self.run_check(&c.check, &c.args, &inv, ach.success_cond).await?;
                }
            }
        }
        Ok(())
    }

    // ---- Achievement#cond_check -------------------------------------------

    async fn cond_check(
        &mut self,
        ach: &Achievement,
        no: Option<&[i64]>,
        inv: &Inv,
        card_list: Option<&CardList>,
        add_point: i64,
    ) -> anyhow::Result<bool> {
        let cond = ach.cond.unwrap_or(0);
        let Some(c) = condition(cond) else {
            return Ok(false);
        };
        if !(c.any_time || no.is_some_and(|n| n.contains(&cond))) {
            return Ok(false);
        }
        if inv.lock().unwrap().state != ACHIEVEMENT_STATE_START {
            return Ok(false);
        }
        let s_cond = ach.success_cond.filter(|s| *s > 0);
        match c.check.as_str() {
            "chara_card_check" => match card_list {
                Some(cl) => self.chara_card_check(&c.args, inv, cl).await,
                None => Ok(false),
            },
            // Additive record without a clear condition; only checked with points.
            "event_point_check" => {
                if add_point > 0 {
                    self.add_progress(inv, add_point).await?;
                    self.cache_check_inv(inv).await?;
                }
                Ok(false)
            }
            _ => self.run_check(&c.check, &c.args, inv, s_cond).await,
        }
    }

    async fn run_check(&mut self, check: &str, v: &Value, inv: &Inv, s_cond: Option<i64>) -> anyhow::Result<bool> {
        let av = self.avatar().await?;
        let ach_id = inv.lock().unwrap().ach_id();
        Ok(match check {
            "level_check" => {
                let l = self.set_progress_opt(inv, av.level).await?;
                l >= vi(v)
            }
            "duel_win_check" => {
                let w = self.set_progress_opt(inv, av.win).await?;
                w >= vi(v)
            }
            "quest_clear_check" => {
                let f = self.get_quest_flag(vi(v), &av).await?;
                let f = self.set_progress_opt(inv, f).await?;
                f >= vi(v)
            }
            "friend_num_check" => {
                let n = self.confirmed_friend_num(&av).await?;
                self.set_progress(inv, n).await?;
                n >= vi(v)
            }
            "item_num_check" => {
                let n = self.item_count(vi(&v[0])).await?;
                self.set_progress(inv, n).await?;
                n >= vi(&v[1])
            }
            "halloween_check" => {
                let qids: Vec<(Option<i64>,)> = crate::db::sql::query_as(
                    "SELECT i.quest_id FROM avatar_quest_inventories i \
                     WHERE i.avatar_id = ? AND i.status IN (?, ?) ORDER BY i.id",
                )
                .bind(self.avatar_id)
                .bind(QS_NEW)
                .bind(QS_UNSOLVE)
                .fetch_all(&self.pool)
                .await?;
                // `qi.quest.rarity`
                let mut rarities: Vec<(Option<i64>,)> = Vec::new();
                for (qid,) in qids {
                    let Some(q) = crate::db::model_cache::lookup_opt(&self.pool, &crate::db::model_cache::QUEST, qid).await? else {
                        anyhow::bail!("undefined method `rarity' for nil:NilClass")
                    };
                    rarities.push((q.get("rarity")?,));
                }
                let want = ints(v);
                let mut r: Vec<i64> = Vec::new();
                for (x,) in rarities {
                    let x = x.unwrap_or(0);
                    if want.contains(&x) && !r.contains(&x) {
                        r.push(x);
                    }
                }
                self.set_progress(inv, r.len() as i64).await?;
                let mut w = want.clone();
                w.sort();
                r.sort();
                w == r
            }
            "item_check" => {
                let mut ret = false;
                for i in ints(v) {
                    if self.item_count(i).await? > 0 {
                        ret = true;
                    }
                }
                ret
            }
            "item_complete_check" => {
                let mut cnt = 0;
                let mut ret = true;
                for i in ints(v) {
                    if self.item_count(i).await? == 0 {
                        ret = false;
                    } else {
                        cnt += 1;
                    }
                }
                self.set_progress(inv, cnt).await?;
                ret
            }
            "item_calc_check" => {
                let mut count = 0;
                for i in ints(&v[0]) {
                    count += self.item_count_no_refresh(i).await?;
                }
                self.set_progress(inv, count).await?;
                count >= vi(&v[1])
            }
            "item_set_calc_check" => {
                let mut ret = true;
                let mut cnt = 0;
                for (idx, i) in ints(&v[0]).into_iter().enumerate() {
                    let mut num = self.item_count(i).await?;
                    if num < vi(&v[1]) {
                        ret = false;
                    }
                    num = num.min(ITEM_SET_CALC_CHECK_COMP_NUM);
                    cnt |= num << (ITEM_SET_CALC_CHECK_SHIFT_BIT * idx as i64);
                }
                self.set_progress(inv, cnt).await?;
                ret
            }
            "chara_card_deck_check" => {
                let want = ints(v);
                // `avatar.chara_card_decks` (cached), each deck's `cards_id` refreshing it.
                let decks: Vec<(i64,)> = self.deck_ids().await?.into_iter().map(|d| (d,)).collect();
                let mut ret = false;
                for (deck_id,) in decks.into_iter().skip(1) {
                    self.reload_deck(deck_id).await?;
                    // `cards_id`: `cards` sorts by position (a nil position with two or
                    // more hits the `positon=` typo) and drops missing chara cards.
                    let invs: Vec<(Option<i64>, Option<i64>)> = crate::db::sql::query_as(
                        "SELECT chara_card_id, position FROM card_inventories WHERE chara_card_deck_id = ? ORDER BY position, id",
                    )
                    .bind(deck_id)
                    .fetch_all(&self.pool)
                    .await?;
                    if invs.len() > 1 && invs.iter().any(|r| r.1.is_none()) {
                        anyhow::bail!("undefined method `positon=' for CardInventory");
                    }
                    let ids: Vec<i64> = crate::db::avatar::deck_cards_of(&self.pool, invs.into_iter().map(|r| r.0).collect())
                        .await?
                        .into_iter()
                        .flatten()
                        .map(|c| c.id)
                        .collect();
                    ret = ids == want;
                    if ret {
                        break;
                    }
                }
                ret
            }
            "quest_point_check" => {
                let p = self.set_progress_opt(inv, av.quest_point).await?;
                p >= s_cond.unwrap_or(vi(v))
            }
            "weapon_multi_num_check" => {
                let list = ints(&v[0]);
                // get_some_weapon_list: `refresh if r`, then nil for an empty list (`nil.each` raises).
                self.refresh().await?;
                if list.is_empty() {
                    anyhow::bail!("undefined method `each' for nil:NilClass");
                }
                let mut kinds: Vec<i64> = Vec::new();
                if !list.is_empty() {
                    let rows: Vec<(Option<i64>,)> = crate::db::sql::query_as(&format!(
                        "SELECT s.card_id FROM chara_card_slot_inventories s JOIN chara_card_decks d ON d.id = s.chara_card_deck_id \
                         WHERE d.avatar_id = ? AND s.kind = ? AND s.card_id IN ({}) ORDER BY s.id",
                        list.iter().map(i64::to_string).collect::<Vec<_>>().join(",")
                    ))
                    .bind(self.avatar_id)
                    .bind(SCT_WEAPON)
                    .fetch_all(&self.pool)
                    .await?;
                    for (c,) in rows {
                        let c = c.unwrap_or(0);
                        if !kinds.contains(&c) {
                            kinds.push(c);
                        }
                    }
                }
                self.set_progress(inv, kinds.len() as i64).await?;
                kinds.len() as i64 >= s_cond.unwrap_or(vi(&v[1]))
            }
            "raid_all_damage_check" => {
                // ProfoundLog.filter(avatar_id).select_append{sum(damage)}.filter{created_at > inv.created_at}.all.first:
                // the filter is SQL against the literal of the loaded Time, and only the
                // one aggregate row (its bare datetime columns) is converted.
                let (since, progress) = {
                    let r = inv.lock().unwrap();
                    (crate::db::time_literal(&r.created_at), r.progress.clone())
                };
                // SQLite's bare columns next to an aggregate come from some row; MySQL and PostgreSQL
                // need an aggregate there (the values are only checked as times).
                let sql = if self.pool.is_sqlite() {
                    "SELECT sum(damage) AS sum_damage, created_at, updated_at FROM profound_logs WHERE avatar_id = ? AND created_at > ?"
                } else {
                    "SELECT sum(damage) AS sum_damage, max(created_at), max(updated_at) FROM profound_logs WHERE avatar_id = ? AND created_at > ?"
                };
                let (sum, _, _): (Option<i64>, crate::db::DbTime, crate::db::DbTime) = crate::db::sql::query_as(sql)
                .bind(self.avatar_id)
                .bind(since)
                .fetch_one(&self.pool)
                .await?;
                // sum() of no rows (or only NULLs) is NULL: the progress stays.
                let set = sum.map(BigInt::from).or(progress);
                let Some(set) = set else { anyhow::bail!("undefined method `>=' for nil:NilClass") };
                self.set_progress(inv, set.clone()).await?;
                set >= BigInt::from(s_cond.unwrap_or(vi(v)))
            }
            "created_days_check" => {
                let Some(created) = av.created_at.as_deref().and_then(time::parse) else {
                    anyhow::bail!("can't convert nil into an exact number")
                };
                // `(now - created_at).divmod(86400).first`: Float divmod floors (-0.5 s is day -1).
                let d = crate::rtime::RTime::from(time::now()).minus(&created);
                // Float#divmod makes the quotient an Integer: Infinity or NaN raises.
                let q = time::float_divmod(d, 86400.0).0;
                let Some(days) = crate::rtime::float_to_i(q) else {
                    anyhow::bail!(if q.is_nan() { "NaN" } else if q > 0.0 { "Infinity" } else { "-Infinity" })
                };
                self.set_progress(inv, days.clone()).await?;
                days >= BigInt::from(s_cond.unwrap_or(vi(v)))
            }
            "event_point_cnt_check" => {
                // The inventory event_point_check cached (its progress then); on a
                // miss `avatar.get_achievement` goes to method_missing and raises.
                let key = format!("achi_check_inv:{}_{}", self.avatar_id, vi(&v[0]));
                let Some(c) = crate::db::cache::get_r(&self.pool, &key).await? else {
                    anyhow::bail!("undefined method `get_achievement'");
                };
                // `check_inv.progress`
                let p = match c.ivar_value("progress").map(crate::db::rmarshal::RVal::inner) {
                    Some(crate::db::rmarshal::RVal::Int(n)) => Some(n.clone()),
                    Some(crate::db::rmarshal::RVal::Nil) => None,
                    _ => anyhow::bail!("undefined method `progress'"),
                };
                // `inv.progress = check_inv.progress` may set nil, and `nil >= n` raises.
                if p.is_none() {
                    let changed = inv.lock().unwrap().progress.take().is_some();
                    if changed {
                        self.save_inv(inv, &["progress"]).await?;
                    }
                } else if let Some(p) = p {
                    self.set_progress(inv, p).await?;
                }
                inv.lock().unwrap().progress(">=")? >= BigInt::from(s_cond.unwrap_or(vi(&v[1])))
            }
            "item_full_num_check" => {
                let n = self.full_item_count(vi(&v[0])).await?;
                self.set_progress(inv, n).await?;
                n >= vi(&v[1])
            }
            "item_later_num_check" | "item_later_calc_check" => {
                let ids = if check == "item_later_num_check" { vec![vi(&v[0])] } else { ints(&v[0]) };
                let since = inv.lock().unwrap().created_at.clone();
                let n = self.item_count_later(&ids, since.as_deref()).await?;
                self.set_progress(inv, n).await?;
                n >= vi(&v[1])
            }
            // Counter records: each check is one more occurrence.
            "quest_no_clear_check"
            | "duel_clear_check"
            | "duel_clear_win_check"
            | "quest_present_check"
            | "record_clear_check" => {
                let p = self.add_progress(inv, 1).await?;
                let ret = p >= BigInt::from(vi(v));
                if ret && check == "quest_no_clear_check" && RARE_CARD_RECORD_IDS.contains(&ach_id) {
                    self.achievement_check(Some(vec![345]), None, 0, true, false).await?;
                }
                ret
            }
            "get_rare_card_check" => {
                // Rare cards (rarity 6 to 10, ids 1 to 1000) put in the binder or
                // the next three decks since the record's event started
                // (compared as text; no start: nothing matches).
                let binder = self.binder_id().await?;
                let start = self.ach(inv).await?.and_then(|a| a.event_start_at).as_deref().and_then(time::parse).map(|t| time::format_wide(&t));
                let c: i64 = crate::db::sql::query_scalar(
                    "SELECT COUNT(*) FROM card_inventories i JOIN chara_cards c ON c.id = i.chara_card_id \
                     WHERE i.chara_card_deck_id >= ? AND i.chara_card_deck_id <= ? AND CAST(i.created_at AS varchar(255)) >= ? \
                     AND c.rarity >= 6 AND c.rarity <= 10 AND c.id >= 1 AND c.id <= 1000",
                )
                .bind(binder)
                .bind(binder + 3)
                .bind(start)
                .fetch_one(&self.pool)
                .await?;
                c >= vi(v)
            }
            "get_card_level_check" => self.add_progress(inv, 1).await? >= BigInt::from(vi(&v[3])),
            "week_duel_clear_check"
            | "get_weapon_check"
            | "week_quest_clear_check"
            | "find_raid_profound"
            | "raid_btl_cnt"
            | "multi_quest_clear_check"
            | "invite_count_check"
            | "raid_boss_defeat_check"
            | "get_part_check"
            | "daily_record_clear_check"
            | "other_raid_btl_cnt"
            | "use_item_check"
            | "self_raid_claer_check" => self.add_progress(inv, 1).await? >= BigInt::from(s_cond.unwrap_or(vi(v))),
            "other_duel_cnt_check" => {
                // duel_foe_avatar_get_cache: the distinct opponents in MatchLog since
                // RECORD_OTHER_AVATAR_DUEL_CHECK_START (Time.new(2115,9,16,13,0).utc).
                let start = crate::time::local_to_utc(2115, 9, 16, 13, 0);
                let id = Some(self.avatar_id);
                let logs: Vec<(Option<i64>, Option<i64>)> = crate::db::sql::query_as(
                    "SELECT a_avatar_id, b_avatar_id FROM match_logs WHERE (a_avatar_id IS ? OR b_avatar_id IS ?) AND start_at > ?",
                )
                .bind(id)
                .bind(id)
                .bind(crate::time::format(start))
                .fetch_all(&self.pool)
                .await?;
                let mut others: Vec<Option<i64>> = Vec::new();
                for (a, b) in logs {
                    let o = if id == a { b } else { a };
                    if !others.contains(&o) {
                        others.push(o);
                    }
                }
                let progress = others.len() as i64;
                self.set_progress(inv, progress).await?;
                progress >= s_cond.unwrap_or(vi(v))
            }
            other => {
                tracing::warn!("achievement {ach_id}: condition {other} not ported yet");
                false
            }
        })
    }

    /// `chara_card_check`.
    async fn chara_card_check(&self, v: &Value, inv: &Inv, card_list: &CardList) -> anyhow::Result<bool> {
        let mut r_list: HashMap<i64, i64> = HashMap::new();
        for c in &card_list.list {
            *r_list.entry(*c).or_insert(0) += 1;
        }
        let progress = inv.lock().unwrap().progress.clone();
        let conds = arr(v);
        let mut ret = 0;
        let mut cnt = 0;
        for (c, i) in conds.iter().enumerate() {
            let (card, need) = (vi(&i[0]), vi(&i[1]));
            let shift = CHARA_CARD_CHECK_SHIFT_BIT * c as i64;
            if card_list.is_update {
                let Some(progress) = progress.as_ref() else { anyhow::bail!("undefined method `&' for nil:NilClass") };
                let num = (progress & (BigInt::from(CHARA_CARD_CHECK_COMP_NUM) << shift as usize)) >> shift as usize;
                *r_list.entry(card).or_insert(0) += num_traits::ToPrimitive::to_i64(&num).unwrap_or(0);
            }
            let mut set_cnt = 0;
            if let Some(&have) = r_list.get(&card) {
                if have >= need {
                    ret += 1;
                }
                set_cnt = have.min(need);
            }
            cnt |= set_cnt << shift;
        }
        self.set_progress(inv, cnt).await?;
        Ok(ret == conds.len())
    }

    // ---- avatar helpers used by the checks --------------------------------

    /// `item_count(item_id)`: `refresh if r` first.
    async fn item_count(&mut self, item_id: i64) -> anyhow::Result<i64> {
        self.refresh().await?;
        self.item_count_no_refresh(item_id).await
    }

    /// `item_count(id, false)`: no `refresh`.
    async fn item_count_no_refresh(&mut self, item_id: i64) -> anyhow::Result<i64> {
        let (n,): (i64,) = crate::db::sql::query_as(
            "SELECT COUNT(*) FROM item_inventories WHERE avatar_id = ? AND state = ? AND avatar_item_id = ?",
        )
        .bind(self.avatar_id)
        .bind(ITEM_STATE_NOT_USE)
        .bind(item_id)
        .fetch_one(&self.pool)
        .await?;
        Ok(n)
    }

    /// `full_item_count(item_id)`: `refresh if r` first.
    async fn full_item_count(&mut self, item_id: i64) -> anyhow::Result<i64> {
        self.refresh().await?;
        // `ItemInventory.filter(:avatar_id).all`: every row is loaded (and converted)
        let rows: Vec<(i64, Option<i64>)> = crate::db::sql::query_as("SELECT id, avatar_item_id FROM item_inventories WHERE avatar_id = ?")
            .bind(self.avatar_id)
            .fetch_all(&self.pool)
            .await?;
        crate::db::times_ok(&self.pool, "item_inventories", &rows.iter().map(|r| r.0).collect::<Vec<_>>()).await?;
        Ok(rows.iter().filter(|r| r.1 == Some(item_id)).count() as i64)
    }

    /// `(set_)item_count_later`: `refresh if r` first.
    async fn item_count_later(&mut self, ids: &[i64], since: Option<&str>) -> anyhow::Result<i64> {
        self.refresh().await?;
        let since = since.and_then(time::parse);
        // `ItemInventory.filter(:avatar_id).and(:state).all`
        let rows: Vec<(i64, Option<i64>, crate::db::DbTime)> =
            crate::db::sql::query_as("SELECT id, avatar_item_id, created_at FROM item_inventories WHERE avatar_id = ? AND state = ?")
                .bind(self.avatar_id)
                .bind(ITEM_STATE_NOT_USE)
                .fetch_all(&self.pool)
                .await?;
        crate::db::times_ok(&self.pool, "item_inventories", &rows.iter().map(|r| r.0).collect::<Vec<_>>()).await?;
        let mut n = 0;
        for (_, id, at) in rows {
            // `list.include?(i.avatar_item_id) && i.created_at > check_at`
            if !id.is_some_and(|id| ids.contains(&id)) {
                continue;
            }
            let Some(at) = at.0.as_deref().and_then(time::parse) else {
                anyhow::bail!("undefined method `>' for nil:NilClass")
            };
            let Some(since) = since.as_ref() else { anyhow::bail!("comparison of Time with nil failed") };
            if at > *since {
                n += 1;
            }
        }
        Ok(n)
    }

    /// `get_quest_flag(quest_map_id)`.
    async fn get_quest_flag(&self, map_id: i64, av: &AvatarCols) -> anyhow::Result<Option<i64>> {
        use crate::db::avatar::{AvatarState, QUEST_CHARA_VOTE_ID, QUEST_EVENT_ID, QUEST_TUTORIAL_ID};
        const QUEST_CHARA_VOTE_MAP_START: i64 = 5000;
        let event = if map_id < crate::db::avatar::QUEST_TUTORIAL_MAP_START {
            return Ok(av.quest_flag);
        } else if map_id < crate::db::avatar::QUEST_EVENT_MAP_START {
            QUEST_TUTORIAL_ID
        } else if map_id < QUEST_CHARA_VOTE_MAP_START {
            QUEST_EVENT_ID
        } else {
            QUEST_CHARA_VOTE_ID
        };
        // `eqf_inv.quest_flag`, the raw column.
        Ok(AvatarState::event_flag_opt(&self.pool, self.avatar_id, event).await?.0)
    }

    /// `player.confirmed_friend_num`.
    async fn confirmed_friend_num(&self, av: &AvatarCols) -> anyhow::Result<i64> {
        let pid = av.player_id.unwrap_or(0);
        let server_type: Option<(Option<i64>,)> =
            crate::db::sql::query_as("SELECT server_type FROM players WHERE id IS ?").bind(av.player_id).fetch_optional(&self.pool).await?;
        // `avatar.player` is nil: `nil.confirmed_friend_num` raises.
        let Some((st,)) = server_type else { anyhow::bail!("undefined method `confirmed_friend_num' for nil:NilClass") };
        // `avatar.player` loads the whole row
        crate::db::times_ok(&self.pool, "players", &[pid]).await?;
        crate::db::social::get_link_cache(&self.pool, Some(pid)).await?;
        // `filter(:server_type=>nil)` is `IS NULL`.
        let (n,): (i64,) = crate::db::sql::query_as(
            "SELECT COUNT(*) FROM friend_links WHERE (relating_player_id = ? OR related_player_id = ?) \
             AND friend_type = 1 AND server_type IS ?",
        )
        .bind(pid)
        .bind(pid)
        .bind(st)
        .fetch_one(&self.pool)
        .await?;
        Ok(n)
    }

    /// `can_sale_start`.
    async fn can_sale_start(&self) -> anyhow::Result<bool> {
        let av = self.avatar().await?;
        Ok(av
            .created_at
            .as_deref()
            .and_then(time::parse)
            .is_some_and(|c| time::now() <= c + chrono::Duration::seconds(ROOKIE_SALE_START_COND_AT_TIME)))
    }

    /// `write_notice(type, body)` (refreshes first).
    pub(crate) async fn write_notice(&mut self, kind: i64, body: &str) -> anyhow::Result<()> {
        self.refresh().await?;
        let b = format!("{kind}:{body}");
        let now = time::format(time::now());
        let an: Option<(i64, Option<String>)> =
            crate::db::sql::query_as("SELECT id, body FROM avatar_notices WHERE avatar_id = ? ORDER BY id LIMIT 1")
                .bind(self.avatar_id)
                .fetch_optional(&self.pool)
                .await?;
        match an {
            Some((id, old)) => {
                // `an.body == ""` is false for nil, then `nil += ...` raises.
                let Some(old) = old else { anyhow::bail!("undefined method `+' for nil:NilClass") };
                let new = if old.is_empty() { b } else { format!("{old}|{b}") };
                self.notice_seen = Some(Some((id, new.clone())));
                // An instance `save_changes`: `before_update` deletes the cached row.
                crate::db::model_cache::delete(&self.pool, &crate::db::model_cache::AVATAR_NOTICE, id).await?;
                crate::db::require_one(crate::db::sql::query("UPDATE avatar_notices SET body = ?, updated_at = ? WHERE id = ?")
                    .bind(new)
                    .bind(&now)
                    .bind(id)
                    .execute(&self.pool)
                    .await?.rows_affected(), "update")?;
            }
            None => {
                self.notice_seen = Some(None);
                let (st_c, st_u) = crate::time::save_stamps();
                crate::db::sql::query("INSERT INTO avatar_notices (avatar_id, body, created_at, updated_at) VALUES (?, ?, ?, ?)")
                    .bind(self.avatar_id)
                    .bind(b)
                    .bind(&st_c)
                    .bind(&st_u)
                    .execute(&self.pool)
                    .await?;
            }
        }
        Ok(())
    }

    /// `Model[id]` of a cached master table is truthy.
    async fn exists(&self, table: &str, id: i64) -> anyhow::Result<bool> {
        let m = crate::db::model_cache::by_table(table).unwrap();
        Ok(crate::db::model_cache::lookup(&self.pool, m, id).await?.is_some())
    }

    /// `binder.id` (first deck).
    async fn binder_id(&mut self) -> anyhow::Result<i64> {
        // `chara_card_decks[0]` (the list stays loaded); nil for an avatar
        // without decks: `nil.id` raises.
        match self.deck_ids().await?.first() {
            Some(&r) => Ok(r),
            None => anyhow::bail!("undefined method `id' for nil:NilClass"),
        }
    }

    // ---- rewards ----------------------------------------------------------

    /// `get_own_vanguard_card_id`: the first chara of the duel deck (rental
    /// cards skipped), 1 for another kind, else a random gem man.
    async fn get_own_vanguard_card_id(&mut self) -> anyhow::Result<i64> {
        const CC_KIND_CHARA: i64 = 0;
        const CC_KIND_REBORN_CHARA: i64 = 8;
        const CC_KIND_RENTAL: i64 = 12;
        const CC_KIND_EPISODE: i64 = 13;
        // duel_deck refreshes the avatar.
        self.refresh().await?;
        let cur: Option<(Option<i64>,)> =
            crate::db::sql::query_as("SELECT current_deck FROM avatars WHERE id = ?").bind(self.avatar_id).fetch_optional(&self.pool).await?;
        // `chara_card_decks[current_deck]`: nil raises.
        let cur = match cur {
            Some((c,)) => c.ok_or_else(|| anyhow::anyhow!("no implicit conversion from nil to integer"))?,
            None => 0,
        };
        let decks: Vec<(i64,)> = self.deck_ids().await?.into_iter().map(|d| (d,)).collect();
        let idx = if cur < 0 { cur + decks.len() as i64 } else { cur };
        let Some(deck) = usize::try_from(idx).ok().and_then(|i| decks.get(i)) else {
            anyhow::bail!("undefined method `cards' for nil:NilClass")
        };
        // `duel_deck.cards` refreshes the deck object.
        self.reload_deck(deck.0).await?;
        let invs: Vec<(Option<i64>, Option<i64>)> = crate::db::sql::query_as(
            "SELECT i.chara_card_id, i.position FROM card_inventories i WHERE i.chara_card_deck_id = ? ORDER BY i.position, i.id",
        )
        .bind(deck.0)
        .fetch_all(&self.pool)
        .await?;
        // `CharaCardDeck#cards`: the sort compares only with two or more, and a nil position hits the `positon=` typo.
        if invs.len() > 1 && invs.iter().any(|r| r.1.is_none()) {
            anyhow::bail!("undefined method `positon=' for CardInventory");
        }
        let invs: Vec<(Option<i64>,)> = invs.into_iter().map(|r| (r.0,)).collect();
        // `duel_deck.cards`: `CharaCard[...]` of each inventory.
        let cards: Vec<(i64, Option<i64>)> = crate::db::avatar::deck_cards_of(&self.pool, invs.into_iter().map(|r| r.0).collect())
            .await?
            .into_iter()
            .flatten()
            .map(|c| (c.id, c.kind))
            .collect();
        let mut van_id = 0;
        for (id, kind) in cards {
            match kind {
                Some(CC_KIND_CHARA | CC_KIND_REBORN_CHARA | CC_KIND_EPISODE) => {
                    van_id = id;
                    break;
                }
                Some(CC_KIND_RENTAL) => continue,
                _ => van_id = 1,
            }
        }
        if van_id == 0 {
            // get_gem_man_id
            van_id = crate::rule::rng::kernel_below(5) as i64 * 10 + 1;
        }
        Ok(van_id)
    }

    /// `get_own_card(lv, num)`: cards of the duel deck's first chara at level `lv`.
    pub async fn get_own_card(&mut self, lv: &Lit, num: &Lit) -> anyhow::Result<()> {
        const RENAME_CHARACTORS: [i64; 1] = [9];
        let vid = self.get_own_vanguard_card_id().await?;
        let Some(van) = crate::db::avatar::chara_card(&self.pool, vid).await? else { return Ok(()) };
        let (kind, charactor_id) = (van.kind, van.charactor_id);
        let name: Option<String> = van.row.get("name")?;
        // `kind == CC_KIND_CHARA ? charactor_id : base_charactor_id`.
        let cid = match kind {
            Some(0) => charactor_id,
            Some(crate::db::avatar::CC_KIND_REBORN_CHARA) => {
                // `unlight_charactor_id`: `nil > offset` raises.
                let Some(c) = charactor_id else { anyhow::bail!("undefined method `>' for nil:NilClass") };
                let off = crate::db::avatar::CHARACTOR_ID_OFFSET_REBORN;
                Some(if c > off { c - off } else { c })
            }
            _ => van.parent(&self.pool).await?,
        };
        let cname = if cid.is_some_and(|c| RENAME_CHARACTORS.contains(&c)) {
            let c: Option<Option<String>> =
                crate::db::model_cache::col(&self.pool, &crate::db::model_cache::CHARACTOR, cid.unwrap(), "name").await?;
            c.ok_or_else(|| anyhow::anyhow!("undefined method `name' for nil:NilClass"))?
        } else {
            name
        };
        // `[:level, lv]`: `level = lv`, `level IS NULL` for nil, `level IN (...)` for an Array.
        let mut binds: Vec<IntBind> = Vec::new();
        let level = match lv {
            Lit::Nil => "level IS NULL".to_string(),
            Lit::Sym(s) => anyhow::bail!("SQLite3::SQLException: no such column: {s}"),
            Lit::Arr(a) if a.is_empty() => "(1 = 0)".to_string(),
            Lit::Arr(a) => {
                // `level IN (e, ...)`: each element is its literal (`[[2]]` is `((2))`).
                for e in a {
                    match e.sql_literal() {
                        IntBind::Err(m) => anyhow::bail!(m),
                        b => binds.push(b),
                    }
                }
                format!("level IN ({})", vec!["?"; a.len()].join(", "))
            }
            other => {
                match other.sql_literal() {
                    IntBind::Err(m) => anyhow::bail!(m),
                    b => binds.push(b),
                }
                "level = ?".to_string()
            }
        };
        let sql = format!(
            "SELECT id FROM chara_cards WHERE name IS ? AND {level} AND rarity >= 1 AND rarity <= 5 AND charactor_id IS ? ORDER BY id LIMIT 1"
        );
        let mut q = crate::db::sql::query_as::<(i64,)>(&sql).bind(cname);
        for b in binds {
            q = match b {
                IntBind::Int(i) => q.bind(i),
                IntBind::Text(t) => q.bind(t),
                IntBind::Null => q.bind(None::<i64>),
                IntBind::Err(m) => anyhow::bail!(m),
            };
        }
        let own = q.bind(cid).fetch_optional(&self.pool).await?;
        if let Some((own,)) = own {
            let num = match num {
                Lit::Int(n) => *n,
                other => anyhow::bail!("undefined method `times' for {}", other.inspect_class()),
            };
            for _ in 0..num {
                self.get_chara_card(own).await?;
                // `get_quest_treasure_event` reaches `@event` through `method_missing`
                // unguarded: an avatar object without one raises after the first card.
                if self.no_event {
                    anyhow::bail!("undefined method `get_quest_treasure_event' for nil:NilClass");
                }
                self.fire(AchEvent::Quest(crate::db::live_avatar_quest::QuestEvent::Treasure(TG_OWN_CARD, TG_CHARA_CARD, own)))?;
            }
        }
        Ok(())
    }

    /// `get_treasures(genr, id, type, num, weapon_record_check)`.
    pub fn get_treasures(
        &mut self,
        genr: i64,
        id: i64,
        kind: Option<i64>,
        num: i64,
        weapon_record_check: bool,
    ) -> BoxFut<'_, i64> {
        Box::pin(async move {
            let id = if genr == TG_GEM && id == 0 { num } else { id };
            let mut ret = 0;
            match genr {
                TG_CHARA_CARD => {
                    for _ in 0..num {
                        self.get_chara_card(id).await?;
                    }
                }
                TG_SLOT_CARD => {
                    for _ in 0..num {
                        self.get_slot_card(kind, id, weapon_record_check).await?;
                    }
                }
                TG_AVATAR_ITEM => {
                    for _ in 0..num {
                        self.get_item(id).await?;
                    }
                }
                TG_AVATAR_PART => {
                    if self.parts_dupe_check(id).await? {
                        ret = ERROR_PARTS_DUPE;
                    } else {
                        for _ in 0..num {
                            self.get_part(id, true).await?;
                        }
                    }
                }
                TG_GEM => self.set_gems(id).await?,
                // `get_card_lv = id; get_own_card(get_card_lv, num)`
                TG_OWN_CARD => self.get_own_card(&Lit::Int(id), &if num == NIL_NUM { Lit::Nil } else { Lit::Int(num) }).await?,
                _ => {}
            }
            Ok(ret)
        })
    }

    /// `parts_dupe_check` (refreshes first).
    pub async fn parts_dupe_check(&mut self, part_id: i64) -> anyhow::Result<bool> {
        self.refresh().await?;
        Ok(self.part_inventories().await?.iter().any(|p| p.0 == Some(part_id)))
    }

    /// `set_gems` (refreshes first).
    pub(crate) async fn set_gems(&mut self, n: i64) -> anyhow::Result<()> {
        self.refresh().await?;
        // `self.gems += i; save_changes`: the refreshed value plus i, written
        // only when it changed.
        let row = self.pending_row.as_mut().expect("refresh read the row");
        let Some(was) = row.gems else { anyhow::bail!("undefined method `+' for nil:NilClass") };
        let gems = was + n as i128;
        if gems != was {
            crate::db::avatar_validate(&self.pool, self.avatar_id, row.name.as_deref()).await?;
            let q = crate::db::sql::query("UPDATE avatars SET gems = ?, updated_at = ? WHERE id = ?");
            let q = q.bind(crate::db::big_bind(Some(gems)));
            crate::db::require_one(q
                .bind(time::format(time::now()))
                .bind(self.avatar_id)
                .execute(&self.pool)
                .await?.rows_affected(), "update")?;
            row.gems = Some(gems);
        }
        self.fire(AchEvent::Gems(gems))?;
        Ok(())
    }

    /// `get_part(part_id, check)`.
    pub async fn get_part(&mut self, part_id: i64, check: bool) -> anyhow::Result<i64> {
        if check && self.parts_dupe_check(part_id).await? {
            return Ok(ERROR_PARTS_DUPE);
        }
        if !self.exists("avatar_parts", part_id).await? {
            return Ok(0);
        }
        let (st_c, st_u) = crate::time::save_stamps();
        let inv = crate::db::sql::query(
            "INSERT INTO part_inventories (avatar_id, avatar_part_id, created_at, updated_at) VALUES (?, ?, ?, ?)",
        )
        .bind(self.avatar_id)
        .bind(part_id)
        .bind(&st_c)
        .bind(&st_u)
        .execute(&self.pool)
        .await?
        .last_insert_rowid();
        self.fire(AchEvent::PartGet(inv, part_id))?;
        for (part, record) in EVENT_GET_PART {
            if part == part_id {
                self.achievement_check(Some(vec![record]), None, 0, true, false).await?;
            }
        }
        Ok(1)
    }

    /// `get_item(item_id)`.
    pub async fn get_item(&mut self, item_id: i64) -> anyhow::Result<()> {
        if self.exists("avatar_items", item_id).await? {
            // `i.avatar_item_id = AvatarItem[item_id].id`
            let Some(item) = crate::db::model_cache::lookup(&self.pool, &crate::db::model_cache::AVATAR_ITEM, item_id).await? else {
                anyhow::bail!("undefined method `id' for nil:NilClass")
            };
            let item_id = item.i64("id")?;
            let st = self.avatar().await?.server_type;
            let (st_c, st_u) = crate::time::save_stamps();
            let inv = crate::db::sql::query(
                "INSERT INTO item_inventories (avatar_id, avatar_item_id, state, server_type, created_at, updated_at) \
                 VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(self.avatar_id)
            .bind(item_id)
            .bind(ITEM_STATE_NOT_USE)
            .bind(st)
            .bind(&st_c)
            .bind(&st_u)
            .execute(&self.pool)
            .await?
            .last_insert_rowid();
            self.fire(AchEvent::ItemGet(inv, item_id))?;
        }
        // CHARA_VOTE_EVENT is false in the shipped locale.
        if item_id == EVENT_ITEM_FULL_CHECK_IDS.0 {
            self.achievement_check(Some(EVENT_ITEM_FULL_CHECK_IDS.1.to_vec()), None, 0, true, false).await?;
        }
        Ok(())
    }

    /// `get_slot_card(sct_type, card_id, check_record)`.
    /// The new inventory id, or `None` when the card does not exist.
    pub async fn get_slot_card(&mut self, kind: Option<i64>, card_id: i64, check_record: bool) -> anyhow::Result<Option<i64>> {
        let (table, weapon) = match kind {
            Some(SCT_WEAPON) => ("weapon_cards", true),
            Some(SCT_EQUIP) => ("equip_cards", false),
            Some(SCT_EVENT) => ("event_cards", false),
            _ => return Ok(None),
        };
        if !self.exists(table, card_id).await? {
            return Ok(None);
        }
        self.get_slot_card_found(kind, weapon, card_id, check_record).await
    }

    /// `get_slot_card` once `WeaponCard[card_id]` (or the equip/event card) was found.
    pub async fn get_slot_card_found(&mut self, kind: Option<i64>, weapon: bool, card_id: i64, check_record: bool) -> anyhow::Result<Option<i64>> {
        let binder = self.binder_id().await?;
        // before_create sets only updated_at on slot inventories.
        let inv = crate::db::sql::query(
            "INSERT INTO chara_card_slot_inventories (chara_card_deck_id, deck_position, card_position, kind, card_id, updated_at) \
             VALUES (?, 0, 0, ?, ?, ?)",
        )
        .bind(binder)
        .bind(kind)
        .bind(card_id)
        .bind(time::format(time::now()))
        .execute(&self.pool)
        .await?
        .last_insert_rowid();
        self.fire(AchEvent::SlotCardGet(inv, kind.unwrap_or(0), card_id))?;
        if check_record {
            if weapon {
                self.achievement_check(Some(GET_WEAPON_ACHIEVEMENT_IDS.to_vec()), None, 0, true, false).await?;
            }
        } else {
            self.get_weapon_record_check = weapon;
        }
        Ok(Some(inv))
    }

    /// `get_chara_card(card_id)`.
    /// The new inventory id, or `None` when the card does not exist.
    pub async fn get_chara_card(&mut self, card_id: i64) -> anyhow::Result<Option<i64>> {
        if !self.exists("chara_cards", card_id).await? {
            return Ok(None);
        }
        let inv = self.add_chara_card(card_id).await?;
        self.fire(AchEvent::CharaCardGet(inv, card_id))?;
        Ok(Some(inv))
    }

    /// `Model[v]` for a scenario value: Sequel's fast primary-key SQL
    /// `id = <literal v>`. nil looks nothing up, a String is compared by
    /// SQLite (`'5'` finds row 5), true/false are 1/0, a one-element Array is
    /// its parenthesized element, a Symbol is a column name.
    async fn lit_pk(&self, table: &str, v: &Lit) -> anyhow::Result<Option<i64>> {
        if matches!(v, Lit::Nil) {
            return Ok(None);
        }
        // The caching plugin's `cache_key`: `pk.is_a?(Array) ? pk.all? : pk`.
        let falsy = |x: &Lit| matches!(x, Lit::Nil | Lit::Bool(false));
        match v {
            Lit::Bool(false) => anyhow::bail!("no primary key for this record"),
            Lit::Arr(a) if a.iter().any(falsy) => anyhow::bail!("no primary key for this record"),
            // `[]`: the plugin's lookup finds nothing.
            Lit::Arr(a) if a.is_empty() => return Ok(None),
            _ => {}
        }
        let mut v = v;
        while let Lit::Arr(a) = v {
            match a.len() {
                0 => anyhow::bail!("SQLite3::SQLException: near \")\": syntax error"),
                1 => v = &a[0],
                _ => anyhow::bail!("SQLite3::SQLException: row value misused"),
            }
        }
        let id = match v {
            Lit::Nil => return Ok(None),
            Lit::Int(i) => *i,
            Lit::Bool(b) => *b as i64,
            // `id = `s``: a column of the row itself.
            Lit::Sym(s) => {
                let r: Option<(i64,)> =
                    crate::db::sql::query_as(&format!("SELECT id FROM {table} WHERE id = `{}` LIMIT 1", s.replace('`', "``")))
                        .fetch_optional(&self.pool)
                        .await?;
                let Some((id,)) = r else { return Ok(None) };
                id
            }
            Lit::Str(s) => {
                let r: Option<(i64,)> = crate::db::sql::query_as(&format!("SELECT id FROM {table} WHERE id = ? LIMIT 1"))
                    .bind(s.clone())
                    .fetch_optional(&self.pool)
                    .await?;
                let Some((id,)) = r else { return Ok(None) };
                id
            }
            Lit::Arr(_) => unreachable!(),
        };
        Ok(self.exists(table, id).await?.then_some(id))
    }

    /// `TypeError` of `[v].pack('N')` in the `sc_get_*` event for a non-Integer id.
    fn pack_error(v: &Lit) -> anyhow::Error {
        anyhow::anyhow!("no implicit conversion of {} into Integer", v.type_name())
    }

    /// The `*_get_event` of a non-Integer id: a listened handler raises in its `pack`, and the
    /// event stays in the context chain (unless the chain skips its handler).
    fn fire_pack_error(&mut self, name: &'static str, v: &Lit) -> anyhow::Result<()> {
        if self.no_event || !self.chain.server.listens(name) {
            return Ok(());
        }
        match self.chain.fire(name, true) {
            Err(_) => Err(Self::pack_error(v)),
            Ok(_) => Ok(()),
        }
    }

    /// `get_chara_card(card_id)` for a scenario value.
    pub async fn get_chara_card_lit(&mut self, id: &Lit) -> anyhow::Result<()> {
        if let Lit::Int(i) = id {
            self.get_chara_card(*i).await?;
            return Ok(());
        }
        let Some(real) = self.lit_pk("chara_cards", id).await? else { return Ok(()) };
        let binder = self.binder_id().await?;
        let (st_c, st_u) = crate::time::save_stamps();
        id.typecast_int()
            .bind(crate::db::sql::query(
                "INSERT INTO card_inventories (chara_card_deck_id, chara_card_id, position, created_at, updated_at) VALUES (?, ?, 0, ?, ?)",
            )
            .bind(binder))?
            .bind(&st_c)
            .bind(&st_u)
            .execute(&self.pool)
            .await?;
        // `card_ids.include?(v[0])` never holds for a non-Integer id.
        self.achievement_check(Some(Vec::new()), Some(CardList { is_update: true, list: Vec::new() }), 0, true, false)
            .await?;
        self.get_card_level_record_check(&[Some(real)]).await?;
        self.fire_pack_error("chara_card_get_event", id)
    }

    /// `get_slot_card(sct_type, card_id, check_record)` for scenario values.
    pub async fn get_slot_card_lit(&mut self, kind: &Lit, id: &Lit, check_record: bool) -> anyhow::Result<()> {
        // `case sct_type when SCT_WEAPON ...` matches Integers only.
        let Lit::Int(kind) = *kind else { return Ok(()) };
        if let Lit::Int(i) = id {
            self.get_slot_card(Some(kind), *i, check_record).await?;
            return Ok(());
        }
        let table = match kind {
            SCT_WEAPON => "weapon_cards",
            SCT_EQUIP => "equip_cards",
            SCT_EVENT => "event_cards",
            _ => return Ok(()),
        };
        if self.lit_pk(table, id).await?.is_none() {
            return Ok(());
        }
        let binder = self.binder_id().await?;
        id.typecast_int()
            .bind(
                crate::db::sql::query(
                    "INSERT INTO chara_card_slot_inventories (chara_card_deck_id, deck_position, card_position, kind, card_id, updated_at) \
                     VALUES (?, 0, 0, ?, ?, ?)",
                )
                .bind(binder)
                .bind(kind),
            )?
            .bind(time::format(time::now()))
            .execute(&self.pool)
            .await?;
        self.fire_pack_error("slot_card_get_event", id)
    }

    /// `get_item(item_id)` for a scenario value.
    pub async fn get_item_lit(&mut self, id: &Lit) -> anyhow::Result<()> {
        if let Lit::Int(i) = id {
            return self.get_item(*i).await;
        }
        // Not found: CHARA_VOTE_EVENT is off and `include?` never holds.
        let Some(real) = self.lit_pk("avatar_items", id).await? else { return Ok(()) };
        let st = self.avatar().await?.server_type;
        let (st_c, st_u) = crate::time::save_stamps();
        crate::db::sql::query(
            "INSERT INTO item_inventories (avatar_id, avatar_item_id, state, server_type, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(self.avatar_id)
        .bind(real)
        .bind(ITEM_STATE_NOT_USE)
        .bind(st)
        .bind(&st_c)
        .bind(&st_u)
        .execute(&self.pool)
        .await?;
        self.fire_pack_error("item_get_event", id)
    }

    /// `parts_dupe_check(id)` for a scenario value: `avatar_part_id == id`
    /// holds for an Integer only.
    pub async fn parts_dupe_check_lit(&mut self, id: &Lit) -> anyhow::Result<bool> {
        match id {
            Lit::Int(i) => self.parts_dupe_check(*i).await,
            Lit::Nil => {
                // `pi.avatar_part_id == nil`.
                self.refresh().await?;
                let r: Option<(i64,)> =
                    crate::db::sql::query_as("SELECT id FROM part_inventories WHERE avatar_id = ? AND avatar_part_id IS NULL LIMIT 1")
                        .bind(self.avatar_id)
                        .fetch_optional(&self.pool)
                        .await?;
                Ok(r.is_some())
            }
            _ => {
                self.refresh().await?;
                Ok(false)
            }
        }
    }

    /// `get_part(part_id, true)` for a scenario value.
    pub async fn get_part_lit(&mut self, id: &Lit) -> anyhow::Result<()> {
        if let Lit::Int(i) = id {
            self.get_part(*i, true).await?;
            return Ok(());
        }
        self.parts_dupe_check_lit(id).await?;
        if self.lit_pk("avatar_parts", id).await?.is_none() {
            return Ok(());
        }
        let (st_c, st_u) = crate::time::save_stamps();
        id.typecast_int()
            .bind(
                crate::db::sql::query("INSERT INTO part_inventories (avatar_id, avatar_part_id, created_at, updated_at) VALUES (?, ?, ?, ?)")
                    .bind(self.avatar_id),
            )?
            .bind(&st_c)
            .bind(&st_u)
            .execute(&self.pool)
            .await?;
        self.fire_pack_error("part_get_event", id)
    }

    /// `set_gems(i)` for a scenario value: `gems += i` after the refresh.
    pub async fn set_gems_lit(&mut self, id: &Lit) -> anyhow::Result<()> {
        if let Lit::Int(i) = id {
            return self.set_gems(*i).await;
        }
        self.refresh().await?;
        anyhow::bail!("{} can't be coerced into Integer", id.type_name())
    }

    /// `get_treasures(genr, id, type, num)` with Ruby values (scenario
    /// `GiveItem` arguments, apology fields that may be nil).
    pub fn get_treasures_lit<'a>(&'a mut self, genr: &'a Lit, id: &'a Lit, sct: &'a Lit, num: &'a Lit) -> BoxFut<'a, i64> {
        Box::pin(async move {
            if let (Lit::Int(g), Lit::Int(i), Lit::Int(s), Lit::Int(n)) = (genr, id, sct, num) {
                return self.get_treasures(*g, *i, Some(*s), *n, true).await;
            }
            let id = if *genr == Lit::Int(TG_GEM) && *id == Lit::Int(0) { num.clone() } else { id.clone() };
            // `case genr when TG_...` matches Integers only.
            let Lit::Int(g) = *genr else { return Ok(0) };
            let times = |n: &Lit| match n {
                Lit::Int(v) => Ok(*v),
                o => Err(anyhow::anyhow!("undefined method `times' for {}", o.inspect_class())),
            };
            let mut ret = 0;
            match g {
                TG_CHARA_CARD => {
                    for _ in 0..times(num)? {
                        self.get_chara_card_lit(&id).await?;
                    }
                }
                TG_SLOT_CARD => {
                    for _ in 0..times(num)? {
                        self.get_slot_card_lit(sct, &id, true).await?;
                    }
                }
                TG_AVATAR_ITEM => {
                    for _ in 0..times(num)? {
                        self.get_item_lit(&id).await?;
                    }
                }
                TG_AVATAR_PART => {
                    if self.parts_dupe_check_lit(&id).await? {
                        ret = ERROR_PARTS_DUPE;
                    } else {
                        for _ in 0..times(num)? {
                            self.get_part_lit(&id).await?;
                        }
                    }
                }
                TG_GEM => self.set_gems_lit(&id).await?,
                TG_OWN_CARD => self.get_own_card(&id, num).await?,
                _ => {}
            }
            Ok(ret)
        })
    }

    /// `Achievement[id].get_selectable_array`, or `None` for an unknown id.
    pub async fn selectable_array(&self, id: i64) -> anyhow::Result<Option<Vec<Vec<i64>>>> {
        match self.ach_lookup(id).await? {
            Some(a) => Ok(Some(self.selectable_array_of(&a).await?)),
            None => Ok(None),
        }
    }

    /// `failed_achievement(a_set)`.
    pub async fn failed_achievement(&mut self, set: &[i64]) -> anyhow::Result<()> {
        if set.is_empty() {
            return Ok(());
        }
        for inv in self.inventories().await? {
            let (id, state) = {
                let r = inv.lock().unwrap();
                (r.ach_id(), r.state)
            };
            if set.contains(&id) && state == ACHIEVEMENT_STATE_START {
                self.inv_failed(&inv).await?;
                if !self.no_event {
                    self.fire(AchEvent::Delete(id))?;
                }
            }
        }
        Ok(())
    }

    /// `CardInventory.new { chara_card_deck_id = binder.id; chara_card_id = id }`.
    pub async fn insert_card_inventory(&mut self, card_id: i64) -> anyhow::Result<i64> {
        self.insert_card_inventory_opt(Some(card_id)).await
    }

    /// `CardInventory.new { c.chara_card_id = id; c.save }`; id may be nil.
    pub async fn insert_card_inventory_opt(&mut self, card_id: Option<i64>) -> anyhow::Result<i64> {
        let binder = self.binder_id().await?;
        let (st_c, st_u) = crate::time::save_stamps();
        Ok(crate::db::sql::query(
            "INSERT INTO card_inventories (chara_card_deck_id, chara_card_id, position, created_at, updated_at) VALUES (?, ?, 0, ?, ?)",
        )
        .bind(binder)
        .bind(card_id)
        .bind(&st_c)
        .bind(&st_u)
        .execute(&self.pool)
        .await?
        .last_insert_rowid())
    }

    /// The binder inventory and record checks of `get_chara_card` (also the
    /// end of `exchange`, which sends no `chara_card_get` event).
    pub async fn add_chara_card(&mut self, card_id: i64) -> anyhow::Result<i64> {
        let binder = self.binder_id().await?;
        let (st_c, st_u) = crate::time::save_stamps();
        let inv = crate::db::sql::query(
            "INSERT INTO card_inventories (chara_card_deck_id, chara_card_id, position, created_at, updated_at) VALUES (?, ?, 0, ?, ?)",
        )
        .bind(binder)
        .bind(card_id)
        .bind(&st_c)
        .bind(&st_u)
        .execute(&self.pool)
        .await?
        .last_insert_rowid();
        let ids = card_check_achievement_ids(Some(&[card_id]));
        self.achievement_check(Some(ids), Some(CardList { is_update: true, list: vec![card_id] }), 0, true, false)
            .await?;
        self.get_card_level_record_check(&[Some(card_id)]).await?;
        Ok(inv)
    }

    /// `get_card_level_record_check(card_ids)`.
    pub(crate) async fn get_card_level_record_check(&mut self, card_ids: &[Option<i64>]) -> anyhow::Result<()> {
        // `new_cards.push(CharaCard[c_id])`: a missing card is nil.
        let mut cards = Vec::new();
        for id in card_ids {
            let r: Option<(Option<i64>, Option<i64>, Option<i64>)> = match id {
                Some(id) => {
                    crate::db::model_cache::cols(&self.pool, &crate::db::model_cache::CHARA_CARD, *id, &["kind", "rarity", "level"])
                        .await?
                }
                None => None,
            };
            cards.push(r);
        }
        let mut ids = Vec::new();
        for id in &CONDITIONS.order {
            let c = &CONDITIONS.by_id[id];
            if c.check != "get_card_level_check" {
                continue;
            }
            let v = &c.args;
            for card in &cards {
                let Some((kind, rarity, level)) = card else { anyhow::bail!("undefined method `kind' for nil:NilClass") };
                // `cc.rarity >= n` raises on nil; `nil == n` is false; a nil kind matches no `when`.
                let rarity_ge = |n: i64| -> anyhow::Result<bool> {
                    match rarity {
                        Some(r) => Ok(*r >= n),
                        None => anyhow::bail!("undefined method `>=' for nil:NilClass"),
                    }
                };
                if kind.is_some_and(|k| CC_KINDS_FOR_LEVEL_RECORD.contains(&k)) {
                    let hit = if truthy(&v[2]) {
                        if vi(&v[0]) == 0 {
                            rarity_ge(vi(&v[1]))?
                        } else {
                            rarity_ge(vi(&v[1]))? && *level == Some(vi(&v[0]))
                        }
                    } else {
                        *level == Some(vi(&v[0]))
                    };
                    if hit {
                        ids.push(*id);
                        break;
                    }
                }
            }
        }
        if !ids.is_empty() {
            self.achievement_check(Some(ids), None, 0, true, false).await?;
        }
        Ok(())
    }

    /// `get_apology_items`. Returns whether a reward was handed out, which
    /// also means the avatar was refreshed (`write_notice`).
    pub async fn get_apology_items(&mut self) -> anyhow::Result<bool> {
        let row: Option<(i64, Option<String>)> =
            crate::db::sql::query_as("SELECT id, body FROM avatar_apologies WHERE avatar_id = ? ORDER BY id LIMIT 1")
                .bind(self.avatar_id)
                .fetch_optional(&self.pool)
                .await?;
        let Some((apology_id, body)) = row else {
            return Ok(false);
        };
        // AvatarApology#get_body: keyed by date like the Ruby hash, then sorted.
        // Any raise leaves the body for the next login.
        let Some(body) = body else { anyhow::bail!("undefined method `split' for nil:NilClass") };
        let mut apologies: BTreeMap<(i64, i64, i64), Apology> = BTreeMap::new();
        for s in ruby_split(&body, "|") {
            if s.is_empty() {
                continue;
            }
            let f = ruby_split(s, "_");
            let Some(date_str) = f.first().copied() else { anyhow::bail!("undefined method `split' for nil:NilClass") };
            let ymd = ruby_split(date_str, "-");
            let key = apology_time(ymd.first().copied(), ymd.get(1).copied(), ymd.get(2).copied())?;
            let Some(item_str) = f.get(1).copied() else { anyhow::bail!("undefined method `split' for nil:NilClass") };
            let items = ruby_split(item_str, "+")
                .into_iter()
                .map(|i| ruby_split(i, "/").into_iter().map(ruby_to_i).collect())
                .collect();
            apologies.insert(key, (date_str.replace('-', "/"), items));
        }
        let mut added = false;
        for (_, (date, items)) in apologies {
            let mut notice = vec![date];
            for i in items {
                let g = |n: usize| i.get(n).copied();
                // `get_treasures(i[0], i[1], i[3], i[2])` passes the missing fields as nil.
                let l = |n: usize| g(n).map_or(Lit::Nil, Lit::Int);
                let r = self.get_treasures_lit(&l(0), &l(1), &l(3), &l(2)).await?;
                if r != ERROR_PARTS_DUPE {
                    notice.push(i.iter().map(i64::to_string).collect::<Vec<_>>().join("_"));
                }
            }
            self.write_notice(NOTICE_TYPE_APOLOGY, &notice.join(",")).await?;
            added = true;
        }
        if added {
            // `all_clear_body`: `refresh`, then `save_changes` writes (and
            // `before_update` deletes the cached row) only when the body changes.
            let cur: Option<(Option<String>,)> =
                crate::db::sql::query_as("SELECT body FROM avatar_apologies WHERE id = ?").bind(apology_id).fetch_optional(&self.pool).await?;
            // `refresh` of a vanished row raises like Sequel.
            let Some((body,)) = cur else { anyhow::bail!("Record not found") };
            // A nil body changes to "" too.
            if body.as_deref() != Some("") {
                crate::db::model_cache::delete(&self.pool, &crate::db::model_cache::AVATAR_APOLOGY, apology_id).await?;
                crate::db::require_one(
                    crate::db::sql::query("UPDATE avatar_apologies SET body = '', updated_at = ? WHERE id = ?")
                        .bind(time::format(time::now()))
                        .bind(apology_id)
                        .execute(&self.pool)
                        .await?
                        .rows_affected(),
                    "update",
                )?;
            }
        }
        Ok(added)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apology_time_matches_ruby_time_new() {
        // Expected values from Ruby 2.7 `Time.new(*strings)`.
        let ok = |y, m, d| apology_time(y, m, d).map_err(|e| e.to_string());
        assert_eq!(ok(Some("2015"), Some("2"), Some("30")), Ok((2015, 3, 2)));
        assert_eq!(ok(Some("2015"), Some("4"), Some("31")), Ok((2015, 5, 1)));
        assert_eq!(ok(Some("2016"), Some("2"), Some("31")), Ok((2016, 3, 2)));
        assert_eq!(ok(Some("2015"), None, None), Ok((2015, 1, 1)));
        assert_eq!(ok(Some(""), Some("1"), Some("1")), Ok((0, 1, 1)));
        assert_eq!(ok(Some("2015"), Some("jan"), Some("3")), Ok((2015, 1, 3)));
        assert_eq!(ok(Some("2015"), Some("1x"), Some("3")), Ok((2015, 1, 3)));
        assert_eq!(ok(Some("2015"), Some("1_0"), Some("1_0")), Ok((2015, 10, 10)));
        assert_eq!(ok(Some("2015"), Some("1"), Some(" 1")), Ok((2015, 1, 1)));
        assert_eq!(ok(Some("-5"), Some("1"), Some("1")), Ok((-5, 1, 1)));
        assert_eq!(ok(Some("2015"), Some("13"), Some("1")).unwrap_err(), "mon out of range");
        assert_eq!(ok(Some("2015"), Some("16"), Some("1")).unwrap_err(), "argument out of range");
        assert_eq!(ok(Some("2015"), Some("+1"), Some("1")).unwrap_err(), "mon out of range");
        assert_eq!(ok(Some("2015"), Some(" 1"), Some("1")).unwrap_err(), "mon out of range");
        assert_eq!(ok(Some("2015"), Some(""), None).unwrap_err(), "mon out of range");
        assert_eq!(ok(Some("2015"), Some("janu"), Some("1")).unwrap_err(), "mon out of range");
        assert_eq!(ok(Some("2015"), Some("1"), Some("0")).unwrap_err(), "mday out of range");
        assert_eq!(ok(Some("2015"), Some("1"), Some("")).unwrap_err(), "mday out of range");
        assert_eq!(ok(Some("2015"), Some("1"), Some("32")).unwrap_err(), "argument out of range");
        assert_eq!(ok(Some("2015"), Some("1"), Some("-1")).unwrap_err(), "argument out of range");
        assert_eq!(ok(None, None, None).unwrap_err(), "no implicit conversion of nil into Integer");
    }

    #[test]
    fn condition_table_matches_ruby() {
        assert_eq!(CONDITIONS.by_id.len(), 1204);
        assert_eq!(condition(1).unwrap().check, "level_check");
        assert!(is_any_time_check(1));
        assert!(is_chara_card_check(52));
        assert!(card_check_achievement_ids(Some(&[181])).contains(&52));
        assert!(!card_check_achievement_ids(Some(&[1])).contains(&52));
    }

    #[test]
    fn reward_strings() {
        assert_eq!(ruby_to_i("12/"), 12);
        assert_eq!(ruby_to_i(""), 0);
        assert_eq!(ruby_to_i("S1"), 0);
        let a = Achievement {
            id: 2,
            cond: Some(2),
            items: Some("3/9/1/0+1/10006/7/0+S1/51/1/0|1/61/1/0".into()),
            prerequisite: Some(1),
            exclusion: Some(String::new()),
            loop_count: Some(0),
            success_cond: Some(3),
            set_loop: None,
            set_end_type: Some("0".into()),
            event_start_at: None,
            event_end_at: None,
            clear_code_type: Some(0),
            clear_code_max: Some(0),
        };
        assert_eq!(a.get_items(), vec![vec![3, 9, 1, 0], vec![1, 10006, 7, 0]]);
        assert_eq!(a.get_selectable_array(), vec![vec![1, 51, 1, 0], vec![1, 61, 1, 0]]);
        assert!(a.get_exclusion_list().is_empty());
    }
}

#[cfg(test)]
mod ruby_num_tests {
    use super::{ruby_to_f, ruby_to_i};

    /// `UNLIGHT_TO_F_CASES=<file>` of `hex(input) hex(f64 big-endian)` lines from Ruby.
    #[test]
    fn to_f_cases_file() {
        let Ok(f) = std::env::var("UNLIGHT_TO_F_CASES") else { return };
        let unhex = |h: &str| (0..h.len()).step_by(2).map(|i| u8::from_str_radix(&h[i..i + 2], 16).unwrap()).collect::<Vec<u8>>();
        let mut bad = 0;
        for l in std::fs::read_to_string(f).unwrap().lines() {
            let (i, o) = l.split_once(' ').unwrap();
            let s = String::from_utf8(unhex(i)).unwrap();
            let want = f64::from_bits(u64::from_be_bytes(unhex(o).try_into().unwrap()));
            let got = ruby_to_f(&s);
            if got.to_bits() != want.to_bits() {
                bad += 1;
                if bad < 20 {
                    eprintln!("{s:?}: ruby {want:?} rust {got:?}");
                }
            }
        }
        assert_eq!(bad, 0);
    }

    /// Expected values from Ruby 2.7.8 `String#to_f` / `to_i`.
    #[test]
    fn to_f_and_to_i_match_ruby() {
        let cases: [(&str, f64, i64); 33] = [
            ("  1.5x", 1.5, 1),
            (".5", 0.5, 0),
            ("-.5", -0.5, 0),
            ("1e2", 100.0, 1),
            ("1.e2", 1.0, 1),
            ("1_000.5", 1000.5, 1000),
            ("_1", 0.0, 0),
            ("1__0", 1.0, 1),
            ("\u{3000} 3", 0.0, 0),
            ("1e", 1.0, 1),
            ("1e+3", 1000.0, 1),
            ("1E-2", 0.01, 1),
            ("+7.25e1_0", 72500000000.0, 7),
            ("abc", 0.0, 0),
            ("", 0.0, 0),
            ("-", 0.0, 0),
            ("12abc", 12.0, 12),
            (" \u{b}9", 9.0, 9),
            ("1.2.3", 1.2, 1),
            ("0x1A", 0.0, 0),
            ("0d12", 0.0, 12),
            ("-0d12", -0.0, -12),
            ("0d_1", 0.0, 0),
            ("0d1_2", 0.0, 12),
            ("+0x1A", 26.0, 0),
            ("-0x1A", -26.0, 0),
            ("-0x1p3", -8.0, 0),
            ("-0x", 0.0, 0),
            ("-0x1.8", 0.0, 0),
            ("-0x1.8p1", -3.0, 0),
            ("-0x1__0", -1.0, 0),
            ("-0x1p_2", 0.0, 0),
            ("+0x10.4p2", 65.0, 0),
        ];
        for (s, f, i) in cases {
            let got = ruby_to_f(s);
            assert_eq!((got, got.is_sign_negative(), ruby_to_i(s)), (f, f.is_sign_negative(), i), "{s:?}");
        }
    }
}
