//! Friends, invitations, other avatars' profiles and the channel list used by
//! the Data server (`Player#get_friend_list_offset_str`, `InviteLog`,
//! `ComebackLog`, `Avatar#get_other_avatar_info_set`,
//! `Channel::get_channel_list_info`).

use std::collections::HashMap;

use crate::db::sql::{FromRow, DbPool};

use crate::constants::ST_LOGIN;
use crate::time;

pub const TYPE_CONFIRM: i64 = 0;
pub const TYPE_FRIEND: i64 = 1;
pub const TYPE_BLOCK: i64 = 2;

const FR_ST_OTHER_CONFIRM: i64 = 0;
const FR_ST_MINE_CONFIRM: i64 = 1;
const FR_ST_FRIEND: i64 = 2;
const FR_ST_BLOCK: i64 = 3;
const FR_ST_BLOCKED: i64 = 4;
const FR_ST_LOGIN: i64 = 6;
const APS_USED: i64 = 0b0001;

#[derive(Debug, Clone, FromRow)]
struct FriendLink {
    id: i64,
    relating_player_id: Option<i64>,
    related_player_id: Option<i64>,
    friend_type: Option<i64>,
}

impl FriendLink {
    fn other_id(&self, me: i64) -> i64 {
        if Some(me) == self.relating_player_id {
            self.related_player_id.unwrap_or(0)
        } else {
            self.relating_player_id.unwrap_or(0)
        }
    }

    /// `status(me_id)`; `None` for an unknown type (Ruby `nil`).
    fn status(&self, me: i64) -> Option<i64> {
        let relating = Some(me) == self.relating_player_id;
        match self.friend_type {
            Some(TYPE_CONFIRM) => Some(if relating { FR_ST_OTHER_CONFIRM } else { FR_ST_MINE_CONFIRM }),
            Some(TYPE_FRIEND) => Some(FR_ST_FRIEND),
            Some(TYPE_BLOCK) => Some(if relating { FR_ST_BLOCK } else { FR_ST_BLOCKED }),
            _ => None,
        }
    }
}

const LINK_COLS: &str = "id, relating_player_id, related_player_id, friend_type";
const EITHER_SIDE: &str = "(relating_player_id = ? OR related_player_id = ?)";

async fn count(pool: &DbPool, sql: &str, binds: &[Option<i64>]) -> crate::db::sql::Result<i64> {
    let mut q = crate::db::sql::query_as::<(i64,)>(sql);
    for b in binds {
        q = q.bind(b);
    }
    Ok(q.fetch_one(pool).await?.0)
}

/// Arguments of `sc_friend_list`.
pub struct FriendList {
    pub ids: String,
    pub avatar_ids: String,
    pub status: String,
    pub sns_ids: String,
    pub fl_num: i64,
    pub bl_num: i64,
    pub rq_num: i64,
}

