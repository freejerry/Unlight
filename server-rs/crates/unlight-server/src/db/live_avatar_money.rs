//! Real money items (`RealMoneyItem.get_sale_list`, `get_real_money_item`,
//! `real_money_item_to_item`), serial codes (`EventSerial`,
//! `InfectionCollaboSerial`), the Clamps event and
//! `get_notice_selectable_item`.

use sqlx::{FromRow, SqlitePool};

use crate::db::achievement::{ruby_to_i, SCT_EVENT, SCT_WEAPON, TG_AVATAR_ITEM, TG_AVATAR_PART, TG_CHARA_CARD};
use crate::db::live_avatar::{n, ruby_split, LiveAvatar, NOTICE_TYPE_GET_SELECTABLE_ITEM};
use crate::db::live_avatar_items::{
    RMI_TYPE_CHARA_CARD, RMI_TYPE_DECK, RMI_TYPE_EVENT_CARD, RMI_TYPE_ITEM, RMI_TYPE_PARTS, RMI_TYPE_WEAPON_CARD,
};
use crate::time;

pub const ERROR_EVENT_SERIAL_CODE: u32 = 90;
const PAYMENT_STATE_PAYED: i64 = 1;
const PAYMENT_STATE_END: i64 = 2;
const EVENT_SERIAL_STATE_OK: i64 = 0;
const EVENT_SERIAL_STATE_DONE: i64 = 1;
/// `EVENT_201412_CHECK_INTARVAL` (seconds).
const EVENT_201412_CHECK_INTARVAL: i64 = 58 * 30;
const EVENT_201412_RATE: u32 = 10;
/// `INFECTION_COLLABO_PRESENTS`: `[type, id, num, sct_type]`.
pub const INFECTION_COLLABO_PRESENTS: [[i64; 4]; 3] =
    [[TG_AVATAR_ITEM, 9, 5, 0], [TG_CHARA_CARD, 10011, 1, 0], [TG_AVATAR_PART, 428, 1, 0]];
/// `CLAMPS_CLICK_PRESENT`: `[type, id, num, sct_type]`.
pub const CLAMPS_CLICK_PRESENT: [[i64; 4]; 1] = [[TG_AVATAR_ITEM, 235, 1, 0]];
/// `PRF_INV_ST_SOLVED`, `PRF_INV_ST_FAILED`, `PRF_INV_ST_GIVE_UP`.
const PRF_INV_ENDED: [i64; 3] = [3, 5, 7];

type BoxFut<'a, T> = std::pin::Pin<Box<dyn std::future::Future<Output = anyhow::Result<T>> + Send + 'a>>;

/// Ruby `Float#to_s`.
pub fn ruby_float(f: f64) -> String {
    crate::rule::num::ruby_float_to_s(f)
}

#[derive(FromRow)]
struct SaleRow {
    id: i64,
    name: Option<String>,
    price: Option<f64>,
    rm_item_type: Option<i64>,
    item_id: Option<i64>,
    num: Option<i64>,
    order: Option<i64>,
    state: Option<i64>,
    image_url: Option<String>,
    tab: Option<i64>,
    description: Option<String>,
    view_frame: Option<i64>,
    extra_id: Option<i64>,
    sale_type: Option<i64>,
    deck_image_url: Option<String>,
}

/// `RealMoneyItem.get_sale_list`: the item count and the flattened columns
/// joined with commas.
/// Kept in the shared cache `real_mone_item_sale_list:` with no expiry.
pub async fn real_money_sale_list(pool: &SqlitePool) -> anyhow::Result<(usize, String)> {
    let key = "real_mone_item_sale_list:";
    if let Some(v) = crate::db::cache::get(pool, key).await? {
        let (n, s): (usize, String) = serde_json::from_value(v)?;
        return Ok((n, s));
    }
    let ret = real_money_sale_list_db(pool).await?;
    crate::db::cache::set(pool, key, &serde_json::json!([ret.0, ret.1]), 0).await?;
    Ok(ret)
}

