# Seed a disposable avatar for the original Lobby mutation checks.
$SERVER_NAME = 'source-lobby-halls-mutation-fixture'
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
require ARGV.fetch(0)
require 'sequel/extensions/blank'
include Unlight

account = Player.first(name: ARGV.fetch(1))
abort 'Use a new isolated player' unless account && account.avatars.empty?
mode = ARGV.fetch(2, 'classic')
active_tickets = { 'classic' => 1, 'extended' => 8, 'short' => 2, 'reorder-coin' => 1,
                   'equipped-character' => 1, 'equipped-sole' => 1, 'slot-browse' => 1, 'slot-edit' => 1,
                   'clothes-potion' => 1, 'main-item-ap-medicines' => 1, 'main-item-basis' => 1, 'main-item-parts' => 1, 'weapon-synthesis' => 1,
                   'weapon-synthesis-equip' => 1, 'weapon-synthesis-dedicated' => 1,
                   'weapon-synthesis-ordinary' => 1, 'weapon-synthesis-dedicated-levelup' => 1,
                   'weapon-synthesis-dedicated-craft' => 1, 'weapon-synthesis-dedicated-craft-levelup' => 1,
                   'weapon-synthesis-dedicated-craft-passive' => 1, 'weapon-synthesis-add-passive' => 1,
                   'weapon-synthesis-passive-material' => 1, 'weapon-synthesis-passive-base' => 1,
                   'weapon-synthesis-passive-dedicated' => 1, 'deck-grunwald-controls' => 1, 'lobby-stand-source' => 1 }.fetch(mode)
coin_trade = mode == 'reorder-coin'
deck_grunwald_controls = mode == 'deck-grunwald-controls'
lobby_stand_source = mode == 'lobby-stand-source'
clothes_potion = mode == 'clothes-potion'
main_item_ap_medicines = mode == 'main-item-ap-medicines'
main_item_basis = mode == 'main-item-basis'
# Black blouse #69, black eye patch #83 and the 30-day Witch earring #63, one part over capacity.
main_item_parts = mode == 'main-item-parts'
# One of each ITEM_BASIS effect that is not an AP potion, plus #261, whose AvatarItem#not_use refuses silently.
basis_items = { 25 => :friend_max_up, 37 => :part_max_up, 38 => :heal_ap_force, 39 => :ap_max_up, 40 => :reset_result,
                41 => :reset_bp, 53 => :get_gems, 85 => :get_new_deck, 233 => :get_gems, 261 => :not_use }
weapon_synthesis_equip = mode == 'weapon-synthesis-equip'
weapon_synthesis = mode == 'weapon-synthesis' || weapon_synthesis_equip
weapon_synthesis_dedicated_levelup = mode == 'weapon-synthesis-dedicated-levelup'
weapon_synthesis_dedicated = mode == 'weapon-synthesis-dedicated' || weapon_synthesis_dedicated_levelup
weapon_synthesis_dedicated_craft_levelup = mode == 'weapon-synthesis-dedicated-craft-levelup'
weapon_synthesis_dedicated_craft_passive = mode == 'weapon-synthesis-dedicated-craft-passive'
weapon_synthesis_dedicated_craft = mode == 'weapon-synthesis-dedicated-craft' ||
  weapon_synthesis_dedicated_craft_levelup || weapon_synthesis_dedicated_craft_passive
weapon_synthesis_passive_material = mode == 'weapon-synthesis-passive-material'
weapon_synthesis_passive_base = mode == 'weapon-synthesis-passive-base'
weapon_synthesis_passive_dedicated = mode == 'weapon-synthesis-passive-dedicated'
weapon_synthesis_add_passive = mode == 'weapon-synthesis-add-passive' || weapon_synthesis_passive_material
passive_material_id = 7001
if weapon_synthesis_passive_material
  requested_material = ARGV[3]
  abort 'Specify one original passive material ID from 7000 to 7005' unless requested_material&.match?(/\A700[0-5]\z/)
  passive_material_id = requested_material.to_i
end
if weapon_synthesis_passive_base
  requested_base = ARGV[3]
  abort 'Specify original passive base ID 9000 or 10000' unless %w[9000 10000].include?(requested_base)
  passive_base_id = requested_base.to_i
end
if weapon_synthesis_passive_dedicated
  requested_base = ARGV[3]
  abort 'Specify original dedicated passive base ID 10002 or 10007' unless %w[10002 10007].include?(requested_base)
  passive_dedicated_id = requested_base.to_i
