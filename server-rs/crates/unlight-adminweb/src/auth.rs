//! Who may call the API, and what each role may do.
//!
//! Two doors. Cloudflare Access lets only listed e-mail addresses reach the console's pages and its
//! Pages function; the function forwards each call with the shared `ADMIN_TOKEN` and the e-mail
//! Access verified (`X-Admin-Email`). Here the token must match and the e-mail must be in
//! `ADMIN_USERS`, which also gives the role.

use std::collections::HashSet;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use subtle::ConstantTimeEq as _;

use crate::error::ApiError;
use crate::State;

/// What a write does to the game (the spec's levels). Reads are `Read`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tier {
    /// Only queries.
    Read,
    /// Writes into a field the original server itself reads (compensation, notices, serials, scripts).
    Entry,
    /// Changes game data directly.
    Direct,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Admin,
    Operator,
    Viewer,
}

impl Role {
    fn parse(s: &str) -> Option<Role> {
        match s.trim().to_ascii_lowercase().as_str() {
            "admin" => Some(Role::Admin),
            "operator" => Some(Role::Operator),
            "viewer" => Some(Role::Viewer),
            _ => None,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Role::Admin => "管理者",
            Role::Operator => "營運",
            Role::Viewer => "檢視者",
        }
    }
    pub fn allows(self, t: Tier) -> bool {
        match t {
            Tier::Read => true,
            Tier::Entry => self != Role::Viewer,
            Tier::Direct => self == Role::Admin,
        }
    }
}

pub struct Config {
    token: Option<String>,
    users: Vec<(String, Role)>,
    pub modules_off: HashSet<String>,
    pub insecure_dev: Option<String>,
    pub db_quota_mb: f64,
    pub tz_offset_hours: i64,
    pub service_ports: Vec<(String, u16)>,
    pub memcache: Option<String>,
}

/// The ports `deploy/render/start.sh` starts the services on.
const DEFAULT_PORTS: &str = "auth:12001,lobby:12002,data:12003,game:12004,quest:12005,global-chat:12020,match:12016,\
chat:12010,watch:12080,raid:12050,raid-rank:12070,raid-chat:12090,raid-data:12100";

impl Config {
    pub fn from_env(insecure_dev: bool) -> anyhow::Result<Config> {
        let env = |k: &str| std::env::var(k).ok().filter(|v| !v.trim().is_empty());
        let token = env("ADMIN_TOKEN");
        if !insecure_dev {
            let t = token.as_deref().ok_or_else(|| anyhow::anyhow!("set ADMIN_TOKEN (at least 32 characters)"))?;
            anyhow::ensure!(t.len() >= 32, "ADMIN_TOKEN must be at least 32 characters");
        }
        // "a@example.com:admin,b@example.com:viewer"; a bare address is an admin
        let mut users = Vec::new();
        for entry in env("ADMIN_USERS").unwrap_or_default().split(',').filter(|e| !e.trim().is_empty()) {
            let (mail, role) = match entry.rsplit_once(':') {
                Some((m, r)) => (m, Role::parse(r).ok_or_else(|| anyhow::anyhow!("ADMIN_USERS: unknown role in {entry}"))?),
                None => (entry, Role::Admin),
            };
            users.push((mail.trim().to_ascii_lowercase(), role));
        }
        if !insecure_dev {
            anyhow::ensure!(!users.is_empty(), "set ADMIN_USERS (e-mail[:admin|operator|viewer], comma separated)");
        }
        let modules_off = env("ADMIN_MODULES_OFF")
            .unwrap_or_default()
            .split(',')
            .map(|m| m.trim().to_ascii_uppercase())
            .filter(|m| !m.is_empty())
            .collect();
        let mut service_ports = Vec::new();
        for entry in env("ADMIN_SERVICE_PORTS").unwrap_or_else(|| DEFAULT_PORTS.into()).split(',') {
            let (name, port) = entry.trim().rsplit_once(':').ok_or_else(|| anyhow::anyhow!("ADMIN_SERVICE_PORTS: {entry}"))?;
            service_ports.push((name.to_string(), port.parse()?));
        }
        let memcache = env("UNLIGHT_MEMCACHE").filter(|m| m.contains(':'));
        Ok(Config {
            token,
            users,
            modules_off,
            insecure_dev: insecure_dev.then(|| env("ADMIN_DEV_EMAIL").unwrap_or_else(|| "dev@localhost".into())),
            db_quota_mb: env("ADMIN_DB_QUOTA_MB").map(|v| v.parse()).transpose()?.unwrap_or(500.0),
            tz_offset_hours: env("ADMIN_TZ_OFFSET_HOURS").map(|v| v.parse()).transpose()?.unwrap_or(8),
            service_ports,
            memcache,
        })
    }

    #[cfg(test)]
    pub fn for_test(token: &str, users: &[(&str, Role)]) -> Config {
        Config {
            token: Some(token.into()),
            users: users.iter().map(|(m, r)| (m.to_string(), *r)).collect(),
            modules_off: HashSet::new(),
            insecure_dev: None,
            db_quota_mb: 500.0,
            tz_offset_hours: 8,
            service_ports: vec![("none".into(), 1)],
            memcache: None,
        }
    }

    /// The shared token, also checked on the gateway's internal calls.
    pub fn token(&self) -> Option<&str> {
        self.token.as_deref()
    }

    pub fn module_on(&self, id: &str) -> bool {
        !self.modules_off.contains(id)
    }
}

/// The operator of a request, once both doors let them in.
pub struct Operator {
    pub email: String,
    pub role: Role,
}

impl Operator {
    /// Refuses unless module `module` is on and the role may do `tier` there.
    pub fn require(&self, st: &State, module: &str, tier: Tier) -> Result<(), ApiError> {
        if !st.cfg.module_on(module) {
            return Err(ApiError::not_found(format!("模組 {module} 已關閉")));
        }
        if !self.role.allows(tier) {
            return Err(ApiError::forbidden(format!("{}沒有這個操作的權限", self.role.name())));
        }
        Ok(())
    }
}

impl FromRequestParts<State> for Operator {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, st: &State) -> Result<Operator, ApiError> {
        if let Some(email) = &st.cfg.insecure_dev {
            return Ok(Operator { email: email.clone(), role: Role::Admin });
        }
        let header = |k: &str| parts.headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or("");
        let expected = st.cfg.token.as_deref().unwrap_or("");
        let given = header("x-admin-token");
        if expected.is_empty() || !bool::from(given.as_bytes().ct_eq(expected.as_bytes())) {
            return Err(ApiError(axum::http::StatusCode::UNAUTHORIZED, "未授權".into()));
        }
        let email = header("x-admin-email").trim().to_ascii_lowercase();
        match st.cfg.users.iter().find(|(m, _)| *m == email) {
            Some((m, role)) => Ok(Operator { email: m.clone(), role: *role }),
            None => Err(ApiError::forbidden("這個帳號不在後台名單內")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_and_tiers() {
        assert!(Role::Viewer.allows(Tier::Read));
        assert!(!Role::Viewer.allows(Tier::Entry));
        assert!(Role::Operator.allows(Tier::Entry));
        assert!(!Role::Operator.allows(Tier::Direct));
        assert!(Role::Admin.allows(Tier::Direct));
    }
}
