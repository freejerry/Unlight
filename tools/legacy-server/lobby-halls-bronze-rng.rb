# Optional fixture preloader. The original lottery still chooses and grants its own prizes.
if File.basename($PROGRAM_NAME) == 'lobby.rb' && (player_name = ENV['UNLIGHT_HALLS_MUTATION_PLAYER'])
  stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
  abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')

  module HallsFixtureRandom
    def rand(*arguments)
      random = Thread.current[:unlight_halls_lot_random]
      random ? random.rand(*arguments) : super
    end
    private :rand
  end

  first_draw_seeds = { 0 => 7, 1 => 3, 2 => 0 }
  TracePoint.new(:call, :return) do |event|
    next unless event.method_id == :draw_lot && event.defined_class.name == 'Unlight::Avatar'
    tier = event.binding.local_variable_get(:kind)
    if event.event == :call
      next unless first_draw_seeds.key?(tier) && event.self.player.name == player_name

      Unlight::RareCardLot.singleton_class.prepend(HallsFixtureRandom)
      Thread.current[:unlight_halls_lot_random] = Random.new(first_draw_seeds.fetch(tier))
    elsif Thread.current[:unlight_halls_lot_random]
      Thread.current[:unlight_halls_lot_random] = nil
      first_draw_seeds.delete(tier) if event.return_value&.any?
      event.disable if first_draw_seeds.empty?
    end
  end.enable
end
