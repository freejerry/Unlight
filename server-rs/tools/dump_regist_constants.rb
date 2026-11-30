#!/usr/bin/env ruby
# Dump the constants Avatar.regist, rookie_present and cs_create_avatar use.
#   ruby server-rs/tools/dump_regist_constants.rb > server-rs/protocol/regist_constants.json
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
names = %w[REGIST_PARTS REGIST_CARDS DEFAULT_CLOTHES REGIST_EVENT_CARDS AP_INV_MAX
           ROOKIE_PRESENT_FLAG INVITE_PRESENTS INVITE_SUCC_LEVEL INVITE_MAX INVITE_RECORD_IDS TAG_COLLECT_EVENT_ON
           ONE_DAY_SALE_FLAG ONE_DAY_SALE_TIME SALE_TYPE_ROOKIE QUEST_TUTORIAL_ID QUEST_CHARA_VOTE_ID QUEST_EVENT_ID
           NOTICE_TYPE_ROOKIE_START NOTICE_TYPE_INVITED_SUCC NOTICE_TYPE_INVITE_SUCC NOTICE_TYPE_GET_SELECTABLE_ITEM
           ACTV_START TG_GEM TG_AVATAR_ITEM TG_CHARA_CARD TG_AVATAR_PART]
out = {}
names.each { |n| out[n] = Unlight.const_defined?(n) ? Unlight.const_get(n) : nil }
out['ONE_DAY_SALE_CHECK_AT'] = Unlight.const_defined?(:ONE_DAY_SALE_CHECK_AT) ? Unlight::ONE_DAY_SALE_CHECK_AT.utc.strftime('%Y-%m-%d %H:%M:%S') : nil
out['ROOKIE_PRESENTS'] = Unlight::ROOKIE_PRESENTS.map do |p|
  id = p[:id].is_a?(Hash) ? p[:id].map { |k, v| [k.to_s, v] }.to_h : p[:id]
  { 'type' => p[:type], 'id' => id, 'num' => p[:num] }
end
puts JSON.pretty_generate(out)
