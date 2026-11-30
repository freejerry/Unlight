# Optional preloader for the isolated original Lobby's dedicated-weapon exercise.
module WeaponDedicatedCraftFixture
  THREAD_KEY = :unlight_dedicated_craft_roll
  POOLS = {
    [6001] => [46, 100, 0],
    [6003] => [40, 100, 0],
    [6001, 6003] => [58, 1000, 5],
  }.freeze
  START_PARAM2 = { 105 => 536881152, 120 => 563357697, 145 => 536881152 }.freeze

  module ScopedRandom
    def choose_one(cases)
      state = Thread.current[THREAD_KEY]
      return super unless state

      count, weight, priority = POOLS.fetch(state.fetch(:materials))
      abort 'The original dedicated weapon draw pool differs from the fixed fixture' unless
        !state[:drawn] && cases.length == count && cases.first.combined_w_id == 10000 &&
        cases.all? { |entry| entry.limited == 600 && entry.pow == weight && entry.priority == priority }
      state[:choosing] = true
      super
    ensure
      state[:choosing] = false if state
    end

    def rand(*arguments)
      state = Thread.current[THREAD_KEY]
      return super unless state && state[:choosing]

      count, weight = POOLS.fetch(state.fetch(:materials))
      abort 'Unexpected extra random call in the original dedicated weapon draw' unless
        !state[:drawn] && arguments == [count * weight]
      state[:drawn] = true
      state.fetch(:value)
    end
    private :rand
  end

  def self.install(player_name, rolls, start_exp: 105)
    stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
    abort 'Use a named test actor in a marked isolated Ruby stage' unless
      stage.start_with?('/tmp/') && stage == File.realpath(Dir.pwd) && File.file?('.legacy-server-staging') &&
      player_name.match?(/\A[a-z][a-z0-9]{2,30}\z/) && !rolls.empty?
    abort 'Unsupported original dedicated-weapon fixture EXP' unless START_PARAM2.key?(start_exp)
    expected_param2 = START_PARAM2.fetch(start_exp)
    remaining = rolls.dup
    remaining.each do |materials, value|
      count, weight = POOLS.fetch(materials)
      abort 'Invalid fixed dedicated-weapon draw' unless value.is_a?(Integer) && value.between?(0, count * weight - 1)
    end

    trace = TracePoint.new(:call, :return) do |event|
      next unless event.method_id == :combine && event.defined_class.name == 'Unlight::Avatar'

      avatar = event.self
      if event.event == :call
        next unless avatar.player&.name == player_name

        request = event.binding.local_variable_get(:inv_id_list)
        next unless request.is_a?(Array) && request.length.between?(2, 3)

        stock = avatar.binder.chara_card_slot_inventories_dataset.order(:id).all
        next unless stock.map(&:card_id) == [9005, 6001, 6003] && stock.all? { |row| row.kind == Unlight::SCT_WEAPON }

        base, *crests = stock
        next unless request.first == base.id.to_s && base.combined? && base.card.restriction.empty? &&
          [base.level, base.exp, base.combine_param1_str, base.combine_param2, base.combine_param3] ==
            [5, start_exp, '72058148088709120', expected_param2, 268435456] && crests.none?(&:combined?)

        selected = request.drop(1).map { |id| crests.find { |row| row.id.to_s == id } }
        next if selected.any?(&:nil?)

        materials = selected.map(&:card_id).sort
        next unless remaining.key?(materials)

        Unlight::CombineCase.singleton_class.prepend(ScopedRandom)
        Thread.current[THREAD_KEY] = { avatar: avatar, materials: materials, value: remaining.fetch(materials) }
      else
        state = Thread.current[THREAD_KEY]
        next unless state && avatar.equal?(state.fetch(:avatar))

        Thread.current[THREAD_KEY] = nil
        abort 'The expected original dedicated-weapon draw did not occur' unless state[:drawn]

        materials, value = state.values_at(:materials, :value)
        remaining.delete(materials)
        warn "Original isolated dedicated weapon draw #{materials.join(',')} fixed to #{value}."
        event.disable if remaining.empty?
      end
    end
    trace.enable
    trace
  end
end

if File.basename($PROGRAM_NAME) == 'lobby.rb' && (actor = ENV['UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER'])
  stage = File.realpath(ENV.fetch('UNLIGHT_LEGACY_STAGE'))
  abort 'Preload only the isolated original Lobby service' unless File.realpath($PROGRAM_NAME) == File.join(stage, 'src', 'lobby.rb')
  start_exp = Integer(ENV.fetch('UNLIGHT_WEAPON_DEDICATED_CRAFT_START_EXP', '105'), 10)
  WeaponDedicatedCraftFixture.install(actor, { [6001] => 0, [6001, 6003] => 1 }, start_exp: start_exp)
end
