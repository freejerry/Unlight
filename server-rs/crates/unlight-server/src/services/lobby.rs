//! Port of `protocol/lobbyserver.rb` + `controller/lobby_controller.rb`
//! (`LobbyServer`, port 12002).
//!
//! Every received command is ported. Not ported: lobby chara scenarios
//! (the shipped `scenarios` table is empty, so the original raises).

use std::sync::Arc;
use std::time::Duration;

use sqlx::SqlitePool;
use unlight_protocol::lobby::{send, Request};
use unlight_protocol::Inbound;

use crate::db::achievement::AchEvent;
use crate::db::avatar::AvatarState;
use crate::db::live_avatar::{n, LiveAvatar, DECK_MAX};
use crate::db::live_avatar_items::{create_lot_log, Lot, 
    self, ERROR_GEM_DEFICIT, SHOP_CHARA_CARD, SHOP_ITEM, SHOP_WEAPON_CARD,
};
use crate::db::live_avatar_money::{self as money, EventSerial, ERROR_EVENT_SERIAL_CODE};
use crate::db::player::text;
use crate::db::achievement::{self, CardList};
use crate::db::regist;
use crate::db::scenario::Cmd;
use crate::db::social;
use crate::net::{ConnCtx, Service};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};
use crate::time;

/// `LOGIN_BONUS_ITEM` (locale_constants.rb): `[type, slot, id, num]`.
pub const LOGIN_BONUS_ITEM: [[i64; 4]; 148] = include!("lobby_login_bonus.in");

const QUEST_TUTORIAL_ID: i64 = 2;
const QUEST_EVENT_ID: i64 = 9;
const QUEST_CHARA_VOTE_ID: i64 = 4;
const NAME_INPUT_SUCCESS: u32 = 0;
const NAME_ALREADY_USED: u32 = 1;
const NAME_CANT_USE: u32 = 2;
const ITEM_STATE_NOT_USE: i64 = 0;
const ITEM_STATE_USING: i64 = 1;
const ERROR_COPY_CARD: u32 = 73;
const ERROR_DRAW_LOT: u32 = 70;
const ACTV_START: i8 = 1;
/// `do_login` recalculates cleared records once for players last seen before this.
/// `EVENT_START_ITEM_SEND_ID` (ダウジングロッド改1).
const EVENT_START_ITEM_SEND_ID: i64 = 356;

#[derive(Debug)]
pub enum Control {
    /// `pushout`: close the older connection of the same player.
    PushOut(crate::net::Ack),
    KeepAlive,
}

pub struct LobbyServer {
    pool: SqlitePool,
    keys: ClientKeys,
    online: OnlineList<Control>,
    /// Fixed login bonus index for comparisons with the Ruby server
    /// (`UNLIGHT_LOGIN_BONUS_INDEX`); random otherwise, like `Array#sample`.
    bonus_index: Option<usize>,
}

#[derive(Default)]
pub struct LobbyConn {
    session: Session,
    avatar: Option<LiveAvatar>,
    /// The requester uses Ruby's memoized Player#current_avatar, separate from Lobby's mutable avatar.
    friend_apply_capacity: Option<i64>,
    /// After `cs_create_avatar`, `@player.refresh; @avatar = @player.avatars[0]` loads the association
    /// first, so `current_avatar` is the live `@avatar` itself.
    friend_capacity_live: bool,
    /// `@current_avatar` was memoised while it was the live `@avatar`.
    friend_memo_live: bool,
}

impl LobbyServer {
    pub fn new(pool: SqlitePool, keys: ClientKeys) -> Arc<Self> {
        let bonus_index = std::env::var("UNLIGHT_LOGIN_BONUS_INDEX").ok().and_then(|v| v.parse().ok());
        Arc::new(Self {
            pool,
            keys,
            online: OnlineList::default(),
            bonus_index,
        })
    }

