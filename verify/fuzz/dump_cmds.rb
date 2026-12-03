# Independent dump of RECEIVE/SEND command tables from the original command files.
require 'json'
module Unlight; class Command; end; end
src = ARGV[0]
out = {}
Dir[File.join(src, 'protocol/command/*command.rb')].sort.each do |f|
  next if File.basename(f) == 'command.rb'
  load f
  k = Unlight::Command
  out[File.basename(f, '.rb')] = {
    'recv' => k::RECEIVE_COMMANDS.map { |c| { 'name' => c[0].to_s, 'args' => (c[1] || []).map { |a| a[0..2].map(&:to_s) } } },
    'send' => k::SEND_COMMANDS.map { |c| { 'name' => c[0].to_s, 'args' => (c[1] || []).map { |a| a[0..2].map(&:to_s) }, 'zip' => !!c[2] } },
  }
  k.send(:remove_const, :RECEIVE_COMMANDS); k.send(:remove_const, :SEND_COMMANDS)
end
puts JSON.pretty_generate(out)
