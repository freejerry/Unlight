//! Operator scripts of the original server (`app/server/script/*.rb`), run by `unlight-admin`.
//!
//! The scripts talk to the operator on the terminal (`puts` / `gets.chomp`); the prompts and
//! the order of the questions are kept.

use chrono::Duration;
use crate::db::sql::DbPool;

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

/// `Time.utc(yday.year, yday.month, yday.day)` of `Date.today - 1` (the local date), as Sequel writes it in a filter.
fn yesterday() -> String {
    time::format((time::local_today() - Duration::days(1)).and_hms_opt(0, 0, 0).unwrap())
}

/// `<Model>.filter{<col> > st}.all`: the rows with their times (a value that
/// does not parse is an error).
async fn extend_rows(pool: &DbPool, table: &str, col: &str) -> anyhow::Result<Vec<(i64, crate::rtime::RTime)>> {
    let st = yesterday();
    let rows: Vec<(i64, String)> =
        crate::db::sql::query_as(&format!("SELECT id, {col} FROM {table} WHERE ({col} > ?)")).bind(&st).fetch_all(pool).await?;
    rows.into_iter().map(|(id, at)| Ok((id, time::parse(&at).ok_or_else(|| anyhow::anyhow!("invalid date ({at})"))?))).collect()
}

/// `row.<col> = row.<col> + 60*60*num; row.save_changes` for every row of `extend_rows`, in its order.
async fn extend(pool: &DbPool, table: &str, col: &str, num: i64, rows: Vec<(i64, crate::rtime::RTime)>, mut each: impl FnMut(i64)) -> anyhow::Result<usize> {
    for (id, old) in &rows {
        each(*id);
        let new = old.clone() + Duration::seconds(60 * 60 * num);
        // save_changes: nothing is written when the value did not change.
        if new != *old {
            if table == "avatars" {
                // Avatar validates `uniqueness_of :name` on save_changes.
                let name: Option<crate::db::RawText> =
                    crate::db::sql::query_scalar("SELECT name FROM avatars WHERE id = ?").bind(id).fetch_optional(pool).await?;
                crate::db::avatar_validate(pool, *id, name.and_then(|n| n.0).as_deref()).await?;
            }
            crate::db::require_one(
                crate::db::sql::query(&format!("UPDATE {table} SET {col} = ?, updated_at = ? WHERE (id = ?)"))
                    .bind(time::format_wide(&new))
                    .bind(time::format(time::now()))
                    .bind(id)
                    .execute(pool)
                    .await?
                    .rows_affected(),
                "update",
            )?;
        }
    }
    Ok(rows.len())
}

async fn extend_sale(pool: &DbPool, question: &str) -> anyhow::Result<()> {
    println!("{question}");
    if gets_chomp()? == "y" {
        println!("何時間延ばしますか?（数字）");
        let num = ruby_to_i(&gets_chomp()?);
        println!("{num}時間伸ばします");
        let rows = extend_rows(pool, "avatars", "sale_limit_at").await?;
        println!("{}", rows.len());
        let s = extend(pool, "avatars", "sale_limit_at", num, rows, |id| println!("{id}")).await?;
        println!("size is {s}");
    }
    Ok(())
}

async fn extend_simple(pool: &DbPool, question: &str, table: &str, col: &str) -> anyhow::Result<()> {
    println!("{question}");
    if gets_chomp()? == "y" {
        println!("何時間延ばしますか?（数字）");
        let num = ruby_to_i(&gets_chomp()?);
        println!("{num}時間伸ばします");
        let rows = extend_rows(pool, table, col).await?;
        extend(pool, table, col, num, rows, |_| ()).await?;
    }
    Ok(())
}

/// `script/extend_limit.rb`.
pub async fn extend_limit(pool: &DbPool) -> anyhow::Result<()> {
    extend_sale(pool, "すべてのセール期限をｈ時間のばす(y/n)").await?;
    extend_simple(pool, "すべての時限パーツの期限をｈ時間のばす(y/n)", "part_inventories", "end_at").await?;
    extend_simple(pool, "すべての渦の期限をｈ時間のばす(y/n)", "profounds", "close_at").await
}

/// `script/extend_parts_limit.rb`.
pub async fn extend_parts_limit(pool: &DbPool) -> anyhow::Result<()> {
    extend_simple(pool, "すべての時限パーツの期限を一時間のばす(y/n)", "part_inventories", "end_at").await
}