async fn real_money_sale_list_db(pool: &SqlitePool) -> anyhow::Result<(usize, String)> {
    let rows: Vec<SaleRow> = sqlx::query_as(
        "SELECT id, name, price, rm_item_type, item_id, num, `order`, state, image_url, tab, description, view_frame, \
         extra_id, sale_type, deck_image_url FROM real_money_items",
    )
    .fetch_all(pool)
    .await?;
    let i = |v: Option<i64>| v.map(|v| v.to_string()).unwrap_or_default();
    let s = |v: &Option<String>| v.clone().unwrap_or_default();
    let columns: [Vec<String>; 15] = [
        rows.iter().map(|r| r.id.to_string()).collect(),
        rows.iter().map(|r| s(&r.name)).collect(),
        rows.iter().map(|r| r.price.map(ruby_float).unwrap_or_default()).collect(),
        rows.iter().map(|r| i(r.rm_item_type)).collect(),
        rows.iter().map(|r| i(r.item_id)).collect(),
        rows.iter().map(|r| i(r.num)).collect(),
        rows.iter().map(|r| i(r.order)).collect(),
        rows.iter().map(|r| i(r.state)).collect(),
        rows.iter().map(|r| s(&r.image_url)).collect(),
        rows.iter().map(|r| i(r.tab)).collect(),
        rows.iter().map(|r| s(&r.description)).collect(),
        rows.iter().map(|r| i(r.view_frame)).collect(),
        rows.iter().map(|r| i(r.extra_id)).collect(),
        rows.iter().map(|r| i(r.sale_type)).collect(),
        rows.iter().map(|r| s(&r.deck_image_url)).collect(),
    ];
    let flat: Vec<String> = columns.into_iter().flatten().collect();
    Ok((rows.len(), flat.join(",")))
}

/// The fields of a `RealMoneyItem` (or `EventSerial`) that give items.
#[derive(Debug, Clone, Copy)]
pub struct Rmi {
    pub kind: i64,
    pub item_id: i64,
    pub num: i64,
    pub extra_id: i64,
}

/// A NULL rm_item_type: no `when` matches it.
const NIL_KIND: i64 = i64::MIN;
/// A NULL num: `nil.times` raises.
const NIL_NUM: i64 = i64::MIN;

/// `RealMoneyItem[id]`.
async fn real_money_item(pool: &SqlitePool, id: i64) -> anyhow::Result<Option<Rmi>> {
    type R = (Option<i64>, Option<i64>, Option<i64>, Option<i64>);
    let r: Option<R> = crate::db::model_cache::cols(
        pool,
        &crate::db::model_cache::REAL_MONEY_ITEM,
        id,
        &["rm_item_type", "item_id", "num", "extra_id"],
    )
    .await?;
    Ok(r.map(|(k, i, num, e)| Rmi { kind: k.unwrap_or(NIL_KIND), item_id: n(i), num: num.unwrap_or(NIL_NUM), extra_id: n(e) }))
}

/// `Model[id].name` of a cached master table.
async fn name_of(pool: &SqlitePool, table: &str, id: i64) -> anyhow::Result<String> {
    let m = crate::db::model_cache::by_table(table).unwrap();
    let r: Option<Option<String>> = crate::db::model_cache::col(pool, m, id, "name").await?;
    match r {
        Some(name) => Ok(name.unwrap_or_default()),
        None => anyhow::bail!("undefined method `name' for nil:NilClass"),
    }
}

/// `CharaCard[id]`: `(name, level, rarity)`.
async fn chara_card(pool: &SqlitePool, id: i64) -> anyhow::Result<(Option<String>, Option<i64>, Option<i64>)> {
    let r: Option<(Option<String>, Option<i64>, Option<i64>)> =
        crate::db::model_cache::cols(pool, &crate::db::model_cache::CHARA_CARD, id, &["name", "level", "rarity"]).await?;
    let Some(r) = r else { anyhow::bail!("undefined method `name' for nil:NilClass") };
    Ok(r)
}

/// `nil > 5` raises.
fn gt(v: Option<i64>, x: i64) -> anyhow::Result<bool> {
    match v {
        Some(v) => Ok(v > x),
        None => anyhow::bail!("undefined method `>' for nil:NilClass"),
    }
}

