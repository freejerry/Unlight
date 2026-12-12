//! Command line and environment settings.

pub struct Args {
    /// The game database, as the servers' `--db` / `UNLIGHT_DB`.
    pub db: String,
    /// Where the API listens. A loopback address: the gateway forwards to it.
    pub bind: String,
    /// A folder with the console's pages, served at `/` (local use; deployed pages are on Cloudflare Pages).
    pub ui_dir: Option<std::path::PathBuf>,
    /// No token or e-mail check, every request acts as `ADMIN_DEV_EMAIL`. Local testing only.
    pub insecure_dev: bool,
}

impl Args {
    pub fn from_env() -> anyhow::Result<Args> {
        let mut db = std::env::var("UNLIGHT_DB").ok();
        let mut bind = std::env::var("ADMIN_BIND").unwrap_or_else(|_| "127.0.0.1:12300".into());
        let mut ui_dir = std::env::var("ADMIN_UI_DIR").ok().filter(|s| !s.is_empty()).map(Into::into);
        let mut insecure_dev = false;
        let mut it = std::env::args().skip(1);
        while let Some(a) = it.next() {
            match a.as_str() {
                "--db" => db = it.next(),
                "--bind" => bind = it.next().ok_or_else(|| anyhow::anyhow!("--bind needs an address"))?,
                "--ui-dir" => ui_dir = it.next().map(Into::into),
                "--insecure-dev" => insecure_dev = true,
                "-h" | "--help" => {
                    println!(
                        "unlight-adminweb [--db URL] [--bind 127.0.0.1:12300] [--ui-dir DIR] [--insecure-dev]\n\
                         env: UNLIGHT_DB, ADMIN_BIND, ADMIN_TOKEN, ADMIN_USERS, ADMIN_MODULES_OFF, ADMIN_UI_DIR,\n\
                         ADMIN_DB_QUOTA_MB, ADMIN_TZ_OFFSET_HOURS, ADMIN_SERVICE_PORTS, UNLIGHT_MEMCACHE"
                    );
                    std::process::exit(0);
                }
                other => anyhow::bail!("unknown argument {other}"),
            }
        }
        let db = db.ok_or_else(|| anyhow::anyhow!("set --db or UNLIGHT_DB"))?;
        if insecure_dev {
            let ip: std::net::SocketAddr = bind.parse()?;
            anyhow::ensure!(ip.ip().is_loopback(), "--insecure-dev only on a loopback address");
        }
        Ok(Args { db, bind, ui_dir, insecure_dev })
    }
}
