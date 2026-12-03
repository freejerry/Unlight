# Fixes the High/Low reward game's candidates, so both clients can be compared on prizes the odds rarely offer.
# run.py --reward-plan loads it into every service; nothing in app/server changes.
#
# REWARD_PLAN is "GENRE@STEP,GENRE@STEP,...", one entry per candidate in the order Reward#candidate_cards asks for
# them: the first four at the game's start, then one per Next. GENRE is a Reward genre symbol (exp, gem, item,
# own_card, random_card, rare_card, event_card, weapon_card). STEP, optional, sets the RewardData row the
# candidate is read from, e.g. event_card@11 (event card 1) or weapon_card@58 (weapon card 5000). Reward#select_genre
# returns the planned genre and the original get_candidate builds the candidate; an entry whose row gives 0 makes the
# original reselect_genre take the next entry. Each Reward keeps its own copy of the plan; past its end the original odds apply.
module RewardProbe
  PLAN = ENV.fetch('REWARD_PLAN', '').split(',').map do |entry|
    genre, step = entry.split('@', 2)
    [genre.to_sym, step && Integer(step)]
  end

  def select_genre
    @reward_probe_plan ||= PLAN.dup
    genre, step = @reward_probe_plan.shift
    return super unless genre

    @step_num = step if step
    @before_genre << genre
    @before_genre.shift if @before_genre.size > @before_max
    genre
  end
end

class << EM
  alias_method :start_server_without_reward_probe, :start_server

  # The services define their models before they listen.
  def start_server(*args, &block)
    Unlight::Reward.prepend(RewardProbe) unless Unlight::Reward < RewardProbe
    start_server_without_reward_probe(*args, &block)
  end
end
