//! M0: the audit log, read back.

use axum::extract::{Query, State as S};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::Value;

use crate::auth::{Operator, Tier};
use crate::error::ApiResult;
use crate::rows::{paged, PageQ};
use crate::State;

pub fn routes() -> Router<State> {
    Router::new().route("/audit", get(audit_list))
}

async fn audit_list(st: S<State>, op: Operator, Query(p): Query<PageQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M0", Tier::Read)?;
    let t = paged(
        &st.pool,
        "id, at, email, module, action, target, detail, result",
        "FROM admin_audit_logs",
        "id DESC",
        &[],
        &p,
        &["id", "at", "email", "module", "action", "target", "detail", "result"],
    )
    .await?;
    Ok(Json(t))
}
