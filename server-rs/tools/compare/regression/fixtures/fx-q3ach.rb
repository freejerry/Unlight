require 'securerandom'
$SERVER_NAME = 'legacy-prepare'
ARGV.shift
require '/tmp/fe-latest/tools/legacy-server/isolated_server'
include Unlight
require 'net/srp'
name = ARGV[0] + 'q'; password = 'playpass1'
srp = SRP.new
salt = SecureRandom.hex(20)
verifier = srp.get_verifier(srp.get_private_key(name, password, salt))
abort 'regist failed' unless Player.regist(name, 'playtest@example.invalid', salt, verifier, SERVER_SB) == RG_NG[:none]
player = Player.first(name: name)
avatar = Avatar.regist(name, player.id, [2, 12, 26, 38], [21], player.server_type)
player.update_played_tutorial(14)
player.update_login_at
a = Avatar[avatar.id]
a.quest_clear_num = 3
a.save
a = Avatar[avatar.id]
r = a.get_boss_quest(1)
inv = AvatarQuestInventory.first(avatar_id: a.id)
inv.hp0 = 1
inv.save
a = Avatar[avatar.id]
puts "q3ach fixture r #{r.inspect} quest #{inv.quest_id} status #{inv.status} energy #{a.energy} clear #{a.quest_clear_num} flag #{a.quest_flag}"
