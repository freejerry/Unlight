ARGV.shift
ARGV[0] = ARGV[0] + "q"
load "/tmp/accept/mkuser.rb"
a = Avatar[Avatar.first(name: ARGV[0]).id]
a.quest_clear_num = 3
a.save
id = a.id
found = nil
(0..300).each do |s|
  DB.transaction(rollback: :always) { srand(s); Avatar[id].get_quest(1, 0); found = s if AvatarQuestInventory.first(avatar_id: id)&.quest_id == 3 }
  break if found
end
abort 'no seed gives quest 3' unless found
srand(found)
a = Avatar[id]
abort 'quest failed' unless a.get_quest(1, 0) == 0
inv = AvatarQuestInventory.first(avatar_id: a.id)
puts "nextland fixture quest #{inv.quest_id} status #{inv.status} energy #{Avatar[a.id].energy} clear #{Avatar[a.id].quest_clear_num}"
