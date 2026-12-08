//! Avatar parts of the Lobby `@avatar`: `equip_part`, `part_drop` and
//! `check_time_over_part` in `model/avatar.rb`, `PartInventory` and the part
//! effects of `AvatarPart` (`attach` / `detach`).
//!
//! Inventories loaded through `@avatar.part_inventories` point back at
//! `@avatar` itself (Sequel sets the reciprocal of a one_to_many), so their
//! effects send events. `cs_part_drop` loads its inventory with
//! `PartInventory[id]`, whose avatar is a separate object without events.

use chrono::NaiveDateTime;
use sqlx::FromRow;

use crate::db::achievement::AchEvent;
use crate::db::avatar::AVATAR_RECOVERY_SEC;
use crate::db::live_avatar::{n, LiveAvatar, Val};
use crate::time;

pub const ERROR_CANT_EQUIP: u32 = 21;
const APS_USED: i64 = 0b01;
const APS_ACTIVATED: i64 = 0b10;
const APT_B_BODY: i64 = 0;

/// A `part_inventories` row with the `avatar_parts` columns it needs.
#[derive(Debug, Clone, FromRow)]
pub struct PartInv {
    pub id: i64,
    pub avatar_id: Option<i64>,
    pub avatar_part_id: Option<i64>,
    pub used: Option<i64>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub end_at: Option<String>,
    pub before_avatar_id: Option<i64>,
    /// The `avatar_part` association has been loaded (Sequel keeps it on the
    /// instance, nil included).
    #[sqlx(default)]
    pub part_loaded: bool,
    /// `avatar_parts` columns once loaded; `None` when the part does not exist.
    #[sqlx(default)]
    pub part_exists: Option<i64>,
    #[sqlx(default)]
    pub parts_type: Option<i64>,
    #[sqlx(default)]
    pub power_type: Option<i64>,
    #[sqlx(default)]
    pub power: Option<i64>,
    #[sqlx(default)]
    pub duration: Option<i64>,
    #[sqlx(default)]
    pub image: Option<String>,
}

impl PartInv {
    /// The `avatar_part` association (`AvatarPart[avatar_part_id]` through the
    /// model cache), loaded once.
    pub async fn load_part(&mut self, pool: &sqlx::SqlitePool) -> anyhow::Result<()> {
        if self.part_loaded {
            return Ok(());
        }
        let r = crate::db::model_cache::lookup_opt(pool, &crate::db::model_cache::AVATAR_PART, self.avatar_part_id).await?;
        self.set_part(r.as_ref())?;
        Ok(())
    }

    fn set_part(&mut self, r: Option<&crate::db::model_cache::Row>) -> anyhow::Result<()> {
        self.part_loaded = true;
        match r {
            Some(r) => {
                self.part_exists = Some(r.i64("id")?);
                self.parts_type = r.get("parts_type")?;
                self.power_type = r.get("power_type")?;
                self.power = r.get("power")?;
                self.duration = r.get("duration")?;
                self.image = r.get("image")?;
            }
            None => self.part_exists = None,
        }
        Ok(())
    }
}

const PART_SELECT: &str = "SELECT i.id, i.avatar_id, i.avatar_part_id, i.used, i.end_at, i.before_avatar_id \
     FROM part_inventories i";

/// The in-memory inventory object plus the values Sequel last saw, so that
/// `save_changes` writes only what changed.
struct Inv {
    cur: PartInv,
    orig: PartInv,
}

impl Inv {
    fn new(r: PartInv) -> Self {
        Self { orig: r.clone(), cur: r }
    }

    fn used(&self) -> i64 {
        n(self.cur.used)
    }

    /// `equiped?`
    fn equiped(&self) -> bool {
        n(self.cur.avatar_id) != 0 && self.used() & APS_USED == APS_USED
    }

    fn activated(&self) -> bool {
        n(self.cur.avatar_id) != 0 && self.used() & APS_ACTIVATED == APS_ACTIVATED
    }

    fn end_at(&self) -> Option<crate::rtime::RTime> {
        self.cur.end_at.as_deref().and_then(time::parse)
    }

    /// `get_end_at(now)`.
    fn get_end_at(&self, now: NaiveDateTime) -> i64 {
        // `(end_at - now).to_i`, packed as 32 bits
        self.end_at().map_or(0, |e| crate::rtime::float_to_i64_wrapped(e.minus(&now.into())))
    }

