//! Shop purchases, coins, tickets and item use of the Lobby `@avatar`
//! (`buy_*`, `coins`, `use_coin`, `use_item`, `AvatarItem#use`, `create_deck`,
//! `copy_card` in `model/avatar.rb`, `model/avatar_item.rb`, `model/shop.rb`).

use std::collections::HashMap;
use std::sync::LazyLock;

use serde_json::Value;
use crate::db::sql::DbPool;

use crate::db::achievement::AchEvent;
use crate::db::live_avatar::{n, DeckRow, Ev, LiveAvatar, Val};
use crate::time;

/// `binder_cards` stand-in for a NULL `chara_card_id` (Ruby keys those rows by nil).
const NIL_CARD: i64 = i64::MIN;
pub const SHOP_ITEM: i64 = 0;
pub const SHOP_PART: i64 = 1;
pub const SHOP_EVENT_CARD: i64 = 2;
pub const SHOP_WEAPON_CARD: i64 = 3;
pub const SHOP_CHARA_CARD: i64 = 4;
pub const ERROR_GEM_DEFICIT: u32 = 20;
pub const ERROR_PARTS_DUPE: u32 = 22;
pub const ERROR_ITEM_NOT_EXIST: i64 = 72;
const COIN_CARD_ID: i64 = 10001;
const TIPS_CARD_ID: i64 = 10006;
const EX_COIN_CARD_ID: i64 = 10011;
const RARE_CARD_TICKET: i64 = 9;
const COPY_TICKET: i64 = 10;
const ITEM_STATE_NOT_USE: i64 = 0;
const ITEM_STATE_USING: i64 = 1;
const ITEM_STATE_USED: i64 = 2;
const DEFAULT_RATING_POINT: i64 = 1500;
const AP_INV_MAX: i64 = 30;
const RANKING_COUNT_NUM: i64 = 1000;
/// `EVENT_USE_ITEM_RECORD_ID`.
const EVENT_USE_ITEM_RECORD_ID: ([i64; 5], [i64; 1]) = ([361, 362, 363, 364, 365], [984]);
const SCT_WEAPON: i64 = 0;
const SCT_EVENT: i64 = 2;
const DECK_LEVEL_EXP_TABLE: [i64; 151] = include!("deck_level_exp.in");

/// `AvatarItem::ITEM_EFFECTS`, dumped by `tools/dump_item_effects.rb`.
static ITEM_EFFECTS: LazyLock<HashMap<i64, (String, Value)>> = LazyLock::new(|| {
    let v: Vec<Value> =
        serde_json::from_str(include_str!("../../../../protocol/item_effects.json")).unwrap();
    v.into_iter()
        .map(|e| {
            (
                e["item_no"].as_i64().unwrap(),
                (e["effect"].as_str().unwrap().to_string(), e["arg"].clone()),
            )
        })
        .collect()
});

/// A `shops` row as `Shop::get_sale_list` returns it.
type SaleRow = [Option<i64>; 9];

/// `Shop::get_sale_list(shop)`.
/// Kept in the shared cache `shop_type:#{shop}` with no expiry (it only
/// goes at a process start's flush).
pub async fn sale_list(pool: &DbPool, shop: i64) -> anyhow::Result<Vec<SaleRow>> {
    sale_list_opt(pool, Some(shop)).await
}

/// `get_sale_list(nil)`: key "shop_type:" and `shop_type IS NULL`.
pub async fn sale_list_opt(pool: &DbPool, shop: Option<i64>) -> anyhow::Result<Vec<SaleRow>> {
    let key = format!("shop_type:{}", shop.map(|s| s.to_string()).unwrap_or_default());
    if let Some(v) = crate::db::cache::get(pool, &key).await? {
        return Ok(serde_json::from_value(v)?);
    }
    let rows = sale_list_db(pool, shop).await?;
    crate::db::cache::set(pool, &key, &serde_json::to_value(&rows)?, 0).await?;
    Ok(rows)
}

async fn sale_list_db(pool: &DbPool, shop: Option<i64>) -> crate::db::sql::Result<Vec<SaleRow>> {
    type R = (
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
    );
    let rows: Vec<R> = crate::db::sql::query_as(
        "SELECT article_kind, article_id, price, coin_0, coin_1, coin_2, coin_3, coin_4, coin_ex FROM shops WHERE shop_type IS ? ORDER BY id",
    )
    .bind(shop)
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| [r.0, r.1, r.2, r.3, r.4, r.5, r.6, r.7, r.8])
        .collect())
}

/// `list.join(",")` of the sale list (nil fields become empty).
pub fn sale_list_str(list: &[SaleRow]) -> String {
    list.iter()
        .flatten()
        .map(|v| v.map_or(String::new(), |v| v.to_string()))
        .collect::<Vec<_>>()
        .join(",")
}

/// `Shop::buy_article`: the gems left and the coins to spend, or `None`.
/// A NULL price or coin count raises (`nil * amount`) once the check reaches it.
fn buy_article(
    list: &[SaleRow],
    kind: i64,
    id: Option<i64>,
    gems: Option<i128>,
    coins: &[Vec<i64>; 6],
    amount: i64,
) -> anyhow::Result<Option<(i128, [i64; 6])>> {
    let mut ret = None;
    for a in list {
        if a[0] != Some(kind) || a[1] != id {
            continue;
        }
        // Shop::check_gems_coins_num, left to right with `&&`.
        // Ruby multiplies into a Bignum: no wrap-around.
        let mul = |i: usize| a[i].map(|v| v as i128 * amount as i128).ok_or_else(|| anyhow::anyhow!("undefined method `*' for nil:NilClass"));
        let price = mul(2)?;
        // `price <= gems` with a nil gems.
        let Some(gems) = gems else { anyhow::bail!("comparison of Integer with nil failed") };
        let mut ok = price <= gems;
        for i in 0..6 {
            if !ok {
                break;
            }
            ok = mul(3 + i)? <= coins[i].len() as i128;
        }
        if ok {
            // A Bignum coin count: a negative one spends nothing (`n.times`), a positive one
            // passed the count check, so it fits.
            let c: [i64; 6] = std::array::from_fn(|i| {
                (a[3 + i].unwrap_or(0) as i128 * amount as i128).clamp(i64::MIN as i128, i64::MAX as i128) as i64
            });
            // A Bignum stays one (Sequel writes it, SQLite keeps it as REAL).
            let left = gems - a[2].unwrap_or(0) as i128 * amount as i128;
            ret = Some((left, c));
        }
    }
    Ok(ret)
}

