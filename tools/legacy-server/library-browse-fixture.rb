# Add known physical cards to the stock isolated Lobby fixture for Library browsing.
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
bootstrap, username = ARGV.fetch(0), ARGV.fetch(1)
require bootstrap
include Unlight

DB.transaction do
  ARGV.replace([bootstrap, username, 'classic'])
  load File.join(__dir__, 'lobby-halls-mutation-fixture.rb')

  avatar = Player.first(name: username).avatars.fetch(0)
  [7, 2001].each do |card_id|
    abort "Original Library card grant failed for #{card_id}" unless avatar.get_chara_card(card_id)
  end
  notices = avatar.get_notice.split('|')
  avatar.clear_notice(notices.length, '') unless notices.empty?
  abort 'Unexpected Library fixture notices' unless avatar.get_notice.empty?

  decks = avatar.refresh.chara_card_decks
  owned = decks[0].card_inventories.map(&:chara_card_id).sort
  abort 'Unexpected Library Binder' unless owned == [1, 7, 22, 31, 1004, 2001]
  abort 'Unexpected Library active deck' unless avatar.current_deck == 1 &&
    decks[1].card_inventories.map(&:chara_card_id) == [21]
  chronological = [6, 7].all? do |card_id|
    CharaCardStory.where(chara_card_id: card_id).any? { |story| !story.age_no.to_s.empty? }
  end
  abort 'Missing chronological story entries' unless chronological
end
