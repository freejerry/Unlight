# fx-highlow.rb USER [card]: q568 holder per qa.md "重跑高低獎勵骰" (level 6, exp 165, AP 4/8 after the search, flag 21).
$HLCARD = (ARGV[2] || '25').to_i
ARGV.shift
ARGV[0] = ARGV[0] + "q"
load "/tmp/accept/mkuser.rb"
a = Avatar[Avatar.first(name: ARGV[0]).id]
a.set_exp(165)
a = Avatar[a.id]
a.quest_flag = 21
a.save
n = a.get_notice.split('|'); a.clear_notice(n.length, '') unless n.empty?
inv = CardInventory.first(chara_card_deck_id: Avatar[a.id].duel_deck.id)
inv.chara_card_id = $HLCARD; inv.save
id = a.id
found = nil
([190] + (0..3000).to_a).each do |s|
  DB.transaction(rollback: :always) { srand(s); Avatar[id].get_quest(22, 0); found = s if AvatarQuestInventory.first(avatar_id: id)&.quest_id == 568 }
  break if found
end
abort 'no seed gives the quest' unless found
srand(found)
a = Avatar[id]
abort 'quest failed' unless a.get_quest(22, 0) == 0
a = Avatar[id]
a.achievement_check
n = a.get_notice.split('|'); a.clear_notice(n.length, '') unless n.empty?
a = Avatar[id]
inv = AvatarQuestInventory.first(avatar_id: id)
puts "highlow fixture seed #{found} quest #{inv.quest_id} lv #{a.level} exp #{a.exp} energy #{a.energy}/#{a.energy_max} flag #{a.quest_flag} notice #{a.get_notice.inspect}"
