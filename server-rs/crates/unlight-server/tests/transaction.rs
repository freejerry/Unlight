//! `DB.transaction` on a one-connection pool (the servers) commits and rolls back on every backend.
//! MySQL refuses BEGIN through the prepared statement protocol, so this runs it for real.
use unlight_server::db;

#[tokio::test]
async fn transaction_commits_and_rolls_back() {
    let pool = db::fresh_db(":memory:", 1).await.unwrap();
    db::sql::query("CREATE TABLE tx_t (id integer PRIMARY KEY AUTOINCREMENT, v integer)").execute(&pool).await.unwrap();
    let began = db::transaction_begin(&pool).await.unwrap();
    assert!(began);
    let r: anyhow::Result<()> = async {
        db::sql::query("INSERT INTO tx_t (v) VALUES (?)").bind(1i64).execute(&pool).await?;
        Ok(())
    }
    .await;
    db::transaction_end(&pool, began, r).await.unwrap();
    let began = db::transaction_begin(&pool).await.unwrap();
    let r: anyhow::Result<()> = async {
        db::sql::query("INSERT INTO tx_t (v) VALUES (?)").bind(2i64).execute(&pool).await?;
        anyhow::bail!("block raised")
    }
    .await;
    assert!(db::transaction_end(&pool, began, r).await.is_err());
    let vs: Vec<i64> = db::sql::query_scalar("SELECT v FROM tx_t ORDER BY id").fetch_all(&pool).await.unwrap();
    assert_eq!(vs, vec![1]);
}