/// What `use_item` returns for Ruby's `false`.
pub const USE_ITEM_FALSE: i64 = i64::MIN;

/// The controller's `if e > 0` on `false`.
pub fn check_use_item_false(e: i64) -> anyhow::Result<()> {
    if e == USE_ITEM_FALSE {
        anyhow::bail!("undefined method `>' for false:FalseClass");
    }
    Ok(())
}

impl LiveAvatar {
    /// A NULL `chara_card_id` comes back as `NIL_CARD`: a Hash key no real card id equals.
    async fn binder_cards(&mut self) -> anyhow::Result<Vec<(i64, i64)>> {
        let binder = self
            .decks()
            .await?
            .first()
            .map(|d| d.id)
            .ok_or_else(|| anyhow::anyhow!("no binder"))?;
        let rows: Vec<(i64, Option<i64>)> =
            crate::db::sql::query_as("SELECT id, chara_card_id FROM card_inventories WHERE chara_card_deck_id = ? ORDER BY id")
                .bind(binder)
                .fetch_all(&self.pool)
                .await?;
        Ok(rows.into_iter().map(|(i, c)| (i, c.unwrap_or(NIL_CARD))).collect())
    }

    /// `coins` (refreshes): binder coin card inventories by coin type.
    pub async fn coins(&mut self) -> anyhow::Result<[Vec<i64>; 6]> {
        self.refresh().await?;
        let mut ret: [Vec<i64>; 6] = Default::default();
        for (inv, c) in self.binder_cards().await? {
            if c == NIL_CARD {
                // `COIN_CARD_ID <= nil`
                anyhow::bail!("comparison of Integer with nil failed");
            }
            if (COIN_CARD_ID..TIPS_CARD_ID).contains(&c) {
                ret[(c - COIN_CARD_ID) as usize].push(inv);
            } else if c == EX_COIN_CARD_ID {
                ret[5].push(inv);
            }
        }
        Ok(ret)
    }

    /// `use_coin(uses)`: takes the newest coins of each type out of the binder.
    pub async fn use_coin(&mut self, uses: [i64; 6]) -> anyhow::Result<()> {
        let mut nums: HashMap<i64, Vec<i64>> = HashMap::new();
        for (inv, c) in self.binder_cards().await? {
            nums.entry(c).or_default().push(inv);
        }
        let mut ret = Vec::new();
        for (i, u) in uses.iter().enumerate() {
            let cid = if i as i64 >= TIPS_CARD_ID - COIN_CARD_ID {
                EX_COIN_CARD_ID
            } else {
                COIN_CARD_ID + i as i64
            };
            for _ in 0..*u {
                let Some(inv) = nums.get_mut(&cid).and_then(|v| v.pop()) else {
                    anyhow::bail!("not enough coins")
                };
                ret.push(inv);
                // CardInventory#delete_from_deck
                crate::db::require_one(crate::db::sql::query(
                    "UPDATE card_inventories SET before_deck_id = chara_card_deck_id, chara_card_deck_id = 0, updated_at = ? WHERE id = ?",
                )
                .bind(time::format(time::now()))
                .bind(inv)
                .execute(&self.pool)
                .await?.rows_affected(), "update")?;
            }
        }
        self.push(AchEvent::CoinUse(ret))?;
        Ok(())
    }

    /// The end of every `buy_*`: spend the coins, store the gems left, `update_gems_event`.
    async fn pay(&mut self, gems: i128, uses: [i64; 6]) -> anyhow::Result<()> {
        self.use_coin(uses).await?;
        if self.row.gems != Some(gems) {
            self.row.gems = Some(gems);
            self.save(&[("gems", Val::B(Some(gems)))]).await?;
        }
        self.push(AchEvent::Gems(gems))?;
        Ok(())
    }

    /// `buy_item`, `buy_slot_card(sct_type)`, `buy_chara_card`: whether it was bought.
    pub async fn buy(
        &mut self,
        shop: i64,
        what: i64,
        sct_type: i64,
        id: i64,
        amount: Option<i64>,
    ) -> anyhow::Result<bool> {
        if what == SHOP_ITEM {
            self.refresh().await?;
        }
        let kind = match what {
            SHOP_ITEM => SHOP_ITEM,
            SHOP_CHARA_CARD => SHOP_CHARA_CARD,
            _ => match sct_type - 1 {
                SCT_EVENT => SHOP_EVENT_CARD,
                SCT_WEAPON => SHOP_WEAPON_CARD,
                _ => return Ok(false),
            },
        };
        let gems = self.row.gems;
        let coins = self.coins().await?;
        let list = sale_list(&self.pool, shop).await?;
        let Some(amount) = amount else {
            // A nil amount: `a[2]*amount` raises at the first article of this kind and id.
            if list.iter().any(|a| a[0] == Some(kind) && a[1] == Some(id)) {
                anyhow::bail!("nil can't be coerced into Integer");
            }
            return Ok(false);
        };
        let Some((left, uses)) = buy_article(&list, kind, Some(id), gems, &coins, amount)? else {
            return Ok(false);
        };
        if what != SHOP_ITEM {
            self.refresh().await?;
        }
        for _ in 0..amount {
            match what {
                SHOP_ITEM => self.ach_live().get_item(id).await?,
                SHOP_CHARA_CARD => {
                    self.ach_live().get_chara_card(id).await?;
                }
                _ => {
                    self.ach_live().get_slot_card(Some(sct_type - 1), id, true).await?;
                }
            }
            self.sync().await?;
        }
        self.pay(left, uses).await?;
        Ok(true)
    }

    /// `buy_item(shop_id, nil)`: only a NULL `article_id` row matches, and
    /// `get_item(nil)` adds nothing (`AvatarItem[nil]`) but the price is paid.
    pub async fn buy_item_nil(&mut self, shop: Option<i64>) -> anyhow::Result<bool> {
        self.refresh().await?;
        let gems = self.row.gems;
        let coins = self.coins().await?;
        let list = sale_list_opt(&self.pool, shop).await?;
        let Some((left, uses)) = buy_article(&list, SHOP_ITEM, None, gems, &coins, 1)? else {
            return Ok(false);
        };
        self.sync().await?;
        self.pay(left, uses).await?;
        Ok(true)
    }

