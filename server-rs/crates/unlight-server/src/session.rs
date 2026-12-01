//! Negotiation and login shared by every service after Auth
//! (`ULServer#negotiation`, `#login`, `#logout`, `#regist_connection`).
//!
//! The client sends its player id; the server switches to the session key
//! that Auth stored, sends a random sign, and the client echoes it back.

use std::collections::HashMap;
use std::sync::Mutex;

use chrono::Timelike;
use rand::Rng;
use sqlx::SqlitePool;
use tokio::sync::mpsc;

use crate::db::player::Player;
use crate::net::ConnCtx;

/// Keys sent in `login_cert` (`script/constdata_keys.rb`).
#[derive(Debug, Clone, Default)]
pub struct ClientKeys {
    pub constdata_encryptkey: String,
    pub imagefile_hashkey: String,
}

impl ClientKeys {
    /// From `UNLIGHT_CONSTDATA_ENCRYPTKEY` / `UNLIGHT_IMAGEFILE_HASHKEY`.
    pub fn from_env() -> Self {
        Self {
            constdata_encryptkey: std::env::var("UNLIGHT_CONSTDATA_ENCRYPTKEY").unwrap_or_default(),
            imagefile_hashkey: std::env::var("UNLIGHT_IMAGEFILE_HASHKEY").unwrap_or_default(),
        }
    }
}

struct Registered<C> {
    conn_id: u64,
    tx: mpsc::UnboundedSender<C>,
}

/// `@@online_list` and `@@check_list` of one service.
pub struct OnlineList<C> {
    online: Mutex<HashMap<i64, Registered<C>>>,
    check: Mutex<HashMap<u64, (u32, mpsc::UnboundedSender<C>)>>,
}

impl<C> Default for OnlineList<C> {
    fn default() -> Self {
        Self { online: Mutex::new(HashMap::new()), check: Mutex::new(HashMap::new()) }
    }
}

impl<C> OnlineList<C> {
    pub fn len(&self) -> usize {
        self.online.lock().unwrap().len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Connection currently registered for `player_id`.
    pub fn get(&self, player_id: i64) -> Option<(u64, mpsc::UnboundedSender<C>)> {
        self.online.lock().unwrap().get(&player_id).map(|r| (r.conn_id, r.tx.clone()))
    }

    pub fn regist(&self, ctx: &ConnCtx<C>, player_id: i64) {
        let minute = chrono::Utc::now().minute();
        self.check.lock().unwrap().insert(ctx.id, (minute, ctx.control_sender()));
        self.online.lock().unwrap().insert(player_id, Registered { conn_id: ctx.id, tx: ctx.control_sender() });
    }

    pub fn delete(&self, ctx: &ConnCtx<C>, player_id: Option<i64>) {
        if let Some(id) = player_id {
            self.online.lock().unwrap().remove(&id);
        }
        self.check.lock().unwrap().remove(&ctx.id);
    }

    /// Forget the connection registered for `player_id` (another connection's
    /// `delete_connection` called from a pushout).
    pub fn delete_player(&self, player_id: i64) {
        if let Some(r) = self.online.lock().unwrap().remove(&player_id) {
            self.check.lock().unwrap().remove(&r.conn_id);
        }
    }

    /// Senders registered in the current minute (`check_connection`).
    /// Connections registered in one of `minutes` (`check_connection_sec`).
    pub fn due_in_minutes(&self, minutes: &[u32]) -> Vec<mpsc::UnboundedSender<C>> {
        self.check.lock().unwrap().values().filter(|(m, _)| minutes.contains(m)).map(|(_, tx)| tx.clone()).collect()
    }

    pub fn due_this_minute(&self) -> Vec<mpsc::UnboundedSender<C>> {
        let minute = chrono::Utc::now().minute();
        self.check.lock().unwrap().values().filter(|(m, _)| *m == minute).map(|(_, tx)| tx.clone()).collect()
    }
}

/// Per-connection negotiation state.
#[derive(Debug, Default)]
pub struct Session {
    pub player: Option<Player>,
    pub uid: i64,
    nego_crypt: Option<String>,
}

/// Outcome of `login`.
pub enum LoginStep {
    /// Sign matched: the caller pushes out `previous` if set, then registers,
    /// sends `login_cert` and runs its `do_login`.
    Accepted { previous: Option<(u64, bool)> },
    /// Sign mismatch: the caller sends `login_fail` and closes the connection.
    Rejected,
    /// Sign matched but no player was negotiated: nothing happens.
    Ignored,
}

impl Session {
    /// `negotiation(id)`. Returns the sign to send in `nego_cert`, or `None`
    /// when the connection was closed.
    pub async fn negotiation<C>(&mut self, pool: &SqlitePool, ctx: &mut ConnCtx<C>, id: u32) -> anyhow::Result<Option<String>> {
        let id = id as i64;
        let player = Player::find(pool, id).await?;
        match player {
            Some(p) if p.is_login() => {
                self.uid = id;
                let sign = rand::thread_rng().gen_range(0..10000).to_string();
                ctx.set_session_key(p.session_key.as_deref().unwrap_or(""));
                self.nego_crypt = Some(sign.clone());
                self.player = Some(p);
                Ok(Some(sign))
            }
            other => {
                tracing::error!("<UID:{id}> [negotiatin fail] :{}", other.as_ref().map_or(0, |p| p.id));
                self.player = other;
                ctx.close();
                Ok(None)
            }
        }
    }

    /// First half of `login(ok, crypted_sign)`.
    pub fn login<C>(&mut self, ctx: &ConnCtx<C>, online: &OnlineList<C>, crypted_sign: &[u8]) -> LoginStep {
        if self.nego_crypt.as_deref().map(str::as_bytes) != Some(crypted_sign) {
            tracing::error!("[login] fail. not sign confirm.");
            return LoginStep::Rejected;
        }
        let Some(p) = &self.player else { return LoginStep::Ignored };
        let previous = online.get(p.id).map(|(conn_id, _)| (conn_id, conn_id == ctx.id));
        LoginStep::Accepted { previous }
    }
}
