//! M10: the original operator scripts (`app/server/script/*.rb`), run as the Rust
//! `unlight-admin` subcommands with the answers an operator would type, one at a time. The
//! whole output is kept. Like the originals, every run empties memcached first (constants.rb
//! does `CACHE.flush_all` when a script loads).

use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use axum::extract::{Path, Query, State as S};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use unlight_server::db::sql::{self, Arg};

use crate::audit::{self, Entry};
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::rows::{count, fetch, object, paged, PageQ};
use crate::State;

const OUTPUT_MAX: usize = 256 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30 * 60);

static RUNNING: AtomicBool = AtomicBool::new(false);

struct Script {
    id: &'static str,
    name: &'static str,
    about: &'static str,
    /// Why it cannot be run from the console, for the ones listed only to say so.
    off: Option<&'static str>,
    risky: bool,
}

const SCRIPTS: &[Script] = &[
    Script {
        id: "update-ranking",
        name: "更新排行",
        about: "update_ranking.rb：重算每週對戰排行、預估排行與活動總排行。",
        off: None,
        risky: false,
    },
    Script {
        id: "extend-limit",
        name: "延長期限",
        about: "extend_limit.rb：把所有特賣期限、限時部件期限、渦的期限各延長指定小時數（0 表示不延長該項）。",
        off: None,
        risky: false,
    },
    Script {
        id: "bp-ranking-reward",
        name: "BP 排行發獎與賽季重置",
        about: "bp_ranking_reward.rb：依 BP 排名發武器與追加獎勵、發冥府印章，並可重置所有角色 BP 與總合排行。重置不能復原。",
        off: None,
        risky: true,
    },
    Script {
        id: "create-event-profound",
        name: "建立活動渦",
        about: "create_event_profound.rb",
        off: Some("原版旗標 PRF_AUTO_CREATE_EVENT_FLAG 為關閉，執行不會做任何事。"),
        risky: false,
    },
    Script {
        id: "ranking-event-reward",
        name: "迷你 Raid 活動獎勵",
        about: "ranking_event_reward.rb",
        off: Some("原版寫死 2016 年 9 月的活動期間，而且只列出名單不發獎。"),
        risky: false,
    },
    Script {
        id: "event-ranking-reward",
        name: "活動排行發獎",
        about: "event_ranking_reward.rb",
        off: Some("原版腳本執行時一定出錯中止（照原版移植），不會發獎。"),
        risky: false,
    },
];

pub fn routes() -> Router<State> {
    Router::new()
        .route("/scripts", get(list))
        .route("/scripts/runs", get(runs))
        .route("/scripts/runs/{id}", get(run_detail))
        .route("/scripts/{id}/run", post(start))
}

async fn list(st: S<State>, op: Operator) -> ApiResult<Json<Value>> {
    op.require(&st, "M10", Tier::Read)?;
    let list: Vec<Value> =
        SCRIPTS.iter().map(|s| json!({ "id": s.id, "name": s.name, "about": s.about, "off": s.off, "risky": s.risky })).collect();
    Ok(Json(json!({ "scripts": list, "running": RUNNING.load(Ordering::SeqCst) })))
}

async fn runs(st: S<State>, op: Operator, Query(p): Query<PageQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M10", Tier::Read)?;
    let cols = ["id", "at", "email", "script", "input", "status", "exit_code", "finished_at"];
    Ok(Json(paged(&st.pool, &cols.join(", "), "FROM admin_script_runs", "id DESC", &[], &p, &cols).await?))
}

async fn run_detail(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M10", Tier::Read)?;
    let rows = fetch(&st.pool, "SELECT * FROM admin_script_runs WHERE id = ?", &[Arg::Int(id)]).await?;
    let r = rows.first().ok_or_else(|| ApiError::not_found("沒有這次執行"))?;
    Ok(Json(Value::Object(object(r))))
}

#[derive(Deserialize, Default)]
struct RunReq {
    // extend-limit
    sale_hours: Option<i64>,
    part_hours: Option<i64>,
    profound_hours: Option<i64>,
    // bp-ranking-reward
    top: Option<i64>,
    weapon_id: Option<i64>,
    #[serde(default)]
    give_weapon: bool,
    #[serde(default)]
    rank_list: String,
    #[serde(default)]
    reward_list: String,
    #[serde(default)]
    give_extra: bool,
    #[serde(default)]
    give_seal: bool,
    #[serde(default)]
    reset_bp: bool,
    #[serde(default)]
    reset_total: bool,
    /// The script's name typed again, for the risky ones.
    #[serde(default)]
    confirm: String,
}

