# Give a seeded disposable avatar found Profounds (Raid vortices) through the original models.
# Usage: ruby raid-profound-fixture.rb ISOLATED_SERVER_RB PLAYER_NAME QUEST_MAP_ID [COUNT] [DATA_ID] [MAP:POS,...]
# Each Profound comes from Profound::get_new_profound_for_map, as the vortex-finding item makes it, and is taken with
# Avatar#get_profound as its finder. With DATA_ID (0 keeps the drawn one) every row uses that ProfoundData and its
# time limit instead. MAP:POS pins the drawn map region and cell of each row so two captures show the same layout.
# RAID_BOSS_BUFFS=ID:VALUE:TURN,... puts those statuses on every new row's boss through Profound#set_boss_buff, as a
# skill landing in an earlier duel leaves them (the limit is TURN minutes from now).
# RAID_DAMAGE_LOGS=CHARACTOR:DAMAGE,... logs earlier damage by those characters through ProfoundLog::set_damage, which
# is what the Rage passive ranks.
# RAID_OTHER_DAMAGE=NAME:DAMAGE,... logs damage by other avatars, which cs_update_boss_hp sends as damage rows.
# RAID_SOLVED=N ends the first N rows as RaidController#duel_finish_handler does when the avatar's hit defeats the
# boss (Profound#finish, ProfoundInventory#update_defeat, set_defeat_avatar_id, boss_battle_finish, set_losstime), so
# the next cs_check_profound_reward gives the rewards and writes the result notices.
# RAID_NOTICES=TYPE:BODY|TYPE:BODY writes those notices through Avatar#write_notice, with %1, %2 ... standing for the
# granted Profound IDs, for the notices a capture cannot reach by play (found by a friend, failed, other rewards).
$SERVER_NAME = 'source-raid-profound-fixture'
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
require ARGV.fetch(0)
include Unlight

account = Player.first(name: ARGV.fetch(1))
avatar = account && account.avatars.first
abort 'Use a seeded isolated player' unless avatar
map_id = Integer(ARGV.fetch(2), 10)
count = Integer(ARGV[3] || '1', 10)
data_id = Integer(ARGV[4] || '0', 10)
data = data_id.positive? ? ProfoundData[data_id] : nil
abort 'Unknown ProfoundData' if data_id.positive? && !data
places = (ARGV[5..] || []).join(',').split(',').map { |place| place.split(':').map { |value| Integer(value, 10) } }
boss_buffs = ENV.fetch('RAID_BOSS_BUFFS', '').split(',').map { |buff| buff.split(':').map { |value| Integer(value, 10) } }
abort 'RAID_BOSS_BUFFS takes ID:VALUE:TURN' unless boss_buffs.all? { |buff| buff.size == 3 }
damage_logs = ENV.fetch('RAID_DAMAGE_LOGS', '').split(',').map { |log| log.split(':').map { |value| Integer(value, 10) } }
abort 'RAID_DAMAGE_LOGS takes CHARACTOR:DAMAGE' unless damage_logs.all? { |log| log.size == 2 }
other_damage = ENV.fetch('RAID_OTHER_DAMAGE', '').split(',').map { |log| log.split(':') }
abort 'RAID_OTHER_DAMAGE takes NAME:DAMAGE' unless other_damage.all? { |log| log.size == 2 }
solved = Integer(ENV.fetch('RAID_SOLVED', '0'), 10)
close_in = ENV['RAID_CLOSE_IN'].to_s.empty? ? nil : Integer(ENV['RAID_CLOSE_IN'], 10)
rows = []
DB.transaction do
  count.times do |index|
    profound = Profound::get_new_profound_for_map(avatar.id, map_id, avatar.server_type, 0)
    abort 'Original Profound creation failed' unless profound
    if data
      profound.data_id = data.id
      profound.close_at = Time.now.utc + data.ttl.to_f * 60 * 60
      profound.save_changes
    end
    if close_in
      # The vortex closes this many seconds from now (its time limit runs out while the scene is open).
      profound.close_at = Time.now.utc + close_in
      profound.save_changes
    end
    if places[index]
      profound.map_id, profound.pos_idx = places[index]
      profound.save_changes
    end
    boss_buffs.each { |id, value, turn| profound.set_boss_buff(id, value, turn) }
    damage_logs.each { |charactor, damage| ProfoundLog::set_damage(profound.id, avatar.id, avatar.name, 0, damage, '', charactor) }
    other_damage.each_with_index do |(name, damage), other|
      ProfoundLog::set_damage(profound.id, 900_000 + other, name, 0, Integer(damage, 10), profound.p_data.get_boss_name, 1)
    end
    inventory = avatar.get_profound(profound, true)
    abort "Original Profound grant failed: #{inventory.inspect}" unless inventory.instance_of?(ProfoundInventory)
    if index < solved
      profound.finish
      inventory.update_defeat(30, 1)
      profound.set_defeat_avatar_id(avatar.id)
      inventory.boss_battle_finish
      profound.set_losstime
    end
    rows << { profound: profound.id, data: profound.data_id, hash: profound.profound_hash, map: profound.map_id,
              pos: profound.pos_idx, inventory: inventory.id, state: inventory.state, score: inventory.score }
  end
end
ENV.fetch('RAID_NOTICES', '').split('|').each do |notice|
  type, body = notice.split(':', 2)
  abort 'RAID_NOTICES takes TYPE:BODY' unless body
  avatar.write_notice(Integer(type, 10), body.gsub(/%(\d+)/) { rows.fetch(Integer(Regexp.last_match(1), 10) - 1)[:profound].to_s })
end
puts({ avatar: avatar.id, profounds: rows }.inspect)