/// The name of one present of `INFECTION_COLLABO_PRESENTS` /
/// `CLAMPS_CLICK_PRESENT` (`None` for other types).
async fn present_name(pool: &SqlitePool, item: &[i64; 4]) -> anyhow::Result<Option<String>> {
    let [t, id, num, _] = *item;
    let times = if num > 1 { format!("×{num}") } else { String::new() };
    Ok(match t {
        TG_CHARA_CARD => {
            let (name, level, rarity) = chara_card(pool, id).await?;
            let mut name = name;
            if gt(level, 0)? {
                // `nil += ...` raises.
                let Some(nm) = name.as_mut() else { anyhow::bail!("undefined method `+' for nil:NilClass") };
                nm.push_str(&format!(":LV{}", level.unwrap()));
                if gt(rarity, 5)? {
                    nm.push('R');
                }
            }
            // A nil name joins as "".
            match name {
                Some(nm) => Some(nm + &times),
                None if num > 1 => anyhow::bail!("undefined method `+' for nil:NilClass"),
                None => Some(String::new()),
            }
        }
        TG_AVATAR_ITEM => {
            // `AvatarItem[id].name + times`: a nil name raises at `+` (a nil name alone joins as "").
            let m = crate::db::model_cache::by_table("avatar_items").unwrap();
            let r: Option<Option<String>> = crate::db::model_cache::col(pool, m, id, "name").await?;
            match r {
                None => anyhow::bail!("undefined method `name' for nil:NilClass"),
                Some(Some(name)) => Some(name + &times),
                Some(None) if num > 1 => anyhow::bail!("undefined method `+' for nil:NilClass"),
                Some(None) => Some(String::new()),
            }
        }
        TG_AVATAR_PART => Some(name_of(pool, "avatar_parts", id).await?),
        _ => None,
    })
}

/// `InfectionCollaboSerial::present_names`.
pub async fn infection_present_names(pool: &SqlitePool) -> anyhow::Result<String> {
    let mut names = Vec::new();
    for item in &INFECTION_COLLABO_PRESENTS {
        names.extend(present_name(pool, item).await?);
    }
    Ok(names.join("+"))
}

/// A matching `EventSerial` (`EventSerial::check`).
pub struct EventSerial {
    pub rmi: Rmi,
}

impl EventSerial {
    /// `EventSerial::check(serial, pass)`: marks the serial used.
    pub async fn check(pool: &SqlitePool, serial: &str, pass: &str) -> anyhow::Result<Option<Self>> {
        crate::db::sql_literal_check(serial)?;
        type R = (i64, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<i64>, Option<String>);
        let r: Option<R> = sqlx::query_as(
            "SELECT id, rm_item_type, item_id, num, extra_id, state, pass FROM event_serials WHERE serial = ? LIMIT 1",
        )
        .bind(serial)
        .fetch_optional(pool)
        .await?;
        let Some((id, k, i, num, e, state, p)) = r else { return Ok(None) };
        // `es.pass == pass`: the stored UTF-8 String and the packet's
        // ASCII-8BIT one are equal only when the bytes match and are ASCII.
        let same = p.as_deref() == Some(pass) && pass.is_ascii();
        if state != Some(EVENT_SERIAL_STATE_OK) || !(same || p.as_deref() == Some("pass")) {
            return Ok(None);
        }
        // An instance `save_changes`: `before_update` deletes the cached row.
        crate::db::model_cache::delete(pool, &crate::db::model_cache::EVENT_SERIAL, id).await?;
        crate::db::require_one(sqlx::query("UPDATE event_serials SET state = ?, updated_at = ? WHERE id = ?")
            .bind(EVENT_SERIAL_STATE_DONE)
            .bind(time::format(time::now()))
            .bind(id)
            .execute(pool)
            .await?.rows_affected(), "update")?;
        Ok(Some(Self { rmi: Rmi { kind: k.unwrap_or(NIL_KIND), item_id: n(i), num: num.unwrap_or(NIL_NUM), extra_id: n(e) } }))
    }

    /// `"#{es.name}"`, plus `"+#{rmi.name}"` of the set item.
    pub async fn display_name(&self, pool: &SqlitePool) -> anyhow::Result<String> {
        let id = self.rmi.item_id;
        let mut s = match self.rmi.kind {
            RMI_TYPE_ITEM => name_of(pool, "avatar_items", id).await?,
            RMI_TYPE_PARTS => name_of(pool, "avatar_parts", id).await?,
            RMI_TYPE_EVENT_CARD => name_of(pool, "event_cards", id).await?,
            RMI_TYPE_WEAPON_CARD => name_of(pool, "weapon_cards", id).await?,
            RMI_TYPE_CHARA_CARD => {
                let (name, level, rarity) = chara_card(pool, id).await?;
                // `"#{cc.name}:LV#{cc.level}#{"R" if cc.rarity>5}"`: nil interpolates as "".
                let s = |v: Option<i64>| v.map_or(String::new(), |v| v.to_string());
                format!("{}:LV{}{}", name.unwrap_or_default(), s(level), if gt(rarity, 5)? { "R" } else { "" })
            }
            _ => String::new(),
        };
        if self.rmi.extra_id > 0 {
            // `RealMoneyItem[es.extra_id]`
            let r: Option<Option<String>> =
                crate::db::model_cache::col(pool, &crate::db::model_cache::REAL_MONEY_ITEM, self.rmi.extra_id, "name").await?;
            if let Some(name) = r {
                s += "+";
                s += &name.unwrap_or_default();
            }
        }
        Ok(s)
    }
}

