# fx-friend-write.rb: prose fixture of qa.md "重跑雙角色好友關係操作" (USER=甲, friendwriteb=乙, friendwritec=丙 with capacity 0).
require 'securerandom'
$SERVER_NAME = 'legacy-prepare'
ARGV.shift
require '/tmp/fe-latest/tools/legacy-server/isolated_server'
include Unlight
require 'net/srp'
def mk(login, shown)
  pl = Player.first(name: login)
  unless pl
    srp = SRP.new; salt = SecureRandom.hex(20)
    v = srp.get_verifier(srp.get_private_key(login, 'playpass1', salt))
    abort "regist #{login}" unless Player.regist(login, 'playtest@example.invalid', salt, v, SERVER_SB) == RG_NG[:none]
    pl = Player.first(name: login)
  end
  av = Avatar.regist(shown, pl.id, [2, 12, 26, 38], [21], pl.server_type)
  abort "avatar #{login}" unless av && av.id
  pl.update_played_tutorial(14); pl.update_login_at
  a = Avatar[av.id]; a.achievement_check
  n = a.get_notice.split('|'); a.clear_notice(n.length, '') unless n.empty?
  Player[pl.id]
end
mk(ARGV[0], '聯絡驗收甲'); mk('friendwriteb', '聯絡驗收乙')
c = mk('friendwritec', '聯絡驗收丙')
Avatar[c.current_avatar.id].inc_friend_max(-10)
puts "ok write fixture #{Avatar.filter(Sequel.lit('player_id > 1')).all.map { |a| [a.player_id, a.name, a.friend_max] }.inspect}"
