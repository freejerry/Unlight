//! The raid vortex part of `Avatar` (`model/avatar.rb`): finding and joining
//! vortexes, their notices, rewards and the inventory information sent to
//! the client (`send_prf_info`, `resend_profound_inventory`, ...).

use std::sync::Mutex;

use serde_json::json;
use crate::db::sql::DbPool;

use crate::db::achievement::AchEvent;
use crate::db::cache;
use crate::db::live_avatar::{n, LiveAvatar};
use crate::db::profound::{
    friend_links, AvatarBrief, Profound, ProfoundData, ProfoundInventory, ProfoundLog, SelfRank, Treasure,
    NOTICE_TYPE_FIN_PRF_FAILED, NOTICE_TYPE_FIN_PRF_REWARD, NOTICE_TYPE_FIN_PRF_WIN, NOTICE_TYPE_GET_PROFOUND,
    PRF_INV_REWARD_ST_READY, PRF_INV_ST_FAILED, PRF_INV_ST_GIVE_UP, PRF_INV_ST_SOLVED, PRF_JOIN_ADD_SCORE, PRF_ST_FINISH,
    PRF_ST_VANISH, PROFOUND_MAX,
};
use crate::db::social::{TYPE_BLOCK, TYPE_FRIEND};
use crate::time;

pub const ERROR_AP_LACK: i64 = 1;
pub const ERROR_NOT_EXIST_CHARA: i64 = 15;
pub const ERROR_PRF_BOSS_NOT_EXIST: i64 = 100;
pub const ERROR_PRF_DATA_NOT_EXIST: i64 = 101;
pub const ERROR_PRF_FINISHED: i64 = 102;
pub const ERROR_PRF_NOT_EXIST: i64 = 103;
pub const ERROR_PRF_HAVE_MAX_OVER: i64 = 104;
pub const ERROR_PRF_NOT_FINISHED: i64 = 108;
pub const ERROR_PRF_CANT_HASH_COPY: i64 = 109;
pub const ERROR_PRF_MEMBER_LIMIT_OVER: i64 = 110;
pub const ERROR_PRF_ALREADY_HAD: i64 = 111;
pub const ERROR_PRF_WAS_GIVE_UP: i64 = 112;

const CDS_NONE: i64 = 0;

/// `FIND_PROFOUND_01` / `FIND_PROFOUND_02`: `[profound data ids, records]`.
const FIND_PROFOUND_01: ([i64; 8], [i64; 4]) = ([1000, 1010, 1012, 1014, 2000, 2001, 3000, 3011], [457, 458, 459, 460]);
const FIND_PROFOUND_02: ([i64; 8], [i64; 4]) = ([1001, 1011, 1013, 1015, 2002, 2003, 3001, 3012], [461, 462, 463, 464]);
/// `RAID_BTL_CNT_01` / `02` / `03`, `ALL_RAID_BTL_CNT_IDS`.
const RAID_BTL_CNT_01: ([i64; 8], [i64; 4]) = ([1000, 1010, 1012, 1014, 2000, 2001, 3000, 3011], [473, 474, 475, 476]);
const RAID_BTL_CNT_02: ([i64; 8], [i64; 4]) = ([1001, 1011, 1013, 1015, 2002, 2003, 3001, 3012], [477, 478, 479, 480]);
const RAID_BTL_CNT_03: [i64; 1] = [1031];
const ALL_RAID_BTL_CNT_IDS: [i64; 5] = [481, 482, 483, 484, 485];
/// `EVENT_PRF_SET_01`: `[profound data ids, records]`.
pub const EVENT_PRF_SET_01: ([i64; 8], [i64; 3]) = ([2034, 2035, 2036, 2037, 3023, 3024, 3026, 3027], [550, 551, 552]);

/// `@@playing_prf_hash`: `[profound id, found_avatar_id]` of the running
/// vortexes, kept by the process between two calls of `new_profound_check`.
static PLAYING_PRF_HASH: Mutex<Option<Vec<(i64, Option<i64>)>>> = Mutex::new(None);

fn nil(what: &str) -> anyhow::Error {
    anyhow::anyhow!("undefined method `{what}' for nil:NilClass")
}

