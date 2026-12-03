# mkuser.rb NAME: account with an avatar ([2,12,26,38], starter 21, tutorial 14), AP 5/5, no quests.
require 'securerandom'
$SERVER_NAME = 'legacy-prepare'
require '/tmp/fe-latest/tools/legacy-server/isolated_server'
include Unlight
require 'net/srp'
name = ARGV[0]; password = 'playpass1'
srp = SRP.new
salt = SecureRandom.hex(20)
verifier = srp.get_verifier(srp.get_private_key(name, password, salt))
abort 'regist failed' unless Player.regist(name, 'playtest@example.invalid', salt, verifier, SERVER_SB) == RG_NG[:none]
player = Player.first(name: name)
avatar = Avatar.regist(name, player.id, [2, 12, 26, 38], [21], player.server_type)
abort 'avatar failed' unless avatar && avatar.id
player.update_played_tutorial(14)
player.update_login_at
a = Avatar[avatar.id]
a.achievement_check
n = a.get_notice.split('|')
a.clear_notice(n.length, '') unless n.empty?
abort 'notices left' unless a.get_notice.empty?
a = Avatar[avatar.id]
puts "ok #{name} avatar #{a.id} energy #{a.energy}/#{a.energy_max} quests #{AvatarQuestInventory.filter(avatar_id: a.id).count}"
