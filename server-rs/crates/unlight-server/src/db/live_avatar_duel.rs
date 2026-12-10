//! What a duel result does to the avatar (`Avatar#set_exp`, `set_gems`,
//! `set_duel_deck_exp`, `failed_achievement`) and the Reward game's
//! effects on it (rule/reward.rb `cancel`).

use std::sync::LazyLock;

use crate::db::achievement::{card_check_achievement_ids, AchEvent, CardList};
use crate::db::live_avatar::{n, nm, LiveAvatar, Val};
use crate::rule::reward::RewardEffect;
use crate::time;

fn ints(name: &str) -> Vec<i64> {
    crate::rule::reward::C[name].as_array().unwrap().iter().map(|v| v.as_i64().unwrap()).collect()
}

static LEVEL_EXP_TABLE: LazyLock<Vec<i64>> = LazyLock::new(|| ints("LEVEL_EXP_TABLE"));
static LEVEL_ENG_BOUNUS: LazyLock<Vec<i64>> = LazyLock::new(|| ints("LEVEL_ENG_BOUNUS"));
const DECK_LEVEL_EXP_TABLE: [i64; 151] = include!("deck_level_exp.in");

/// Integer column assignment of a Float (`Integer(value)`: truncates).
fn trunc(f: f64) -> i64 {
    f.trunc() as i64
}

impl LiveAvatar {
    /// `set_exp(i)` (refreshes first). `i` may be a Float.
    pub async fn set_exp(&mut self, i: f64) -> anyhow::Result<()> {
        self.set_exp_r(i, true).await
    }

    /// `set_exp(i, r)`: refreshes first only when `r`.
    pub async fn set_exp_r(&mut self, i: f64, r: bool) -> anyhow::Result<()> {
        if r {
            self.refresh().await?;
        }
        let old = nm(self.row.exp, "+")?;
        let exp = trunc(old as f64 + i);
        if self.row.exp != Some(exp) {
            self.row.exp = Some(exp);
            self.save(&[("exp", Val::I(Some(exp)))]).await?;
        }
        self.check_level_up().await?;
        self.push(AchEvent::Exp(n(self.row.exp)))?;
        Ok(())
    }

