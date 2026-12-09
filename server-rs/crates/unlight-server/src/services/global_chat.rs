//! Port of `protocol/globalchatserver.rb` + `controller/global_chat_controller.rb`
//! (`GlobalChatServer`, port 12020).
//!
//! Clients register raid help requests (`cs_add_help_list(key, hash)`, the
//! key being the owner's player id). Every `RAID_HELP_SEND_TIME` seconds the
//! first request is sent to a slice of the online players
//! (`sending_help_list`); the next tick drops it and moves on to the next one.
//!
//! The help payloads live in the cache as in the original
//! (`global_chat_help_list:#{key}`, ten days).
//! `PRF_AUTO_CREATE_EVENT_FLAG` is false in the shipped locale, so the
//! automatic vortex timers (`auto_create_prf`, `auto_prf_send_help`) never
//! start; they are ported behind the same constant.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use sqlx::SqlitePool;
use unlight_protocol::global_chat::{send, Request};
use unlight_protocol::Inbound;

use crate::db::live_avatar::LiveAvatar;
use crate::db::player::Player;
use crate::db::profound::{Profound, ProfoundInventory, PRF_ST_FINISH, PRF_ST_VANISH, PRF_TYPE_MMO_EVENT, PRF_TYPE_NORMAL};
use crate::db::social::TYPE_BLOCK;
use crate::net::{ConnCtx, Service};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};

const HELP_CACHE_TTL: i64 = 60 * 60 * 24 * 10;
const HELP_SEND_SET_CNT_MAX: i64 = 1000;
const HELP_SEND_SET_CNT_MIN: i64 = 100;
const HELP_SEND_SET_FRACTION_POW: i64 = 10;
/// `RAID_HELP_SEND_TIME`.
pub const RAID_HELP_SEND_TIME: Duration = Duration::from_secs(10);
/// `PRF_AUTO_CREATE_EVENT_FLAG` (locale constants): the automatic vortexes are off.
const PRF_AUTO_CREATE_EVENT_FLAG: bool = false;
/// `PRF_AUTO_PRF_WDAY`: `Time#wday` (0 is Sunday).
const PRF_AUTO_PRF_WDAY: [u32; 3] = [0, 3, 6];
const PRF_AUTO_PRF_MAX: i64 = 10;
const PRF_AUTO_CREATE_INTERVAL: Duration = Duration::from_secs(60 * 180);
const PRF_AUTO_HELP_INTERVAL: Duration = Duration::from_secs(60 * 3);
const RAID_EVENT_AUTO_CREATE_GROUP_ID: i64 = 9999;

#[derive(Debug)]
pub enum Control {
    /// The player logged in again elsewhere: drop this connection.
    PushOut(crate::net::Ack),
    KeepAlive,
    /// `sending_help(key, name, help)`.
    SendHelp { key: String, name: String, help: String },
}

/// The connection's `@player` (id, server_type), as read live from
/// `@@recipient_list` entries at send time.
type LivePlayer = Arc<Mutex<Option<(i64, Option<i64>)>>>;

struct Recipient {
    /// The `@@recipient_list` key.
    player_id: i64,
    /// `recipient.player`; a nil server type compares equal to a nil one only.
    player: LivePlayer,
    tx: crate::net::ControlTx<Control>,
}

/// The controller's class variables.
#[derive(Default)]
struct HelpState {
    /// `@@recipient_list`, in insertion order like a Ruby hash.
    recipients: Vec<Recipient>,
    /// `@@help_key_list`
    help_keys: Vec<String>,
    /// `@@sending_key_list`
    sending_keys: Vec<i64>,
    /// `@@sending_idx`
    sending_idx: usize,
    /// `@@sending_set_cnt`
    sending_set_cnt: i64,
}

fn help_key(key: &str) -> String {
    format!("global_chat_help_list:{key}")
}

