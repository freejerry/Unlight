ARGV.shift
ARGV[0] = ARGV[0] + "q"
load "/tmp/accept/mkuser.rb"
a = Avatar[Avatar.first(name: ARGV[0]).id]
abort 'quest failed' unless a.get_quest(1, 0) == 0
inv = AvatarQuestInventory.first(avatar_id: a.id)
inv.hp0 = 6
inv.save
puts "defeat fixture quest #{inv.quest_id} status #{inv.status} hp0 #{inv.hp0} find_at #{inv.find_at.inspect} energy #{Avatar[a.id].energy}"
