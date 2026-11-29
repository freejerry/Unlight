# Optional test preloader. All combination and persistence rules still run in the original Lobby.
if File.basename($PROGRAM_NAME) == 'lobby.rb' && (player_name = ENV['UNLIGHT_WEAPON_SYNTHESIS_PLAYER'])
  stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
  original_lobby = File.join(stage, 'src', 'lobby.rb')
  abort 'Use an isolated original Lobby stage' unless !player_name.empty? && stage == File.realpath(Dir.pwd) &&
    File.file?('.legacy-server-staging') && File.realpath($PROGRAM_NAME) == original_lobby

  module WeaponSynthesisFixtureRandom
    def rand(*arguments)
      random = Thread.current[:unlight_weapon_synthesis_random]
      random ? random.rand(*arguments) : super
    end
    private :rand
  end

  TracePoint.new(:call, :return) do |event|
    next unless event.method_id == :combine && event.defined_class.name == 'Unlight::Avatar'

    if event.event == :call
      avatar = event.self
      next unless avatar.player&.name == player_name

      request = event.binding.local_variable_get(:inv_id_list)
      next unless request.is_a?(Array) && request.size == 2

      binder = avatar.binder.chara_card_slot_inventories_dataset.order(:card_id).all
      next unless binder.map(&:card_id) == [1, 5000, 5025] &&
        binder.all? { |row| row.kind == Unlight::SCT_WEAPON && row.exp == 0 } &&
        request == binder.first(2).map { |row| row.id.to_s }

      Unlight::CombineCase.singleton_class.prepend(WeaponSynthesisFixtureRandom)
      Unlight::CombineCase.prepend(WeaponSynthesisFixtureRandom)
      Thread.current[:unlight_weapon_synthesis_random] = Random.new(3)
      warn 'Weapon synthesis seed 3 admitted for exact original Binder base and mineral.'
    elsif Thread.current[:unlight_weapon_synthesis_random]
      Thread.current[:unlight_weapon_synthesis_random] = nil
      event.disable
    end
  end.enable
end