    /// `check_level_up`.
    fn check_level_up(&mut self) -> crate::db::live_avatar::BoxFut<'_, ()> {
        Box::pin(async move {
            // `self.exp >= LEVEL_EXP_TABLE[self.level]`: the argument is evaluated first.
            let Some(level) = self.row.level else { anyhow::bail!("no implicit conversion from nil to integer") };
            // A negative index counts from the end.
            let need = crate::db::live_avatar::ruby_index(LEVEL_EXP_TABLE.len(), level).map(|i| LEVEL_EXP_TABLE[i]);
            let exp = nm(self.row.exp, ">=")?;
            let Some(need) = need else {
                anyhow::bail!("comparison of Integer with nil failed (LEVEL_EXP_TABLE[{level}])")
            };
            if exp >= need {
                let bonus = crate::db::live_avatar::ruby_index(LEVEL_ENG_BOUNUS.len(), level)
                    .map(|i| LEVEL_ENG_BOUNUS[i])
                    .ok_or_else(|| anyhow::anyhow!("nil can't be coerced into Integer (LEVEL_ENG_BOUNUS[{level}])"))?;
                let mut cols = Vec::new();
                let em = nm(self.row.energy_max, "+")? + bonus;
                if self.row.energy_max != Some(em) {
                    self.row.energy_max = Some(em);
                    cols.push(("energy_max", Val::I(Some(em))));
                }
                if nm(self.row.energy, "<")? < em {
                    self.row.energy = Some(em);
                    cols.push(("energy", Val::I(Some(em))));
                }
                self.row.level = Some(level + 1);
                cols.push(("level", Val::I(Some(level + 1))));
                self.save(&cols).await?;
                self.push(AchEvent::LevelUp(level + 1))?;
                // `Player[self.player_id].invite_succeed(self.name)` when INVITE_SUCC_LEVEL == level
                // (0 in the shipped locale: reached from level -1 only).
                if crate::db::regist::int("INVITE_SUCC_LEVEL") == level + 1 {
                    let pl: Option<(Option<String>,)> = crate::db::sql::query_as("SELECT name FROM players WHERE id = ?")
                        .bind(self.row.player_id)
                        .fetch_optional(&self.pool)
                        .await?;
                    let Some((pl_name,)) = pl else { anyhow::bail!("undefined method `invite_succeed' for nil:NilClass") };
                    let name = self.row.name.clone().unwrap_or_default();
                    crate::db::regist::invite_succeed(&self.pool, &pl_name.unwrap_or_default(), &name).await?;
                }
                self.check_level_up().await?;
            }
            Ok(())
        })
    }

    /// `set_gems(i)` (refreshes first). `i` may be a Float.
    pub async fn set_gems_f(&mut self, i: f64) -> anyhow::Result<()> {
        self.set_gems_fr(i, true).await
    }

    /// `set_gems(i, r)` with a Float: refreshes first only when `r`.
    pub async fn set_gems_fr(&mut self, i: f64, r: bool) -> anyhow::Result<()> {
        if r {
            self.refresh().await?;
        }
        let Some(g) = self.row.gems else { anyhow::bail!("undefined method `+' for nil:NilClass") };
        let gems = (g as f64 + i).trunc() as i128;
        if self.row.gems != Some(gems) {
            self.row.gems = Some(gems);
            self.save(&[("gems", Val::B(Some(gems)))]).await?;
        }
        self.push(AchEvent::Gems(gems))?;
        Ok(())
    }

    /// `set_gems(i)` with an Integer `i`: exact (Bignum) arithmetic.
    pub async fn set_gems_i(&mut self, i: i128) -> anyhow::Result<()> {
        self.refresh().await?;
        let Some(g) = self.row.gems else { anyhow::bail!("undefined method `+' for nil:NilClass") };
        let gems = g + i;
        if self.row.gems != Some(gems) {
            self.row.gems = Some(gems);
            self.save(&[("gems", Val::B(Some(gems)))]).await?;
        }
        self.push(AchEvent::Gems(gems))?;
        Ok(())
    }

    /// `set_duel_deck_exp(i, is_get_bp)`: `duel_deck.set_deck_exp`, then the
    /// deck level ups.
    pub async fn set_duel_deck_exp(&mut self, i: f64, is_get_bp: i64) -> anyhow::Result<()> {
        let d = self.duel_deck().await?;
        let (exp, level, max_cost): (Option<i64>, Option<i64>, Option<i64>) =
            crate::db::sql::query_as("SELECT exp, level, max_cost FROM chara_card_decks WHERE id = ?")
                .bind(d.id)
                .fetch_one(&self.pool)
                .await?;
        let pow = crate::rule::reward::C["RADDER_DUEL_DECK_EXP_POW"].as_i64().unwrap();
        let calc = i + i * is_get_bp as f64 * (pow - 1) as f64;
        let exp_v = trunc(exp.unwrap_or(0) as f64 + calc);
        let pool = self.pool.clone();
        let id = d.id;
        let save = |cols: Vec<(&'static str, i64)>| {
            let pool = pool.clone();
            async move {
                if cols.is_empty() {
                    return anyhow::Ok(());
                }
                let set: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
                let sql = format!("UPDATE chara_card_decks SET {}, updated_at = ? WHERE id = ?", set.join(", "));
                let mut q = crate::db::sql::query(&sql);
                for (_, v) in &cols {
                    q = q.bind(*v);
                }
                crate::db::require_one(q.bind(time::format(time::now())).bind(id).execute(&pool).await?.rows_affected(), "update")?;
                Ok(())
            }
        };
        let mut cols = Vec::new();
        if exp != Some(exp_v) {
            cols.push(("exp", exp_v));
        }
        save(cols).await?;
        // check_deck_level_up
        let mut max_cost = max_cost.unwrap_or(45);
        let mut level = level.unwrap_or(1);
        loop {
            // `DECK_LEVEL_EXP_TABLE[self.level]`: a negative level counts from the end.
            let need = crate::db::live_avatar::ruby_index(DECK_LEVEL_EXP_TABLE.len(), level)
                .map(|i| DECK_LEVEL_EXP_TABLE[i])
                .ok_or_else(|| anyhow::anyhow!("comparison of Integer with nil failed (DECK_LEVEL_EXP_TABLE)"))?;
            if exp_v < need {
                break;
            }
            max_cost += 1;
            level += 1;
            save(vec![("max_cost", max_cost), ("level", level)]).await?;
            // Ruby reads the active deck for the event and keeps leveling the awarded deck.
            let d = self.duel_deck().await?;
            self.push(AchEvent::DeckLevelUp(n(d.level)))?;
        }
        let d = self.duel_deck().await?;
        self.push(AchEvent::DeckExp(n(d.exp)))?;
        Ok(())
    }

    /// `set_result(result, win_bp, lose_bp, is_get_bp)` (MultiDuel#finish_game
    /// of a duel between players).
    pub async fn set_result(&mut self, result: i64, win_bp: i64, lose_bp: i64, is_get_bp: Option<i64>) -> anyhow::Result<()> {
        let mut point_calc = 0;
        if win_bp > 0 && lose_bp > 0 {
            point_calc = 16 + ((lose_bp - win_bp) as f64 * 0.04) as i64;
            if point_calc < 0 {
                point_calc = 1;
            }
        }
        self.refresh().await?;
        let get = is_get_bp == Some(1);
        let mut cols = Vec::new();
        match result {
            0 => {
                self.row.win = Some(nm(self.row.win, "+")? + 1);
                cols.push(("win", Val::I(self.row.win)));
                if get {
                    let p = nm(self.row.point, "+")?;
                    if point_calc != 0 {
                        self.row.point = Some(p + point_calc);
                        cols.push(("point", Val::I(self.row.point)));
                    }
                }
            }
            1 => {
                self.row.lose = Some(nm(self.row.lose, "+")? + 1);
                cols.push(("lose", Val::I(self.row.lose)));
                if get {
                    let old = self.row.point;
                    let mut p = nm(self.row.point, "-")? - point_calc;
                    if p < 0 {
                        p = 0;
                    }
                    if Some(p) != old {
                        self.row.point = Some(p);
                        cols.push(("point", Val::I(self.row.point)));
                    }
                }
            }
            2 => {
                self.row.draw = Some(nm(self.row.draw, "+")? + 1);
                cols.push(("draw", Val::I(self.row.draw)));
            }
            _ => {}
        }
        if !cols.is_empty() {
            self.save(&cols).await?;
        }
        let name = self.row.name.clone().unwrap_or_default();
        let st = crate::db::ranking::st_of(self.row.server_type);
        crate::db::live_avatar_items::update_total_duel_ranking(&self.pool, self.id(), &name, n(self.row.point), st).await?;
        // EVENT_DUEL_01 = [[0,1,2],[1205]]
        if [0, 1, 2].contains(&result) {
            self.ach_live().achievement_check(Some(vec![1205]), None, 0, true, false).await?;
            self.sync().await?;
        }
        self.ach_live().achievement_check(Some(vec![356, 361]), None, 0, true, false).await?;
        self.sync().await?;
        let r = &self.row;
        let ev = AchEvent::Result([n(r.point), n(r.win), n(r.lose), n(r.draw)]);
        self.push(ev)?;
        Ok(())
    }

    /// `duel_energy_use(use_ap)`: a free duel when one is left, else AP.
    /// True when a free duel was used.
    pub async fn duel_energy_use(&mut self, use_ap: i64) -> anyhow::Result<bool> {
        self.refresh().await?;
        if nm(self.row.free_duel_count, ">")? > 0 {
            let f = nm(self.row.free_duel_count, "-")? - 1;
            self.row.free_duel_count = Some(f);
            self.save(&[("free_duel_count", Val::I(Some(f)))]).await?;
            self.use_free_duel_count_event(false).await?;
            Ok(true)
        } else {
            self.energy_use(use_ap).await?;
            Ok(false)
        }
    }

    /// `set_special_result(result)` (`EVENT_CPU_DUEL_01`).
    pub async fn set_special_result(&mut self, result: i64) -> anyhow::Result<()> {
        if result == 0 {
            self.ach_live().achievement_check(Some(vec![232, 233, 234]), None, 0, true, false).await?;
            self.sync().await?;
        }
        Ok(())
    }

    /// `week_record_clear_check(check_list)`.
    pub async fn week_record_clear_check(&mut self, list: &[i64]) -> anyhow::Result<()> {
        if !list.is_empty() {
            self.ach_live().achievement_check(Some(list.to_vec()), None, 0, true, false).await?;
            self.sync().await?;
            if self.is_daily_record_clear().await? {
                // DAILY_ACHIEVEMENT_CLEAR_IDS
                let daily = vec![925];
                self.ach_live().achievement_check(Some(daily), None, 0, true, false).await?;
                self.sync().await?;
            }
        }
        Ok(())
    }

    /// `failed_achievement(a_set)`.
    pub async fn failed_achievement(&mut self, set: &[i64]) -> anyhow::Result<()> {
        self.ach_live().failed_achievement(set).await?;
        self.sync().await
    }

    /// Applies what a Reward queued for its avatar; returns the new
    /// CardInventory ids (`final_result[4]`).
    pub async fn apply_reward_effects(&mut self, effects: Vec<RewardEffect>) -> anyhow::Result<Vec<i64>> {
        let mut inv_ids = Vec::new();
        for e in effects {
            match e {
                RewardEffect::Exp(i) => self.set_exp(i as f64).await?,
                RewardEffect::DeckExp(i) => self.set_duel_deck_exp(i as f64, 0).await?,
                RewardEffect::Gems(i) => self.set_gems_i(i as i128).await?,
                // `AvatarItem[nil]` / `EventCard[nil]` are nil: nothing is added.
                RewardEffect::Item(id) => {
                    if let Some(id) = id {
                        self.ach_live().get_item(id).await?;
                        self.sync().await?;
                    }
                }
                RewardEffect::SlotCard(kind, id) => {
                    if let Some(id) = id {
                        self.ach_live().get_slot_card(Some(kind), id, true).await?;
                        self.sync().await?;
                    }
                }
                RewardEffect::CharaCards(cards) => {
                    for &c in &cards {
                        let id = self.ach_live().insert_card_inventory_opt(c).await?;
                        self.sync().await?;
                        inv_ids.push(id);
                    }
                    if !cards.is_empty() {
                        // A nil id matches no card condition.
                        let known: Vec<i64> = cards.iter().flatten().copied().collect();
                        let ids = card_check_achievement_ids(Some(&known));
                        self.ach_live()
                            .achievement_check(Some(ids), Some(CardList { is_update: true, list: known }), 0, true, false)
                            .await?;
                        self.ach_live().get_card_level_record_check(&cards).await?;
                    }
                }
            }
            self.sync().await?;
        }
        Ok(inv_ids)
    }
}
