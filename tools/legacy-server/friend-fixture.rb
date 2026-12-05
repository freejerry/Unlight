# Befriend a seeded disposable player with the newest other avatars through the original FriendLink model.
# Usage: ruby friend-fixture.rb ISOLATED_SERVER_RB PLAYER_NAME COUNT
# Env FRIEND_FIXTURE_TYPE=confirm leaves the links as pending requests (TYPE_CONFIRM) instead of friends.
$SERVER_NAME = 'source-friend-fixture'
stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')
require ARGV.fetch(0)
include Unlight

account = Player.first(name: ARGV.fetch(1))
abort 'Use a seeded isolated player' unless account && account.avatars.first
count = Integer(ARGV.fetch(2), 10)
type = ENV['FRIEND_FIXTURE_TYPE'] == 'confirm' ? FriendLink::TYPE_CONFIRM : FriendLink::TYPE_FRIEND
others = Avatar.exclude(player_id: account.id).order(Sequel.desc(:id)).limit(count).all
abort 'Not enough other avatars' if others.size < count
DB.transaction do
  others.each do |other|
    FriendLink.create_link(account.id, other.player_id, account.server_type)
    FriendLink.change_link_type(account.id, other.player_id, type, account.server_type)
  end
end
puts others.map { |other| "#{other.id}:#{other.name}" }.join(' ')
