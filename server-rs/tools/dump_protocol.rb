#!/usr/bin/env ruby
# Dump the original Ruby command tables (app/server/src/protocol/command/*.rb)
# into JSON so the Rust codecs are generated from the exact same definitions.
#
#   ruby server-rs/tools/dump_protocol.rb > server-rs/protocol/commands.json
require 'json'

root = File.expand_path('../../app/server/src/protocol/command', __dir__)
services = {
  'Auth' => 'authcommand', 'Lobby' => 'lobbycommand', 'Chat' => 'chatcommand',
  'Game' => 'gamecommand', 'Quest' => 'questcommand', 'Match' => 'matchcommand',
  'Data' => 'datacommand', 'Watch' => 'watchcommand', 'Raid' => 'raidcommand',
  'RaidChat' => 'raidchatcommand', 'RaidData' => 'raiddatacommand',
  'RaidRank' => 'raidrankcommand', 'GlobalChat' => 'globalchatcommand'
}

def fields(list)
  (list || []).map { |n, t, s| { 'name' => n, 'type' => t.to_s, 'size' => s } }
end

out = {}
services.each do |svc, file|
  mod = Module.new
  mod.module_eval("class Command; end")
  mod.const_get(:Command).class_eval(File.read(File.join(root, "#{file}.rb"), encoding: 'UTF-8').sub(/\A.*?class Command/m, '').sub(/end\s*end\s*\z/m, ''))
  cmd = mod.const_get(:Command)
  out[svc] = {
    'receive' => cmd::RECEIVE_COMMANDS.each_with_index.map { |c, i| { 'id' => i, 'name' => c[0].to_s, 'fields' => fields(c[1]) } },
    'send' => cmd::SEND_COMMANDS.each_with_index.map { |c, i| { 'id' => i, 'name' => c[0].to_s, 'fields' => fields(c[1]), 'compressed' => c[2] ? true : false } }
  }
end
puts JSON.pretty_generate(out)