/// `Player#get_friend_list_offset_str(type, offset, count)`.
pub async fn friend_list(
    pool: &DbPool,
    me: i64,
    server_type: Option<i64>,
    kind: i64,
    offset: i64,
    count_: Option<i64>,
) -> crate::db::sql::Result<Option<FriendList>> {
    let fl_num = count(
        pool,
        &format!("SELECT COUNT(*) FROM friend_links WHERE {EITHER_SIDE} AND friend_type = ? AND server_type IS ?"),
        &[Some(me), Some(me), Some(TYPE_FRIEND), server_type],
    )
    .await?;
    let bl_num = count(
        pool,
        "SELECT COUNT(*) FROM friend_links WHERE relating_player_id = ? AND friend_type = ? AND server_type IS ?",
        &[Some(me), Some(TYPE_BLOCK), server_type],
    )
    .await?;
    let rq_num = count(
        pool,
        &format!("SELECT COUNT(*) FROM friend_links WHERE {EITHER_SIDE} AND friend_type = ? AND server_type IS ?"),
        &[Some(me), Some(me), Some(TYPE_CONFIRM), server_type],
    )
    .await?;
    let links: Vec<FriendLink> = if matches!(kind, TYPE_FRIEND | TYPE_CONFIRM | TYPE_BLOCK) {
        // Sequel's `limit(0, offset)` raises; `limit(nil, offset)` has no limit.
        if count_.is_some_and(|c| c < 1) {
            return Err(crate::db::sql::Error::Protocol("Limits must be greater than or equal to 1".into()));
        }
        if offset < 0 {
            return Err(crate::db::sql::Error::Protocol("Offsets must be greater than or equal to 0".into()));
        }
        let count_ = count_.unwrap_or(-1);
        crate::db::sql::query_as(&format!(
            "SELECT {LINK_COLS} FROM friend_links WHERE {EITHER_SIDE} AND friend_type = ? AND server_type IS ? \
             ORDER BY id LIMIT ? OFFSET ?"
        ))
        .bind(me)
        .bind(me)
        .bind(kind)
        .bind(server_type)
        .bind(count_)
        .bind(offset)
        .fetch_all(pool)
        .await?
    } else {
        Vec::new()
    };
    let (mut ids, mut avs, mut sts, mut names) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for f in &links {
        let other = f.other_id(me);
        // The name's bytes as stored (not necessarily UTF-8).
        let pl: Option<(crate::db::RawText, Option<i64>)> =
            crate::db::sql::query_as("SELECT name, state FROM players WHERE id = ?").bind(other).fetch_optional(pool).await?;
        let Some((name, state)) = pl else { continue };
        let name = name.0;
        // ava_cache keeps the last avatar of each player.
        let av: Option<(i64,)> =
            crate::db::sql::query_as("SELECT id FROM avatars WHERE player_id = ? ORDER BY id DESC LIMIT 1")
                .bind(other)
                .fetch_optional(pool)
                .await?;
        // Without an avatar, `pl.current_avatar` is an unsaved Avatar.new whose id is nil: 0 is sent.
        let av_id = av.map_or(0, |(a,)| a);
        ids.push(other.to_string());
        // `status` refreshes the link first: a deleted one gives 0.
        let fresh: Option<FriendLink> = crate::db::sql::query_as(&format!("SELECT {LINK_COLS} FROM friend_links WHERE id = ?"))
            .bind(f.id)
            .fetch_optional(pool)
            .await?;
        let mut st = match fresh {
            Some(f) => f.status(me),
            None => {
                tracing::error!("FriendLink: errot link is deleted.");
                Some(0)
            }
        };
        // `nil & ST_LOGIN` is false, and `false != 0` holds.
        if st == Some(FR_ST_FRIEND) && state.map_or(true, |s| s & ST_LOGIN != 0) {
            st = Some(FR_ST_LOGIN);
        }
        sts.push(st.map_or(String::new(), |s| s.to_string()));
        names.push(name.unwrap_or_default());
        avs.push(av_id.to_string());
    }
    Ok(Some(FriendList {
        ids: ids.join(","),
        avatar_ids: avs.join(","),
        status: sts.join(","),
        sns_ids: names.join(","),
        fl_num,
        bl_num,
        rq_num,
    }))
}

/// `InviteLog::invite(pid, uid, true)`.
pub async fn invite(pool: &DbPool, pid: i64, uid: &str) -> crate::db::sql::Result<bool> {
    let player: Option<(i64,)> =
        crate::db::sql::query_as("SELECT id FROM players WHERE name = CAST(? AS TEXT) LIMIT 1").bind(crate::db::raw(uid)).fetch_optional(pool).await?;
    let exists: Option<(i64,)> =
        crate::db::sql::query_as("SELECT id FROM invite_logs WHERE invite_player_id = ? AND invited_user_id = CAST(? AS TEXT) LIMIT 1")
            .bind(pid)
            .bind(crate::db::raw(uid))
            .fetch_optional(pool)
            .await?;
    if player.is_some() || exists.is_some() {
        return Ok(false);
    }
    let (st_c, st_u) = crate::time::save_stamps();
    crate::db::sql::query("INSERT INTO invite_logs (invite_player_id, invited_user_id, created_at, updated_at) VALUES (?, CAST(? AS TEXT), ?, ?)")
        .bind(pid)
        .bind(crate::db::raw(uid))
        .bind(&st_c)
        .bind(&st_u)
        .execute(pool)
        .await?;
    Ok(true)
}

