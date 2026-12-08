//! Port of `protocol/chatserver.rb` + `controller/chat_controller.rb`
//! (`ChatServer`, port 12010): the lobby channel chat, the chat of a duel
//! and the chat of its audience.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use sqlx::SqlitePool;
use unlight_protocol::chat::{send, Request};
use unlight_protocol::Inbound;

use crate::db::profound::AvatarBrief;
use crate::net::{ConnCtx, Service};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};

/// `CHAT_CHANNEL_NAME`.
const CHAT_CHANNEL_NAME: [&str; 5] = ["A", "B", "C", "Duel", "Watch"];
const CHAT_CHANNEL_DUEL: usize = 3;
const CHAT_CHANNEL_WATCH: usize = 4;
/// `@@channel_list` has ten hashes.
const CHANNEL_NUM: usize = 10;

// locale_constants.rb_sb
const CHAT_START_DLG_1: &str = ":****** チャンネル";
const CHAT_START_DLG_2: &str = "にログイン";
const CHAT_START_DLG_3: &str = " [参加人数:";
const CHAT_START_DLG_4: &str = "] *****";

#[derive(Debug)]
pub enum Control {
    /// `pushout`: the player logged in again on another connection, which
    /// already ran this connection's `logout`.
    PushOut(crate::net::Ack),
    KeepAlive,
    /// A message another connection sends through this one.
    Send(Vec<u8>),
}

/// A connection as the lists hold it (`online_list[player_id]`).
#[derive(Clone)]
struct Peer {
    conn_id: u64,
    tx: crate::net::ControlTx<Control>,
}

/// A key of one `@@channel_list` hash: a player id, or (channel 4 only) the
/// room id String of an audience.
#[derive(Clone, PartialEq)]
enum Key {
    Player(i64),
    Room(Vec<u8>),
}

/// A value of one `@@channel_list` hash.
/// `online_list[@player.id]` is stored even when it is nil (`None`); every
/// send loop skips nil values (`if v`), but they count as members.
enum Member {
    Conn(Option<Peer>),
    /// `{ player_id => connection }` of one watched room.
    Room(Vec<(i64, Option<Peer>)>),
}

#[derive(Default)]
struct Lists {
    /// `@@online_list` in insertion order (`each_value`).
    online: Vec<(i64, Peer)>,
    /// `@@channel_list`, each hash in insertion order.
    channels: Vec<Vec<(Key, Member)>>,
    /// `@watch_room_id` of each connection (a pushout runs the other connection's `logout`).
    watch_room: HashMap<u64, Vec<u8>>,
}

fn hash_set<K: PartialEq, V>(h: &mut Vec<(K, V)>, k: K, v: V) {
    match h.iter_mut().find(|(x, _)| *x == k) {
        Some(e) => e.1 = v,
        None => h.push((k, v)),
    }
}

impl Lists {
    /// `audience_channel_out(room_id)` of the connection `conn_id`.
    fn audience_channel_out(&mut self, conn_id: u64, player: Option<i64>, room_id: Option<&[u8]>) {
        let Some(room_id) = room_id.filter(|r| !r.is_empty()) else { return };
        let key = Key::Room(room_id.to_vec());
        let ch = &mut self.channels[CHAT_CHANNEL_WATCH];
        if let Some(pos) = ch.iter().position(|(k, _)| *k == key) {
            if let Member::Room(room) = &mut ch[pos].1 {
                if let Some(pid) = player {
                    room.retain(|(p, _)| *p != pid);
                }
                if room.is_empty() {
                    ch.remove(pos);
                }
            }
            self.watch_room.remove(&conn_id);
        }
    }

    /// `channel_all_out` of the connection `conn_id`.
    fn channel_all_out(&mut self, conn_id: u64, player: Option<i64>) {
        for i in 0..self.channels.len() {
            if i != CHAT_CHANNEL_WATCH {
                // channel_out(i)
                if let Some(pid) = player {
                    self.channels[i].retain(|(k, _)| *k != Key::Player(pid));
                }
            } else if let Some(room) = self.watch_room.get(&conn_id).cloned() {
                self.audience_channel_out(conn_id, player, Some(&room));
            }
        }
    }
}

pub struct ChatServer {
    pool: SqlitePool,
    keys: ClientKeys,
    online: OnlineList<Control>,
    lists: Mutex<Lists>,
}

