#!/usr/bin/env ruby
# Dump the constants of the Reward high-low game (rule/reward.rb) and the
# duel result handling of the Quest/Game controllers.
#   ruby server-rs/tools/dump_reward_constants.rb > server-rs/protocol/reward_constants.json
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
names = %w[LEVEL_EXP_TABLE LEVEL_ENG_BOUNUS INVITE_SUCC_LEVEL START_END_TABLE WILD_ITEM_GET LEVEL_CAP_LOSE LEVEL_CAP_WIN
           EVENT_REWARD_ITEM EVENT_REWARD_ITEM_STEPS EVENT_REWARD_ITEM_STEP_NUM EVENT_CHARA_IDS
           EVENT_CHARA_REWARD_ITEM_STEPS EVENT_CHARA_REWARD_ITEM_STEP_NUM HIGH_LOW_EVENT_REWARD_ENABLE CHARA_VOTE_EVENT
           CHARA_VOTE_ITEM_START_ID RADDER_DUEL_DECK_EXP_POW RADDER_DUEL_CARD_BONUS_POW LOW_AVATAR_DUEL_RECORD_LV
           EVENT_DUEL_05 QM_EV_INFINITE_TOWER TG_BONUS_GAME CHARACTOR_ID_OFFSET_REBORN CC_KIND_CHARA CC_KIND_REBORN_CHARA
           CC_KIND_RENTAL SCT_EVENT SCT_WEAPON QT_BOSS ERROR_GAME_QUIT CPU_AI_OLD BATTLE_TIMEOUT_TURN]
out = {}
names.each { |n| out[n] = Unlight.const_defined?(n) ? Unlight.const_get(n) : nil }
# Hashes keep their order: [[genre, odds], ...].
%w[GENRE_ODDS GENRE_ODDS_QUEST].each { |n| out[n] = Unlight.const_get(n).map { |k, v| [k.to_s, v] } }
puts JSON.pretty_generate(out)