fn yn(b: bool) -> &'static str {
    if b {
        "y"
    } else {
        "n"
    }
}

/// The lines an operator would type, in the script's order.
fn answers(id: &str, r: &RunReq) -> Result<String, ApiError> {
    let hours = |h: Option<i64>| -> Result<String, ApiError> {
        match h.unwrap_or(0) {
            0 => Ok("n\n".into()),
            h @ 1..=720 => Ok(format!("y\n{h}\n")),
            _ => Err(ApiError::bad("小時數要在 0 到 720 之間")),
        }
    };
    Ok(match id {
        "update-ranking" => String::new(),
        // extend_sale, then the parts, then the vortices: each asks y/n, then the hours
        "extend-limit" => {
            let s = hours(r.sale_hours)? + &hours(r.part_hours)? + &hours(r.profound_hours)?;
            if s == "n\nn\nn\n" {
                return Err(ApiError::bad("至少要延長一項"));
            }
            s
        }
        "bp-ranking-reward" => {
            if r.give_weapon && (r.top.unwrap_or(0) < 1 || r.weapon_id.unwrap_or(0) < 1) {
                return Err(ApiError::bad("發武器要填名次（1 以上）與武器卡 ID"));
            }
            let clean = |s: &str, ok: &dyn Fn(char) -> bool| -> Result<String, ApiError> {
                let s = s.trim();
                if s.chars().all(ok) {
                    Ok(s.to_string())
                } else {
                    Err(ApiError::bad("名次區間或獎勵格式有不允許的字元"))
                }
            };
            let ranks = clean(&r.rank_list, &|c| c.is_ascii_digit() || c == ',')?;
            let rewards = clean(&r.reward_list, &|c| c.is_ascii_digit() || matches!(c, ',' | '/' | '-'))?;
            if r.give_extra && (ranks.is_empty() || rewards.is_empty()) {
                return Err(ApiError::bad("追加獎勵要填名次區間與獎勵內容"));
            }
            format!(
                "y\n{}\n{}\n{}\n{ranks}\n{rewards}\n{}\n{}\n{}\n{}\n",
                r.top.unwrap_or(0),
                r.weapon_id.unwrap_or(0),
                yn(r.give_weapon),
                yn(r.give_extra),
                yn(r.give_seal),
                yn(r.reset_bp),
                yn(r.reset_total)
            )
        }
        _ => return Err(ApiError::not_found("沒有這個腳本")),
    })
}

fn script_bin() -> std::path::PathBuf {
    if let Some(p) = std::env::var_os("ADMIN_SCRIPT_BIN").filter(|p| !p.is_empty()) {
        let p = std::path::PathBuf::from(p);
        // absolute, since a master data import runs in its own working folder
        return std::fs::canonicalize(&p).unwrap_or(p);
    }
    let exe = std::env::current_exe().unwrap_or_default();
    exe.with_file_name("unlight-admin")
}

/// Held while a script (or a master data import) runs: one at a time.
pub struct Release;

/// The script lock, if no other script is running.
pub fn lock() -> Option<Release> {
    (!RUNNING.swap(true, Ordering::SeqCst)).then_some(Release)
}

