//! Fluid2 device sessions. The existing SRP connection authorizes enrolment.
//! A cookie only authorizes an exchange for a single-use Auth connection ticket.

use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{extract::State, routing::post, Json, Router};
use rand::{rngs::OsRng, RngCore};
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::db::sql::{self, DbPool};
use crate::db::player::Player;

pub const ENROL: u16 = 10;
pub const RESUME: u16 = 11;
pub const OK: u32 = 0;
pub const INVALID: u32 = 1;
pub const BUSY: u32 = 2;
const COOKIE: &str = "__Host-unlight-fluid2";
const TICKET_TTL: i64 = 60;
const SESSION_TTL: i64 = 30 * 24 * 60 * 60;

pub fn random_hex<const N: usize>() -> anyhow::Result<String> {
    use std::fmt::Write;
    let mut bytes = [0u8; N];
    OsRng.try_fill_bytes(&mut bytes)?;
    let mut token = String::with_capacity(N * 2);
    for byte in bytes {
        write!(&mut token, "{byte:02x}")?;
    }
    Ok(token)
}

fn digest(token: &str) -> Option<String> {
    (token.len() == 64 && token.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
        .then(|| format!("{:x}", Sha256::digest(token.as_bytes())))
}

pub fn credential_stamp(player: &Player) -> Option<String> {
    let mut hash = Sha256::new();
    hash.update(player.salt.as_ref()?.as_bytes());
    hash.update([0]);
    hash.update(player.verifier.as_ref()?.as_bytes());
    Some(format!("{:x}", hash.finalize()))
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

pub async fn ensure_tables(pool: &DbPool) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    sql::query("CREATE TABLE IF NOT EXISTS fluid2_device_sessions (
        digest VARCHAR(64) PRIMARY KEY, player_id BIGINT NOT NULL, expires_at BIGINT NOT NULL,
        credential_stamp VARCHAR(64) NOT NULL
    )").execute(&mut tx).await?;
    sql::query("CREATE TABLE IF NOT EXISTS fluid2_session_tickets (
        digest VARCHAR(64) PRIMARY KEY, player_id BIGINT NOT NULL, expires_at BIGINT NOT NULL,
        session_digest VARCHAR(64), credential_stamp VARCHAR(64) NOT NULL
    )").execute(&mut tx).await?;
    if pool.backend() == sql::Backend::Postgres {
        // Supabase can apply default Data API grants to new public tables.
        // These tables are private to the Auth database role, including on projects
        // where the Data API's service role has BYPASSRLS.
        sql::query("ALTER TABLE fluid2_device_sessions ENABLE ROW LEVEL SECURITY")
            .execute(&mut tx).await?;
        sql::query("ALTER TABLE fluid2_session_tickets ENABLE ROW LEVEL SECURITY")
            .execute(&mut tx).await?;
        sql::query("REVOKE ALL ON TABLE fluid2_device_sessions, fluid2_session_tickets FROM PUBLIC")
            .execute(&mut tx).await?;
        for role in ["anon", "authenticated", "service_role"] {
            let exists: i64 = sql::query_scalar("SELECT COUNT(*) FROM pg_roles WHERE rolname = ?")
                .bind(role).fetch_one(&mut tx).await?;
            if exists != 0 {
                sql::query(&format!("REVOKE ALL ON TABLE fluid2_device_sessions, fluid2_session_tickets FROM {role}"))
                    .execute(&mut tx).await?;
            }
        }
    }
    tx.commit().await?;
    Ok(())
}

pub async fn issue_enrolment(pool: &DbPool, player: &Player) -> anyhow::Result<String> {
    let stamp = credential_stamp(player).ok_or_else(|| anyhow::anyhow!("Missing account credentials"))?;
    issue_ticket(pool, player.id, &stamp, None).await
}

async fn issue_ticket(pool: &DbPool, player_id: i64, stamp: &str, session: Option<&str>) -> anyhow::Result<String> {
    let token = random_hex::<32>()?;
    let expires = now();
    sql::query("DELETE FROM fluid2_session_tickets WHERE expires_at <= ?")
        .bind(expires).execute(pool).await?;
    sql::query("INSERT INTO fluid2_session_tickets (digest, player_id, expires_at, session_digest, credential_stamp)
        VALUES (?, ?, ?, ?, ?)")
        .bind(digest(&token)).bind(player_id).bind(expires + TICKET_TTL).bind(session).bind(stamp)
        .execute(pool).await?;
    Ok(token)
}

/// A DELETE in the same transaction as the lookup makes a redemption one-use
/// even if several clients submit the same ticket concurrently.
async fn redeem(pool: &DbPool, token: &str, resume: bool) -> anyhow::Result<Option<(i64, String)>> {
    let Some(token_digest) = digest(token) else { return Ok(None) };
    let mut tx = pool.begin().await?;
    let stamp = now();
    let player = if resume {
        sql::query_as::<(i64, String)>("SELECT t.player_id, t.credential_stamp FROM fluid2_session_tickets t
            JOIN fluid2_device_sessions s ON s.digest = t.session_digest AND s.player_id = t.player_id
            WHERE t.digest = ? AND t.expires_at > ? AND s.expires_at > ?")
            .bind(&token_digest).bind(stamp).bind(stamp).fetch_optional(&mut tx).await?
    } else {
        sql::query_as::<(i64, String)>("SELECT player_id, credential_stamp FROM fluid2_session_tickets
            WHERE digest = ? AND expires_at > ? AND session_digest IS NULL")
            .bind(&token_digest).bind(stamp).fetch_optional(&mut tx).await?
    };
    let Some(player) = player else { return Ok(None) };
    let deleted = sql::query("DELETE FROM fluid2_session_tickets WHERE digest = ?")
        .bind(token_digest).execute(&mut tx).await?;
    tx.commit().await?;
    Ok((deleted.rows_affected() == 1).then_some(player))
}

pub async fn redeem_resume(pool: &DbPool, token: &str) -> anyhow::Result<Option<(i64, String)>> {
    redeem(pool, token, true).await
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
enum Request {
    Enrol { ticket: String },
    Resume,
    Logout,
}

fn device_cookie(headers: &HeaderMap) -> Option<String> {
    headers.get(header::COOKIE)?.to_str().ok()?.split(';').find_map(|pair| {
        let (name, value) = pair.trim().split_once('=')?;
        (name == COOKIE).then(|| digest(value)).flatten()
    })
}

fn set_cookie(resp: &mut Response, token: &str, age: i64) {
    let value = format!("{COOKIE}={token}; Max-Age={age}; Path=/; Secure; HttpOnly; SameSite=Strict");
    resp.headers_mut().insert(header::SET_COOKIE, HeaderValue::from_str(&value).unwrap());
}

async fn respond(pool: &DbPool, headers: &HeaderMap, request: Request) -> anyhow::Result<Response> {
    let existing = device_cookie(headers);
    match request {
        Request::Enrol { ticket } => {
            let Some((player, credential_stamp)) = redeem(pool, &ticket, false).await? else {
                return Ok(StatusCode::UNAUTHORIZED.into_response());
            };
            let token = random_hex::<32>()?;
            let stamp = now();
            let mut tx = pool.begin().await?;
            sql::query("DELETE FROM fluid2_device_sessions WHERE expires_at <= ? OR digest = ?")
                .bind(stamp).bind(existing).execute(&mut tx).await?;
            sql::query("INSERT INTO fluid2_device_sessions (digest, player_id, expires_at, credential_stamp)
                VALUES (?, ?, ?, ?)")
                .bind(digest(&token)).bind(player).bind(stamp + SESSION_TTL).bind(credential_stamp)
                .execute(&mut tx).await?;
            tx.commit().await?;
            let mut response = StatusCode::NO_CONTENT.into_response();
            set_cookie(&mut response, &token, SESSION_TTL);
            Ok(response)
        }
        Request::Resume => {
            let Some(existing) = existing else { return Ok(StatusCode::NO_CONTENT.into_response()) };
            let player = sql::query_as::<(i64, String)>("SELECT player_id, credential_stamp FROM fluid2_device_sessions
                WHERE digest = ? AND expires_at > ?").bind(&existing).bind(now()).fetch_optional(pool).await?;
            let Some((player, credential_stamp)) = player else {
                let mut response = StatusCode::NO_CONTENT.into_response();
                set_cookie(&mut response, "", 0);
                return Ok(response);
            };
            let ticket = issue_ticket(pool, player, &credential_stamp, Some(&existing)).await?;
            Ok(Json(serde_json::json!({ "ticket": ticket, "supports_takeover": true })).into_response())
        }
        Request::Logout => {
            if let Some(existing) = existing {
                sql::query("DELETE FROM fluid2_device_sessions WHERE digest = ?").bind(existing).execute(pool).await?;
            }
            let mut response = StatusCode::NO_CONTENT.into_response();
            set_cookie(&mut response, "", 0);
            Ok(response)
        }
    }
}

async fn handle(State(pool): State<DbPool>, headers: HeaderMap, Json(request): Json<Request>) -> Response {
    let mut response = match respond(&pool, &headers, request).await {
        Ok(response) => response,
        Err(_) => {
            tracing::warn!("Fluid2 session store unavailable");
            StatusCode::SERVICE_UNAVAILABLE.into_response()
        }
    };
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// Bound to loopback by the Auth process. The public gateway validates Origin.
pub fn router(pool: DbPool) -> Router {
    Router::new().route("/api/fluid2/session", post(handle)).with_state(pool)
}
