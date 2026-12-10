use unlight_server::db::{self, achievement::AchEvent, live_avatar::LiveAvatar};
use unlight_server::rule::reward::RewardEffect;

#[tokio::test]
async fn deck_exp_reward_finishes_leveling_the_deck_that_received_it() -> anyhow::Result<()> {
    let pool = unlight_server::db::fresh_db(":memory:", 1)
        .await?;
    db::create_schema(&pool).await?;
    unlight_server::db::sql::raw_sql(include_str!("fixtures/reward-deck-exp.sql"))
        .execute(&pool)
        .await?;
    // After the first deck's level 1 -> 2, the avatar's current deck becomes the second one.
    let mut conn = pool.acquire().await?;
    let trigger: &[&str] = match pool.backend() {
        unlight_server::db::sql::Backend::Sqlite => &["CREATE TRIGGER select_second_deck_after_first_level
             AFTER UPDATE OF level ON chara_card_decks
             WHEN NEW.id = 2 AND OLD.level = 1 AND NEW.level = 2
             BEGIN UPDATE avatars SET current_deck = 2 WHERE id = 1; END"],
        unlight_server::db::sql::Backend::MySql => &["CREATE TRIGGER select_second_deck_after_first_level
             AFTER UPDATE ON chara_card_decks FOR EACH ROW
             BEGIN IF NEW.id = 2 AND OLD.level = 1 AND NEW.level = 2 THEN UPDATE avatars SET current_deck = 2 WHERE id = 1; END IF; END"],
        unlight_server::db::sql::Backend::Postgres => &[
            "CREATE FUNCTION select_second_deck() RETURNS trigger LANGUAGE plpgsql AS
             'BEGIN UPDATE avatars SET current_deck = 2 WHERE id = 1; RETURN NULL; END'",
            "CREATE TRIGGER select_second_deck_after_first_level
             AFTER UPDATE OF level ON chara_card_decks FOR EACH ROW
             WHEN (NEW.id = 2 AND OLD.level = 1 AND NEW.level = 2) EXECUTE FUNCTION select_second_deck()",
        ],
    };
    for t in trigger {
        unlight_server::db::sql::raw_native(&mut conn, t).await?;
    }
    drop(conn);
    let mut avatar = LiveAvatar::load(&pool, 1).await?.expect("reward recipient");

    // The trigger puts a Lobby deck change at a reproducible point between the two level ups.
    avatar
        .apply_reward_effects(vec![RewardEffect::Exp(300), RewardEffect::DeckExp(300)])
        .await?;

    let decks: Vec<(i64, i64, i64, i64)> =
        unlight_server::db::sql::query_as("SELECT id, exp, level, max_cost FROM chara_card_decks ORDER BY id")
            .fetch_all(&pool)
            .await?;
    assert_eq!(decks, [(1, 0, 1, 45), (2, 555, 3, 47), (3, 0, 1, 45)]);
    assert_eq!(avatar.row.current_deck, Some(2));
    assert_eq!(
        avatar.ach.events,
        [
            AchEvent::LevelUp(2),
            AchEvent::LevelUp(3),
            AchEvent::LevelUp(4),
            AchEvent::LevelUp(5),
            AchEvent::LevelUp(6),
            AchEvent::LevelUp(7),
            AchEvent::Exp(300),
            AchEvent::DeckLevelUp(1),
            AchEvent::DeckLevelUp(1),
            AchEvent::DeckExp(0),
        ]
    );
    Ok(())
}
