use std::{
    borrow::Cow,
    io::{Read, Write},
};

use serde::{de::DeserializeOwned, Serialize};

use super::sql::{self, Arg, Backend, DbPool};

pub(crate) struct Checkpoint<T> {
    pub revision: i64,
    pub snapshot: Option<T>,
}

pub(crate) async fn ensure_table(pool: &DbPool) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    let binary = match pool.backend() {
        Backend::Postgres => "BYTEA",
        Backend::MySql => "LONGBLOB",
        Backend::Sqlite => "BLOB",
    };
    sql::query(&format!(
        "CREATE TABLE IF NOT EXISTS fluid2_quest_checkpoints (
        avatar_id BIGINT PRIMARY KEY, revision BIGINT NOT NULL, snapshot {binary} NOT NULL
    )"
    ))
    .execute(&mut tx)
    .await?;
    if pool.backend() == Backend::Postgres {
        sql::query("ALTER TABLE fluid2_quest_checkpoints ENABLE ROW LEVEL SECURITY")
            .execute(&mut tx)
            .await?;
        sql::query("REVOKE ALL ON TABLE fluid2_quest_checkpoints FROM PUBLIC")
            .execute(&mut tx)
            .await?;
        for role in ["anon", "authenticated", "service_role"] {
            let exists: i64 = sql::query_scalar("SELECT COUNT(*) FROM pg_roles WHERE rolname = ?")
                .bind(role)
                .fetch_one(&mut tx)
                .await?;
            if exists != 0 {
                sql::query(&format!(
                    "REVOKE ALL ON TABLE fluid2_quest_checkpoints FROM {role}"
                ))
                .execute(&mut tx)
                .await?;
            }
        }
    }
    tx.commit().await?;
    Ok(())
}

pub(crate) async fn load<T: DeserializeOwned>(
    pool: &DbPool,
    avatar: i64,
) -> anyhow::Result<Option<Checkpoint<T>>> {
    let row =
        sql::query("SELECT revision, snapshot FROM fluid2_quest_checkpoints WHERE avatar_id = ?")
            .bind(avatar)
            .fetch_optional(pool)
            .await?;
    let Some(row) = row else { return Ok(None) };
    let revision = row.try_get(0)?;
    let bytes: Vec<u8> = row.try_get(1)?;
    let snapshot = decode(&bytes).or_else(|error| {
        // Older PostgreSQL writes passed the binary snapshot through the
        // legacy text adapter. Undo that mapping if PostgreSQL accepted it.
        if pool.backend() == Backend::Postgres {
            if let Cow::Owned(restored) = unlight_protocol::rawstr::decode(&bytes) {
                return decode(&restored);
            }
        }
        Err(error)
    });
    if snapshot.is_err() {
        tracing::warn!(avatar, revision, "Could not decode saved Quest checkpoint");
    }
    Ok(Some(Checkpoint {
        revision,
        snapshot: snapshot.ok(),
    }))
}

fn decode<T: DeserializeOwned>(bytes: &[u8]) -> anyhow::Result<T> {
    let mut decoder = flate2::read::ZlibDecoder::new(bytes);
    let mut snapshot = Vec::new();
    decoder.read_to_end(&mut snapshot)?;
    Ok(serde_json::from_slice(&snapshot)?)
}