    /// Part position names of the image (`e[e.rindex("_p")+2..-1]`).
    fn positions(&self) -> anyhow::Result<Vec<String>> {
        let Some(img) = self.cur.image.clone() else { anyhow::bail!("undefined method `split' for nil:NilClass") };
        // split(/\+/) keeps leading and middle empty segments, which then raise.
        crate::db::achievement::ruby_split(&img, "+")
            .into_iter()
            .map(|e| match e.rfind("_p") {
                Some(i) => Ok(e[i + 2..].to_string()),
                None => anyhow::bail!("undefined method `+' for nil:NilClass"),
            })
            .collect()
    }

    async fn save_changes(&mut self, av: &LiveAvatar) -> anyhow::Result<()> {
        let (c, o) = (&self.cur, &self.orig);
        let mut cols: Vec<(&str, Val)> = Vec::new();
        if c.used != o.used {
            cols.push(("used", Val::I(c.used)));
        }
        if c.end_at != o.end_at {
            cols.push(("end_at", Val::S(c.end_at.clone())));
        }
        if c.avatar_id != o.avatar_id {
            cols.push(("avatar_id", Val::I(c.avatar_id)));
        }
        if c.before_avatar_id != o.before_avatar_id {
            cols.push(("before_avatar_id", Val::I(c.before_avatar_id)));
        }
        if cols.is_empty() {
            return Ok(());
        }
        let set: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
        let sql = format!("UPDATE part_inventories SET {}, updated_at = ? WHERE id = ?", set.join(", "));
        let mut q = sqlx::query(&sql);
        for (_, v) in &cols {
            q = match v {
                Val::I(i) => q.bind(*i),
                Val::S(s) => q.bind(s.clone()),
                Val::B(b) => match crate::db::big_bind(*b) {
                    crate::db::BigVal::I(i) => q.bind(i),
                    crate::db::BigVal::F(f) => q.bind(f),
                },
            };
        }
        // Sequel clears the changed columns before the UPDATE, also when it raises.
        self.orig = self.cur.clone();
        crate::db::require_one(q.bind(time::format(time::now())).bind(c.id).execute(&av.pool).await?.rows_affected(), "update")?;
        Ok(())
    }

    /// `unequip(saving)`; the effect runs on `fx`.
    async fn unequip(&mut self, fx: &mut LiveAvatar, saving: bool) -> anyhow::Result<()> {
        if self.equiped() {
            self.cur.used = Some(self.used() ^ APS_USED);
            self.cur.load_part(&fx.pool).await?;
            if self.cur.part_exists.is_none() {
                anyhow::bail!("undefined method `detach' for nil:NilClass");
            }
            fx.part_effect(&self.cur, false).await?;
            if saving {
                self.save_changes(fx).await?;
            }
        }
        Ok(())
    }

    /// `equip` (with `activate`); the effect runs on `@avatar`.
    async fn equip(&mut self, av: &mut LiveAvatar) -> anyhow::Result<()> {
        if !self.equiped() {
            self.cur.used = Some(self.used() | APS_USED);
            self.cur.load_part(&av.pool).await?;
            if !self.activated() && self.cur.part_exists.is_some() && self.cur.duration != Some(0) {
                // `nil != 0` holds, then `nil * 60` raises.
                let Some(d) = self.cur.duration else { anyhow::bail!("undefined method `*' for nil:NilClass") };
                let end = time::now() + chrono::Duration::seconds(d * 60);
                self.cur.end_at = Some(time::format(end));
                self.cur.used = Some(self.used() | APS_ACTIVATED);
            }
            if self.cur.part_exists.is_some() {
                av.part_effect(&self.cur, true).await?;
            }
            self.save_changes(av).await?;
        }
        Ok(())
    }

    /// `vanish_part`.
    async fn vanish(&mut self, av: &LiveAvatar) -> anyhow::Result<()> {
        self.cur.before_avatar_id = self.cur.avatar_id;
        self.cur.avatar_id = Some(0);
        self.save_changes(av).await
    }

    /// `work_end?`: past `end_at`, the part is taken off and vanishes.
    async fn work_end(&mut self, av: &mut LiveAvatar) -> anyhow::Result<bool> {
        let ended = self.end_at().is_some_and(|e| time::now() > e);
        if ended {
            self.unequip(av, false).await?;
            self.vanish(av).await?;
        }
        Ok(ended)
    }
}

/// Result of `equip_part`: `[error, id, unequipped, remain, used]`.
pub struct EquipResult {
    pub error: u32,
    pub id: i64,
    pub unequipped: Vec<i64>,
    pub remain: i64,
    pub used: i64,
}

