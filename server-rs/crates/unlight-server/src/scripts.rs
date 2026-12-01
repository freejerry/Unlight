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

/// `script/event_ranking_reward.rb`. Both ways through it end in an exception in the original.
pub fn event_ranking_reward() -> anyhow::Result<()> {
    const REWARD_TYPE_STR: [&str; 6] = ["none", "消費アイテム", "アバター衣装", "キャラカード", "装備カード", "イベントカード"];
    println!("イベントランキングを更新します（y/n）");
    if gets_chomp()? == "y" {
        // TotalEventRanking::start_up
        anyhow::bail!("wrong number of arguments (given 0, expected 1) (ArgumentError)");
    }
    loop {
        println!("イベントランキング報酬の対象となる最高順位を入力してください(1～)");
        let max = gets_chomp()?;
        println!("イベントランキング報酬の対象となる最低順位を入力してください(10000～)");
        let min = gets_chomp()?;
        println!("イベントランキング{max}位から{min}位に与える報酬のタイプを選んでください(1:消費アイテム/2:アバター衣装/3:キャラカード/4:装備カード/5:イベントカード)");
        let t = ruby_to_i(&gets_chomp()?);
        println!("イベントランキング{max}位から{min}位に与える報酬のIDを選んでください");
        let i = ruby_to_i(&gets_chomp()?);
        // Array#[] with a negative index counts from the end.
        let idx = if t < 0 { t + REWARD_TYPE_STR.len() as i64 } else { t };
        let name = usize::try_from(idx).ok().and_then(|x| REWARD_TYPE_STR.get(x)).copied().unwrap_or("");
        println!("イベントランキング{max}位から{min}位に{name}ID:{i}を与えます(y/n)");
        if gets_chomp()? == "y" {
            // TotalEventRanking.order(:point.desc)
            anyhow::bail!("undefined method `desc' for :point:Symbol (NoMethodError)");
        }
        println!("続けて報酬アイテムを渡しますか？(y/n)");
        if gets_chomp()? != "y" {
            break;
        }
    }
    Ok(())
}

/// `script/ranking_event_reward.rb`: prints the mini raid event rewards the total damage
/// reached and leaves (`exit()` comes before the distribution).
pub async fn ranking_event_reward(pool: &SqlitePool) -> anyhow::Result<()> {
    // (damage, table, id, num)
    const ITEM_SET_LIST: [(i64, &str, i64, i64); 8] = [
        (250000, "weapon_cards", 5025, 1),
        (750000, "weapon_cards", 6000, 1),
        (1250000, "avatar_parts", 752, 1),
        (1750000, "weapon_cards", 6001, 1),
        (2500000, "avatar_parts", 751, 1),
        (2750000, "avatar_items", 4, 2),
        (3000000, "avatar_items", 7, 2),
        (3250000, "avatar_items", 9, 5),
    ];
    println!("ミニレイドイベント報酬配付(y/n)");
    if gets_chomp()? == "y" {
        let total_damage: Option<i64> = sqlx::query_scalar(
            "SELECT sum(damage_count) FROM profound_inventories WHERE ((profound_id IN \
             (SELECT id FROM profounds WHERE ((state IN (2, 3)) AND (created_at > '2016-09-14 17:00:00.000000') AND (created_at < '2016-09-28 13:00:00.000000')))) \
             AND (state = 3) AND (score > 0))",
        )
        .fetch_one(pool)
        .await?;
        println!("total_damage:{}", total_damage.map_or(String::new(), |d| d.to_string()));
        println!("reward list =====================");
        for (val, table, id, num) in ITEM_SET_LIST {
            let Some(total) = total_damage else { anyhow::bail!("comparison of Integer with nil failed (ArgumentError)") };
            if val > total {
                break;
            }
            let row: Option<(Option<String>,)> =
                sqlx::query_as(&format!("SELECT name FROM {table} WHERE id = ?")).bind(id).fetch_optional(pool).await?;
            let Some((name,)) = row else { anyhow::bail!("undefined method `name' for nil:NilClass (NoMethodError)") };
            println!("dmg:{val} id:{id} name:{} num:{num}", name.unwrap_or_default());
        }
        println!("reward list =====================");
    }
    Ok(())
}