    /// `buy_part(shop_id, part_id)`: 0 or an error number.
    pub async fn buy_part(&mut self, shop: i64, part_id: Option<i64>) -> anyhow::Result<u32> {
        let lit = part_id.map_or(crate::db::scenario::Lit::Nil, crate::db::scenario::Lit::Int);
        if self.ach_live().parts_dupe_check_lit(&lit).await? {
            self.sync().await?;
            return Ok(ERROR_PARTS_DUPE);
        }
        self.sync().await?;
        let gems = self.row.gems;
        let coins = self.coins().await?;
        let list = sale_list(&self.pool, shop).await?;
        let Some((left, uses)) = buy_article(&list, SHOP_PART, part_id, gems, &coins, 1)? else {
            return Ok(ERROR_GEM_DEFICIT);
        };
        self.refresh().await?;
        // `AvatarPart[nil]` is nil: nothing is added.
        if let Some(part_id) = part_id {
            self.ach_live().get_part(part_id, false).await?;
        }
        self.sync().await?;
        self.pay(left, uses).await?;
        Ok(0)
    }

    /// Unused item inventories of one item (`tickets`, `copy_tickets`).
    async fn unused_items(&mut self, item_id: i64) -> anyhow::Result<Vec<i64>> {
        self.refresh().await?;
        let rows: Vec<(i64,)> = crate::db::sql::query_as(
            "SELECT id FROM item_inventories WHERE avatar_id = ? AND state = ? AND avatar_item_id = ? ORDER BY id",
        )
        .bind(self.id())
        .bind(ITEM_STATE_NOT_USE)
        .bind(item_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(|r| r.0).collect())
    }

    /// `use_ticket(num)`.
    pub async fn use_ticket(&mut self, num: i64) -> anyhow::Result<bool> {
        let t = self.unused_items(RARE_CARD_TICKET).await?;
        if (t.len() as i64) < num {
            return Ok(false);
        }
        for id in t.into_iter().take(num.max(1) as usize) {
            self.inventory_use(id).await?;
            self.push(AchEvent::ItemUse(id))?;
        }
        Ok(true)
    }

    /// `use_copy_tickets`.
    pub async fn use_copy_tickets(&mut self) -> anyhow::Result<bool> {
        let Some(&id) = self.unused_items(COPY_TICKET).await?.first() else {
            return Ok(false);
        };
        self.inventory_use(id).await?;
        self.push(AchEvent::ItemUse(id))?;
        Ok(true)
    }

    /// `copy_card(id)`: a rarity 5 or lower card the avatar owns, for a copy ticket.
    pub async fn copy_card(&mut self, id: Option<i64>) -> anyhow::Result<bool> {
        // cards_list (refreshes): every chara card id in every deck.
        self.refresh().await?;
        // `CharaCard[nil]` is nil.
        let Some(id) = id else { return Ok(false) };
        let owned: Option<(i64,)> = crate::db::sql::query_as(
            "SELECT ci.id FROM card_inventories ci JOIN chara_card_decks d ON d.id = ci.chara_card_deck_id \
             WHERE d.avatar_id = ? AND ci.chara_card_id = ? LIMIT 1",
        )
        .bind(self.id())
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;
        // `CharaCard[id]`
        let rarity: Option<(Option<i64>,)> =
            crate::db::model_cache::cols(&self.pool, &crate::db::model_cache::CHARA_CARD, id, &["rarity"]).await?;
        let low = match rarity {
            Some((Some(r),)) => r < 6,
            // `c.rarity < 6` on a nil rarity
            Some((None,)) if owned.is_some() => anyhow::bail!("undefined method `<' for nil:NilClass"),
            _ => false,
        };
        if owned.is_some() && low && self.use_copy_tickets().await? {
            self.ach_live().get_chara_card(id).await?;
            self.sync().await?;
            return Ok(true);
        }
        Ok(false)
    }

    /// `ItemInventory#use` without the effect: mark the inventory used.
    /// Returns the previous `(state, use_at)` and the item's `item_no`.
    async fn inventory_use(&mut self, inv_id: i64) -> anyhow::Result<Option<i64>> {
        let r: Option<(Option<i64>, Option<i64>)> =
            crate::db::sql::query_as("SELECT state, avatar_item_id FROM item_inventories WHERE id = ?")
                .bind(inv_id)
                .fetch_optional(&self.pool)
                .await?;
        let Some((state, item_id)) = r else {
            return Ok(None);
        };
        if state != Some(ITEM_STATE_NOT_USE) {
            return Ok(None);
        }
        // `self.avatar_item.duration > 0` raises before the state changes.
        let Some(item) = crate::db::model_cache::lookup_opt(&self.pool, &crate::db::model_cache::AVATAR_ITEM, item_id).await? else {
            anyhow::bail!("undefined method `duration' for nil:NilClass");
        };
        let (duration, item_no): (Option<i64>, Option<i64>) = item.tuple(&["duration", "item_no"])?;
        let Some(duration) = duration else { anyhow::bail!("undefined method `>' for nil:NilClass") };
        let st = if duration > 0 {
            ITEM_STATE_USING
        } else {
            ITEM_STATE_USED
        };
        crate::db::require_one(crate::db::sql::query(
            "UPDATE item_inventories SET state = ?, use_at = ?, updated_at = ? WHERE id = ?",
        )
        .bind(st)
        .bind(time::format(time::now()))
        .bind(time::format(time::now()))
        .bind(inv_id)
        .execute(&self.pool)
        .await?.rows_affected(), "update")?;
        Ok(item_no)
    }

    /// `use_item(inv_id)`: 0 on success, an error number, or -1.
    pub async fn use_item(&mut self, inv_id: i64) -> anyhow::Result<i64> {
        self.use_item_with(inv_id, Some(0), None).await
    }

