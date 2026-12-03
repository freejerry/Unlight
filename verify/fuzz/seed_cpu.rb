# Seed the CPU player the way Player.get_cpu_player does, but with a valid starter card
# (get_cpu_player passes cards=[] which crashes in Avatar.regist on an empty DB).
$:.unshift '/tmp/fz/ruby/server/src'
require 'optparse'
require 'unlight'
module Unlight
  unless Player.filter(:role => ROLE_CPU).first
    pl = Player.create(:name => "CPU", :role => ROLE_CPU, :email => "auto_create_mska@be.to", :salt => "6600342d86408afb5b82")
    Avatar.regist("CPU", pl.id, [], [REGIST_CARDS[0]], pl.server_type)
    pl.save
    puts "cpu player #{pl.id} avatar #{pl.refresh.current_avatar.id}"
  end
end
