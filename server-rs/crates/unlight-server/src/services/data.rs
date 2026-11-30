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
    PushOut,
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
}

fn join(v: &[u32]) -> String {
    v.iter().map(u32::to_string).collect::<Vec<_>>().join(",")
}

impl DataServer {
    pub fn new(pool: SqlitePool, keys: ClientKeys) -> Arc<Self> {
        Arc::new(Self { pool, keys, online: OnlineList::default() })
    }

    pub fn spawn_timers(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(std::time::Duration::from_secs(60));
            tick.tick().await;
            loop {
                tick.tick().await;
                let Some(s) = me.upgrade() else { break };
                for tx in s.online.due_this_minute() {
                    let _ = tx.send(Control::KeepAlive);
                }
                tracing::info!("DataServer: [Login Num] {}", s.online.len());
            }
        });
    }

    /// `do_login`.
    async fn do_login(&self, conn: &mut DataConn, ctx: &mut ConnCtx<Control>) -> anyhow::Result<()> {
        let dialogue = model::data_version(&self.pool, "dialogues").await?;
        let story = model::data_version(&self.pool, "chara_card_stories").await?;
        ctx.send(send::sc_data_version_info(0, 0, 0, dialogue, story, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));
        let player_id = conn.session.player.as_ref().map(|p| p.id).unwrap_or_default();
        match model::Avatar::first_of_player(&self.pool, player_id).await? {
            Some(avatar) => {
                if let Some(mut st) = AvatarState::load(&self.pool, avatar.id).await? {
                    st.deck_clean_up_all(&self.pool).await?;
                    st.quest_all_out(&self.pool).await?;
                    // set_one_day_sale_start_check: ONE_DAY_SALE_FLAG is false in the shipped locale.
                    let mut ach = Achievements::new(&self.pool, avatar.id).await?;
                    if ach.get_apology_items().await? {
                        // write_notice refreshed the avatar: its associations are read again.
                        st = AvatarState::load(&self.pool, avatar.id).await?.unwrap_or(st);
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
                    ctx.send(info.encode());
                    let [a, b, c, d, e] = ach.info_set().await?;
                    ctx.send(send::sc_achievement_info(a, b, c, d, e));
                }
                conn.avatar = Some(avatar);
            }
            None => {
                tracing::info!("<UID:{player_id}>DataServer: [regist start]");
                ctx.send(send::sc_regist_info(join(REGIST_PARTS), join(REGIST_CARDS)));
            }
        }
        Ok(())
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
            });
        }
    }

    /// `do_logout`.
    fn do_logout(&self, conn: &mut DataConn, ctx: &ConnCtx<Control>) {
        conn.avatar = None;
        self.online.delete(ctx, conn.session.player.as_ref().map(|p| p.id));
    }
}

impl Service for DataServer {
    type Conn = DataConn;
    type Control = Control;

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
        match Request::decode(cmd.cmd, &cmd.body)? {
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
                            let _ = tx.send(Control::PushOut);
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
            Request::Logout => self.logout(conn, ctx).await,
            Request::CsKeepAlive => {
                ctx.send(send::sc_keep_alive());
                tracing::info!("<UID:{uid}> DataServer : KeepAlive!");
            }
            Request::CsCreateAvatarSuccess => {
                tracing::info!("<UID:{uid}>DataServer: [cs_create_avatar_success] ");
                if let Some(p) = conn.session.player.as_mut() {
                    p.refresh(&self.pool).await?;
                    if let Some(a) = model::Avatar::first_of_player(&self.pool, p.id).await? {
                        conn.avatar = Some(a);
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
                    let found = model::Avatar::search_by_name_prefix(&self.pool, &name, p.server_type.unwrap_or(0)).await?;
                    let ret: Vec<String> = found
                        .into_iter()
                        .filter(|(player_id, _)| *player_id != p.id)
                        .flat_map(|(player_id, id)| [player_id.to_string(), id.to_string()])
                        .collect();
                    ctx.send(send::sc_result_avatars_list(ret.join(",")));
                }
            }
            other => {
                tracing::warn!("<UID:{uid}>DataServer: [{}] not ported yet", other.name());
            }
        }
        Ok(())
    }

    async fn control(&self, conn: &mut DataConn, ctx: &mut ConnCtx<Control>, msg: Control) -> anyhow::Result<()> {
        match msg {
            Control::PushOut => {
                ctx.close();
                conn.session.player = None;
            }
            Control::KeepAlive => ctx.send(send::sc_keep_alive()),
        }
        Ok(())
    }

    async fn logout(&self, conn: &mut DataConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            self.do_logout(conn, ctx);
            tracing::info!("<UID:{}>DataServer: [LogOut] {}", conn.session.uid, ctx.ip);
            conn.session.player = None;
        }
        ctx.close();
    }

    async fn unbind(&self, conn: &mut DataConn, ctx: &mut ConnCtx<Control>) {
        if conn.session.player.is_some() {
            self.logout(conn, ctx).await;
        } else {
            self.online.delete(ctx, None);
        }
        tracing::info!("DataServer: Connection unbind >> {}", ctx.ip);
    }
}
