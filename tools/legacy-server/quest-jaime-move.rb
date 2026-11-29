# Capture from a fresh staged TCN master via capture_quest_jaime.py.
require 'json'
require 'dalli'

# The in-process probe keeps only its own original cache metadata in memory.
module OfflineQuestCache
  def initialize(*)
    @store = {}
  end

  def get(key, *)
    bytes = @store[key]
    Marshal.load(bytes) if bytes
  end

  def set(key, value, *)
    @store[key] = Marshal.dump(value)
    true
  end

  def delete(key, *)
    @store.delete(key)
    true
  end

  def flush_all(*)
    @store.clear
    true
  end
end

Dalli::Client.prepend(OfflineQuestCache)
require 'sequel'
require 'sequel/extensions/blank'
$SERVER_NAME = 'quest-jaime-deck-probe-model'
require_relative 'isolated_server'
require 'controller/quest_controller'
require 'protocol/command/command'
require 'net/srp'
require 'securerandom'
include Unlight

module QuestTestClock
  class << self
    attr_accessor :tick
  end

  def now
    Time.at(1_790_000_000 + Rational(QuestTestClock.tick, 10)).utc
  end
end

class InProcessQuest
  include Unlight::QuestController
  attr_reader :duel, :replies

  def initialize(player)
    @uid = player.id
    @player = player
    @replies = []
  end

  def send_data(payload)
    opcode = payload.unpack1('n')
    command = Command::SEND_COMMANDS.fetch(opcode)
    return unless [6, 17, 37, 40, 41, 43, 44, 45, 46, 47, 48, 51, 60, 61, 62, 63, 67, 73, 77, 82, 84,
                   87, 92, 101, 102, 107, 108, 110, 115, 116, 128].include?(opcode) ||
      command[0] == :sc_duel_bonus_event

    abort 'Unexpected compressed packet in recorder' if command[2]
    offset = 2
    fields = (command[1] || []).map do |_, type, width|
      if type == :String
        width = payload.byteslice(offset, 4).unpack1('N')
        offset += 4
        value = payload.byteslice(offset, width).dup.force_encoding('UTF-8').scrub
      else
        format = {char: 'c', int: 'l>', Boolean: 'C'}.fetch(type)
        value = payload.byteslice(offset, width).unpack1(format)
        value = value != 0 if type == :Boolean
      end
      offset += width
      value
    end
    abort "Unexpected extra bytes after SC#{opcode}" if offset != payload.bytesize
    packet = {opcode: opcode, name: command[0], fields: fields, turn: @duel&.turn,
              tick: QuestTestClock.tick, bodyHex: payload.unpack1('H*')}
    if @duel && @duel.alpha && @duel.beta && [40, 44, 46, 47, 48, 51, 61, 84, 87, 101, 102, 110].include?(opcode)
      packet[:actionStock] = @duel.deck.size
      packet[:ownHand] = @duel.alpha.cards.map do |card|
        {id: card.id, up: card.instance_variable_get(:@dir) != false, eventNo: card.event_no, upper: [card.u_type, card.u_value],
         lower: [card.b_type, card.b_value]}
      end
    end
    if opcode == 101 && @duel
      cards = @duel.deck.instance_variable_get(:@deck_cards)
      packet[:firstVirusOffsetFromTop] = cards.reverse.index { |card| card.id == 3564 }
    end
    @replies << packet
  end
end

map_id, quest_id, land_id, battle_stage, cpu_id, foe_id = [1, 1, 201, 11, 201, 1004]
battle_seed = Integer(ARGV.fetch(0, '3'), 10)
mode = ARGV.fetch(1, 'skill')
abort 'Invalid isolated battle seed or mode' unless (0..32).cover?(battle_seed) && %w[skill control].include?(mode)
use_skill = mode == 'skill'
QuestTestClock.tick = 0
Time.singleton_class.prepend(QuestTestClock)

trace = {quest: quest_id, map: map_id, seed: battle_seed, mode: mode, decks: {player: [701], opponents: [[foe_id]]}, battles: [],
         evidence: 'Original QuestController decoding, stock Quest/AI/events and packet encoding in private SQLite rollback'}