    pub fn spawn_timers(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            // EM::PeriodicTimer: the next run is `interval` after this one ends.
            let period = Duration::from_secs(60);
            let timer = crate::net::Timer::new();
            loop {
                timer.sleep(period).await;
                let Some(s) = me.upgrade() else { break };
                // A timer callback runs on the reactor like any other.
                let _reactor = crate::net::timer_reactor(&timer).await;
                for tx in s.online.due_this_minute() {
                    // a raise ends the firing (the timer's rescue)
                    if tx.send_raises() {
                        break;
                    }
                    let _ = tx.send(Control::KeepAlive);
                }
                tracing::info!("LobbyServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// Keyed by `@avatar.player_id` (nil prints as nothing).
    fn updating_key(player_id: Option<i64>, slot: bool) -> String {
        let p = player_id.map(|p| p.to_string()).unwrap_or_default();
        if slot {
            format!("update_slot_card_inventory_info_{p}")
        } else {
            format!("update_card_inventory_info_{p}")
        }
    }

    /// `CACHE.set("update_(slot_)card_inventory_info_#{pid}", true, 1h)` / `CACHE.delete(...)`.
    async fn set_updating(&self, player_id: Option<i64>, slot: bool, on: bool) -> anyhow::Result<()> {
        let key = Self::updating_key(player_id, slot);
        if on {
            crate::db::cache::set(&self.pool, &key, &serde_json::Value::Bool(true), 60 * 60).await
        } else {
            crate::db::cache::delete(&self.pool, &key).await
        }
    }

    /// `(cache_tmp != nil) ? cache_tmp : false`.
    async fn updating(&self, player_id: Option<i64>, slot: bool) -> anyhow::Result<bool> {
        let v = crate::db::cache::get(&self.pool, &Self::updating_key(player_id, slot)).await?;
        Ok(match v {
            None | Some(serde_json::Value::Null) => false,
            Some(serde_json::Value::Bool(b)) => b,
            Some(_) => true,
        })
    }

    fn serial_key(collabo: bool, uid: i64) -> String {
        if collabo {
            format!("collabo_serial_error:{uid}")
        } else {
            format!("serial_error:{uid}")
        }
    }

    /// `CACHE.get("(collabo_)serial_error:#{@uid}")`.
    async fn serial_errors(&self, collabo: bool, uid: i64) -> anyhow::Result<Option<i64>> {
        let v = crate::db::cache::get(&self.pool, &Self::serial_key(collabo, uid)).await?;
        Ok(v.and_then(|v| v.as_i64()))
    }

    /// One more wrong serial: 2 minutes for the first, then 30 minutes.
    async fn serial_failed(&self, collabo: bool, uid: i64, count: Option<i64>) -> anyhow::Result<()> {
        let (c, ttl) = match count {
            Some(c) => (c + 1, 60 * 30),
            None => (1, 60 * 2),
        };
        crate::db::cache::set(&self.pool, &Self::serial_key(collabo, uid), &serde_json::json!(c), ttl).await
    }

    /// `cs_event_serial_code(serial, pass)`.
    async fn event_serial_code(
        &self,
        ctx: &mut ConnCtx<Control>,
        av: Option<&mut LiveAvatar>,
        uid: i64,
        serial: &str,
        pass: &str,
    ) -> anyhow::Result<()> {
        let error_count = self.serial_errors(false, uid).await?;
        if let Some(c) = error_count.filter(|c| *c > 20) {
            tracing::info!("<UID:{uid}>LobbyServer:serial error_count [{c}]");
            return Ok(());
        }
        let Some(es) = EventSerial::check(&self.pool, serial, pass).await? else {
            ctx.send(send::sc_error_no(ERROR_EVENT_SERIAL_CODE));
            self.serial_failed(false, uid, error_count).await?;
            return Ok(());
        };
        if let Some(av) = av {
            let r = av.real_money_item_to_item(es.rmi).await;
            av.sync().await?;
            Self::flush(ctx, av);
            r?;
        }
        let s = es.display_name(&self.pool).await?;
        ctx.send(send::sc_serial_code_success(&s));
        tracing::info!("<UID:{uid}>LobbyServer:serial success [{s}]");
        Ok(())
    }

    /// `self.send(c.first, *c.last)` of the lobby character script commands;
    /// the ones that go on call `cs_lobby_chara_dialogue_update` themselves.
    async fn lobby_chara_command(ctx: &mut ConnCtx<Control>, av: &mut LiveAvatar, uid: i64, mut c: Cmd) -> anyhow::Result<()> {
        for _ in 0..10_000 {
            match c {
                Cmd::Stop(_) => return Ok(()),
                Cmd::Dialogue(t) => {
                    Self::reply(ctx, av, send::sc_lobby_chara_dialogue(t));
                    return Ok(());
                }
                Cmd::Panel(t) => {
                    Self::reply(ctx, av, send::sc_lobby_chara_select_panel(t));
                    return Ok(());
                }
                Cmd::Finish => {
                    tracing::info!("<UID:{uid}>LobbyServer: [finish_lobby_chara_command_set]}}");
                    av.finish_lobby_chara_script();
                    return Ok(());
                }
                Cmd::FlagCheck => anyhow::bail!("wrong number of arguments (given 2, expected 1)"),
                Cmd::FlagSet(1) => {
                    tracing::info!("<UID:{uid}>LobbyServer: [flag_set_lobby_chara]");
                    anyhow::bail!("undefined method `flag_set_lobby_chara' for Unlight::Avatar");
                }
                Cmd::FlagSet(n) => anyhow::bail!("wrong number of arguments (given {n}, expected 1)"),
                Cmd::Jump(j) => {
                    tracing::info!("<UID:{uid}>LobbyServer: [jump_lobby_chara] set jump:{j}");
                    av.jump_lobby_chara(&j)?;
                }
                Cmd::GiveItem(item) => {
                    tracing::info!("<UID:{uid}>LobbyServer: [give_item_lobby_chara] set item:{}", item.to_s());
                    av.give_item_lobby_chara(&item).await?;
                }
            }
            tracing::info!("<UID:{uid}>LobbyServer: [cs_lobby_chara_dialogue_update]");
            c = av.run_lobby_chara_script()?;
        }
        anyhow::bail!("stack level too deep")
    }

    /// Send a reply after the avatar events fired before it.
    fn reply(ctx: &mut ConnCtx<Control>, av: &mut LiveAvatar, msg: Vec<u8>) {
        Self::flush(ctx, av);
        ctx.send(msg);
    }

    /// Send the avatar events the Lobby controller listens to.
    fn flush(ctx: &mut ConnCtx<Control>, av: &mut LiveAvatar) {
        let u = |v: i64| v as u32;
        if av.events_off {
            av.ach.events.clear();
        }
        for ev in av.ach.events.drain(..) {
            ctx.send(match ev {
                AchEvent::Clear([id, t, i, n, s]) => send::sc_achievement_clear(u(id), u(t), u(i), u(n), u(s)),
                AchEvent::AddNew(id) => send::sc_add_new_achievement(u(id)),
                AchEvent::Delete(id) => send::sc_delete_achievement(u(id)),
                AchEvent::Update(l) => {
                    let [a, b, c, d, e] = l.strings();
                    send::sc_update_achievement_info(a, b, c, d, e)
                }
                AchEvent::Drop(id) => send::sc_drop_achievement(u(id)),
                AchEvent::ItemGet(inv, id) => send::sc_get_item(u(inv), u(id)),
                AchEvent::PartGet(inv, id) => send::sc_get_part(u(inv), u(id)),
                AchEvent::SlotCardGet(inv, k, id) => send::sc_get_slot_card(u(inv), u(k), u(id)),
                AchEvent::CharaCardGet(inv, id) => send::sc_get_chara_card(u(inv), u(id)),
                AchEvent::Gems(g) => send::sc_update_gems(g as u32),
                AchEvent::Energy(e, r) | AchEvent::RemainTime(e, r) => send::sc_energy_info(u(e), u(r)),
                AchEvent::FreeDuelCount(f) => send::sc_free_duel_count_info(f as i8),
                AchEvent::EnergyMax(m) => send::sc_update_energy_max(u(m)),
                AchEvent::Exp(e) => send::sc_get_exp(u(e)),
                AchEvent::LevelUp(l) => send::sc_level_up(u(l)),
                AchEvent::DeckExp(e) => send::sc_get_deck_exp(u(e)),
                AchEvent::DeckLevelUp(l) => send::sc_deck_level_up(u(l)),
                AchEvent::Result([p, w, l, d]) => send::sc_update_result(u(p), u(w), u(l), u(d)),
                AchEvent::StartSale(t, r) => send::sc_update_sale_rest_time(t as i8, u(r)),
                AchEvent::FavoriteChara(id) => send::sc_change_favorite_chara_id(u(id)),
                AchEvent::CoinUse(ids) => send::sc_use_coin(
                    ids.iter()
                        .map(|i| i.to_string())
                        .collect::<Vec<_>>()
                        .join(","),
                ),
                AchEvent::ItemUse(id) => send::sc_use_item(u(id)),
                AchEvent::FriendMax(m) => send::sc_update_friend_max(u(m)),
                AchEvent::PartMax(m) => send::sc_update_part_max(u(m)),
                AchEvent::DeckGet(name, [k, l, e, st, c, mc], cards) => {
                    send::sc_create_deck_success(name, u(k), u(l), u(e), u(st), u(c), u(mc), cards)
                }
                AchEvent::VanishPart(inv, alert) => send::sc_vanish_part(u(inv), alert),
                // The Lobby registers no quest listeners.
                AchEvent::Quest(_) | AchEvent::ProfoundInfo(_) | AchEvent::ProfoundInventoryFinish => continue,
                AchEvent::CombineWeaponData(d) => {
                    let c = |v: i64| v as i8;
                    send::sc_update_combine_weapon_data(
                        u(d.inv_id),
                        u(d.card_id),
                        c(d.base[0]),
                        c(d.base[1]),
                        c(d.base[2]),
                        c(d.base[3]),
                        u(d.base_max),
                        c(d.add[0]),
                        c(d.add[1]),
                        c(d.add[2]),
                        c(d.add[3]),
                        u(d.add_max),
                        &d.passive_id,
                        &d.restriction,
                        &d.cnt,
                        &d.cnt_max,
                        u(d.level),
                        u(d.exp),
                        c(d.psv_num_max),
                        &d.psv_pass_set,
                        &d.vani_psv_ids,
                    )
                }
                AchEvent::PartStat(which, v) => match which {
                    "recovery_interval" => send::sc_update_recovery_interval(u(v)),
                    "quest_inventory_max" => send::sc_update_quest_inv_max(u(v)),
                    "exp_pow" => send::sc_update_exp_pow(u(v)),
                    "gem_pow" => send::sc_update_gem_pow(u(v)),
                    _ => send::sc_update_quest_find_pow(u(v)),
                },
            });
        }
    }

    /// `Player#login_bonus_set`: a new day since the last login (or more
    /// than a day ago). Always moves `login_at` to now.
    async fn login_bonus_set(&self, player_id: i64) -> anyhow::Result<bool> {
        let r: Option<(crate::db::DbTime,)> =
            sqlx::query_as("SELECT login_at FROM players WHERE id = ?").bind(player_id).fetch_optional(&self.pool).await?;
        // `refresh` converts every datetime column of the row
        if r.is_some() {
            crate::db::times_ok(&self.pool, "players", &[player_id]).await?;
        }
        let login_at = r.and_then(|r| r.0 .0).as_deref().and_then(time::parse);
        let now = time::now();
        let Some(login_at) = login_at else { anyhow::bail!("login_bonus_set: login_at is nil") };
        use chrono::Datelike;
        let ret = login_at.yday() != now.ordinal() as i32 || login_at.clone() + chrono::Duration::days(1) < now;
        // `update_login_at`: `login_at = Time.now.utc`, then save_changes' before_save reads the clock again.
        let s = time::format(time::now());
        // save_changes validates the Player first.
        if let Some(p) = crate::db::player::Player::find(&self.pool, player_id).await? {
            p.validate(&self.pool).await?;
        }
        let u = time::format(time::now());
        crate::db::require_one(sqlx::query("UPDATE players SET login_at = ?, updated_at = ? WHERE id = ?")
            .bind(&s)
            .bind(&u)
            .bind(player_id)
            .execute(&self.pool)
            .await?.rows_affected(), "update")?;
        Ok(ret)
    }

    /// `do_login`.
    async fn do_login(&self, conn: &mut LobbyConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        let Some(player) = conn.session.player.clone() else { return Ok(()) };
        // `@player.avatars`: every avatar row of the player is loaded
        let all: Vec<(i64,)> = sqlx::query_as("SELECT id FROM avatars WHERE player_id = ? ORDER BY id")
            .bind(player.id)
            .fetch_all(&self.pool)
            .await?;
        crate::db::times_ok(&self.pool, "avatars", &all.iter().map(|a| a.0).collect::<Vec<_>>()).await?;
        let first = all.first().copied();
        let Some((avatar_id,)) = first else { return Ok(()) };
        let Some(mut av) = LiveAvatar::load(&self.pool, avatar_id).await? else { return Ok(()) };
        av.listen = crate::db::live_avatar::listen_lobby;
        av.ach.chain.server = crate::db::ev_chain::EvServer::Lobby;
        let av = conn.avatar.insert(av);
        // Until login_bonus_set's `refresh` drops the player's avatars, its
        // `current_avatar` would be this very avatar object.
        conn.friend_capacity_live = true;
        // TAG_COLLECT_EVENT_ON / XMAS_EVENT_ON are false in the shipped locale.
        let Some(login_at) = player.login_at.as_deref().and_then(time::parse) else {
            anyhow::bail!("do_login: login_at is nil");
        };
        // `Time.local(2012, 12, 20, 15, 00)`.
        if login_at < time::local_to_utc(2012, 12, 20, 15, 0) {
            av.ach_live().cleared_achievement_progress_update().await?;
        }
        // create_event_quest_flag
        for ev in [QUEST_TUTORIAL_ID, QUEST_EVENT_ID, QUEST_CHARA_VOTE_ID] {
            AvatarState::event_flag(&self.pool, av.id(), ev).await?;
        }
        // event_start_item_send: `EVENT_START_ITEM_SEND_CHECK_AT = Time.new(2006,9,14,13,15).utc`
        // (PLUS_EVENT_LOGIN_BONUS_FLAG is false).
        if login_at < time::local_to_utc(2006, 9, 14, 13, 15) {
            tracing::info!("<UID:{}>LobbyServer: [event_start_item_send] item_id:356", player.id);
            av.ach_live().get_item(EVENT_START_ITEM_SEND_ID).await?;
            av.sync().await?;
            Self::flush(ctx, av);
        }
        conn.friend_capacity_live = false;
        if self.login_bonus_set(player.id).await? {
            // TOWER_LOGIN_BONUS_FLAG / EVENT_LOGIN_BONUS_FLAG / PLUS_EVENT_LOGIN_BONUS_FLAG are false.
            let i = self.bonus_index.unwrap_or_else(|| crate::rule::rng::kernel_below(LOGIN_BONUS_ITEM.len() as u64) as usize);
            let [kind, slot, id, num] = LOGIN_BONUS_ITEM[i % LOGIN_BONUS_ITEM.len()];
            av.ach_live().get_treasures(kind, id, Some(slot), num, true).await?;
            av.sync().await?;
            Self::flush(ctx, av);
            ctx.send(send::sc_login_bonus(kind as u32, slot as u32, id as u32, num as u32));
            tracing::info!(
                "<UID:{}>LobbyServer: [sc_login_bonus] tg_type:{kind} slot_type:{slot} value or id:{id}",
                player.id
            );
            av.reset_free_duel_count().await?;
            av.ach_live().check_set_end_at_records().await?;
            av.sync().await?;
            av.ach_live().all_week_record_check().await?;
            av.sync().await?;
        }
        av.update_check(false).await?;
        Self::flush(ctx, av);
        // The log line reads `get_next_recovery_time(false)`, which can repair and save last_recovery_at.
        let energy = av.row.energy;
        let next = av.get_next_recovery_time(false).await?;
        Self::flush(ctx, av);
        tracing::info!(
            "<UID:{}>LobbyServer: [sc_avatar_info] #{} ap:{}, {next}",
            player.id,
            av.row.name.clone().unwrap_or_default(),
            energy.map_or(String::new(), |e| e.to_string())
        );
        Ok(())
    }

    /// `Avatar.name_check(name)`.
    async fn name_check(&self, name: &str) -> anyhow::Result<u32> {
        // Ruby's `$` also matches before a newline.
        if name.split('\n').any(|l| l.ends_with("_rename")) {
            return Ok(NAME_CANT_USE);
        }
        crate::db::sql_literal_check(name)?;
        // The uniqueness validation compares the socket's bytes.
        let (n,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM avatars WHERE name = CAST(? AS TEXT)")
            .bind(crate::db::raw(name))
            .fetch_one(&self.pool)
            .await?;
        Ok(if n == 0 { NAME_INPUT_SUCCESS } else { NAME_ALREADY_USED })
    }

    /// `set_result_image(id, image_no)`.
    async fn set_result_image(&self, av: &mut LiveAvatar, id: u32, image_no: Option<u32>) -> anyhow::Result<()> {
        av.refresh().await?;
        let item: Option<(i64,)> = sqlx::query_as("SELECT id FROM avatar_items WHERE cond = ? LIMIT 1")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        let Some((item_id,)) = item else { anyhow::bail!("set_result_image: no item for {id}") };
        sqlx::query("UPDATE item_inventories SET state = ? WHERE avatar_id = ? AND avatar_item_id = ? AND state = ?")
            .bind(ITEM_STATE_NOT_USE)
            .bind(av.id())
            .bind(item_id)
            .bind(ITEM_STATE_USING)
            .execute(&self.pool)
            .await?;
        let Some(image_no) = image_no else { anyhow::bail!("undefined method `>' for nil:NilClass") };
        if image_no > 0 {
            sqlx::query("UPDATE item_inventories SET state = ? WHERE avatar_id = ? AND avatar_item_id = ?")
                .bind(ITEM_STATE_USING)
                .bind(av.id())
                .bind(item_id)
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }

    fn do_logout(&self, conn: &mut LobbyConn, ctx: &ConnCtx<Control>) {
        self.online.delete(ctx, conn.session.player.as_ref().map(|p| p.id));
    }
}

/// Ruby `Hash[*(args.split(","))]` raises on an odd number of fields.
fn check_pairs(args: &[u8]) -> anyhow::Result<()> {
    let s = text(args);
    let mut v: Vec<&str> = if s.is_empty() { Vec::new() } else { s.split(',').collect() };
    while v.last() == Some(&"") {
        v.pop();
    }
    if v.len() % 2 == 1 {
        anyhow::bail!("odd number of arguments for Hash");
    }
    Ok(())
}

impl Service for LobbyServer {
    async fn after_error(&self, conn: &mut Self::Conn, _ctx: &mut ConnCtx<Control>) {
        if let Some(av) = conn.avatar.as_mut() {
            av.sync_after_raise().await;
        }
    }

    type Conn = LobbyConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }

    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn name(&self) -> &'static str {
        "LobbyServer"
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> LobbyConn {
        LobbyConn::default()
    }

    async fn handle(&self, conn: &mut LobbyConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let r: anyhow::Result<()> = async {
            let uid = conn.session.uid;
            // A nil last field (Ruby unpack of a short slice) runs only these
            // handlers the way the original does; elsewhere it raises first.
            let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
            let last_nil = nils != 0;
            if last_nil
                && !matches!(
                    req,
                    Request::Negotiation { .. }
                        | Request::CsUpdateCardInventoryInfo { .. }
                        | Request::CsCreateAvatar { .. }
                        | Request::CsRequestExchange { .. }
                        | Request::CsAvatarBuyItem { .. }
                        | Request::CsAvatarBuySlotCard { .. }
                        | Request::CsAvatarBuyCharaCard { .. }
                        | Request::CsAvatarBuyPart { .. }
                        | Request::CsFriendApply { .. }
                        | Request::CsFriendDelete { .. }
                        | Request::CsCopyCard { .. }
                        | Request::CsSetAvatarPart { .. }
                        | Request::CsAchievementSpecialClearCheck { .. }
                        | Request::CsProfoundNoticeClear { .. }
                        | Request::CsChangeFavoriteCharaId { .. }
                        | Request::CsBlockApply { .. }
                        | Request::CsUpdateSlotCardInventoryInfo { .. }
                        | Request::CsAvatarUseItem { .. }
                        | Request::CsRealMoneyItemResultCheck { .. }
                        | Request::CsFriendConfirm { .. }
                        | Request::CsAchievementClearCheck { .. }
                        | Request::CsChangeResultImage { .. }
                        | Request::CsLobbyCharaSelectPanel { .. }
                )
            {
                return Err(unlight_protocol::DecodeError::Truncated("nil field").into());
            }
            let pool = &self.pool;
            // Entry logs written before the `if @avatar` checks.
            match &req {
                Request::CsProfoundNoticeClear { num } => {
                    let n = if last_nil { String::new() } else { num.to_string() };
                    tracing::info!("<UID:{uid}>RaidDataServer: [cs_profound_notice_clear] n:{n}")
                }
                Request::CsDeckMaxCheck => tracing::info!("*** deck max check"),
                Request::CsUpdateSlotCardInventoryInfo { kind, inv_id, index, deck_position, card_position } => tracing::info!(
                    "<UID:{uid}>LobbyServer: [cs_update_slot_cardinventory_info] kind:{kind} id:{inv_id} index:{index} position:{deck_position}, cardPsition:{card_position} "
                ),
                _ => {}
            }
            match req {
                Request::Negotiation { uid } => {
                    // `@player = Player[id]` is a new object: its `current_avatar` is loaded afresh.
                    conn.friend_apply_capacity = None;
                    conn.friend_capacity_live = false;
                    conn.friend_memo_live = false;
                    if let Some(sign) = conn.session.negotiation(pool, ctx, uid).await? {
                        ctx.send(send::nego_cert(sign, "are you ok"));
                    }
                }
                Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                    LoginStep::Accepted { previous } => {
                        if let Some((_, is_self)) = previous {
                            tracing::info!("<UID:{uid}>LobbyServer: [login push out] pushed out");
                            if is_self {
                                ctx.close();
                                conn.session.player = None;
                                return Ok(());
                            }
                            if let Some((_, tx)) = self.online.get(conn.session.player.as_ref().unwrap().id) {
                                let (ack, done) = crate::net::ack_pair();
                                let _ = tx.send(Control::PushOut(ack));
                                done.await;
                            }
                        }
                        let id = conn.session.player.as_ref().unwrap().id;
                        conn.friend_apply_capacity = None;
                        conn.friend_capacity_live = false;
                        conn.friend_memo_live = false;
                        self.online.regist(ctx, id);
                        ctx.send(send::login_cert(&self.keys.constdata_encryptkey, &self.keys.imagefile_hashkey));
                        let r = self.do_login(conn, ctx).await;
                        if let Some(av) = conn.avatar.as_mut() {
                            Self::flush(ctx, av);
                        }
                        r?;
                    }
                    LoginStep::Rejected => {
                        ctx.send(send::login_fail());
                        ctx.close();
                    }
                    LoginStep::Ignored => {}
                },
                Request::Logout => self.logout(conn, ctx).await,
                Request::CsKeepAlive => {
                    ctx.send(send::sc_keep_alive());
                    tracing::info!("<UID:{uid}> LobbyServer : KeepAlive!");
                }
                Request::CsCreateDeck => {}
                Request::CsCreateAvatar { name, parts, cards, invite_code } => {
                    self.create_avatar(conn, ctx, &text(&name), &text(&parts), &text(&cards), invite_code as i64).await?;
                }
                Request::CsCheckAvatarName { name } => {
                    let code = self.name_check(&text(&name)).await?;
                    ctx.send(send::sc_check_avatar_name(code));
                }
                Request::CsFriendApply { id } => {
                    tracing::info!("<UID:{uid}>LobbyServer: [cs_friend_apply] {id}");
                    let mut ret = social::ERROR_FRIEND_APPLY;
                    let o_id = (!last_nil).then_some(id as i64);
                    if let (Some(p), Some(_)) = (&conn.session.player, &conn.avatar) {
                        let live = conn.friend_capacity_live.then(|| conn.avatar.as_ref().and_then(|a| a.row.friend_max).unwrap_or(10));
                        if live.is_some() {
                            conn.friend_memo_live = true;
                        }
                        let capacity = match live.or(conn.friend_apply_capacity) {
                            Some(capacity) => capacity,
                            None => {
                                let capacity = social::friend_capacity(pool, p.id).await?;
                                conn.friend_apply_capacity = Some(capacity);
                                capacity
                            }
                        };
                        ret = social::create_friend_link(pool, p.id, o_id, p.server_type, capacity).await?;
                    }
                    if ret == 0 && last_nil {
                        anyhow::bail!("no implicit conversion from nil to integer");
                    }
                    ctx.send(if ret == 0 { send::sc_friend_apply_success(id) } else { send::sc_error_no(ret) });
                }
                Request::CsBlockApply { id } => {
                    tracing::info!("<UID:{uid}>LobbyServer: [cs_block_apply] {id}");
                    let (Some(p), Some(_)) = (&conn.session.player, &conn.avatar) else {
                        anyhow::bail!("undefined method `[]' for false");
                    };
                    let other = (!last_nil).then_some(id as i64);
                    let ret = social::create_block_link(pool, p.id, other, p.server_type).await?;
                    if ret == 0 && last_nil {
                        // sc_friend_block_success(nil) raises in pack.
                        anyhow::bail!("no implicit conversion of nil into Integer");
                    }
                    ctx.send(if ret == 0 { send::sc_friend_block_success(id) } else { send::sc_error_no(ret) });
                }
                Request::CsFriendConfirm { id } => {
                    tracing::info!("<UID:{uid}>LobbyServer: [cs_friend_confirm] {id}");
                    let mut ok = false;
                    if let Some(p) = &conn.session.player {
                        ok = social::confirm_friend_link(pool, p.id, (!last_nil).then_some(id as i64), p.server_type).await?;
                    }
                    if ok && last_nil {
                        // `sc_friend_confirm_success(nil)` packs nil.
                        anyhow::bail!("no implicit conversion of nil into Integer");
                    }
                    ctx.send(if ok { send::sc_friend_confirm_success(id) } else { send::sc_error_no(social::ERROR_FRIEND_CONFIRM) });
                }
                Request::CsFriendDelete { id } => {
                    tracing::info!("<UID:{uid}>LobbyServer: [cs_friend_delete] {id}");
                    let mut ok = false;
                    if let Some(p) = &conn.session.player {
                        ok = social::delete_friend_link(pool, p.id, (!last_nil).then_some(id as i64), p.server_type).await?;
                    }
                    if ok && last_nil {
                        anyhow::bail!("no implicit conversion from nil to integer");
                    }
                    ctx.send(if ok { send::sc_friend_delete_success(id) } else { send::sc_error_no(social::ERROR_FRIEND_DELETE) });
                }
                Request::CsUpdateCardInventoryInfo { inv_id, index, position } => {
                    tracing::info!(
                        "<UID:{uid}>LobbyServer: [cs_update_card_inventory_info] id:{inv_id} index:{index} position:{position} "
                    );
                    let Some(av) = conn.avatar.as_mut() else { anyhow::bail!("undefined method `player_id' for nil") };
                    self.set_updating(av.row.player_id, false, true).await?;
                    let e = av.update_chara_card_deck(inv_id as i64, index as i64, (!last_nil).then_some(position as i64)).await;
                    Self::flush(ctx, av);
                    let e = e?;
                    if e != 0 {
                        ctx.send(send::sc_error_no(e));
                    }
                    self.set_updating(av.row.player_id, false, false).await?;
                    ctx.send(send::sc_update_card_inventory_info_finish());
                }
                Request::CsUpdateSlotCardInventoryInfo { kind, inv_id, index, deck_position, card_position } => {
                    let Some(av) = conn.avatar.as_mut() else { anyhow::bail!("undefined method `player_id' for nil") };
                    self.set_updating(av.row.player_id, true, true).await?;
                    // An exception leaves the flag set, as the memcached entry in the original.
                    let ret = av
                        .update_slot_card_deck(
                            inv_id as i64,
                            index as i64,
                            kind as i64,
                            deck_position as i64,
                            (!last_nil).then_some(card_position as i64),
                        )
                        .await?;
                    if let Some((e, f)) = ret {
                        ctx.send(send::sc_update_slot_card_inventory_failed(
                            kind,
                            e,
                            f.inv_id as u32,
                            f.deck_index as i8,
                            f.deck_position as i8,
                            f.card_position as i8,
                        ));
                    }
                    let pid = conn.avatar.as_ref().and_then(|a| a.row.player_id);
                    self.set_updating(pid, true, false).await?;
                    ctx.send(send::sc_update_slot_card_inventory_info_finish());
                }
                Request::CsRequestShopInfo { shop_type } => {
                    let list = live_avatar_items::sale_list(pool, shop_type as i64).await?;
                    if !list.is_empty() {
                        let s = live_avatar_items::sale_list_str(&list);
                        tracing::info!("<UID:{uid}>LobbyServer: [sc_shop_info] {s}");
                        ctx.send(send::sc_shop_info(shop_type, s));
                    }
                }
                Request::CsRequestRealMoneyItemInfo => {
                    let (size, list) = money::real_money_sale_list(pool).await?;
                    if size > 0 {
                        // The size goes out as one signed byte.
                        ctx.send(send::sc_real_money_item_info(size as i8, list));
                    }
                }
                Request::CsEventSerialCode { serial, pass } => {
                    let (serial, pass) = (text(&serial), text(&pass));
                    self.event_serial_code(ctx, conn.avatar.as_mut(), uid, &serial, &pass).await?;
                }
                Request::CsInventoryUpdateCheck => {
                    let (mut c, mut s) = (false, false);
                    if let Some(av) = conn.avatar.as_ref() {
                        let pid = av.row.player_id;
                        c = self.updating(pid, false).await?;
                        s = self.updating(pid, true).await?;
                    }
                    ctx.send(send::sc_inventory_update_check(c, s));
                }
                other => {
                    let Some(av) = conn.avatar.as_mut() else {
                        if matches!(other, Request::CsDeckMaxCheck) {
                            anyhow::bail!("cs_deck_max_check without an avatar");
                        }
                        if matches!(other, Request::CsRequestAvaterInfo | Request::CsRequestFriendList | Request::CsRequestFriendInfo) {
                            anyhow::bail!("undefined method `{}'", other.name());
                        }
                        match other {
                            Request::CsClampsAppearCheck => anyhow::bail!("undefined method `get_num_of_retries' for nil:NilClass"),
                            Request::CsClampsClick => anyhow::bail!("undefined method `present_has_received?' for nil:NilClass"),
                            Request::CsLobbyCharaDialogueStart => anyhow::bail!("undefined method `first' for nil:NilClass"),
                            Request::CsInfectionCollaboSerialCode { serial } => {
                                tracing::info!("<UID:{uid}>LobbyServer: [cs_infection_collabo_serial_code] serial:{}", text(&serial));
                                if let Some(c) = self.serial_errors(true, uid).await?.filter(|c| *c > 20) {
                                    tracing::info!("<UID:{uid}>LobbyServer:collabo serial error_count [{c}]");
                                }
                            }
                            _ => {}
                        }
                        return Ok(());
                    };
                    let r = self.avatar_command(av, ctx, uid, other, last_nil).await;
                    Self::flush(ctx, av);
                    r?;
                }
            }
            Ok(())
        }
        .await;
        // The original sends each event from its listener as it fires, so the
        // events before a raise went out.
        if r.is_err() {
            if let Some(av) = conn.avatar.as_mut() {
                Self::flush(ctx, av);
            }
        }
        r
    }

    async fn control(&self, conn: &mut LobbyConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut(_ack) => {
                ctx.close();
                conn.session.player = None;
            }
            Control::KeepAlive => ctx.send(send::sc_keep_alive()),
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut LobbyConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            self.do_logout(conn, ctx);
            tracing::info!("<UID:{}>LobbyServer: [LogOut] {}", conn.session.uid, ctx.ip);
            conn.session.player = None;
        }
        ctx.close();
    }

    async fn unbind(&self, conn: &mut LobbyConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            self.logout(conn, ctx).await;
        }
        tracing::info!("LobbyServer: Connection unbind >> {}", ctx.ip);
    }
}

impl LobbyServer {
    /// Commands that act on `@avatar` (all of them do nothing without one).
    /// `cs_create_avatar(name, parts, cards, invite_code)`.
    async fn create_avatar(
        &self,
        conn: &mut LobbyConn,
        ctx: &mut ConnCtx<Control>,
        name: &str,
        parts: &str,
        cards: &str,
        invite_code: i64,
    ) -> anyhow::Result<()> {
        let pool = &self.pool;
        let player = conn.session.player.clone();
        if let Some(p) = &player {
            let inviter: Option<(i64, Option<i64>)> =
                sqlx::query_as("SELECT id, server_type FROM players WHERE id = ?").bind(invite_code).fetch_optional(pool).await?;
            if let Some((iid, st)) = inviter {
                if st == p.server_type {
                    regist::invite(pool, iid, p.name.as_deref().unwrap_or_default()).await?;
                }
            }
        }
        let cards = regist::split_ints(cards);
        let created = match &player {
            Some(p) => {
                let pname = p.name.clone().unwrap_or_default();
                let st = p.server_type;
                regist::regist(pool, name, p.id, &pname, &regist::split_ints(parts), &cards, st).await?.is_some()
            }
            None => false,
        };
        if !created {
            ctx.send(send::sc_create_avatar_success(false));
            return Ok(());
        }
        let player = player.unwrap();
        let first: Option<(i64,)> = sqlx::query_as("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
            .bind(player.id)
            .fetch_optional(pool)
            .await?;
        let Some(av) = (match first {
            Some((id,)) => LiveAvatar::load(pool, id).await?,
            None => None,
        }) else {
            anyhow::bail!("create_avatar: no avatar")
        };
        // `@current_avatar` stays what it was memoised as: a live memo freezes on the
        // old avatar object (which is no longer updated), a snapshot stays as is.
        // Without a memo, current_avatar is the new `@avatar` itself.
        if conn.friend_capacity_live && conn.friend_memo_live {
            conn.friend_apply_capacity = Some(conn.avatar.as_ref().and_then(|a| a.row.friend_max).unwrap_or(10));
            conn.friend_capacity_live = false;
        } else if conn.friend_apply_capacity.is_none() {
            conn.friend_capacity_live = true;
        }
        let av = conn.avatar.insert(av);
        let r = regist::rookie_present(av, &cards).await;
        // The presents went to an avatar whose events were not registered yet. When they raise
        // (an invalid UTF-8 name fails the first save), regist_avatar_event never runs and the
        // avatar stays without events for the session (`no_event` is left set).
        av.ach.events.clear();
        if r.is_err() {
            av.events_off = true;
            av.no_event = true;
        }
        r?;
        // regist_avatar_event
        av.listen = crate::db::live_avatar::listen_lobby;
        av.ach.chain.server = crate::db::ev_chain::EvServer::Lobby;
        ctx.send(send::sc_create_avatar_success(true));
        if let Some(mut st) = AvatarState::load(pool, av.id()).await? {
            let info = st.info_set(pool).await?;
            let list = st.decks.iter().flat_map(|d| d.cards.iter().map(|c| c.chara_card_id.unwrap_or(0))).collect();
            let ids = achievement::card_check_achievement_ids(None);
            av.ach_live().achievement_check(Some(ids), Some(CardList { is_update: false, list }), 0, true, false).await?;
            av.sync().await?;
            Self::reply(ctx, av, info.encode_lobby()?);
        }
        av.ach_live().all_week_record_check().await?;
        av.sync().await?;
        Self::reply(ctx, av, send::sc_activity_feed(ACTV_START));
        Ok(())
    }

    /// `cs_set_avatar_part(id)`.
    async fn set_avatar_part(ctx: &mut ConnCtx<Control>, av: &mut LiveAvatar, uid: i64, id: i64) -> anyhow::Result<()> {
        let r = av.equip_part(id).await?;
        if r.error == 0 {
            let list = r.unequipped.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(",");
            Self::reply(ctx, av, send::sc_equip_change_succ(r.id as u32, list, r.remain as u32, r.used as i8));
        } else {
            tracing::info!("<UID:{uid}>LobbyServer: [sc_equip_change_succ] error id:{id}, error_no:{}", r.error);
            Self::reply(ctx, av, send::sc_error_no(r.error));
        }
        Ok(())
    }

    async fn avatar_command(
        &self,
        av: &mut LiveAvatar,
        ctx: &mut ConnCtx<Control>,
        uid: i64,
        req: Request,
        last_nil: bool,
    ) -> anyhow::Result<()> {
        // `amount` nil: Shop.buy_article raises on `price * nil` at a matching article.
        let amount = |a: u32| (!last_nil).then_some(a as i64);
        match req {
            Request::CsAvatarUpdateCheck => av.update_check(true).await?,
            Request::CsUpdateDeckName { index, name } => av.update_deck_name(index as i64, &text(&name)).await?,
            Request::CsDeleteDeck { index } => {
                if av.delete_deck(index as i64).await? {
                    Self::reply(ctx, av, send::sc_delete_deck_success(index));
                }
                av.update_current_deck_index(1).await?;
            }
            Request::CsUpdateCurrentDeckIndex { index } => {
                av.update_current_deck_index(index as i64).await?;
                let Some(cd) = av.row.current_deck else { anyhow::bail!("no implicit conversion of nil into Integer") };
                let m = send::sc_update_current_deck_index(cd as u32);
                Self::reply(ctx, av, m);
            }
            Request::CsAchievementClearCheck { notice_check } => {
                av.ach_live().achievement_check(None, None, 0, true, false).await?;
                av.sync().await?;
                if notice_check {
                    let n = av.get_notice().await?;
                    if !n.is_empty() {
                        Self::reply(ctx, av, send::sc_add_notice(n));
                    }
                }
            }
            Request::CsAchievementSpecialClearCheck { .. } => {
                // `achievement_check(nil)`: `no == false` fails and `no && ..` is nil,
                // so no record is checked; the zero check and the info updates still run.
                let r = if last_nil {
                    av.ach_live().achievement_check(Some(Vec::new()), None, 0, true, false).await
                } else {
                    av.ach_live().achievement_check_integer().await
                };
                av.sync().await?;
                r?;
            }
            Request::CsNoticeClear { num, args } => {
                check_pairs(&args)?;
                av.clear_notice(num as i64).await?;
            }
            Request::CsRequestSaleLimitInfo => {
                let rest = av.get_sale_limit_rest_time(true).await?;
                // `[nil].pack('c')` raises.
                let Some(st) = av.row.sale_type else { anyhow::bail!("no implicit conversion of nil into Integer") };
                let m = send::sc_update_sale_rest_time(st as i8, rest as u32);
                Self::reply(ctx, av, m);
            }
            Request::CsRequestAchievementInfo => {
                tracing::info!("<UID:{uid}>LobbyServer: [cs_request_achievement_info]");
                let [a, b, c, d, e] = av.ach_live().info_set().await?;
                av.sync().await?;
                Self::reply(ctx, av, send::sc_update_achievement_info(a, b, c, d, e));
            }
            Request::CsChangeFavoriteCharaId { id } => {
                tracing::info!("<UID:{uid}>LobbyServer: [cs_change_favorite_chara_id] set id:{id}");
                if last_nil {
                    // `favorite_chara_id = nil; save_changes`, then the event packs nil and raises.
                    av.set_favorite_chara_id_nil().await?;
                    anyhow::bail!("no implicit conversion of nil into Integer");
                }
                av.set_favorite_chara_id(id as i64).await?;
            }
            Request::CsChangeResultImage { id, image_no } => {
                tracing::info!("<UID:{uid}>LobbyServer: [cs_change_result_image] set id:{id}, image_no{image_no}");
                self.set_result_image(av, id, (!last_nil).then_some(image_no)).await?;
            }
            Request::CsProfoundNoticeClear { num } => {
                av.profound_notice_clear((!last_nil).then_some(num as i64)).await?
            }
            Request::CsAvatarBuyItem {
                shop_id,
                inv_id,
                amount: amount_,
            } => {
                if !av
                    .buy(shop_id as i64, SHOP_ITEM, 0, inv_id as i64, amount(amount_))
                    .await?
                {
                    Self::reply(ctx, av, send::sc_error_no(ERROR_GEM_DEFICIT));
                }
            }
            Request::CsAvatarBuySlotCard {
                shop_id,
                kind,
                inv_id,
                amount: amount_,
            } => {
                if !av
                    .buy(
                        shop_id as i64,
                        SHOP_WEAPON_CARD,
                        kind as i64,
                        inv_id as i64,
                        amount(amount_),
                    )
                    .await?
                {
                    Self::reply(ctx, av, send::sc_error_no(ERROR_GEM_DEFICIT));
                }
            }
            Request::CsAvatarBuyCharaCard {
                shop_id,
                inv_id,
                amount: amount_,
            } => {
                if !av
                    .buy(
                        shop_id as i64,
                        SHOP_CHARA_CARD,
                        0,
                        inv_id as i64,
                        amount(amount_),
                    )
                    .await?
                {
                    Self::reply(ctx, av, send::sc_error_no(ERROR_GEM_DEFICIT));
                }
            }
            Request::CsAvatarBuyPart { shop_id, inv_id } => {
                let ret = av.buy_part(shop_id as i64, (!last_nil).then_some(inv_id as i64)).await?;
                if ret != 0 {
                    Self::reply(ctx, av, send::sc_error_no(ret));
                }
            }
            Request::CsAvatarUseItem { .. } if last_nil => {
                // `use_item(nil)`: the refresh runs, `ItemInventory[nil]` finds nothing.
                av.refresh().await?;
            }
            Request::CsAvatarUseItem { inv_id } => {
                let e = av.use_item(inv_id as i64).await?;
                crate::db::live_avatar_items::check_use_item_false(e)?;
                if e <= 0 {
                    let it: Option<(Option<i64>,)> = sqlx::query_as("SELECT avatar_item_id FROM item_inventories WHERE id = ?")
                        .bind(inv_id as i64)
                        .fetch_optional(&self.pool)
                        .await?;
                    let Some((item_id,)) = it else { anyhow::bail!("undefined method `avatar_item_id' for nil:NilClass") };
                    let item_id = item_id.map_or(String::new(), |v| v.to_string());
                    tracing::info!("<UID:{uid}>LobbyServer: [avatar_use_item] use_item_id:{item_id}");
                }
            }
            Request::CsCopyCard { id } => {
                let idv = (!last_nil).then_some(id as i64);
                tracing::info!("<UID:{uid}>LobbyServer: [cs_copy_card] id:{}", idv.map_or(String::new(), |v| v.to_string()));
                if av.copy_card(idv).await? {
                    Self::reply(ctx, av, send::sc_copy_card_success(id));
                } else {
                    Self::reply(ctx, av, send::sc_error_no(ERROR_COPY_CARD));
                }
            }
            Request::CsDrawLot { kind } => match av.draw_lot(kind as i64).await? {
                None => Self::reply(ctx, av, send::sc_error_no(ERROR_DRAW_LOT)),
                Some((a, b, c)) => {
                    // The log line reads `ret[1].id` and `ret[2].id`.
                    let (Some(b), Some(c)) = (b, c) else { anyhow::bail!("undefined method `id' for nil:NilClass") };
                    tracing::info!(
                        "<UID:{uid}>LobbyServer: [draw_lot_result] lot_kind:{kind} got_item_kind:{} got_item_id:{} ,blank:RCL_ID:{},RCL_ID:{}",
                        a.article_kind.map_or(String::new(), |v| v.to_string()),
                        a.article_id.map_or(String::new(), |v| v.to_string()),
                        b.id,
                        c.id
                    );
                    create_lot_log(&self.pool, uid, kind as i64, &a).await?;
                    // `sc_draw_rare_card_success` packs every value: a nil one raises.
                    for l in [&a, &b, &c] {
                        if l.article_kind.is_none() || l.article_id.is_none() || l.num.is_none() {
                            anyhow::bail!("no implicit conversion of nil into Integer");
                        }
                    }
                    let f = |l: &Lot| (n(l.article_kind) as i8, n(l.article_id) as u32, n(l.num) as i8);
                    let ((ak, ai, an), (bk, bi, bn), (ck, ci, cn)) = (f(&a), f(&b), f(&c));
                    Self::reply(ctx, av, send::sc_draw_rare_card_success(ak, ai, an, bk, bi, bn, ck, ci, cn));
                }
            },
            Request::CsRequestExchangeableInfo { id, .. } => {
                if card_exists(&self.pool, id as i64).await? {
                    // The original calls the misspelt `@avatar.exchageable`.
                    anyhow::bail!("undefined method `exchageable'");
                }
            }
            Request::CsRequestExchange { id, c_id } => {
                if card_exists(&self.pool, id as i64).await? {
                    let (ok, inv, lost) = av.exchange(id as i64, (!last_nil).then_some(c_id as i64)).await?;
                    let lost = lost.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(",");
                    Self::reply(ctx, av, send::sc_exchange_result(ok, id, inv as u32, lost));
                }
            }
            Request::CsRequestCombine { inv_id_list } => {
                let list = text(&inv_id_list);
                tracing::info!("<UID:{uid}>LobbyServer: [:cs_request_combine] {list}");
                let (ok, id, inv) = av.combine(&list).await?;
                Self::reply(ctx, av, send::sc_combine_result(ok, id as u32, inv as u32));
            }
            Request::CsSetAvatarPart { id } => Self::set_avatar_part(ctx, av, uid, id as i64).await?,
            Request::CsPartsVanishCheck => av.check_time_over_part().await?,
            Request::CsPartDrop { invid: inv_id } => {
                if let Some((equiped, part)) = av.own_part(inv_id as i64).await? {
                    if equiped {
                        Self::set_avatar_part(ctx, av, uid, inv_id as i64).await?;
                    }
                    av.part_drop(part).await?;
                }
            }
            Request::CsDeckMaxCheck => {
                let n = av.get_all_deck_num_include_payment_log().await?;
                Self::reply(ctx, av, send::sc_deck_max_check_result(n < DECK_MAX));
            }
            Request::CsRequestAvaterInfo | Request::CsRequestFriendList | Request::CsRequestFriendInfo => {
                anyhow::bail!("undefined method `{}'", req.name());
            }
            Request::CsRealMoneyItemResultCheck { .. } => {
                for (payment_id, rm_item_id, num) in av.get_real_money_item().await? {
                    tracing::info!(
                        "<UID:{uid}>LobbyServer: [real_money_item_get_result] result{{:payment_id=>{payment_id}, :rm_item_id=>{rm_item_id}, :num=>{num}}}"
                    );
                }
            }
            Request::CsInfectionCollaboSerialCode { serial } => {
                let serial = text(&serial);
                tracing::info!("<UID:{uid}>LobbyServer: [cs_infection_collabo_serial_code] serial:{serial}");
                let error_count = self.serial_errors(true, uid).await?;
                if let Some(c) = error_count.filter(|c| *c > 20) {
                    tracing::info!("<UID:{uid}>LobbyServer:collabo serial error_count [{c}]");
                    return Ok(());
                }
                let (pid, st) = (av.row.player_id.unwrap_or(0), av.row.server_type);
                if money::infection_serial_check(&self.pool, &serial, pid, st).await? {
                    av.infection_collabo_presents().await?;
                    let names = money::infection_present_names(&self.pool).await?;
                    Self::reply(ctx, av, send::sc_infection_collabo_serial_success(names));
                    // The original then logs an undefined local `s`.
                    anyhow::bail!("undefined local variable or method `s'");
                }
                tracing::info!("<UID:{uid}>LobbyServer:collabo serial failed!!!!");
                Self::reply(ctx, av, send::sc_error_no(ERROR_EVENT_SERIAL_CODE));
                self.serial_failed(true, uid, error_count).await?;
            }
            Request::CsClampsAppearCheck => {
                if av.clamps_appear() {
                    Self::reply(ctx, av, send::sc_clamps_appear());
                }
            }
            Request::CsClampsClick => {
                tracing::info!("<UID:{uid}>LobbyServer: [cs_clamps_click]");
                let msg = av.clamps_click().await?;
                if msg != "ERROR" {
                    tracing::info!("<UID:{uid}>LobbyServer: [cs_clamps_click] {msg}");
                }
                Self::reply(ctx, av, send::sc_clamps_click_success(msg));
            }
            Request::CsGetNoticeSelectableItem { args } => {
                let args = text(&args);
                tracing::info!("<UID:{uid}>LobbyServer: [cs_get_notice_selectable_item] args:{args}");
                av.get_notice_selectable_item(&args).await?;
            }
            Request::CsNewProfoundInventoryCheck => {
                av.new_profound_inventory_check().await?;
                let n = av.get_profound_notice().await?;
                if !n.is_empty() {
                    Self::reply(ctx, av, send::sc_add_notice(n));
                }
            }
            Request::CsLobbyCharaDialogueStart => {
                tracing::info!("<UID:{uid}>LobbyServer: [cs_lobby_chara_dialogue_start]");
                // start_lobby_chara_script returns nil without a scenario.
                let Some(c) = av.start_lobby_chara_script().await? else {
                    anyhow::bail!("undefined method `first' for nil:NilClass")
                };
                Self::lobby_chara_command(ctx, av, uid, c).await?;
            }
            Request::CsLobbyCharaDialogueUpdate => {
                tracing::info!("<UID:{uid}>LobbyServer: [cs_lobby_chara_dialogue_update]");
                let c = av.run_lobby_chara_script()?;
                Self::lobby_chara_command(ctx, av, uid, c).await?;
            }
            Request::CsLobbyCharaSelectPanel { index } => {
                tracing::info!("<UID:{uid}>LobbyServer: [cs_lobby_chara_select_panel] set i:{index}");
                if let Cmd::Stop(labels) = av.run_lobby_chara_script()? {
                    let Some(labels) = labels else { anyhow::bail!("undefined method `[]' for nil:NilClass") };
                    if last_nil {
                        anyhow::bail!("no implicit conversion from nil to integer");
                    }
                    // c[1][i]
                    let at = if index < 0 { index as i64 + labels.len() as i64 } else { index as i64 };
                    let jump = usize::try_from(at).ok().and_then(|a| labels.get(a)).map_or(String::new(), |l| l.to_s());
                    Self::lobby_chara_command(ctx, av, uid, Cmd::Jump(jump)).await?;
                }
            }
            other => tracing::warn!("<UID:{uid}>LobbyServer: [{}] not ported yet", other.name()),
        }
        Ok(())
    }
}

/// `CharaCard[id]`.
async fn card_exists(pool: &SqlitePool, id: i64) -> anyhow::Result<bool> {
    Ok(crate::db::model_cache::lookup(pool, &crate::db::model_cache::CHARA_CARD, id).await?.is_some())
}
