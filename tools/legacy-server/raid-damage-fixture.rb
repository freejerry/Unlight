# Log damage by other avatars on a seeded disposable avatar's Profounds while it is online, through the original model.
# Usage: ruby raid-damage-fixture.rb ISOLATED_SERVER_RB PLAYER_NAME NAME:DAMAGE[,NAME:DAMAGE...]
# Each row is ProfoundLog::set_damage as RaidController#set_damage_log writes it for another player's hit; the
# avatar's next cs_update_boss_hp returns them as sc_send_boss_damage rows. NAME "0" logs a boss repair instead.
# RAID_DEFEAT=1 then finishes each Profound as another player's killing hit does (Profound#finish).
$SERVER_NAME = 'source-raid-damage-fixture'
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
require ARGV.fetch(0)
include Unlight

account = Player.first(name: ARGV.fetch(1))
avatar = account && account.avatars.first
abort 'Use a seeded isolated player' unless avatar
hits = ARGV.fetch(2).split(',').map { |hit| hit.split(':') }
abort 'Hits are NAME:DAMAGE' unless hits.all? { |hit| hit.size == 2 }
rows = []
ProfoundInventory.filter(avatar_id: avatar.id).all.each do |inventory|
  profound = inventory.profound
  boss = profound.p_data.get_boss_name
  hits.each_with_index do |(name, damage), other|
    repair = name == '0'
    log = ProfoundLog::set_damage(profound.id, repair ? 0 : 900_000 + other, repair ? boss : name, 0, Integer(damage, 10),
                                  repair ? '' : boss, repair ? 0 : 1)
    rows << { profound: profound.id, log: log.id, name: name, damage: log.damage }
  end
  if ENV['RAID_DEFEAT'] == '1'
    # RaidController#set_damage_log for the killing hit: the vortex is finished first, then the defeater recorded.
    profound.finish
    profound.set_defeat_avatar_id(900_000)
    rows << { profound: profound.id, finished: profound.state }
  end
end
puts({ avatar: avatar.id, logs: rows }.inspect)
