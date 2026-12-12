//! The console's modules. Each module owns its routes and checks its own permission; they share
//! only the core (who is calling, the audit log, rows and paging). `ADMIN_MODULES_OFF` turns
//! modules off by id.

use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};

use crate::auth::{Operator, Tier};
use crate::error::ApiResult;
use crate::State;

mod avatars;
mod core;
mod dashboard;
mod logs;
mod players;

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
    ModuleInfo { id: "M4", name: "角色資產修正", level: "B", phase: 4, ready: false },
    ModuleInfo { id: "M5", name: "補償發獎", level: "A", phase: 2, ready: false },
    ModuleInfo { id: "M6", name: "遊戲內通知", level: "A", phase: 2, ready: false },
    ModuleInfo { id: "M7", name: "序號管理", level: "A", phase: 2, ready: false },
    ModuleInfo { id: "M8", name: "公告編輯", level: "A", phase: 2, ready: false },
    ModuleInfo { id: "M9", name: "對戰頻道", level: "B", phase: 3, ready: false },
    ModuleInfo { id: "M10", name: "排行與營運腳本", level: "A", phase: 2, ready: false },
    ModuleInfo { id: "M11", name: "主資料檢視與更新", level: "B", phase: 4, ready: false },
    ModuleInfo { id: "M12", name: "紀錄查詢", level: "R", phase: 1, ready: true },
    ModuleInfo { id: "M13", name: "客服與備份", level: "R、A", phase: 3, ready: false },
];

pub fn router(st: State, ui_dir: Option<std::path::PathBuf>) -> Router {
    let api = Router::new()
        .route("/me", get(me))
        .merge(core::routes())
        .merge(dashboard::routes())
        .merge(players::routes())
        .merge(avatars::routes())
        .merge(logs::routes())
        .fallback(|| async { crate::ApiError::not_found("沒有這個 API") });
    let app = Router::new().nest("/admin/api", api).with_state(st);
    match ui_dir {
        Some(dir) => crate::ui::serve(app, dir),
        None => app,
    }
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
        let pool = unlight_server::db::fresh_db(":memory:", 1).await.unwrap();
        unlight_server::db::create_schema(&pool).await.unwrap();
        crate::audit::ensure_table(&pool).await.unwrap();
        sql::raw_sql(
            "INSERT INTO players (id, name, email, salt, verifier, role, state, last_ip, penalty, created_at) \
             VALUES (2, 'alice', 'a@example.com', 'SALT', 'VERIFIER', 0, 1, '203.0.113.5', 128, '2026-12-01 00:00:00'); \
             INSERT INTO players (id, name, role, state) VALUES (1, 'CPU', 4, 0); \
             INSERT INTO avatars (id, name, player_id, gems, level) VALUES (5, 'Alice', 2, 300, 7); \
             INSERT INTO lot_logs (id, player_id, lot_type, description, created_at) VALUES (1, 2, 0, 'x', '2026-12-11 17:00:00'); \
             INSERT INTO lot_logs (id, player_id, lot_type, description, created_at) VALUES (2, 9, 0, 'y', '2026-12-10 00:00:00');",
        )
        .execute(&pool)
        .await
        .unwrap();
        let mut cfg = Config::for_test(TOKEN, &[("owner@example.com", Role::Admin), ("view@example.com", Role::Viewer)]);
        cfg.modules_off = modules_off.iter().map(|m| m.to_string()).collect();
        super::router(Arc::new(AppState { pool, cfg }), None)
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
}
