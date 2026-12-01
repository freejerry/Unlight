//! Operator scripts of the original server (`app/server/script/*.rb`), run by `unlight-admin`.
//!
//! The scripts talk to the operator on the terminal (`puts` / `gets.chomp`); the prompts and
//! the order of the questions are kept.

use chrono::{Duration, NaiveDateTime};
use rand::Rng;
use sqlx::SqlitePool;

use crate::db::achievement::ruby_to_i;
use crate::db::duel_load::cpu_avatar_id;
use crate::time;

/// `gets.chomp`.
fn gets_chomp() -> anyhow::Result<String> {
    let mut s = String::new();
    if std::io::stdin().read_line(&mut s)? == 0 {
        anyhow::bail!("undefined method `chomp' for nil:NilClass (NoMethodError)");
    }
    if s.ends_with('\n') {
        s.pop();
        if s.ends_with('\r') {
            s.pop();
        }
    } else if s.ends_with('\r') {
        s.pop();
    }
    Ok(s)
}

/// `Time.utc(yday.year, yday.month, yday.day)` of `Date.today - 1`, as Sequel writes it in a filter.
fn yesterday() -> String {
    time::format((time::now().date() - Duration::days(1)).and_hms_opt(0, 0, 0).unwrap())
}

/// `row.<col> = row.<col> + 60*60*num; row.save_changes` for every row with `<col> > st`.
/// Returns the ids in the order of `.all`.
async fn extend(pool: &SqlitePool, table: &str, col: &str, num: i64, mut each: impl FnMut(i64)) -> anyhow::Result<usize> {
    let st = yesterday();
    let rows: Vec<(i64, String)> =
        sqlx::query_as(&format!("SELECT id, {col} FROM {table} WHERE ({col} > ?)")).bind(&st).fetch_all(pool).await?;
    for (id, at) in &rows {
        each(*id);
        let old: NaiveDateTime = time::parse(at).ok_or_else(|| anyhow::anyhow!("invalid date ({at})"))?;
        let new = old + Duration::seconds(60 * 60 * num);
        // save_changes: nothing is written when the value did not change.
        if new != old {
            sqlx::query(&format!("UPDATE {table} SET {col} = ?, updated_at = ? WHERE (id = ?)"))
                .bind(time::format(new))
                .bind(time::format(time::now()))
                .bind(id)
                .execute(pool)
                .await?;
        }
    }
    Ok(rows.len())
}

async fn extend_sale(pool: &SqlitePool, question: &str) -> anyhow::Result<()> {
    println!("{question}");
    if gets_chomp()? == "y" {
        println!("何時間延ばしますか?（数字）");
        let num = ruby_to_i(&gets_chomp()?);
        println!("{num}時間伸ばします");
        let st = yesterday();
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM avatars WHERE (sale_limit_at > ?)").bind(&st).fetch_one(pool).await?;
        println!("{n}");
        let s = extend(pool, "avatars", "sale_limit_at", num, |id| println!("{id}")).await?;
        println!("size is {s}");
    }
    Ok(())
}

async fn extend_simple(pool: &SqlitePool, question: &str, table: &str, col: &str) -> anyhow::Result<()> {
    println!("{question}");
    if gets_chomp()? == "y" {
        println!("何時間延ばしますか?（数字）");
        let num = ruby_to_i(&gets_chomp()?);
        println!("{num}時間伸ばします");
        extend(pool, table, col, num, |_| ()).await?;
    }
    Ok(())
}

/// `script/extend_limit.rb`.
pub async fn extend_limit(pool: &SqlitePool) -> anyhow::Result<()> {
    extend_sale(pool, "すべてのセール期限をｈ時間のばす(y/n)").await?;
    extend_simple(pool, "すべての時限パーツの期限をｈ時間のばす(y/n)", "part_inventories", "end_at").await?;
    extend_simple(pool, "すべての渦の期限をｈ時間のばす(y/n)", "profounds", "close_at").await
}

/// `script/extend_parts_limit.rb`.
pub async fn extend_parts_limit(pool: &SqlitePool) -> anyhow::Result<()> {
    extend_simple(pool, "すべての時限パーツの期限を一時間のばす(y/n)", "part_inventories", "end_at").await
}

/// `script/extend_sale_limit.rb`.
pub async fn extend_sale_limit(pool: &SqlitePool) -> anyhow::Result<()> {
    extend_sale(pool, "すべてのセール中のひとの期限を一時間のばす(y/n)").await
}

/// `script/delete_rental_card.rb` and `script/check_combine_weapons_param.rb` require
/// `script/sql_create.rb`, which the original source does not have: they stop there.
pub fn missing_sql_create(script: &str, line: u32) -> anyhow::Result<()> {
    let dir = std::env::current_dir()?;
    eprintln!(
        "script/{script}:{line}:in `require': cannot load such file -- {}/script/sql_create.rb (LoadError)\n\tfrom script/{script}:{line}:in `<main>'",
        dir.display()
    );
    std::process::exit(1);
}

