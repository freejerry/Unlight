# Loaded through RUBYOPT=-r<this file> with UL_CLOCK_FILE=path: while the file holds microseconds
# since the epoch, Time.now, Date.today and DateTime.now return that instant (Rust: UNLIGHT_CLOCK_FILE).
require 'date'
module ULClockFile
  PATH = ENV['UL_CLOCK_FILE']
  def self.us
    return nil unless PATH
    s = File.read(PATH).strip rescue nil
    s && s =~ /\A-?\d+\z/ ? s.to_i : nil
  end
end
class << Time
  alias_method :__ul_real_now, :now
  def now(*a)
    us = ULClockFile.us
    # ULServer's connection timers stay on the real clock, as Rust's (Utc::now in net.rs/session.rs).
    us = nil if us && caller_locations(1, 1)[0].path.end_with?('ulserver.rb')
    us ? Time.at(Rational(us, 1_000_000)) : __ul_real_now(*a)
  end
end
class << Date
  alias_method :__ul_real_today, :today
  def today(*a)
    ULClockFile.us ? Time.now.to_date : __ul_real_today(*a)
  end
end
class << DateTime
  alias_method :__ul_real_now, :now
  def now(*a)
    ULClockFile.us ? Time.now.to_datetime : __ul_real_now(*a)
  end
end
