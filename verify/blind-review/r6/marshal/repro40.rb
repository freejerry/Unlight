# Reproduce Ruby achi_check_inv CACHE.set behaviour (achievement.rb:2129/2144)
# sequel 4.49.0, sqlite3 1.3.13, dalli 2.0.5 against a real memcached
require 'logger'
require 'sequel'
Sequel::Deprecation.output = false if defined?(Sequel::Deprecation)
require "dalli"
require "sqlite3"
puts "ruby #{RUBY_VERSION} sequel #{Sequel.version} dalli #{Dalli::VERSION} sqlite3 #{SQLite3::VERSION}"
dir = File.dirname(File.expand_path(__FILE__))
port = ENV['MCPORT'] || '21211'
Dalli.logger = Logger.new(File.join(dir, 'dalli.log'))
CACHE = Dalli::Client.new("localhost:#{port}", :timeout=>1, :namespace=>'unlight')
CACHE.flush_all
dbf = File.join(dir, 'test.db'); File.delete(dbf) if File.exist?(dbf)
DB_SERVER_LOG = Logger.new(File.join(dir, 'sql.log'), 48, 10*1024*1024)
DB = Sequel.connect("sqlite://#{dbf}", :loggers => [DB_SERVER_LOG])
Sequel.default_timezone = :utc

class Achievement < Sequel::Model
  plugin :schema
  plugin :validation_class_methods
  plugin :hook_class_methods
  plugin :caching, CACHE, :ignore_exceptions=>true
  set_schema do
    primary_key :id
    integer :cond
    integer :success_cond, :default=>0
    datetime :event_start_at
    datetime :event_end_at
  end
  create_table unless table_exists?
end

class AchievementInventory < Sequel::Model
  many_to_one :achievement
  plugin :schema
  plugin :validation_class_methods
  plugin :hook_class_methods
  set_schema do
    primary_key :id
    integer     :avatar_id, :index=>true
    integer     :achievement_id
    integer     :state, :default => 0, :null =>false
    integer     :progress, :default => 0
    integer     :before_avatar_id, :default => 0
    datetime    :end_at
    String      :code, :default =>""
    datetime    :created_at
    datetime    :updated_at
  end
  create_table unless table_exists?
  validates do
  end
  before_create do
    self.created_at = Time.now.utc
  end
  before_save do
    self.updated_at = Time.now.utc
  end
end

class Avatar < Sequel::Model
  plugin :schema
  plugin :validation_class_methods
  plugin :hook_class_methods
  plugin :caching, CACHE, :ignore_exceptions=>true
  one_to_many :achievement_inventories
  set_schema do
    primary_key :id
    String :name, :default=>""
  end
  create_table unless table_exists?
end

Achievement.unrestrict_primary_key; Avatar.unrestrict_primary_key
Achievement.create(:id=>528, :cond=>528, :success_cond=>0)
Achievement.create(:id=>529, :cond=>529, :success_cond=>0)
Avatar.create(:id=>1, :name=>'a')
Achievement.restrict_primary_key; Avatar.restrict_primary_key
AchievementInventory.create(:avatar_id=>1, :achievement_id=>528, :state=>0, :progress=>0)
AchievementInventory.create(:avatar_id=>1, :achievement_id=>529, :state=>0, :progress=>0)

def try_dump(label, obj)
  ivars = obj.instance_variables.inspect
  begin
    s = Marshal.dump(obj)
    puts "%-62s OK   (%d bytes) ivars=%s" % [label, s.bytesize, ivars]
  rescue => e
    puts "%-62s FAIL #{e.class}: #{e.message} ivars=%s" % [label, ivars]
  end
end
def fresh_ai(id=528)
  Avatar[1].achievement_inventories.find{|x| x.achievement_id == id}
end

puts "--- Marshal.dump per reachable state ---"
ai = fresh_ai;                                   try_dump("1 fresh from avatar.achievement_inventories", ai)
ai = fresh_ai; ai.achievement;                   try_dump("2 fresh + ai.achievement (assoc cached)", ai)
ai = fresh_ai; ai.refresh;                       try_dump("3 after refresh", ai)
ai = fresh_ai; ai.progress += 5; ai.save_changes; try_dump("4 save_changes WITH changes (no refresh)", ai)
ai = fresh_ai; r = ai.save_changes;              try_dump("5 save_changes WITHOUT changes (no refresh) ret=#{r.inspect}", ai)
ai = fresh_ai; ai.refresh; ai.progress += 5; ai.save_changes
                                                 try_dump("6 refresh + progress+=5 + save_changes (event_point_check)", ai)
ai = fresh_ai; ai.refresh; ai.progress += 0; ai.save_changes
                                                 try_dump("7 refresh + progress+=0 + save_changes (progress_update path)", ai)
ai = fresh_ai; ai.refresh; ai.achievement; ai.progress += 5; ai.save_changes
                                                 try_dump("8 refresh + achievement + save (achievement_check order)", ai)
ai = fresh_ai; ai.refresh; ai.marshallable!;     try_dump("9 after refresh + marshallable!", ai)
ai = fresh_ai; ai.state = 0; ai.save_changes;    try_dump("10 assign equal value + save_changes", ai)
ai = fresh_ai; ai.progress += 5; ai.save;        try_dump("11 save (full) with changes", ai)
copy = Marshal.load(Marshal.dump(fresh_ai))
                                                 try_dump("12 'fresh from cache' (Marshal.load of a clean dump)", copy)
copy.achievement;                                try_dump("13 cache copy + achievement access", copy)
copy.progress += 1; copy.save_changes;           try_dump("14 cache copy + save_changes with changes", copy)
ach = Achievement[528];                          try_dump("15 Achievement[528] via caching plugin", ach)

puts "--- Dalli round trip, faithful event_point_check / event_point_cnt_check ---"
def event_point_check(avatar_id, inv, point)
  inv.progress += point
  inv.save_changes
  r = CACHE.set("achi_check_inv:#{avatar_id}_#{inv.achievement_id}", inv)
  puts "  CACHE.set(achi_check_inv:#{avatar_id}_#{inv.achievement_id}) returned #{r.inspect}"
end
def event_point_cnt_check(avatar_id, v0)
  check_inv = CACHE.get("achi_check_inv:#{avatar_id}_#{v0}")
  puts "  CACHE.get(achi_check_inv:#{avatar_id}_#{v0}) -> #{check_inv.class}"
  check_inv
end
# achievement_check order: check_time_over? (no write), ai.refresh, cond_check -> event_point_check
ai = fresh_ai(528); ai.refresh; ai.achievement
event_point_check(1, ai, 10)
event_point_cnt_check(1, 528)
puts "  DB progress of 528 now: #{AchievementInventory.filter(:avatar_id=>1,:achievement_id=>528).first.progress}"
# control: a clean (marshallable!) object IS stored
ai2 = fresh_ai(528); ai2.marshallable!
puts "  control set of clean object: #{CACHE.set('achi_check_inv:1_528', ai2).inspect}"
puts "  control get: #{CACHE.get('achi_check_inv:1_528').class}"
puts "--- dalli.log (first 3 lines) ---"
puts File.readlines(File.join(dir,'dalli.log')).reject{|l| l.start_with?('#')}.first(3)
