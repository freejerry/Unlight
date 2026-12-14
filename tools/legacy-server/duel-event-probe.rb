# Makes the original duel fire skill-only events at chosen turns, so both clients can be compared without the
# characters that own those skills. run.py --duel-events loads it into every service; nothing in app/server changes.
#
# DUEL_EVENTS is "TURN:ACTION,ACTION;TURN:ACTION". Each action runs for both entrants at the start of that turn's
# move phase, through the original model methods:
#   max=N      Entrant#cards_max=               (sc_entrant_cards_max_update_event)
#   lock=N     Entrant#card_lock_event on the first N hand cards (sc_card_lock_event)
#   unlock     Entrant#clear_card_locks_event   (sc_clear_card_locks_event)
#   value=U:B  ActionCard#rewrite_u_value / #rewrite_b_value on the first two plain hand cards
#              (sc_entrant_update_card_value_event)
#   turn=N     MultiDuel#set_turn(turn + N)     (sc_set_turn_event)
#   trap=FEAT/DISTANCE/TURN/VISIBLE   Entrant#trap_update_event (sc_entrant_trap_update_event); VISIBLE is 0 or 1
#   spring=FEAT/DISTANCE              Entrant#trap_action_event (sc_entrant_trap_action_event)
#   transform=TYPE   CharaCardEvent#on_transform_event on each standing character; TYPE 0 standard, 1 cat
#                    (sc_entrant_on_transform_event)
#   restore          CharaCardEvent#off_transform_event  (sc_entrant_off_transform_event)
#   cat=INDEX/VALUE  CharaCardEvent#update_cat_state_event (sc_cat_state_update_event); VALUE is 0 or 1
#   toys=N           CharaCardEvent#stuffed_toys_set_event (sc_entrant_stuffed_toys_set_event)
#   buff=ID/VALUE/TURN   sets that status on each standing character, then CharaCardEvent#on_buff_event
#                        (sc_buff_on_event)
#   unbuff=ID            ends that status, then CharaCardEvent#off_buff_event (sc_buff_off_event)
# The fog takes WHO: 0 or 1 for one entrant, 2 for both.
#   fog=WHO          Entrant#set_field_status_event(FOG, 1, 1) and CharaCardEvent#on_lost_in_the_fog_event
#                    (sc_set_field_status_event, sc_entrant_on_lost_in_the_fog_event)
#   unfog=WHO        CharaCardEvent#off_lost_in_the_fog_event and Entrant#set_field_status_event(FOG, 1, 0)
#   steal=WHO/COUNT  Entrant#steal_dealed_event, one card at a time (sc_entrant_steal_dealed_event); WHO is 0 or 1
#   grave=WHO/COUNT  Entrant#grave_dealed_event (sc_entrant_grave_dealed_event)
#   deal=WHO/ID+ID   Entrant#grave_dealed_event with those ActionCard ids (skipping ones in the deck or a hand), e.g.
#                    61 (sword 1 drawn with card_ev_100) to see an event-faced action card (use from turn 2 on)
#   eventcard=WHO/ID Entrant#special_event_card_dealed_event with EventCard ID, e.g. 95
#                    (sc_entrant_special_event_card_dealed_event)
#   damage=WHO/POINTS  Entrant#damaged_event (sc_entrant_damaged_event); 0 is the room host
#   pointdamage=WHO/POINTS  Entrant#damaged_event once the turn's first battle points are determined (after SC54,
#                    before the dice), as a feat's direct damage there would (sc_entrant_damaged_event)
#   tabledrop=WHO/COUNT  Entrant#discard_table_event on COUNT random cards of WHO's battle table, before the
#                    first exchange result of that turn (sc_entrant_discard_table_event)
#   tableflip=WHO/COUNT  Entrant#event_card_rotate_action turning the first COUNT cards of WHO's battle table over,
#                    at the same moment (sc_entrant_event_card_rotate_action)
#   light=WHO/RANGE  CharaCardEvent#in_the_fog_event for that entrant; RANGE is distances joined by "+", or empty
#                    (sc_entrant_in_the_fog_event)
#   hide=WHO/DIST    Entrant#hide_move_action (sc_entrant_hide_move_action)
#   heal=WHO/POINTS  Entrant#healed_event on WHO's standing character (sc_entrant_healed_event)
#   ease=WHO/FEAT_NO CharaCardEvent#easing_card_condition on WHO's standing character (WHO 2 for both): the feat's
#                    2+ conditions drop by one, as the combine weapon passives do (sc_entrant_update_feat_condition_event)
#   power=WHO/POINTS adds POINTS to WHO's attack point in that turn's exchange where WHO attacks, after the cards and
#                    feats are counted, through Entrant#point_rewrite_event (sc_entrant_point_rewrite_event); the
#                    dice follow it. An idle Flash guest then attacks with power, e.g. into a FEAT_THORN defence.
#   constraint=WHO/FLAG  Entrant#constraint_event: FLAG shuts Move actions (1 forward, 2 backward, 4 stay, 8 change),
#                    0 lifts them (sc_entrant_constraint_event)
#   passive=WHO/NO/0|1  CharaCardEvent#on_passive_event (1) or off_passive_event (0) for passive number NO of WHO's
#                    standing character (sc_entrant_on_passive_event / sc_entrant_off_passive_event)
#   drain=WHO/SLOT   FinishSkillDrainFeatFinishEvent with feat power 5: WHO's standing character takes the foe's
#                    feat in SLOT into its own slot 3 and leaves COFFIN_DAMAGE in its place, through
#                    CharaCard#override_my_feats (sc_entrant_change_feat_event); the original restores both
#                    three turns later. SLOT replaces the original's random pick.
module DuelEventProbe
  PLAN = ENV.fetch('DUEL_EVENTS', '').split(';').to_h do |part|
    turn, actions = part.split(':', 2)
    [Integer(turn), actions.split(',').map { |action| action.split('=', 2) }]
  end

  def probe_entrants(who)
    Integer(who) == 2 ? @entrants : [@entrants[Integer(who)]]
  end

  def move_card_drop
    # The duel enters this method again while it waits for both players, so each turn's plan runs once.
    @duel_event_probe_turns ||= {}
    plan = @duel_event_probe_turns[@turn] ? [] : PLAN[@turn] || []
    @duel_event_probe_turns[@turn] = true
    plan.each do |name, value|
      case name
      when 'turn' then set_turn(@turn + Integer(value))
      when 'max' then @entrants.each { |entrant| entrant.cards_max = Integer(value) }
      when 'unlock' then @entrants.each(&:clear_card_locks_event)
      when 'lock'
        @entrants.each { |entrant| entrant.cards.first(Integer(value)).each { |card| entrant.card_lock_event(card.id) } }
      when 'value'
        upper, lower = value.split(':').map { |number| Integer(number) }
        @entrants.each do |entrant|
          entrant.cards.select { |card| (1..60).cover?(card.id) }.first(2).each do |card|
            card.rewrite_u_value(upper)
            card.rewrite_b_value(lower)
          end
        end
      when 'trap'
        feat, distance, turns, visible = value.split('/').map { |number| Integer(number) }
        @entrants.each { |entrant| entrant.trap_update_event(feat, distance, turns, visible == 1) }
      when 'spring'
        feat, distance = value.split('/').map { |number| Integer(number) }
        @entrants.each { |entrant| entrant.trap_action_event(feat, distance) }
      when 'transform' then @entrants.each { |entrant| entrant.current_chara_card.on_transform_event(true, Integer(value)) }
      when 'restore' then @entrants.each { |entrant| entrant.current_chara_card.off_transform_event(true) }
      when 'toys' then @entrants.each { |entrant| entrant.current_chara_card.stuffed_toys_set_event(true, Integer(value)) }
      when 'buff'
        id, power, turns = value.split('/').map { |number| Integer(number) }
        @entrants.each do |entrant|
          card = entrant.current_chara_card
          card.status[id][0] = power
          card.status[id][1] = turns
          card.on_buff_event(true, entrant.current_chara_card_no, id, power, turns)
        end
      when 'unbuff'
        @entrants.each do |entrant|
          card = entrant.current_chara_card
          card.status[Integer(value)][1] = 0
          card.off_buff_event(true, entrant.current_chara_card_no, Integer(value), card.status[Integer(value)][0])
        end
      when 'cat'
        index, state = value.split('/').map { |number| Integer(number) }
        @entrants.each { |entrant| entrant.current_chara_card.update_cat_state_event(true, index, state == 1) }
      when 'fog'
        probe_entrants(value).each do |entrant|
          entrant.set_field_status_event(Unlight::Entrant::FIELD_STATUS['FOG'], 1, 1)
          entrant.current_chara_card.on_lost_in_the_fog_event(true)
        end
      when 'unfog'
        probe_entrants(value).each do |entrant|
          entrant.current_chara_card.off_lost_in_the_fog_event(true)
          entrant.set_field_status_event(Unlight::Entrant::FIELD_STATUS['FOG'], 1, 0)
        end
      when 'light'
        who, range = value.split('/', 2)
        probe_entrants(who).each do |entrant|
          entrant.current_chara_card.in_the_fog_event(true, range.to_s.split('+').map { |number| Integer(number) })
        end
      when 'hide'
        who, distance = value.split('/', 2)
        probe_entrants(who).each { |entrant| entrant.hide_move_action(Integer(distance)) }
      when 'constraint'
        # Entrant#constraint_event (sc_entrant_constraint_event), as CheckConstraintStateEvent sends it; 0 lifts it.
        who, flag = value.split('/').map { |number| Integer(number) }
        @entrants[who].constraint_event(flag)
      when 'passive'
        # CharaCardEvent#on_passive_event / off_passive_event (SC115/116) for passive number NO of WHO's character.
        who, number, state = value.split('/').map { |number| Integer(number) }
        event = @entrants[who].current_chara_card.instance_variable_get(:@event)
        state == 1 ? event.on_passive_event(true, number) : event.off_passive_event(true, number)
      when 'steal'
        # CharaCardEvent#steal_deal without its lock check: WHO takes COUNT cards from the end of the other hand.
        who, count = value.split('/').map { |number| Integer(number) }
        taker, loser = @entrants[who], @entrants[1 - who]
        count.times { taker.steal_dealed_event([loser.cards.delete(loser.cards.last)]) unless loser.cards.empty? }
      when 'grave'
        # Entrant#grave_dealed_event with standard cards that lie in neither the deck nor a hand (use from turn 2 on).
        who, count = value.split('/').map { |number| Integer(number) }
        pool = (1..60).map { |id| Unlight::ActionCard[id] }
                      .reject { |card| @deck.exist?(card) || @entrants.any? { |entrant| entrant.cards.include?(card) } }
        @entrants[who].grave_dealed_event(pool.first(count)) unless pool.empty?
      when 'deal'
        who, ids = value.split('/', 2)
        cards = ids.split('+').map { |id| Unlight::ActionCard[Integer(id)] }
                   .reject { |card| @deck.exist?(card) || @entrants.any? { |entrant| entrant.cards.include?(card) } }
        @entrants[Integer(who)].grave_dealed_event(cards) unless cards.empty?
      when 'eventcard'
        # As the feats do: make EventCard ID in WHO's event deck, draw it and announce it.
        who, id = value.split('/').map { |number| Integer(number) }
        taker, deck = @entrants[who], get_event_deck(@entrants[who])
        if deck.replace_event_cards(id, 1, true) > 0
          taker.special_event_card_dealed_event(deck.draw_cards_event(1).each { |card| taker.dealed_event(card) })
        end
      when 'damage'
        # Entrant#damaged_event on WHO's standing character; 99 ends a 1vs1 duel for the other side.
        who, points = value.split('/').map { |number| Integer(number) }
        @entrants[who].damaged_event(points)
      when 'ease'
        who, feat_no = value.split('/')
        probe_entrants(who).each do |entrant|
          entrant.current_chara_card.instance_variable_get(:@event).easing_card_condition(Integer(feat_no))
        end
      when 'heal'
        who, points = value.split('/').map { |number| Integer(number) }
        @entrants[who].healed_event(points)
      when 'drain'
        who, slot = value.split('/').map { |number| Integer(number) }
        target_entrant = @entrants[1 - who]
        target = target_entrant.current_chara_card
        # The feat state lives in each card's CharaCardEvent.
        drainer = @entrants[who].current_chara_card.instance_variable_get(:@event)
        drainer.instance_variable_set(:@skill_drain_target_chara_index, target_entrant.current_chara_card_no)
        drainer.override_my_feats(3, target.feat_inventories[slot].feat_id, true)
        target.instance_variable_get(:@event).override_my_feats(slot, Unlight::CharaCardEvent::COFFIN_DAMAGE)
      when 'tabledrop', 'tableflip', 'power', 'pointdamage' then nil # Run in determine_battle_point below.
      else raise ArgumentError, "Unknown duel event #{name}"
      end
    end
    super
  end

  # The table feats (FinishMereShadowFeatEvent, FinishOneActFeatEvent) run before this phase's first exchange result.
  def determine_battle_point
    @duel_event_probe_tables ||= {}
    plan = @duel_event_probe_tables[@turn] ? [] : PLAN[@turn] || []
    @duel_event_probe_tables[@turn] = true
    plan.each do |name, value|
      next unless %w[tabledrop tableflip].include?(name)

      who, count = value.split('/').map { |number| Integer(number) }
      loser = @entrants[who]
      if name == 'tabledrop'
        loser.battle_table.shuffle.first(count).each { |card| loser.discard_table_event(card) }
      else
        # As FEAT_KARMIC_RING does: turn each card of WHO's battle table over.
        loser.battle_table.first(count).each do |card|
          loser.event_card_rotate_action(card.id, Unlight::Entrant::TABLE_BATTLE, 0, !card.up?)
        end
      end
    end
    result = super
    @duel_event_probe_powers ||= {}
    (PLAN[@turn] || []).each do |name, value|
      next unless name == 'power'

      who, points = value.split('/').map { |number| Integer(number) }
      next if @initi[0] != who || @duel_event_probe_powers[[@turn, who]]

      @duel_event_probe_powers[[@turn, who]] = true
      attacker = @entrants[who]
      attacker.tmp_power += points
      attacker.point_rewrite_event
      @bp[who] = attacker.tmp_power
    end
    @duel_event_probe_point_damage ||= {}
    unless @duel_event_probe_point_damage[@turn]
      @duel_event_probe_point_damage[@turn] = true
      (PLAN[@turn] || []).each do |name, value|
        next unless name == 'pointdamage'

        who, points = value.split('/').map { |number| Integer(number) }
        @entrants[who].damaged_event(points)
      end
    end
    result
  end
end

class << EM
  alias_method :start_server_without_duel_events, :start_server

  # The services define their models before they listen.
  def start_server(*args, &block)
    Unlight::MultiDuel.prepend(DuelEventProbe) unless Unlight::MultiDuel < DuelEventProbe
    start_server_without_duel_events(*args, &block)
  end
end
