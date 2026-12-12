//! M3: an avatar (the in-game character of a player) and what it owns. Read only.

use axum::extract::{Path, Query, State as S};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use unlight_server::db::sql::Arg;

use crate::auth::{Operator, Tier};
use crate::error::{ApiError, ApiResult};
use crate::rows::{count, fetch, int, object, paged, PageQ};
use crate::State;

pub fn routes() -> Router<State> {
    Router::new().route("/avatars/{id}", get(overview)).route("/avatars/{id}/{section}", get(section))
}

/// A section: its title, the select list, FROM ... WHERE (one `?`: the avatar id, or the
/// player id when `by_player`), the order and the column names.
struct Section {
    id: &'static str,
    title: &'static str,
    select: &'static str,
    from_where: &'static str,
    order: &'static str,
    columns: &'static [&'static str],
    by_player: bool,
}

const SECTIONS: &[Section] = &[
    Section {
        id: "decks",
        title: "牌組",
        select: "d.id, d.name, d.kind, d.level, d.exp, d.max_cost, d.status, \
                 (SELECT COUNT(*) FROM card_inventories ci WHERE ci.chara_card_deck_id = d.id) AS cards, d.created_at",
        from_where: "FROM chara_card_decks d WHERE d.avatar_id = ?",
        order: "d.id",
        columns: &["id", "name", "kind", "level", "exp", "max_cost", "status", "cards", "created_at"],
        by_player: false,
    },
    Section {
        id: "cards",
        title: "角色卡",
        select: "ci.id, ci.chara_card_deck_id AS deck_id, d.name AS deck_name, ci.position, ci.chara_card_id AS card_id, \
                 c.name, c.level, c.rarity, c.kind, ci.created_at",
        from_where: "FROM card_inventories ci JOIN chara_card_decks d ON d.id = ci.chara_card_deck_id \
                     LEFT JOIN chara_cards c ON c.id = ci.chara_card_id WHERE d.avatar_id = ?",
        order: "ci.chara_card_deck_id, ci.position, ci.id",
        columns: &["id", "deck_id", "deck_name", "position", "card_id", "name", "level", "rarity", "kind", "created_at"],
        by_player: false,
    },
    Section {
        id: "slots",
        title: "武器／裝備／事件卡",
        select: "s.id, s.chara_card_deck_id AS deck_id, d.name AS deck_name, s.kind, s.card_id, \
                 CASE s.kind WHEN 0 THEN w.name WHEN 1 THEN e.name WHEN 2 THEN ev.name END AS card_name, \
                 s.deck_position, s.card_position, s.level, s.exp, s.created_at",
        from_where: "FROM chara_card_slot_inventories s JOIN chara_card_decks d ON d.id = s.chara_card_deck_id \
                     LEFT JOIN weapon_cards w ON s.kind = 0 AND w.id = s.card_id \
                     LEFT JOIN equip_cards e ON s.kind = 1 AND e.id = s.card_id \
                     LEFT JOIN event_cards ev ON s.kind = 2 AND ev.id = s.card_id WHERE d.avatar_id = ?",
        order: "s.chara_card_deck_id, s.kind, s.id",
        columns: &["id", "deck_id", "deck_name", "kind", "card_id", "card_name", "deck_position", "card_position", "level", "exp", "created_at"],
        by_player: false,
    },
    Section {
        id: "items",
        title: "道具",
        select: "ii.id, ii.avatar_item_id AS item_id, i.name, ii.state, ii.use_at, ii.created_at",
        from_where: "FROM item_inventories ii LEFT JOIN avatar_items i ON i.id = ii.avatar_item_id WHERE ii.avatar_id = ?",
        order: "ii.id DESC",
        columns: &["id", "item_id", "name", "state", "use_at", "created_at"],
        by_player: false,
    },
    Section {
        id: "parts",
        title: "外觀部件",
        select: "pi.id, pi.avatar_part_id AS part_id, ap.name, pi.used, pi.end_at, pi.created_at",
        from_where: "FROM part_inventories pi LEFT JOIN avatar_parts ap ON ap.id = pi.avatar_part_id WHERE pi.avatar_id = ?",
        order: "pi.id DESC",
        columns: &["id", "part_id", "name", "used", "end_at", "created_at"],
        by_player: false,
    },
    Section {
        id: "quests",
        title: "任務",
        select: "aq.id, aq.quest_id, q.name, aq.status, aq.progress, aq.find_at, aq.created_at",
        from_where: "FROM avatar_quest_inventories aq LEFT JOIN quests q ON q.id = aq.quest_id WHERE aq.avatar_id = ?",
        order: "aq.id DESC",
        columns: &["id", "quest_id", "name", "status", "progress", "find_at", "created_at"],
        by_player: false,
    },
    Section {
        id: "achievements",
        title: "成就（紀錄）",
        select: "ai.id, ai.achievement_id, a.caption, ai.state, ai.progress, ai.end_at, ai.created_at",
        from_where: "FROM achievement_inventories ai LEFT JOIN achievements a ON a.id = ai.achievement_id WHERE ai.avatar_id = ?",
        order: "ai.id DESC",
        columns: &["id", "achievement_id", "caption", "state", "progress", "end_at", "created_at"],
        by_player: false,
    },
    Section {
        id: "friends",
        title: "好友",
        select: "f.id, f.related_player_id AS player_id, p.name, f.friend_type, f.created_at",
        from_where: "FROM friend_links f LEFT JOIN players p ON p.id = f.related_player_id WHERE f.relating_player_id = ?",
        order: "f.id DESC",
        columns: &["id", "player_id", "name", "friend_type", "created_at"],
        by_player: true,
    },
    Section {
        id: "profounds",
        title: "渦（Raid）",
        select: "pi.id, pi.profound_id, pd.name, pi.state, pi.score, pi.damage_count, pi.reward_state, pi.btl_count, pi.created_at",
        from_where: "FROM profound_inventories pi LEFT JOIN profounds pr ON pr.id = pi.profound_id \
                     LEFT JOIN profound_datas pd ON pd.id = pr.data_id WHERE pi.avatar_id = ?",
        order: "pi.id DESC",
        columns: &["id", "profound_id", "name", "state", "score", "damage_count", "reward_state", "btl_count", "created_at"],
        by_player: false,
    },
];

