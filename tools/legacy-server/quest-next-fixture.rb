# Seed the authored, immediate Q20380 mirror encounter for character NEXT rendering checks.
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
bootstrap, username = ARGV.fetch(0), ARGV.fetch(1)
require bootstrap
include Unlight

DB.transaction do
  ARGV.replace([bootstrap, username, 'classic'])
  load File.join(__dir__, 'lobby-halls-mutation-fixture.rb')

  avatar = Player.first(name: username).avatars.fetch(0)
  deck = avatar.chara_card_decks.fetch(1)
  grunwald = deck.card_inventories.first
  evarist = avatar.binder.card_inventories.find { |row| row.chara_card_id == 1 }
  abort 'Unexpected original sources' unless grunwald.chara_card_id == 21 && evarist && avatar.energy == 5
  abort 'Original two-member setup failed' unless avatar.update_chara_card_deck(grunwald.id, 1, 1).zero? &&
    avatar.update_chara_card_deck(evarist.id, 1, 0).zero? && deck.refresh.cards_id == [1, 21] &&
    deck.chara_card_slot_inventories.empty? && avatar.current_deck == 1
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