/// The arguments of `send_profound_info_event` (`sc_resend_profound_inventory`).
#[derive(Debug, Clone, PartialEq)]
pub struct PrfInfo {
    pub data_id: i64,
    pub hash: String,
    pub close_at: String,
    pub created_at: String,
    pub state: i64,
    pub map_id: i64,
    pub pos_idx: i64,
    pub copy_type: i64,
    pub set_defeat_reward: bool,
    pub now_damage: i64,
    pub finder_id: i64,
    pub finder_name: String,
    pub inv_id: i64,
    pub profound_id: i64,
    pub deck_idx: i64,
    pub chara_card_dmg: [i64; 3],
    pub damage_count: i64,
    pub inv_state: i64,
    pub deck_status: i64,
}

/// What `get_profound` and `get_profound_from_hash` return.
pub enum GetProfound {
    Inventory(Box<ProfoundInventory>),
    Error(i64),
}

/// `Time#strftime("%a %b %d %H:%M:%S %Z %Y")` of a stored UTC time.
fn time_str(s: &str) -> anyhow::Result<String> {
    let t = time::parse(s).ok_or_else(|| nil("strftime"))?;
    Ok(t.strftime("%a %b %d %H:%M:%S UTC %Y"))
}

/// What `profound_start_set_up` hands to `cs_boss_duel_start`.
pub struct StartSetUp {
    pub inv: ProfoundInventory,
    pub data: ProfoundData,
    /// `AI.chara_card_deck(core_monster_id)`.
    pub boss_deck: i64,
    pub deck_idx: i64,
    /// `duel_deck`.
    pub avatar_deck: i64,
    pub stage: i64,
    pub boss_name: Vec<Option<String>>,
}

impl LiveAvatar {
    fn pool_c(&self) -> DbPool {
        self.pool.clone()
    }

    /// `achievement_check(ids)`.
    pub(crate) async fn check(&mut self, ids: &[i64]) -> anyhow::Result<()> {
        self.ach_live().achievement_check(Some(ids.to_vec()), None, 0, true, false).await?;
        self.sync().await
    }

    /// `write_notice(type, body)` (refreshes the avatar first).
    pub async fn write_notice(&mut self, kind: i64, body: &str) -> anyhow::Result<()> {
        self.refresh().await?;
        self.ach_live().write_notice(kind, body).await?;
        self.sync().await?;
        Ok(())
    }

    /// `send_prf_info(inv, r)`.
    pub async fn send_prf_info(&mut self, inv: &mut ProfoundInventory, r: bool) -> anyhow::Result<()> {
        let pool = self.pool_c();
        if r {
            self.refresh().await?;
        }
        let prf = inv.need_profound(&pool, "close_at").await?.clone();
        let close_at = match prf.close_at.as_deref() {
            Some(c) => time_str(c)?,
            None => String::new(),
        };
        let created_at = time_str(prf.created_at.as_deref().ok_or_else(|| nil("strftime"))?)?;
        let (now_damage, _) = ProfoundLog::get_now_damage(&pool, self.id(), prf.id, 0).await?;
        let mut deck_status = CDS_NONE;
        if inv.deck_idx != Some(0) {
            let deck = match inv.deck_idx {
                Some(i) => self.deck_at(i).await?,
                None => None,
            };
            let (deck_id, status) = deck.ok_or_else(|| nil("status"))?;
            deck_status = status;
            if prf.state == Some(PRF_ST_FINISH) && deck_status != CDS_NONE {
                self.set_deck_status(deck_id, deck_status, CDS_NONE).await?;
                deck_status = CDS_NONE;
            }
        }
        let (finder_id, finder_name) = match AvatarBrief::get(&pool, prf.found_avatar_id).await? {
            Some(f) => (f.id, f.name()?.to_string()),
            None => (0, String::new()),
        };
        // The Raid/RaidData handler `sc_resend_profound_inventory(*ret)` packs every value but
        // set_defeat_reward: a nil one raises there, inside the event.
        let raises = self.ach.chain.server.listens("send_profound_info_event")
            && (deck_status == i64::MIN
                || prf.profound_hash.is_none()
                || [prf.data_id, prf.state, prf.map_id, prf.pos_idx, prf.copy_type, inv.profound_id, inv.deck_idx]
                    .iter()
                    .chain([inv.chara_card_dmg_1, inv.chara_card_dmg_2, inv.chara_card_dmg_3, inv.damage_count, inv.state].iter())
                    .any(|v| v.is_none()));
        self.push_raising(AchEvent::ProfoundInfo(Box::new(PrfInfo {
            data_id: n(prf.data_id),
            hash: prf.profound_hash.clone().unwrap_or_default(),
            close_at,
            created_at,
            state: n(prf.state),
            map_id: n(prf.map_id),
            pos_idx: n(prf.pos_idx),
            copy_type: n(prf.copy_type),
            set_defeat_reward: prf.set_defeat_reward.unwrap_or(false),
            now_damage,
            finder_id,
            finder_name,
            inv_id: inv.id,
            profound_id: n(inv.profound_id),
            deck_idx: n(inv.deck_idx),
            chara_card_dmg: [n(inv.chara_card_dmg_1), n(inv.chara_card_dmg_2), n(inv.chara_card_dmg_3)],
            damage_count: n(inv.damage_count),
            inv_state: n(inv.state),
            deck_status,
        })), raises)?;
        Ok(())
    }