impl LiveAvatar {
    /// `part_inventories` (always freshly loaded: every caller refreshes).
    async fn part_inventories(&mut self) -> anyhow::Result<Vec<Inv>> {
        let rows: Vec<PartInv> = sqlx::query_as(&format!("{PART_SELECT} WHERE i.avatar_id = ? ORDER BY i.id"))
            .bind(self.id())
            .fetch_all(&self.pool)
            .await?;
        crate::db::times_ok(&self.pool, "part_inventories", &rows.iter().map(|p| p.id).collect::<Vec<_>>()).await?;
        Ok(rows.into_iter().map(Inv::new).collect())
    }

    /// `save_changes` of one integer column when its value changed.
    /// `raw` is the value before the clamp: Sequel marks the column changed at
    /// `+=` when it differs, and `save_changes` then writes it even when the
    /// clamp put the old value back.
    async fn set_stat(&mut self, col: &'static str, raw: i64, v: i64) -> anyhow::Result<()> {
        let slot = match col {
            "recovery_interval" => &mut self.row.recovery_interval,
            "quest_inventory_max" => &mut self.row.quest_inventory_max,
            "exp_pow" => &mut self.row.exp_pow,
            "gem_pow" => &mut self.row.gem_pow,
            _ => &mut self.row.quest_find_pow,
        };
        if *slot != Some(v) || *slot != Some(raw) {
            *slot = Some(v);
            self.save(&[(col, Val::I(Some(v)))]).await?;
        }
        Ok(())
    }

    /// `AvatarPart#attach` / `#detach`: the `PART_EFFECTS` of the part.
    async fn part_effect(&mut self, p: &PartInv, attached: bool) -> anyhow::Result<()> {
        // PART_EFFECTS[power_type]: a negative type counts from the end, nil raises.
        let Some(pt) = p.power_type else { anyhow::bail!("no implicit conversion from nil to integer") };
        let kind = crate::db::live_avatar::ruby_index(6, pt).unwrap_or(0);
        if kind == 0 {
            return Ok(());
        }
        // `-1*v` / `x += v` with a nil power.
        let Some(v) = p.power else { anyhow::bail!("nil can't be coerced into Integer") };
        let up = if attached { v } else { -v };
        let nm = crate::db::live_avatar::nm;
        match kind {
            1 => {
                let raw = nm(self.row.recovery_interval, "+")? - up * 60;
                self.set_stat("recovery_interval", raw, raw.clamp(60, AVATAR_RECOVERY_SEC)).await?;
                self.energy_recovery_check(true).await?;
                self.push(AchEvent::PartStat("recovery_interval", n(self.row.recovery_interval)))?;
            }
            2 => {
                let v = nm(self.row.quest_inventory_max, "+")? + up;
                self.set_stat("quest_inventory_max", v, v).await?;
                self.push(AchEvent::PartStat("quest_inventory_max", n(self.row.quest_inventory_max)))?;
            }
            3 => {
                let v = nm(self.row.exp_pow, "+")? + up;
                self.set_stat("exp_pow", v, v).await?;
                self.push(AchEvent::PartStat("exp_pow", n(self.row.exp_pow)))?;
            }
            4 => {
                let v = nm(self.row.gem_pow, "+")? + up;
                self.set_stat("gem_pow", v, v).await?;
                self.push(AchEvent::PartStat("gem_pow", n(self.row.gem_pow)))?;
            }
            5 => {
                let raw = nm(self.row.quest_find_pow, "+")? - up;
                self.set_stat("quest_find_pow", raw, raw.min(100)).await?;
                self.push(AchEvent::PartStat("quest_find_pow", n(self.row.quest_find_pow)))?;
            }
            _ => {}
        }
        Ok(())
    }

    /// `check_time_over_part(true)`.
    pub async fn check_time_over_part(&mut self) -> anyhow::Result<()> {
        self.refresh().await?;
        for mut pi in self.part_inventories().await? {
            if pi.work_end(self).await? {
                tracing::info!("<UID:{}>Avatart:[chck_time_over] {}", n(self.row.player_id), pi.cur.id);
                self.push(AchEvent::VanishPart(pi.cur.id, true))?;
            }
        }
        Ok(())
    }