/// `get_help_cache(key)`.
async fn get_help(pool: &SqlitePool, key: &str) -> anyhow::Result<Option<String>> {
    Ok(crate::db::cache::get(pool, &help_key(key)).await?.and_then(|v| v.as_str().map(String::from)))
}

/// `set_help_cache(key, data)`.
async fn set_help(pool: &SqlitePool, key: &str, data: &str) -> anyhow::Result<()> {
    // the command's String argument: a slice of the received data (ASCII-8BIT)
    let v = crate::db::rmarshal::RVal::Str(unlight_protocol::rawstr::decode(data.as_bytes()).into_owned(), crate::db::rmarshal::Enc::Binary);
    crate::db::cache::set_r(pool, &help_key(key), &v, HELP_CACHE_TTL, None).await
}

impl HelpState {

    fn set_recipient(&mut self, r: Recipient) {
        match self.recipients.iter_mut().find(|x| x.player_id == r.player_id) {
            Some(x) => *x = r,
            None => self.recipients.push(r),
        }
    }

    fn delete_recipient(&mut self, player_id: i64) {
        self.recipients.retain(|r| r.player_id != player_id);
    }
}

pub struct GlobalChatServer {
    pool: SqlitePool,
    keys: ClientKeys,
    online: OnlineList<Control>,
    state: Mutex<HelpState>,
    /// The original runs these steps one at a time on its event loop.
    gate: tokio::sync::Mutex<()>,
}

#[derive(Default)]
pub struct GlobalChatConn {
    session: Session,
    player: LivePlayer,
}

impl GlobalChatServer {
    pub fn new(pool: SqlitePool, keys: ClientKeys) -> Arc<Self> {
        Arc::new(Self { pool, keys, online: OnlineList::default(), state: Mutex::default(), gate: tokio::sync::Mutex::new(()) })
    }

