//! The console's modules. Each module owns its routes and checks its own permission; they share
//! only the core (who is calling, the audit log, rows and paging). `ADMIN_MODULES_OFF` turns
//! modules off by id.

use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};

use crate::auth::{Operator, Tier};
use crate::error::ApiResult;
use crate::State;

mod assets;
mod avatars;
mod bans;
mod catalog;
mod channels;
mod compensation;
mod core;
mod dashboard;
mod logs;
mod master;
mod news;
mod notices;
mod players;
pub mod restarts;
mod scripts;
mod serials;
mod support;

pub struct ModuleInfo {
    pub id: &'static str,
    pub name: &'static str,
    /// The highest write level of the module: R, A or B (the spec's table).
    pub level: &'static str,
    pub phase: u8,
    /// Built in this version.
    pub ready: bool,
}

pub const MODULES: &[ModuleInfo] = &[
    ModuleInfo { id: "M0", name: "核心框架", level: "—", phase: 1, ready: true },
    ModuleInfo { id: "M1", name: "儀表板", level: "R", phase: 1, ready: true },
    ModuleInfo { id: "M2", name: "玩家帳號", level: "R、B", phase: 1, ready: true },
    ModuleInfo { id: "M3", name: "角色檢視", level: "R", phase: 1, ready: true },
    ModuleInfo { id: "M4", name: "角色資產修正", level: "B", phase: 4, ready: true },
    ModuleInfo { id: "M5", name: "補償發獎", level: "A", phase: 2, ready: true },
    ModuleInfo { id: "M6", name: "遊戲內通知", level: "A", phase: 2, ready: true },
    ModuleInfo { id: "M7", name: "序號管理", level: "A", phase: 2, ready: true },
    ModuleInfo { id: "M8", name: "公告編輯", level: "A", phase: 2, ready: true },
    ModuleInfo { id: "M9", name: "對戰頻道", level: "B", phase: 3, ready: true },
    ModuleInfo { id: "M10", name: "排行與營運腳本", level: "A", phase: 2, ready: true },
    ModuleInfo { id: "M11", name: "主資料檢視與更新", level: "B", phase: 4, ready: true },
    ModuleInfo { id: "M12", name: "紀錄查詢", level: "R", phase: 1, ready: true },
    ModuleInfo { id: "M13", name: "客服與備份", level: "R、A", phase: 3, ready: true },
];

pub fn router(st: State, ui_dir: Option<std::path::PathBuf>) -> Router {
    let api = Router::new()
        .route("/me", get(me))
        .merge(core::routes())
        .merge(dashboard::routes())
        .merge(players::routes())
        .merge(avatars::routes())
        .merge(logs::routes())
        .merge(catalog::routes())
        .merge(compensation::routes())
        .merge(notices::routes())
        .merge(serials::routes())
        .merge(news::routes())
        .merge(scripts::routes())
        .merge(bans::routes())
        .merge(channels::routes())
        .merge(restarts::routes())
        .merge(support::routes())
        .merge(assets::routes())
        .merge(master::routes())
        .fallback(|| async { crate::ApiError::not_found("沒有這個 API") })
        .layer(axum::middleware::from_fn(json_writes));
    let app = Router::new()
        .nest("/admin/api", api)
        // read by the game site's news function without signing in
        .route("/admin/public/news.xml", get(news::public_xml))
        // the gateway's calls (ban list, where players connect from); not forwarded from outside
        .merge(bans::internal_routes())
        .merge(assets::internal_routes())
        .with_state(st);
    match ui_dir {
        Some(dir) => crate::ui::serve(app, dir),
        None => app,
    }
}

/// Writes must be JSON: a page of another site cannot send that without the browser asking
/// first (CORS), so a signed-in operator's browser cannot be made to post from elsewhere.
async fn json_writes(req: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    use axum::response::IntoResponse as _;
    if req.method() != axum::http::Method::GET && req.method() != axum::http::Method::HEAD {
        let json = req
            .headers()
            .get(axum::http::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.trim_start().to_ascii_lowercase().starts_with("application/json"));
        if !json {
            return crate::ApiError(axum::http::StatusCode::UNSUPPORTED_MEDIA_TYPE, "寫入要用 JSON".into()).into_response();
        }
    }
    next.run(req).await
}

