# Seed a disposable avatar whose current deck holds one or three original characters for Match checks.
# Usage: ruby match-3v3-fixture.rb ISOLATED_SERVER_RB PLAYER_NAME AVATAR_NAME CARD_ID[,CARD_ID,CARD_ID]
$SERVER_NAME = 'source-match-3v3-fixture'
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
require ARGV.fetch(0)
require 'sequel/extensions/blank'
include Unlight

account = Player.first(name: ARGV.fetch(1))
abort 'Use a new isolated player' unless account && account.avatars.empty?
avatar_name = ARGV.fetch(2)
roster = ARGV.fetch(3).split(',').map { |id| Integer(id, 10) }
abort 'Specify one or three distinct original character cards' unless [1, 3].include?(roster.size) && roster.uniq.size == roster.size &&
  roster.all? { |id| CharaCard[id] }
abort 'Specify an unused original avatar name' unless Avatar.name_check(avatar_name) == Avatar::NAME_INPUT_SUCCESS

DB.transaction do
  # The original starter Grunwald (#21) takes deck slot 0, like the stock onboarding.
  avatar = Avatar.regist(avatar_name, account.id, [2, 12, 26, 38], [roster.first], account.server_type)
  abort 'Original avatar setup failed' unless avatar&.id
  account.update_played_tutorial(14)
  account.update_login_at
  avatar.init
  avatar.get_avatar_info_set
  roster.drop(1).each_with_index do |card_id, index|
    abort 'Original Binder grant failed' unless avatar.get_chara_card(card_id)
    row = avatar.refresh.binder.card_inventories.find { |candidate| candidate.chara_card_id == card_id }
    abort 'Original party setup failed' unless row && avatar.update_chara_card_deck(row.id, 1, index + 1).zero?
  end
  deck = avatar.refresh.chara_card_decks.fetch(1)
  abort "Unexpected original 3vs3 deck #{deck.cards_id.inspect}" unless deck.cards_id == roster && avatar.current_deck == 1
  puts({ avatar: avatar.id, deck: deck.cards_id, energy: avatar.energy }.inspect)
end
