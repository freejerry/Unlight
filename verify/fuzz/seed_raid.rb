# Give fz0023..fz0039 one owned profound (raid boss) each, deterministically (srand + fixed data ids).
# usage: ruby seed_raid.rb   (with the stage's db_config pointing at the target DB)
$:.unshift ENV['RSTAGE'] + '/src'
require 'optparse'
require 'unlight'
module Unlight
  srand(4242)
  datas = ProfoundData.order(:id).all.select { |d| d.prf_type == PRF_TYPE_NORMAL && CpuCardData[d.core_monster_id] }
  puts "candidate datas #{datas.size}"
  (23..39).each_with_index do |n, k|
    pl = Player.filter(:name => format('fz%04d', n)).first
    next unless pl && pl.current_avatar
    data = datas[(k * 31) % datas.size]
    pr = Profound.new do |p|
      p.data_id = data.id
      p.profound_hash = format('fzprf%04d', n)
      p.close_at = Time.utc(2030, 1, 1)
      p.state = PRF_ST_UNKNOWN
      p.map_id = k % PRF_MAP_ID_MAX
      p.pos_idx = k % PRF_POS_IDX_MAX
      p.copy_type = PRF_COPY_TYPE_OWNER
      p.found_avatar_id = pl.current_avatar.id
      p.server_type = pl.server_type
      p.save
      p.set_boss_buff()
    end
    inv = ProfoundInventory::get_new_profound_inventory(pl.current_avatar.id, pr.id, true)
    puts "#{pl.name} profound #{pr.id} data #{data.id} inv #{inv.id}"
  end
end