DB.transaction(rollback: :always) do
  CharaCardDeck.initialize_CPU_deck
  username = 'q1jaimemodel'
  salt = SecureRandom.hex(20)
  srp = SRP.new
  verifier = srp.get_verifier(srp.get_private_key(username, SecureRandom.hex(10), salt))
  abort 'Private player creation failed' unless Player.regist(username, 'probe@example.invalid', salt, verifier, SERVER_SB) == RG_NG[:none]
  player = Player.first(name: username)
  avatar = Avatar.regist('潔米牌庫驗收', player.id, [2, 12, 26, 38], [21], player.server_type)
  abort 'Unexpected private avatar' unless avatar && avatar.refresh.energy == 5
  player.update_played_tutorial(14)
  player.update_login_at

  deck = avatar.chara_card_decks.fetch(1)
  starter = deck.card_inventories.first
  member = avatar.get_chara_card(701)
  abort 'Original Jaime grant or physical Deck 1 update rejected' unless
    member && avatar.update_chara_card_deck(starter.id, 0, 0).zero? &&
    avatar.update_chara_card_deck(member.id, 1, 0).zero? && deck.refresh.cards_id == [701] &&
    avatar.deck_clean_up(deck) && deck.event_cards_id == [[], [], []] &&
    deck.weapon_cards_id == [[], [], []] && deck.equip_cards_id == [[], [], []]

  character = CharaCard[701]
  feat = Feat[1410]
  virus = EventCard[105]
  abort 'Original Jaime, Spread of Troy or Virus master changed' unless
    character.charactor_id == 71 && character.hp == 9 && feat.feat_no == 400 && feat.condition == 'LMS:E1+' &&
    FeatInventory.first(chara_card_id: 701, feat_id: 1410) &&
    virus.event_no == 3564 && virus.max_in_deck == 66 && ActionCard[3564].event_no == 19

  quest = Quest[quest_id]
  abort 'Original authored encounter changed' unless quest.quest_map_id == map_id &&
    quest.get_land_id(1) == land_id && quest.get_end_position_set == [1] &&
    quest.get_position_enemy(1) == cpu_id && quest.get_position_stage(1) == battle_stage &&
    CpuCardData[cpu_id].chara_cards_id == [foe_id]

  obtain_seed = (0..16).find do |guess|
    Kernel.srand(guess)
    QuestMap[map_id].get_quest_id == quest_id
  end
  abort 'Original map gave no deterministic quest inventory grant' unless obtain_seed
  Kernel.srand(obtain_seed)
  abort 'Stock Q1 search refused' unless avatar.get_quest(1, 0).zero? && avatar.refresh.energy == 4
  trace[:questGrant] = {method: 'Avatar#get_quest(1,0)', seed: obtain_seed, searchAp: 1,
                        questStartAp: quest.ap, beforeStartEnergy: avatar.energy}

  inv = AvatarQuestInventory.first(avatar_id: avatar.id, quest_id: quest_id)
  abort 'Expected new and unwounded authored Quest' unless inv && inv.status == QS_NEW &&
    inv.progress.zero? && inv.get_damage_set == [0, 0, 0]

  connection = InProcessQuest.new(player)
  codec = Command.new(InProcessQuest, :Quest)
  inputs = []
  request = lambda do |opcode, bytes = '', fields = []|
    inputs << {opcode: opcode, fields: fields, turn: connection.duel&.turn, tick: QuestTestClock.tick,
               bodyHex: ([opcode].pack('n') + bytes).unpack1('H*')}
    connection.public_send(codec.method_list.fetch(opcode), bytes)
  end
  connection.do_login
  abort 'Fresh source quest ownership not reported' unless
    connection.replies.any? { |row| row[:opcode] == 6 && row[:fields].take(3) == [inv.id, quest_id, 0] }
  request.call(12, [inv.id, 1].pack('Nc'), [inv.id, 1])
  abort 'Source detail not confirmed' unless connection.replies.last[:fields] == [inv.id, QS_UNSOLVE, quest_id]
  request.call(13, [inv.id, 1].pack('Nc'), [inv.id, 1])
  abort 'Source start not confirmed' unless connection.replies.last[:fields] == [inv.id, QS_INPROGRESS, quest_id] &&
    deck.refresh.status == CDS_QUEST
  trace[:entryCommands] = inputs.dup
  trace[:entryReplies] = connection.replies.dup
  frame_offset = connection.replies.size
  command_offset = inputs.size
  guard = TracePoint.new(:call) do |event|
    next unless event.method_id == :initialize && event.defined_class == MultiDuel
    args = event.binding
    abort 'Wrong actual source constructor' unless
      args.local_variable_get(:pl).id == avatar.id && args.local_variable_get(:ai) == :quest_ai &&
      args.local_variable_get(:stage) == battle_stage && args.local_variable_get(:deck1).cards_id == [701] &&
      args.local_variable_get(:deck1).event_cards_id == [[], [], []] &&
      args.local_variable_get(:deck1).weapon_cards_id == [[], [], []] &&
      args.local_variable_get(:deck2).cards_id == [foe_id] && args.local_variable_get(:hp1_set) == [0, 0, 0] &&
      args.local_variable_get(:hp2_set) == [0, 0, 0]
    Kernel.srand(battle_seed)
    guard.disable
  end
  guard.enable
  request.call(16, [inv.id, 1, 1].pack('Ncc'), [inv.id, 1, 1])
  duel = connection.duel
  first = connection.replies.drop(frame_offset)
  abort 'Original Quest encounter missing' unless duel && !guard.enabled? &&
    first.take(3).map { |row| row[:opcode] } == [128, 37, 40] && first.first[:fields] == [1] &&
    duel.alpha.chara_cards.map(&:id) == [701] && duel.beta.chara_cards.map(&:id) == [foe_id]
  initial_hp = [duel.alpha.hit_points.dup, duel.beta.hit_points.dup]
  request.call(22)

  # The actual SC46 hand decides the test card. The fixture never deals or changes a card.
  pointer = frame_offset
  selected = nil
  acknowledged = false
  first_attack = nil
  2400.times do
    QuestTestClock.tick += 1
    MultiDuel.update if (QuestTestClock.tick % 3).zero?
    AI.update if (QuestTestClock.tick % 10).zero?
    batch = connection.replies.drop(pointer)
    pointer = connection.replies.size
    batch.each do |row|
      case row[:opcode]
      when 46
        abort 'Opening Move phase was replayed' if selected
        candidates = [true, false].flat_map do |up|
          duel.alpha.cards.each_with_index.filter_map do |card, index|
            type, value = up ? [card.u_type, card.u_value] : [card.b_type, card.b_value]
            special = type == ActionCard::SPC && value > 0
            [card, index, up, type, value] if special == use_skill && card.event_no.zero?
          end
        end
        abort 'No matching face in the original opening hand; rerun with a different seed' if candidates.empty?
        card, index, up, type, value = candidates.first
        selected = {id: card.id, index: index, up: up, type: type, value: value, hand: row.fetch(:ownHand)}
        request.call(23, [-1].pack('c'), [-1])
        if (card.instance_variable_get(:@dir) != false) != up
          request.call(32, [card.id, 0, index, up ? 1 : 0].pack('Nccc'), [card.id, 0, index, up])
        end
        request.call(24, [card.id, index, up ? 1 : 0].pack('Ncc'), [card.id, index, up])
      when 61
        next unless selected && row[:fields].first
        expected = [true, selected.fetch(:index), selected.fetch(:id)]
        abort "Original Move transfer mismatch: #{row[:fields]}" unless row[:fields] == expected && !acknowledged
        acknowledged = true
        request.call(26, [0, 0].pack('nn'), ['', ''])
      when 51
        first_attack = row if acknowledged
      end
    end
    break if first_attack || batch.any? { |row| row[:opcode] == 41 }
  end

  replies = connection.replies.drop(frame_offset)
  finish = replies.find { |row| row[:opcode] == 47 }
  result = replies.find { |row| row[:opcode] == 48 }
  ready = replies.find { |row| row[:opcode] == 107 && row[:fields] == [1410] }
  uses = replies.select { |row| row[:opcode] == 110 && row[:fields] == [true, 1410] }
  inits = replies.select { |row| row[:opcode] == 101 }
  abort 'The original Move failed to reach first attack' unless
    selected && finish && result && first_attack && acknowledged &&
    replies.index(finish) < replies.index(result) && replies.index(result) < replies.index(first_attack) &&
    result[:fields][2].split(',').map(&:to_i) == [selected.fetch(:id)] && first_attack[:turn] == 1
  abort 'An unrelated hand effect was mixed into opening Move' if
    replies[replies.index(finish)..replies.index(result)].any? { |row| [84, 87, 102].include?(row[:opcode]) }

  stock = finish.fetch(:actionStock)
  abort 'Expected positive preexisting ordinary stock' unless stock > 1
  if use_skill
    abort 'Source Spread of Troy must arm, add one Virus, announce its feat and finish the same Move' unless
      ready && replies.index(ready) < replies.index(finish) && inits.one? && uses.one? &&
      replies.index(finish) < replies.index(inits.first) && replies.index(inits.first) < replies.index(uses.first) &&
      replies.index(uses.first) < replies.index(result) &&
      inits.first[:fields] == [1] && inits.first[:bodyHex] == '006501' &&
      inits.first[:actionStock] == stock + 1 && (0..6).cover?(inits.first[:firstVirusOffsetFromTop]) &&
      inits.first[:ownHand] == finish[:ownHand] && result[:ownHand] == finish[:ownHand] &&
      result[:actionStock] == stock + 1 && first_attack[:actionStock] == stock + 1
  else
    abort 'The non-Special control must finish normal Move with unchanged deck' unless
      !ready && uses.empty? && inits.empty? && result[:actionStock] == stock && first_attack[:actionStock] == stock
  end

  trace[:joker] = {featId: 1410, actionCard: 3564, selected: selected, beforeStock: stock,
                   afterStock: result[:actionStock], ready: ready, finish: finish, deckInits: inits,
                   featsUsed: uses, moveResult: result, firstAttack: first_attack}
  trace[:battles] << {slot: 1, landId: land_id, stage: battle_stage, enemy: cpu_id, hp: initial_hp,
                      playerDamage: [0, 0, 0], turn: duel.turn, commands: inputs.drop(command_offset),
                      replies: replies, afterHp: [duel.alpha.hit_points.dup, duel.beta.hit_points.dup]}
end

abort 'Private account leaked beyond rollback' if Player.first(name: 'q1jaimemodel')
puts "TRACE #{JSON.generate(trace)}"