end
avatar_name = '館舍變更驗收'
avatar_name = ARGV.fetch(3) if (main_item_basis || main_item_parts) && ARGV[3]
if (weapon_synthesis_passive_material || weapon_synthesis_passive_base || weapon_synthesis_passive_dedicated) && ARGV[4]
  avatar_name = ARGV[4]
  length = avatar_name.encode(Encoding::UTF_16LE).bytesize / 2 if avatar_name.valid_encoding?
  abort 'Specify an unused original avatar name of 3 to 12 characters' unless length&.between?(3, 12) &&
    Avatar.name_check(avatar_name) == Avatar::NAME_INPUT_SUCCESS
end
dedicated_weapon_roster = weapon_synthesis_dedicated || weapon_synthesis_dedicated_craft ||
  weapon_synthesis_add_passive || weapon_synthesis_passive_base || weapon_synthesis_passive_dedicated
weapon_synthesis_ordinary = mode == 'weapon-synthesis-ordinary'
medicines = { 1 => 2, 2 => 3, 3 => 2 }
slot_edit = mode == 'slot-edit'
slot_browse = mode == 'slot-browse' || slot_edit
equipped_sole = mode == 'equipped-sole'
equipped = mode == 'equipped-character' || equipped_sole || slot_browse
starting_gems = coin_trade || equipped ? 2_000 : 1_000
starting_gems = 6_000 if clothes_potion