impl Drop for Release {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

async fn start(st: S<State>, op: Operator, Path(id): Path<String>, body: Option<Json<RunReq>>) -> ApiResult<Json<Value>> {
    op.require(&st, "M10", Tier::Entry)?;
    let r = body.map(|b| b.0).unwrap_or_default();
    let script = SCRIPTS.iter().find(|s| s.id == id).ok_or_else(|| ApiError::not_found("沒有這個腳本"))?;
    if let Some(why) = script.off {
        return Err(ApiError::bad(why));
    }
    if script.risky && r.confirm.trim() != script.name {
        return Err(ApiError::bad(format!("請輸入「{}」確認", script.name)));
    }
    let input = answers(&id, &r)?;
    let release = lock().ok_or_else(|| ApiError::bad("已有腳本在執行，請等它結束"))?;
    sql::query("INSERT INTO admin_script_runs (at, email, script, input, status, output) VALUES (?, ?, ?, ?, 'running', '')")
        .bind(audit::now_text())
        .bind(&op.email)
        .bind(&id)
        .bind(&input)
        .execute(&st.pool)
        .await?;
    let run = count(&st.pool, "SELECT MAX(id) FROM admin_script_runs WHERE email = ?", &[Arg::Text(op.email.clone())]).await?;
    audit::record(
        &st.pool,
        Entry { email: &op.email, module: "M10", action: "run", target: id.clone(), detail: json!({ "run": run, "input": input }), result: "started" },
    )
    .await?;
    let st2 = st.0.clone();
    tokio::spawn(async move {
        let _release = release;
        let (status, code, output) = execute(&st2.db_url, &id, &input).await;
        let r = sql::query("UPDATE admin_script_runs SET status = ?, exit_code = ?, output = ?, finished_at = ? WHERE id = ?")
            .bind(status)
            .bind(code)
            .bind(output)
            .bind(audit::now_text())
            .bind(run)
            .execute(&st2.pool)
            .await;
        if let Err(e) = r {
            tracing::error!("script run {run}: {e}");
        }
    });
    Ok(Json(json!({ "run": run })))
}

/// Runs one script; (status, exit code, stdout and stderr).
async fn execute(db: &str, id: &str, input: &str) -> (&'static str, Option<i64>, String) {
    run_admin(db, id, input, None).await
}

/// `unlight-admin <id>` with `input` on stdin, in `dir` when given.
pub async fn run_admin(db: &str, id: &str, input: &str, dir: Option<&std::path::Path>) -> (&'static str, Option<i64>, String) {
    let mut cmd = tokio::process::Command::new(script_bin());
    if let Some(d) = dir {
        cmd.current_dir(d);
    }
    cmd.arg(id).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    if !db.is_empty() {
        // in the environment, not on the command line, where `ps` would show the password
        cmd.env("UNLIGHT_DB", db);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return ("failed", None, format!("無法啟動 unlight-admin：{e}")),
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(input.as_bytes()).await;
    }
    let mut out = child.stdout.take().unwrap();
    let mut err = child.stderr.take().unwrap();
    let work = async {
        let (mut a, mut b) = (Vec::new(), Vec::new());
        let _ = tokio::join!(out.read_to_end(&mut a), err.read_to_end(&mut b));
        let status = child.wait().await;
        (a, b, status)
    };
    match tokio::time::timeout(TIMEOUT, work).await {
        Ok((a, b, status)) => {
            let mut text = String::from_utf8_lossy(&a).into_owned();
            if !b.is_empty() {
                text.push_str("\n--- stderr ---\n");
                text.push_str(&String::from_utf8_lossy(&b));
            }
            if text.len() > OUTPUT_MAX {
                let mut cut = OUTPUT_MAX;
                while !text.is_char_boundary(cut) {
                    cut -= 1;
                }
                text.truncate(cut);
                text.push_str("\n…（輸出過長，已截斷）");
            }
            let code = status.ok().and_then(|s| s.code()).map(i64::from);
            (if code == Some(0) { "ok" } else { "failed" }, code, text)
        }
        Err(_) => ("timeout", None, "執行超過 30 分鐘，已中止".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_answers() {
        let r = RunReq { sale_hours: Some(2), profound_hours: Some(1), ..Default::default() };
        assert_eq!(answers("extend-limit", &r).unwrap(), "y\n2\nn\ny\n1\n");
        assert!(answers("extend-limit", &RunReq::default()).is_err());
        let r = RunReq { give_seal: true, reset_bp: true, ..Default::default() };
        assert_eq!(answers("bp-ranking-reward", &r).unwrap(), "y\n0\n0\nn\n\n\nn\ny\ny\nn\n");
        let r = RunReq { give_extra: true, rank_list: "10,20".into(), reward_list: "2/5005/2/0-3/9/2/0,1/10021/1/0".into(), ..Default::default() };
        assert!(answers("bp-ranking-reward", &r).unwrap().contains("\n10,20\n2/5005/2/0-3/9/2/0,1/10021/1/0\ny\n"));
        let bad = RunReq { give_extra: true, rank_list: "1;rm".into(), reward_list: "1".into(), ..Default::default() };
        assert!(answers("bp-ranking-reward", &bad).is_err());
    }
}
