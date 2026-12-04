# Seed an isolated character-card growth exercise using the original Ruby inventory APIs.
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
bootstrap, username = ARGV.fetch(0), ARGV.fetch(1)
fixture = ARGV.fetch(2, 'two-copy')
rare_materials = { 1 => 10, 10006 => 10, 10007 => 10, 10008 => 10, 10009 => 10 }
episode_materials = { 1 => 10, 10021 => 15, 10022 => 15, 10006 => 5, 10010 => 5 }
monster_materials = { 1001 => 2, 1002 => 4, 1003 => 1 }
high_monster_levels = { 20053 => 5, 20026 => 10 }
monster_reserve = { 'monster-coin' => 1002, 'monster-coin-short' => 1002, 'monster-coin-high' => 20026 }[fixture]
active_cards, material_counts = {
  'two-copy' => [[1], { 1 => 2 }],
  'one-copy' => [[1], { 1 => 1 }],
  'chain-batch' => [[2, 3, 4], { 2 => 12, 3 => 4, 4 => 11 }],
  'next-matrix' => [[2, 2, 5], {}],
  'rare-first' => [[1], rare_materials],
  'rare-first-short' => [[1], rare_materials.merge(10009 => 9)],
  'rare-chain' => [[6, 5], { 6 => 1, 2 => 10, 3 => 10, 4 => 10, 5 => 10, 10006 => 20, 10007 => 30,
                            10008 => 30, 10009 => 35, 10010 => 30, 10012 => 3 }],
  'chaos-conversion' => [[6], { 6 => 2 }],
  'episode-first' => [[1], episode_materials],
  'episode-first-short' => [[1], episode_materials.merge(10010 => 4)],
  'monster-coin' => [[21], monster_materials],
  'monster-coin-short' => [[21], monster_materials.merge(1002 => 2)],
  'monster-coin-high' => [[21], { 20053 => 3, 20026 => 4 }],
  'coin-fragment' => [[21], { 10001 => 6 }],
  'reborn-empty' => [[21], { 2001 => 1 }],
}.fetch(fixture)
require bootstrap
include Unlight