    /// `is_vanished_profound(pi, lt)`.
    pub async fn is_vanished_profound(&mut self, pi: &mut ProfoundInventory, lt: i64) -> anyhow::Result<bool> {
        let pool = self.pool_c();
        if pi.is_not_end() && pi.is_defeat(&pool).await? {
            let data_id = pi.need_data(&pool, "id").await?.id;
            if EVENT_PRF_SET_01.0.contains(&data_id) && n(pi.score) > 0 {
                self.check(&EVENT_PRF_SET_01.1).await?;
            }
        }
        pi.is_vanished(&pool, lt).await
    }

    /// `get_prf_inv_num`.
    pub async fn get_prf_inv_num(&mut self) -> anyhow::Result<i64> {
        let pool = self.pool_c();
        let mut ret = 0;
        for mut pi in ProfoundInventory::get_avatar_battle_list(&pool, self.id()).await? {
            let is_vanish = self.is_vanished_profound(&mut pi, 0).await?;
            if let Some(p) = pi.profound(&pool).await? {
                if p.state != Some(PRF_ST_FINISH) && p.state != Some(PRF_ST_VANISH) && !is_vanish {
                    ret += 1;
                }
            }
        }
        Ok(ret)
    }

    /// `set_new_prf_inv_notice(pi)`.
    pub async fn set_new_prf_inv_notice(&mut self, pi: &mut ProfoundInventory) -> anyhow::Result<()> {
        let pool = self.pool_c();
        let prf = pi.need_profound(&pool, "found_avatar_id").await?;
        let (prf_id, found) = (prf.id, prf.found_avatar_id);
        if let Some(owner) = AvatarBrief::get(&pool, found).await? {
            let data = pi.need_data(&pool, "name").await?;
            let prf_name = data.name.clone().ok_or_else(|| nil("force_encoding"))?;
            let boss_name = data.get_boss_name(&pool).await?;
            let boss_hp = data.get_boss_max_hp(&pool).await?;
            let body = format!("{prf_id},{},{prf_name},{boss_name},{boss_hp}", owner.name()?);
            self.write_notice(NOTICE_TYPE_GET_PROFOUND, &body).await?;
        }
        pi.inprogress(&pool).await?;
        Ok(())
    }

    /// `new_profound_inventory_check`.
    pub async fn new_profound_inventory_check(&mut self) -> anyhow::Result<()> {
        let pool = self.pool_c();
        for mut pi in ProfoundInventory::get_avatar_battle_list(&pool, self.id()).await? {
            let vanished = self.is_vanished_profound(&mut pi, 0).await?;
            if pi.is_new() && !vanished {
                self.set_new_prf_inv_notice(&mut pi).await?;
            }
        }
        Ok(())
    }

    /// `get_profound_from_hash(hash)`.
    pub async fn get_profound_from_hash(&mut self, hash: &str) -> anyhow::Result<GetProfound> {
        let pool = self.pool_c();
        let mut ret = GetProfound::Error(ERROR_PRF_DATA_NOT_EXIST);
        let Some(mut prf) = Profound::find_by_hash(&pool, hash).await? else { return Ok(ret) };
        if prf.server_type != self.row.server_type {
            return Ok(ret);
        }
        if !prf.is_vanished(&pool, 0).await? {
            let found = AvatarBrief::get(&pool, prf.found_avatar_id).await?.ok_or_else(|| nil("player_id"))?;
            let me = self.row.player_id;
            // FriendLink::is_blocked(found.player_id, self.player_id, self.server_type)
            let black: Vec<(Option<i64>, Option<i64>)> = crate::db::sql::query_as(
                "SELECT relating_player_id, related_player_id FROM friend_links \
                 WHERE (relating_player_id IS ? OR related_player_id IS ?) AND friend_type = ? AND server_type IS ?",
            )
            .bind(found.player_id)
            .bind(found.player_id)
            .bind(TYPE_BLOCK)
            .bind(self.row.server_type)
            .fetch_all(&pool)
            .await?;
            if !black.iter().any(|(a, b)| *a == me || *b == me) {
                ret = self.get_profound(&mut prf, false).await?;
            } else {
                tracing::info!(
                    "<UID:{}>DataServer: [get_profound_from_hash] your blocked for profound owner!!! hash:{hash}",
                    n(me)
                );
            }
        } else {
            ret = GetProfound::Error(ERROR_PRF_FINISHED);
        }
        Ok(ret)
    }

