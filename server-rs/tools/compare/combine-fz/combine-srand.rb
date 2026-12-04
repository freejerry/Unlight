# Test preloader: srand(UL_COMBINE_SRAND) at the start of every Avatar#combine (Lobby only).
if (seed = ENV['UL_COMBINE_SRAND']) && File.basename($PROGRAM_NAME) == 'lobby.rb'
  TracePoint.new(:call) do |tp|
    srand(seed.to_i) if tp.method_id == :combine && tp.defined_class.name == 'Unlight::Avatar'
  end.enable
end
