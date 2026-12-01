# Feat characterization duel: like tools/legacy-server/duel.rb (frontend
# branch), but with real chara cards (feats, passives) from the CSVs and more
# events in the trace (feat/passive/buff/damage). The Rust twin is
# `duel-trace --feat` (rule/trace.rs). Copy this file next to duel.rb and run
#
#   DUEL_SCRIPT=duel_feat.rb DUEL_A=<cc ids> DUEL_B=<cc ids> [DUEL_RANK=10] \
#     run.py characterize --checkout <ruby checkout> --seed N --output out.json
#
# (run.py must pass DUEL_SCRIPT through instead of hard-coding duel.rb.)
require 'csv'
require 'json'

$SERVER_NAME = 'legacy-characterization'
require_relative 'isolated_server'
include Unlight

csv_root, seed_argument = ARGV
seed = Integer(seed_argument)
stage = 0
side_ids = [ENV.fetch('DUEL_A'), ENV.fetch('DUEL_B')].map { |s| s.split(',').map(&:to_i) }
ai_rank = Integer(ENV.fetch('DUEL_RANK', '10'))
all_ids = side_ids.flatten.uniq

csv_rows = ->(file) { CSV.read(File.join(csv_root, file), headers: true, encoding: 'bom|utf-8') }
event_rows = csv_rows.call('EventCards.csv').select do |row|
  row['filler'] == '1' || row['id'].to_i == JOKER_EVENT_CARD
end
action_ids = STAGE_DECK.fetch(stage).dup
event_rows.each do |row|
  copies = row['id'].to_i == JOKER_EVENT_CARD ? row['max_in_deck'].to_i : SLOT_MAX_EVENT * 2
  first = row['event_no'].to_i
  action_ids.concat((first...(first + copies)).to_a)
end
action_ids.uniq!
action_fields = %i[id u_type u_value b_type b_value event_no]
rows = csv_rows.call('ActionCards.csv').filter_map do |row|
  next unless action_ids.include?(row['id'].to_i)

  action_fields.to_h { |key| [key, Integer(row[key.to_s])] }
end

pick = lambda do |row, ints, strs|
  h = {}
  ints.each { |k| h[k] = row[k.to_s].to_i }
  strs.each { |k| h[k] = row[k.to_s].to_s }
  h
end

DB.transaction do
  DB[:action_cards].multi_insert(rows)
  event_rows.each do |row|
    DB[:event_cards].insert(id: row['id'].to_i, event_no: row['event_no'].to_i,
                            max_in_deck: row['max_in_deck'].to_i, filler: row['filler'] == '1')
  end
  csv_rows.call('CharaCards.csv').each do |row|
    next unless all_ids.include?(row['id'].to_i)

    DB[:chara_cards].insert(pick.call(row, %i[id level hp ap dp rarity deck_cost slot charactor_id next_id kind], %i[name]))
  end
  csv_rows.call('FeatInventories.csv').each do |row|
    next unless all_ids.include?(row['chara_card_id'].to_i)

    DB[:feat_inventories].insert(pick.call(row, %i[id chara_card_id feat_id], []))
  end
  csv_rows.call('PassiveSkillInventories.csv').each do |row|
    next unless all_ids.include?(row['chara_card_id'].to_i)

    DB[:passive_skill_inventories].insert(pick.call(row, %i[id chara_card_id passive_skill_id], []))
  end
  DB[:feats].multi_insert(csv_rows.call('Feats.csv').map do |row|
    pick.call(row, %i[id feat_no pow], %i[name dice_attribute caption condition])
  end)
  DB[:passive_skills].multi_insert(csv_rows.call('PassiveSkills.csv').map do |row|
    pick.call(row, %i[id passive_skill_no pow], %i[name caption])
  end)
  DB[:charactors].multi_insert(csv_rows.call('Charactors.csv').map do |row|
    pick.call(row, %i[id parent_id], %i[name chara_attribute])
  end)
end
EventCard.initialize_event_card
Feat.initialize_condition_method
PassiveSkill.initialize_condition_method

module ReplayClock
  class << self
    attr_accessor :tick

    def now
      Time.at(1_700_000_000 + Rational(tick, 10)).utc
    end
  end
end
module FixedTime
  def now
    ReplayClock.now
  end
end
ReplayClock.tick = 0
Time.singleton_class.prepend(FixedTime)
srand(seed)

FixtureDeck = Struct.new(:cards, :event_cards, :weapon_cards, :equip_cards)
FixtureAvatar = Struct.new(:name)
players = side_ids.map do |ids|
  FixtureDeck.new(ids.map { |id| CharaCard[id] }, ids.map { [] }, ids.map { [] }, ids.map { [] })
end
duel = MultiDuel.new(FixtureAvatar.new('Fixture A'), AI, *players,
                     RULE_3VS3, false, :quest_ai, stage, [0, 0, 0], [0, 0, 0], 0, 0,
                     BATTLE_TIMEOUT_TURN, ai_rank)

