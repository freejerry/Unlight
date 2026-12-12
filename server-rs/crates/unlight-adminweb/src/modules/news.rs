//! M8: the news file (`/public/news.xml`), which the client reads itself: the title page news,
//! the lobby "update news" notice and the maintenance ticker. The original edited the static
//! file by hand. The console keeps every saved version in `admin_news` and serves the newest
//! published one at `/admin/public/news.xml`; the game site's Pages function
//! (`admin-web/game-site/functions/public/news.xml.js`) answers `/public/news.xml` with it and
//! falls back to the static file when the console has none or cannot be reached.
//!
//! The file is written in the original's own layout (`app/client/public/news.xml.orig`).

use axum::extract::{Path, State as S};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use unlight_server::db::sql::{self, Arg, DbPool};

use crate::audit::{self, Entry};
use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::rows::{fetch, int, object};
use crate::State;

pub fn routes() -> Router<State> {
    Router::new().route("/news", get(current).post(save)).route("/news/{id}", get(version)).route("/news/{id}/publish", post(republish))
}

#[derive(Deserialize, Serialize, Default, Clone)]
pub struct Fields {
    /// `<annouce>`: the maintenance ticker; `__TIME__` becomes the time of `a_date`.
    #[serde(default)]
    pub announce: String,
    /// `<a_date>`: `YYYY/MM/DD HH:MM:SS`, or empty.
    #[serde(default)]
    pub a_date: String,
    /// `<mainte_date>`: weekly maintenance, `weekday(0 = Sunday):HH:MM`, or empty.
    #[serde(default)]
    pub mainte_date: String,
    /// `<news>`: Flash HTML text (`p`, `b`, `font color`, `li`, `br`, `textformat`).
    #[serde(default)]
    pub news: String,
}

#[derive(Deserialize)]
struct SaveReq {
    #[serde(flatten)]
    fields: Fields,
    #[serde(default)]
    note: String,
    #[serde(default)]
    publish: bool,
}

fn cdata(s: &str) -> String {
    format!("<![CDATA[{}]]>", s.replace("]]>", "]]]]><![CDATA[>"))
}

fn check(f: &Fields) -> Result<(), ApiError> {
    let a = f.a_date.trim();
    if !a.is_empty() && chrono::NaiveDateTime::parse_from_str(a, "%Y/%m/%d %H:%M:%S").is_err() {
        return Err(ApiError::bad("公告時間格式要是 YYYY/MM/DD HH:MM:SS"));
    }
    let m = f.mainte_date.trim();
    if !m.is_empty() {
        let p: Vec<&str> = m.split(':').collect();
        let ok = p.len() == 3
            && p[0].parse::<u8>().is_ok_and(|d| d <= 6)
            && p[1].parse::<u8>().is_ok_and(|h| h <= 23)
            && p[2].len() == 2
            && p[2].parse::<u8>().is_ok_and(|x| x <= 59);
        if !ok {
            return Err(ApiError::bad("定期維護格式要是 星期(0=日…6=六):HH:MM，例如 3:21:00"));
        }
    }
    if f.news.len() + f.announce.len() > 200_000 {
        return Err(ApiError::bad("內容太長"));
    }
    Ok(())
}

/// The file, in the original's layout.
pub fn build(f: &Fields) -> String {
    format!(
        "<XML>\n  <!-- アナウンスファイル -->\n  <annouce>\n    {}\n  </annouce>\n  <a_date>\n    {}\n  </a_date>\n  \
         <!-- 日:0, 月:1, 火:2,水:3,木:4,金:5,土:6 -->\n  <mainte_date>{}</mainte_date>\n  <!-- ニュースファイル -->\n\n  \
         <news>\n    {}\n  </news>\n</XML>\n",
        cdata(&f.announce),
        f.a_date.trim(),
        f.mainte_date.trim(),
        cdata(&f.news)
    )
}

async fn latest_published(pool: &DbPool) -> sql::Result<Option<sql::Row>> {
    Ok(fetch(pool, "SELECT * FROM admin_news WHERE published = 1 ORDER BY id DESC LIMIT 1", &[]).await?.into_iter().next())
}

fn with_fields(r: &sql::Row) -> Value {
    let mut o = object(r);
    let f: Value = o.get("fields").and_then(Value::as_str).and_then(|s| serde_json::from_str(s).ok()).unwrap_or(Value::Null);
    o.insert("fields".into(), f);
    Value::Object(o)
}

