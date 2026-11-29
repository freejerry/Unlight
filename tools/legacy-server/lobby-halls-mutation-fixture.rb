# Seed a disposable avatar for the original Lobby mutation checks.
$SERVER_NAME = 'source-lobby-halls-mutation-fixture'
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
require ARGV.fetch(0)
include Unlight

account = Player.first(name: ARGV.fetch(1))
abort 'Use a new isolated player' unless account && account.avatars.empty?

DB.transaction do
  avatar = Avatar.regist('館舍變更驗收', account.id, [2, 12, 26, 38], [21], account.server_type)
  abort 'Original avatar setup failed' unless avatar&.id

  account.update_played_tutorial(14)
  account.update_login_at
  avatar.init
  avatar.get_avatar_info_set
  binder_ids = [1, 22, 31, 1004]
  binder_ids.each { |card_id| abort 'Original Binder grant failed' unless avatar.get_chara_card(card_id) }

  avatar.achievement_check
  notices = avatar.get_notice.split('|')
  avatar.clear_notice(notices.length, '') unless notices.empty?
  abort 'Unexpected fixture notices' unless avatar.get_notice.empty?

  avatar.set_gems(1_000 - avatar.refresh.gems)
  tickets = avatar.tickets.size
  abort 'Missing original ticket stock' unless tickets.positive?
  abort 'Original ticket consumption failed' if tickets > 1 && !avatar.use_ticket(tickets - 1)

  decks = avatar.refresh.chara_card_decks
  abort 'Unexpected initial Binder' unless decks[0].card_inventories.map(&:chara_card_id).sort == binder_ids
  abort 'Unexpected initial party' unless decks[1].card_inventories.map(&:chara_card_id) == [21]
  abort 'Expected an empty Deck 2' unless decks[2].card_inventories.empty?
  abort 'Unexpected Gem balance' unless avatar.gems == 1_000
  abort 'Unexpected active ticket stock' unless avatar.tickets.size == 1
  abort 'Expected a two-item purchase at 500 Gems each' unless Shop.buy_article(0, SHOP_ITEM, 1, 1_000, avatar.coins, 2).first == 0
end