/// `script/delete_all_cpu_data.rb`.
pub async fn delete_all_cpu_data(pool: &SqlitePool) -> anyhow::Result<()> {
    println!("CPUデータを削除します(y/n)");
    if gets_chomp()? == "y" {
        // Player.get_cpu_player.current_avatar.id
        let cpus: Vec<(i64, String, Option<i64>)> =
            sqlx::query_as("SELECT id, name, server_type FROM players WHERE (role = 4)").fetch_all(pool).await?;
        let avatar: Option<i64> = if cpus.is_empty() {
            let now = time::format(time::now());
            let id = sqlx::query(
                "INSERT INTO players (name, role, email, salt, created_at, updated_at) VALUES ('CPU', 4, 'auto_create_mska@be.to', '6600342d86408afb5b82', ?, ?)",
            )
            .bind(&now)
            .bind(&now)
            .execute(pool)
            .await?
            .last_insert_rowid();
            let st: Option<i64> = sqlx::query_scalar("SELECT server_type FROM players WHERE id = ?").bind(id).fetch_one(pool).await?;
            crate::db::regist::regist(pool, "CPU", id, "CPU", &[], &[], st.unwrap_or(0)).await?;
            sqlx::query("UPDATE players SET updated_at = ? WHERE id = ?").bind(time::format(time::now())).bind(id).execute(pool).await?;
            sqlx::query_scalar("SELECT id FROM avatars WHERE (player_id = ?) LIMIT 1").bind(id).fetch_optional(pool).await?
        } else if cpus.len() == 1 {
            cpu_avatar_id(pool).await?
        } else {
            let pid = cpus[rand::thread_rng().gen_range(0..cpus.len())].0;
            sqlx::query_scalar("SELECT id FROM avatars WHERE (player_id = ?) LIMIT 1").bind(pid).fetch_optional(pool).await?
        };
        // A player without an avatar gets an unsaved `Avatar.new`, whose id is nil.
        let decks: Vec<(i64,)> = match avatar {
            Some(a) => {
                sqlx::query_as("SELECT id FROM chara_card_decks WHERE ((avatar_id = ?) AND (name LIKE 'Monster: %' ESCAPE '\\'))")
                    .bind(a)
                    .fetch_all(pool)
                    .await?
            }
            None => {
                sqlx::query_as("SELECT id FROM chara_card_decks WHERE ((avatar_id IS NULL) AND (name LIKE 'Monster: %' ESCAPE '\\'))")
                    .fetch_all(pool)
                    .await?
            }
        };
        for (deck,) in decks {
            // before_destroy: the cards go to the avatar's first deck.
            let first: Option<i64> = match avatar {
                Some(a) => sqlx::query_scalar("SELECT id FROM chara_card_decks WHERE (avatar_id = ?) LIMIT 1").bind(a).fetch_optional(pool).await?,
                None => None,
            };
            if let Some(first) = first {
                let cards: Vec<(i64,)> =
                    sqlx::query_as("SELECT id FROM card_inventories WHERE (chara_card_deck_id = ?)").bind(deck).fetch_all(pool).await?;
                for (c,) in cards {
                    if first != deck {
                        sqlx::query("UPDATE card_inventories SET chara_card_deck_id = ?, updated_at = ? WHERE (id = ?)")
                            .bind(first)
                            .bind(time::format(time::now()))
                            .bind(c)
                            .execute(pool)
                            .await?;
                    }
                }
            }
            sqlx::query("DELETE FROM chara_card_decks WHERE (id = ?)").bind(deck).execute(pool).await?;
        }
    }
    Ok(())
}

/// `script/debug_item_ins.rb`.
pub async fn debug_item_ins(pool: &SqlitePool) -> anyhow::Result<()> {
    println!("アイテムを追加しますか？(y/n)");
    let answer = gets_chomp()?;
    if ["y", "Y", "yes", "Yes"].contains(&answer.as_str()) {
        println!("追加するアバターのIDを指定してください");
        let avatar_id = ruby_to_i(&gets_chomp()?);
        println!("追加するアイテムを指定してください");
        println!("Format例：[チケット×] => [9,3]");
        let list_str = gets_chomp()?;
        let mut list = list_str.split(',').filter(|_| !list_str.is_empty());
        let item_id = list.next().map_or(0, ruby_to_i);
        let num = list.next().map_or(0, ruby_to_i);
        let at = time::format(time::now());
        let mut import_list: Vec<i64> = Vec::new();
        let mut set = 0;
        let mut cnt = 0;
        for _ in 0..num.max(0) {
            set += 1;
            if set > 500 {
                import_list.push(set);
                set = 0;
            }
            cnt += 1;
            if cnt > 0 && cnt % 1000 == 0 {
                println!("ins set cnt:{cnt} ...");
            }
        }
        if set > 0 {
            import_list.push(set);
        }
        println!("import_list:{}", import_list.len());
        let mut tx = pool.begin().await?;
        for n in import_list {
            for _ in 0..n {
                sqlx::query("INSERT INTO item_inventories (avatar_id, avatar_item_id, created_at, updated_at) VALUES (?, ?, ?, ?)")
                    .bind(avatar_id)
                    .bind(item_id)
                    .bind(&at)
                    .bind(&at)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        tx.commit().await?;
    }
    Ok(())
}

/// `script/update_const_keys.rb`: write fresh client keys to `../server/script/constdata_keys_jp.rb`.
pub fn update_const_keys() -> anyhow::Result<()> {
    const STR: &[u8] = b"0123456789abcdefghijklmnoprstuvwxyzABCDEFGHIJKLMNOPRSTUVWXYZ";
    let mut rng = rand::thread_rng();
    let mut gen = |len: usize| -> String { (0..len).map(|_| STR[rng.gen_range(0..STR.len())] as char).collect() };
    let (secret1, secret2) = (gen(48), gen(48));
    std::fs::write(
        "../server/script/constdata_keys_jp.rb",
        format!("CONSTDATA_ENCRYPTKEY = \"{secret1}\"\nIMAGEFILE_HASHKEY = \"{secret2}\"\n"),
    )?;
    Ok(())
}