    pub fn spawn_timers(self: &Arc<Self>) {
        if PRF_AUTO_CREATE_EVENT_FLAG {
            // Both timers log under the name of the DB check, as the original does.
            let me = Arc::downgrade(self);
            tokio::spawn(async move {
                // EM::PeriodicTimer: the next run is `interval` after this one ends.
                let period = PRF_AUTO_CREATE_INTERVAL;
                let timer = crate::net::Timer::new();
                loop {
                    timer.sleep(period).await;
                    let Some(s) = me.upgrade() else { break };
                    // A timer callback runs on the reactor like any other.
                    let _reactor = crate::net::timer_reactor(&timer).await;
                    if let Err(e) = s.auto_create_prf().await {
                        tracing::error!("GlobalChatServer: [check_db_connection:] fatal error {e}");
                    }
                }
            });
            let me = Arc::downgrade(self);
            tokio::spawn(async move {
                // EM::PeriodicTimer: the next run is `interval` after this one ends.
                let period = PRF_AUTO_HELP_INTERVAL;
                let timer = crate::net::Timer::new();
                loop {
                    timer.sleep(period).await;
                    let Some(s) = me.upgrade() else { break };
                    // A timer callback runs on the reactor like any other.
                    let _reactor = crate::net::timer_reactor(&timer).await;
                    if let Err(e) = s.auto_prf_send_help().await {
                        tracing::error!("GlobalChatServer: [check_db_connection:] fatal error {e}");
                    }
                }
            });
        }
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            // EM::PeriodicTimer: the next run is `interval` after this one ends.
            let period = RAID_HELP_SEND_TIME;
            let timer = crate::net::Timer::new();
            loop {
                timer.sleep(period).await;
                let Some(s) = me.upgrade() else { break };
                // A timer callback runs on the reactor like any other.
                let _reactor = crate::net::timer_reactor(&timer).await;
                if let Err(e) = s.sending_help_list().await {
                    tracing::error!("GlobalChatServer: [sending_help_list:] fatal error {e}");
                }
            }
        });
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
                tracing::info!("GlobalChatServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// `owner.current_avatar`: the player's first avatar. Without one the
    /// original goes on with an unsaved `Avatar.new` (no id).
    async fn prf_owner_avatar(&self, owner: &Player) -> anyhow::Result<Option<LiveAvatar>> {
        let aid: Option<i64> =
            sqlx::query_scalar("SELECT id FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1").bind(owner.id).fetch_optional(&self.pool).await?;
        let Some(aid) = aid else { return Ok(None) };
        let mut a = LiveAvatar::load(&self.pool, aid).await?.ok_or_else(|| anyhow::anyhow!("undefined method `get_prf_inv_num' for nil:NilClass"))?;
        a.ach.no_event = true;
        Ok(Some(a))
    }

    /// `GlobalChatController::auto_create_prf`.
    async fn auto_create_prf(&self) -> anyhow::Result<()> {
        use chrono::Datelike;
        let pool = &self.pool;
        if !PRF_AUTO_PRF_WDAY.contains(&crate::time::now().weekday().num_days_from_sunday()) {
            return Ok(());
        }
        let owner = Player::get_prf_owner_player(pool).await?;
        let mut avatar = self.prf_owner_avatar(&owner).await?;
        let aid = avatar.as_ref().map(|a| a.id());
        let num = match avatar.as_mut() {
            Some(a) => a.get_prf_inv_num().await?,
            None => 0,
        };
        if num < PRF_AUTO_PRF_MAX {
            // The first call is short of one argument: 10 becomes the server
            // type and the vortex type the power, with the normal type.
            Profound::get_new_profound(pool, aid, false, RAID_EVENT_AUTO_CREATE_GROUP_ID, Some(10), PRF_TYPE_MMO_EVENT, PRF_TYPE_NORMAL).await?;
            let mut pr =
                Profound::get_new_profound(pool, aid, false, RAID_EVENT_AUTO_CREATE_GROUP_ID, owner.server_type, 10, PRF_TYPE_MMO_EVENT)
                    .await?
                    .ok_or_else(|| anyhow::anyhow!("undefined method `p_data' for nil:NilClass"))?;
            let start_score = pr
                .p_data(pool)
                .await?
                .ok_or_else(|| anyhow::anyhow!("undefined method `finder_start_point' for nil:NilClass"))?
                .finder_start_point;
            ProfoundInventory::get_new_profound_inventory(pool, aid, pr.id, true, start_score).await?;
            tracing::info!("GlobalChatController: [auto_create_prf] create auto profound hash:{}", pr.profound_hash.as_deref().unwrap_or(""));
        }
        Ok(())
    }

    /// `GlobalChatController::auto_prf_send_help`.
    async fn auto_prf_send_help(&self) -> anyhow::Result<()> {
        let pool = &self.pool;
        let owner = Player::get_prf_owner_player(pool).await?;
        let Some(mut avatar) = self.prf_owner_avatar(&owner).await? else { return Ok(()) };
        for mut pi in ProfoundInventory::get_avatar_battle_list(pool, avatar.id()).await? {
            let is_vanish = avatar.is_vanished_profound(&mut pi, 0).await?;
            let Some(p) = pi.profound(pool).await? else { continue };
            if p.state != Some(PRF_ST_FINISH) && p.state != Some(PRF_ST_VANISH) && !is_vanish {
                let key = owner.id.to_string();
                let hash = p.profound_hash.clone();
                let _g = self.gate.lock().await;
                let added = if self.state.lock().unwrap().help_keys.contains(&key) {
                    false
                } else {
                    // set_help_cache(key, data) if key&&data
                    if let Some(h) = hash {
                        set_help(pool, &key, &h).await?;
                    }
                    self.state.lock().unwrap().help_keys.push(key);
                    true
                };
                if added {
                    // The log line reads a local that does not exist there.
                    anyhow::bail!("undefined local variable or method `pr' for Unlight::GlobalChatController:Class");
                }
            }
        }
        Ok(())
    }

    /// `add_help_list(key, help)`.
    pub async fn add_help_list(&self, key: &str, help: &str) -> anyhow::Result<bool> {
        let _g = self.gate.lock().await;
        if self.state.lock().unwrap().help_keys.iter().any(|k| k == key) {
            return Ok(false);
        }
        set_help(&self.pool, key, help).await?;
        self.state.lock().unwrap().help_keys.push(key.to_string());
        Ok(true)
    }

    /// `GlobalChatController.sending_init`: drop the request sent last time
    /// and choose who receives the next one.
    async fn sending_init(&self) -> anyhow::Result<(Option<String>, Option<String>)> {
        let (key, help) = {
            let _g = self.gate.lock().await;
            let pop = {
                let mut st = self.state.lock().unwrap();
                if st.sending_keys.is_empty() {
                    None
                } else {
                    // `@@help_key_list.shift` (nil when empty: the cache calls are skipped).
                    Some((!st.help_keys.is_empty()).then(|| st.help_keys.remove(0)))
                }
            };
            if let Some(pop) = pop {
                if let Some(pop) = pop {
                    let del = get_help(&self.pool, &pop).await?;
                    crate::db::cache::delete(&self.pool, &help_key(&pop)).await?;
                    tracing::info!("GlobalChatController: [sending_init] help cache delete!! key:{pop} help:{del:?}");
                }
                self.state.lock().unwrap().sending_keys.clear();
            }
            let key = self.state.lock().unwrap().help_keys.first().cloned();
            let help = match &key {
                Some(k) => get_help(&self.pool, k).await?,
                None => None,
            };
            (key, help)
        };
        if let (Some(_), Some(h)) = (&key, &help) {
            let limit = match Profound::find_by_hash(&self.pool, h).await? {
                Some(p) => match p.member_limit(&self.pool).await? {
                    Some(Some(l)) => l,
                    // member_limit / HELP_SEND_SET_FRACTION_POW on nil.
                    Some(None) => anyhow::bail!("undefined method `/' for nil:NilClass"),
                    None => HELP_SEND_SET_CNT_MIN,
                },
                None => HELP_SEND_SET_CNT_MIN,
            };
            let mut st = self.state.lock().unwrap();
            st.sending_set_cnt = (limit / HELP_SEND_SET_FRACTION_POW).clamp(HELP_SEND_SET_CNT_MIN, HELP_SEND_SET_CNT_MAX);
            let cnt = st.sending_set_cnt as usize;
            let candidates: Vec<i64> = st.recipients.iter().map(|r| r.player_id).collect();
            if candidates.len() < cnt {
                st.sending_keys = candidates;
            } else {
                let slice = |from: usize| -> Vec<i64> {
                    if from > candidates.len() {
                        Vec::new()
                    } else {
                        candidates[from..(from + cnt).min(candidates.len())].to_vec()
                    }
                };
                // Array#slice(start, len) is nil past the end: `nil.size` raises.
                if st.sending_idx > candidates.len() {
                    st.sending_keys = Vec::new();
                    anyhow::bail!("undefined method `size' for nil:NilClass");
                }
                st.sending_keys = slice(st.sending_idx);
                if st.sending_keys.len() < cnt {
                    st.sending_idx = 0;
                    let more = slice(0);
                    st.sending_keys.extend(more);
                }
            }
            tracing::info!(
                "GlobalChatController: [sending_init] send data init!! list_num:{} idx:{} set_cnt:{}",
                st.sending_keys.len(),
                st.sending_idx,
                st.sending_set_cnt
            );
        }
        Ok((key, help))
    }

    /// `GlobalChatController.sending_help_list` (every `RAID_HELP_SEND_TIME`).
    pub async fn sending_help_list(&self) -> anyhow::Result<()> {
        if self.state.lock().unwrap().help_keys.is_empty() {
            return Ok(());
        }
        let (Some(key), Some(help)) = self.sending_init().await? else { return Ok(()) };
        if self.state.lock().unwrap().recipients.is_empty() {
            return Ok(());
        }
        // A missing vortex raises NoMethodError in the original; the tick ends.
        let Some(mut prf) = Profound::find_by_hash(&self.pool, &help).await? else {
            anyhow::bail!("no profound for hash {help}")
        };
        if prf.is_finished(&self.pool).await? || prf.is_vanished(&self.pool, 0).await? {
            return Ok(());
        }
        let owner_id = ruby_to_i(&key);
        let owner: Option<(Option<i64>, Option<String>)> =
            sqlx::query_as("SELECT server_type, name FROM players WHERE id = ?").bind(owner_id).fetch_optional(&self.pool).await?;
        let Some((owner_st, player_name)) = owner else { return Ok(()) };
        let name: Option<(crate::db::RawText,)> =
            sqlx::query_as("SELECT name FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
                .bind(owner_id)
                .fetch_optional(&self.pool)
                .await?;
        // `current_avatar` of a player without avatars is Avatar.new(:name => player.name).
        let name = match name {
            Some((n,)) => n.0,
            None => player_name,
        };
        let Some(name) = name else { anyhow::bail!("undefined method `force_encoding' for nil:NilClass") };
        // The recipients in `@@sending_key_list` order, read before the loop's queries.
        enum Step {
            Nil,
            Send(i64, Option<i64>, crate::net::ControlTx<Control>),
        }
        let steps: Vec<Step> = {
            let st = self.state.lock().unwrap();
            let mut v = Vec::new();
            for k in st.sending_keys.clone() {
                let Some(r) = st.recipients.iter().find(|r| r.player_id == k) else { continue };
                // A connection that re-negotiated to a missing uid has a nil @player.
                match *r.player.lock().unwrap() {
                    None => {
                        v.push(Step::Nil);
                        break;
                    }
                    Some((pid, server_type)) => v.push(Step::Send(pid, server_type, r.tx.clone())),
                }
            }
            v
        };
        let mut cnt = 0;
        tracing::info!("GlobalChatController: [sending_help_list] help sending!! key:{key} help:{help}");
        for step in steps {
            let (pid, server_type, tx) = match step {
                Step::Nil => anyhow::bail!("undefined method `server_type' for nil:NilClass"),
                Step::Send(p, s, t) => (p, s, t),
            };
            if server_type != owner_st {
                continue;
            }
            // FriendLink::is_blocked(owner, recipient): one query per recipient.
            let blocked: Vec<(Option<i64>, Option<i64>)> = sqlx::query_as(
                "SELECT relating_player_id, related_player_id FROM friend_links \
                 WHERE (relating_player_id = ? OR related_player_id = ?) AND friend_type = ? AND server_type IS ?",
            )
            .bind(owner_id)
            .bind(owner_id)
            .bind(TYPE_BLOCK)
            .bind(owner_st)
            .fetch_all(&self.pool)
            .await?;
            let is_blocked = blocked.iter().any(|(a, b)| *a == Some(pid) || *b == Some(pid));
            if !is_blocked && pid != owner_id {
                let _ = tx.send(Control::SendHelp { key: key.clone(), name: name.clone(), help: help.clone() });
            }
            cnt += 1;
        }
        let mut st = self.state.lock().unwrap();
        tracing::info!("GlobalChatController: [sending_help_list] help sending!! had sent num:{cnt}");
        let keys: Vec<i64> = st.recipients.iter().map(|r| r.player_id).collect();
        // recipient_keys.index(last) + 1: nil + 1 raises when the last
        // recipient logged out meanwhile; the index then stays as it was.
        let Some(i) = st.sending_keys.last().and_then(|l| keys.iter().position(|k| k == l)) else {
            anyhow::bail!("undefined method `+' for nil:NilClass");
        };
        st.sending_idx = i + 1;
        if st.sending_idx >= keys.len() {
            st.sending_idx = 0;
        }
        Ok(())
    }

    fn do_login(&self, conn: &GlobalChatConn, ctx: &ConnCtx<Control>) {
        if let Some(p) = &conn.session.player {
            self.state.lock().unwrap().set_recipient(Recipient {
                player_id: p.id,
                player: conn.player.clone(),
                tx: ctx.control_sender(),
            });
        }
    }

    fn do_logout(&self, conn: &GlobalChatConn) {
        if let Some(p) = &conn.session.player {
            self.state.lock().unwrap().delete_recipient(p.id);
        }
    }
}

/// Ruby `String#to_i`.
fn ruby_to_i(s: &str) -> i64 {
    crate::db::achievement::ruby_to_i(s)
}

impl Service for GlobalChatServer {
    type Conn = GlobalChatConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
        // The recipient list holds this connection: its `player` is nil now too.
        *conn.player.lock().unwrap() = None;
    }

    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn name(&self) -> &'static str {
        "GlobalChatServer"
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> GlobalChatConn {
        GlobalChatConn::default()
    }

    async fn handle(&self, conn: &mut GlobalChatConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        // A nil uid (`unpack` past the end) finds no player, as 0 does.
        match Request::decode_nils(cmd.cmd, &cmd.body)?.0 {
            Request::Negotiation { uid } => {
                let r = conn.session.negotiation(&self.pool, ctx, uid).await;
                *conn.player.lock().unwrap() = conn.session.player.as_ref().map(|p| (p.id, p.server_type));
                if let Some(sign) = r? {
                    ctx.send(send::nego_cert(sign, "are you ok"));
                }
            }
            Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                LoginStep::Accepted { previous } => {
                    let id = conn.session.player.as_ref().unwrap().id;
                    if let Some((_, is_self)) = previous {
                        tracing::info!("<UID:{id}>GlobalChatServer: [login push out] pushed out");
                        // pushout: online_list[id].logout, then @@recipient_list.delete(id).
                        if is_self {
                            self.logout(conn, ctx).await;
                            return Ok(());
                        }
                        // The old connection's `logout` acts on its own @player.
                        if let Some((_, tx)) = self.online.get(id) {
                            let (ack, done) = crate::net::ack_pair();
                            let _ = tx.send(Control::PushOut(ack));
                            done.await;
                        }
                        self.state.lock().unwrap().delete_recipient(id);
                    }
                    self.online.regist(ctx, id);
                    ctx.send(send::login_cert(&self.keys.constdata_encryptkey, &self.keys.imagefile_hashkey));
                    self.do_login(conn, ctx);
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
                tracing::info!("<UID:{uid}> GlobalChatServer : KeepAlive!");
            }
            Request::CsAddHelpList { key, help } => {
                let (key, help) = (crate::db::player::text(&key), crate::db::player::text(&help));
                if self.add_help_list(&key, &help).await? {
                    tracing::info!("GlobalChatController: [cs_add_help_list] add help success! key:{key} help:{help}");
                } else {
                    tracing::info!("GlobalChatController:: [cs_add_help_list] add help failed... key:{key} help:{help}");
                }
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut GlobalChatConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut(_ack) => self.logout(conn, ctx).await,
            Control::KeepAlive => ctx.send(send::sc_keep_alive()),
            Control::SendHelp { key, name, help } => ctx.send(send::sc_send_help(key, name, help)),
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut GlobalChatConn, ctx: &mut ConnCtx<Control>) {
        if let Some(p) = &conn.session.player {
            let id = p.id;
            self.online.delete(ctx, Some(id));
            self.do_logout(conn);
            tracing::info!("<UID:{id}>GlobalChatServer: [LogOut] {}", ctx.ip);
            conn.session.player = None;
        }
        ctx.close();
    }

    async fn unbind(&self, conn: &mut GlobalChatConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            // The unbind log line reads @player after logout cleared it, so it never prints.
            self.logout(conn, ctx).await;
        }
    }
}