/// `script/extend_sale_limit.rb`.
pub async fn extend_sale_limit(pool: &DbPool) -> anyhow::Result<()> {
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
pub async fn delete_all_cpu_data(pool: &DbPool) -> anyhow::Result<()> {
    println!("CPUデータを削除します(y/n)");
    if gets_chomp()? == "y" {
        // Player.get_cpu_player.current_avatar.id
        let cpus: Vec<(i64, Option<String>, Option<i64>)> =
            crate::db::sql::query_as("SELECT id, name, server_type FROM players WHERE (role = 4)").fetch_all(pool).await?;
        // `CACHE.get("cpu_player")` first: a cached player is used as it is.
        let cached = crate::db::model_cache::cached_id(pool, "cpu_player").await?;
        let avatar: Option<i64> = if let Some(pid) = cached {
            crate::db::sql::query_scalar("SELECT id FROM avatars WHERE (player_id = ?) ORDER BY id LIMIT 1").bind(pid).fetch_optional(pool).await?
        } else if cpus.is_empty() {
            let (st_c, st_u) = crate::time::save_stamps();
            let id = crate::db::sql::query(
                "INSERT INTO players (name, role, email, salt, created_at, updated_at) VALUES ('CPU', 4, 'auto_create_mska@be.to', '6600342d86408afb5b82', ?, ?)",
            )
            .bind(&st_c)
            .bind(&st_u)
            .execute(pool)
            .await?
            .last_insert_rowid();
            let st: Option<i64> = crate::db::sql::query_scalar("SELECT server_type FROM players WHERE id = ?").bind(id).fetch_one(pool).await?;
            crate::db::regist::regist(pool, "CPU", id, "CPU", &[], &[], st).await?;
            crate::db::require_one(crate::db::sql::query("UPDATE players SET updated_at = ? WHERE id = ?").bind(time::format(time::now())).bind(id).execute(pool).await?.rows_affected(), "update")?;
            crate::db::sql::query_scalar("SELECT id FROM avatars WHERE (player_id = ?) LIMIT 1").bind(id).fetch_optional(pool).await?
        } else if cpus.len() == 1 {
            cpu_avatar_id(pool).await?
        } else {
            let pid = cpus[crate::rule::rng::kernel_below(cpus.len() as u64) as usize].0;
            // CACHE.set("cpu_player", ret): shared with the running servers.
            crate::db::model_cache::set_obj(pool, "cpu_player", "Unlight::Player", "players", pid, 0).await?;
            crate::db::sql::query_scalar("SELECT id FROM avatars WHERE (player_id = ?) ORDER BY id LIMIT 1").bind(pid).fetch_optional(pool).await?
        };
        // A player without an avatar gets an unsaved `Avatar.new`, whose id is nil.
        let decks: Vec<(i64,)> = match avatar {
            Some(a) => {
                crate::db::sql::query_as("SELECT id FROM chara_card_decks WHERE ((avatar_id = ?) AND (name LIKE 'Monster: %' ESCAPE '\\'))")
                    .bind(a)
                    .fetch_all(pool)
                    .await?
            }
            None => {
                crate::db::sql::query_as("SELECT id FROM chara_card_decks WHERE ((avatar_id IS NULL) AND (name LIKE 'Monster: %' ESCAPE '\\'))")
                    .fetch_all(pool)
                    .await?
            }
        };
        for (deck,) in decks {
            // `d.destroy` runs before_destroy and the DELETE in one transaction.
            let mut tx = pool.begin().await?;
            // before_destroy: the cards go to the avatar's first deck.
            let first: Option<i64> = match avatar {
                Some(a) => crate::db::sql::query_scalar("SELECT id FROM chara_card_decks WHERE (avatar_id = ?) LIMIT 1").bind(a).fetch_optional(&mut *tx).await?,
                None => None,
            };
            if let Some(first) = first {
                let cards: Vec<(i64,)> =
                    crate::db::sql::query_as("SELECT id FROM card_inventories WHERE (chara_card_deck_id = ?)").bind(deck).fetch_all(&mut *tx).await?;
                for (c,) in cards {
                    if first != deck {
                        crate::db::require_one(crate::db::sql::query("UPDATE card_inventories SET chara_card_deck_id = ?, updated_at = ? WHERE (id = ?)")
                            .bind(first)
                            .bind(time::format(time::now()))
                            .bind(c)
                            .execute(&mut *tx)
                            .await?.rows_affected(), "update")?;
                    }
                }
            }
            // before_destroy ends with `refresh` (raising when the row is gone).
            let here: Option<i64> = crate::db::sql::query_scalar("SELECT id FROM chara_card_decks WHERE id = ?").bind(deck).fetch_optional(&mut *tx).await?;
            if here.is_none() {
                anyhow::bail!("Record not found");
            }
            crate::db::require_one(crate::db::sql::query("DELETE FROM chara_card_decks WHERE (id = ?)").bind(deck).execute(&mut *tx).await?.rows_affected(), "delete")?;
            tx.commit().await?;
        }
    }
    Ok(())
}

/// `script/debug_item_ins.rb`.
pub async fn debug_item_ins(pool: &DbPool) -> anyhow::Result<()> {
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
                crate::db::sql::query("INSERT INTO item_inventories (avatar_id, avatar_item_id, created_at, updated_at) VALUES (?, ?, ?, ?)")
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
    let gen = |len: usize| -> String { (0..len).map(|_| STR[crate::rule::rng::kernel_below(STR.len() as u64) as usize] as char).collect() };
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
pub async fn ranking_event_reward(pool: &DbPool) -> anyhow::Result<()> {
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
        // `Time.new(2016,9,14,17).utc` / `Time.new(2016,9,28,13).utc`: local wall-clock times.
        let total_damage: Option<i64> = crate::db::sql::query_scalar(
            "SELECT sum(damage_count) FROM profound_inventories WHERE ((profound_id IN \
             (SELECT id FROM profounds WHERE ((state IN (2, 3)) AND (created_at > ?) AND (created_at < ?)))) \
             AND (state = 3) AND (score > 0))",
        )
        .bind(time::format(time::local_to_utc(2016, 9, 14, 17, 0)))
        .bind(time::format(time::local_to_utc(2016, 9, 28, 13, 0)))
        .fetch_one(pool)
        .await?;
        println!("total_damage:{}", total_damage.map_or(String::new(), |d| d.to_string()));
        println!("reward list =====================");
        for (val, table, id, num) in ITEM_SET_LIST {
            let Some(total) = total_damage else { anyhow::bail!("comparison of Integer with nil failed (ArgumentError)") };
            if val > total {
                break;
            }
            // `AvatarItem[id].name` etc. go through the model cache (and leave the row cached).
            let m = crate::db::model_cache::by_table(table).expect("cached model");
            let row: Option<Option<String>> = crate::db::model_cache::col(pool, m, id, "name").await?;
            let Some(name) = row else { anyhow::bail!("undefined method `name' for nil:NilClass (NoMethodError)") };
            println!("dmg:{val} id:{id} name:{} num:{num}", name.unwrap_or_default());
        }
        println!("reward list =====================");
    }
    Ok(())
}

/// `script/reset_model.rb <model>`: drop and recreate the table of `src/model/<model>.rb`.
pub async fn reset_model(pool: &DbPool, arg: Option<&str>) -> anyhow::Result<()> {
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
    let cols: Vec<(String,)> = crate::db::columns(&mut conn, table).await?.into_iter().map(|(n, _)| (n,)).collect();
    let reset = if !cols.is_empty() {
        let col = cols.iter().map(|c| format!(":{}", c.0)).collect::<Vec<_>>().join(", ");
        println!("既存のモデルデータ{arg}のテーブルをリセットしますか([{col}])(y/n)");
        let yes = gets_chomp()? == "y";
        if yes {
            crate::db::sql::query(&format!("DROP TABLE IF EXISTS `{table}`")).execute(&mut conn).await?;
        }
        yes
    } else {
        println!("モデルデータが存在しないのでテーブルを作ります");
        true
    };
    if reset {
        for sql in model["create"].as_array().unwrap() {
            crate::db::sql::query(sql.as_str().unwrap()).execute(&mut conn).await?;
        }
    }
    Ok(())
}

/// `script/bp_ranking_reward.rb`: season rewards by BP rank, then the BP and ranking resets.
pub async fn bp_ranking_reward(pool: &DbPool) -> anyhow::Result<()> {
    use crate::db::achievement::Achievements;
    const SCT_WEAPON: i64 = 0;
    println!("sbサーバへ報酬を配布します。(y/n)");
    if !["y", "Y", "yes", "Yes"].contains(&gets_chomp()?.as_str()) {
        return Ok(());
    }
    // `Avatar.filter(:server_type=>THIS_SERVER).order(Sequel.desc(:point)).limit(n).all.last.point`
    async fn border(pool: &DbPool, n: i64) -> anyhow::Result<Option<i64>> {
        if n < 1 {
            anyhow::bail!("Limits must be greater than or equal to 1 (Sequel::Error)");
        }
        let rows: Vec<(Option<i64>,)> =
            crate::db::sql::query_as("SELECT point FROM avatars WHERE (server_type = 0) ORDER BY point DESC LIMIT ?").bind(n).fetch_all(pool).await?;
        match rows.last() {
            Some(r) => Ok(r.0),
            None => anyhow::bail!("undefined method `point' for nil:NilClass (NoMethodError)"),
        }
    }
    let show = |v: Option<i64>| v.map_or(String::new(), |x| x.to_string());
    // The script's avatars have no `@event`: cleared records go to their notices.
    async fn avatar(pool: &DbPool, id: i64) -> anyhow::Result<Achievements> {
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
        let ret: Vec<(i64,)> = crate::db::sql::query_as("SELECT id FROM avatars WHERE ((point >= ?) AND (server_type = 0))").bind(b).fetch_all(pool).await?;
        for (id,) in &ret {
            println!("id:{id}");
            // `WeaponCard[val]`: the reward is given when the weapon exists.
            let wid = ruby_integer(&val);
            let found = crate::db::model_cache::lookup_opt(pool, &crate::db::model_cache::WEAPON_CARD, wid).await?;
            if let (Some(wid), Some(_)) = (wid, found) {
                avatar(pool, *id).await?.get_slot_card_found(Some(SCT_WEAPON), true, wid, true).await?;
            }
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
        // `upper = b` takes a nil border too; the next tier's `point < NULL` matches nothing.
        let mut upper: Option<i64> = Some(10000000000);
        for rank in ranks {
            println!("上限 {}", show(upper));
            let b = border(pool, rank).await?;
            println!("{rank}位のBP {}", show(b));
            let ret: Vec<(i64, Option<i64>)> = crate::db::sql::query_as(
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
            upper = b;
        }
    }

    println!("BP1800以上の対象者に冥府の印章を与えます(y/n)");
    if gets_chomp()? == "y" {
        let ret: Vec<(i64,)> = crate::db::sql::query_as("SELECT id FROM avatars WHERE ((point >= 1800) AND (server_type = 0))").fetch_all(pool).await?;
        for (id,) in ret {
            println!("id:{id}");
            avatar(pool, id).await?.get_chara_card(10011).await?;
        }
    }

    println!("全てのアバターのBPをリセットします(y/n)");
    if gets_chomp()? == "y" {
        // `filter{point != 1500}`: Sequel's virtual row has no `!=`, so the block is
        // `true` and every row is read; save_changes skips the ones already at 1500.
        let ret: Vec<(i64, Option<i64>)> = crate::db::sql::query_as("SELECT id, point FROM avatars WHERE ((1 = 1) AND (server_type = 0))").fetch_all(pool).await?;
        for (id, point) in ret {
            if point == Some(1500) {
                continue;
            }
            let name: Option<crate::db::RawText> =
                crate::db::sql::query_scalar("SELECT name FROM avatars WHERE id = ?").bind(id).fetch_optional(pool).await?;
            crate::db::avatar_validate(pool, id, name.and_then(|n| n.0).as_deref()).await?;
            crate::db::require_one(crate::db::sql::query("UPDATE avatars SET point = 1500, updated_at = ? WHERE (id = ?)").bind(time::format(time::now())).bind(id).execute(pool).await?.rows_affected(), "update")?;
        }
    }

    println!("総合ランキングをリセットします(y/n)(!!! ヤバゲ・ニコはあとに回す方のみで実行 !!!)");
    if gets_chomp()? == "y" {
        let ret: Vec<(i64, Option<i64>)> = crate::db::sql::query_as("SELECT id, point FROM total_duel_rankings WHERE (1 = 1)").fetch_all(pool).await?;
        for (id, point) in ret {
            if point == Some(1500) {
                continue;
            }
            // `a.save`: `before_update` deletes the cached row.
            crate::db::model_cache::delete(pool, &crate::db::model_cache::TOTAL_DUEL_RANKING, id).await?;
            crate::db::require_one(crate::db::sql::query("UPDATE total_duel_rankings SET point = 1500, updated_at = ? WHERE (id = ?)")
                .bind(time::format(time::now()))
                .bind(id)
                .execute(pool)
                .await?.rows_affected(), "update")?;
        }
    }
    Ok(())
}

/// `String#singularize` of Sequel's inflector (the rules run last defined first).
pub fn singularize(s: &str) -> String {
    static RULES: std::sync::LazyLock<Vec<(regex::Regex, &'static str)>> = std::sync::LazyLock::new(|| {
        [
            ("(t)estes$", "${1}estis"),
            ("(q)uizzes$", "${1}uiz"),
            ("(m)oves$", "${1}ove"),
            ("(s)exes$", "${1}ex"),
            ("(c)hildren$", "${1}hild"),
            ("(m)en$", "${1}an"),
            ("(p)eople$", "${1}erson"),
            ("matrices$", "matrix"),
            ("(vert|ind)ices$", "${1}ex"),
            ("(alias|(?:stat|octop|vir|b)us)es$", "${1}"),
            ("shoes$", "shoe"),
            ("oes$", "o"),
            ("buses$", "bus"),
            ("([m|l])ice$", "${1}ouse"),
            ("(x|ch|ss|sh)es$", "${1}"),
            ("(m)ovies$", "${1}ovie"),
            ("([^aeiouy]|qu)ies$", "${1}y"),
            ("([lr])ves$", "${1}f"),
            ("([h|t]ive)s$", "${1}"),
            ("([^f])ves$", "${1}fe"),
            ("(analy|ba|cri|diagno|parenthe|progno|synop|the)ses$", "${1}sis"),
            ("([ti])a$", "${1}um"),
            ("s$", ""),
        ]
        .into_iter()
        .map(|(r, t)| (regex::Regex::new(&format!("(?i){r}")).unwrap(), t))
        .collect()
    });
    const UNCOUNTABLE: [&str; 9] = ["equipment", "information", "rice", "money", "species", "series", "fish", "sheep", "news"];
    if UNCOUNTABLE.contains(&s.to_lowercase().as_str()) {
        return s.to_string();
    }
    for (rule, to) in RULES.iter() {
        if rule.is_match(s) {
            return rule.replace_all(s, *to).into_owned();
        }
    }
    s.to_string()
}

/// `Find.find(dir)`: the directory itself, then its entries depth first in name order.
fn find(dir: &str, out: &mut Vec<(String, bool)>) -> anyhow::Result<()> {
    let meta = std::fs::symlink_metadata(dir).map_err(|_| anyhow::anyhow!("No such file or directory - {dir} (Errno::ENOENT)"))?;
    out.push((dir.to_string(), meta.is_dir()));
    if meta.is_dir() {
        let mut names: Vec<String> =
            std::fs::read_dir(dir)?.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        for n in names {
            find(&format!("{}/{n}", dir.trim_end_matches('/')), out)?;
        }
    }
    Ok(())
}

/// `` `command` ``. Like Ruby's `rb_exec_fillarg`, a command without shell
/// meta characters (and not starting with a reserved word, a special
/// builtin or an assignment) is run directly, so a missing program raises
/// `Errno::ENOENT`; any other command goes through `/bin/sh`.
fn backtick(cmd: &str) -> anyhow::Result<String> {
    const META: &[char] = &['*', '?', '{', '}', '[', ']', '<', '>', '(', ')', '~', '&', '|', '\\', '$', ';', '\'', '`', '"', '\n', '#'];
    const SH_WORDS: &[&str] = &[
        "case", "do", "done", "elif", "else", "esac", "fi", "for", "if", "in", "then", "until", "while", "!", ".", ":", "break",
        "continue", "eval", "exec", "exit", "export", "readonly", "return", "set", "shift", "times", "trap", "unset",
    ];
    let words: Vec<&str> = cmd.split_ascii_whitespace().collect();
    let first = words.first().copied().unwrap_or("");
    let direct = !cmd.contains(META) && !SH_WORDS.contains(&first) && !first.contains('=');
    let mut c = if direct {
        let mut c = std::process::Command::new(first);
        c.args(&words[1..]);
        c
    } else {
        let mut c = std::process::Command::new("/bin/sh");
        c.arg("-c").arg(cmd);
        c
    };
    match c.stderr(std::process::Stdio::inherit()).output() {
        Ok(o) => Ok(String::from_utf8_lossy(&o.stdout).into_owned()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => anyhow::bail!("No such file or directory - {first} (Errno::ENOENT)"),
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => anyhow::bail!("Permission denied - {first} (Errno::EACCES)"),
        Err(e) => Err(e.into()),
    }
}

/// The class name of a model file (`String#camelize` on its snake case name).
fn class_name(model: &str) -> String {
    model
        .split(|c: char| !c.is_ascii_alphanumeric())
        .map(|w| {
            let mut c = w.chars();
            c.next().map_or(String::new(), |f| f.to_uppercase().collect::<String>() + c.as_str())
        })
        .collect()
}

async fn table_exists(conn: &mut crate::db::sql::Conn, table: &str) -> bool {
    crate::db::sql::query(&format!("SELECT NULL AS 'nil' FROM `{table}` LIMIT 1")).fetch_optional(&mut *conn).await.is_ok()
}

/// `script/import_csv_data.rb [-n|-r]`, run from the server directory (it reads `./data/csv`
/// and hands `./tmp.csv` to the `sqlite3` command for `./data/game_dev2.db`, as the original does).
///
/// With the SQLite store each table is reset, filled by the `sqlite3` command through
/// `import_temp`, and copied into the model's table with fresh `created_at`/`updated_at`.
/// `suffix.blank?` is taken as the production environment has it (Sequel's blank
/// extension), as `CharaCard#base_charactor_id` needs it too.
pub async fn import_csv_data(pool: &DbPool, argv: &[String]) -> anyhow::Result<()> {
    if backtick("pwd")?.trim_end_matches('\n') == "/home/unlight/svn/trunk/app/server" {
        println!("このスクリプトはここで使用してはいけません");
        return Ok(());
    }
    let (mut numbering, mut restart) = (false, false);
    let mut over_text = "（ドロップモード：すべて捨てて作り直します。時間がかかりますが正確です ）";
    for a in argv {
        match a.as_str() {
            "-n" | "--numbering" => {
                numbering = true;
                over_text = "（ナンバリングモード：数値で指定されたファイルのみ更新します）";
            }
            "-r" | "--restart" => {
                restart = true;
                over_text = "（再開モード：数値で指定されたファイル以降を更新します）";
            }
            o if o.starts_with('-') => anyhow::bail!("invalid option: {o} (OptionParser::InvalidOption)"),
            _ => {}
        }
    }
    if numbering && restart {
        println!("Option n, r は同時に指定出来ません。");
        return Ok(());
    }
    println!("serverに存在するcsvdataでインポートしますか (sb){over_text}");
    let arg = gets_chomp()?;
    if arg != "sb" {
        println!("error!無効な値です");
        return Ok(());
    }
    println!("SandBox版CSVをDBに適用します OK? (y/n)");
    if gets_chomp()? != "y" {
        return Ok(());
    }
    let csv = regex::Regex::new(r"([^/]+)\.csv").unwrap();

    // print_file_list
    let mut file_list: Vec<String> = Vec::new();
    let (mut import_list, mut restart_point) = (Vec::new(), 0);
    if numbering || restart {
        for dir in [format!("./data/csv/{arg}/"), "./data/csv/ja/".to_string()] {
            let mut files = Vec::new();
            find(&dir, &mut files)?;
            for (file, _) in files {
                if !file.ends_with(".csv") {
                    continue;
                }
                let sig = singularize(&csv.captures(&file).unwrap()[1]);
                if !file_list.contains(&sig) {
                    file_list.push(sig);
                    let cnt = file_list.len();
                    if cnt % 2 == 0 {
                        println!("{:2} {:<30}  {:2} {:<30}", cnt - 1, file_list[cnt - 2], cnt, file_list[cnt - 1]);
                    }
                }
            }
        }
        let cnt = file_list.len() + 1;
        if cnt % 2 == 0 {
            println!("{:2} {:<30}", cnt - 1, file_list[cnt - 2]);
        }
        println!("番号を指定指定して下さい。{}", if numbering { "数値以外の文字で区切って複数入力可。" } else { "" });
        let line = gets_chomp()?;
        if numbering {
            let mut parts: Vec<&str> = regex::Regex::new(r"[^0-9]+").unwrap().split(&line).collect();
            while parts.last() == Some(&"") {
                parts.pop();
            }
            import_list = parts.into_iter().map(ruby_to_i).collect();
        } else {
            restart_point = ruby_to_i(&line);
        }
    }
    let number = |m: &str| file_list.iter().position(|x| x == m).map(|i| i as i64 + 1);

    let mut conn = pool.acquire().await?;
    let mut m_set: Vec<String> = Vec::new();
    for dir in [arg.as_str(), "ja"] {
        let mut files = Vec::new();
        find("./data/csv", &mut files)?;
        for (f, is_dir) in files {
            if is_dir || f.contains("svn") || !f.contains(&format!("/{dir}/")) {
                continue;
            }
            let m = singularize(&csv.captures(&f).ok_or_else(|| anyhow::anyhow!("undefined method `[]' for nil:NilClass (NoMethodError)"))?[1]);
            if m_set.contains(&m) {
                continue;
            }
            m_set.push(m.clone());
            if numbering && !number(&m).is_some_and(|n| import_list.contains(&n)) {
                continue;
            }
            if restart {
                match number(&m) {
                    Some(n) if n < restart_point => continue,
                    Some(_) => {}
                    None => anyhow::bail!("undefined method `<' for nil:NilClass (NoMethodError)"),
                }
            }
            println!("reset {m}");
            let model = crate::db::MODEL_MIGRATIONS
                .as_array()
                .unwrap()
                .iter()
                .find(|e| e["loaded"] == true && !e["table"].is_null() && class_name(e["model"].as_str().unwrap()) == m)
                .ok_or_else(|| anyhow::anyhow!("uninitialized constant Unlight::{m} (NameError)"))?;
            crate::db::sql::query(&format!("DROP TABLE IF EXISTS `{}`", model["table"].as_str().unwrap())).execute(&mut conn).await?;
            for sql in model["create"].as_array().unwrap() {
                crate::db::sql::query(sql.as_str().unwrap()).execute(&mut conn).await?;
            }
            // MySQL and PostgreSQL: the `sqlite3` command can only fill a SQLite file, so the
            // table is built in a scratch SQLite file exactly as on the SQLite store (same
            // affinity conversions) and its rows are copied over afterwards.
            let scratch = if pool.is_sqlite() {
                None
            } else {
                let _ = std::fs::remove_file("./tmp_import.db");
                let sp = crate::db::connect_with("./tmp_import.db", 1).await?;
                for sql in model["create"].as_array().unwrap() {
                    crate::db::sql::query(sql.as_str().unwrap()).execute(&sp).await?;
                }
                Some(sp)
            };
            println!("create {m}");
            backtick(&format!("cp {f} ./tmp.csv"))?;
            backtick("nkf -wLu --overwrite ./tmp.csv")?;
            let mut label: Vec<String> = backtick("sed -n \"1p\" ./tmp.csv")?
                .replace(['"', '\n', '\r'], "")
                .split(',')
                .map(str::to_string)
                .collect();
            // Ruby's `split` drops trailing empty fields.
            while label.last().is_some_and(|l| l.is_empty()) {
                label.pop();
            }
            backtick("sed -i -e \"1d\" ./tmp.csv")?;
            if table_exists(&mut conn, "import_temp").await {
                crate::db::sql::query("DROP TABLE `import_temp`").execute(&mut conn).await?;
            }
            let cols = label.iter().map(|c| format!("`{c}` String")).collect::<Vec<_>>().join(", ");
            // Sequel does not know the `temporary:` option (its name is `temp:`): an ordinary table.
            crate::db::sql::query(&format!("CREATE TABLE `import_temp` ({cols})")).execute(&mut conn).await?;
            if let Some(sp) = &scratch {
                crate::db::sql::query(&format!("CREATE TABLE `import_temp` ({cols})")).execute(sp).await?;
                backtick("sqlite3 -separator , ./tmp_import.db \".import ./tmp.csv import_temp\" > /dev/null 2>&1")?;
            } else {
                backtick("sqlite3 -separator , ./data/game_dev2.db \".import ./tmp.csv import_temp\" > /dev/null 2>&1")?;
            }
            // `suffix` is "" (only "sb" is accepted), which is `blank?` in the
            // production environment (Sequel's blank extension): no column swap.
            let table = model["table"].as_str().unwrap();
            let lang = regex::Regex::new(r"_tcn$|_en$|_scn$|_kr$|_fr$|_ina$|_thai$").unwrap();
            let model_cols: Vec<&String> = label.iter().filter(|c| !lang.is_match(c) && c.as_str() != "created_at").collect();
            let mut insert_cols: Vec<&str> = model_cols.iter().map(|c| c.as_str()).collect();
            insert_cols.extend(["created_at", "updated_at"]);
            let dates: Vec<&str> = insert_cols.iter().copied().filter(|c| c.ends_with("_at") && *c != "created_at" && *c != "updated_at").collect();
            let stamp = format!("'{}'", time::now().format("%Y-%m-%d %H:%M:%S UTC"));
            let q = |c: &str| format!("`{}`", c.replace('`', "``"));
            // `Model.insert(insert_colmuns, DB[:import_temp].select{select_colmuns})`
            let mut select: Vec<String> = model_cols.iter().map(|c| q(c)).collect();
            select.extend([stamp.clone(), stamp]);
            let sql = format!(
                "INSERT INTO {} ({}) SELECT {} FROM `import_temp`",
                q(table),
                insert_cols.iter().map(|c| q(c)).collect::<Vec<_>>().join(", "),
                select.join(", ")
            );
            // 空白のdateは空文字で入るのでnullにする
            let updates: Vec<String> =
                dates.iter().map(|col| format!("UPDATE {} SET {} = NULL WHERE ({} = '')", q(table), q(col), q(col))).collect();
            if let Some(sp) = scratch {
                crate::db::sql::query(&sql).execute(&sp).await?;
                for u in &updates {
                    crate::db::sql::query(u).execute(&sp).await?;
                }
                for t in [table, "import_temp"] {
                    crate::db::copy::copy_rows(&sp, &mut conn, t).await?;
                }
                let seq: Option<(i64,)> =
                    crate::db::sql::query_as("SELECT seq FROM sqlite_sequence WHERE name = ?").bind(table).fetch_optional(&sp).await.unwrap_or(None);
                if let Some((seq,)) = seq {
                    crate::db::copy::set_next_id(&mut conn, pool.backend(), table, seq).await?;
                }
                sp.close().await;
                let _ = std::fs::remove_file("./tmp_import.db");
            } else {
                crate::db::sql::query(&sql).execute(&mut conn).await?;
                for u in &updates {
                    crate::db::sql::query(u).execute(&mut conn).await?;
                }
            }
        }
    }
    if table_exists(&mut conn, "import_temp").await {
        crate::db::sql::query("DROP TABLE `import_temp`").execute(&mut conn).await?;
    }
    if std::path::Path::new("./tmp.csv").exists() {
        backtick("rm -f ./tmp.csv")?;
    }
    Ok(())
}

/// `script/backup_db.rb [-j] [-s]`, run from the server directory: master tables to
/// `./data/backup/<Model>_<yymmdd>.csv`.
pub async fn backup_db(pool: &DbPool, argv: &[String]) -> anyhow::Result<()> {
    const ENDS: [&str; 19] = [
        "Achievement", "ActionCard", "AvatarItem", "AvatarPart", "Channel", "CharaCardStory", "CharaCard", "CharaRecord", "Charactor",
        "Dialogue", "EquipCard", "EventCard", "Feat", "PassiveSkill", "QuestLand", "QuestMap", "Quest", "RealMoneyItem", "TreasureData",
    ];
    let mut orig = true;
    for a in argv {
        match a.as_str() {
            "-j" | "--japanese" => {}
            "-s" | "--sandbox" => {
                orig = false;
                println!("SBDBにした上書き.");
            }
            o if o.starts_with('-') => anyhow::bail!("invalid option: {o} (OptionParser::InvalidOption)"),
            _ => {}
        }
    }
    // system("rm ./data/backup/*.csv")
    let _ = std::process::Command::new("sh").arg("-c").arg("rm ./data/backup/*.csv").status();
    let mut models: Vec<&serde_json::Value> = crate::db::MODEL_MIGRATIONS.as_array().unwrap().iter().collect();
    models.sort_by_key(|e| format!("{}.rb", e["model"].as_str().unwrap()));
    let day = time::local_now().format("%y%m%d").to_string();
    for e in models {
        let m = class_name(e["model"].as_str().unwrap());
        if !(ENDS.iter().any(|x| m.ends_with(x)) || m.contains("WeaponCard")) {
            continue;
        }
        if !m.starts_with(|c: char| c.is_ascii_uppercase()) {
            continue;
        }
        // require: a model `unlight.rb` does not load makes its table now.
        let mut conn = pool.acquire().await?;
        crate::db::ensure_model(&mut conn, e).await?;
        println!("BackUp {m}");
        if !orig {
            anyhow::bail!("uninitialized constant BDB (NameError)");
        }
        let filename = format!("./data/backup/{m}_{day}.csv");
        let oldname = format!("./data/backup/old/{m}_{day}");
        let mut i = 0;
        while std::path::Path::new(&filename).exists() {
            let mut ofile = format!("{oldname}.csv");
            while std::path::Path::new(&ofile).exists() {
                ofile = format!("{oldname}_{i}.csv");
                i += 1;
            }
            std::fs::rename(&filename, &ofile).map_err(|_| anyhow::anyhow!("No such file or directory @ rb_file_s_rename - ({filename}, {ofile}) (Errno::ENOENT)"))?;
        }
        // if Unlight::M.superclass == Sequel::Model (not so for `Sequel::Model(:table)` classes)
        let Some(table) = e["table"].as_str().filter(|_| e["direct"] == true) else { continue };
        println!("Create BackUpFile{filename}");
        // csv_output
        let cols: Vec<(String, String)> =
            crate::db::columns(&mut conn, table).await?;
        let cols: Vec<(String, String)> = cols.into_iter().filter(|(n, _)| !(n.ends_with("_en") || n.ends_with("_scn"))).collect();
        let mut tsv = format!("{}\r\n", cols.iter().map(|c| c.0.as_str()).collect::<Vec<_>>().join(","));
        let select = cols.iter().map(|(n, _)| format!("CAST(`{n}` AS TEXT)")).collect::<Vec<_>>().join(", ");
        for row in crate::db::sql::query(&format!("SELECT {select} FROM `{table}`")).fetch_all(&mut conn).await? {
            for (i, (_, ty)) in cols.iter().enumerate() {
                let v: Option<String> = row.try_get::<Option<String>, usize>(i)?;
                let ty = ty.to_lowercase();
                let s = match v {
                    None => String::new(),
                    Some(v) if ty.contains("float") || ty.contains("double") || ty.contains("real") => {
                        v.parse::<f64>().map(crate::db::live_avatar_money::ruby_float).unwrap_or(v)
                    }
                    Some(v) if ty == "datetime" || ty == "timestamp" => {
                        time::parse(&v).map(|t| t.strftime("%Y-%m-%d %H:%M:%S UTC")).unwrap_or(v)
                    }
                    // The sqlite adapter's integer conversion proc: `s.to_i` ('' is 0).
                    Some(v) if matches!(ty.split('(').next().unwrap_or(""), "integer" | "smallint" | "mediumint" | "int" | "bigint") => {
                        crate::db::achievement::ruby_to_inum(&v).to_string()
                    }
                    Some(v) if ty == "boolean" => match v.as_str() {
                        "t" | "1" => "true".to_string(),
                        "f" | "0" => "false".to_string(),
                        _ => v,
                    },
                    Some(v) => v,
                };
                tsv.push('"');
                tsv.push_str(&s);
                tsv.push_str("\",");
            }
            tsv.push_str("\r\n");
        }
        std::fs::write(&filename, tsv).map_err(|_| anyhow::anyhow!("No such file or directory @ rb_sysopen - {filename} (Errno::ENOENT)"))?;
    }
    Ok(())
}

/// Sequel's integer typecast of a String: `value =~ /\A0+(\d)/ ? Integer(value, 10)
/// : Integer(value)`. `Kernel#Integer` allows surrounding whitespace, a sign and
/// single underscores between digits; without a base, a `0x`/`0b`/`0o`/`0d` or
/// bare `0` prefix picks the base (a leading zero is octal).
pub(crate) fn ruby_integer(s: &str) -> Option<i64> {
    let forced_dec = {
        let b = s.as_bytes();
        let z = b.iter().take_while(|&&c| c == b'0').count();
        z > 0 && b.get(z).is_some_and(|c| c.is_ascii_digit())
    };
    let t = s.trim_matches(|c: char| matches!(c, ' ' | '\t' | '\n' | '\x0b' | '\x0c' | '\r'));
    let (neg, d) = match t.as_bytes().first()? {
        b'-' => (true, &t[1..]),
        b'+' => (false, &t[1..]),
        _ => (false, t),
    };
    let (radix, d) = if forced_dec {
        (10, d)
    } else {
        let l = d.to_ascii_lowercase();
        if l.starts_with("0x") {
            (16, &d[2..])
        } else if l.starts_with("0b") {
            (2, &d[2..])
        } else if l.starts_with("0o") {
            (8, &d[2..])
        } else if l.starts_with("0d") {
            (10, &d[2..])
        } else if d.len() > 1 && d.starts_with('0') {
            (8, &d[1..])
        } else {
            (10, d)
        }
    };
    if d.is_empty() || d.starts_with('_') || d.ends_with('_') || d.contains("__") || !d.bytes().all(|b| (b as char).is_digit(radix) || b == b'_') {
        return None;
    }
    let v = i64::from_str_radix(&d.replace('_', ""), radix).ok()?;
    Some(if neg { -v } else { v })
}
