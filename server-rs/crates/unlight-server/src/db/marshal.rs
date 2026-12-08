//! Byte size of Ruby 2.7's `Marshal.dump` for cached Sequel model arrays.
//!
//! Dalli serializes cache values with Marshal and refuses a value over 1 MB
//! before contacting memcached. Rust keeps a smaller JSON value under the same
//! key, so where the original cached whole model objects the size check needs
//! the size the Marshal dump would have had.

use sqlx::sqlite::SqliteRow;
use sqlx::{Column, Row, SqlitePool, TypeInfo, ValueRef};
use std::collections::HashMap;

/// A column value as Sequel's SQLite adapter returns it.
#[derive(Clone, Debug)]
pub enum MVal {
    Nil,
    Int(i128),
    Bool(bool),
    Float(f64),
    Str(Vec<u8>),
    /// A Time as Sequel loaded it (a UTC Time).
    Time(crate::rtime::RTime),
}

/// Writes nothing; counts bytes and tracks Marshal's symbol and object tables.
#[derive(Default)]
struct W {
    len: usize,
    syms: HashMap<String, usize>,
    objs: usize,
    /// Flonum values already written (an equal flonum is the same object).
    flonums: HashMap<u64, usize>,
    /// The shared "UTC" zone string of UTC Times.
    utc_zone: Option<usize>,
    /// Strings that stand for one Ruby String object (a constant): written
    /// once, then linked (index once written).
    shared: HashMap<String, Option<usize>>,
}

/// `w_long`: the byte length of Marshal's integer encoding.
fn long_len(x: i64) -> usize {
    if x == 0 || (0 < x && x < 123) || (-124 < x && x < 0) {
        return 1;
    }
    let mut n = 0;
    let mut v = x;
    for i in 1..=std::mem::size_of::<i64>() {
        v >>= 8;
        n = i;
        if (x >= 0 && v == 0) || (x < 0 && v == -1) {
            break;
        }
    }
    1 + n
}

impl W {
    fn long(&mut self, x: i64) {
        self.len += long_len(x);
    }

    fn symbol(&mut self, s: &str) {
        if let Some(&i) = self.syms.get(s) {
            self.len += 1;
            self.long(i as i64);
        } else {
            let i = self.syms.len();
            self.syms.insert(s.to_string(), i);
            self.len += 1;
            self.long(s.len() as i64);
            self.len += s.len();
        }
    }

    fn remember(&mut self) -> usize {
        self.objs += 1;
        self.objs - 1
    }

    fn link(&mut self, i: usize) {
        self.len += 1;
        self.long(i as i64);
    }

    /// `w_object` of an Integer: a Fixnum within 31 bits is `i`, anything
    /// else a new Bignum object (`l`, sign, 16-bit word count, words).
    fn int(&mut self, v: i128) {
        if (-(1i128 << 30)..(1i128 << 30)).contains(&v) {
            self.len += 1;
            self.long(v as i64);
            return;
        }
        self.remember();
        let mut bytes = 0usize;
        let mut a = v.unsigned_abs();
        while a > 0 {
            bytes += 1;
            a >>= 8;
        }
        let shorts = bytes.div_ceil(2);
        self.len += 2;
        self.long(shorts as i64);
        self.len += shorts * 2;
    }

    /// `w_float`'s text.
    fn float_text(d: f64) -> usize {
        if d.is_infinite() {
            return if d > 0.0 { 3 } else { 4 };
        }
        if d.is_nan() {
            return 3;
        }
        if d == 0.0 {
            return if d.is_sign_negative() { 2 } else { 1 };
        }
        let e = format!("{:e}", d.abs());
        let (m, x) = e.split_once('e').unwrap();
        let digs = m.chars().filter(|c| *c != '.').count() as i64;
        let decpt = x.parse::<i64>().unwrap() + 1;
        let sign = usize::from(d < 0.0);
        let body = if decpt < -3 || decpt > digs {
            let mut l = 1 + usize::from(digs > 1) + (digs as usize - 1);
            l += format!("e{}", decpt - 1).len();
            l
        } else if decpt > 0 {
            let rest = digs - decpt;
            decpt as usize + if rest > 0 { 1 + rest as usize } else { 0 }
        } else {
            2 + (-decpt) as usize + digs as usize
        };
        sign + body
    }

    fn flonum(d: f64) -> bool {
        // Ruby's flonum range: an 11-bit exponent between 0x380 and 0x47f, or +0.0.
        let bits = d.to_bits();
        if bits == 0 {
            return true;
        }
        let exp = ((bits >> 52) & 0x7ff) as i64;
        (0x381..=0x47e).contains(&exp) || exp == 0x380 && (bits & ((1 << 52) - 1)) != 0 || exp == 0x47f && (bits & ((1 << 52) - 1)) != 0
    }

