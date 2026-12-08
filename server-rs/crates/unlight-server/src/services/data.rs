//! Port of `protocol/dataserver.rb` + `controller/data_controller.rb`
//! (`DataServer`, port 12003).
//!
//! Ported so far: negotiation and login, the data version header, the
//! registration choices for players without an avatar, story text, player
//! lookup and avatar search, and for players with an avatar the avatar info,
//! apology rewards and achievement records sent at login.

use std::sync::Arc;

use sqlx::SqlitePool;
use unlight_protocol::data::{send, Request};
use unlight_protocol::Inbound;

use crate::db::achievement::{self, AchEvent, Achievements, CardList};
use crate::db::avatar::AvatarState;
use crate::db::live_avatar::{pk, pk_str, LiveAvatar};
use crate::db::live_avatar_profound::GetProfound;
use crate::db::social::{self, OtherAvatar};
use crate::db::cache;
use crate::db::ranking;
use crate::db::model;
use crate::db::player::{text, Player};
use crate::net::{ConnCtx, Service};
use crate::session::{ClientKeys, LoginStep, OnlineList, Session};

/// `REGIST_PARTS` / `REGIST_CARDS` (constants.rb).
pub const REGIST_PARTS: &[u32] = &[1, 2, 3, 5, 6, 7, 10, 11, 12, 15, 16, 17, 24, 25, 26, 27, 28, 29, 32, 33, 34, 37, 38, 39];
pub const REGIST_CARDS: &[u32] = &[1, 21, 31, 101, 111];

#[derive(Debug)]
pub enum Control {
    /// `DataController#pushout`: close the older connection of the same player.
    PushOut(crate::net::Ack),
    KeepAlive,
}

pub struct DataServer {
    pool: SqlitePool,
    keys: ClientKeys,
    online: OnlineList<Control>,
}

#[derive(Default)]
pub struct DataConn {
    session: Session,
    avatar: Option<model::Avatar>,
    /// `@avatar` came from `cs_create_avatar_success` (`@player.avatars[0]`
    /// after a refresh), an object whose events were never initialised.
    avatar_without_events: bool,
    /// `@avatar.point` and `quest_point` as loaded with `@avatar`; the Data
    /// server never refreshes it, so `get_rank` keeps these values.
    rank_points: (Option<i64>, Option<i64>),
    /// `@avatar` as the model object the profound commands use: its deck
    /// list and achievement inventories stay as the login left them.
    live: Option<LiveAvatar>,
}

async fn rank_points(pool: &SqlitePool, avatar_id: i64) -> sqlx::Result<(Option<i64>, Option<i64>)> {
    let row: Option<(Option<i64>, Option<i64>)> =
        sqlx::query_as("SELECT point, quest_point FROM avatars WHERE id = ?").bind(avatar_id).fetch_optional(pool).await?;
    Ok(row.unwrap_or((Some(0), Some(0))))
}

fn join(v: &[u32]) -> String {
    v.iter().map(u32::to_string).collect::<Vec<_>>().join(",")
}

impl DataServer {
    pub fn new(pool: SqlitePool, keys: ClientKeys) -> Arc<Self> {
        Arc::new(Self {
            pool,
            keys,
            online: OnlineList::default(),
        })
    }