#[derive(Default)]
pub struct ChatConn {
    session: Session,
    /// `@avatar_name` (kept after a logout, as the instance variable is).
    avatar_name: Option<Vec<u8>>,
}

fn no_method(m: &str, on: &str) -> anyhow::Error {
    anyhow::anyhow!("undefined method `{m}' for {on}")
}

impl ChatServer {
    pub fn new(pool: SqlitePool, keys: ClientKeys) -> Arc<Self> {
        let lists = Lists { channels: (0..CHANNEL_NUM).map(|_| Vec::new()).collect(), ..Lists::default() };
        Arc::new(Self { pool, keys, online: OnlineList::default(), lists: Mutex::new(lists) })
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
                s.check_connection();
            }
        });
    }

    /// `ULServer.check_connection` (the caller holds the reactor).
    pub fn check_connection(&self) {
        for tx in self.online.due_this_minute() {
            // `s.sc_keep_alive` raising ends the firing (the timer's rescue)
            if tx.send_raises() {
                return;
            }
            let _ = tx.send(Control::KeepAlive);
        }
        tracing::info!("ChatServer: [Login Num] {}", self.online.len());
    }

    /// `v.sc_...(...)`: this connection answers directly, another one through its task.
    fn deliver(ctx: &mut ConnCtx<Control>, to: &Peer, payload: Vec<u8>) {
        if to.conn_id == ctx.id {
            ctx.send(payload);
        } else {
            let _ = to.tx.send(Control::Send(payload));
        }
    }

    fn me(ctx: &ConnCtx<Control>) -> Peer {
        Peer { conn_id: ctx.id, tx: ctx.control_sender() }
    }

    /// `"#{@avatar_name}:#{msg}"`.
    /// The client's msg bytes go out unchanged (`Writer::string` decodes the
    /// sent text, so they are encoded here first).
    fn line(name: &[u8], msg: &[u8]) -> Vec<u8> {
        let mut s = name.to_vec();
        s.push(b':');
        s.extend_from_slice(unlight_protocol::rawstr::encode(msg).as_bytes());
        s
    }

    /// `channel_in(id)`.
    fn channel_in(&self, conn: &ChatConn, ctx: &mut ConnCtx<Control>, id: u32) {
        let id = id as usize;
        let player = conn.session.player.as_ref().map(|p| p.id);
        let mut l = self.lists.lock().unwrap();
        if id < l.channels.len() {
            l.channel_all_out(ctx.id, player);
            if let Some(pid) = player {
                // online_list[@player.id]
                let peer = l.online.iter().find(|(p, _)| *p == pid).map(|(_, v)| v.clone());
                hash_set(&mut l.channels[id], Key::Player(pid), Member::Conn(peer));
            }
            if let Some(name) = &conn.avatar_name {
                if id < CHAT_CHANNEL_DUEL {
                    let mut s = name.clone();
                    s.extend_from_slice(CHAT_START_DLG_1.as_bytes());
                    s.extend_from_slice(CHAT_CHANNEL_NAME[id].as_bytes());
                    s.extend_from_slice(CHAT_START_DLG_2.as_bytes());
                    s.extend_from_slice(CHAT_START_DLG_3.as_bytes());
                    s.extend_from_slice(l.channels[id].len().to_string().as_bytes());
                    s.extend_from_slice(CHAT_START_DLG_4.as_bytes());
                    ctx.send(send::sc_send_channel_message(id as u32, s));
                }
            }
        }
    }

    /// `logout` of the connection `conn_id` up to `@player = nil`.
    fn drop_player(&self, conn_id: u64, player_id: i64) {
        let mut l = self.lists.lock().unwrap();
        // delete_connection
        l.online.retain(|(p, _)| *p != player_id);
        // do_logout
        l.channel_all_out(conn_id, Some(player_id));
    }
}