DB.transaction do
  avatar = Avatar.regist(avatar_name, account.id, [2, 12, 26, 38], [21], account.server_type)
  abort 'Original avatar setup failed' unless avatar&.id

  account.update_played_tutorial(14)
  account.update_login_at
  avatar.init
  avatar.get_avatar_info_set
  binder_ids = [1, 22, 31, 1004]
  binder_ids += [COIN_CARD_ID] * 10 + [COIN_CARD_ID + 3] if coin_trade || weapon_synthesis_ordinary
  binder_ids << 3 if dedicated_weapon_roster || lobby_stand_source
  binder_ids.concat([11, 41]) if lobby_stand_source
  binder_ids.each { |card_id| abort 'Original Binder grant failed' unless avatar.get_chara_card(card_id) }
  party_ids = [21]
  party_ids += [1, 31] if mode == 'extended' || coin_trade
  party_ids += [1004, 31] if equipped && !equipped_sole
  party_ids << 3 if dedicated_weapon_roster || lobby_stand_source
  party_ids << 41 if lobby_stand_source
  party_ids.drop(1).each_with_index do |card_id, index|
    row = avatar.binder.card_inventories.find { |candidate| candidate.chara_card_id == card_id }
    abort 'Original party setup failed' unless row && avatar.update_chara_card_deck(row.id, 1, index + 1).zero?
    binder_ids.delete(card_id)
  end
  if lobby_stand_source
    alternate = avatar.binder.card_inventories.find { |row| row.chara_card_id == 31 }
    abort 'Unexpected original lobby stand profile' unless alternate && CharaCard[11].charactor_id == 2 &&
      avatar.update_chara_card_deck(alternate.id, 2, 0).zero?
    avatar.set_favorite_chara_id(2)
    binder_ids.delete(31)
    binder_ids.sort!
  end
  if deck_grunwald_controls
    product = RealMoneyItem[327]
    abort 'Unexpected original additional deck product' unless product &&
      [product.rm_item_type, product.item_id, product.num, product.extra_id] == [RMI_TYPE_DECK, 114060, 1, 0]
    avatar.real_money_item_to_item(product)
    fourth_deck = avatar.refresh.chara_card_decks.fetch(4)
    card = avatar.binder.card_inventories.find { |row| row.chara_card_id == 31 }
    white_event = avatar.get_slot_card(SCT_EVENT, 33, false)
    abort 'Unexpected original paid deck or White event fixture' unless
      [fourth_deck.name, fourth_deck.exp] == ['Deck 4', 114060] && avatar.current_deck == 1 &&
      card && avatar.update_chara_card_deck(card.id, 4, 0).zero? &&
      white_event && white_event.card.color == 1 && white_event.chara_card_deck_id == avatar.binder.id
    binder_ids.delete(31)
  end
  placements = []
  if weapon_synthesis || equipped
    placements = [[SCT_WEAPON, 208, 0, 0]]
    placements << [SCT_EVENT, 1, 0, 0] if equipped
    placements += [[SCT_EVENT, 17, 1, 1], [SCT_WEAPON, 1, 2, 0], [SCT_EVENT, 9, 2, 0]] if equipped && !equipped_sole
  elsif weapon_synthesis_ordinary
    # Keep a distinct ordinary dagger equipped so the purchased copy is the only material in the Binder.
    placements = [[SCT_WEAPON, 1, 0, 0]]
  end
  placements.each do |kind, card_id, deck_position, card_position|
    row = avatar.get_slot_card(kind, card_id, weapon_synthesis_ordinary)
    abort 'Original equipment grant failed' unless row
    error, placed = avatar.update_slot_card_deck(row.id, 1, kind, deck_position, card_position)
    abort 'Original equipment placement failed' unless error.zero? && placed.id == row.id
  end
  if slot_browse
    2.times do
      abort 'Original Binder weapon grant failed' unless avatar.get_slot_card(SCT_WEAPON, 2, false)
      abort 'Original Binder event grant failed' unless avatar.get_slot_card(SCT_EVENT, 9, false)
    end
  end
  if slot_edit
    abort 'Unexpected original white slot fixture' unless CharaCard[21].slot.zero? && CharaCard[1004].slot == 1 && EventCard[33].color == 1
    abort 'Original Binder white event grant failed' unless avatar.get_slot_card(SCT_EVENT, 33, false)
  end
  if coin_trade
    # Complete the original one-time weapon achievement before the purchase under test.
    abort 'Original weapon primer grant failed' unless avatar.get_slot_card(SCT_WEAPON, 2)
  end
  if weapon_synthesis
    [1, 5000, 5025].each do |id|
      abort 'Original weapon synthesis grant failed' unless avatar.get_slot_card(SCT_WEAPON, id, false)
    end
  end
  if weapon_synthesis_dedicated
    weapon = avatar.get_slot_card(SCT_WEAPON, 10000, false)
    relief = avatar.get_slot_card(SCT_WEAPON, 5024, false)
    abort 'Unexpected original dedicated weapon recipe' unless weapon && relief &&
      weapon.card.restriction == '1' && weapon.card.get_passive_id == [41] &&
      relief.card.weapon_type == WEAPON_TYPE_MATERIAL && relief.card.material_exp == 10 && relief.card.combine_cases.empty?
    result = avatar.combine([weapon.id.to_s, relief.id.to_s])
    weapon.refresh
    relief.refresh
    binder = avatar.binder.refresh
    deck = avatar.chara_card_decks.fetch(1).refresh
    abort 'Unexpected original dedicated weapon state' unless result == [true, 10000, weapon.id] &&
      binder.chara_card_slot_inventories.map(&:id) == [weapon.id] &&
      [weapon.level, weapon.exp, weapon.deck_cost, weapon.combine_passive_num_max] == [2, 10, 1, 0] &&
      [weapon.combine_param1_str, weapon.combine_param2, weapon.combine_param3] == ['0', 536881152, 0] &&
      relief.chara_card_deck_id.zero? && relief.before_deck_id == binder.id &&
      deck.current_cost == 22 && deck.chara_card_slot_inventories.empty?
    if weapon_synthesis_dedicated_levelup
      copper_relief = avatar.get_slot_card(SCT_WEAPON, 5025, false)
      abort 'Unexpected original dedicated upgrade material' unless copper_relief &&
        !copper_relief.combined? && copper_relief.card.weapon_type == WEAPON_TYPE_MATERIAL &&
        copper_relief.card.material_exp == 30 && copper_relief.card.combine_cases.empty? &&
        binder.refresh.chara_card_slot_inventories.map(&:id).sort == [weapon.id, copper_relief.id].sort
    end
  end
  if weapon_synthesis_ordinary
    base = avatar.get_slot_card(SCT_WEAPON, 1, false)
    mineral = avatar.get_slot_card(SCT_WEAPON, 5000, false)
    abort 'Unexpected original ordinary weapon recipe' unless base && mineral &&
      base.card.weapon_type == 0 && base.card.restriction.empty? && base.card.material_exp == 5 &&
      mineral.card.weapon_type == WEAPON_TYPE_MATERIAL && mineral.card.material_exp == 5
    avatar.binder.refresh
    Kernel.srand(3)
    begin
      result = avatar.combine([base.id.to_s, mineral.id.to_s])
    ensure
      Kernel.srand
    end
    base.refresh
    mineral.refresh
    binder = avatar.binder.refresh
    weapon_ids = binder.chara_card_slot_inventories.select { |row| row.kind == SCT_WEAPON }.map(&:id)
    packed = [base.level, base.exp, base.combine_param1_str, base.combine_param2, base.combine_param3]
    unless result == [true, 9005, base.id] && weapon_ids == [base.id] &&
           packed == [1, 5, '72058148088709120', 536881152, 0] &&
           mineral.chara_card_deck_id.zero? && mineral.before_deck_id == binder.id
      abort "Unexpected prepared source for ordinary weapon synthesis: #{[result, weapon_ids, packed, mineral.chara_card_deck_id, mineral.before_deck_id].inspect}"
    end
  end
  if weapon_synthesis_dedicated_craft || weapon_synthesis_add_passive || weapon_synthesis_passive_dedicated
    relief_requirements = weapon_synthesis_passive_material ? [[5025, 30]] : [[5026, 100]]
    expected_level = weapon_synthesis_passive_material ? 3 : 5
    relief_requirements.concat([[5025, 30], [5024, 10]]) if weapon_synthesis_dedicated_craft_levelup
    base, mineral = [1, 5000].map { |id| avatar.get_slot_card(SCT_WEAPON, id, false) }
    reliefs = relief_requirements.map do |id, experience|
      relief = avatar.get_slot_card(SCT_WEAPON, id, false)
      abort 'Unexpected original crest EXP material' unless relief &&
        relief.card.material_exp == experience && relief.card.combine_cases.empty?
      relief
    end
    abort 'Unexpected original crest base recipe' unless base && mineral && mineral.card.material_exp == 5
    materials = [mineral, *reliefs]
    experience = 5 + relief_requirements.sum { |_, amount| amount }
    Kernel.srand(3)
    begin
      materials.each do |material|
        avatar.binder.refresh
        outcome = avatar.combine([base.id.to_s, material.id.to_s])
        abort 'Original unrestricted crest base preparation failed' unless outcome == [true, 9005, base.id]
      end
    ensure
      Kernel.srand
    end
    base.refresh
    binder = avatar.binder.refresh
    expected_param2 = 536881152
    if weapon_synthesis_dedicated_craft_passive
      passive_material = avatar.get_slot_card(SCT_WEAPON, 7001, false)
      abort 'Unexpected original crest passive material' unless passive_material &&
        passive_material.card.material_exp == 15 && CharaCardSlotInventory.combine_check(base, [passive_material])
      binder.refresh
      outcome = avatar.combine([base.id.to_s, passive_material.id.to_s])
      abort 'Unexpected original addition of passive skill 44' unless outcome == [true, 9005, base.id] &&
        [base.refresh.get_all_passive_id, base.combine_cnt_str, base.combine_cnt_max_str, base.combine_passive_pass_set] ==
          [[44], '5|0', '5|0', [1]]
      2.times { abort 'Original passive expired during fixture preparation' unless base.use_combine_passive.empty? }
      abort 'Unexpected prepared original remaining passive uses' unless
        [base.refresh.get_all_passive_id, base.combine_cnt_str, base.combine_cnt_max_str, base.combine_passive_pass_set] ==
          [[44], '3|0', '5|0', [1]]
      materials << passive_material
      experience += passive_material.card.material_exp
      expected_param2 = 563357697
    end
    material_ids = weapon_synthesis_add_passive ? [passive_material_id, passive_material_id] : [6001, 6003]
    material_exp = weapon_synthesis_add_passive ? 15 : 10
    available_materials = material_ids.map { |id| avatar.get_slot_card(SCT_WEAPON, id, false) }
    prepared = [base.level, base.exp, base.combine_passive_num_max, base.combine_param1_str, base.combine_param2, base.combine_param3]
    abort 'Unexpected original combined weapon fixture' unless base.card.restriction.empty? &&
      prepared == [expected_level, experience, 1, '72058148088709120', expected_param2, 268435456] &&
      available_materials.all? { |row| row && !row.combined? && row.card.material_exp == material_exp } &&
      binder.refresh.chara_card_slot_inventories.map(&:id).sort == [base.id, *available_materials.map(&:id)].sort &&
      materials.all? { |row| row.refresh.chara_card_deck_id.zero? && row.before_deck_id == binder.id }
    if weapon_synthesis_add_passive
      eligible = available_materials.all? { |material| CharaCardSlotInventory.combine_check(base, [material]) }
      abort 'Unexpected original passive material eligibility' unless eligible
    # The legacy helper rejects full passive slots globally, unlike Flash's checkCrest and Avatar.combine.
    elsif !weapon_synthesis_dedicated_craft_passive && !CharaCardSlotInventory.combine_check(base, available_materials)
      abort 'Unexpected original crest material eligibility'
    end
    if weapon_synthesis_passive_dedicated
      require_relative 'weapon-dedicated-craft-qa-rng'
      crest_ids, roll, innate, restriction, passive_material_ids = {
        10002 => [[6001], 201, [43], '3', [7000, 7005, 7005]],
        10007 => [[6001, 6003], 2001, [48], '8', [7004, 7004]],
      }.fetch(passive_dedicated_id)
      selected = available_materials.select { |row| crest_ids.include?(row.card_id) }
      draw = WeaponDedicatedCraftFixture.install(account.name, {crest_ids=>roll})
      begin
        avatar.binder.refresh
        abort 'Unexpected original dedicated weapon draw' unless
          avatar.combine([base.id, *selected.map(&:id)].map(&:to_s)) == [true, passive_dedicated_id, base.id]
      ensure
        draw.disable
      end
      # Put the unselected Crest aside in the single-Crest fixture before testing passives.
      (available_materials - selected).each(&:delete_from_deck)
      passive_rows = passive_material_ids.map { |id| avatar.get_slot_card(SCT_WEAPON, id, false) }
      base.refresh
      abort 'Unexpected original dedicated passive fixture' unless
        [base.level, base.exp, base.combine_param1_str, base.combine_param2, base.combine_param3] ==
          [5, 105 + 10 * crest_ids.size, '72058148172924165', 536881152, 268435456] &&
        base.card.restriction == restriction && base.get_all_passive_id == innate && base.combine_passive_pass_set.empty? &&
        passive_rows.all? { |row| row && !row.combined? && row.card.material_exp == 15 } &&
        passive_rows.map { |row| CharaCardSlotInventory.combine_check(base, [row]) } == passive_material_ids.map { |id| id != 7000 } &&
        binder.refresh.chara_card_slot_inventories.map(&:id).sort == [base.id, *passive_rows.map(&:id)].sort &&
        available_materials.all? { |row| row.refresh.chara_card_deck_id.zero? && row.before_deck_id == binder.id }
    end
  end
  if weapon_synthesis_passive_base
    fortified_short_range = passive_base_id == 9000
    if fortified_short_range
      base = avatar.get_slot_card(SCT_WEAPON, 1, false)
      preparation = [[5000, 5, 9005], [5002, 15, 9000], [5024, 10, 9000], [5024, 10, 9000]]
      material_id, restriction, innate, stats = 7000, '', [], [1, 1, 0, -1]
    else
      base = avatar.get_slot_card(SCT_WEAPON, 10000, false)
      preparation = [[5024, 10, 10000], [5025, 30, 10000]]
      material_id, restriction, innate, stats = 7005, '1', [41], [0, 0, 0, 0]
    end
    abort 'Original passive base grant failed' unless base
    Kernel.srand(3) if fortified_short_range
    begin
      retired = preparation.map do |id, experience, result_id|
        ingredient = avatar.get_slot_card(SCT_WEAPON, id, false)
        abort 'Unexpected original passive base ingredient' unless ingredient && ingredient.card.material_exp == experience
        avatar.binder.refresh
        abort 'Original passive base preparation failed' unless
          avatar.combine([base.id.to_s, ingredient.id.to_s]) == [true, result_id, base.id]
        ingredient.refresh
      end
    ensure
      Kernel.srand if fortified_short_range
    end
    materials = Array.new(2) { avatar.get_slot_card(SCT_WEAPON, material_id, false) }
    base.refresh
    binder = avatar.binder.refresh
    abort 'Unexpected original passive base fixture' unless base.combined? && base.card.restriction == restriction &&
      [base.level, base.exp, base.combine_base_max, base.combine_add_max, base.combine_passive_num_max] == [3, 40, 2, 20, 1] &&
      [base.combine_base_sap, base.combine_base_sdp, base.combine_base_aap, base.combine_base_adp] == stats &&
      [base.combine_add_sap, base.combine_add_sdp, base.combine_add_aap, base.combine_add_adp] == [0, 0, 0, 0] &&
      base.get_all_passive_id == innate && base.combine_passive_pass_set.empty? &&
      materials.all? { |row| row && !row.combined? && row.card.material_exp == 15 && CharaCardSlotInventory.combine_check(base, [row]) } &&
      binder.chara_card_slot_inventories.map(&:id).sort == [base.id, *materials.map(&:id)].sort &&
      retired.all? { |row| row.chara_card_deck_id.zero? && row.before_deck_id == binder.id }
  end
  if clothes_potion
    2.times { abort 'Original Witch potion grant failed' unless avatar.get_item(3) }
  elsif main_item_parts
    [69, 83, 63].each { |id| abort 'Original part grant failed' unless avatar.get_part(id, true) }
    avatar.part_inventory_max = PartInventory.where(avatar_id: avatar.id).count - 1
    avatar.save_changes
  elsif main_item_basis
    basis_items.each_key { |id| abort 'Original basis item grant failed' unless avatar.get_item(id) }
    # A visible record and BP so the purification flames have something to reset.
    avatar.win, avatar.lose, avatar.draw, avatar.point = 3, 2, 1, 1600
    avatar.save_changes
  elsif main_item_ap_medicines
    medicines.each do |id, count|
      count.times { abort 'Original AP medicine grant failed' unless avatar.get_item(id) }
    end
  end

  avatar.achievement_check
  notices = avatar.get_notice.split('|')
  avatar.clear_notice(notices.length, '') unless notices.empty?
  abort 'Unexpected fixture notices' unless avatar.get_notice.empty?

  avatar.set_gems(starting_gems - avatar.refresh.gems)
  difference = active_tickets - avatar.tickets.size
  if difference.positive?
    difference.times { abort 'Original ticket grant failed' unless avatar.get_item(RARE_CARD_TICKET) }
  elsif difference.negative?
    abort 'Original ticket consumption failed' unless avatar.use_ticket(-difference)
  end

  decks = avatar.refresh.chara_card_decks
  abort 'Unexpected initial Binder' unless decks[0].card_inventories.map(&:chara_card_id).sort == binder_ids
  abort 'Unexpected initial party' unless decks[1].card_inventories.sort_by(&:position).map(&:chara_card_id) == party_ids
  slots = decks[1].chara_card_slot_inventories.map { |row| [row.kind, row.card_id, row.deck_position, row.card_position] }
  abort 'Unexpected attached slots in Deck 1' unless slots.sort == placements.sort
  expected_second_deck = lobby_stand_source ? [31] : []
  abort 'Unexpected Deck 2' unless decks[2].card_inventories.map(&:chara_card_id) == expected_second_deck
  if slot_browse
    binder_slots = decks[0].chara_card_slot_inventories.map { |row| [row.kind, row.card_id, row.deck_position, row.card_position] }
    expected_slots = [[SCT_WEAPON, 2, 0, 0]] * 2 + [[SCT_EVENT, 9, 0, 0]] * 2
    expected_slots << [SCT_EVENT, 33, 0, 0] if slot_edit
    abort 'Unexpected Binder slots' unless binder_slots.sort == expected_slots.sort
    abort 'Expected no equipped slots in Deck 2' unless decks[2].chara_card_slot_inventories.empty?
  end
  abort 'Unexpected Gem balance' unless avatar.gems == starting_gems
  abort 'Unexpected active ticket stock' unless avatar.tickets.size == active_tickets
  abort 'Expected a two-item purchase at 500 Gems each' unless Shop.buy_article(0, SHOP_ITEM, 1, 1_000, avatar.coins, 2).first == 0
  if mode == 'extended'
    abort 'Expected a two-card purchase at 100 Gems each' unless Shop.buy_article(0, SHOP_EVENT_CARD, 1, 1_000, avatar.coins, 2).first == 800
    abort 'Expected the 2,000 Gem card to exceed fixture funds' if Shop.buy_article(0, SHOP_EVENT_CARD, 3, 1_000, avatar.coins, 1).first
  end
  if coin_trade || weapon_synthesis_ordinary
    cost = [10, 0, 0, 1, 0, 0]
    coins = avatar.coins
    abort 'Unexpected physical coin stock' unless cost.each_index.map { |index| coins.fetch(index, []).size } == cost
    abort 'Unexpected mixed-currency weapon offer' unless Shop.buy_article(0, SHOP_WEAPON_CARD, 1, starting_gems, coins) == [starting_gems - 1_000, cost]
  end
  if equipped
    abort 'Unexpected original monster' unless CharaCard[1004].kind == 1
    abort 'Unexpected character offer' unless Shop.buy_article(0, SHOP_CHARA_CARD, 11, starting_gems, avatar.coins, 2) == [0, [0] * 6]
  end
  if weapon_synthesis
    base, mineral, relief = [1, 5000, 5025].map { |id| WeaponCard[id] }
    stock = decks[0].chara_card_slot_inventories
    abort 'Unexpected original weapon synthesis inventory' unless stock.map(&:card_id).sort == [1, 5000, 5025] &&
      stock.all? { |row| row.kind == SCT_WEAPON && !row.combined? }
    abort 'Unexpected original weapon synthesis masters' unless base.weapon_type == 0 && base.restriction.empty? &&
      [mineral.weapon_type, relief.weapon_type] == [WEAPON_TYPE_MATERIAL, WEAPON_TYPE_MATERIAL] &&
      [mineral.material_exp, relief.material_exp] == [5, 30] && mineral.combine_cases.size == 4 &&
      SC_LEVEL_EXP_TABLE.first(3) == [0, 10, 31]
    if weapon_synthesis_equip
      originals = stock.to_h { |row| [row.card_id, row.id.to_s] }
      base_id = originals.fetch(1)
      Kernel.srand(3)
      [5000, 5025].each do |material_id|
        result = avatar.combine([base_id, originals.fetch(material_id)])
        abort 'Original weapon synthesis preparation failed' unless result == [true, 9005, base_id.to_i]
      end
      combined = avatar.binder.refresh.chara_card_slot_inventories.fetch(0)
      abort 'Unexpected original combined weapon for equipment testing' unless
        avatar.binder.chara_card_slot_inventories.size == 1 && combined.id == base_id.to_i && combined.card_id == 9005 &&
        combined.combined? && [combined.level, combined.exp, combined.deck_cost, combined.combine_passive_num_max] == [3, 35, 1, 1] &&
        [combined.combine_base_sap, combined.combine_base_sdp, combined.combine_base_aap, combined.combine_base_adp] == [1, 0, 0, -1]
    end
  end
  if clothes_potion
    abort 'Expected the default blouse to be equipped' unless avatar.setted_parts_id_list.include?(42)
    abort 'The black blouse must be unowned' if avatar.parts_dupe_check(69)
    abort 'Unexpected black blouse offer' unless Shop.buy_article(0, SHOP_PART, 69, starting_gems, avatar.coins) == [1_000, [0] * 6]
    abort 'Expected two unused Witch potions' unless avatar.item_inventories.count { |row| row.avatar_item_id == 3 } == 2
    abort 'Expected four of five AP' unless avatar.refresh.energy_max == 5 && avatar.energy_use(1) == 4
  elsif main_item_basis
    effects = basis_items.keys.map { |id| AvatarItem::ITEM_EFFECTS.fetch(AvatarItem[id].item_no).first }
    abort 'Unexpected original basis item masters' unless effects == basis_items.values &&
      basis_items.keys.all? { |id| AvatarItem[id].kind == 0 }
    abort 'Expected four of five AP' unless avatar.refresh.energy_max == 5 && avatar.energy_use(1) == 4
  elsif main_item_ap_medicines
    amounts = medicines.keys.map { |id| AvatarItem::ITEM_EFFECTS.fetch(AvatarItem[id].item_no) }
    held = avatar.full_item_inventories.select { |row| medicines.key?(row.avatar_item_id) }
    abort 'Unexpected original AP medicine masters or stock' unless amounts == [[:heal_ap, 3], [:heal_ap, 10], [:heal_ap, 999]] &&
      held.all? { |row| row.state == ITEM_STATE_NOT_USE } && held.map(&:avatar_item_id).tally == medicines
    abort 'Expected two of sixteen AP' unless [avatar.energy, avatar.energy_max] == [5, 5] &&
      avatar.energy_use(3) == 2 && avatar.inc_ap_max(11).zero? && [avatar.refresh.energy, avatar.energy_max] == [2, 16]
  end
end