/// Who is calling, the role and the modules this role can open.
async fn me(st: axum::extract::State<State>, op: Operator) -> ApiResult<Json<Value>> {
    op.require(&st, "M0", Tier::Read)?;
    let modules: Vec<Value> = MODULES
        .iter()
        .map(|m| json!({ "id": m.id, "name": m.name, "level": m.level, "phase": m.phase, "ready": m.ready, "on": st.cfg.module_on(m.id) }))
        .collect();
    Ok(Json(json!({
        "email": op.email,
        "role": op.role.name(),
        "can_entry": op.role.allows(Tier::Entry),
        "can_direct": op.role.allows(Tier::Direct),
        "tz_offset_hours": st.cfg.tz_offset_hours,
        "backend": st.pool.backend().name(),
        "modules": modules,
    })))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use http_body_util::BodyExt as _;
    use tower::ServiceExt as _;
    use unlight_server::db::sql;

    use crate::auth::{Config, Role};
    use crate::AppState;

    const TOKEN: &str = "0123456789abcdef0123456789abcdef";

    async fn app(modules_off: &[&str]) -> axum::Router {
        // `UNLIGHT_TEST_DB` runs these on MySQL or PostgreSQL, as the server's own tests
        let _ = tracing_subscriber::fmt().with_test_writer().try_init();
        // the cache in the database, as the server's own tests do
        #[allow(unused_unsafe)]
        unsafe {
            std::env::set_var("UNLIGHT_MEMCACHE", "sqlite")
        };
        let pool = unlight_server::db::fresh_db(":memory:", 1).await.unwrap();
        unlight_server::db::cache::ensure(&pool).await.unwrap();
        unlight_server::db::create_schema(&pool).await.unwrap();
        crate::audit::ensure_table(&pool).await.unwrap();
        sql::raw_sql(
            "INSERT INTO players (id, name, email, salt, verifier, role, state, last_ip, penalty, created_at) \
             VALUES (2, 'alice', 'a@example.com', 'SALT', 'VERIFIER', 0, 1, '203.0.113.5', 128, '2026-12-01 00:00:00'); \
             INSERT INTO players (id, name, role, state) VALUES (1, 'CPU', 4, 0); \
             INSERT INTO avatars (id, name, player_id, gems, level) VALUES (5, 'Alice', 2, 300, 7); \
             INSERT INTO lot_logs (id, player_id, lot_type, description, created_at) VALUES (1, 2, 0, 'x', '2026-12-11 17:00:00'); \
             INSERT INTO lot_logs (id, player_id, lot_type, description, created_at) VALUES (2, 9, 0, 'y', '2026-12-10 00:00:00'); \
             INSERT INTO avatars (id, name, player_id) VALUES (6, 'Bot', 1); \
             INSERT INTO avatar_items (id, name) VALUES (1, '精靈之藥'); \
             INSERT INTO chara_cards (id, name, level, rarity) VALUES (1, '艾伯李斯特', 1, 6); \
             INSERT INTO avatar_notices (avatar_id, body) VALUES (5, '21:2026/12/01,3_1_2_0|24:');",
        )
        .execute(&pool)
        .await
        .unwrap();
        let mut cfg = Config::for_test(TOKEN, &[("owner@example.com", Role::Admin), ("view@example.com", Role::Viewer)]);
        cfg.modules_off = modules_off.iter().map(|m| m.to_string()).collect();
        super::router(Arc::new(AppState { pool, cfg, db_url: String::new() }), None)
    }

    /// The app with its pool, for checks that run the game's own code on what the console wrote.
    async fn app_pool() -> (axum::Router, sql::DbPool) {
        let _ = tracing_subscriber::fmt().with_test_writer().try_init();
        // the cache in the database, as the server's own tests do
        #[allow(unused_unsafe)]
        unsafe {
            std::env::set_var("UNLIGHT_MEMCACHE", "sqlite")
        };
        let pool = unlight_server::db::fresh_db(":memory:", 1).await.unwrap();
        unlight_server::db::cache::ensure(&pool).await.unwrap();
        unlight_server::db::create_schema(&pool).await.unwrap();
        crate::audit::ensure_table(&pool).await.unwrap();
        sql::raw_sql(
            "INSERT INTO players (id, name, role, state) VALUES (2, 'alice', 0, 0); \
             INSERT INTO avatars (id, name, player_id, gems, level) VALUES (5, 'Alice', 2, 300, 7); \
             INSERT INTO avatar_items (id, name, kind, duration) VALUES (1, '精靈之藥', 0, 0);",
        )
        .execute(&pool)
        .await
        .unwrap();
        let cfg = Config::for_test(TOKEN, &[("owner@example.com", Role::Admin)]);
        (super::router(Arc::new(AppState { pool: pool.clone(), cfg, db_url: String::new() }), None), pool)
    }

    async fn post(app: &axum::Router, path: &str, body: serde_json::Value) -> (StatusCode, String) {
        let req = Request::post(path)
            .header("x-admin-token", TOKEN)
            .header("x-admin-email", "owner@example.com")
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let res = app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let body = res.into_body().collect().await.unwrap().to_bytes();
        (status, String::from_utf8_lossy(&body).into_owned())
    }

    async fn get(app: &axum::Router, path: &str, email: Option<&str>) -> (StatusCode, String) {
        let mut req = Request::get(path);
        if let Some(e) = email {
            req = req.header("x-admin-token", TOKEN).header("x-admin-email", e);
        }
        let res = app.clone().oneshot(req.body(Body::empty()).unwrap()).await.unwrap();
        let status = res.status();
        let body = res.into_body().collect().await.unwrap().to_bytes();
        (status, String::from_utf8_lossy(&body).into_owned())
    }

    #[tokio::test]
    async fn needs_token_and_listed_email() {
        let app = app(&[]).await;
        assert_eq!(get(&app, "/admin/api/me", None).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(get(&app, "/admin/api/me", Some("other@example.com")).await.0, StatusCode::FORBIDDEN);
        let (s, b) = get(&app, "/admin/api/me", Some("Owner@Example.com")).await;
        assert_eq!(s, StatusCode::OK);
        assert!(b.contains("\"role\":\"管理者\""), "{b}");
    }

    #[tokio::test]
    async fn reads_players_without_secrets() {
        let app = app(&[]).await;
        let (s, b) = get(&app, "/admin/api/players?q=ali", Some("view@example.com")).await;
        assert_eq!(s, StatusCode::OK);
        assert!(b.contains("\"total\":1") && b.contains("Alice"), "{b}");
        let (_, b) = get(&app, "/admin/api/players", Some("view@example.com")).await;
        assert!(b.contains("\"total\":1"), "CPU players are left out: {b}");
        let (s, b) = get(&app, "/admin/api/players/2", Some("view@example.com")).await;
        assert_eq!(s, StatusCode::OK);
        assert!(b.contains("PN_LOCK") && !b.contains("SALT") && !b.contains("VERIFIER"), "{b}");
        let (s, b) = get(&app, "/admin/api/avatars/5", Some("view@example.com")).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        for sec in ["decks", "cards", "slots", "items", "parts", "quests", "achievements", "friends", "profounds"] {
            let (s, b) = get(&app, &format!("/admin/api/avatars/5/{sec}"), Some("view@example.com")).await;
            assert_eq!(s, StatusCode::OK, "{sec}: {b}");
        }
    }

    #[tokio::test]
    async fn logs_filter_and_export_is_audited() {
        let app = app(&[]).await;
        let (_, b) = get(&app, "/admin/api/logs/lot?player_id=2&from=2026-12-12&to=2026-12-12", Some("owner@example.com")).await;
        assert!(b.contains("\"total\":1"), "{b}");
        let (_, b) = get(&app, "/admin/api/logs/lot?from=2026-12-13", Some("owner@example.com")).await;
        assert!(b.contains("\"total\":0"), "{b}");
        for kind in ["payment", "quest", "quest_clear", "match", "profound", "invite", "comeback"] {
            let (s, b) = get(&app, &format!("/admin/api/logs/{kind}?player_id=2"), Some("owner@example.com")).await;
            assert_eq!(s, StatusCode::OK, "{kind}: {b}");
        }
        let (s, b) = get(&app, "/admin/api/logs/lot?format=csv", Some("owner@example.com")).await;
        assert_eq!(s, StatusCode::OK);
        assert!(b.starts_with("\u{feff}id,"), "{b}");
        let (_, b) = get(&app, "/admin/api/audit", Some("owner@example.com")).await;
        assert!(b.contains("export_csv") && b.contains("owner@example.com"), "{b}");
        let (s, _) = get(&app, "/admin/api/dashboard", Some("owner@example.com")).await;
        assert_eq!(s, StatusCode::OK);
    }

    #[tokio::test]
    async fn modules_can_be_turned_off() {
        let app = app(&["M12"]).await;
        assert_eq!(get(&app, "/admin/api/logs/lot", Some("owner@example.com")).await.0, StatusCode::NOT_FOUND);
        assert_eq!(get(&app, "/admin/api/players", Some("owner@example.com")).await.0, StatusCode::OK);
    }

    #[tokio::test]
    async fn compensation_merges_dates_and_revokes() {
        let app = app(&[]).await;
        let req = |items: serde_json::Value| {
            serde_json::json!({ "date": "2026-12-12", "items": items, "scope": "list", "targets": "5, Bot, nobody", "reason": "維護補償" })
        };
        let (s, b) = post(&app, "/admin/api/compensation/preview", req(serde_json::json!([{ "kind": "item", "id": 1, "num": 2 }]))).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        assert!(b.contains("\"count\":1") && b.contains("Bot") && b.contains("nobody") && b.contains("精靈之藥"), "CPU avatars are left out: {b}");
        let (s, b) = post(&app, "/admin/api/compensation/preview", req(serde_json::json!([{ "kind": "item", "id": 99, "num": 1 }]))).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{b}");
        let (s, b) = post(&app, "/admin/api/compensation", req(serde_json::json!([{ "kind": "item", "id": 1, "num": 2 }]))).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        let (s, b) = post(&app, "/admin/api/compensation", req(serde_json::json!([{ "kind": "gem", "num": 50 }, { "kind": "chara", "id": 1, "num": 1 }]))).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        let (_, b) = get(&app, "/admin/api/compensation/pending?avatar=5", Some("owner@example.com")).await;
        assert!(b.contains("2026-12-12_3/1/2/0+5/0/50/0+1/1/1/0"), "one entry per date: {b}");
        assert!(b.contains("艾伯李斯特:LV1R") && b.contains("寶石 50"), "{b}");
        // the whole server needs the previewed count
        let all = serde_json::json!({ "date": "2026-12-13", "items": [{ "kind": "gem", "num": 1 }], "scope": "all", "reason": "x" });
        assert_eq!(post(&app, "/admin/api/compensation", all.clone()).await.0, StatusCode::BAD_REQUEST);
        let mut ok = all.clone();
        ok["confirm_count"] = serde_json::json!(1);
        assert_eq!(post(&app, "/admin/api/compensation", ok).await.0, StatusCode::OK);
        let (s, b) = post(&app, "/admin/api/compensation/1/revoke", serde_json::json!({})).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        assert!(b.contains("\"revoked\":1"), "{b}");
        let (_, b) = get(&app, "/admin/api/compensation/pending?avatar=5", Some("owner@example.com")).await;
        assert!(b.contains("2026-12-12_5/0/50/0+1/1/1/0|2026-12-13_5/0/1/0"), "{b}");
        assert_eq!(post(&app, "/admin/api/compensation/1/revoke", serde_json::json!({})).await.0, StatusCode::BAD_REQUEST);
        let (_, b) = get(&app, "/admin/api/compensation", Some("owner@example.com")).await;
        assert!(b.contains("維護補償") && b.contains("\"total\":3"), "{b}");
    }

    #[tokio::test]
    async fn serials_generate_and_void() {
        let app = app(&[]).await;
        let gen = serde_json::json!({ "kind": "item", "item_id": 1, "num": 1, "count": 3, "prefix": "xm", "pass": "1234", "note": "聖誕" });
        let (s, b) = post(&app, "/admin/api/serials/generate", gen).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        let v: serde_json::Value = serde_json::from_str(&b).unwrap();
        assert_eq!(v["serials"].as_array().unwrap().len(), 3);
        assert!(v["serials"][0].as_str().unwrap().starts_with("XM-"));
        let bad = serde_json::json!({ "kind": "item", "item_id": 1, "num": 1, "count": 1, "pass": "abc" });
        assert_eq!(post(&app, "/admin/api/serials/generate", bad).await.0, StatusCode::BAD_REQUEST);
        let (_, b) = get(&app, "/admin/api/serials?state=0", Some("owner@example.com")).await;
        assert!(b.contains("\"total\":3") && b.contains("精靈之藥"), "{b}");
        let (s, b) = post(&app, "/admin/api/serials/1/void", serde_json::json!({})).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        assert_eq!(post(&app, "/admin/api/serials/1/void", serde_json::json!({})).await.0, StatusCode::BAD_REQUEST);
        let (_, b) = post(&app, "/admin/api/serials/batches/1/void", serde_json::json!({})).await;
        assert!(b.contains("\"voided\":2"), "{b}");
        let (_, b) = get(&app, "/admin/api/serials/batches", Some("owner@example.com")).await;
        assert!(b.contains("\"void\":3"), "{b}");
        assert_eq!(post(&app, "/admin/api/serials/1/restore", serde_json::json!({})).await.0, StatusCode::OK);
        let (s, b) = get(&app, "/admin/api/serials/batches/1/csv", Some("owner@example.com")).await;
        assert_eq!(s, StatusCode::OK);
        assert!(b.contains("1234") && b.lines().count() == 4, "{b}");
    }

    #[tokio::test]
    async fn notices_news_and_scripts() {
        let app = app(&[]).await;
        let (_, b) = get(&app, "/admin/api/notices?type=21", Some("view@example.com")).await;
        assert!(b.contains("補償") && b.contains("\"total\":1"), "{b}");
        // readable: names instead of "3_1_2_0", and the account beside the avatar
        assert!(b.contains("2026/12/01 的補償：道具「精靈之藥」×2"), "{b}");
        assert!(b.contains("\"player_name\":\"alice\""), "{b}");
        let (_, b) = get(&app, "/admin/api/avatars/5", Some("view@example.com")).await;
        assert!(b.contains("【補償】2026/12/01 的補償：道具「精靈之藥」×2"), "{b}");
        let (_, b) = get(&app, "/admin/api/notices?type=5", Some("view@example.com")).await;
        assert!(b.contains("\"total\":0"), "{b}");
        assert_eq!(get(&app, "/admin/public/news.xml", None).await.0, StatusCode::NOT_FOUND);
        let news = serde_json::json!({ "news": "<p>你好</p>", "a_date": "2026/12/12 04:00:00", "mainte_date": "3:21:00", "publish": false });
        assert_eq!(post(&app, "/admin/api/news", news.clone()).await.0, StatusCode::OK);
        assert_eq!(get(&app, "/admin/public/news.xml", None).await.0, StatusCode::NOT_FOUND, "a draft is not served");
        let mut publish = news.clone();
        publish["publish"] = serde_json::json!(true);
        assert_eq!(post(&app, "/admin/api/news", publish).await.0, StatusCode::OK);
        let (s, b) = get(&app, "/admin/public/news.xml", None).await;
        assert_eq!(s, StatusCode::OK);
        assert!(b.contains("<![CDATA[<p>你好</p>]]>"), "{b}");
        let (_, b) = get(&app, "/admin/api/scripts", Some("view@example.com")).await;
        assert!(b.contains("update-ranking"), "{b}");
        let (s, b) = post(&app, "/admin/api/scripts/create-event-profound/run", serde_json::json!({})).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{b}");
        let (s, _) = post(&app, "/admin/api/scripts/bp-ranking-reward/run", serde_json::json!({ "give_seal": true })).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "risky scripts need the name typed");
        // a form post from another site
        let req = Request::post("/admin/api/serials/1/void")
            .header("x-admin-token", TOKEN)
            .header("x-admin-email", "owner@example.com")
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::empty())
            .unwrap();
        assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }

    #[tokio::test]
    async fn admin_role_needs_the_name_typed() {
        let app = app(&[]).await;
        let (s, b) = post(&app, "/admin/api/players/2/role", serde_json::json!({ "role": 1, "confirm": "bob" })).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{b}");
        let (s, b) = post(&app, "/admin/api/players/2/role", serde_json::json!({ "role": 1, "confirm": "alice" })).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        let (_, b) = get(&app, "/admin/api/players/2", Some("view@example.com")).await;
        assert!(b.contains("\"role\":1"), "{b}");
        assert_eq!(post(&app, "/admin/api/players/1/role", serde_json::json!({ "role": 1, "confirm": "CPU" })).await.0, StatusCode::BAD_REQUEST, "CPU role stays");
        assert_eq!(post(&app, "/admin/api/players/2/role", serde_json::json!({ "role": 2, "confirm": "alice" })).await.0, StatusCode::BAD_REQUEST);
        let (_, b) = get(&app, "/admin/api/audit", Some("owner@example.com")).await;
        assert!(b.contains("M2"), "{b}");
    }

    #[tokio::test]
    async fn bans_reach_the_gateway_list() {
        let app = app(&[]).await;
        assert_eq!(post(&app, "/admin/api/bans", serde_json::json!({ "kind": "player", "value": "2", "reason": "" })).await.0, StatusCode::BAD_REQUEST, "reason needed");
        assert_eq!(post(&app, "/admin/api/bans", serde_json::json!({ "kind": "player", "value": "1", "reason": "x" })).await.0, StatusCode::BAD_REQUEST, "not CPU");
        assert_eq!(post(&app, "/admin/api/bans", serde_json::json!({ "kind": "ip", "value": "127.0.0.1", "reason": "x" })).await.0, StatusCode::BAD_REQUEST, "not loopback");
        let (s, b) = post(&app, "/admin/api/bans", serde_json::json!({ "kind": "player", "value": "2", "reason": "外掛" })).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        assert_eq!(post(&app, "/admin/api/bans", serde_json::json!({ "kind": "player", "value": "2", "reason": "again" })).await.0, StatusCode::BAD_REQUEST, "already banned");
        assert_eq!(post(&app, "/admin/api/bans", serde_json::json!({ "kind": "ip", "value": "198.51.100.4", "reason": "x" })).await.0, StatusCode::OK);
        // the gateway's view: only with the token
        assert_ne!(get(&app, "/admin/internal/bans", None).await.0, StatusCode::OK);
        let (s, b) = get(&app, "/admin/internal/bans", Some("owner@example.com")).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        assert!(b.contains("198.51.100.4") && b.contains("\"name\":\"alice\"") && b.contains("\"id\":2"), "{b}");
        let seen = serde_json::json!([{ "player_id": 2, "ip": "198.51.100.9" }, { "player_id": 2, "ip": "not an ip" }]);
        let (_, b) = post(&app, "/admin/internal/seen", seen.clone()).await;
        assert!(b.contains("\"stored\":1"), "{b}");
        post(&app, "/admin/internal/seen", seen).await;
        let (_, b) = get(&app, "/admin/api/players/2", Some("view@example.com")).await;
        assert!(b.contains("198.51.100.9") && b.contains("外掛"), "{b}");
        let (_, b) = get(&app, "/admin/api/players?q=198.51.100&by=ip", Some("view@example.com")).await;
        assert!(b.contains("\"total\":1"), "the gateway's IPs are searched: {b}");
        assert_eq!(post(&app, "/admin/api/bans/1/lift", serde_json::json!({})).await.0, StatusCode::OK);
        let (_, b) = get(&app, "/admin/internal/bans", Some("owner@example.com")).await;
        assert!(b.contains("\"players\":[]"), "{b}");
    }

    #[tokio::test]
    async fn channel_edit_schedules_one_restart() {
        #[allow(unused_unsafe)]
        unsafe {
            std::env::set_var("ADMIN_RESTART_DRY", "1")
        };
        let (app, pool) = app_pool().await;
        sql::raw_sql("INSERT INTO channels (id, name, rule, max, port) VALUES (1, 'free', 0, 2000, 12016)").execute(&pool).await.unwrap();
        let (_, b) = get(&app, "/admin/api/channels", Some("owner@example.com")).await;
        assert!(b.contains("\"pending_restart\":null") && b.contains("free"), "{b}");
        let edit = |f: serde_json::Value| serde_json::json!({ "fields": f });
        assert_eq!(post(&app, "/admin/api/channels/1", edit(serde_json::json!({ "host": "x" }))).await.0, StatusCode::BAD_REQUEST, "host is not editable");
        assert_eq!(post(&app, "/admin/api/channels/1", edit(serde_json::json!({ "max": "many" }))).await.0, StatusCode::BAD_REQUEST);
        let (s, b) = post(&app, "/admin/api/channels/1", edit(serde_json::json!({ "max": "1500", "watch_mode": 1, "order": 2, "name": "free" }))).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        assert!(b.contains("\"changed\":3") && b.contains(" 20:00:00"), "next 04:00 Taipei: {b}");
        let row = sql::query("SELECT max, watch_mode, \"order\" FROM channels WHERE id = 1").fetch_one(&pool).await.unwrap();
        assert_eq!((row.try_get::<i64, _>("max").unwrap(), row.try_get::<i64, _>("watch_mode").unwrap(), row.try_get::<i64, _>("order").unwrap()), (1500, 1, 2));
        post(&app, "/admin/api/channels/1", edit(serde_json::json!({ "max": 1600 }))).await;
        let (_, b) = get(&app, "/admin/api/restarts", Some("owner@example.com")).await;
        assert!(b.contains("\"total\":1"), "one pending restart for both edits: {b}");
        assert_eq!(post(&app, "/admin/api/restarts", serde_json::json!({ "when": "now", "confirm": "x" })).await.0, StatusCode::BAD_REQUEST);
        assert_eq!(post(&app, "/admin/api/restarts", serde_json::json!({ "when": "now", "confirm": "重新啟動" })).await.0, StatusCode::OK);
        super::restarts::run_due(&pool).await;
        let (_, b) = get(&app, "/admin/api/restarts", Some("owner@example.com")).await;
        assert!(!b.contains("pending"), "a restart covers the scheduled one: {b}");
        assert_eq!(post(&app, "/admin/api/restarts/1/cancel", serde_json::json!({})).await.0, StatusCode::BAD_REQUEST);
        post(&app, "/admin/api/restarts", serde_json::json!({ "when": "scheduled", "reason": "x" })).await;
        assert_eq!(post(&app, "/admin/api/restarts/3/cancel", serde_json::json!({})).await.0, StatusCode::OK);
    }

    #[tokio::test]
    async fn backup_and_fingerprint() {
        let (app, pool) = app_pool().await;
        let (s, b) = get(&app, "/admin/api/backup/fingerprint", Some("owner@example.com")).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        let v: serde_json::Value = serde_json::from_str(&b).unwrap();
        let tables = v["tables"].as_array().unwrap();
        assert!(tables.iter().any(|t| t["table"] == "avatars" && t["rows"] == 1), "{b}");
        assert!(!tables.iter().any(|t| t["table"].as_str().unwrap().starts_with("admin_")), "{b}");
        // a change shows in the overall fingerprint
        sql::raw_sql("UPDATE avatars SET gems = 301 WHERE id = 5").execute(&pool).await.unwrap();
        let (_, b2) = get(&app, "/admin/api/backup/fingerprint", Some("owner@example.com")).await;
        let v2: serde_json::Value = serde_json::from_str(&b2).unwrap();
        assert_ne!(v["sha256"], v2["sha256"]);
        let req = Request::get("/admin/api/backup/download")
            .header("x-admin-token", TOKEN)
            .header("x-admin-email", "owner@example.com")
            .body(Body::empty())
            .unwrap();
        let res = app.clone().oneshot(req).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let gz = res.into_body().collect().await.unwrap().to_bytes();
        let mut raw = Vec::new();
        std::io::Read::read_to_end(&mut flate2::read::GzDecoder::new(&gz[..]), &mut raw).unwrap();
        let path = std::env::temp_dir().join(format!("adminweb-backup-test-{}.db", std::process::id()));
        std::fs::write(&path, &raw).unwrap();
        let file = unlight_server::db::connect_with(&path.to_string_lossy(), 1).await.unwrap();
        let row = sql::query("SELECT gems FROM avatars WHERE id = 5").fetch_one(&file).await.unwrap();
        assert_eq!(row.try_get::<i64, _>("gems").unwrap(), 301);
        let admin = sql::query("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'admin!_%' ESCAPE '!'").fetch_one(&file).await.unwrap();
        assert_eq!(admin.try_get::<i64, _>("n").unwrap(), 0, "console tables stay out");
        file.close().await;
        let _ = std::fs::remove_file(&path);
        let (s, _) = get(&app, "/admin/api/support/reissue", Some("owner@example.com")).await;
        assert_eq!(s, StatusCode::OK);
    }

    #[tokio::test]
    async fn asset_fixes_only_offline_and_unused() {
        let (app, pool) = app_pool().await;
        sql::raw_sql(
            "UPDATE players SET state = 1, login_at = '2020-01-01 00:00:00' WHERE id = 2; \
             INSERT INTO chara_card_decks (id, avatar_id, name) VALUES (10, 5, 'Binder'); \
             INSERT INTO chara_card_decks (id, avatar_id, name) VALUES (11, 5, 'Deck 1'); \
             INSERT INTO card_inventories (id, chara_card_deck_id, chara_card_id) VALUES (1, 10, 1); \
             INSERT INTO card_inventories (id, chara_card_deck_id, chara_card_id) VALUES (2, 11, 1); \
             INSERT INTO item_inventories (id, avatar_id, avatar_item_id, state) VALUES (1, 5, 1, 0); \
             INSERT INTO item_inventories (id, avatar_id, avatar_item_id, state) VALUES (2, 5, 1, 2); \
             INSERT INTO part_inventories (id, avatar_id, avatar_part_id, used) VALUES (1, 5, 1, 1);",
        )
        .execute(&pool)
        .await
        .unwrap();
        let fix = |v: serde_json::Value| {
            let mut v = v;
            v["reason"] = serde_json::json!("誤發");
            v["confirm"] = serde_json::json!("Alice");
            v
        };
        let gems = fix(serde_json::json!({ "kind": "gems", "gems": 100, "expect": 300 }));
        let (s, b) = post(&app, "/admin/api/avatars/5/assets", gems.clone()).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "online by the login flag: {b}");
        // the gateway's report wins over a stale flag
        assert_eq!(post(&app, "/admin/internal/open", serde_json::json!({ "player_ids": [7] })).await.0, StatusCode::OK);
        let (_, b) = get(&app, "/admin/api/avatars/5", Some("owner@example.com")).await;
        assert!(b.contains("\"online\":false") && b.contains("\"online_by\":\"gateway\""), "{b}");
        let mut wrong = gems.clone();
        wrong["confirm"] = serde_json::json!("alice");
        assert_eq!(post(&app, "/admin/api/avatars/5/assets", wrong).await.0, StatusCode::BAD_REQUEST, "the avatar's name");
        let (s, b) = post(&app, "/admin/api/avatars/5/assets", gems.clone()).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        assert_eq!(post(&app, "/admin/api/avatars/5/assets", gems).await.0, StatusCode::BAD_REQUEST, "the value moved since");
        assert_eq!(post(&app, "/admin/api/avatars/5/assets", fix(serde_json::json!({ "kind": "item", "ids": [1, 2] }))).await.0, StatusCode::BAD_REQUEST, "a used item stays");
        assert_eq!(post(&app, "/admin/api/avatars/5/assets", fix(serde_json::json!({ "kind": "card", "ids": [2] }))).await.0, StatusCode::BAD_REQUEST, "not from a deck");
        assert_eq!(post(&app, "/admin/api/avatars/5/assets", fix(serde_json::json!({ "kind": "part", "ids": [1] }))).await.0, StatusCode::BAD_REQUEST, "a worn part stays");
        assert_eq!(post(&app, "/admin/api/avatars/5/assets", fix(serde_json::json!({ "kind": "item", "ids": [1] }))).await.0, StatusCode::OK);
        assert_eq!(post(&app, "/admin/api/avatars/5/assets", fix(serde_json::json!({ "kind": "card", "ids": [1] }))).await.0, StatusCode::OK);
        let left = sql::query("SELECT (SELECT COUNT(*) FROM item_inventories) AS i, (SELECT COUNT(*) FROM card_inventories) AS c, (SELECT gems FROM avatars WHERE id = 5) AS g")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!((left.try_get::<i64, _>("i").unwrap(), left.try_get::<i64, _>("c").unwrap(), left.try_get::<i64, _>("g").unwrap()), (1, 1, 100));
        let (_, b) = get(&app, "/admin/api/audit", Some("owner@example.com")).await;
        assert!(b.contains("M4") && b.contains("taken"), "{b}");
        // a player the gateway sees is online
        post(&app, "/admin/internal/open", serde_json::json!({ "player_ids": [2] })).await;
        assert_eq!(post(&app, "/admin/api/avatars/5/assets", fix(serde_json::json!({ "kind": "gems", "gems": 1, "expect": 100 }))).await.0, StatusCode::BAD_REQUEST);
        post(&app, "/admin/internal/open", serde_json::json!({ "player_ids": [] })).await;
    }

    #[tokio::test]
    async fn master_preview_and_export() {
        let (app, pool) = app_pool().await;
        sql::raw_sql("INSERT INTO shops (id, shop_type, article_kind, article_id, price) VALUES (1, 0, 0, 1, 500); \
                      INSERT INTO shops (id, shop_type, article_kind, article_id, price) VALUES (2, 0, 0, 2, 1500);")
            .execute(&pool)
            .await
            .unwrap();
        let (_, b) = get(&app, "/admin/api/master", Some("owner@example.com")).await;
        assert!(b.contains("\"table\":\"shops\"") && b.contains("chara_card_requirements"), "{b}");
        assert_eq!(get(&app, "/admin/api/master/players", Some("owner@example.com")).await.0, StatusCode::NOT_FOUND, "game data is not master data");
        let (s, b) = get(&app, "/admin/api/master/shops", Some("owner@example.com")).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        assert!(b.contains("\"total\":2"), "{b}");
        let (s, csv) = get(&app, "/admin/api/master/shops/csv", Some("owner@example.com")).await;
        assert_eq!(s, StatusCode::OK);
        assert!(csv.starts_with("\"id\",") && !csv.contains("updated_at"), "{csv}");
        let pv = |csv: &str| serde_json::json!({ "csv": csv, "use_tcn": true, "empty_zero": true });
        let (s, b) = post(&app, "/admin/api/master/shops/preview", pv(&csv)).await;
        assert_eq!(s, StatusCode::OK, "{b}");
        assert!(b.contains("\"changed\":0") && b.contains("\"added\":0") && b.contains("\"removed\":0"), "the export reads back the same: {b}");
        let edited = csv.replacen(",500,", ",450,", 1) + "3,0,0,5,200,0,0,0,0,0,0\n";
        let (_, b) = post(&app, "/admin/api/master/shops/preview", pv(&edited)).await;
        assert!(b.contains("\"changed\":1") && b.contains("\"added\":1") && b.contains("\"column\":\"price\""), "{b}");
        let (s, b) = post(&app, "/admin/api/master/shops/preview", pv("id,nope\n1,2\n")).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{b}");
        assert!(b.contains("nope"), "{b}");
        assert_eq!(post(&app, "/admin/api/master/shops/preview", pv("id,price,updated_at\n1,2,x\n")).await.0, StatusCode::BAD_REQUEST);
        // Chinese columns and empty numbers
        let (_, b) = post(&app, "/admin/api/master/avatar_items/preview", pv("id,name,name_tcn,kind\n1,薬,精靈之藥,\n")).await;
        assert!(b.contains("\"tcn_replaced\":1") && b.contains("\"zeroed\":1") && b.contains("\"changed\":0"), "{b}");
        let (s, b) = post(&app, "/admin/api/master/shops/import", serde_json::json!({ "csv": csv, "confirm": "shop" })).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{b}");
    }

    #[tokio::test]
    async fn the_game_gives_what_the_console_wrote() {
        let (app, pool) = app_pool().await;
        for items in [serde_json::json!([{ "kind": "item", "id": 1, "num": 2 }]), serde_json::json!([{ "kind": "gem", "num": 50 }])] {
            let req = serde_json::json!({ "date": "2026-12-12", "items": items, "scope": "list", "targets": "5", "reason": "r" });
            assert_eq!(post(&app, "/admin/api/compensation", req).await.0, StatusCode::OK);
        }
        // the Data server's login step (`get_apology_items`)
        let mut ach = unlight_server::db::achievement::Achievements::new(&pool, 5).await.unwrap();
        assert!(ach.get_apology_items().await.unwrap());
        let n = crate::rows::count(&pool, "SELECT COUNT(*) FROM item_inventories WHERE avatar_id = 5 AND avatar_item_id = 1", &[]).await.unwrap();
        assert_eq!(n, 2, "both items of the merged entry were given");
        assert_eq!(crate::rows::count(&pool, "SELECT gems FROM avatars WHERE id = 5", &[]).await.unwrap(), 350);
        let rows = crate::rows::fetch(&pool, "SELECT body FROM avatar_notices WHERE avatar_id = 5", &[]).await.unwrap();
        let body: String = rows[0].try_get::<Option<String>, _>("body").unwrap().unwrap();
        assert_eq!(body, "21:2026/12/12,3_1_2_0,5_0_50_0", "one compensation notice");
        let rows = crate::rows::fetch(&pool, "SELECT body FROM avatar_apologies WHERE avatar_id = 5", &[]).await.unwrap();
        assert_eq!(rows[0].try_get::<Option<String>, _>("body").unwrap().as_deref(), Some(""));
        // nothing left to take back
        let (_, b) = post(&app, "/admin/api/compensation/1/revoke", serde_json::json!({})).await;
        assert!(b.contains("\"revoked\":0"), "{b}");

        // serials: the Lobby's `EventSerial::check`
        let gen = serde_json::json!({ "kind": "item", "item_id": 1, "num": 1, "count": 2, "pass": "42" });
        let (_, b) = post(&app, "/admin/api/serials/generate", gen).await;
        let v: serde_json::Value = serde_json::from_str(&b).unwrap();
        let (s1, s2) = (v["serials"][0].as_str().unwrap(), v["serials"][1].as_str().unwrap());
        use unlight_server::db::live_avatar_money::EventSerial;
        assert!(EventSerial::check(&pool, s1, "41").await.unwrap().is_none(), "wrong pass");
        assert!(EventSerial::check(&pool, s1, "42").await.unwrap().is_some());
        assert!(EventSerial::check(&pool, s1, "42").await.unwrap().is_none(), "used once");
        assert_eq!(post(&app, "/admin/api/serials/2/void", serde_json::json!({})).await.0, StatusCode::OK);
        assert!(EventSerial::check(&pool, s2, "42").await.unwrap().is_none(), "voided");
        assert_eq!(post(&app, "/admin/api/serials/2/restore", serde_json::json!({})).await.0, StatusCode::OK);
        assert!(EventSerial::check(&pool, s2, "42").await.unwrap().is_some(), "restored");
    }
}
