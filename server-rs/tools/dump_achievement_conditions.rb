#!/usr/bin/env ruby
# Dump Achievement::CONDITION_SET (app/server/src/model/achievement.rb) to JSON.
#   ruby server-rs/tools/dump_achievement_conditions.rb > server-rs/protocol/achievement_conditions.json
require 'json'
src = File.expand_path('../../app/server/src', __dir__)
$VERBOSE = nil
# constants.rb builds a cache client at load time; nothing here uses it.
module Dalli; class Client; def initialize(*); end; def method_missing(*); end; end; end
module Unlight; MEMCACHE_CONFIG = 'localhost:0'; MEMCACHE_OPTIONS = {}; STORE_TYPE = :none; end
require 'logger'
class Logger; def self.new(*); allocate.tap { |l| l.send(:initialize, nil) }; end; end
module Sequel; def self.default_timezone=(*); end; end
%w[common_constants reward_constants cpu_data_constants constants locale_constants.rb_sb].each do |f|
  path = File.join(src, 'constants', f.end_with?('_sb') ? f : "#{f}.rb")
  eval(File.read(path, encoding: 'UTF-8'), TOPLEVEL_BINDING, path)
end
text = File.read(File.join(src, 'model/achievement.rb'), encoding: 'UTF-8')
body = text[/^    CONDITION_SET = (\{.*?^    \})/m, 1]
set = Unlight.module_eval(body)
out = set.sort.map { |id, v| { 'id' => id, 'check' => v[0]&.to_s, 'args' => v[1], 'any_time' => v[2] ? true : false } }
puts JSON.pretty_generate(out)