async fn overview(st: S<State>, op: Operator, Path(id): Path<i64>) -> ApiResult<Json<Value>> {
    op.require(&st, "M3", Tier::Read)?;
    let rows = fetch(&st.pool, "SELECT * FROM avatars WHERE id = ?", &[Arg::Int(id)]).await?;
    let r = rows.first().ok_or_else(|| ApiError::not_found("找不到這個角色"))?;
    let avatar = object(r);
    let player_id = int(r, "player_id");
    let player = fetch(&st.pool, "SELECT id, name, role, state, login_at FROM players WHERE id = ?", &[Arg::Int(player_id)]).await?;
    let mut sections = Vec::new();
    for s in SECTIONS {
        let key = if s.by_player { player_id } else { id };
        let n = count(&st.pool, &format!("SELECT COUNT(*) {}", s.from_where), &[Arg::Int(key)]).await?;
        sections.push(json!({ "id": s.id, "title": s.title, "count": n }));
    }
    // What the original will deliver at the next login (compensation) and the unread notices.
    let pending = |table: &str| format!("SELECT body, updated_at FROM {table} WHERE avatar_id = ?");
    let notices = fetch(&st.pool, &pending("avatar_notices"), &[Arg::Int(id)]).await?;
    let apologies = fetch(&st.pool, &pending("avatar_apologies"), &[Arg::Int(id)]).await?;
    let bodies = |rows: &[unlight_server::db::sql::Row]| -> Vec<Value> {
        rows.iter()
            .flat_map(|r| match r.raw("body") {
                Ok(unlight_server::db::sql::Val::Text(b)) => {
                    String::from_utf8_lossy(b).split('|').filter(|s| !s.is_empty()).map(|s| json!(s)).collect::<Vec<_>>()
                }
                _ => Vec::new(),
            })
            .collect()
    };
    // Unread notices, read the way the client reads them.
    let mut look = crate::modules::notices::Lookup::default();
    let mut readable = Vec::new();
    for b in bodies(&notices) {
        for n in look.decode_described(&st.pool, b.as_str().unwrap_or("")).await? {
            readable.push(json!(format!("【{}】{}", n["type_name"].as_str().unwrap_or(""), n["summary"].as_str().unwrap_or(""))));
        }
    }
    let state = player.first().map(|p| int(p, "state")).unwrap_or(0);
    let login_at = player.first().and_then(|p| p.try_get::<Option<String>, _>("login_at").ok().flatten());
    let (online, online_by) = crate::modules::assets::online(player_id, state, login_at.as_deref());
    Ok(Json(json!({
        "avatar": avatar,
        "player": player.first().map(object),
        "online": online,
        "online_by": online_by,
        "sections": sections,
        "pending_notices": readable,
        "pending_apologies": bodies(&apologies),
    })))
}

async fn section(st: S<State>, op: Operator, Path((id, sec)): Path<(i64, String)>, Query(p): Query<PageQ>) -> ApiResult<Json<Value>> {
    op.require(&st, "M3", Tier::Read)?;
    let s = SECTIONS.iter().find(|s| s.id == sec).ok_or_else(|| ApiError::not_found("沒有這個分頁"))?;
    let key = if s.by_player {
        let rows = fetch(&st.pool, "SELECT player_id FROM avatars WHERE id = ?", &[Arg::Int(id)]).await?;
        int(rows.first().ok_or_else(|| ApiError::not_found("找不到這個角色"))?, "player_id")
    } else {
        id
    };
    let mut t = paged(&st.pool, s.select, s.from_where, s.order, &[Arg::Int(key)], &p, s.columns).await?;
    t["title"] = json!(s.title);
    Ok(Json(t))
}
