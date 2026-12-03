# mkfix.rb (loaded by fx-*.rb with $FX set): prose fixtures of qa.md for check_source_lobby item/record cases.
require 'securerandom'
$SERVER_NAME = 'legacy-prepare'
ARGV.shift
require '/tmp/fe-latest/tools/legacy-server/isolated_server'
include Unlight
require 'net/srp'
name = ARGV[0] + 'q'; password = 'playpass1'
srp = SRP.new
salt = SecureRandom.hex(20)
verifier = srp.get_verifier(srp.get_private_key(name, password, salt))
abort 'regist failed' unless Player.regist(name, 'playtest@example.invalid', salt, verifier, SERVER_SB) == RG_NG[:none]
player = Player.first(name: name)
avatar = Avatar.regist(name, player.id, [2, 12, 26, 38], [21], player.server_type)
player.update_played_tutorial(14)
player.update_login_at
a = Avatar[avatar.id]
a.init
a.get_avatar_info_set
case $FX
when 'item-populated' then [1, 1, 2, 3, 25, 26, 27, 28].each { |i| a.get_item(i) }
when 'item-potion' then [3, 3].each { |i| a.get_item(i) }; a.energy_use(1)
when 'selectable2' then a.set_exp(30); a.achievement_check([2]); a.write_notice(26, '691')
when 'selectable' then a.set_exp(30); a.achievement_check([2])
when 'main-browse' then [3, 9, 27].each { |i| a.get_item(i) }; [42, 48].each { |i| a.get_part(i) }
when 'main-use' then 2.times { a.get_item(3) }; a.energy_use(1)
end
if %w[main-use main-browse].include?($FX)
  a.achievement_check
  n = a.get_notice.split('|')
  a.clear_notice(n.length, '') unless n.empty?
end
a = Avatar[avatar.id]
puts "ok #{name} #{$FX} energy #{a.energy}/#{a.energy_max} notice #{a.get_notice.inspect}"