/// `ComebackLog::comeback(pid, uid)`.
pub async fn comeback(pool: &DbPool, pid: i64, uid: &str) -> crate::db::sql::Result<bool> {
    let exists: Option<(i64,)> =
        crate::db::sql::query_as("SELECT id FROM comeback_logs WHERE send_player_id = ? AND comebacked_player_id = CAST(? AS TEXT) LIMIT 1")
            .bind(pid)
            .bind(crate::db::raw(uid))
            .fetch_optional(pool)
            .await?;
    if exists.is_some() {
        return Ok(false);
    }
    let (st_c, st_u) = crate::time::save_stamps();
    crate::db::sql::query(
        "INSERT INTO comeback_logs (send_player_id, comebacked_player_id, created_at, updated_at) VALUES (?, CAST(? AS TEXT), ?, ?)",
    )
    .bind(pid)
    .bind(crate::db::raw(uid))
    .bind(&st_c)
    .bind(&st_u)
    .execute(pool)
    .await?;
    Ok(true)
}

/// `get_other_avatar_info_set`: id, name, level, equipped part ids, point.
#[derive(Debug, Clone)]
pub struct OtherAvatar {
    pub id: i64,
    pub name: Option<String>,
    pub level: Option<i64>,
    pub parts: String,
    pub point: Option<i64>,
}

impl OtherAvatar {
    /// The cached array `[id, name, level, parts, point]`.
    pub fn to_json(&self) -> serde_json::Value {
        serde_json::json!([self.id, self.name, self.level, self.parts, self.point])
    }

    /// `get_other_avatar_info_set` as Ruby caches it: the parts list is an
    /// Integer join (US-ASCII), the name the database's UTF-8 text.
    pub fn to_r(&self) -> crate::db::rmarshal::RVal {
        use crate::db::rmarshal::{Enc, RVal};
        let opt = |v: Option<i64>| v.map_or(RVal::Nil, RVal::int);
        RVal::Array(vec![
            RVal::int(self.id),
            self.name.as_ref().map_or(RVal::Nil, |n| RVal::Str(unlight_protocol::rawstr::decode(n.as_bytes()).into_owned(), Enc::Utf8)),
            opt(self.level),
            RVal::Str(self.parts.clone().into_bytes(), Enc::Ascii),
            opt(self.point),
        ])
    }

    pub fn from_json(v: &serde_json::Value) -> Option<OtherAvatar> {
        let a = v.as_array()?;
        Some(OtherAvatar {
            id: a.first()?.as_i64()?,
            name: a.get(1)?.as_str().map(str::to_string),
            level: a.get(2)?.as_i64(),
            parts: a.get(3)?.as_str()?.to_string(),
            point: a.get(4)?.as_i64(),
        })
    }
}

pub async fn other_avatar_info(pool: &DbPool, id: i64) -> crate::db::sql::Result<Option<OtherAvatar>> {
    type Row = (i64, crate::db::RawText, Option<i64>, Option<i64>);
    let row: Option<Row> =
        crate::db::sql::query_as("SELECT id, name, level, point FROM avatars WHERE id = ?").bind(id).fetch_optional(pool).await?;
    let Some((id, name, level, point)) = row else { return Ok(None) };
    let name = name.0;
    let parts: Vec<(Option<i64>, Option<i64>)> =
        crate::db::sql::query_as("SELECT avatar_part_id, used FROM part_inventories WHERE avatar_id = ? ORDER BY id")
            .bind(id)
            .fetch_all(pool)
            .await?;
    let parts: Vec<String> = parts
        .into_iter()
        .filter(|(_, used)| used.unwrap_or(0) & APS_USED == APS_USED)
        .map(|(p, _)| p.map_or(String::new(), |p| p.to_string()))
        .collect();
    Ok(Some(OtherAvatar {
        id,
        name,
        level,
        parts: parts.join(","),
        point,
    }))
}

