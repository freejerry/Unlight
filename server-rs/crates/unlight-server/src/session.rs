//! Negotiation and login shared by every service after Auth
//! (`ULServer#negotiation`, `#login`, `#logout`, `#regist_connection`).
//!
//! The client sends its player id; the server switches to the session key
//! that Auth stored, sends a random sign, and the client echoes it back.

use std::collections::HashMap;
use std::sync::Mutex;

use chrono::Timelike;
use sqlx::SqlitePool;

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
    tx: crate::net::ControlTx<C>,
    /// The key's position in the Ruby Hash: kept when the key is assigned
    /// again, new when it was deleted first.
    seq: u64,
}

/// `@@online_list` and `@@check_list` of one service.
pub struct OnlineList<C> {
    online: Mutex<HashMap<i64, Registered<C>>>,
    check: Mutex<Check<C>>,
}

/// `@@check_list` (60 minute lists, `<<` appends, so a connection registered
/// twice is listed twice) and each connection's `@check_min`.
struct Check<C> {
    entries: Vec<(u32, u64, crate::net::ControlTx<C>)>,
    min: HashMap<u64, u32>,
}

impl<C> Check<C> {
    /// `@@check_list[@check_min].delete(self) if @check_min`: every copy in its
    /// current minute; copies left in an earlier minute stay.
    fn delete(&mut self, conn_id: u64) {
        if let Some(&m) = self.min.get(&conn_id) {
            self.entries.retain(|(em, id, _)| !(*em == m && *id == conn_id));
        }
    }
}

impl<C> Default for OnlineList<C> {
    fn default() -> Self {
        Self { online: Mutex::new(HashMap::new()), check: Mutex::new(Check { entries: Vec::new(), min: HashMap::new() }) }
    }
}

impl<C> OnlineList<C> {
    pub fn len(&self) -> usize {
        self.online.lock().unwrap().len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// How many `@@online_list` values are the connection `conn_id`.
    pub fn entries_of(&self, conn_id: u64) -> usize {
        self.online.lock().unwrap().values().filter(|r| r.conn_id == conn_id).count()
    }

    /// `@@online_list.clone.each_value`: the connection of each entry, in the
    /// Hash's key order.
    pub fn exit_order(&self) -> Vec<u64> {
        let o = self.online.lock().unwrap();
        let mut v: Vec<(u64, u64)> = o.values().map(|r| (r.seq, r.conn_id)).collect();
        v.sort();
        v.into_iter().map(|(_, c)| c).collect()
    }

    /// Connection currently registered for `player_id`.
    pub fn get(&self, player_id: i64) -> Option<(u64, crate::net::ControlTx<C>)> {
        self.online.lock().unwrap().get(&player_id).map(|r| (r.conn_id, r.tx.clone()))
    }

    pub fn regist(&self, ctx: &ConnCtx<C>, player_id: i64) {
        let minute = crate::time::local_of(chrono::Utc::now().naive_utc()).minute(); // `Time.now.min`: local time
        {
            let mut c = self.check.lock().unwrap();
            c.min.insert(ctx.id, minute);
            c.entries.push((minute, ctx.id, ctx.control_sender()));
        }
        let mut o = self.online.lock().unwrap();
        let seq = match o.get(&player_id) {
            Some(r) => r.seq,
            None => o.values().map(|r| r.seq + 1).max().unwrap_or(0),
        };
        o.insert(player_id, Registered { conn_id: ctx.id, tx: ctx.control_sender(), seq });
    }

    pub fn delete(&self, ctx: &ConnCtx<C>, player_id: Option<i64>) {
        if let Some(id) = player_id {
            self.online.lock().unwrap().remove(&id);
        }
        self.check.lock().unwrap().delete(ctx.id);
    }

    /// Forget the connection registered for `player_id` (another connection's
    /// `delete_connection` called from a pushout).
    pub fn delete_player(&self, player_id: i64) {
        if let Some(r) = self.online.lock().unwrap().remove(&player_id) {
            self.check.lock().unwrap().delete(r.conn_id);
        }
    }

    /// Connections registered in one of `minutes` (`check_connection_sec`),
    /// one sender per list entry.
    pub fn due_in_minutes(&self, minutes: &[u32]) -> Vec<crate::net::ControlTx<C>> {
        let c = self.check.lock().unwrap();
        let mut out = Vec::new();
        for m in minutes {
            out.extend(c.entries.iter().filter(|(em, _, _)| em == m).map(|(_, _, tx)| tx.clone()));
        }
        out
    }

    /// Senders registered in the current minute (`check_connection`).
    pub fn due_this_minute(&self) -> Vec<crate::net::ControlTx<C>> {
        let minute = crate::time::local_of(chrono::Utc::now().naive_utc()).minute(); // `Time.now.min`: local time
        self.due_in_minutes(&[minute])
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
                let sign = crate::rule::rng::kernel_below(10000).to_string();
                self.nego_crypt = Some(sign.clone());
                // `Crypt::XOR.new(nil)`: `[nil].pack('H*')` is "", so a nil or
                // empty key replaces the crypt with a zero-length one; the
                // `nego_cert` encrypt then raises ZeroDivisionError, which the
                // rescue logs, and nothing is sent.
                let key = p.session_key.clone().unwrap_or_default();
                ctx.set_session_key(&key);
                if ctx.session_key_empty() {
                    self.player = Some(p);
                    tracing::error!("[negotiatin fatal error] divided by 0");
                    return Ok(None);
                }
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