    /// `equip_part(inv_id)`: equip, or take off when already equipped.
    pub async fn equip_part(&mut self, inv_id: i64) -> anyhow::Result<EquipResult> {
        let mut ret = EquipResult { error: 0, id: 0, unequipped: Vec::new(), remain: 0, used: 0 };
        self.refresh().await?;
        let mut list = self.part_inventories().await?;
        let Some(idx) = list.iter().position(|p| p.cur.id == inv_id) else {
            ret.error = ERROR_CANT_EQUIP;
            return Ok(ret);
        };
        let mut i = list.remove(idx);
        if i.work_end(self).await? {
            tracing::info!("<UID:{}>Avatart:[chck_time_over] {}", n(self.row.player_id), i.cur.id);
            self.push(AchEvent::VanishPart(i.cur.id, true))?;
            return Ok(ret);
        }
        if i.equiped() {
            i.unequip(self, true).await?;
            ret.unequipped.push(i.cur.id);
            return Ok(ret);
        }
        i.cur.load_part(&self.pool).await?;
        if i.cur.part_exists.is_none() {
            anyhow::bail!("undefined method `parts_type' for nil:NilClass");
        }
        if i.cur.parts_type == Some(APT_B_BODY) {
            for p in list.iter_mut() {
                p.cur.load_part(&self.pool).await?;
                if p.cur.part_exists.is_none() {
                    anyhow::bail!("undefined method `parts_type' for nil:NilClass");
                }
                if p.cur.parts_type == Some(APT_B_BODY) && p.equiped() {
                    p.unequip(self, true).await?;
                    ret.unequipped.push(p.cur.id);
                }
            }
        } else {
            let mine = i.positions()?;
            for p in list.iter_mut() {
                if p.equiped() {
                    p.cur.load_part(&self.pool).await?;
                }
                if p.equiped() && p.cur.part_exists.is_some() && p.cur.parts_type != Some(APT_B_BODY) {
                    let theirs = p.positions()?;
                    if mine.iter().any(|m| theirs.contains(m)) {
                        p.unequip(self, true).await?;
                        ret.unequipped.push(p.cur.id);
                    }
                }
            }
        }
        i.equip(self).await?;
        ret.id = inv_id;
        ret.remain = i.get_end_at(time::now());
        ret.used = i.used();
        Ok(ret)
    }

    /// `PartInventory[id]` owned by this avatar, if any (`cs_part_drop`).
    pub async fn own_part(&self, inv_id: i64) -> anyhow::Result<Option<(bool, PartInv)>> {
        let r: Option<PartInv> = sqlx::query_as(&format!("{PART_SELECT} WHERE i.id = ?"))
            .bind(inv_id)
            .fetch_optional(&self.pool)
            .await?;
        if let Some(p) = &r {
            crate::db::times_ok(&self.pool, "part_inventories", &[p.id]).await?;
        }
        Ok(r.filter(|p| p.avatar_id == Some(self.id())).map(|p| (Inv::new(p.clone()).equiped(), p)))
    }

    /// `part_drop(inv)` with an inventory loaded before the command ran.
    /// Its avatar is loaded from the database on first use, without events.
    pub async fn part_drop(&mut self, inv: PartInv) -> anyhow::Result<()> {
        if inv.avatar_id != Some(self.id()) {
            return Ok(());
        }
        tracing::info!("<UID:{}>Avatart:[part drop] {}", n(self.row.player_id), inv.id);
        let mut inv = Inv::new(inv);
        if inv.equiped() {
            let Some(mut other) = LiveAvatar::load(&self.pool, self.id()).await? else { return Ok(()) };
            inv.unequip(&mut other, true).await?;
        }
        inv.vanish(self).await?;
        self.push(AchEvent::VanishPart(inv.cur.id, false))?;
        Ok(())
    }
}

/// `i.equip` of a new `PartInventory` in `Avatar.regist`: `avatar_part.attach`
/// on the inventory's own (freshly loaded) avatar, before the row is saved.
/// `part` is the inventory's `avatar_part`, already loaded by `activate`.
pub async fn attach_registered_part(pool: &sqlx::SqlitePool, avatar_id: i64, part: Option<&crate::db::model_cache::Row>) -> anyhow::Result<()> {
    let mut p = PartInv {
        id: 0,
        avatar_id: None,
        avatar_part_id: None,
        used: None,
        end_at: None,
        before_avatar_id: None,
        part_loaded: false,
        part_exists: None,
        parts_type: None,
        power_type: None,
        power: None,
        duration: None,
        image: None,
    };
    p.set_part(part)?;
    // `if self.avatar && self.avatar_part`
    if p.part_exists.is_none() {
        return Ok(());
    }
    // PART_EFFECTS[power_type] is nil: nothing to apply.
    if p.power_type.is_some_and(|pt| crate::db::live_avatar::ruby_index(6, pt).unwrap_or(0) == 0) {
        return Ok(());
    }
    let Some(mut av) = LiveAvatar::load(pool, avatar_id).await? else { return Ok(()) };
    av.part_effect(&p, true).await
}