/// `script/reset_model.rb <model>`: drop and recreate the table of `src/model/<model>.rb`.
pub async fn reset_model(pool: &SqlitePool, arg: Option<&str>) -> anyhow::Result<()> {
    println!("{}", arg.unwrap_or(""));
    let arg = arg.unwrap_or("");
    let Some(model) = crate::db::MODEL_MIGRATIONS.as_array().unwrap().iter().find(|m| m["model"] == arg) else {
        anyhow::bail!("cannot load such file -- model/{arg} (LoadError)")
    };
    // String#camelize of the script.
    let class: String = arg
        .split(|c: char| !c.is_ascii_alphanumeric())
        .map(|w| {
            let mut c = w.chars();
            c.next().map_or(String::new(), |f| f.to_uppercase().collect::<String>() + &c.as_str().to_lowercase())
        })
        .collect();
    if model["table"].is_null() {
        let kind = model["class"].as_str().unwrap_or("Class");
        anyhow::bail!("undefined method `table_exists?' for Unlight::{class}:{kind} (NoMethodError)");
    }
    let table = model["table"].as_str().unwrap();
    // One connection: another pooled connection may still hold the old schema.
    let mut conn = pool.acquire().await?;
    // require "model/<arg>": a model `unlight.rb` does not load makes its table now.
    crate::db::ensure_model(&mut conn, model).await?;
    let cols: Vec<(String,)> = sqlx::query_as("SELECT name FROM pragma_table_info(?)").bind(table).fetch_all(&mut *conn).await?;
    let reset = if !cols.is_empty() {
        let col = cols.iter().map(|c| format!(":{}", c.0)).collect::<Vec<_>>().join(", ");
        println!("既存のモデルデータ{arg}のテーブルをリセットしますか([{col}])(y/n)");
        let yes = gets_chomp()? == "y";
        if yes {
            sqlx::query(&format!("DROP TABLE IF EXISTS `{table}`")).execute(&mut *conn).await?;
        }
        yes
    } else {
        println!("モデルデータが存在しないのでテーブルを作ります");
        true
    };
    if reset {
        for sql in model["create"].as_array().unwrap() {
            sqlx::query(sql.as_str().unwrap()).execute(&mut *conn).await?;
        }
    }
    Ok(())
}

