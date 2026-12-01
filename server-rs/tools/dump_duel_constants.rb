#!/usr/bin/env ruby
# Dump the constants the duel engine (rule/) uses.
#   ruby server-rs/tools/dump_duel_constants.rb > server-rs/protocol/duel_constants.json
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
names = %w[STAGE_DECK SPECIAL_MESSAGE_SET ATTRIBUTE_REGIST_MESSAGE_SET]
out = {}
names.each { |n| out[n] = Unlight.const_get(n) if Unlight.const_defined?(n) }
puts JSON.generate(out)
