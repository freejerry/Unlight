#!/usr/bin/env ruby
# Dump the constants the Quest server uses.
#   ruby server-rs/tools/dump_quest_constants.rb > server-rs/protocol/quest_constants.json
require 'json'
src = File.expand_path('../../app/server/src', __dir__)
$VERBOSE = nil
module Dalli; class Client; def initialize(*); end; def method_missing(*); end; end; end
module Unlight; MEMCACHE_CONFIG = 'localhost:0'; MEMCACHE_OPTIONS = {}; STORE_TYPE = :none; end
require 'logger'
class Logger; def self.new(*); allocate.tap { |l| l.send(:initialize, nil) }; end; end
module Sequel; def self.default_timezone=(*); end; end
%w[common_constants reward_constants cpu_data_constants constants locale_constants.rb_sb].each do |f|
  path = File.join(src, 'constants', f.end_with?('_sb') ? f : "#{f}.rb")
  eval(File.read(path, encoding: 'UTF-8'), TOPLEVEL_BINDING, path)
end
pat = /\A(QUEST_|QS_|QT_|QFT_|QM_|QE_|QEV_|MAP_REALITY|ROOKIE_QUEST|EVENT_QUEST_|GODDESS_OF_FIRE_QUEST|TOTAL_EVENT_RANKING|EVENT_1408|EVENT_CHARA_VOTE|WEEK_QUEST|DAILY_ACHIEVEMENT_CLEAR|SEND_QUEST|NOTICE_TYPE_QUEST|RESULT_|CDS_|EVENT_2014|EVENT_2017|ROLE_ADMIN|TOWER_FLOOR|TG_|ERROR_|COLLUMN_PATH|CHARA_CARD_DECK_MAX|TUTORIAL_QUEST_CAP|EVENT_QUEST_CAP|CHARA_VOTE_QUEST_CAP|BATTLE_TIMEOUT|CPU_AI|RULE_)/
conv = lambda do |v|
  case v
  when Hash then v.map { |k, x| [k.to_s, conv.(x)] }.to_h
  when Array then v.map { |x| conv.(x) }
  when Range then v.to_a
  when Integer, Float, String, TrueClass, FalseClass, NilClass then v
  else :skip
  end
end
out = {}
Unlight.constants.sort.each do |n|
  next unless n.to_s =~ pat
  v = conv.(Unlight.const_get(n))
  out[n.to_s] = v unless v == :skip || v.to_s.include?('skip')
end
puts JSON.pretty_generate(out)