    pub fn spawn_timers(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            // EM::PeriodicTimer: the next run is `interval` after this one ends.
            let period = std::time::Duration::from_secs(60);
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
                tracing::info!("DataServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// `do_login`.
    async fn do_login(&self, conn: &mut DataConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        let dialogue = model::cached_data_version(&self.pool, "dialogues", "DialogueVersion").await?;
        let story = model::cached_data_version(&self.pool, "chara_card_stories", "CharaCardStoryVersion").await?;
        ctx.send(send::sc_data_version_info(0, 0, 0, dialogue, story, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));
        let player_id = conn.session.player.as_ref().map(|p| p.id).unwrap_or_default();
        match model::Avatar::first_of_player(&self.pool, player_id).await? {
            Some(avatar) => {
                // `@avatar` is set before the rest of the login, which may raise.
                let avatar_id = avatar.id;
                conn.rank_points = rank_points(&self.pool, avatar_id).await?;
                conn.avatar = Some(avatar);
                conn.live = Self::live(&self.pool, avatar_id).await?;
                // regist_avatar_event (`@avatar.init`) comes after the clean-ups: a raise
                // in them leaves the avatar without events.
                conn.avatar_without_events = true;
                let st = AvatarState::load(&self.pool, avatar_id).await?;
                if st.is_none() {
                    conn.avatar_without_events = false;
                }
                if let Some(mut st) = st {
                    st.deck_clean_up_all(&self.pool).await?;
                    st.quest_all_out(&self.pool).await?;
                    conn.avatar_without_events = false;
                    // set_one_day_sale_start_check: ONE_DAY_SALE_FLAG is false in the shipped locale.
                    let mut ach = Achievements::new(&self.pool, avatar_id).await?;
                    ach.chain.server = crate::db::ev_chain::EvServer::Data;
                    // The listeners are registered: events fired before a raise went out.
                    let r: anyhow::Result<()> = async {
                    if ach.get_apology_items().await? {
                        // write_notice refreshed the avatar: its associations are read again.
                        st = AvatarState::load(&self.pool, avatar_id).await?.unwrap_or(st);
                        if let Some(lv) = conn.live.as_mut() {
                            lv.refresh().await?;
                        }
                    }
                    Self::send_achievement_events(ctx, &mut ach);
                    let info = st.info_set(&self.pool).await?;
                    // get_avatar_info_set checks the card records after building its reply.
                    let cards =
                        st.decks.iter().flat_map(|d| d.cards.iter().map(|c| c.chara_card_id.unwrap_or(0))).collect();
                    let ids = achievement::card_check_achievement_ids(None);
                    let list = CardList { is_update: false, list: cards };
                    ach.achievement_check(Some(ids), Some(list), 0, true, false).await?;
                    Self::send_achievement_events(ctx, &mut ach);
                    ctx.send(info.encode()?);
                    let [a, b, c, d, e] = ach.info_set().await?;
                    ctx.send(send::sc_achievement_info(a, b, c, d, e));
                    Ok(())
                    }
                    .await;
                    if r.is_err() {
                        Self::send_achievement_events(ctx, &mut ach);
                    }
                    r?;
                    // The object keeps the decks get_avatar_info_set loaded and
                    // the achievement_inventories get_achievement_info_set loaded.
                    if let Some(lv) = conn.live.as_mut() {
                        lv.decks().await?;
                        lv.ach = ach;
                    }
                }
            }
            None => {
                tracing::info!("<UID:{player_id}>DataServer: [regist start]");
                ctx.send(send::sc_regist_info(join(REGIST_PARTS), join(REGIST_CARDS)));
            }
        }
        Ok(())
    }

    /// `@avatar` with the four events this controller listens to.
    async fn live(pool: &SqlitePool, avatar_id: i64) -> anyhow::Result<Option<LiveAvatar>> {
        let mut av = LiveAvatar::load(pool, avatar_id).await?;
        if let Some(av) = av.as_mut() {
            av.ach.chain.server = crate::db::ev_chain::EvServer::Data;
        }
        Ok(av)
    }

    /// The four avatar events the Data controller listens to.
    fn send_achievement_events(ctx: &mut ConnCtx<Control>, ach: &mut Achievements) {
        for ev in ach.events.drain(..) {
            ctx.send(match ev {
                AchEvent::Clear([id, t, i, n, s]) => {
                    send::sc_achievement_clear(id as u32, t as u32, i as u32, n as u32, s as u32)
                }
                AchEvent::AddNew(id) => send::sc_add_new_achievement(id as u32),
                AchEvent::Delete(id) => send::sc_delete_achievement(id as u32),
                AchEvent::Update(l) => {
                    let [a, b, c, d, e] = l.strings();
                    send::sc_update_achievement_info(a, b, c, d, e)
                }
                _ => continue,
            });
        }
    }

    /// `cs_get_profound(hash)`.
    async fn get_profound(av: &mut LiveAvatar, ctx: &mut ConnCtx<Control>, uid: i64, hash: &str) -> anyhow::Result<()> {
        match av.get_profound_from_hash(hash).await? {
            GetProfound::Inventory(mut inv) => {
                tracing::info!("<UID:{uid}>DataServer: [cs_get_profound] success! inv_id:{}", inv.id);
                // Nobody listens to the vortex info here.
                av.send_prf_info(&mut inv, false).await?;
            }
            GetProfound::Error(e) => {
                tracing::info!("<UID:{uid}>DataServer: [cs_get_profound] e:{e}");
                Self::send_achievement_events(ctx, &mut av.ach);
                ctx.send(send::sc_error_no(e as u32));
            }
        }
        Ok(())
    }

    /// `do_logout`.
    fn do_logout(&self, conn: &mut DataConn, ctx: &ConnCtx<Control>) {
        conn.avatar = None;
        conn.live = None;
        self.online.delete(ctx, conn.session.player.as_ref().map(|p| p.id));
    }
}

impl Service for DataServer {
    type Conn = DataConn;
    type Control = Control;

    fn negotiation_nil(&self, conn: &mut Self::Conn) {
        conn.session.player = None;
    }

    fn exit_order(&self) -> Vec<u64> {
        self.online.exit_order()
    }

    fn name(&self) -> &'static str {
        "DataServer"
    }

    fn command_count(&self) -> usize {
        Request::COUNT
    }

    fn new_conn(&self) -> DataConn {
        DataConn::default()
    }

    async fn handle(&self, conn: &mut DataConn, ctx: &mut ConnCtx<Control>, cmd: Inbound) -> anyhow::Result<()> {
        let uid = conn.session.uid;
        // A nil last field (Ruby unpack of a short slice) runs only these
        // handlers the way the original does; elsewhere it raises first.
        let (req, nils) = Request::decode_nils(cmd.cmd, &cmd.body)?;
        let last_nil = nils != 0;
        if last_nil && !matches!(req, Request::Negotiation { .. } | Request::CsRequestFriendList { .. } | Request::CsRequestRankInfo { .. } | Request::CsRequestRankingList { .. }) {
            return Err(unlight_protocol::DecodeError::Truncated("nil field").into());
        }
        match req {
            Request::Negotiation { uid } => {
                if let Some(sign) = conn.session.negotiation(&self.pool, ctx, uid).await? {
                    ctx.send(send::nego_cert(sign, "are you ok"));
                }
            }
            Request::Login { crypted_sign, .. } => match conn.session.login(ctx, &self.online, &crypted_sign) {
                LoginStep::Accepted { previous } => {
                    if let Some((_, is_self)) = previous {
                        tracing::info!("<UID:{uid}>DataServer: [login push out] pushed out");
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
                    self.online.regist(ctx, id);
                    ctx.send(send::login_cert(&self.keys.constdata_encryptkey, &self.keys.imagefile_hashkey));
                    self.do_login(conn, ctx).await?;
                }
                LoginStep::Rejected => {
                    ctx.send(send::login_fail());
                    ctx.close();
                }
                LoginStep::Ignored => {}
            },
            // In a command, do_command rescues the exception and the connection stays.
            Request::Logout => self.leave(conn, ctx).await?,
            Request::CsKeepAlive => {
                ctx.send(send::sc_keep_alive());
                tracing::info!("<UID:{uid}> DataServer : KeepAlive!");
            }
            Request::CsCreateAvatarSuccess => {
                tracing::info!("<UID:{uid}>DataServer: [cs_create_avatar_success] ");
                if let Some(p) = conn.session.player.as_mut() {
                    p.refresh(&self.pool).await?;
                    if let Some(a) = model::Avatar::first_of_player(&self.pool, p.id).await? {
                        conn.rank_points = rank_points(&self.pool, a.id).await?;
                        conn.live = Self::live(&self.pool, a.id).await?;
                        conn.avatar = Some(a);
                        conn.avatar_without_events = true;
                    }
                }
            }
            Request::CsRequestStoryInfo { id, .. } => {
                tracing::info!("<UID:{uid}>DataServer: [cs_request_story_info] {id}");
                if let Some(s) = model::CharaCardStory::find(&self.pool, id as i64).await? {
                    let version = s.version();
                    ctx.send(send::sc_story_info(
                        id,
                        s.book_type.unwrap_or(0) as u32,
                        s.title.unwrap_or_default(),
                        s.content.unwrap_or_default(),
                        s.image.unwrap_or_default(),
                        s.age_no.unwrap_or_default(),
                        version,
                    ));
                }
            }
            Request::CsRequestFriendsInfo => {}
            Request::CsRequestOtherAvatarInfo { id } => {
                let id = id as i64;
                let key = format!("oa{id}");
                let a = match cache::get(&self.pool, &key).await?.as_ref().and_then(OtherAvatar::from_json) {
                    Some(a) => Some(a),
                    None => {
                        let a = social::other_avatar_info(&self.pool, id).await?;
                        if let Some(a) = &a {
                            cache::set(&self.pool, &key, &a.to_json(), 300).await?;
                        }
                        a
                    }
                };
                // Avatar[id] being nil raises in the original: nothing is sent.
                if let Some(a) = a {
                    let name = pk_str(a.name.as_deref())?;
                    let msg = send::sc_other_avatar_info(a.id as u32, name, pk(a.level)? as u32, &a.parts, pk(a.point)? as u32);
                    ctx.send(msg);
                    tracing::info!("<UID:{uid}>DataServer: [sc_other_avatar_info] {}", a.id);
                }
            }
            Request::CsRequestFriendList { r#type, offset, count } => {
                tracing::info!("<UID:{uid}>DataServer: [cs_request_friend_list] type:{type} offset:{offset} count:{count}");
                if let Some(p) = &conn.session.player {
                    let st = p.server_type;
                    let kind = r#type as i64;
                    if let Some(l) =
                        social::friend_list(&self.pool, p.id, st, kind, offset as i64, (!last_nil).then_some(count as i64)).await?
                    {
                        ctx.send(send::sc_friend_list(
                            l.ids,
                            l.avatar_ids,
                            l.status,
                            l.sns_ids,
                            r#type,
                            offset,
                            l.fl_num as u32,
                            l.bl_num as u32,
                            l.rq_num as u32,
                        ));
                    }
                }
            }
            Request::CsFriendInvite { uid: name } => {
                let name = text(&name);
                tracing::info!("<UID:{uid}>DataServer: [cs_friend_invite] {name}");
                if let Some(p) = &conn.session.player {
                    social::invite(&self.pool, p.id, &name).await?;
                }
            }
            Request::CsSendComebackFriend { uid: name } => {
                let name = text(&name);
                tracing::info!("<UID:{uid}>DataServer: [cs_friend_comeback] {name}");
                if let Some(p) = &conn.session.player {
                    social::comeback(&self.pool, p.id, &name).await?;
                }
            }
            Request::CsRequestChannelListInfo => {
                if let Some(a) = &conn.avatar {
                    let st = a.server_type;
                    let key = format!("channel_list_info_{}", st.map_or(String::new(), |s| s.to_string()));
                    let cached: Option<[String; 19]> = cache::get(&self.pool, &key).await?.and_then(|v| serde_json::from_value(v).ok());
                    let l = match cached {
                        Some(l) => l,
                        None => {
                            let l = social::channel_list_info(&self.pool, st).await?;
                            cache::set(&self.pool, &key, &serde_json::json!(l), 120).await?;
                            l
                        }
                    };
                    let [a, b, c, d, e, f, g, h, i, j, k, l2, m, n, o, p, q, r, s] = l;
                    ctx.send(send::sc_channel_list_info(a, b, c, d, e, f, g, h, i, j, k, l2, m, n, o, p, q, r, s));
                }
            }
            Request::CsRequestRankInfo { kind, server_type } => {
                if let Some(a) = &conn.avatar {
                    let (point, qp) = conn.rank_points;
                    // A nil server_type filters `server_type IS NULL`.
                    let st = if last_nil { ranking::NIL_SERVER_TYPE } else { server_type as i64 };
                    let d = ranking::rank_of(&self.pool, kind as i64, st, a.id, point, qp).await?;
                    if let Some(d) = d {
                        ctx.send(send::sc_update_rank(kind, d.rank as u32, d.point as u32));
                    }
                }
            }
            Request::CsRequestRankingList { kind, offset, count, server_type } => {
                let st_s = if last_nil { String::new() } else { server_type.to_string() };
                tracing::info!("<UID:{uid}>DataServer: [cs_request_ranking_list],{kind},{offset},{st_s},{count}");
                // A nil server_type (short packet) filters `server_type IS NULL`.
                let st = if last_nil { ranking::st_of(None) } else { server_type as i64 };
                let (st, from, to) = (st, offset as i64, offset as i64 + count as i64 - 1);
                let k = kind as i64;
                // RANK_TYPE_TV: only while `Time.now.utc < CHARA_VOTE_RANKING_HIDE_TIME` (Time.gm(2014, 4, 28)).
                if k == ranking::RANK_TYPE_TV {
                    let hide = chrono::NaiveDate::from_ymd_opt(2014, 4, 28).unwrap().and_hms_opt(0, 0, 0).unwrap();
                    if crate::time::now() < hide {
                        let ret = ranking::TOTAL_CHARA_VOTE.ranking_str(&self.pool, st, from, to, false).await?;
                        if ret.chars().count() > 1 {
                            ctx.send(send::sc_update_total_chara_vote_ranking_list(offset, ret));
                        }
                    }
                } else if (ranking::RANK_TYPE_WD..=ranking::RANK_TYPE_TE).contains(&k) {
                    let ret = ranking::ranking_str(&self.pool, k, st, from, to).await?;
                    if ret.chars().count() > 1 {
                        ctx.send(match k {
                            ranking::RANK_TYPE_TD => send::sc_update_total_duel_ranking_list(offset, ret),
                            ranking::RANK_TYPE_TQ => send::sc_update_total_quest_ranking_list(offset, ret),
                            ranking::RANK_TYPE_WD => send::sc_update_weekly_duel_ranking_list(offset, ret),
                            ranking::RANK_TYPE_WQ => send::sc_update_weekly_quest_ranking_list(offset, ret),
                            _ => send::sc_update_total_event_ranking_list(offset, ret),
                        });
                    }
                }
            }
            Request::CsCheckExistPlayer { uid: name } => {
                let name = text(&name);
                if let Some(p) = Player::find_by_name(&self.pool, &name).await? {
                    if let Some(a) = model::Avatar::first_of_player(&self.pool, p.id).await? {
                        ctx.send(send::sc_exist_player_info(&name, p.id as u32, a.id as u32));
                    }
                }
            }
            Request::CsFindAvatar { avatar_name } => {
                let name = text(&avatar_name);
                tracing::info!("<UID:{uid}>DataServer: [cs_find_avatar] {name}");
                if let Some(p) = &conn.session.player {
                    let found = model::Avatar::search_by_name_prefix(&self.pool, &name, p.server_type).await?;
                    let ret: Vec<String> = found
                        .into_iter()
                        .filter(|(player_id, _)| *player_id != p.id)
                        .flat_map(|(player_id, id)| [player_id.to_string(), id.to_string()])
                        .collect();
                    ctx.send(send::sc_result_avatars_list(ret.join(",")));
                }
            }
            Request::CsGetProfound { hash } => {
                let hash = text(&hash);
                tracing::info!("<UID:{uid}>DataServer: [cs_get_profound] hash:{hash}");
                if conn.avatar.is_some() {
                    let Some(av) = conn.live.as_mut() else { return Ok(()) };
                    let r = Self::get_profound(av, ctx, uid, &hash).await;
                    Self::send_achievement_events(ctx, &mut av.ach);
                    r?;
                }
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut DataConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut(_ack) => {
                ctx.close();
                conn.session.player = None;
            }
            Control::KeepAlive => ctx.send(send::sc_keep_alive()),
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut DataConn, ctx: &mut ConnCtx<Control>) {
        // From do_command's ErrorMAX branch an exception in do_logout leaves EM.run.
        if let Err(e) = self.leave(conn, ctx).await {
            crate::net::reactor_crash("DataServer", &format!("{e:#}"));
        }
    }

    async fn unbind(&self, conn: &mut DataConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() && conn.avatar_without_events {
            // DataServer#unbind rescues the same exception after delete_connection.
            self.online.delete(ctx, conn.session.player.as_ref().map(|p| p.id));
            tracing::info!("undefined method `clear' for nil:NilClass");
        } else if conn.session.player.is_some() {
            // `begin logout rescue => e puts e.message end`: an exception here is swallowed.
            if let Err(e) = self.leave(conn, ctx).await {
                tracing::info!("{e:#}");
            }
        }
        tracing::info!("DataServer: Connection unbind >> {}", ctx.ip);
    }
}

impl DataServer {
    /// `ULServer#logout`: an exception in do_logout skips `@player = nil`
    /// and `close_connection`.
    async fn leave(&self, conn: &mut DataConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        if conn.session.player.is_some() && conn.avatar_without_events {
            // delete_connection, then do_logout's `@avatar.remove_all_event_listener`
            // calls `clear` on handler lists that were never set.
            self.online.delete(ctx, conn.session.player.as_ref().map(|p| p.id));
            anyhow::bail!("undefined method `clear' for nil:NilClass");
        }
        if conn.session.player.is_some() {
            self.do_logout(conn, ctx);
            tracing::info!("<UID:{}>DataServer: [LogOut] {}", conn.session.uid, ctx.ip);
            conn.session.player = None;
        }
        ctx.close();
        Ok(())
    }
}
