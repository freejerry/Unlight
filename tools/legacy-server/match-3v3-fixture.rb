# Seed a disposable avatar whose current deck holds one or three original characters for Match checks.
# Usage: ruby match-3v3-fixture.rb ISOLATED_SERVER_RB PLAYER_NAME AVATAR_NAME CARD_ID[,CARD_ID,CARD_ID] [WEAPON_ID[,WEAPON_ID,WEAPON_ID] [EVENT_ID,...]]
# A weapon ID of 0 leaves that party position unarmed.
# An optional sixth argument lists event card IDs for the first character's slots in order (0 leaves a slot empty).
# SEED_ITEMS, when set, lists AvatarItem IDs granted through Avatar#get_item, e.g. 10,10 for two copy tickets.
# SEED_BINDER_WEAPONS=COUNT:WEAPON_ID grants COUNT weapons to the Binder; SEED_BINDER_EVENTS=COUNT:EVENT_ID event cards.
# SEED_PARTS lists PART_ID[:SECONDS] parts granted through Avatar#get_part and worn with Avatar#equip_part; SECONDS
# moves a timed part's end_at that far from now, e.g. 57:60 for a hair crown that runs out in a minute.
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
  # The stock onboarding starts with Grunwald (#21). Other leads are granted and moved in through the original deck edit.
  starter = 21
  avatar = Avatar.regist(avatar_name, account.id, [2, 12, 26, 38], [starter], account.server_type)
  abort 'Original avatar setup failed' unless avatar&.id
  account.update_played_tutorial(14)
  account.update_login_at
  avatar.init
  avatar.get_avatar_info_set
  unless roster.include?(starter)
    row = avatar.refresh.chara_card_decks.fetch(1).card_inventories.find { |candidate| candidate.chara_card_id == starter }
    abort 'Original starter return failed' unless row && avatar.update_chara_card_deck(row.id, 0, 0).zero?
  end
  roster.each_with_index do |card_id, index|
    abort 'Original Binder grant failed' unless card_id == starter || avatar.get_chara_card(card_id)
    row = avatar.refresh.chara_card_decks.flat_map(&:card_inventories).find { |candidate| candidate.chara_card_id == card_id }
    abort 'Original party setup failed' unless row && avatar.update_chara_card_deck(row.id, 1, index).zero?
  end
  (ARGV[4] || '').split(',').map { |id| Integer(id, 10) }.each_with_index do |weapon_id, index|
    next if weapon_id.zero?
    row = avatar.get_slot_card(SCT_WEAPON, weapon_id, false)
    abort 'Original weapon grant failed' unless row && index < roster.size
    error, placed = avatar.update_slot_card_deck(row.id, 1, SCT_WEAPON, index, 0)
    abort 'Original weapon placement failed' unless error.zero? && placed.id == row.id
  end
  (ARGV[5] || '').split(',').map { |id| Integer(id, 10) }.each_with_index do |event_id, slot|
    next if event_id.zero?
    row = avatar.get_slot_card(SCT_EVENT, event_id, false)
    abort 'Original event card grant failed' unless row
    error, placed = avatar.update_slot_card_deck(row.id, 1, SCT_EVENT, 0, slot)
    abort "Original event card placement failed for ##{event_id} in slot #{slot} (#{error})" unless error.zero? && placed.id == row.id
  end
  # SEED_EXP=N sets the avatar's experience, e.g. one point under the next level to see a level-up result.
  if ENV.key?('SEED_EXP')
    avatar.exp = Integer(ENV['SEED_EXP'], 10)
    avatar.save_changes
  end
  ENV.fetch('SEED_ITEMS', '').split(',').map { |id| Integer(id, 10) }.each do |item_id|
    abort "Original item grant failed for ##{item_id}" unless avatar.get_item(item_id)
  end
  # SEED_BINDER_WEAPONS=COUNT:WEAPON_ID fills the Binder, e.g. 130:2 to pass Flash's signed-byte card_position.
  binder_count, binder_weapon = ENV.fetch('SEED_BINDER_WEAPONS', '0:0').split(':').map { |value| Integer(value, 10) }
  binder_count.times do
    abort "Original Binder weapon grant failed for ##{binder_weapon}" unless avatar.get_slot_card(SCT_WEAPON, binder_weapon, false)
  end
  binder_count, binder_event = ENV.fetch('SEED_BINDER_EVENTS', '0:0').split(':').map { |value| Integer(value, 10) }
  binder_count.times do
    abort "Original Binder event card grant failed for ##{binder_event}" unless avatar.get_slot_card(SCT_EVENT, binder_event, false)
  end
  ENV.fetch('SEED_PARTS', '').split(',').each do |entry|
    part_id, seconds = entry.split(':').map { |value| Integer(value, 10) }
    abort "Original part grant failed for ##{part_id}" unless avatar.get_part(part_id)
    inventory = avatar.refresh.part_inventories.select { |row| row.avatar_part_id == part_id }.max_by(&:id)
    avatar.equip_part(inventory.id)
    inventory.refresh
    if seconds
      inventory.end_at = Time.now.utc + seconds
      inventory.save_changes
    end
  end
  deck = avatar.refresh.chara_card_decks.fetch(1)
  abort "Unexpected original Match deck #{deck.cards_id.inspect}" unless deck.cards_id == roster && avatar.current_deck == 1
  puts({ avatar: avatar.id, deck: deck.cards_id, energy: avatar.energy }.inspect)
end