    /// `get_profound(profound, owner, owner_name)`.
    pub fn get_profound<'a>(
        &'a mut self,
        profound: &'a mut Profound,
        owner: bool,
    ) -> crate::db::live_avatar::BoxFut<'a, GetProfound> {
        Box::pin(async move {
            let pool = self.pool_c();
            if let Some(have) = ProfoundInventory::get_avatar_profound_for_id(&pool, self.id(), profound.id).await? {
                return Ok(GetProfound::Error(if have.state == Some(PRF_INV_ST_GIVE_UP) {
                    ERROR_PRF_WAS_GIVE_UP
                } else {
                    ERROR_PRF_ALREADY_HAD
                }));
            }
            if profound.state == Some(PRF_ST_FINISH) || profound.state == Some(PRF_ST_VANISH) {
                return Ok(GetProfound::Error(ERROR_PRF_FINISHED));
            }
            if self.get_prf_inv_num().await? >= PROFOUND_MAX {
                return Ok(GetProfound::Error(ERROR_PRF_HAVE_MAX_OVER));
            }
            let mut is_friend = false;
            if !owner {
                let friends = match AvatarBrief::get(&pool, profound.found_avatar_id).await? {
                    Some(f) => f.get_friend_avatar_ids(&pool).await?,
                    None => Vec::new(),
                };
                is_friend = friends.contains(&Some(self.id()));
            }
            if !owner && !is_friend {
                let num = ProfoundInventory::get_profound_avatar_num(&pool, profound.id).await?;
                let limit = profound.p_data(&pool).await?.ok_or_else(|| nil("member_limit"))?.member_limit;
                if num >= limit.ok_or_else(|| anyhow::anyhow!("comparison of Integer with nil failed"))? {
                    tracing::info!("<UID:{}>RaidServer: [get_profound] member limit over!!", n(self.row.player_id));
                    return Ok(GetProfound::Error(ERROR_PRF_MEMBER_LIMIT_OVER));
                }
            }
            let start_score = if owner {
                profound.p_data(&pool).await?.ok_or_else(|| nil("finder_start_point"))?.finder_start_point
            } else {
                Some(PRF_JOIN_ADD_SCORE)
            };
            let mut inv =
                ProfoundInventory::get_new_profound_inventory(&pool, Some(self.id()), profound.id, owner, start_score).await?;
            inv.init_ranking(&pool, false).await?;
            if owner {
                self.resend_profound_inventory(None, false).await?;
                let data_id = profound.p_data(&pool).await?.ok_or_else(|| nil("id"))?.id;
                if FIND_PROFOUND_01.0.contains(&data_id) {
                    self.check(&FIND_PROFOUND_01.1).await?;
                }
                if FIND_PROFOUND_02.0.contains(&data_id) {
                    self.check(&FIND_PROFOUND_02.1).await?;
                }
                // `@@playing_prf_hash = CACHE.get("playing_prf_hash")`: nothing
                // ever writes that entry before reading it, so this is nil.
                crate::db::cache::get(&pool, "playing_prf_hash").await?;
                *PLAYING_PRF_HASH.lock().unwrap() = None;
            }
            Ok(GetProfound::Inventory(Box::new(inv)))
        })
    }

    /// `AvatarItem#find_map_profound` / `find_group_profound`.
    pub(crate) async fn find_profound_item(&mut self, by_map: bool, key: i64, pow: i64) -> anyhow::Result<i64> {
        if self.get_prf_inv_num().await? >= PROFOUND_MAX {
            return Ok(ERROR_PRF_HAVE_MAX_OVER);
        }
        let pool = self.pool_c();
        match Profound::get_new_profound(&pool, Some(self.id()), by_map, key, self.row.server_type, pow, crate::db::profound::PRF_TYPE_NORMAL).await? {
            Some(mut pr) => Ok(match self.get_profound(&mut pr, true).await? {
                GetProfound::Inventory(_) => 0,
                GetProfound::Error(_) => -1,
            }),
            None => Ok(ERROR_PRF_DATA_NOT_EXIST),
        }
    }

    /// `send_profound_friends(profound)`.
    pub async fn send_profound_friends(&mut self, profound: &Profound) -> anyhow::Result<()> {
        let pool = self.pool_c();
        let pid = n(self.row.player_id);
        for (a, b, t) in friend_links(&pool, pid, self.row.server_type).await? {
            if t != Some(TYPE_FRIEND) {
                continue;
            }
            let other = if Some(pid) == a { b } else { a };
            let Some(other) = other else { continue };
            // `Player[other_id]`: no player row, no entry. A player without avatars gives an
            // unsaved `Avatar.new`, whose nil id makes the key `get_friend_prf:`.
            let player: Option<i64> = crate::db::sql::query_scalar("SELECT id FROM players WHERE id = ?").bind(other).fetch_optional(&pool).await?;
            if player.is_none() {
                continue;
            }
            let av_id = AvatarBrief::current_of(&pool, other).await?.map_or(String::new(), |av| av.id.to_string());
            let key = format!("get_friend_prf:{av_id}");
            let mut list = cache::get(&pool, &key).await?.and_then(|v| v.as_array().cloned()).unwrap_or_default();
            list.push(json!(profound.id));
            cache::set(&pool, &key, &json!(list), 60 * 60 * 24).await?;
        }
        Ok(())
    }

    /// `profound_vanish_check(prf_inv)`.
    pub async fn profound_vanish_check(&mut self, prf_inv: &mut ProfoundInventory) -> anyhow::Result<()> {
        if prf_inv.avatar_id != Some(self.id()) {
            return Ok(());
        }
        let pool = self.pool_c();
        let prv_st = prf_inv.state;
        let vanished = self.is_vanished_profound(prf_inv, 0).await?;
        let new_st = prf_inv.state;
        let ended = |s: Option<i64>| s == Some(PRF_INV_ST_SOLVED) || s == Some(PRF_INV_ST_FAILED);
        if !vanished && prv_st != new_st && !ended(prv_st) && ended(new_st) {
            if new_st == Some(PRF_INV_ST_FAILED) {
                let data = prf_inv.need_data(&pool, "name").await?;
                let prf_name = data.name.clone().ok_or_else(|| nil("force_encoding"))?;
                let boss_name = data.get_boss_name(&pool).await?;
                let prf_id = prf_inv.need_profound(&pool, "id").await?.id;
                self.write_notice(NOTICE_TYPE_FIN_PRF_FAILED, &format!("{prf_id},{prf_name},{boss_name}")).await?;
            } else {
                self.send_prf_info(prf_inv, true).await?;
            }
        }
        self.send_prf_info(prf_inv, true).await
    }

    /// `profound_start_set_up(inv_id, use_ap)`: the set-up data or an error number.
    pub async fn profound_start_set_up(&mut self, inv_id: i64, use_ap: Option<i64>) -> anyhow::Result<Result<StartSetUp, i64>> {
        let pool = self.pool_c();
        let inv = ProfoundInventory::get(&pool, inv_id).await?;
        let Some(mut inv) = inv.filter(|i| i.avatar_id == Some(self.id())) else {
            anyhow::bail!("uninitialized constant Unlight::Avatar::ERROR_PRF_INV_IS_NONE")
        };
        if inv.profound(&pool).await?.is_none() {
            return Ok(Err(ERROR_PRF_NOT_EXIST));
        }
        if self.is_vanished_profound(&mut inv, 0).await? {
            return Ok(Err(ERROR_PRF_FINISHED));
        }
        if inv.need_profound(&pool, "is_finished?").await?.is_finished(&pool).await? {
            return Ok(Err(ERROR_PRF_FINISHED));
        }
        let Some(data) = inv.need_profound(&pool, "p_data").await?.p_data(&pool).await? else {
            return Ok(Err(ERROR_PRF_DATA_NOT_EXIST));
        };
        // AI.chara_card_deck(core_monster_id): a random first deck for monster 0.
        crate::db::duel_load::ai_init(&pool).await?;
        let boss_deck = match data.core_monster_id {
            Some(0) => {
                let no = crate::rule::rng::kernel_below(4) as i64;
                crate::db::duel_load::cpu_deck_id(&pool, no, None).await?
            }
            Some(id) => crate::db::duel_load::cpu_deck_id(&pool, id, None).await?,
            None => anyhow::bail!("no implicit conversion from nil to integer"),
        };
        // boss_deck.card_inventories
        let boss_name: Vec<(Option<i64>,)> = match boss_deck {
            Some(d) => crate::db::duel_load::cpu_deck_card_inventories(&pool, d).await?.into_iter().map(|(_, c)| (c,)).collect(),
            None => Vec::new(),
        };
        let Some(boss_deck) = boss_deck.filter(|_| !boss_name.is_empty()) else {
            return Ok(Err(ERROR_PRF_BOSS_NOT_EXIST));
        };
        if !self.check_energy(use_ap).await? {
            return Ok(Err(ERROR_AP_LACK));
        }
        let avatar_deck = self.duel_deck().await?.id;
        // `duel_deck.card_inventories.size > 0`: the inventory rows, whatever they point to.
        let (rows,): (i64,) = crate::db::sql::query_as("SELECT COUNT(*) FROM card_inventories WHERE chara_card_deck_id = ?")
            .bind(avatar_deck)
            .fetch_one(&pool)
            .await?;
        if rows == 0 {
            return Ok(Err(ERROR_NOT_EXIST_CHARA));
        }
        let mut names = Vec::new();
        // `ci.chara_card.name`: the association reads through the model cache.
        for (cc_id,) in boss_name {
            let r = crate::db::model_cache::lookup_opt(&pool, &crate::db::model_cache::CHARA_CARD, cc_id).await?;
            let r = r.ok_or_else(|| nil("name"))?;
            names.push(r.opt_str("name")?);
        }
        let boss_name = names;
        let deck_idx = n(self.row.current_deck);
        let avatar_deck = self.duel_deck().await?.id;
        let stage = n(data.stage);
        Ok(Ok(StartSetUp { inv, data, boss_deck, deck_idx, avatar_deck, stage, boss_name }))
    }

    /// `profound_duel_start(inv, use_ap, deck_idx)`.
    pub async fn profound_duel_start(
        &mut self,
        inv: &mut ProfoundInventory,
        use_ap: i64,
        rand: &mut (dyn FnMut(i64) -> i64 + Send),
    ) -> anyhow::Result<()> {
        let pool = self.pool_c();
        let Some(btl_count) = inv.btl_count else { anyhow::bail!("undefined method `<=' for nil:NilClass") };
        if btl_count <= 0 {
            let data_id = inv.need_data(&pool, "id").await?.id;
            self.check_raid_btl_cnt_record(data_id).await?;
        }
        inv.update_battle_count(&pool).await?;
        inv.init_ranking(&pool, false).await?;
        if inv.score == Some(0) {
            inv.update_score(&pool, 1, true, rand).await?;
        }
        self.energy_use(use_ap).await?;
        self.send_prf_info(inv, false).await
    }

    /// `check_raid_btl_cnt_record(prf_data_id)`.
    async fn check_raid_btl_cnt_record(&mut self, prf_data_id: i64) -> anyhow::Result<()> {
        if RAID_BTL_CNT_01.0.contains(&prf_data_id) {
            self.check(&RAID_BTL_CNT_01.1).await?;
        }
        if RAID_BTL_CNT_02.0.contains(&prf_data_id) {
            self.check(&RAID_BTL_CNT_02.1).await?;
        }
        self.check(&RAID_BTL_CNT_03).await?;
        self.check(&ALL_RAID_BTL_CNT_IDS).await
    }

    /// `profound_duel_finish(inv, give_up)`.
    pub async fn profound_duel_finish(&mut self, inv: &mut ProfoundInventory, give_up: bool) -> anyhow::Result<i64> {
        if inv.avatar_id != Some(self.id()) {
            anyhow::bail!("uninitialized constant Unlight::Avatar::ERROR_PRF_INV_IS_NONE");
        }
        if give_up {
            inv.give_up(&self.pool_c()).await?;
        }
        Ok(0)
    }

    /// `new_profound_check`: the ids of the friends' vortexes joined now.
    pub async fn new_profound_check(&mut self) -> anyhow::Result<Vec<i64>> {
        let pool = self.pool_c();
        let mut ret = Vec::new();
        let cached = PLAYING_PRF_HASH.lock().unwrap().clone();
        let playing = match cached {
            Some(h) => h,
            None => {
                let st: Option<(Option<i64>,)> = crate::db::sql::query_as("SELECT server_type FROM players WHERE id IS ?")
                    .bind(self.row.player_id)
                    .fetch_optional(&pool)
                    .await?;
                let st = st.ok_or_else(|| nil("server_type"))?.0;
                let h: Vec<(i64, Option<i64>)> =
                    Profound::get_playing_prf(&pool, st).await?.into_iter().map(|p| (p.id, p.found_avatar_id)).collect();
                *PLAYING_PRF_HASH.lock().unwrap() = Some(h.clone());
                h
            }
        };
        let pid = n(self.row.player_id);
        // `other_id(self.player_id)`: nil when the other column is NULL; `join(',')` writes nil as "".
        let mut friend_pl_ids: Vec<Option<i64>> = Vec::new();
        for (a, b, t) in friend_links(&pool, pid, self.row.server_type).await? {
            if t == Some(TYPE_FRIEND) {
                friend_pl_ids.push(if self.row.player_id == a { b } else { a });
            }
        }
        let max_ttl = ProfoundData::get_max_ttl(&pool).await?;
        let border = time::sub_float_secs(time::now(), max_ttl);
        if friend_pl_ids.is_empty() {
            return Ok(ret);
        }
        let sql = format!(
            "SELECT avatars.id,avatars.name FROM avatars INNER JOIN players ON avatars.player_id=players.id \
             WHERE avatars.player_id IN ({}) AND players.login_at > '{}'",
            friend_pl_ids.iter().map(|v| v.map_or(String::new(), |v| v.to_string())).collect::<Vec<_>>().join(","),
            border.format("%Y-%m-%d %H:%M:%S")
        );
        let avatars: Vec<(i64, Option<String>)> =
            crate::db::sql::query_as::<(i64, crate::db::RawText)>(&sql).fetch_all(&pool).await?.into_iter().map(|(i, n)| (i, n.0)).collect();
        if avatars.is_empty() {
            return Ok(ret);
        }
        let check_ids: Vec<i64> = avatars.iter().map(|a| a.0).collect();
        let mut add_prf_list = Vec::new();
        for (prf_id, found) in &playing {
            if found.is_some_and(|f| check_ids.contains(&f)) {
                if let Some(mut prf) = Profound::get(&pool, *prf_id).await? {
                    if !prf.is_finished(&pool).await? {
                        add_prf_list.push(prf);
                    }
                }
            }
        }
        // `@@playing_prf_hash = CACHE.get("playing_prf_hash")`: always nil (see `get_profound`).
        crate::db::cache::get(&pool, "playing_prf_hash").await?;
        *PLAYING_PRF_HASH.lock().unwrap() = None;
        for mut prf in add_prf_list {
            self.get_profound(&mut prf, false).await?;
            ret.push(prf.id);
        }
        Ok(ret)
    }

    /// `resend_profound_inventory(check_list, r)`.
    pub async fn resend_profound_inventory(&mut self, check_list: Option<&[i64]>, r: bool) -> anyhow::Result<()> {
        let pool = self.pool_c();
        for mut pi in ProfoundInventory::get_avatar_check_list(&pool, self.id()).await? {
            let vanished = self.is_vanished_profound(&mut pi, 0).await?;
            self.check_profound_reward(&mut pi, r).await?;
            if pi.is_new() && !vanished {
                self.set_new_prf_inv_notice(&mut pi).await?;
            }
            if !vanished && check_list.is_none_or(|l| pi.profound_id.is_some_and(|p| l.contains(&p))) {
                self.send_prf_info(&mut pi, false).await?;
            }
        }
        self.push(AchEvent::ProfoundInventoryFinish)?;
        Ok(())
    }

    /// `check_profound_reward(inv, r)`: whether the rewards were handed out.
    pub async fn check_profound_reward(&mut self, inv: &mut ProfoundInventory, r: bool) -> anyhow::Result<bool> {
        let pool = self.pool_c();
        if !inv.check_get_reward(&pool, r).await? {
            return Ok(false);
        }
        inv.init_ranking(&pool, false).await?;
        self.prf_get_reward(inv, r).await?;
        // inv.set_btl_result_notice(self, false)
        let params = inv.set_btl_result_notice(&pool, false).await?;
        for (kind, param) in &params {
            self.write_notice(*kind, &param.join(",")).await?;
        }
        inv.set_btl_result_notice_done(&pool, &params).await?;
        Ok(true)
    }

    /// `ProfoundInventory#get_reward(avatar, r)`.
    async fn prf_get_reward(&mut self, inv: &mut ProfoundInventory, r: bool) -> anyhow::Result<()> {
        let pool = self.pool_c();
        if r {
            inv.refresh(&pool).await?;
        }
        if inv.reward_state != Some(PRF_INV_REWARD_ST_READY) {
            return Ok(());
        }
        let data = inv.need_data(&pool, "get_boss_data").await?;
        let boss_name = data.get_boss_name(&pool).await?;
        let found = inv.need_profound(&pool, "found_avatar_id").await?.found_avatar_id;
        let find_ava = if found != Some(0) { AvatarBrief::get(&pool, found).await? } else { None };
        let finder_name = match &find_ava {
            Some(a) => a.name()?.to_string(),
            None => String::new(),
        };
        let prf_str = format!("{}_{boss_name}_{finder_name}", data.name.as_deref().ok_or_else(|| nil("force_encoding"))?);
        let ranks = inv.get_avatar_treasure_rank(&pool, true).await?;
        let me = self.id();
        let rank = ranks.iter().find(|x| x.0 == me).ok_or_else(|| nil("[]"))?.1;
        self.row.name.as_ref().ok_or_else(|| nil("force_encoding"))?;
        let prf = inv.need_profound(&pool, "get_treasure_list").await?;
        let set_defeat_reward = prf.set_defeat_reward.unwrap_or(false);
        let trs = prf.get_treasure_list(&pool).await?.ok_or_else(|| nil("each"))?;
        let mut reward_list: Vec<String> = Vec::new();
        reward_list.push(self.get_profound_tresure(&trs.all).await?.join("+"));
        match trs.rank.get(&rank) {
            Some(l) => reward_list.push(self.get_profound_tresure(l).await?.join("+")),
            None => reward_list.push("0".into()),
        }
        if inv.defeat == Some(true) && set_defeat_reward {
            reward_list.push(self.get_profound_tresure(&trs.defeat).await?.join("+"));
        } else {
            reward_list.push("0".into());
        }
        if inv.found == Some(true) {
            reward_list.push(self.get_profound_tresure(&trs.found).await?.join("+"));
        } else {
            reward_list.push("0".into());
        }
        let prf_id = n(inv.profound_id);
        self.write_notice(NOTICE_TYPE_FIN_PRF_WIN, &format!("{prf_id},{prf_str}")).await?;
        self.write_notice(NOTICE_TYPE_FIN_PRF_REWARD, &format!("{prf_id},{}", reward_list.join("-"))).await?;
        inv.reward_already(&pool).await?;
        Ok(())
    }

    /// `get_profound_tresure(trs_list)`.
    async fn get_profound_tresure(&mut self, list: &[Treasure]) -> anyhow::Result<Vec<String>> {
        let s = |v: Option<i64>| v.map_or(String::new(), |x| x.to_string());
        let mut ret = Vec::new();
        for t in list {
            self.ach_live().get_treasures(n(t.kind), n(t.id), t.sct_type, n(t.num), true).await?;
            self.sync().await?;
            ret.push(format!("{}_{}_{}_{}", s(t.kind), s(t.id), s(t.num), t.sct_type.unwrap_or(0)));
        }
        Ok(ret)
    }

    /// `get_profound_rank(inv_id)`: `[prf_id, rank]`; `None` when the avatar's
    /// cached `profound_inventories` has no such inventory.
    pub async fn get_profound_rank(&mut self, inv_id: i64) -> anyhow::Result<Option<(Option<i64>, SelfRank)>> {
        let pool = self.pool_c();
        Box::pin(self.sync()).await?;
        if self.prf_invs.is_none() {
            self.prf_invs = Some(ProfoundInventory::of_avatar(&pool, self.id()).await?);
        }
        let Some(inv) = self.prf_invs.as_mut().unwrap().iter_mut().find(|i| i.id == inv_id) else { return Ok(None) };
        let rank = inv.get_profound_rank(&pool).await?;
        Ok(Some((inv.profound_id, rank)))
    }
}

/// `PRF_INV_ST_FAILED`, re-exported for the Raid controllers.
pub const INV_FAILED: i64 = PRF_INV_ST_FAILED;