pub(crate) async fn save<T: Serialize>(
    pool: &DbPool,
    avatar: i64,
    revision: Option<i64>,
    snapshot: Option<&T>,
) -> anyhow::Result<Option<i64>> {
    if let Some(snapshot) = snapshot {
        let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
        encoder.write_all(&serde_json::to_vec(snapshot)?)?;
        let bytes = encoder.finish()?;
        // The PostgreSQL bridge sends bind values as text via the simple
        // protocol. Decode hex in SQL to store the original bytes in BYTEA.
        let (value_sql, payload) = if pool.backend() == Backend::Postgres {
            ("decode(?, 'hex')", Arg::Text(hex::encode(bytes)))
        } else {
            ("?", Arg::Blob(bytes))
        };
        let next = revision.unwrap_or(0) + 1;
        let result = if let Some(revision) = revision {
            sql::query(&format!("UPDATE fluid2_quest_checkpoints SET revision = ?, snapshot = {value_sql} WHERE avatar_id = ? AND revision = ?"))
                .bind(next).bind(payload).bind(avatar).bind(revision).execute(pool).await?
        } else {
            sql::query(&format!("INSERT INTO fluid2_quest_checkpoints (avatar_id, revision, snapshot) VALUES (?, ?, {value_sql})"))
                .bind(avatar).bind(next).bind(payload).execute(pool).await?
        };
        anyhow::ensure!(
            result.rows_affected() == 1,
            "Quest checkpoint changed on another connection"
        );
        Ok(Some(next))
    } else {
        if let Some(revision) = revision {
            let result = sql::query(
                "DELETE FROM fluid2_quest_checkpoints WHERE avatar_id = ? AND revision = ?",
            )
            .bind(avatar)
            .bind(revision)
            .execute(pool)
            .await?;
            anyhow::ensure!(
                result.rows_affected() == 1,
                "Quest checkpoint changed on another connection"
            );
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::{ensure_table, load, save};
    use crate::db::{self, sql};

    #[tokio::test]
    async fn checkpoint_and_quest_changes_commit_together() {
        let pool = db::fresh_db(":memory:", 1).await.unwrap();
        ensure_table(&pool).await.unwrap();
        sql::query("CREATE TABLE test_quest_resources (ap INTEGER NOT NULL)")
            .execute(&pool)
            .await
            .unwrap();
        sql::query("INSERT INTO test_quest_resources (ap) VALUES (5)")
            .execute(&pool)
            .await
            .unwrap();
        let revision = pool
            .quest_transaction(async {
                sql::query("UPDATE test_quest_resources SET ap = 4")
                    .execute(&pool)
                    .await?;
                assert!(!db::transaction_begin(&pool).await?);
                save(&pool, 1, None, Some(&"phase-start")).await
            })
            .await
            .unwrap();
        assert_eq!(revision, Some(1));

        let interrupted: anyhow::Result<()> = pool
            .quest_transaction(async {
                sql::query("UPDATE test_quest_resources SET ap = 3")
                    .execute(&pool)
                    .await?;
                save(&pool, 1, revision, Some(&"uncommitted")).await?;
                anyhow::bail!("disconnect during settlement");
            })
            .await;
        assert!(interrupted.is_err());
        let ap: i64 = sql::query_scalar("SELECT ap FROM test_quest_resources")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(ap, 4);
        let saved = load::<String>(&pool, 1).await.unwrap().unwrap();
        assert_eq!(saved.revision, 1);
        assert_eq!(saved.snapshot.as_deref(), Some("phase-start"));
        assert!(save(&pool, 1, Some(0), Some(&"stale")).await.is_err());

        let updated = "下一個\n階段\\";
        assert_eq!(
            save(&pool, 1, revision, Some(&updated)).await.unwrap(),
            Some(2)
        );
        let saved = load::<String>(&pool, 1).await.unwrap().unwrap();
        assert_eq!(saved.revision, 2);
        assert_eq!(saved.snapshot.as_deref(), Some(updated));
    }

    #[tokio::test]
    async fn postgres_checkpoints_written_as_legacy_text_are_recoverable() {
        let pool = db::fresh_db(":memory:", 1).await.unwrap();
        if pool.backend() != sql::Backend::Postgres {
            return;
        }
        ensure_table(&pool).await.unwrap();
        let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
        std::io::Write::write_all(&mut encoder, br#""phase-start""#).unwrap();
        let bytes = encoder.finish().unwrap();
        // This is how the previous version sent binary data to PostgreSQL.
        sql::query(
            "INSERT INTO fluid2_quest_checkpoints (avatar_id, revision, snapshot) VALUES (?, ?, ?)",
        )
        .bind(1_i64)
        .bind(4_i64)
        .bind(bytes)
        .execute(&pool)
        .await
        .unwrap();
        let old = load::<String>(&pool, 1).await.unwrap().unwrap();
        assert_eq!(old.revision, 4);
        assert_eq!(old.snapshot.as_deref(), Some("phase-start"));

        sql::query("UPDATE fluid2_quest_checkpoints SET snapshot = decode('0102', 'hex') WHERE avatar_id = 1")
            .execute(&pool).await.unwrap();
        let damaged = load::<String>(&pool, 1).await.unwrap().unwrap();
        assert_eq!(damaged.revision, 4);
        assert!(damaged.snapshot.is_none());
    }
}