    fn float(&mut self, d: f64) {
        if Self::flonum(d) {
            if let Some(&i) = self.flonums.get(&d.to_bits()) {
                self.link(i);
                return;
            }
            let i = self.remember();
            self.flonums.insert(d.to_bits(), i);
        } else {
            self.remember();
        }
        let t = Self::float_text(d);
        self.len += 1;
        self.long(t as i64);
        self.len += t;
    }

    /// A UTF-8 String: `I"` bytes, then the `E true` ivar.
    fn string(&mut self, b: &[u8]) {
        self.remember();
        self.len += 2;
        self.long(b.len() as i64);
        self.len += b.len();
        self.long(1);
        self.symbol("E");
        self.len += 1;
    }

    /// `int` of any Integer.
    fn bigint(&mut self, v: &num_bigint::BigInt) {
        use num_traits::ToPrimitive;
        match v.to_i128() {
            Some(i) => self.int(i),
            None => {
                self.remember();
                let shorts = (v.bits() as usize).div_ceil(8).div_ceil(2);
                self.len += 2;
                self.long(shorts as i64);
                self.len += shorts * 2;
            }
        }
    }

    /// `Time#_dump` of a UTC Time (time.c `time_mdump`): `Iu`, the class,
    /// the dump string (8 bytes, plus the year's distance from
    /// 1900..1900+0xffff when outside it), then its ivars: `nano_num` and
    /// `nano_den` for any sub-microsecond part, `submicro` for its whole
    /// nanoseconds, and `zone`. The Time is remembered after its ivars.
    fn time(&mut self, t: &crate::rtime::RTime) {
        use num_bigint::BigInt;
        use num_integer::Integer;
        use num_traits::{One, Zero};
        let v = crate::rtime::gmtimew(&t.secs, &t.frac);
        let max_year = BigInt::from(1900 + 0xffff);
        let ext = if v.year > max_year {
            Some(&v.year - &max_year)
        } else if v.year < BigInt::from(1900) {
            Some(BigInt::from(1900) - &v.year)
        } else {
            None
        };
        let mut dlen = 8usize;
        if let Some(e) = ext {
            let ysize = (e.bits() as usize).div_ceil(8);
            dlen += long_len(ysize as i64) + ysize;
        }
        self.len += 2;
        self.symbol("Time");
        self.long(dlen as i64);
        self.len += dlen;
        // nano = subsec * 10**9: whole nanoseconds below the microsecond
        // (`nsec`) plus the exact rest.
        let nsec = t.nsec() % 1000;
        let (mut num, mut den) = (BigInt::zero(), BigInt::one());
        if t.frac.len() > 9 {
            let extra = &t.frac[9..];
            let n: BigInt = extra.parse().unwrap_or_default();
            let d = BigInt::from(10).pow(extra.len() as u32);
            let g = n.gcd(&d);
            num = n / &g;
            den = d / g;
        }
        let nano_num = BigInt::from(nsec) * &den + num;
        let mut ivars = 1;
        if !nano_num.is_zero() {
            ivars += 2;
        }
        if nsec != 0 {
            ivars += 1;
        }
        self.long(ivars);
        if !nano_num.is_zero() {
            self.symbol("nano_num");
            self.bigint(&nano_num);
            self.symbol("nano_den");
            self.bigint(&den);
        }
        if nsec != 0 {
            self.symbol("submicro");
            // two BCD digits per byte; one byte when the last digit is 0
            let digits = if nsec % 10 != 0 { 2 } else { 1 };
            self.remember();
            self.len += 2;
            self.long(digits);
            self.len += digits as usize;
            // a binary String: no encoding ivar
            self.len -= 1;
        }
        self.symbol("zone");
        match self.utc_zone {
            Some(i) => self.link(i),
            None => {
                self.utc_zone = Some(self.objs);
                // "UTC" is US-ASCII: `I"`, 3 bytes, `E false`.
                self.remember();
                self.len += 2;
                self.long(3);
                self.len += 3;
                self.long(1);
                self.symbol("E");
                self.len += 1;
            }
        }
        self.remember();
    }

    fn value(&mut self, v: &MVal) {
        match v {
            MVal::Nil | MVal::Bool(_) => self.len += 1,
            MVal::Int(i) => self.int(*i),
            MVal::Float(f) => self.float(*f),
            MVal::Str(b) => self.string(b),
            MVal::Time(t) => self.time(t),
        }
    }
}

