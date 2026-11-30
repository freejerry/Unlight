# Seed authored, immediate encounters for fixed battle comparisons.
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
bootstrap, username = ARGV.fetch(0), ARGV.fetch(1)
mode = ARGV.fetch(2, 'next')
combined_weapon = mode == 'combined-weapon'
stand_three_card = mode == 'stand-three-card'
seed_mode = { 'next' => 'classic', 'combined-weapon' => 'weapon-synthesis-equip',
              'stand-three-card' => 'lobby-stand-source' }.fetch(mode)
require bootstrap
include Unlight

DB.transaction do
  account = Player.first(name: username)
  abort 'Use a registered isolated player' unless account
  unless stand_three_card && !account.avatars.empty?
    ARGV.replace([bootstrap, username, seed_mode])
    load File.join(__dir__, 'lobby-halls-mutation-fixture.rb')
    account.refresh
  end

  avatar = account.avatars.fetch(0)
  deck = avatar.chara_card_decks.fetch(1)
  if stand_three_card
    abort 'Use the original lobby stand test roster' unless deck.cards_id.sort == [3, 21, 41] &&
      avatar.chara_card_decks.fetch(2).cards_id == [31] && avatar.favorite_chara_id == 2 &&
      deck.status == CDS_NONE && avatar.energy == 5
    map_id, quest_id = 218, 20619
    quest = Quest[quest_id]
    abort 'Authored three-card encounter changed' unless quest.quest_map_id == map_id && quest.ap == 2 &&
      quest.get_end_position_set == [1] && quest.get_land_id(1) == 20222 && quest.get_position_stage(1) == 3 &&
      quest.get_position_enemy(1) == 10044 && CpuCardData[10044].chara_cards_id == [1007, 1008, 20006]
    inventory = AvatarQuestInventory.where(avatar_id: avatar.id, quest_id: quest_id)
    if inventory.empty?
      progress = avatar.get_quest_clear_num(map_id)
      begin
        Kernel.srand(32)
        abort 'Original three-card map grant seed changed' unless QuestMap[map_id].get_quest_id(progress) == quest_id
        Kernel.srand(32)
        abort 'Original three-card Quest grant was refused' unless avatar.get_ex_quest(map_id, 0).zero?
      ensure
        Kernel.srand
      end
    end
    owned = inventory.first
    abort 'Unexpected authored three-card Quest inventory' unless inventory.count == 1 && owned&.status == QS_NEW &&
      owned.progress.zero? && owned.get_damage_set == [0, 0, 0] && avatar.refresh.energy == 5
    next
  end
  grunwald = deck.card_inventories.first
  evarist = avatar.binder.card_inventories.find { |row| row.chara_card_id == 1 }
  if combined_weapon
    normal = deck.chara_card_slot_inventories.fetch(0)
    abort 'Original weapon return refused' unless normal.card_id == 208 &&
      avatar.update_slot_card_deck(normal.id, 0, SCT_WEAPON, 0, 1).first.zero?
  end
  abort 'Unexpected original sources' unless grunwald.chara_card_id == 21 && evarist && avatar.energy == 5
  abort 'Original two-member setup failed' unless avatar.update_chara_card_deck(grunwald.id, 1, 1).zero? &&
    avatar.update_chara_card_deck(evarist.id, 1, 0).zero? && deck.refresh.cards_id == [1, 21] &&
    deck.chara_card_slot_inventories.empty? && avatar.current_deck == 1
  if combined_weapon
    weapon = avatar.binder.refresh.chara_card_slot_inventories.find { |row| row.card_id == 9005 }
    abort 'Original combined weapon equipment refused' unless weapon&.combined? &&
      avatar.update_slot_card_deck(weapon.id, 1, SCT_WEAPON, 0, 0).first.zero?
    slots = deck.refresh.chara_card_slot_inventories
    abort 'Unexpected original equipment for this battle' unless slots.map(&:id) == [weapon.id] &&
      slots.first.deck_position.zero? && [slots.first.level, slots.first.exp] == [3, 35]
  end
  all_cards = avatar.refresh.chara_card_decks.flat_map(&:card_inventories)
  abort 'Unexpected original NEXT requirements or inventory' unless [1, 21].all? do |id|
    all_cards.count { |row| row.chara_card_id == id } == 1 && CharaCard[id].next_id == id + 1 &&
      CharaCard.down_tree(id + 1) == [id, 2]
  end

  map_id, quest_id = 211, 20380
  quest = Quest[quest_id]
  abort 'Authored mirror placement changed' unless quest.quest_map_id == map_id && quest.ap == 1 &&
    quest.get_land_id(1) == 10001 && quest.get_end_position_set == [1] && quest.get_position_enemy(1) == 20001 &&
    quest.get_position_stage(1) == 1 && CpuCardData[20001].chara_cards_id == [1]
  seed = 0
  progress = avatar.get_quest_clear_num(map_id)
  Kernel.srand(seed)
  abort 'Original event map grant seed changed' unless QuestMap[map_id].get_quest_id(progress) == quest_id
  Kernel.srand(seed)
  abort 'Original event grant was refused' unless avatar.get_ex_quest(map_id, 0).zero? && avatar.refresh.energy == 5
  owned = AvatarQuestInventory.first(avatar_id: avatar.id, quest_id: quest_id)
  abort 'Unexpected authored mirror Quest inventory' unless owned&.status == QS_NEW && owned.progress.zero? &&
    owned.get_damage_set == [0, 0, 0]
end