/// `script/bp_ranking_reward.rb`: season rewards by BP rank, then the BP and ranking resets.
pub async fn bp_ranking_reward(pool: &SqlitePool) -> anyhow::Result<()> {
    use crate::db::achievement::Achievements;
    const SCT_WEAPON: i64 = 0;
    println!("sbサーバへ報酬を配布します。(y/n)");
    if !["y", "Y", "yes", "Yes"].contains(&gets_chomp()?.as_str()) {
        return Ok(());
    }
    // `Avatar.filter(:server_type=>THIS_SERVER).order(Sequel.desc(:point)).limit(n).all.last.point`
    async fn border(pool: &SqlitePool, n: i64) -> anyhow::Result<Option<i64>> {
        let rows: Vec<(Option<i64>,)> =
            sqlx::query_as("SELECT point FROM avatars WHERE (server_type = 0) ORDER BY point DESC LIMIT ?").bind(n).fetch_all(pool).await?;
        match rows.last() {
            Some(r) => Ok(r.0),
            None => anyhow::bail!("undefined method `point' for nil:NilClass (NoMethodError)"),
        }
    }
    let show = |v: Option<i64>| v.map_or(String::new(), |x| x.to_string());
    // The script's avatars have no `@event`: cleared records go to their notices.
    async fn avatar(pool: &SqlitePool, id: i64) -> anyhow::Result<Achievements> {
        let mut a = Achievements::new(pool, id).await?;
        a.no_event = true;
        Ok(a)
    }

    println!("BPランキング報酬の対象となる最低順位を入力してください(JP3/TCN30/SCN10)");
    let top = gets_chomp()?;
    println!("BPランキング上位者{top}名に付与する装備アイテムのIDを入力してください");
    let val = gets_chomp()?;
    println!("BPランキング上位者{top}名に装備id{val}を与えます(y/n)");
    if gets_chomp()? == "y" {
        let b = border(pool, ruby_to_i(&top)).await?;
        println!("{top}位のBP {}", show(b));
        let ret: Vec<(i64,)> = sqlx::query_as("SELECT id FROM avatars WHERE ((point >= ?) AND (server_type = 0))").bind(b).fetch_all(pool).await?;
        for (id,) in &ret {
            println!("id:{id}");
            avatar(pool, *id).await?.get_slot_card(Some(SCT_WEAPON), ruby_to_i(&val), true).await?;
        }
        println!("{}", ret.len());
    }

    println!("追加報酬の配付ランクの区切りを入力してください");
    println!("Format例：[1位～10位、11位～20位] => [10,20]");
    let rank_list_str = gets_chomp()?;
    println!("報酬内容を入力してください");
    println!("Format例：[1位～{{5005魔の刀身2個+チケット2枚}}、11位～{{10021虚栄かけら1個}}] => [2/5005/2/0-3/9/2/0,1/10021/1/0]");
    let rew_list_str = gets_chomp()?;
    println!("[{rank_list_str}]の順位毎ににそれぞれ[{rew_list_str}]を配付しますか？");
    if gets_chomp()? == "y" {
        // String#split drops trailing empty fields.
        fn split<'a>(s: &'a str, sep: char) -> Vec<&'a str> {
            let mut v: Vec<&str> = s.split(sep).collect();
            while v.last() == Some(&"") {
                v.pop();
            }
            v
        }
        let ranks: Vec<i64> = split(&rank_list_str, ',').into_iter().map(ruby_to_i).collect();
        let mut rewards: std::collections::VecDeque<Vec<[i64; 4]>> = split(&rew_list_str, ',')
            .into_iter()
            .map(|l| {
                split(l, '-')
                    .into_iter()
                    .map(|r| {
                        let a = split(r, '/');
                        let g = |i: usize| a.get(i).map_or(0, |x| ruby_to_i(x));
                        // type, id, num, sct_type
                        [g(0), g(1), g(2), g(3)]
                    })
                    .collect()
            })
            .collect();
        let mut upper: i64 = 10000000000;
        for rank in ranks {
            println!("上限 {upper}");
            let b = border(pool, rank).await?;
            println!("{rank}位のBP {}", show(b));
            let ret: Vec<(i64, Option<i64>)> = sqlx::query_as(
                "SELECT id, point FROM avatars WHERE ((point < ?) AND (point >= ?) AND (server_type = 0)) ORDER BY point DESC",
            )
            .bind(upper)
            .bind(b)
            .fetch_all(pool)
            .await?;
            let rew_list = rewards.pop_front();
            match &rew_list {
                Some(l) => println!(
                    "[{}]",
                    l.iter().map(|r| format!("{{:type=>{}, :id=>{}, :num=>{}, :sct_type=>{}}}", r[0], r[1], r[2], r[3])).collect::<Vec<_>>().join(", ")
                ),
                None => println!("nil"),
            }
            for (id, point) in &ret {
                println!("id:{id} point:{}", show(*point));
                let Some(l) = &rew_list else { anyhow::bail!("undefined method `each' for nil:NilClass (NoMethodError)") };
                let mut a = avatar(pool, *id).await?;
                for r in l {
                    a.get_treasures(r[0], r[1], Some(r[3]), r[2], true).await?;
                }
            }
            println!("{}", ret.len());
            let Some(b) = b else { anyhow::bail!("comparison of Integer with nil failed (ArgumentError)") };
            upper = b;
        }
    }

    println!("BP1800以上の対象者に冥府の印章を与えます(y/n)");
    if gets_chomp()? == "y" {
        let ret: Vec<(i64,)> = sqlx::query_as("SELECT id FROM avatars WHERE ((point >= 1800) AND (server_type = 0))").fetch_all(pool).await?;
        for (id,) in ret {
            println!("id:{id}");
            avatar(pool, id).await?.get_chara_card(10011).await?;
        }
    }

    println!("全てのアバターのBPをリセットします(y/n)");
    if gets_chomp()? == "y" {
        let ret: Vec<(i64,)> = sqlx::query_as("SELECT id FROM avatars WHERE ((point != 1500) AND (server_type = 0))").fetch_all(pool).await?;
        for (id,) in ret {
            sqlx::query("UPDATE avatars SET point = 1500, updated_at = ? WHERE (id = ?)").bind(time::format(time::now())).bind(id).execute(pool).await?;
        }
    }

    println!("総合ランキングをリセットします(y/n)(!!! ヤバゲ・ニコはあとに回す方のみで実行 !!!)");
    if gets_chomp()? == "y" {
        let ret: Vec<(i64,)> = sqlx::query_as("SELECT id FROM total_duel_rankings WHERE (point != 1500)").fetch_all(pool).await?;
        for (id,) in ret {
            sqlx::query("UPDATE total_duel_rankings SET point = 1500, updated_at = ? WHERE (id = ?)")
                .bind(time::format(time::now()))
                .bind(id)
                .execute(pool)
                .await?;
        }
    }
    Ok(())
}