impl W {
    /// A Ruby value built from cached JSON: objects are Hashes with Symbol
    /// keys, strings UTF-8 Strings (rawstr-decoded bytes), numbers Integer or
    /// Float. Each container and String is a new object (no shared links).
    fn json(&mut self, v: &serde_json::Value) {
        use serde_json::Value as J;
        match v {
            J::Null | J::Bool(_) => self.len += 1,
            J::Number(n) => match n.as_i64() {
                Some(i) => self.int(i as i128),
                None => match n.as_u64() {
                    Some(u) => self.int(u as i128),
                    None => self.float(n.as_f64().unwrap_or(0.0)),
                },
            },
            J::String(t) => match self.shared.get(t.as_str()).copied() {
                Some(Some(i)) => self.link(i),
                Some(None) => {
                    let i = self.objs;
                    self.string(&unlight_protocol::rawstr::decode(t.as_bytes()));
                    self.shared.insert(t.clone(), Some(i));
                }
                None => self.string(&unlight_protocol::rawstr::decode(t.as_bytes())),
            },
            J::Array(a) => {
                self.remember();
                self.len += 1;
                self.long(a.len() as i64);
                for x in a {
                    self.json(x);
                }
            }
            J::Object(o) => {
                self.remember();
                self.len += 1;
                self.long(o.len() as i64);
                for (k, x) in o {
                    self.symbol(k);
                    self.json(x);
                }
            }
        }
    }
}

/// `Marshal.dump` of the Ruby value a cached JSON value stands for (see `W::json`).
pub fn json_size(v: &serde_json::Value) -> usize {
    let mut w = W { len: 2, ..W::default() };
    w.json(v);
    w.len
}

/// `json_size` where each String equal to one of `shared` is the same Ruby
/// object everywhere in the value (a constant such as `DUEL_NAME_PL`).
pub fn json_size_shared(v: &serde_json::Value, shared: &[&str]) -> usize {
    let mut w = W { len: 2, ..W::default() };
    for s in shared {
        w.shared.insert(s.to_string(), None);
    }
    w.json(v);
    w.len
}

/// `Marshal.dump(rows)` for an Array of Sequel::Model instances of `class`
/// whose only ivar is `@values` (rows loaded by a dataset).
pub fn model_array_size(class: &str, rows: &[Vec<(String, MVal)>]) -> usize {
    let mut w = W { len: 2, ..W::default() };
    w.remember();
    w.len += 1;
    w.long(rows.len() as i64);
    for row in rows {
        w.remember();
        w.len += 1;
        w.symbol(class);
        w.long(1);
        w.symbol("@values");
        w.remember();
        w.len += 1;
        w.long(row.len() as i64);
        for (k, v) in row {
            w.symbol(k);
            w.value(v);
        }
    }
    w.len
}

/// Sequel's SQLite typecast of one column by its declared type.
fn column_value(row: &SqliteRow, i: usize, decl: &str) -> MVal {
    let raw = row.try_get_raw(i).expect("column");
    if raw.is_null() {
        return MVal::Nil;
    }
    let storage = raw.type_info().name().to_string();
    let decl = decl.to_ascii_lowercase();
    let int_v = || row.try_get::<i64, _>(i).ok();
    let real_v = || row.try_get::<f64, _>(i).ok();
    let text_v = || row.try_get::<Vec<u8>, _>(i).ok().unwrap_or_default();
    if decl == "boolean" {
        // Sequel's sqlite boolean conversion: `v.to_s =~ /\A(?:1|t)/i`-like on
        // ints and strings; stored 0/1 here.
        return match storage.as_str() {
            "INTEGER" => MVal::Bool(int_v() != Some(0)),
            "REAL" => MVal::Bool(real_v() != Some(0.0)),
            _ => {
                let t = text_v();
                MVal::Bool(!(t == b"0" || t.eq_ignore_ascii_case(b"f") || t.eq_ignore_ascii_case(b"false")))
            }
        };
    }
    if decl.starts_with("datetime") || decl.starts_with("timestamp") {
        // the adapter's conversion (a value it cannot read was refused by `load_rows`)
        let t = row.try_get::<crate::db::DbTime, _>(i).ok().and_then(|t| t.0).and_then(|t| crate::time::parse_wide(&t));
        return t.map_or(MVal::Nil, MVal::Time);
    }
    match storage.as_str() {
        "INTEGER" => MVal::Int(int_v().unwrap_or(0) as i128),
        "REAL" => MVal::Float(real_v().unwrap_or(0.0)),
        _ => MVal::Str(text_v()),
    }
}

/// The declared column types of `table`, in order.
async fn decl_types(pool: &SqlitePool, table: &str) -> sqlx::Result<HashMap<String, String>> {
    let rows: Vec<(String, String)> =
        sqlx::query_as(&format!("SELECT name, type FROM pragma_table_info('{table}')")).fetch_all(pool).await?;
    Ok(rows.into_iter().collect())
}