    /// `use_item(inv_id, quest_map_no)` with `get_reward`, the Reward `set_reward` last gave
    /// this avatar (the reward dice items act on it).
    pub async fn use_item_with(
        &mut self,
        inv_id: i64,
        quest_map_no: Option<i64>,
        reward: Option<&mut (dyn RewardAccess + Send)>,
    ) -> anyhow::Result<i64> {
        self.refresh().await?;
        let r: Option<(Option<i64>, Option<i64>, Option<i64>)> =
            crate::db::sql::query_as("SELECT state, avatar_id, avatar_item_id FROM item_inventories WHERE id = ?")
                .bind(inv_id)
                .fetch_optional(&self.pool)
                .await?;
        let Some((state, avatar_id, item_id)) = r else {
            return Ok(ERROR_ITEM_NOT_EXIST);
        };
        // `it.state == ITEM_STATE_NOT_USE`: a nil state is not equal.
        if state != Some(ITEM_STATE_NOT_USE) || avatar_id != Some(self.id()) {
            return Ok(ERROR_ITEM_NOT_EXIST);
        }
        // ITEM_EFFECTS[nil] is nil: no effect, the use is reverted.
        let item_no = self.inventory_use(inv_id).await?;
        let effect = item_no.and_then(|x| ITEM_EFFECTS.get(&x)).cloned();
        let ret = match effect {
            None => None,
            Some((name, arg)) => Some(match name.as_str() {
                // `@owner.get_reward && @owner.get_reward.lose`, then the event's result.
                "reward_dice_reroll" | "reward_dice_amend" => match reward {
                    Some(r) => {
                        let ok = r.lose()
                            && if name == "reward_dice_reroll" {
                                r.event("reroll_event", None)
                            } else {
                                r.event("amend_event", Some(arg.as_i64().unwrap_or(0)))
                            };
                        if ok {
                            0
                        } else {
                            -1
                        }
                    }
                    None => -1,
                },
                "find_map_profound" | "find_group_profound" => {
                    let (key, pow) = (arg[0].as_i64().unwrap_or(0), arg[1].as_i64().unwrap_or(0));
                    self.find_profound_item(name == "find_map_profound", key, pow).await?
                }
                _ => match self.quest_item_effect(&name, &arg, quest_map_no).await? {
                    Some(r) => r,
                    None => self.item_effect(&name, arg.as_i64().unwrap_or(0)).await?,
                },
            }),
        };
        if ret != Some(0) {
            crate::db::require_one(crate::db::sql::query("UPDATE item_inventories SET state = ?, updated_at = ? WHERE id = ?")
                .bind(ITEM_STATE_NOT_USE)
                .bind(time::format(time::now()))
                .bind(inv_id)
                .execute(&self.pool)
                .await?.rows_affected(), "update")?;
        }
        // An item_no without an entry in ITEM_EFFECTS: AvatarItem#use returns
        // false and the controller's `e > 0` raises after its reward update.
        let Some(ret) = ret else { return Ok(USE_ITEM_FALSE) };
        if ret == 0 {
            self.push(AchEvent::ItemUse(inv_id))?;
            if EVENT_USE_ITEM_RECORD_ID.0.contains(&n(item_id)) {
                self.ach_live()
                    .achievement_check(
                        Some(EVENT_USE_ITEM_RECORD_ID.1.to_vec()),
                        None,
                        0,
                        true,
                        false,
                    )
                    .await?;
                self.sync().await?;
            }
        }
        Ok(ret)
    }

    /// `AvatarItem#use` for the effects the Lobby can apply.
    async fn item_effect(&mut self, name: &str, v: i64) -> anyhow::Result<i64> {
        Ok(match name {
            "heal_ap" => {
                if self.recovery_energy(v, true).await? {
                    0
                } else {
                    -1
                }
            }
            "heal_ap_force" => {
                self.refresh().await?;
                let e = crate::db::live_avatar::nm(self.row.energy, "+")? + v;
                // save_changes writes nothing when the value is unchanged (an effect of 0).
                if self.row.energy.replace(e) != Some(e) {
                    self.save(&[("energy", Val::I(Some(e)))]).await?;
                }
                self.use_energy_event(false).await?;
                0
            }
            "ap_max_up" => {
                let m = self.row.energy_max.unwrap_or(5) + v;
                let was = self.row.energy_max.replace(m);
                self.push(AchEvent::EnergyMax(m))?;
                if was != Some(m) {
                    self.save(&[("energy_max", Val::I(Some(m)))]).await?;
                }
                0
            }
            "friend_max_up" => {
                let m = self.row.friend_max.unwrap_or(10) + v;
                let was = self.row.friend_max.replace(m);
                self.push(AchEvent::FriendMax(m))?;
                if was != Some(m) {
                    self.save(&[("friend_max", Val::I(Some(m)))]).await?;
                }
                0
            }
            "part_max_up" => {
                let m = self.row.part_inventory_max.unwrap_or(AP_INV_MAX) + v;
                let was = self.row.part_inventory_max.replace(m);
                self.push(AchEvent::PartMax(m))?;
                if was != Some(m) {
                    self.save(&[("part_inventory_max", Val::I(Some(m)))]).await?;
                }
                0
            }
            "reset_result" => {
                let mut cols = Vec::new();
                for (c, f) in [
                    ("win", &mut self.row.win),
                    ("lose", &mut self.row.lose),
                    ("draw", &mut self.row.draw),
                ] {
                    if *f != Some(0) {
                        *f = Some(0);
                        cols.push((c, Val::I(Some(0))));
                    }
                }
                // `update_result_event`: the Lobby handler packs the four values (a nil one raises).
                let p = self.row.point;
                self.push_vals(Ev::Result, &[p, Some(0), Some(0), Some(0)], |v| AchEvent::Result([v[0], v[1], v[2], v[3]]))?;
                self.save(&cols).await?;
                0
            }
            "reset_bp" => {
                let changed = self.row.point != Some(DEFAULT_RATING_POINT);
                self.row.point = Some(DEFAULT_RATING_POINT);
                let st = crate::db::ranking::st_of(self.row.server_type);
                let name = self.row.name.clone().unwrap_or_default();
                update_total_duel_ranking(&self.pool, self.id(), &name, DEFAULT_RATING_POINT, st)
                    .await?;
                let r = &self.row;
                let vals = [Some(DEFAULT_RATING_POINT), r.win, r.lose, r.draw];
                self.push_vals(Ev::Result, &vals, |v| AchEvent::Result([v[0], v[1], v[2], v[3]]))?;
                if changed {
                    self.save(&[("point", Val::I(Some(DEFAULT_RATING_POINT)))])
                        .await?;
                }
                0
            }
            "get_gems" => {
                self.refresh().await?;
                let Some(g) = self.row.gems else { anyhow::bail!("undefined method `+' for nil:NilClass") };
                let g = g + v as i128;
                if self.row.gems.replace(g) != Some(g) {
                    self.save(&[("gems", Val::B(Some(g)))]).await?;
                }
                self.push(AchEvent::Gems(g))?;
                0
            }
            "get_new_deck" => {
                self.create_deck(v, &[]).await?;
                0
            }
            "ticket_use" => 0,
            // not_use, quest_max_up (reward_dice_* are handled in use_item_with).
            _ => -1,
        })
    }

