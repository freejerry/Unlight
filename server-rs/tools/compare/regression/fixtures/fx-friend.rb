# fx-friend.rb: prose fixture of qa.md "重跑右側好友清單" for the staged playtest user (player id 2).
require 'securerandom'
$SERVER_NAME = 'legacy-prepare'
ARGV.shift
require '/tmp/fe-latest/tools/legacy-server/isolated_server'
include Unlight
require 'net/srp'
def settle(a)
  a = Avatar[a.id]; a.achievement_check
  n = a.get_notice.split('|'); a.clear_notice(n.length, '') unless n.empty?
end
def mk(login, shown, server = SERVER_SB)
  pl = Player.first(name: login)
  unless pl
    srp = SRP.new; salt = SecureRandom.hex(20)
    v = srp.get_verifier(srp.get_private_key(login, 'playpass1', salt))
    abort "regist #{login}" unless Player.regist(login, 'playtest@example.invalid', salt, v, server) == RG_NG[:none]
    pl = Player.first(name: login)
  end
  av = Avatar.regist(shown, pl.id, [2, 12, 26, 38], [21], pl.server_type)
  abort "avatar #{login}" unless av && av.id
  pl.update_played_tutorial(14); pl.update_login_at
  settle(av)
  Player[pl.id]
end
me = mk(ARGV[0], '尋友測自己')
Avatar[me.current_avatar.id].inc_friend_max(5)
me = Player[me.id]
friends = (1..11).map { |i| mk(i == 11 ? 'friendpane11' : format('friendpane%02d', i), "名單好友#{i}") }
friends.each { |f| abort 'link' unless me.create_friend_link(f.id) == 0; f.confirm_friend_link(me.id) }
first = Player[friends[0].id]; first.auth_on; first.login('127.0.0.1', 'fixture')
first.save_changes
sent = mk('friendsent', '等待對方'); abort 'sent' unless me.create_friend_link(sent.id) == 0
got = mk('friendgot', '等待自己'); abort 'got' unless got.create_friend_link(me.id) == 0
b1 = mk('friendblock', '被我封鎖'); me.create_block_link(b1.id)
b2 = mk('friendblocker', '封鎖我的'); b2.create_block_link(me.id)
mk('friendfinda', '尋友測甲'); mk('friendfindb', '尋友測乙')
mk('friendfar', '尋友測異', 1)
settle(Avatar[Player[me.id].current_avatar.id])
puts "ok friends #{FriendLink.all.map { |l| [l.id, l.relating_player_id, l.related_player_id, l.friend_type] }.inspect} first #{Player[friends[0].id].state} max #{Avatar[me.current_avatar.id].friend_max}"
