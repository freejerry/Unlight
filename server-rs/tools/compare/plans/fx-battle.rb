# fx-battle.rb USER: check_source_battle prose fixtures. Env: FXB_CARDS=635,21 FXB_CLEAR=5 FXB_MAP=6 FXB_QUEST=82 FXB_SEED=29 FXB_DMG=6,0,0 FXB_EXP=n
ARGV.shift
ARGV[0] = ARGV[0] + "q"
load "/tmp/accept/mkuser.rb"
Sequel.extension :blank
id = Avatar.first(name: ARGV[0]).id
a = Avatar[id]
a.set_exp(ENV['FXB_EXP'].to_i) if ENV['FXB_EXP']
cards = (ENV['FXB_CARDS'] || '21').split(',').map(&:to_i)
a = Avatar[id]
starter = CardInventory.first(chara_card_deck_id: a.duel_deck.id)
unless cards.include?(21)
  abort 'starter to binder' unless Avatar[id].update_chara_card_deck(starter.id, 0, 0) == 0
end
cards.each_with_index do |c, pos|
  if c == 21 then inv = starter
  else
    a = Avatar[id]; a.get_chara_card(c)
    inv = CardInventory.filter(chara_card_deck_id: Avatar[id].binder.id, chara_card_id: c).order(:id).last
  end
  r = Avatar[id].update_chara_card_deck(inv.id, 1, pos)
  abort "deck #{c} #{r}" unless r == 0
end
if ENV['FXB_WEAPON']
  a = Avatar[id]
  w = a.get_slot_card(SCT_WEAPON, 10000, false); r = a.get_slot_card(SCT_WEAPON, 5024, false)
  res = Avatar[id].combine([w.id.to_s, r.id.to_s])
  err, placed = Avatar[id].update_slot_card_deck(w.id, 1, SCT_WEAPON, 0, 0)
  w = CharaCardSlotInventory[w.id]
  puts "weapon combine #{res.inspect} equip #{err.inspect} card #{w.card_id} exp #{w.exp} passive #{w.card.passive_id rescue '?'}"
end
if ENV['FXB_GEAR']
  c = ENV['FXB_GEAR'].to_i
  a = Avatar[id]; g = a.get_slot_card(SCT_WEAPON, c, false)
  err, placed = Avatar[id].update_slot_card_deck(g.id, 1, SCT_WEAPON, 0, 0)
  puts "gear #{c} equip #{err.inspect}"
end
if ENV['FXB_EVENT']
  c, pos = ENV['FXB_EVENT'].split(':').map(&:to_i)
  a = Avatar[id]; e = a.get_slot_card(SCT_EVENT, c, false)
  err, placed = Avatar[id].update_slot_card_deck(e.id, 1, SCT_EVENT, 0, pos || 0)
  puts "event #{c} equip #{err.inspect} #{placed.inspect}"
end
a = Avatar[id]
if ENV['FXB_CLEAR'] then a.quest_map_clear(ENV['FXB_CLEAR'].to_i); a.save_changes end
map = (ENV['FXB_MAP'] || '1').to_i; want = (ENV['FXB_QUEST'] || '1').to_i
if ENV['FXB_BOSS']
  f, n, sd = ENV['FXB_BOSS'].split(',').map(&:to_i)
  a = Avatar[id]; a.quest_flag = f; a.quest_clear_num = n; a.save_changes
  if sd < 0
    sd = (0..500).find { |x| ok = false; DB.transaction(rollback: :always) { srand(x); Avatar[id].get_boss_quest(f); ok = AvatarQuestInventory.first(avatar_id: id)&.quest_id == want }; ok }
    abort 'no srand gives the boss quest' unless sd
    puts "boss srand #{sd}"
  end
  srand(sd); r = Avatar[id].get_boss_quest(f)
  inv = AvatarQuestInventory.first(avatar_id: id)
  abort "boss quest #{r} #{inv&.quest_id}" unless inv&.quest_id == want
  if ENV['FXB_ENERGY'] then a = Avatar[id]; a.energy = ENV['FXB_ENERGY'].to_i; a.save_changes end
  a = Avatar[id]; a.achievement_check
  nn = a.get_notice.split('|'); a.clear_notice(nn.length, '') unless nn.empty?
  a = Avatar[id]
  deck = CardInventory.filter(chara_card_deck_id: a.duel_deck.id).order(:position).map { |i| [i.chara_card_id, i.position] }
  puts "battle fixture boss quest #{inv.quest_id} deck #{deck.inspect} lv #{a.level} energy #{a.energy}/#{a.energy_max} flag #{a.quest_flag} notice #{a.get_notice.inspect}"
  exit
end
if ENV['FXB_EX']
  sd = ENV['FXB_EX'].to_i
  if sd < 0
    sd = (0..3000).find { |x| ok = false; DB.transaction(rollback: :always) { srand(x); Avatar[id].get_ex_quest(map, 0); ok = AvatarQuestInventory.first(avatar_id: id)&.quest_id == want }; ok }
    abort 'no srand gives the ex quest' unless sd
    puts "ex srand #{sd}"
  end
  srand(sd); Avatar[id].get_ex_quest(map, 0)
  inv = AvatarQuestInventory.first(avatar_id: id)
  abort "ex quest #{inv&.quest_id}" unless inv&.quest_id == want
  if ENV['FXB_ENERGY'] then a = Avatar[id]; a.energy = ENV['FXB_ENERGY'].to_i; a.save_changes end
  a = Avatar[id]; a.achievement_check
  nn = a.get_notice.split('|'); a.clear_notice(nn.length, '') unless nn.empty?
  a = Avatar[id]
  deck = CardInventory.filter(chara_card_deck_id: a.duel_deck.id).order(:position).map { |i| [i.chara_card_id, i.position] }
  puts "battle fixture ex quest #{inv.quest_id} deck #{deck.inspect} lv #{a.level} energy #{a.energy}/#{a.energy_max} notice #{a.get_notice.inspect}"
  exit
end
found = nil
([ENV['FXB_SEED']].compact.map(&:to_i) + (0..3000).to_a).each do |s|
  DB.transaction(rollback: :always) { srand(s); Avatar[id].get_quest(map, 0); found = s if AvatarQuestInventory.first(avatar_id: id)&.quest_id == want }
  break if found
end
abort 'no seed gives the quest' unless found
srand(found)
abort 'quest failed' unless Avatar[id].get_quest(map, 0) == 0
inv = AvatarQuestInventory.first(avatar_id: id)
inv.set_damage_set(ENV['FXB_DMG'].split(',').map(&:to_i)) if ENV['FXB_DMG']
if ENV['FXB_ENERGY'] then a = Avatar[id]; a.energy = ENV['FXB_ENERGY'].to_i; a.save_changes end
a = Avatar[id]; a.achievement_check
n = a.get_notice.split('|'); a.clear_notice(n.length, '') unless n.empty?
a = Avatar[id]
deck = CardInventory.filter(chara_card_deck_id: a.duel_deck.id).order(:position).map { |i| [i.chara_card_id, i.position] }
puts "battle fixture seed #{found} quest #{inv.quest_id} deck #{deck.inspect} lv #{a.level} energy #{a.energy}/#{a.energy_max} dmg #{[inv.hp0, inv.hp1, inv.hp2].inspect} notice #{a.get_notice.inspect}"
