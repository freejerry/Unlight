ARGV.shift
ARGV[0] = ARGV[0] + "q"
load "/tmp/accept/mkuser.rb"
a = Avatar[Avatar.first(name: ARGV[0]).id]
a.quest_flag = $PMAP - 1
a.save
id = a.id
found = nil
(0..2000).each do |s|
  DB.transaction(rollback: :always) { srand(s); Avatar[id].get_quest($PMAP, 0); found = s if AvatarQuestInventory.first(avatar_id: id)&.quest_id == $PQUEST }
  break if found
end
abort 'no seed gives the quest' unless found
srand(found)
a = Avatar[id]
abort 'quest failed' unless a.get_quest($PMAP, 0) == 0
inv = AvatarQuestInventory.first(avatar_id: id)
inv.hp0 = $PHP
inv.save
a = Avatar[id]
puts "peace fixture seed #{found} quest #{inv.quest_id} energy #{a.energy} flag #{a.quest_flag} clear #{a.quest_clear_num}"