/// Ruby `String#hex`.
fn ruby_hex(s: &[char]) -> i128 {
    let mut i = 0;
    // ISSPACE: ASCII whitespace only.
    while i < s.len() && matches!(s[i], ' ' | '\t' | '\n' | '\x0b' | '\x0c' | '\r') {
        i += 1;
    }
    let neg = match s.get(i) {
        Some('-') => {
            i += 1;
            true
        }
        Some('+') => {
            i += 1;
            false
        }
        _ => false,
    };
    if s.get(i) == Some(&'0') && matches!(s.get(i + 1), Some('x' | 'X')) && s.get(i + 2).is_some_and(|c| c.is_ascii_hexdigit()) {
        i += 2;
    }
    let mut v: i128 = 0;
    while let Some(c) = s.get(i) {
        if let Some(d) = c.to_digit(16) {
            v = v.saturating_mul(16).saturating_add(d as i128);
        } else if *c == '_' && i > 0 && s[i - 1].is_ascii_hexdigit() && s.get(i + 1).is_some_and(|c| c.is_ascii_hexdigit()) {
        } else {
            break;
        }
        i += 1;
    }
    if neg {
        -v
    } else {
        v
    }
}

/// `ES_SHUFFLE_SET` of `InfectionCollaboSerial`.
const ES_SHUFFLE_SET: [usize; 64] = [
    3, 9, 0, 5, 11, 1, 4, 12, 10, 8, 4, 3, 8, 7, 9, 11, 10, 5, 0, 12, 10, 4, 12, 8, 0, 5, 11, 3, 7, 9, 1, 0, 4, 8, 9, 11, 10,
    3, 7, 12, 11, 4, 1, 5, 10, 7, 9, 12, 8, 3, 3, 8, 0, 10, 7, 12, 4, 5, 9, 11, 3, 11, 1, 12,
];

/// `InfectionCollaboSerial::check_infection_serial(s)`.
pub fn check_infection_serial(serial: &str) -> bool {
    // The socket's ASCII-8BIT string: `length` and `[]` count bytes.
    let raw = unlight_protocol::rawstr::decode(serial.as_bytes()).into_owned();
    let mut s: Vec<char> = raw.into_iter().filter(|b| *b != b'-').map(|b| b as char).collect();
    let mut ret = s.len() == 13;
    if ret {
        ret = ruby_hex(&s) != 0;
    }
    let one = |s: &[char], i: usize| ruby_hex(&s[i..=i]);
    let num = if ret { one(&s, 2) + one(&s, 6) } else { 0 };
    for i in (0..num.max(0) as usize).rev() {
        s.swap(ES_SHUFFLE_SET[i * 2 + 1], ES_SHUFFLE_SET[i * 2]);
    }
    let two = |s: &[char], i: usize| ruby_hex(&s[i..i + 2]);
    ret = ret && (two(&s, 2) + two(&s, 6)) % 8 == one(&s, 8);
    ret = ret && two(&s, 9) % 11 == one(&s, 11);
    ret = ret && (two(&s, 4) + two(&s, 0)) % 14 == one(&s, 12);
    ret
}

