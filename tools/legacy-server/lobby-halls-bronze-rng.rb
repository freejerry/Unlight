# Optional fixture preloader. The original lottery still chooses and grants its own prizes.
if File.basename($PROGRAM_NAME) == 'lobby.rb' && (player_name = ENV['UNLIGHT_HALLS_MUTATION_PLAYER'])
  stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
  abort 'Use an isolated Ruby server stage' unless stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging')

  module HallsBronzeFixtureRandom
    def rand(*arguments)
      random = Thread.current[:unlight_halls_bronze_random]
      random ? random.rand(*arguments) : super
    end
    private :rand
  end

  TracePoint.new(:call, :return) do |event|
    next unless event.method_id == :draw_lot && event.defined_class.name == 'Unlight::Avatar'
    if event.event == :call
      next unless event.binding.local_variable_get(:kind) == 0 && event.self.player.name == player_name

      Unlight::RareCardLot.singleton_class.prepend(HallsBronzeFixtureRandom)
      Thread.current[:unlight_halls_bronze_random] = Random.new(7)
    elsif Thread.current[:unlight_halls_bronze_random]
      Thread.current[:unlight_halls_bronze_random] = nil
      event.disable
    end
  end.enable
end
