# Turns on event switches that the shipped constants leave off, so both clients can be compared on what they send.
# run.py --event-flags loads it into every service; nothing in app/server changes.
#
# EVENT_FLAGS is a semicolon or comma separated list of Unlight constant names, e.g.
# "CHARA_VOTE_EVENT,HIGH_LOW_EVENT_REWARD_ENABLE". Each is replaced by true once the models are loaded, right before the
# service listens; the original code reads these constants at call time. NAME=RUBY sets another value instead, e.g.
# "EVENT_CHARA_REWARD_ITEM_STEPS=[1]" to offer the high/low event item among the first candidates.
module EventFlagsProbe
  ENTRIES = ENV.fetch('EVENT_FLAGS', '').split(/[;,](?![^\[]*\])/).map(&:strip).reject(&:empty?)

  def self.apply
    ENTRIES.each do |entry|
      name, value = entry.split('=', 2)
      raise ArgumentError, "Unknown event flag #{name}" unless Unlight.const_defined?(name, false)

      Unlight.send(:remove_const, name)
      Unlight.const_set(name, value ? eval(value) : true) # rubocop:disable Security/Eval
    end
  end
end

class << EM
  alias_method :start_server_without_event_flags, :start_server

  def start_server(*args, &block)
    EventFlagsProbe.apply
    start_server_without_event_flags(*args, &block)
  end
end