/// `InfectionCollaboSerial::check(serial, player_id, server_type)`.
pub async fn infection_serial_check(
    pool: &SqlitePool,
    serial: &str,
    player_id: i64,
    server_type: Option<i64>,
) -> anyhow::Result<bool> {
    let set_serial = serial.replace('-', "");
    crate::db::sql_literal_check(&set_serial)?;
    let (used,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM infection_collabo_serials WHERE (serial = ? OR player_id = ?) AND server_type IS ?",
    )
    .bind(&set_serial)
    .bind(player_id)
    .bind(server_type)
    .fetch_one(pool)
    .await?;
    if used > 0 || !check_infection_serial(serial) {
        return Ok(false);
    }
    let (st_c, st_u) = crate::time::save_stamps();
    sqlx::query(
        "INSERT INTO infection_collabo_serials (serial, player_id, server_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&set_serial)
    .bind(player_id)
    .bind(server_type)
    .bind(&st_c)
    .bind(&st_u)
    .execute(pool)
    .await?;
    Ok(true)
}

impl LiveAvatar {
    /// `real_money_item_to_item(rmi)`.
    pub fn real_money_item_to_item(&mut self, rmi: Rmi) -> BoxFut<'_, ()> {
        Box::pin(async move {
            let id = rmi.item_id;
            // A DECK gives its set cards before `rmi.num.times` raises.
            let typed = [RMI_TYPE_ITEM, RMI_TYPE_PARTS, RMI_TYPE_EVENT_CARD, RMI_TYPE_WEAPON_CARD, RMI_TYPE_CHARA_CARD];
            if rmi.num == NIL_NUM && typed.contains(&rmi.kind) {
                anyhow::bail!("undefined method `times' for nil:NilClass");
            }
            for _ in 0..rmi.num {
                match rmi.kind {
                    RMI_TYPE_ITEM => {
                        self.ach_live().get_item(id).await?;
                        self.sync().await?;
                    }
                    RMI_TYPE_PARTS => {
                        self.ach_live().get_part(id, true).await?;
                        self.sync().await?;
                    }
                    RMI_TYPE_EVENT_CARD => {
                        self.ach_live().get_slot_card(Some(SCT_EVENT), id, true).await?;
                        self.sync().await?;
                    }
                    RMI_TYPE_WEAPON_CARD => {
                        self.ach_live().get_slot_card(Some(SCT_WEAPON), id, true).await?;
                        self.sync().await?;
                    }
                    RMI_TYPE_CHARA_CARD => {
                        self.ach_live().get_chara_card(id).await?;
                        self.sync().await?;
                    }
                    _ => break,
                }
            }
            if rmi.kind == RMI_TYPE_DECK {
                // The set items go into the deck; the deck ends the set itself.
                let list = self.real_money_deck_set_all_cards(rmi, Vec::new()).await?;
                if rmi.num == NIL_NUM {
                    anyhow::bail!("undefined method `times' for nil:NilClass");
                }
                for _ in 0..rmi.num {
                    self.create_deck(rmi.item_id, &list).await?;
                }
                return Ok(());
            }
            if rmi.extra_id != 0 {
                if let Some(r) = real_money_item(&self.pool, rmi.extra_id).await? {
                    self.real_money_item_to_item(r).await?;
                }
            }
            Ok(())
        })
    }

    /// `real_money_deck_set_all_cards(rmi, list)`.
    fn real_money_deck_set_all_cards(
        &mut self,
        rmi: Rmi,
        mut list: Vec<(i64, Option<i64>)>,
    ) -> BoxFut<'_, Vec<(i64, Option<i64>)>> {
        Box::pin(async move {
            let cards = [RMI_TYPE_EVENT_CARD, RMI_TYPE_WEAPON_CARD, RMI_TYPE_CHARA_CARD];
            if rmi.num == NIL_NUM && cards.contains(&rmi.kind) {
                anyhow::bail!("undefined method `times' for nil:NilClass");
            }
            for _ in 0..rmi.num {
                let inv = match rmi.kind {
                    RMI_TYPE_EVENT_CARD => self.ach_live().get_slot_card(Some(SCT_EVENT), rmi.item_id, true).await?,
                    RMI_TYPE_WEAPON_CARD => self.ach_live().get_slot_card(Some(SCT_WEAPON), rmi.item_id, true).await?,
                    RMI_TYPE_CHARA_CARD => self.ach_live().get_chara_card(rmi.item_id).await?,
                    _ => break,
                };
                self.sync().await?;
                list.push((rmi.kind, inv));
            }
            if rmi.extra_id != 0 {
                if let Some(r) = real_money_item(&self.pool, rmi.extra_id).await? {
                    list = self.real_money_deck_set_all_cards(r, list).await?;
                }
            }
            Ok(list)
        })
    }

    /// `get_real_money_item`: gives the items of every paid `PaymentLog` and
    /// returns `(payment_id, rm_item_id, num)` of each.
    pub async fn get_real_money_item(&mut self) -> anyhow::Result<Vec<(i64, i64, i64)>> {
        let pid = self.row.player_id.unwrap_or(0);
        let logs: Vec<(i64, Option<i64>, Option<i64>)> =
            sqlx::query_as("SELECT id, real_money_item_id, num FROM payment_logs WHERE player_id = ? AND result = ?")
                .bind(pid)
                .bind(PAYMENT_STATE_PAYED)
                .fetch_all(&self.pool)
                .await?;
        let mut ret = Vec::new();
        if !logs.is_empty() {
            // `PaymentLog.db.transaction do ... end` around the logs.
            let began = crate::db::transaction_begin(&self.pool).await?;
            let r = self.give_real_money_items(&logs, &mut ret).await;
            match crate::db::transaction_end(&self.pool, began, r).await? {
                true => {}
                // `return if result == STATE_END` left the block (committed)
                // and the method with nil: the caller's `each` raises.
                false => {
                    self.sync().await?;
                    anyhow::bail!("undefined method `each' for nil:NilClass");
                }
            }
        }
        self.sync().await?;
        Ok(ret)
    }

    /// The block of `get_real_money_item`'s transaction; false where it returns.
    async fn give_real_money_items(&mut self, logs: &[(i64, Option<i64>, Option<i64>)], ret: &mut Vec<(i64, i64, i64)>) -> anyhow::Result<bool> {
        for &(id, _, _) in logs {
            // p_log.lock!; p_log.refresh; `return if result == STATE_END`.
            let row: Option<(Option<i64>, Option<i64>, Option<i64>)> =
                sqlx::query_as("SELECT real_money_item_id, num, result FROM payment_logs WHERE id = ?")
                    .bind(id)
                    .fetch_optional(&self.pool)
                    .await?;
            let Some((rmi_id, num, result)) = row else { anyhow::bail!("Record not found") };
            if result == Some(PAYMENT_STATE_END) {
                return Ok(false);
            }
            let Some(num) = num else { anyhow::bail!("undefined method `times' for nil:NilClass") };
            crate::db::require_one(sqlx::query("UPDATE payment_logs SET result = ?, updated_at = ? WHERE id = ?")
                .bind(PAYMENT_STATE_END)
                .bind(time::format(time::now()))
                .bind(id)
                .execute(&self.pool)
                .await?.rows_affected(), "update")?;
            // `p_log.real_money_item`: loaded once on the refreshed log.
            let mut item: Option<Option<Rmi>> = None;
            for _ in 0..num {
                if item.is_none() {
                    item = Some(match rmi_id {
                        Some(id) => real_money_item(&self.pool, id).await?,
                        None => None,
                    });
                }
                if let Some(r) = item.unwrap() {
                    self.real_money_item_to_item(r).await?;
                }
            }
            ret.push((id, n(rmi_id), num));
        }
        Ok(true)
    }

    /// `get_num_of_retries`: how many Clamps checks have come due.
    fn get_num_of_retries(&mut self) -> i64 {
        let now = time::now();
        let Some(lct) = self.last_check_time else {
            self.last_check_time = Some(now);
            return 0;
        };
        let num = (now - lct).num_milliseconds() / (EVENT_201412_CHECK_INTARVAL * 1000);
        if num > 0 {
            self.last_check_time = Some(lct + chrono::Duration::seconds(EVENT_201412_CHECK_INTARVAL * num));
        }
        num
    }

    /// `clamps_appear?`.
    pub fn clamps_appear(&mut self) -> bool {
        let num = self.get_num_of_retries();
        for _ in 0..num {
            if crate::rule::rng::kernel_below(EVENT_201412_RATE as u64) == 0 {
                self.present_has_received = false;
                return true;
            }
        }
        false
    }

    /// The body of `cs_clamps_click`: the message to send.
    pub async fn clamps_click(&mut self) -> anyhow::Result<String> {
        if self.present_has_received {
            return Ok("ERROR".into());
        }
        let mut names = Vec::new();
        for item in &CLAMPS_CLICK_PRESENT {
            names.extend(present_name(&self.pool, item).await?);
            let [t, id, num, sct] = *item;
            self.ach_live().get_treasures(t, id, Some(sct), num, true).await?;
            self.present_has_received = true;
        }
        self.sync().await?;
        Ok(names.join("+"))
    }

    /// The presents of `cs_infection_collabo_serial_code`.
    pub async fn infection_collabo_presents(&mut self) -> anyhow::Result<()> {
        for [t, id, num, sct] in INFECTION_COLLABO_PRESENTS {
            self.ach_live().get_treasures(t, id, Some(sct), num, true).await?;
        }
        self.sync().await
    }

    /// `get_notice_selectable_item(args)`.
    pub async fn get_notice_selectable_item(&mut self, args: &str) -> anyhow::Result<()> {
        let a = ruby_split(args, ",");
        if a.len() % 2 == 1 {
            anyhow::bail!("odd number of arguments for Hash");
        }
        let arg_set: Vec<(&str, &str)> = a.chunks(2).map(|c| (c[0], c[1])).collect();
        let Some((nid, _)) = self.notice_row().await? else {
            anyhow::bail!("undefined method `get_type_message' for nil:NilClass")
        };
        let msg = self.type_message(nid, &[NOTICE_TYPE_GET_SELECTABLE_ITEM], false).await?;
        let cnt = ruby_split(&msg, "|").len() as i64;
        if cnt == 0 || arg_set.is_empty() {
            return Ok(());
        }
        for nc in self.clear_body(nid, cnt).await?.into_iter().flatten() {
            let a = ruby_split(&nc, ":");
            if a.first().map_or(0, |t| ruby_to_i(t)) != NOTICE_TYPE_GET_SELECTABLE_ITEM {
                continue;
            }
            let last = a.last().copied().unwrap_or("");
            let a_id = ruby_to_i(last);
            // Hash[]: a repeated key keeps its last value.
            let select_index = arg_set.iter().rev().find(|(k, _)| *k == last).map_or(255, |(_, v)| ruby_to_i(v));
            let item_set = self.ach_live().selectable_array(a_id).await?;
            self.sync().await?;
            let Some(item_set) = item_set else {
                anyhow::bail!("undefined method `get_selectable_array' for nil:NilClass")
            };
            let len = item_set.len() as i64;
            if len > select_index {
                let idx = if select_index < 0 { select_index + len } else { select_index };
                let Some(item) = (idx >= 0).then(|| &item_set[idx as usize]) else {
                    anyhow::bail!("undefined method `[]' for nil:NilClass")
                };
                let g = |i: usize| item.get(i).copied();
                // `get_treasures(item[0], item[1], item[3], item[2], false)`: missing elements are nil.
                match (g(0), g(1), g(2)) {
                    (Some(genr), Some(id), Some(num)) => {
                        self.ach_live().get_treasures(genr, id, g(3), num, false).await?;
                    }
                    _ => {
                        let lit = |v: Option<i64>| v.map_or(crate::db::scenario::Lit::Nil, crate::db::scenario::Lit::Int);
                        self.ach_live().get_treasures_lit(&lit(g(0)), &lit(g(1)), &lit(g(3)), &lit(g(2))).await?;
                    }
                }
            }
        }
        self.sync().await
    }

    /// The `new_profound_inventory_check` part that needs no Raid data: the
    /// number of unfinished profound inventories.
    pub async fn profound_battle_count(&self) -> anyhow::Result<i64> {
        let (c,): (i64,) = sqlx::query_as(&format!(
            "SELECT COUNT(*) FROM profound_inventories WHERE avatar_id = ? AND (state IS NULL OR state NOT IN ({}, {}, {}))",
            PRF_INV_ENDED[0], PRF_INV_ENDED[1], PRF_INV_ENDED[2]
        ))
        .bind(self.id())
        .fetch_one(&self.pool)
        .await?;
        Ok(c)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn floats_print_like_ruby() {
        assert_eq!(ruby_float(30.0), "30.0");
        assert_eq!(ruby_float(0.0), "0.0");
        assert_eq!(ruby_float(4.99), "4.99");
        assert_eq!(ruby_float(1e16), "1.0e+16");
    }

    #[test]
    fn hex_like_ruby() {
        let h = |s: &str| ruby_hex(&s.chars().collect::<Vec<_>>());
        assert_eq!(h("ff"), 255);
        assert_eq!(h("0x1f"), 31);
        assert_eq!(h("zz"), 0);
        assert_eq!(h("1_0g"), 16);
        assert_eq!(h("-a"), -10);
    }

    #[test]
    fn infection_serials() {
        // Made by the original `create_infection_serial("abc")` and `("hello")`.
        assert!(check_infection_serial("3597-a737-e9496"));
        assert!(check_infection_serial("01f4-ac1a-6cd4d"));
        assert!(!check_infection_serial("1234-5678-9abcd"));
        assert!(!check_infection_serial("0000-0000-00000"));
    }
}
