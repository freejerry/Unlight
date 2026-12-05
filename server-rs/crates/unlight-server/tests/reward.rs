use unlight_server::db::{self, achievement::AchEvent, live_avatar::LiveAvatar};
use unlight_server::rule::reward::RewardEffect;

#[tokio::test]
async fn deck_exp_reward_finishes_leveling_the_deck_that_received_it() -> anyhow::Result<()> {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await?;
    db::create_schema(&pool).await?;
    sqlx::raw_sql(include_str!("fixtures/reward-deck-exp.sql"))
        .execute(&pool)
        .await?;
    let mut avatar = LiveAvatar::load(&pool, 1).await?.expect("reward recipient");

    // The trigger puts a Lobby deck change at a reproducible point between the two level ups.
    avatar
        .apply_reward_effects(vec![RewardEffect::Exp(300), RewardEffect::DeckExp(300)])
        .await?;

    let decks: Vec<(i64, i64, i64, i64)> =
        sqlx::query_as("SELECT id, exp, level, max_cost FROM chara_card_decks ORDER BY id")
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