/// `Channel::get_channel_list_info(server_type)`: the 19 comma lists of
/// `sc_channel_list_info`, in the command's field order.
pub async fn channel_list_info(pool: &DbPool, server_type: Option<i64>) -> crate::db::sql::Result<([String; 19], crate::db::rmarshal::RVal)> {
    #[derive(FromRow)]
    struct Ch {
        id: i64,
        name: Option<String>,
        rule: Option<i64>,
        max: Option<i64>,
        host: Option<String>,
        port: Option<i64>,
        chat_host: Option<String>,
        chat_port: Option<i64>,
        duel_host: Option<String>,
        duel_port: Option<i64>,
        watch_host: Option<String>,
        watch_port: Option<i64>,
        state: Option<i64>,
        caption: Option<String>,
        count: Option<i64>,
        penalty_type: Option<i64>,
        cost_limit_min: Option<i64>,
        cost_limit_max: Option<i64>,
        watch_mode: Option<i64>,
    }
    let rows: Vec<Ch> = crate::db::sql::query_as(
        "SELECT id, name, rule, max, host, port, chat_host, chat_port, duel_host, duel_port, watch_host, watch_port, \
         state, caption, count, penalty_type, cost_limit_min, cost_limit_max, watch_mode FROM channels \
         WHERE server_type IS ? ORDER BY `order`, id",
    )
    .bind(server_type)
    .fetch_all(pool)
    .await?;
    use crate::db::rmarshal::{Enc, RVal};
    let s = |v: &Option<String>| v.as_ref().map_or(RVal::Nil, |t| RVal::Str(unlight_protocol::rawstr::decode(t.as_bytes()).into_owned(), Enc::Utf8));
    let n = |v: &Option<i64>| v.map_or(RVal::Nil, RVal::int);
    let col = |f: &dyn Fn(&Ch) -> RVal| crate::db::cache::join_r(&rows.iter().map(f).collect::<Vec<_>>(), b",");
    let cols = [
        col(&|c| RVal::int(c.id)),
        col(&|c| s(&c.name)),
        col(&|c| n(&c.rule)),
        col(&|c| n(&c.max)),
        col(&|c| s(&c.host)),
        col(&|c| n(&c.port)),
        col(&|c| s(&c.duel_host)),
        col(&|c| n(&c.duel_port)),
        col(&|c| s(&c.chat_host)),
        col(&|c| n(&c.chat_port)),
        col(&|c| s(&c.watch_host)),
        col(&|c| n(&c.watch_port)),
        col(&|c| n(&c.state)),
        col(&|c| s(&c.caption)),
        col(&|c| n(&c.count)),
        col(&|c| n(&c.penalty_type)),
        col(&|c| n(&c.cost_limit_min)),
        col(&|c| n(&c.cost_limit_max)),
        col(&|c| n(&c.watch_mode)),
    ];
    let text = cols.clone().map(|c| crate::db::cache::ruby_join(&c, ","));
    Ok((text, RVal::Array(cols.to_vec())))
}

/// Small TTL cache standing in for the memcached entries the Data server
/// keeps (`oa#{id}` for 300 s, `channel_list_info_#{st}` for 120 s).
pub struct TtlCache<K, V> {
    ttl: std::time::Duration,
    map: std::sync::Mutex<HashMap<K, (std::time::Instant, V)>>,
}

impl<K: std::hash::Hash + Eq, V: Clone> TtlCache<K, V> {
    pub fn new(secs: u64) -> Self {
        Self { ttl: std::time::Duration::from_secs(secs), map: Default::default() }
    }

    pub fn get(&self, k: &K) -> Option<V> {
        let map = self.map.lock().unwrap();
        map.get(k).filter(|(t, _)| t.elapsed() < self.ttl).map(|(_, v)| v.clone())
    }

    pub fn set(&self, k: K, v: V) {
        self.map.lock().unwrap().insert(k, (std::time::Instant::now(), v));
    }
}

// ---- Lobby friend operations (`Player#create_friend_link` and FriendLink) ----

pub const ERROR_FRIEND_APPLY: u32 = 60;
pub const ERROR_FRIEND_CONFIRM: u32 = 61;
pub const ERROR_FRIEND_DELETE: u32 = 62;
pub const ERROR_FRIEND_OWN_MAX: u32 = 63;
pub const ERROR_FRIEND_OTHER_MAX: u32 = 64;
pub const ERROR_BLOCK_APPLY: u32 = 65;
pub const ERROR_BLOCK_MAX: u32 = 66;
const MAX_BLOCK_NUM: i64 = 10;

/// `FriendLink::check_already_exist?`: the links a→b, or else b→a.
/// `b` nil (a nil field) filters `IS NULL` like Sequel.
pub(crate) async fn existing_links(pool: &DbPool, a: Option<i64>, b: Option<i64>, st: Option<i64>) -> crate::db::sql::Result<Vec<(i64, Option<i64>)>> {
    Ok(existing_links_dir(pool, a, b, st).await?.0)
}

