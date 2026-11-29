# Add stock result portraits to the isolated Library browse account.
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
bootstrap, username = ARGV.fetch(0), ARGV.fetch(1)
require bootstrap
include Unlight

DB.transaction do
  ARGV.replace([bootstrap, username])
  load File.join(__dir__, 'library-browse-fixture.rb')

  avatar = Player.first(name: username).avatars.fetch(0)
  abort 'Original Blaise card grant failed' unless avatar.get_chara_card(91)
  { 1 => 501, 3 => 506 }.each do |character_id, item_id|
    definition = AvatarItem.where(cond: character_id.to_s).first
    abort "Unexpected portrait definition for character #{character_id}" unless definition&.id == item_id && definition.kind == 5
    abort "Original portrait grant failed for #{item_id}" unless avatar.get_item(item_id)
  end
  notices = avatar.get_notice.split('|')
  avatar.clear_notice(notices.length, '') unless notices.empty?
  abort 'Unexpected Library portrait fixture notices' unless avatar.get_notice.empty?

  items = avatar.refresh.full_item_inventories.select { |row| [501, 502, 506].include?(row.avatar_item_id) }
  available = items.map { |row| [row.avatar_item_id, row.state] }.sort
  abort 'Unexpected Library portrait ownership or selected state' unless available == [[501, 0], [506, 0]]
  abort 'Unexpected Library portrait fixture favorite' unless avatar.favorite_chara_id == 3
end