trace = []
record = lambda do |phase, payload = {}|
  trace << { tick: ReplayClock.tick, turn: duel.turn, phase: phase,
             hp: duel.entrants.map(&:total_hit_point) }.merge(payload)
end
plain = lambda do |v|
  case v
  when Array then v.map { |x| plain.call(x) }
  when Integer, true, false, nil, String then v
  when Float then v
  else v.class.name
  end
end
duel.entrants.each_with_index do |ent, side|
  ent.chara_cards.each_with_index do |cc, index|
    %w[on_feat_event off_feat_event use_feat_event on_passive_event off_passive_event use_passive_event
       on_buff_event off_buff_event update_buff_event change_chara_card_event].each do |name|
      cc.public_send("add_finish_listener_#{name}", lambda do |_cc, ret|
        record.call(name.delete_suffix('_event'), side: side, index: index, ret: plain.call(ret))
      end)
    end
  end
  %w[damaged_event healed_event party_damaged_event].each do |name|
    ent.public_send("add_finish_listener_#{name}", lambda do |_ent, ret|
      record.call(name.delete_suffix('_event'), side: side, ret: plain.call(ret))
    end)
  end
end
duel.add_finish_listener_start_turn_phase(->(_duel, _) { record.call('start_turn') })
duel.add_finish_listener_refill_card_phase(lambda do |_duel, hands|
  record.call('draw', cards: hands.map { |hand| hand.map(&:id) })
end)
duel.add_finish_listener_refill_event_card_phase(lambda do |_duel, hands|
  record.call('draw_event', cards: hands.map { |hand| hand.map(&:id) })
end)
duel.add_start_listener_move_card_drop_phase(lambda do |_duel|
  record.call('move_input')
  duel.alpha.init_done_action
end)
duel.add_finish_listener_determine_move_phase(lambda do |_duel, _|
  record.call('movement_resolved', initiative: duel.initi, distance: duel.alpha.distance)
end)

# Unlike duel.rb the player also plays special cards, so more feats fire.
submit_hand = lambda do |role, types|
  player = duel.alpha
  submitted = []
  player.cards.dup.each do |card|
    direction = if types.include?(card.u_type)
                  true
                elsif types.include?(card.b_type)
                  false
                end
    next if direction.nil? || card.event_no != 0

    player.public_send("#{role}_card_add_action", [card.id], [direction])
    submitted << [card.id, direction] if player.battle_table.include?(card)
  end
  player.public_send("#{role}_done_action")
  submitted
end
duel.add_start_listener_attack_card_drop_phase(lambda do |_duel|
  if duel.first_entrant == duel.alpha
    type = duel.alpha.distance <= 1 ? ActionCard::SWD : ActionCard::ARW
    record.call('player_attack_input', submitted: submit_hand.call('attack', [type, ActionCard::SPC]))
  else
    record.call('cpu_attack_input')
  end
end)
duel.add_start_listener_deffence_card_drop_phase(lambda do |_duel|
  if duel.second_entrant == duel.alpha
    record.call('player_defence_input', submitted: submit_hand.call('deffence', [ActionCard::DEF, ActionCard::SPC]))
  else
    record.call('cpu_defence_input')
  end
end)
duel.add_finish_listener_determine_battle_point_phase(lambda do |_duel, tables|
  record.call('battle_points', points: duel.bp.dup,
              tables: tables.map { |table| table.map(&:id) })
end)
duel.add_finish_listener_battle_result_phase(lambda do |_duel, dice|
  record.call('dice', dice: dice, damage: duel.tmp_damage)
end)
duel.add_finish_listener_damage_phase(->(_duel, _) { record.call('damage_resolved') })
duel.add_finish_listener_change_initiative_phase(->(_duel, _) { record.call('initiative_changed', initiative: duel.initi) })
duel.add_finish_listener_finish_turn_phase(->(_duel, _) { record.call('finish_turn') })

duel.alpha.start_ok
duel.three_to_three_duel
(1..30_000).each do |tick|
  ReplayClock.tick = tick
  MultiDuel.update if (tick % 3).zero?
  AI.update if (tick % 10).zero?
  break unless duel.result.empty?
end
abort "No legacy result after #{ReplayClock.tick} ticks at turn #{duel.turn}; last events #{trace.last(5).inspect}" if duel.result.empty?
result_codes = { RESULT_WIN => 'won', RESULT_LOSE => 'lost', RESULT_DRAW => 'draw' }
outcome = duel.result.map { |entrant| result_codes.fetch(entrant.fetch(:result)) }
record.call('finished', outcome: outcome, remaining_hp: duel.result.map { |entry| entry.fetch(:remain_hp) })

puts "CHARACTERIZATION #{JSON.generate(seed: seed, outcome: outcome, trace: trace)}"