/// `existing_links` and whether they were found the other way round
/// (relating `b`, related `a`).
async fn existing_links_dir(pool: &DbPool, a: Option<i64>, b: Option<i64>, st: Option<i64>) -> crate::db::sql::Result<(Vec<(i64, Option<i64>)>, bool)> {
    let q = "SELECT id, friend_type FROM friend_links WHERE relating_player_id IS ? AND related_player_id IS ? AND server_type IS ? ORDER BY id";
    let links: Vec<(i64, Option<i64>)> = crate::db::sql::query_as(q).bind(a).bind(b).bind(st).fetch_all(pool).await?;
    if !links.is_empty() {
        return Ok((links, false));
    }
    Ok((crate::db::sql::query_as(q).bind(b).bind(a).bind(st).fetch_all(pool).await?, true))
}

/// `CACHE.delete("friend_link_get:#{a}")` then `(...#{b})`.
async fn delete_link_cache(pool: &DbPool, a: Option<i64>, b: Option<i64>) -> anyhow::Result<()> {
    for p in [a, b] {
        let key = match p {
            Some(p) => format!("friend_link_get:{p}"),
            None => "friend_link_get:".to_string(),
        };
        crate::db::cache::delete(pool, &key).await?;
    }
    Ok(())
}

/// The read of `friend_link_get:#{p_id}` in `FriendLink::get_link`, whose
/// value is never used (the query always runs, the entry is never set).
pub async fn get_link_cache(pool: &DbPool, p: Option<i64>) -> anyhow::Result<()> {
    let key = match p {
        Some(p) => format!("friend_link_get:{p}"),
        None => "friend_link_get:".to_string(),
    };
    crate::db::cache::get(pool, &key).await?;
    Ok(())
}

/// `FriendLink::get_link(p).size`.
async fn link_num(pool: &DbPool, p: Option<i64>, st: Option<i64>) -> anyhow::Result<i64> {
    get_link_cache(pool, p).await?;
    let (c,): (i64,) = crate::db::sql::query_as(&format!(
        "SELECT COUNT(*) FROM friend_links WHERE (relating_player_id IS ? OR related_player_id IS ?) \
         AND friend_type != {TYPE_BLOCK} AND server_type IS ?"
    ))
    .bind(p)
    .bind(p)
    .bind(st)
    .fetch_one(pool)
    .await?;
    Ok(c)
}