async fn current(st: S<State>, op: Operator) -> ApiResult<Json<Value>> {
    op.require(&st, "M8", Tier::Read)?;
    let cur = latest_published(&st.pool).await?.map(|r| with_fields(&r));
    let hist: Vec<Value> = fetch(&st.pool, "SELECT id, at, email, note, published FROM admin_news ORDER BY id DESC LIMIT 30", &[])
        .await?
        .iter()
        .map(|r| Value::Object(object(r)))
        .collect();
    Ok(Json(json!({ "current": cur, "history": hist })))
}

async fn version(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M8", Tier::Read)?;
    let rows = fetch(&st.pool, "SELECT * FROM admin_news WHERE id = ?", &[Arg::Int(id)]).await?;
    let r = rows.first().ok_or_else(|| ApiError::not_found("沒有這個版本"))?;
    Ok(Json(with_fields(r)))
}

async fn insert(st: &State, email: &str, note: &str, f: &Fields, publish: bool) -> ApiResult<i64> {
    sql::query("INSERT INTO admin_news (at, email, note, fields, xml, published) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(audit::now_text())
        .bind(email)
        .bind(note)
        .bind(serde_json::to_string(f).unwrap_or_default())
        .bind(build(f))
        .bind(i64::from(publish))
        .execute(&st.pool)
        .await?;
    let rows = fetch(&st.pool, "SELECT MAX(id) AS id FROM admin_news WHERE email = ?", &[Arg::Text(email.into())]).await?;
    Ok(rows.first().map_or(0, |r| int(r, "id")))
}

async fn save(st: S<State>, op: Operator, Json(r): Json<SaveReq>) -> ApiResult<Json<Value>> {
    op.require(&st, "M8", Tier::Entry)?;
    check(&r.fields)?;
    let id = insert(&st, &op.email, r.note.trim(), &r.fields, r.publish).await?;
    audit::record(
        &st.pool,
        Entry {
            email: &op.email,
            module: "M8",
            action: if r.publish { "publish" } else { "draft" },
            target: format!("公告版本 #{id}"),
            detail: json!({ "note": r.note.trim() }),
            result: "ok",
        },
    )
    .await?;
    Ok(Json(json!({ "id": id, "published": r.publish })))
}

/// Publishes an older version again, as a new version.
async fn republish(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M8", Tier::Entry)?;
    let rows = fetch(&st.pool, "SELECT fields FROM admin_news WHERE id = ?", &[Arg::Int(id)]).await?;
    let r = rows.first().ok_or_else(|| ApiError::not_found("沒有這個版本"))?;
    let f: Fields = r.try_get::<Option<String>, _>("fields").ok().flatten().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    let new = insert(&st, &op.email, &format!("重新發布 #{id}"), &f, true).await?;
    audit::record(&st.pool, Entry { email: &op.email, module: "M8", action: "publish", target: format!("公告版本 #{new}"), detail: json!({ "from": id }), result: "ok" })
        .await?;
    Ok(Json(json!({ "id": new })))
}

/// `GET /admin/public/news.xml`: no sign-in, the newest published file or 404.
pub async fn public_xml(st: S<State>) -> Response {
    if !st.cfg.module_on("M8") {
        return StatusCode::NOT_FOUND.into_response();
    }
    match latest_published(&st.pool).await {
        Ok(Some(r)) => {
            let xml: String = r.try_get::<Option<String>, _>("xml").ok().flatten().unwrap_or_default();
            ([(header::CONTENT_TYPE, "application/xml; charset=utf-8"), (header::CACHE_CONTROL, "public, max-age=60")], xml).into_response()
        }
        Ok(None) => StatusCode::NOT_FOUND.into_response(),
        Err(e) => {
            tracing::error!("news.xml: {e}");
            StatusCode::SERVICE_UNAVAILABLE.into_response()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_and_checks() {
        let f = Fields { announce: "x]]>y".into(), a_date: "2026/12/12 04:00:00".into(), mainte_date: "3:21:00".into(), news: "<p>hi</p>".into() };
        let x = build(&f);
        assert!(x.contains("<![CDATA[x]]]]><![CDATA[>y]]>"));
        assert!(x.contains("<mainte_date>3:21:00</mainte_date>"));
        assert!(check(&f).is_ok());
        assert!(check(&Fields { a_date: "2026-12-12".into(), ..Default::default() }).is_err());
        assert!(check(&Fields { mainte_date: "7:21:00".into(), ..Default::default() }).is_err());
    }
}