DB.transaction do
  ARGV.replace([bootstrap, username, 'classic'])
  load File.join(__dir__, 'lobby-halls-mutation-fixture.rb')

  avatar = Player.first(name: username).avatars.fetch(0)
  starter = avatar.chara_card_decks.fetch(1).card_inventories.first
  abort 'Original starter return refused' unless starter.chara_card_id == 21 &&
    avatar.update_chara_card_deck(starter.id, 0, 0).zero?
  deck_inventory_ids = active_cards.map.with_index(1) do |card_id, deck_index|
    row = avatar.binder.refresh.card_inventories.find { |card| card.chara_card_id == card_id } || avatar.get_chara_card(card_id)
    abort 'Original party setup refused' unless row && avatar.update_chara_card_deck(row.id, deck_index, 0).zero?
    [row.id]
  end
  if monster_reserve
    reserve = avatar.get_chara_card(monster_reserve)
    abort 'Original monster reserve setup refused' unless reserve && avatar.update_chara_card_deck(reserve.id, 1, 1).zero?
    deck_inventory_ids.first << reserve.id
  end
  material_counts.each do |card_id, count|
    count.times { abort 'Original growth material grant failed' unless avatar.get_chara_card(card_id) }
  end
  notices = avatar.get_notice.split('|')
  avatar.clear_notice(notices.length, '') unless notices.empty?

  avatar.refresh
  binder_rows = avatar.binder.card_inventories
  expected_binder = ([1, 21, 22, 31, 1004] - active_cards) + material_counts.flat_map { |id, count| [id] * count }
  abort 'Unexpected growth material inventory' unless binder_rows.map(&:chara_card_id).sort == expected_binder.sort &&
    binder_rows.map(&:id).uniq.size == binder_rows.size
  decks = avatar.chara_card_decks.drop(1)
  expected_decks = deck_inventory_ids + Array.new(decks.size - deck_inventory_ids.size) { [] }
  abort 'Unexpected active cards' unless avatar.current_deck == 1 &&
    decks.map { |deck| deck.card_inventories.map(&:id) } == expected_decks && decks.all? { |deck| deck.chara_card_slot_inventories.empty? }
  cards = (1..5).map { |id| CharaCard[id] }
  recipes = [[1, 2], [2, 4], [3, 6], [4, 12]]
  abort 'Unexpected Ruby growth recipes' unless cards.map(&:level) == [1, 2, 3, 4, 5] && cards.map(&:charactor_id).uniq.size == 1 &&
    recipes.all? { |source, count| CharaCard.up_tree(source).first(2) == [source + 1, count] && CharaCard.down_tree(source + 1) == [source, count] }
  rare = CharaCard[6]
  abort 'Unexpected original R1 recipe' unless rare.level == 1 && rare.rarity == 6 && rare.charactor_id == cards.first.charactor_id &&
    CharaCard.up_tree(1).each_slice(2).include?([6, 10]) && CharaCard.down_tree(6) == rare_materials.to_a.flatten
  if fixture == 'rare-chain'
    rare_recipes = {
      7 => [6, 1, 2, 10, 10006, 10, 10007, 10, 10008, 10],
      8 => [7, 1, 3, 10, 10006, 10, 10007, 10, 10008, 10],
      9 => [8, 1, 4, 10, 10007, 10, 10008, 10, 10009, 20],
      10 => [9, 1, 5, 10, 10012, 3, 10009, 15, 10010, 30],
    }
    abort 'Unexpected original rare chain' unless rare_recipes.all? do |target, recipe|
      CharaCard[target].rarity == target && CharaCard[target].charactor_id == rare.charactor_id && CharaCard.down_tree(target) == recipe
    end
  elsif fixture == 'chaos-conversion'
    target = CharaCard[EX_TIPS_CARD_ID]
    abort 'Unexpected original EX conversion branch' unless target&.id == 10012 && target.kind != CC_KIND_CHARA &&
      rare.kind == CC_KIND_CHARA && CharaCard.up_tree(rare.id).last(2) == [target.id, 1] && EX_TIPS_RATE == 1
  elsif %w[episode-first episode-first-short].include?(fixture)
    episode = CharaCard[5001]
    abort 'Unexpected original Episode recipe' unless episode&.kind == CC_KIND_EPISODE &&
      episode.parent_id == cards.first.charactor_id && episode.level == 1 && episode.rarity == 6 &&
      CharaCard.up_tree(1).each_slice(2).include?([episode.id, 10]) && CharaCard.down_tree(episode.id) == episode_materials.to_a.flatten
  elsif fixture == 'monster-coin-high'
    abort 'Unexpected original Lv5/Lv10 monster coin recipes' unless high_monster_levels.all? do |id, level|
      card = CharaCard[id]
      card&.kind == CC_KIND_MONSTAR && card.level == level && CharaCard.up_tree(id) == [nil, 1, 10004, 3, 10005, 1]
    end
  elsif fixture == 'coin-fragment'
    abort 'Unexpected original coin fragment recipe' unless CharaCard[10001]&.kind == CC_KIND_COIN &&
      CharaCard.up_tree(10001) == [10006, 5] && CharaCard.down_tree(10006) == [10001, 5]
  elsif fixture == 'reborn-empty'
    abort 'Unexpected original Reborn growth tree' unless CharaCard[2001]&.kind == CC_KIND_REBORN_CHARA &&
      CharaCard.up_tree(2001).empty?
  elsif monster_reserve
    family = CharaCard.filter(charactor_id: 101).limit(3).all
    abort 'Unexpected original monster family and coin recipes' unless family.map(&:id) == [1001, 1002, 1003] &&
      family.all? { |card| card.kind == CC_KIND_MONSTAR } && family.map(&:level) == [1, 2, 3] &&
      family.each_with_index.all? do |card, index|
        CharaCard.up_tree(card.id) == [10001 + index, 1, 10004, 3, 10005, 1]
      end
  end
  abort 'Unexpected profile before upgrade' unless avatar.gems == 1_000 && [avatar.energy, avatar.energy_max] == [5, 5] &&
    avatar.tickets.size == 1 && avatar.get_notice.empty?
end
