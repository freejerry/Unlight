//! Small read models used by the Data service. Larger models (avatar
//! inventories, achievements) get their own modules as they are ported.

use sqlx::{FromRow, SqlitePool};

use crate::time;

/// `MODEL_CACHE_INT` (constants.rb).
pub const MODEL_CACHE_INT: i64 = 10_000_000;

/// `updated_at.to_i % MODEL_CACHE_INT` (the `version` of cached master models).
pub fn version_of(updated_at: Option<&str>) -> u32 {
    updated_at
        .and_then(time::parse)
        .map(|t| num_traits::ToPrimitive::to_u32(&num_integer::Integer::mod_floor(&t.to_i(), &MODEL_CACHE_INT.into())).unwrap_or(0))
        .unwrap_or(0)
}

/// `Model::data_version`: version of the most recently updated row, 0 for an empty table.
pub async fn data_version(pool: &SqlitePool, table: &str) -> sqlx::Result<u32> {
    // `order(:updated_at).last`: the whole row is loaded
    let row: Option<(i64, crate::db::DbTime)> =
        sqlx::query_as(&format!("SELECT id, updated_at FROM {table} ORDER BY updated_at DESC LIMIT 1"))
            .fetch_optional(pool)
            .await?;
    if let Some((id, _)) = &row {
        crate::db::times_ok(pool, table, &[*id]).await?;
    }
    Ok(row.map_or(0, |(_, u)| version_of(u.0.as_deref())))
}

/// `Dialogue::data_version` / `CharaCardStory::data_version`: the version kept
/// in CACHE under `key` (no expiry; the models' `after_save` refreshes it),
/// computed and stored on a miss.
pub async fn cached_data_version(pool: &SqlitePool, table: &str, key: &str) -> anyhow::Result<u32> {
    if let Some(v) = crate::db::cache::get(pool, key).await?.and_then(|v| v.as_u64()) {
        return Ok(v as u32);
    }
    // refresh_data_version stores the version only when the table has a row;
    // data_version then stores what it returned (0 for an empty table).
    let v = data_version(pool, table).await?;
    crate::db::cache::set(pool, key, &serde_json::json!(v), 0).await?;
    Ok(v)
}

#[derive(Debug, Clone, FromRow)]
pub struct Avatar {
    pub id: i64,
    #[sqlx(try_from = "crate::db::RawText")]
    pub name: Option<String>,
    pub player_id: Option<i64>,
    pub server_type: Option<i64>,
}

impl Avatar {
    /// `player.avatars[0]`.
    pub async fn first_of_player(pool: &SqlitePool, player_id: i64) -> sqlx::Result<Option<Avatar>> {
        sqlx::query_as("SELECT id, name, player_id, server_type FROM avatars WHERE player_id = ? ORDER BY id LIMIT 1")
            .bind(player_id)
            .fetch_optional(pool)
            .await
    }

    /// `Avatar.filter{ [Sequel.like(:name, "#{name}%"), player_id > 0, server_type => st] }`
    /// as `(player_id, avatar_id)` pairs.
    ///
    /// Sequel writes the pattern into the SQL as a literal, so SQLite plans the
    /// query the same way (the name index when the pattern starts with a fixed
    /// prefix, which also gives the order) and stops reading the SQL at a NUL.
    pub async fn search_by_name_prefix(pool: &SqlitePool, prefix: &str, server_type: Option<i64>) -> sqlx::Result<Vec<(i64, i64)>> {
        crate::db::sql_literal_check(prefix)?;
        let pat = format!("{prefix}%");
        let raw = crate::db::raw(&pat);
        // A pattern that is not UTF-8 (client bytes) is written as those bytes.
        let lit = if raw == pat.as_bytes() {
            sql_literal(&pat)
        } else {
            format!("CAST(X'{}' AS TEXT)", raw.iter().map(|b| format!("{b:02X}")).collect::<String>())
        };
        let sql = format!(
            "SELECT player_id, id FROM avatars WHERE ((name LIKE {lit} ESCAPE '\\') AND (player_id > 0) AND (server_type IS ?))"
        );
        sqlx::query_as(&sql).bind(server_type).fetch_all(pool).await
    }
}

#[derive(Debug, Clone, FromRow)]
pub struct CharaCardStory {
    pub id: i64,
    pub book_type: Option<i64>,
    pub title: Option<String>,
    pub content: Option<String>,
    pub image: Option<String>,
    pub age_no: Option<String>,
    #[sqlx(try_from = "crate::db::DbTime")]
    pub updated_at: Option<String>,
}

impl CharaCardStory {
    /// `CharaCardStory[id]` through the model cache.
    pub async fn find(pool: &SqlitePool, id: i64) -> anyhow::Result<Option<Self>> {
        let Some(r) = crate::db::model_cache::lookup(pool, &crate::db::model_cache::CHARA_CARD_STORY, id).await? else {
            return Ok(None);
        };
        Ok(Some(Self {
            id: r.get("id")?,
            book_type: r.get("book_type")?,
            title: r.get("title")?,
            content: r.get("content")?,
            image: r.get("image")?,
            age_no: r.get("age_no")?,
            updated_at: r.get("updated_at")?,
        }))
    }

    pub fn version(&self) -> u32 {
        version_of(self.updated_at.as_deref())
    }
}

/// A string as Sequel literalizes it into SQL (`'` doubled).
pub fn sql_literal(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}