/// Rows of `SELECT * ...` (`sql` binds `binds`) as Sequel would load them.
pub async fn load_rows(pool: &SqlitePool, table: &str, sql: &str, binds: &[Option<i64>]) -> sqlx::Result<Vec<Vec<(String, MVal)>>> {
    let types = decl_types(pool, table).await?;
    let mut q = sqlx::query(sql);
    for b in binds {
        q = q.bind(*b);
    }
    let rows = q.fetch_all(pool).await?;
    // Sequel converts every datetime column as the rows are fetched: one it
    // cannot read fails the whole load.
    for r in &rows {
        for (i, c) in r.columns().iter().enumerate() {
            let decl = types.get(c.name()).map(|d| d.to_ascii_lowercase()).unwrap_or_default();
            if decl.starts_with("datetime") || decl.starts_with("timestamp") {
                r.try_get::<crate::db::DbTime, _>(i)?;
            }
        }
    }
    Ok(rows
        .iter()
        .map(|r| {
            r.columns()
                .iter()
                .enumerate()
                .map(|(i, c)| {
                    let decl = types.get(c.name()).map(String::as_str).unwrap_or("");
                    (c.name().to_string(), column_value(r, i, decl))
                })
                .collect()
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A ProfoundInventory row dumped by Ruby 2.7.8 (311 bytes for one row).
    #[test]
    fn one_profound_inventory() {
        let ints = |v: &[(&str, i128)]| v.iter().map(|(k, v)| (k.to_string(), MVal::Int(*v))).collect::<Vec<_>>();
        let mut row = ints(&[
            ("id", 1),
            ("avatar_id", 1),
            ("profound_id", 999999),
            ("deck_idx", 0),
            ("chara_card_dmg_1", 0),
            ("chara_card_dmg_2", 0),
            ("chara_card_dmg_3", 0),
            ("damage_count", 0),
            ("score", 5),
            ("state", 0),
        ]);
        row.push(("found".into(), MVal::Bool(false)));
        row.push(("defeat".into(), MVal::Bool(false)));
        row.extend(ints(&[("reward_state", 0), ("btl_count", 0)]));
        let t = || MVal::Time(crate::rtime::RTime::new(0.into(), ""));
        row.push(("created_at".into(), t()));
        row.push(("updated_at".into(), t()));
        assert_eq!(model_array_size("Unlight::ProfoundInventory", &[row]), 311);
    }

    #[test]
    fn shared_constant_strings() {
        // Ruby 2.7.8: `Marshal.dump(v).bytesize` with `a`/`b` one object each.
        let v = serde_json::json!([
            {"func": "plEntrant_duel_message_event_handler", "args": [1, "あなた"]},
            {"func": "foeEntrant_duel_message_event_handler", "args": [3, "相手"]},
            {"func": "x", "args": [2, 5, "あなた"]},
            {"func": "duel_determine_move_phase_handler", "args": [[1, "x"], [true, 3, "1,2", "0,1", "", "", -2, 1.5, false, false], [5, 1]]}
        ]);
        assert_eq!(super::json_size_shared(&v, &["あなた", "相手"]), 285);
    }

    /// `Marshal.dump(JSON.parse(s, symbolize_names: true)).bytesize` in Ruby 2.7.8.
    #[test]
    fn json_values() {
        let s = r#"[{"func":"pl_entrant_card_rotate_action_handler","args":[0,3,0,true]},{"func":"x","args":[1,[2,3],"日本語",null,false,1.5,1.5,2.25,-7,123456789012,"a\"b"]},{"id":5,"a_id":null,"comment":"hello","a_name":"Player01"},{"func":"pl_entrant_card_rotate_action_handler","args":[0,3,0,true]}]"#;
        let v: serde_json::Value = serde_json::from_str(s).unwrap();
        assert_eq!(json_size(&v), 266);
    }
}

#[cfg(test)]
mod ruby_cmp {
    /// `MARSHAL_DB=path MARSHAL_SIZE=n cargo test ruby_sizes -- --ignored`: a
    /// database made by scratch m2.rb and the size Ruby printed for it.
    #[tokio::test]
    #[ignore]
    async fn ruby_sizes() {
        let path = std::env::var("MARSHAL_DB").unwrap();
        let want: usize = std::env::var("MARSHAL_SIZE").unwrap().parse().unwrap();
        let pool = sqlx::SqlitePool::connect(&format!("sqlite://{path}")).await.unwrap();
        let rows = super::load_rows(
            &pool,
            "profound_inventories",
            "SELECT * FROM profound_inventories WHERE profound_id = 7 AND state != 4 AND state != 5 ORDER BY score DESC",
            &[],
        )
        .await
        .unwrap();
        assert_eq!(super::model_array_size("Unlight::ProfoundInventory", &rows), want);
    }
}
