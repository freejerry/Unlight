# Loads app/server/src/model/feat.rb verbatim on stubbed Sequel, with rows from ROWS.
module Sequel; class Model
  class << self
    def plugin(*a); end
    def set_schema(*a,&b); end
    def validates(*a,&b); end
    def table_exists?; true; end
    def before_create(&b); end
    def before_save(&b); end
    def after_save(&b); end
    def columns; [:dice_attribute]; end
    def all; ROWS.map{|h| o = new; h.each{|k,v| o.instance_variable_set("@#{k}", v)}; o}; end
  end
  attr_reader :id, :feat_no, :pow, :dice_attribute, :caption, :condition
end; end
module Unlight
  CACHE = nil; MODEL_CACHE_INT = 1
  class FakeDB; def alter_table(*a, &b); end; end
  DB = FakeDB.new
  module ActionCard; SWD=1; ARW=2; DEF=3; MOVE=4; SPC=5; end
end
row = eval(ARGV[0])
ROWS = [row]
begin
  load '/home/user/Unlight/app/server/src/model/feat.rb'
  puts "OK"
rescue Exception => e
  puts "FAIL #{e.class}: #{e.message.lines.first.strip}"
end
