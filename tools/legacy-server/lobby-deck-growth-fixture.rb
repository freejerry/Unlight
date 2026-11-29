# Seed an isolated character-card growth exercise using the original Ruby inventory APIs.
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
bootstrap, username = ARGV.fetch(0), ARGV.fetch(1)
copies = { 'two-copy' => 2, 'one-copy' => 1 }.fetch(ARGV.fetch(2, 'two-copy'))
require bootstrap
include Unlight

DB.transaction do
  ARGV.replace([bootstrap, username, 'classic'])
  load File.join(__dir__, 'lobby-halls-mutation-fixture.rb')

  avatar = Player.first(name: username).avatars.fetch(0)
  deck = avatar.chara_card_decks.fetch(1)
  starter = deck.card_inventories.first
  evarist = avatar.binder.card_inventories.find { |row| row.chara_card_id == 1 }
  abort 'Unexpected original card setup' unless starter.chara_card_id == 21 && evarist
  abort 'Original party setup refused' unless avatar.update_chara_card_deck(starter.id, 0, 0).zero? &&
    avatar.update_chara_card_deck(evarist.id, 1, 0).zero?
  copies.times { abort 'Original growth material grant failed' unless avatar.get_chara_card(1) }
  notices = avatar.get_notice.split('|')
  avatar.clear_notice(notices.length, '') unless notices.empty?

  avatar.refresh
  binder_rows = avatar.binder.card_inventories
  abort 'Unexpected growth material inventory' unless binder_rows.map(&:chara_card_id).sort == [1] * copies + [21, 22, 31, 1004] &&
    binder_rows.map(&:id).uniq.size == binder_rows.size
  abort 'Unexpected unchanged active card' unless avatar.current_deck == 1 && deck.refresh.card_inventories.map(&:id) == [evarist.id] &&
    deck.chara_card_slot_inventories.empty? && avatar.chara_card_decks.drop(2).all? { |row| row.card_inventories.empty? }
  abort 'Unexpected Ruby growth recipe' unless CharaCard[1].level == 1 && CharaCard[2].level == 2 &&
    CharaCard[1].charactor_id == CharaCard[2].charactor_id && CharaCard.up_tree(1).first(2) == [2, 2] &&
    CharaCard.down_tree(2) == [1, 2]
  abort 'Unexpected profile before upgrade' unless avatar.gems == 1_000 && [avatar.energy, avatar.energy_max] == [5, 5] &&
    avatar.tickets.size == 1 && avatar.get_notice.empty?
end