pub(crate) async fn friend_capacity(pool: &DbPool, player_id: i64) -> crate::db::sql::Result<i64> {
    let capacity: Option<Option<i64>> =
        crate::db::sql::query_scalar("SELECT friend_max FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
            .bind(player_id)
            .fetch_optional(pool)
            .await?;
    Ok(capacity.flatten().unwrap_or(10))
}

async fn insert_link(pool: &DbPool, a: i64, b: Option<i64>, kind: Option<i64>, st: Option<i64>) -> crate::db::sql::Result<()> {
    let (st_c, st_u) = crate::time::save_stamps();
    crate::db::sql::query(
        "INSERT INTO friend_links (relating_player_id, related_player_id, friend_type, server_type, created_at, updated_at) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(a)
    .bind(b)
    .bind(kind.unwrap_or(TYPE_CONFIRM))
    .bind(st)
    .bind(&st_c)
    .bind(&st_u)
    .execute(pool)
    .await?;
    Ok(())
}

/// `Player#create_friend_link(o_id)`: 0 or an error number.
/// `other` is None for a nil id: `Player[nil]` is nil and the links filter `IS NULL`.
pub async fn create_friend_link(
    pool: &DbPool,
    me: i64,
    other: Option<i64>,
    st: Option<i64>,
    own_capacity: i64,
) -> anyhow::Result<u32> {
    let other_exists: Option<(i64,)> = match other {
        Some(o) => crate::db::sql::query_as("SELECT id FROM players WHERE id = ?").bind(o).fetch_optional(pool).await?,
        None => None,
    };
    let o_num = match other_exists {
        Some((o,)) => friend_capacity(pool, o).await?,
        None => 10,
    };
    if own_capacity <= link_num(pool, Some(me), st).await? {
        return Ok(ERROR_FRIEND_OWN_MAX);
    }
    if o_num <= link_num(pool, other, st).await? {
        return Ok(ERROR_FRIEND_OTHER_MAX);
    }
    if Some(me) == other || !existing_links(pool, Some(me), other, st).await?.is_empty() {
        return Ok(ERROR_FRIEND_APPLY);
    }
    insert_link(pool, me, other, None, st).await?;
    delete_link_cache(pool, Some(me), other).await?;
    Ok(0)
}

/// `Player#confirm_friend_link(o_id)`.
pub async fn confirm_friend_link(pool: &DbPool, me: i64, other: Option<i64>, st: Option<i64>) -> anyhow::Result<bool> {
    if Some(me) == other {
        return Ok(false);
    }
    let (links, reversed) = existing_links_dir(pool, Some(me), other, st).await?;
    for (id, kind) in &links {
        if *kind != Some(TYPE_FRIEND) {
            // `change_type`: save_changes raises when the link is gone.
            let q = crate::db::sql::query("UPDATE friend_links SET friend_type = ?, updated_at = ? WHERE id = ?")
                .bind(TYPE_FRIEND)
                .bind(time::format(time::now()))
                .bind(id);
            crate::db::exec_one(pool, q, "update").await?;
        }
        // `change_type`: the link's own relating / related ids.
        let (a, b) = if reversed { (other, Some(me)) } else { (Some(me), other) };
        delete_link_cache(pool, a, b).await?;
    }
    Ok(!links.is_empty())
}

/// `FriendLink::delete_link`.
pub async fn delete_friend_link(pool: &DbPool, me: i64, other: Option<i64>, st: Option<i64>) -> anyhow::Result<bool> {
    if Some(me) == other {
        return Ok(false);
    }
    let links = existing_links(pool, Some(me), other, st).await?;
    for (id, _) in &links {
        // `li.destroy` raises when the link is already gone.
        crate::db::exec_one(pool, crate::db::sql::query("DELETE FROM friend_links WHERE id = ?").bind(id), "delete").await?;
    }
    if !links.is_empty() {
        delete_link_cache(pool, Some(me), other).await?;
    }
    Ok(!links.is_empty())
}

/// `FriendLink::create_block_link`: `Ok(0)` or an error number.
/// `other` is nil when the client sent no id (Sequel compares with IS NULL).
pub async fn create_block_link(pool: &DbPool, me: i64, other: Option<i64>, st: Option<i64>) -> anyhow::Result<u32> {
    let blocked = count(
        pool,
        &format!("SELECT COUNT(*) FROM friend_links WHERE relating_player_id IS ? AND related_player_id = ? AND friend_type = {TYPE_BLOCK} AND server_type IS ?"),
        &[other, Some(me), st],
    )
    .await?;
    if blocked != 0 {
        return Ok(ERROR_BLOCK_APPLY);
    }
    let mine = count(
        pool,
        &format!("SELECT COUNT(*) FROM friend_links WHERE relating_player_id = ? AND friend_type = {TYPE_BLOCK} AND server_type IS ?"),
        &[Some(me), st],
    )
    .await?;
    if mine >= MAX_BLOCK_NUM {
        return Ok(ERROR_BLOCK_MAX);
    }
    delete_friend_link(pool, me, other, st).await?;
    insert_link(pool, me, other, Some(TYPE_BLOCK), st).await?;
    delete_link_cache(pool, Some(me), other).await?;
    Ok(0)
}

/// `Player#friend?(f_id)`: a friend link (not a block) between the players.
pub async fn is_friend(pool: &DbPool, me: i64, other: Option<i64>, st: Option<i64>) -> anyhow::Result<bool> {
    get_link_cache(pool, Some(me)).await?;
    let links: Vec<(Option<i64>, Option<i64>, Option<i64>)> = crate::db::sql::query_as(
        "SELECT relating_player_id, related_player_id, friend_type FROM friend_links \
         WHERE (relating_player_id = ? OR related_player_id = ?) AND friend_type IS NOT ? AND server_type IS ?",
    )
    .bind(me)
    .bind(me)
    .bind(TYPE_BLOCK)
    .bind(st)
    .fetch_all(pool)
    .await?;
    Ok(links.iter().any(|(a, b, t)| {
        let other_id = if *a == Some(me) { *b } else { *a };
        // `friend?(nil)` matches a link whose other side is NULL.
        *t == Some(TYPE_FRIEND) && other_id == other
    }))
}
