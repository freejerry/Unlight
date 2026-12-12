//! M9: duel channels (`channels`). The lobby's channel list reads the table each time, but the
//! Match server loads its channel's rule and limits on first use and the Game server reads the
//! penalty types when it starts, so an edit asks for a restart (by default at the next 04:00).
//! The console edits existing rows only: a new channel needs its own Match process, which the
//! deployment does not start; host and port columns stay as they are for the same reason.

use axum::extract::{Path, State as S};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use unlight_server::db::sql::{self, Arg};

use crate::audit::{self, Entry};
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::modules::restarts;
use crate::rows::{fetch, object, table};
use crate::State;

pub fn routes() -> Router<State> {
    Router::new().route("/channels", get(list)).route("/channels/{id}", post(update))
}

/// Editable columns: (column, integer, label).
const EDITABLE: &[(&str, bool)] = &[
    ("name", false),
    ("caption", false),
    ("order", true),
    ("rule", true),
    ("max", true),
    ("penalty_type", true),
    ("watch_mode", true),
    ("cost_limit_min", true),
    ("cost_limit_max", true),
    ("cpu_matching_type", true),
    ("cpu_matching_condition", false),
];

async fn list(st: S<State>, op: Operator) -> ApiResult<Json<Value>> {
    op.require(&st, "M9", Tier::Read)?;
    let rows = fetch(&st.pool, "SELECT * FROM channels ORDER BY \"order\", id", &[]).await?;
    let mut t = table(&["id"], &rows);
    t["editable"] = json!(EDITABLE.iter().map(|(c, _)| *c).collect::<Vec<_>>());
    t["pending_restart"] = json!(fetch(&st.pool, "SELECT due_at FROM admin_restarts WHERE state = 'pending' ORDER BY due_at LIMIT 1", &[])
        .await?
        .first()
        .and_then(|r| r.try_get::<Option<String>, _>("due_at").ok().flatten()));
    Ok(Json(t))
}

#[derive(Deserialize)]
struct UpdateReq {
    fields: Map<String, Value>,
    /// "scheduled" (default) or "none" (restart later by hand).
    #[serde(default)]
    restart: String,
}

async fn update(st: S<State>, op: Operator, Path(id): Path<i64>, Json(r): Json<UpdateReq>) -> ApiResult<Json<Value>> {
    op.require(&st, "M9", Tier::Direct)?;
    let before = fetch(&st.pool, "SELECT * FROM channels WHERE id = ?", &[Arg::Int(id)]).await?;
    let before = object(before.first().ok_or_else(|| ApiError::not_found("沒有這個頻道"))?);
    let mut sets = Vec::new();
    let mut args = Vec::new();
    let mut changed = Map::new();
    for (k, v) in &r.fields {
        let Some((col, int)) = EDITABLE.iter().find(|(c, _)| c == k) else {
            return Err(ApiError::bad(format!("欄位 {k} 不能在這裡修改")));
        };
        let arg = if *int {
            let n = v.as_i64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())).ok_or_else(|| ApiError::bad(format!("{k} 要是整數")))?;
            if n < 0 || n > 1_000_000 {
                return Err(ApiError::bad(format!("{k} 超出範圍")));
            }
            Arg::Int(n)
        } else {
            let s = v.as_str().ok_or_else(|| ApiError::bad(format!("{k} 要是文字")))?.to_string();
            if s.chars().count() > 200 {
                return Err(ApiError::bad(format!("{k} 太長")));
            }
            Arg::Text(s)
        };
        let old = before.get(*col).cloned().unwrap_or(Value::Null);
        let new_json = match &arg {
            Arg::Int(n) => json!(n),
            Arg::Text(s) => json!(s),
            _ => Value::Null,
        };
        if old == new_json {
            continue;
        }
        changed.insert(col.to_string(), json!({ "before": old, "after": new_json }));
        // `order` is a reserved word: quoted like the server's own queries
        sets.push(if *col == "order" { "\"order\" = ?".to_string() } else { format!("{col} = ?") });
        args.push(arg);
    }
    if sets.is_empty() {
        return Ok(Json(json!({ "changed": 0 })));
    }
    sets.push("updated_at = ?".into());
    args.push(Arg::Text(unlight_server::time::format(unlight_server::time::now())));
    args.push(Arg::Int(id));
    let mut q = sql::query(&format!("UPDATE channels SET {} WHERE id = ?", sets.join(", ")));
    for a in args {
        q = q.bind(a);
    }
    q.execute(&st.pool).await?;
    let due = if r.restart == "none" {
        None
    } else {
        Some(restarts::ensure_scheduled(&st.pool, st.cfg.tz_offset_hours, &op.email, &format!("頻道 #{id} 修改")).await?)
    };
    audit::record(
        &st.pool,
        Entry { email: &op.email, module: "M9", action: "update", target: format!("頻道 #{id}"), detail: json!({ "changed": changed, "restart_at": due }), result: "ok" },
    )
    .await?;
    Ok(Json(json!({ "changed": changed.len(), "restart_at": due })))
}
