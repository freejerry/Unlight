#!/usr/bin/env ruby
# Dump AvatarItem::ITEM_EFFECTS (app/server/src/model/avatar_item.rb) to JSON.
#   ruby server-rs/tools/dump_item_effects.rb > server-rs/protocol/item_effects.json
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
text = File.read(File.join(src, 'model/avatar_item.rb'), encoding: 'UTF-8')
body = text[/^    ITEM_EFFECTS = (\{.*?^    \})/m, 1]
set = Unlight.module_eval(body)
out = set.sort.map { |no, v| { 'item_no' => no, 'effect' => v[0].to_s, 'arg' => v[1] } }
puts JSON.pretty_generate(out)