impl Service for ChatServer {
    type Conn = ChatConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }

    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn name(&self) -> &'static str {
        "ChatServer"
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> ChatConn {
        ChatConn::default()
    }

    async fn handle(&self, conn: &mut ChatConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        let pool = &self.pool;
        // Missing int fields are nil (`unpack` past the end); a nil id finds
        // nothing, as id 0 does.
        let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
        match req {
            Request::Negotiation { uid } => {
                if let Some(sign) = conn.session.negotiation(pool, ctx, uid).await? {
                    ctx.send(send::nego_cert(sign, "are you ok"));
                }
            }
            Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                LoginStep::Accepted { previous } => {
                    let id = conn.session.player.as_ref().unwrap().id;
                    if let Some((_, is_self)) = previous {
                        tracing::info!("<UID:{id}>ChatServer: [login push out] pushed out");
                        // pushout: online_list[@player.id].logout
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
                    }
                    self.online.regist(ctx, id);
                    hash_set(&mut self.lists.lock().unwrap().online, id, Self::me(ctx));
                    ctx.send(send::login_cert(&self.keys.constdata_encryptkey, &self.keys.imagefile_hashkey));
                    // do_login
                    let avatar = AvatarBrief::current_of(pool, id).await?.ok_or_else(|| no_method("name", "nil:NilClass"))?;
                    // `@avatar_name = name` happens before `force_encoding` raises on nil.
                    conn.avatar_name = avatar.name.map(|n| n.into_bytes());
                    if conn.avatar_name.is_none() {
                        return Err(no_method("force_encoding", "nil:NilClass"));
                    }
                    self.channel_in(conn, ctx, 0);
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
                tracing::info!("<UID:{uid}> ChatServer : KeepAlive!");
            }
            Request::CsMessage { msg } => {
                if let Some(name) = &conn.avatar_name {
                    tracing::info!(
                        "<UID:{uid}>ChatServer: [message get] {}, {}",
                        String::from_utf8_lossy(name),
                        String::from_utf8_lossy(&msg)
                    );
                    let peers: Vec<Peer> = self.lists.lock().unwrap().online.iter().map(|(_, v)| v.clone()).collect();
                    for v in peers {
                        Self::deliver(ctx, &v, send::sc_send_message(Self::line(name, &msg), 0));
                    }
                }
            }
            Request::CsMessageRoom { .. } => {
                // The command passes msg and room to `cs_message_room(msg)`.
                anyhow::bail!("wrong number of arguments (given 2, expected 1)");
            }
            Request::CsMessageChannel { msg, channel } => {
                if let Some(name) = &conn.avatar_name {
                    let shown = if nils & 2 != 0 { String::new() } else { channel.to_string() };
                    tracing::info!(
                        "<UID:{uid}>ChatServer: [channel message get] {} {} : {shown}",
                        String::from_utf8_lossy(name),
                        String::from_utf8_lossy(&msg)
                    );
                    // `channel_id < channel_list.size` with a nil channel.
                    if nils & 2 != 0 {
                        return Err(no_method("<", "nil:NilClass"));
                    }
                    // The room hashes of the audience channel are no connections.
                    let members: Vec<Option<Option<Peer>>> = {
                        let l = self.lists.lock().unwrap();
                        match l.channels.get(channel as usize) {
                            Some(ch) => ch
                                .iter()
                                .map(|(_, v)| match v {
                                    Member::Conn(p) => Some(p.clone()),
                                    Member::Room(_) => None,
                                })
                                .collect(),
                            None => Vec::new(),
                        }
                    };
                    for v in members {
                        let v = v.ok_or_else(|| no_method("sc_send_channel_message", "{}:Hash"))?;
                        if let Some(v) = v {
                            Self::deliver(ctx, &v, send::sc_send_channel_message(0, Self::line(name, &msg)));
                        }
                    }
                }
            }
            Request::CsMessageDuel { msg, room } => {
                if let Some(name) = &conn.avatar_name {
                    tracing::info!(
                        "<UID:{uid}>ChatServer: [duel message get] {} {}",
                        String::from_utf8_lossy(name),
                        String::from_utf8_lossy(&msg)
                    );
                    let (a, duel): (Option<Peer>, Vec<Peer>) = {
                        let l = self.lists.lock().unwrap();
                        (
                            l.online.iter().find(|(p, _)| *p == room as i64).map(|(_, v)| v.clone()),
                            l.channels[CHAT_CHANNEL_DUEL]
                                .iter()
                                .filter_map(|(_, v)| match v {
                                    Member::Conn(p) => p.clone(),
                                    Member::Room(_) => None,
                                })
                                .collect(),
                        )
                    };
                    if let (Some(a), Some(player)) = (a, conn.session.player.as_ref()) {
                        let pid = player.id as u32;
                        Self::deliver(ctx, &a, send::sc_send_duel_message(pid, Self::line(name, &msg)));
                        ctx.send(send::sc_send_duel_message(pid, Self::line(name, &msg)));
                        for v in duel {
                            Self::deliver(ctx, &v, send::sc_send_channel_message(0, Self::line(name, &msg)));
                        }
                    }
                }
            }
            Request::CsMessageAudience { msg } => {
                let room_id = self.lists.lock().unwrap().watch_room.get(&ctx.id).cloned();
                if let (Some(name), Some(room_id)) = (&conn.avatar_name, room_id) {
                    // The log line appends the room id (ASCII-8BIT from the packet) to a
                    // UTF-8 string: Ruby raises when both sides hold non-ASCII bytes.
                    let high = |b: &[u8]| b.iter().any(|c| *c >= 0x80);
                    if (high(name) || high(&msg)) && high(&room_id) {
                        anyhow::bail!("incompatible character encodings: UTF-8 and ASCII-8BIT");
                    }
                    tracing::info!(
                        "<UID:{uid}>ChatServer: [audience message get] {} {} : {}",
                        String::from_utf8_lossy(name),
                        String::from_utf8_lossy(&msg),
                        String::from_utf8_lossy(&room_id)
                    );
                    let peers: Option<Vec<Peer>> = {
                        let l = self.lists.lock().unwrap();
                        l.channels[CHAT_CHANNEL_WATCH].iter().find(|(k, _)| *k == Key::Room(room_id.clone())).and_then(
                            |(_, v)| match v {
                                Member::Room(r) => Some(r.iter().filter_map(|(_, p)| p.clone()).collect()),
                                Member::Conn(_) => None,
                            },
                        )
                    };
                    let peers = peers.ok_or_else(|| no_method("each_value", "nil:NilClass"))?;
                    for v in peers {
                        Self::deliver(ctx, &v, send::sc_send_audience_message(0, Self::line(name, &msg)));
                    }
                }
            }
            Request::CsChannelIn { channel } => {
                // `id < channel_list.size` with a nil id.
                if nils & 1 != 0 {
                    return Err(no_method("<", "nil:NilClass"));
                }
                self.channel_in(conn, ctx, channel)
            }
            Request::CsChannelOut { .. } => {
                // Leaves every channel.
                let player = conn.session.player.as_ref().map(|p| p.id);
                self.lists.lock().unwrap().channel_all_out(ctx.id, player);
            }
            Request::CsAudienceChannelIn { room_id } => {
                // audience_channel_in
                if !room_id.is_empty() {
                    if let Some(pid) = conn.session.player.as_ref().map(|p| p.id) {
                        let mut l = self.lists.lock().unwrap();
                        l.watch_room.insert(ctx.id, room_id.clone());
                        let peer = l.online.iter().find(|(p, _)| *p == pid).map(|(_, v)| v.clone());
                        let ch = &mut l.channels[CHAT_CHANNEL_WATCH];
                        let key = Key::Room(room_id);
                        if !ch.iter().any(|(k, _)| *k == key) {
                            ch.push((key.clone(), Member::Room(Vec::new())));
                        }
                        if let Some((_, Member::Room(room))) = ch.iter_mut().find(|(k, _)| *k == key) {
                            hash_set(room, pid, peer);
                        }
                    }
                }
            }
            Request::CsAudienceChannelOut => {
                let player = conn.session.player.as_ref().map(|p| p.id);
                let mut l = self.lists.lock().unwrap();
                let room = l.watch_room.get(&ctx.id).cloned();
                l.audience_channel_out(ctx.id, player, room.as_deref());
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut ChatConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut(_ack) => self.logout(conn, ctx).await,
            Control::KeepAlive => ctx.send(send::sc_keep_alive()),
            Control::Send(payload) => ctx.send(payload),
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut ChatConn, ctx: &mut ConnCtx<Control>) {
        if let Some(p) = conn.session.player.take() {
            self.online.delete(ctx, Some(p.id));
            self.drop_player(ctx.id, p.id);
            tracing::info!("<UID:{}>ChatServer: [LogOut] {}", p.id, ctx.ip);
        }
        ctx.close();
    }

    async fn unbind(&self, conn: &mut ChatConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            // The unbind log line reads @player after logout cleared it, so it never prints.
            self.logout(conn, ctx).await;
        }
        self.lists.lock().unwrap().watch_room.remove(&ctx.id);
    }
}
