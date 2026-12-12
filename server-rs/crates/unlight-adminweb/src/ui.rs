//! Serving the console's built pages (`admin-web/build.py` output) from a folder, for local use.
//! The deployed pages are on Cloudflare Pages; this keeps local testing to one process and one
//! origin. `ADMIN_GAME_ASSETS` names a folder holding the game's `source-login/` art, served at
//! `/source-login/` so a local build can use `--asset-base http://127.0.0.1:<port>/`.

use std::path::{Component, Path as FsPath, PathBuf};

use axum::extract::Path;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;

pub fn serve(app: Router, dir: PathBuf) -> Router {
    let index = dir.clone();
    let game = std::env::var("ADMIN_GAME_ASSETS").ok().filter(|s| !s.is_empty()).map(PathBuf::from);
    app.route("/", get(move || file(index.clone(), "index.html".into()))).route(
        "/{*path}",
        get(move |Path(path): Path<String>| {
            let root = match (&game, path.starts_with("source-login/")) {
                (Some(g), true) => g.clone(),
                _ => dir.clone(),
            };
            file(root, path)
        }),
    )
}

async fn file(root: PathBuf, path: String) -> Response {
    let kind = match path.rsplit_once('.').map(|(_, e)| e) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json",
        Some("png") => "image/png",
        Some("svg") => "image/svg+xml",
        Some("woff") => "font/woff",
        None if path.starts_with("source-login/assets/starter-parts/") => "image/png",
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let rel = FsPath::new(&path);
    if !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return StatusCode::NOT_FOUND.into_response();
    }
    match tokio::fs::read(root.join(rel)).await {
        Ok(body) => ([(header::CONTENT_TYPE, kind), (header::CACHE_CONTROL, "no-store")], body).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
