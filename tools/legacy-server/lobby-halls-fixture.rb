# Seed the browse-only lobby hall checks through the original models.
$SERVER_NAME = 'source-lobby-halls-fixture'
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
require ARGV.fetch(0)
include Unlight

account = Player.first(name: ARGV.fetch(1))
abort 'Use a new isolated player' unless account && account.avatars.empty?

DB.transaction do
  avatar = Avatar.regist('館舍驗收', account.id, [2, 12, 26, 38], [21], account.server_type)
  abort 'Original avatar setup failed' unless avatar&.id

  account.update_played_tutorial(14)
  account.update_login_at
  avatar.init
  avatar.get_avatar_info_set
  [1, 5].each { |card_id| abort 'Original Binder grant failed' unless avatar.get_chara_card(card_id) }
  2.times { abort 'Original ticket grant failed' unless avatar.get_item(9) }

  avatar.achievement_check
  notices = avatar.get_notice.split('|')
  avatar.clear_notice(notices.length, '') unless notices.empty?
  abort 'Unexpected fixture notices' unless avatar.get_notice.empty?
  ids = ItemInventory.where(avatar_id: avatar.id).order(:id).select_map(:avatar_item_id)
  abort 'Unexpected physical ticket stock' unless ids == [9] * 5
end
