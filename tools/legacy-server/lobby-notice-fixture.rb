# Write Lobby notice rows for a seeded disposable avatar through the original Avatar#write_notice.
# Usage: LOBBY_NOTICES=14,10,... ruby lobby-notice-fixture.rb ISOLATED_SERVER_RB PLAYER_NAME
# Each body is built the way its original writer joins it, from this stage's own constants:
#   1  avatar.rb achievement_check (offline clear)   "achievement,type_id_num_sct,..."
#   8  player.rb invite_succeed                       "friend,itemId_count,..." (INVITE_PRESENTS)
#   10 avatar.rb quest_delete (presented Quest won)   "friend,5,0,gems" (SEND_QUEST_BONUS)
#   11 player.rb comeback_succeed                     "friend,itemId,..." (COMEBACK_SEND_PRESENTS)
#   12 player.rb comebacked                           "friend,type_id_num_sct,..." (COMEBACKED_PRESENTS)
#   13 player.rb / avatar.rb sale start               "saleType,seconds"
#   14 avatar.rb rookie presents                      "type_id_num,..." (ROOKIE_PRESENTS)
#   15 avatar.rb profound found by a friend           "prfId,friend,prfName,bossName,bossHp"
#   21 avatar.rb get_apology_items                    "date,type_id_num_sct,..."
#   23 avatar.rb invited                              "3_itemId_count,..." (INVITE_PRESENTS)
# Nothing is granted: only the notice body changes, as the clients read it at the next Lobby check.
# Env LOBBY_NOTICE_FRIEND names the friend (default: the newest other avatar).
$SERVER_NAME = 'source-lobby-notice-fixture'
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
require ARGV.fetch(0)
include Unlight

account = Player.first(name: ARGV.fetch(1))
avatar = account && account.avatars.first
abort 'Use a seeded isolated player' unless avatar
other = Avatar.exclude(player_id: account.id).order(:id).last
friend = ENV['LOBBY_NOTICE_FRIEND'] || (other ? other.name.force_encoding('UTF-8') : 'Friend')

def counted(ids)
  ids.each_with_object(Hash.new(0)) { |id, set| set[id] += 1 }
end

bodies = {
  1 => -> { [31, "#{TG_AVATAR_ITEM}_9_2_0"].join(',') },
  8 => -> { [friend, *counted(INVITE_PRESENTS).map { |id, num| "#{id}_#{num}" }].join(',') },
  10 => -> { [friend, TG_GEM, 0, SEND_QUEST_BONUS[1][:TG_GEM]].join(',') },
  11 => -> { [friend, *COMEBACK_SEND_PRESENTS.map(&:to_s)].join(',') },
  12 => -> { "#{friend}," + COMEBACKED_PRESENTS.map { |pre| "#{pre[:type]}_#{pre[:id]}_#{pre[:num]}_#{pre[:sct_type]}" }.join(',') },
  13 => -> { [SALE_TYPE_TEN, RANDOM_SALE_TIME].join(',') },
  14 => lambda {
    ROOKIE_PRESENTS.map do |pre|
      id = pre[:id].is_a?(Hash) ? pre[:id][1] : pre[:id]
      "#{pre[:type]}_#{id}_#{pre[:num]}"
    end.join(',')
  },
  15 => -> { [1, friend, 'Profound', 'Boss', 1000].join(',') },
  21 => -> { ['2026-12-01', "#{TG_AVATAR_ITEM}_9_1_0", "#{TG_GEM}_0_100_0"].join(',') },
  23 => -> { counted(INVITE_PRESENTS).map { |id, num| "#{TG_AVATAR_ITEM}_#{id}_#{num}" }.join(',') },
}

types = ENV.fetch('LOBBY_NOTICES').split(',').map { |type| Integer(type, 10) }
DB.transaction do
  types.each do |type|
    body = bodies.fetch(type) { abort "No original writer for notice type #{type}" }.call
    avatar.write_notice(type, body)
  end
end
puts({ avatar: avatar.id, notice: AvatarNotice.filter(avatar_id: avatar.id).first.body }.inspect)
