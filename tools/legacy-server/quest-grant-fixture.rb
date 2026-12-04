# Give a seeded disposable avatar one found Quest of a map through the original model, with no search timer.
# Usage: ruby quest-grant-fixture.rb ISOLATED_SERVER_RB PLAYER_NAME QUEST_MAP_ID [QUEST_ID]
# With QUEST_ID the found Quest is replaced by that Quest of the same map, e.g. one whose first land holds a given enemy.
# Env QUEST_GRANT_TIMER=N searches with timer N instead, leaving the row pending (QS_PENDING) until its find_at.
# Env QUEST_GRANT_FRIEND=1 also befriends the newest other avatar, a recipient for the Quest present panel.
# Env QUEST_GRANT_RECEIVED=1 (with QUEST_GRANT_FRIEND=1) hands the found row to that friend, who presents it back
# through the original Avatar#send_quest: the player then holds a received row (status 6) and its notice.
$SERVER_NAME = 'source-quest-grant-fixture'
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
require ARGV.fetch(0)
include Unlight

account = Player.first(name: ARGV.fetch(1))
avatar = account && account.avatars.first
abort 'Use a seeded isolated player' unless avatar
map_id = Integer(ARGV.fetch(2), 10)
DB.transaction do
  # A later map opens once the one before it is cleared.
  if map_id > 1
    avatar.quest_map_clear(map_id - 1)
    avatar.save_changes
  end
  # Searching a map costs its AP (ERROR_AP_LACK otherwise): later maps cost more than a new avatar holds.
  map_ap = QuestMap[map_id].ap
  if avatar.energy < map_ap
    avatar.energy_max = map_ap if avatar.energy_max < map_ap
    avatar.energy = map_ap
    avatar.save_changes
  end
  result = avatar.get_quest(map_id, Integer(ENV.fetch('QUEST_GRANT_TIMER', '0'), 10))
  abort "Original Quest grant failed: #{result}" unless result.zero?
  row = AvatarQuestInventory.filter(avatar_id: avatar.id).order(:id).last
  if ARGV[3]
    quest = Quest[Integer(ARGV[3], 10)]
    abort 'Use a Quest of the same map' unless quest && quest.quest_map_id == map_id
    row.quest_id = quest.id
    row.save_changes
  end
  # Finding the Quest spent AP: leave enough to start it.
  need = Quest[row.quest_id].ap
  if avatar.refresh.energy < need
    avatar.energy = need
    avatar.save_changes
  end
  friend = nil
  if ENV['QUEST_GRANT_FRIEND'] == '1'
    other = Avatar.exclude(player_id: account.id).order(:id).last
    abort 'No other avatar to befriend' unless other
    FriendLink.create_link(account.id, other.player_id, account.server_type)
    FriendLink.change_link_type(account.id, other.player_id, FriendLink::TYPE_FRIEND, account.server_type)
    friend = other.id
    if ENV['QUEST_GRANT_RECEIVED'] == '1'
      row.avatar_id = other.id
      row.save_changes
      ap = Quest[row.quest_id].ap
      if other.energy < ap
        other.energy_max = ap if other.energy_max < ap
        other.energy = ap
        other.save_changes
      end
      sent = other.send_quest(avatar.id, row.id)
      abort "Original send_quest failed: #{sent}" unless sent.zero?
      row = AvatarQuestInventory[row.id]
    end
  end
  puts({ avatar: avatar.id, friend: friend, inventory: row.id, quest: row.quest_id, status: row.status, energy: avatar.refresh.energy }.inspect)
end
