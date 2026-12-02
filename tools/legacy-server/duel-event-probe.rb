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
module DuelEventProbe
  PLAN = ENV.fetch('DUEL_EVENTS', '').split(';').to_h do |part|
    turn, actions = part.split(':', 2)
    [Integer(turn), actions.split(',').map { |action| action.split('=', 2) }]
  end

  def move_card_drop
    (PLAN[@turn] || []).each do |name, value|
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
      when 'cat'
        index, state = value.split('/').map { |number| Integer(number) }
        @entrants.each { |entrant| entrant.current_chara_card.update_cat_state_event(true, index, state == 1) }
      else raise ArgumentError, "Unknown duel event #{name}"
      end
    end
    super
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
