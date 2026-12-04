# Test preloader: srand(UL_KERNEL_SRAND) before every received command (do_command), like Rust UNLIGHT_KERNEL_SRAND.
if (seed = ENV['UL_KERNEL_SRAND'])
  module KernelSrandDoCommand
    # The original's SERVER_LOG resolves lexically inside module Unlight; this module is outside it.
    def ksr_log
      defined?(::Unlight::SERVER_LOG) ? ::Unlight::SERVER_LOG : ::SERVER_LOG
    end

    def do_command
      while cmd = @command_list.shift
        srand(ENV['UL_KERNEL_SRAND'].to_i)
        if cmd[0] > @func_list.size
          ksr_log.error("#{Unlight::Protocol::ULServer.class_variable_get(:@@class_name)}: [invalid comanndNo.] >> #{cmd[0]}")
          if @error_count > Unlight::Protocol::ULServer::COMMAND_ERROR_MAX
            ksr_log.error("#{Unlight::Protocol::ULServer.class_variable_get(:@@class_name)}: [ErrorMAX disconnect!] >> #{cmd[0]}")
            logout
          else
            @error_count += 1
          end
        else
          begin
            @func_list[cmd[0]].call(cmd[1])
          rescue => e
            ksr_log.fatal("#{Unlight::Protocol::ULServer.class_variable_get(:@@class_name)}: [docommand:] fatal error #{e}:#{e.backtrace}")
          end
        end
      end
    end
  end
  $kernel_srand_tp = TracePoint.new(:end) do |tp|
    if tp.self.is_a?(Class) && tp.self.name == 'Unlight::Protocol::ULServer' && !tp.self.ancestors.include?(KernelSrandDoCommand)
      tp.self.prepend(KernelSrandDoCommand)
    end
  end
  $kernel_srand_tp.enable
end