    /// `create_deck(exp, list)`: `list` holds the `(RMI_TYPE_*, inventory)`
    /// pairs of a real money deck set (`None` where the card was missing).
    pub async fn create_deck(&mut self, exp: i64, list: &[(i64, Option<i64>)]) -> anyhow::Result<()> {
        let num = self.decks_num().await?;
        let name = format!("Deck {num}");
        let (mut level, mut max_cost) = (1, 45);
        // `while d.check_deck_level_up(false)`: `exp >= nil` raises past the table.
        loop {
            let Some(&need) = DECK_LEVEL_EXP_TABLE.get(level as usize) else {
                anyhow::bail!("comparison of Integer with nil failed");
            };
            if exp < need {
                break;
            }
            max_cost += 1;
            level += 1;
        }
        let (st_c, st_u) = crate::time::save_stamps();
        let deck = crate::db::sql::query(
            "INSERT INTO chara_card_decks (name, avatar_id, exp, level, max_cost, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&name)
        .bind(self.id())
        .bind(exp)
        .bind(level)
        .bind(max_cost)
        .bind(&st_c)
        .bind(&st_u)
        .execute(&self.pool)
        .await?
        .last_insert_rowid();
        let (kind, status): (Option<i64>, Option<i64>) =
            crate::db::sql::query_as("SELECT kind, status FROM chara_card_decks WHERE id = ?").bind(deck).fetch_one(&self.pool).await?;
        // Ruby's chara_card_decks << d makes the new index visible on the current connection.
        if let Some(decks) = &mut self.decks {
            decks.push(DeckRow {
                id: deck,
                name: Some(name.clone()),
                level: Some(level),
                exp: Some(exp),
                status,
                cards: None,
                slots: None,
                name_bin: false,
            });
        }
        let mut cards = Vec::new();
        let (mut chara_pos, mut event_pos, mut weapon_pos) = (-1i64, 0i64, 0i64);
        for &(t, inv) in list {
            // `h[:inv]` is false for a card that does not exist.
            let Some(inv) = inv else { anyhow::bail!("undefined method `chara_card_deck_id=' for false:FalseClass") };
            let now = time::format(time::now());
            let q = match t {
                RMI_TYPE_EVENT_CARD | RMI_TYPE_WEAPON_CARD => {
                    let pos = if t == RMI_TYPE_EVENT_CARD { &mut event_pos } else { &mut weapon_pos };
                    let q = crate::db::sql::query(
                        "UPDATE chara_card_slot_inventories SET chara_card_deck_id = ?, card_position = ?, deck_position = ?, \
                         updated_at = ? WHERE id = ?",
                    )
                    .bind(deck)
                    .bind(*pos)
                    .bind(chara_pos);
                    *pos += 1;
                    q
                }
                _ => {
                    chara_pos += 1;
                    event_pos = 0;
                    weapon_pos = 0;
                    crate::db::sql::query(
                        "UPDATE card_inventories SET chara_card_deck_id = ?, position = ?, updated_at = ? WHERE id = ?",
                    )
                    .bind(deck)
                    .bind(chara_pos)
                }
            };
            crate::db::require_one(q.bind(now).bind(inv).execute(&self.pool).await?.rows_affected(), "update")?;
            cards.push(format!("{t},{inv}"));
        }
        let cost = crate::db::avatar::deck_current_cost(&self.pool, self.id(), deck).await?;
        self.push(AchEvent::DeckGet(
            name,
            [n(kind), level, exp, n(status), cost, max_cost],
            cards.join(","),
        ))?;
        Ok(())
    }
}

pub(crate) const RMI_TYPE_ITEM: i64 = 0;
pub(crate) const RMI_TYPE_PARTS: i64 = 1;
pub(crate) const RMI_TYPE_EVENT_CARD: i64 = 2;
pub(crate) const RMI_TYPE_WEAPON_CARD: i64 = 3;
pub(crate) const RMI_TYPE_CHARA_CARD: i64 = 4;
pub(crate) const RMI_TYPE_DECK: i64 = 5;

/// `TotalDuelRanking::update_ranking(a_id, a_name, a_point, server_type)`.
pub(crate) async fn update_total_duel_ranking(
    pool: &DbPool,
    a_id: i64,
    name: &str,
    point: i64,
    st: i64,
) -> anyhow::Result<()> {
    update_total_ranking(pool, "total_duel_rankings", a_id, name, point, st).await
}

/// `TotalRanking#update_ranking` on the ranking table `table`.
pub(crate) async fn update_total_ranking(
    pool: &DbPool,
    table: &str,
    a_id: i64,
    name: &str,
    point: i64,
    st: i64,
) -> anyhow::Result<()> {
    use crate::db::ranking;
    let (total, kind) = match table {
        "total_duel_rankings" => (ranking::TOTAL_DUEL, ranking::RANK_TYPE_TD),
        "total_quest_rankings" => (ranking::TOTAL_QUEST, ranking::RANK_TYPE_TQ),
        _ => (ranking::TOTAL_EVENT, ranking::RANK_TYPE_TE),
    };
    if update_total_ranking_rows(pool, table, a_id, name, point, st).await? {
        total.all_cache_delete(pool, st).await?;
    }
    // ranking_data.get_ranking(a_id, server_type, a_point): refills the id list and the arrows.
    total.get_ranking(pool, kind, a_id, st, Some(point)).await?;
    Ok(())
}

const TOTAL_COLS: &str = "id, avatar_id, name, point, server_type, created_at";

/// A total ranking row as `update_ranking` loads it.
#[derive(crate::db::sql::FromRow)]
struct TotalRow {
    id: i64,
    avatar_id: Option<i64>,
    name: Option<String>,
    point: Option<i64>,
    server_type: Option<i64>,
    #[db(try_from = "crate::db::DbTime")]
    created_at: Option<String>,
}

impl TotalRow {
    /// `r.save` of a loaded row: every column of it is written, and
    /// `before_update` deletes the cached row first.
    async fn save(&self, pool: &DbPool, table: &str, now: &str) -> anyhow::Result<()> {
        crate::db::model_cache::delete_table(pool, table, self.id).await?;
        let r = crate::db::sql::query(&format!(
            "UPDATE {table} SET avatar_id = ?, name = ?, point = ?, server_type = ?, created_at = ?, updated_at = ? WHERE id = ?"
        ))
        .bind(self.avatar_id)
        .bind(&self.name)
        .bind(self.point)
        .bind(self.server_type)
        .bind(crate::db::time_literal(&self.created_at))
        .bind(now)
        .bind(self.id)
        .execute(pool)
        .await?;
        crate::db::require_one(r.rows_affected(), "update")
    }
}

/// The row changes of `TotalRanking#update_ranking`; whether a row was saved.
async fn update_total_ranking_rows(
    pool: &DbPool,
    table: &str,
    a_id: i64,
    name: &str,
    point: i64,
    st: i64,
) -> anyhow::Result<bool> {
    let (count,): (i64,) =
        crate::db::sql::query_as(&format!("SELECT COUNT(*) FROM {table} WHERE server_type IS ?"))
            .bind(crate::db::ranking::st_sql(st))
            .fetch_one(pool)
            .await?;
    let lr = if count < RANKING_COUNT_NUM {
        0
    } else {
        let (m,): (Option<i64>,) =
            crate::db::sql::query_as(&format!("SELECT MIN(point) FROM {table} WHERE server_type IS ?"))
                .bind(crate::db::ranking::st_sql(st))
                .fetch_one(pool)
                .await?;
        m.unwrap_or(0)
    };
    let r: Option<TotalRow> =
        crate::db::sql::query_as(&format!("SELECT {TOTAL_COLS} FROM {table} WHERE server_type IS ? AND avatar_id = ? ORDER BY id LIMIT 1"))
            .bind(crate::db::ranking::st_sql(st))
            .bind(a_id)
            .fetch_optional(pool)
            .await?;
    // `.filter(server_type).filter(avatar_id).all.first`: every matching row is loaded
    let all: Vec<(i64,)> = crate::db::sql::query_as(&format!("SELECT id FROM {table} WHERE server_type IS ? AND avatar_id = ?"))
        .bind(crate::db::ranking::st_sql(st))
        .bind(a_id)
        .fetch_all(pool)
        .await?;
    crate::db::times_ok(pool, table, &all.iter().map(|r| r.0).collect::<Vec<_>>()).await?;
    let now = time::format(time::now());
    let target = if lr < point {
        match r {
            Some(r) => Some(r),
            None if lr == 0 => None,
            None => {
                // `.order(Sequel.desc(:point)).limit(RANKING_COUNT_NUM).all.last`
                let rows: Vec<TotalRow> = crate::db::sql::query_as(&format!(
                    "SELECT {TOTAL_COLS} FROM {table} WHERE server_type IS ? ORDER BY point DESC LIMIT {RANKING_COUNT_NUM}"
                ))
                .bind(crate::db::ranking::st_sql(st))
                .fetch_all(pool)
                .await?;
                crate::db::times_ok(pool, table, &rows.iter().map(|r| r.id).collect::<Vec<_>>()).await?;
                rows.into_iter().last()
            }
        }
    } else if let Some(mut r) = r {
        r.point = Some(point);
        r.server_type = crate::db::ranking::st_sql(st);
        r.save(pool, table, &now).await?;
        return Ok(true);
    } else {
        return Ok(false);
    };
    match target {
        Some(mut r) => {
            r.avatar_id = Some(a_id);
            r.name = Some(name.to_string());
            r.point = Some(point);
            r.server_type = crate::db::ranking::st_sql(st);
            r.save(pool, table, &now).await?;
        }
        None => {
            let (st_c, st_u) = crate::time::save_stamps();
            crate::db::sql::query(&format!(
                "INSERT INTO {table} (avatar_id, name, point, server_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
            ))
            .bind(a_id)
            .bind(name)
            .bind(point)
            .bind(crate::db::ranking::st_sql(st))
            .bind(&st_c)
            .bind(&st_u)
            .execute(pool)
            .await?;
        }
    }
    Ok(true)
}

/// `LOT_TIKECT_NUM`.
const LOT_TICKET_NUM: [i64; 3] = [1, 3, 5];
/// `LOT_REALITY` (with `OLD_LOT = false`) and `LOT_REALITY_NUM`.
pub const LOT_REALITY: [i64; 10] = [1000000, 970000, 920000, 770000, 470000, 0, 0, 0, 0, 0];
pub const LOT_REALITY_NUM: i64 = 1000000;

/// A `rare_card_lots` row.
#[derive(Debug, Clone, crate::db::sql::FromRow)]
pub struct Lot {
    pub id: i64,
    pub article_kind: Option<i64>,
    pub article_id: Option<i64>,
    pub num: Option<i64>,
    pub description: Option<String>,
}

use crate::rule::rng::RubyRandom;

const LOT_SELECT: &str = "SELECT id, article_kind, article_id, num, description FROM rare_card_lots";

/// `RareCardLot::get_realty`.
fn lot_realty(fixed: &mut Option<RubyRandom>) -> i64 {
    let r = match fixed {
        Some(f) => f.below(LOT_REALITY_NUM as u64) as i64,
        None => crate::rule::rng::kernel_below(LOT_REALITY_NUM as u64) as i64,
    };
    let mut ret = 1;
    for (i, v) in LOT_REALITY.iter().enumerate() {
        if *v > r {
            ret = i as i64 + 1;
        } else {
            break;
        }
    }
    ret
}

/// `RareCardLot::draw_lot(kind)`: a random lot of the drawn rarity, falling
/// back to more common ones, and to `RareCardLot[1]` when none is left.
pub async fn draw_one_lot(pool: &DbPool, kind: i64, fixed: &mut Option<RubyRandom>) -> anyhow::Result<Option<Lot>> {
    let mut r = lot_realty(fixed);
    let mut q: Vec<Lot>;
    loop {
        q = crate::db::sql::query_as(&format!("{LOT_SELECT} WHERE rarity = ? AND lot_kind = ? ORDER BY id"))
            .bind(r)
            .bind(kind)
            .fetch_all(pool)
            .await?;
        r -= 1;
        if !q.is_empty() || r == 0 {
            break;
        }
    }
    if !q.is_empty() {
        let i = match fixed {
            Some(f) => f.below(q.len() as u64) as usize,
            None => crate::rule::rng::kernel_below(q.len() as u64) as usize,
        };
        return Ok(Some(q.swap_remove(i)));
    }
    // `q[rand(q.count)]` with an empty `q`: `rand(0)` draws a Float and `[][0.x]` is nil.
    match fixed {
        Some(f) => {
            f.float();
        }
        None => {
            crate::rule::rng::kernel_float();
        }
    }
    // RareCardLot[1], which may be nil.
    Ok(crate::db::sql::query_as(&format!("{LOT_SELECT} WHERE id = 1")).fetch_optional(pool).await?)
}

/// `LotLog::create_log(player_id, kind, lot_no)`.
pub async fn create_lot_log(pool: &DbPool, player_id: i64, kind: i64, lot: &Lot) -> anyhow::Result<()> {
    // `"[#{kind}:#{id}]" + description`: nil interpolates as "", a nil description raises.
    let s = |v: Option<i64>| v.map_or(String::new(), |v| v.to_string());
    let Some(desc) = lot.description.as_deref() else { anyhow::bail!("no implicit conversion of nil into String") };
    let d = format!("[{}:{}]{desc}", s(lot.article_kind), s(lot.article_id));
    let t = time::format(time::now());
    crate::db::sql::query(
        "INSERT INTO lot_logs (player_id, lot_type, geted_lot_no, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(player_id)
    .bind(kind)
    .bind(lot.id)
    .bind(d)
    .bind(&t)
    .bind(&t)
    .execute(pool)
    .await?;
    Ok(())
}

/// Seeds of the frontend's acceptance preloader `tools/legacy-server/lobby-halls-bronze-rng.rb`.
static HALLS_FIRST_DRAW_SEEDS: std::sync::Mutex<[Option<u64>; 3]> = std::sync::Mutex::new([Some(7), Some(3), Some(0)]);

impl LiveAvatar {
    /// Twin of the frontend's optional Ruby preloader `lobby-halls-bronze-rng.rb`: with
    /// `UNLIGHT_HALLS_MUTATION_PLAYER` set, that player's first successful draw of each tier
    /// takes its `rand` from a fixed Ruby `Random`. Without the variable nothing changes.
    async fn halls_fixture_random(&self, kind: i64) -> anyhow::Result<Option<RubyRandom>> {
        let Ok(player) = std::env::var("UNLIGHT_HALLS_MUTATION_PLAYER") else { return Ok(None) };
        if !(0..3).contains(&kind) {
            return Ok(None);
        }
        let Some(seed) = HALLS_FIRST_DRAW_SEEDS.lock().unwrap()[kind as usize] else { return Ok(None) };
        let name: Option<String> = crate::db::sql::query_scalar("SELECT name FROM players WHERE id = ?").bind(self.row.player_id).fetch_optional(&self.pool).await?.flatten();
        Ok((name.as_deref() == Some(player.as_str())).then(|| RubyRandom::new(seed)))
    }

    /// `draw_lot(kind)`: `None` when the kind is unknown or tickets run short.
    /// `b` and `c` are nil when even `RareCardLot[1]` is missing.
    pub async fn draw_lot(&mut self, kind: i64) -> anyhow::Result<Option<(Lot, Option<Lot>, Option<Lot>)>> {
        let Some(i) = crate::db::live_avatar::ruby_index(LOT_TICKET_NUM.len(), kind) else { return Ok(None) };
        let mut fixed = self.halls_fixture_random(kind).await?;
        let pinned = fixed.is_some();
        if !self.use_ticket(LOT_TICKET_NUM[i]).await? {
            return Ok(None);
        }
        let nil = || anyhow::anyhow!("undefined method `article_kind' for nil:NilClass");
        let mut a = draw_one_lot(&self.pool, kind, &mut fixed).await?;
        let b = draw_one_lot(&self.pool, kind, &mut fixed).await?;
        let c = draw_one_lot(&self.pool, kind, &mut fixed).await?;
        while n(a.as_ref().ok_or_else(nil)?.article_kind) == SHOP_PART {
            let dupe = self.ach_live().parts_dupe_check(n(a.as_ref().ok_or_else(nil)?.article_id)).await?;
            self.sync().await?;
            if !dupe {
                break;
            }
            a = draw_one_lot(&self.pool, kind, &mut fixed).await?;
        }
        let a = a.ok_or_else(nil)?;
        if pinned {
            HALLS_FIRST_DRAW_SEEDS.lock().unwrap()[kind as usize] = None;
        }
        let num = a.num.unwrap_or(1);
        let id = n(a.article_id);
        // `case a_lot.article_kind`: nil matches no branch.
        match a.article_kind.unwrap_or(i64::MIN) {
            SHOP_ITEM => {
                for _ in 0..num {
                    self.ach_live().get_item(id).await?;
                    self.sync().await?;
                }
            }
            SHOP_PART => {
                self.ach_live().get_part(id, false).await?;
                self.sync().await?;
            }
            SHOP_EVENT_CARD => {
                for _ in 0..num {
                    self.ach_live().get_slot_card(Some(SCT_EVENT), id, true).await?;
                    self.sync().await?;
                }
            }
            SHOP_WEAPON_CARD => {
                for _ in 0..num {
                    self.ach_live().get_slot_card(Some(SCT_WEAPON), id, true).await?;
                }
            }
            SHOP_CHARA_CARD => {
                for _ in 0..num {
                    self.ach_live().get_chara_card(id).await?;
                }
            }
            _ => {}
        }
        self.sync().await?;
        Ok(Some((a, b, c)))
    }
}

const CC_KIND_CHARA: i64 = 0;
const CC_KIND_COIN: i64 = 2;
const COIN_IRON_ID: i64 = 10001;
const COIN_SILVER_ID: i64 = 10003;
const COIN_GOLD_ID: i64 = 10004;
const COIN_PLATINUM_ID: i64 = 10005;
const EX_TIPS_CARD_ID: i64 = 10012;
const EX_COIN_RATE: i64 = 1;
const EX_COIN_GOLD_RATE: i64 = 3;
const EX_COIN_PLATINUM_RATE: i64 = 1;
const EX_TIPS_RATE: i64 = 1;

/// `CharaCardRequirement::exchange(cc_id, nums, c_id)`: whether the binder
/// holds every required card, and the requirements in `Hash` order.
async fn exchange_requirements(
    pool: &DbPool,
    cc_id: i64,
    nums: &HashMap<i64, Vec<i64>>,
    c_id: Option<i64>,
) -> anyhow::Result<(bool, Vec<(i64, i64)>)> {
    // `CharaCard[cc_id]`, `CharaCard[c_id]`
    let card = |id: i64| async move {
        crate::db::model_cache::cols::<(Option<i64>, Option<i64>, Option<i64>)>(
            pool,
            &crate::db::model_cache::CHARA_CARD,
            id,
            &["kind", "rarity", "charactor_id"],
        )
        .await
    };
    let cc = card(cc_id).await?;
    // `CharaCard[nil]` is nil; as a Hash key nil is the NULL cards' key.
    let cc2 = match c_id {
        Some(c) => card(c).await?,
        None => None,
    };
    let c_id = c_id.unwrap_or(NIL_CARD);
    let Some((kind, _, _)) = cc else { return Ok((false, Vec::new())) };
    let mut down: Vec<(i64, i64)> = Vec::new();
    let mut set = |k: i64, v: i64| match down.iter_mut().find(|(a, _)| *a == k) {
        Some(e) => e.1 = v,
        None => down.push((k, v)),
    };
    let nil = || anyhow::anyhow!("undefined method for nil:NilClass");
    if kind == Some(CC_KIND_COIN) {
        match cc_id {
            COIN_IRON_ID..=COIN_SILVER_ID => set(c_id, EX_COIN_RATE),
            COIN_GOLD_ID => set(c_id, EX_COIN_GOLD_RATE),
            COIN_PLATINUM_ID => {
                let ch = cc2.ok_or_else(nil)?.2;
                let ids: Vec<(i64,)> = crate::db::sql::query_as("SELECT id FROM chara_cards WHERE charactor_id IS ? ORDER BY id LIMIT 3")
                    .bind(ch)
                    .fetch_all(pool)
                    .await?;
                for (id,) in ids {
                    set(id, EX_COIN_PLATINUM_RATE);
                }
            }
            _ => {}
        }
    } else if cc_id == EX_TIPS_CARD_ID && {
        let c = cc2.ok_or_else(nil)?;
        // `cc2.kind == CC_KIND_CHARA && cc2.rarity > 5` (a nil rarity raises).
        c.0 == Some(CC_KIND_CHARA) && c.1.ok_or_else(|| anyhow::anyhow!("undefined method `>' for nil:NilClass"))? > 5
    } {
        set(c_id, EX_TIPS_RATE);
    } else {
        let reqs: Vec<(Option<i64>, Option<i64>)> = crate::db::sql::query_as(
            "SELECT require_chara_card_id, require_num FROM chara_card_requirements WHERE chara_card_id = ? ORDER BY id",
        )
        .bind(cc_id)
        .fetch_all(pool)
        .await?;
        // A NULL require_chara_card_id keys the binder's NULL cards (`list[nil]`).
        for (k, v) in reqs {
            set(k.unwrap_or(NIL_CARD), v.unwrap_or(i64::MIN));
        }
    }
    // `list[k].size >= v` (the Hash's default block makes every `list[k]` truthy).
    if down.iter().any(|(_, v)| *v == i64::MIN) {
        anyhow::bail!("comparison of Integer with nil failed");
    }
    let ok = !down.is_empty() && down.iter().all(|(k, v)| nums.get(k).map_or(0, |l| l.len()) as i64 >= *v);
    Ok((ok, down))
}

impl LiveAvatar {
    /// `exchange(id, c_id)`: `(success, inventory id, lost inventory ids)`.
    pub async fn exchange(&mut self, id: i64, c_id: Option<i64>) -> anyhow::Result<(bool, i64, Vec<i64>)> {
        self.refresh().await?;
        let mut nums: HashMap<i64, Vec<i64>> = HashMap::new();
        for (inv, c) in self.binder_cards().await? {
            nums.entry(c).or_default().push(inv);
        }
        let (ok, down) = exchange_requirements(&self.pool, id, &nums, c_id).await?;
        let mut lost = Vec::new();
        let mut inv_id = 0;
        if ok {
            for (k, v) in down {
                for _ in 0..v {
                    let Some(inv) = nums.get_mut(&k).and_then(|l| l.pop()) else {
                        anyhow::bail!("undefined method `id' for nil:NilClass")
                    };
                    lost.push(inv);
                    crate::db::require_one(crate::db::sql::query(
                        "UPDATE card_inventories SET before_deck_id = chara_card_deck_id, chara_card_deck_id = 0, updated_at = ? WHERE id = ?",
                    )
                    .bind(time::format(time::now()))
                    .bind(inv)
                    .execute(&self.pool)
                    .await?.rows_affected(), "update")?;
                }
                tracing::info!(
                    "<UID:{}>Avatar: [exchange succ] CCID:{k} Remain Num:{}",
                    n(self.row.player_id),
                    nums.get(&k).map_or(0, |l| l.len())
                );
            }
            inv_id = self.ach_live().add_chara_card(id).await?;
            self.sync().await?;
        }
        Ok((ok, inv_id, lost))
    }
}

/// The Reward an avatar holds (`Avatar#get_reward`), for the reward dice items.
pub trait RewardAccess {
    /// `get_reward.lose`.
    fn lose(&mut self) -> bool;
    /// `get_reward.<event>(args)`, truthy or not.
    fn event(&mut self, name: &'static str, arg: Option<i64>) -> bool;
}

/// A Reward of a duel's World.
pub struct WorldReward<'a>(pub &'a mut crate::rule::World, pub usize);

impl RewardAccess for WorldReward<'_> {
    fn lose(&mut self) -> bool {
        self.0.rewards[self.1].as_ref().is_some_and(|r| r.lose)
    }

    fn event(&mut self, name: &'static str, arg: Option<i64>) -> bool {
        let args = arg.map(|v| vec![crate::rule::V::I(v)]).unwrap_or_default();
        self.0.ev(crate::rule::Obj::Reward(self.1 as u8), name, args).truthy()
    }
}
