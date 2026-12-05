# Turns on event switches that the shipped constants leave off, so both clients can be compared on what they send.
# run.py --event-flags loads it into every service; nothing in app/server changes.
#
# EVENT_FLAGS is a comma separated list of Unlight constant names, e.g.
# "CHARA_VOTE_EVENT,HIGH_LOW_EVENT_REWARD_ENABLE". Each is replaced by true once the models are loaded, right before the
# service listens; the original code reads these constants at call time.
module EventFlagsProbe
  NAMES = ENV.fetch('EVENT_FLAGS', '').split(',').map(&:strip).reject(&:empty?)

  def self.apply
    NAMES.each do |name|
      raise ArgumentError, "Unknown event flag #{name}" unless Unlight.const_defined?(name, false)

      Unlight.send(:remove_const, name)
      Unlight.const_set(name, true)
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
