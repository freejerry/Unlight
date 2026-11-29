# Seed a disposable normal Shop profile with physical EX coins from the original inventory model.
server_file, actor = ARGV.fetch(0), ARGV.fetch(1)
count = Integer(ARGV.fetch(2, '1'), 10)
abort 'Use an isolated fixture with 0 to 64 EX coins' unless count.between?(0, 64)
require server_file
include Unlight

DB.transaction do
  ARGV.replace([server_file, actor, 'classic'])
  load File.join(__dir__, 'lobby-halls-mutation-fixture.rb')
  avatar = Player.first(name: actor).current_avatar
  granted = Array.new(count) do
    avatar.get_chara_card(EX_COIN_CARD_ID) || abort('Original EX coin grant failed')
  end
  binder_coins = avatar.refresh.coins.fetch(5)
  abort 'Unexpected original EX coin inventory' unless binder_coins.map(&:id).sort == granted.map(&:id).sort
  abort 'Unexpected first Premium offer' unless Shop.get_sale_list(0).include?([SHOP_ITEM, 38, 0, 0, 0, 0, 0, 0, 1])
end
