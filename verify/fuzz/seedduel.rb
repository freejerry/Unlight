# FZ_DUEL_SEED: srand right before every MultiDuel is built, so duels draw a known sequence.
if ENV['FZ_DUEL_SEED']
  $fz_seed_tp = TracePoint.new(:end) do |tp|
    if tp.self.is_a?(Class) && tp.self.name == 'Unlight::MultiDuel' && !tp.self.instance_variable_get(:@fz_hooked)
      tp.self.instance_variable_set(:@fz_hooked, true)
      tp.self.prepend(Module.new { def initialize(*a, &b); srand(Integer(ENV['FZ_DUEL_SEED'])); super; end })
    end
  end
  $fz_seed_tp.enable
end

# Ruby 2.7 returns a frozen String from Module#name; the server (written for Ruby 1.9) calls
# force_encoding on it (duel_battle_result_phase_handler with the AI's name) and the duel stalls.
class Module
  alias_method :fz_orig_name, :name
  def name
    n = fz_orig_name
    n && n.frozen? ? n.dup : n
  end
end

# FZ_NEGO_KEEP_RNG (test aid): the negotiation draw rand(10000) of every service login comes from the process-wide
# Kernel RNG, which the seeded duels share; a login during a duel (relogin after a disconnect) would shift that
# duel's dice. Restore the RNG state after negotiation so seeded duels stay comparable (Rust keeps the duel RNG
# apart from other draws).
if ENV['FZ_NEGO_KEEP_RNG']
  $fz_nego_tp = TracePoint.new(:end) do |tp|
    if tp.self.is_a?(Class) && tp.self.name == 'Unlight::Protocol::ULServer' && !tp.self.instance_variable_get(:@fz_nego)
      tp.self.instance_variable_set(:@fz_nego, true)
      tp.self.prepend(Module.new { def negotiation(*a, &b); st = Random::DEFAULT.send(:marshal_dump); r = super; Random::DEFAULT.send(:marshal_load, st); r; end })
    end
  end
  $fz_nego_tp.enable
end

# FZ_KERNEL_SRAND=N (test aid, twin of Rust's UNLIGHT_KERNEL_SRAND): srand(N) right before every received command
# in do_command, so each command (and whatever timers draw after it) starts from a known Kernel#rand state.
if ENV['FZ_KERNEL_SRAND']
  $fz_ks_tp = TracePoint.new(:end) do |tp|
    if tp.self.is_a?(Class) && tp.self.name == 'Unlight::Protocol::ULServer' && !tp.self.instance_variable_get(:@fz_ks)
      tp.self.instance_variable_set(:@fz_ks, true)
      tp.self.class_eval <<-'RUBY'
        def do_command
          while cmd = @command_list.shift
            srand(Integer(ENV['FZ_KERNEL_SRAND']))
            if cmd[0] > @func_list.size
              Unlight::SERVER_LOG.error("#{@@class_name}: [invalid comanndNo.] >> #{cmd[0]}")
              if @error_count > Unlight::Protocol::ULServer::COMMAND_ERROR_MAX
                Unlight::SERVER_LOG.error("#{@@class_name}: [ErrorMAX disconnect!] >> #{cmd[0]}")
                logout
              else
                @error_count += 1
              end
            else
              begin
                @func_list[cmd[0]].call(cmd[1])
              rescue => e
                Unlight::SERVER_LOG.fatal("#{@@class_name}: [docommand:] fatal error #{e}:#{e.backtrace}")
              end
            end
          end
        end
      RUBY
    end
  end
  $fz_ks_tp.enable
end
