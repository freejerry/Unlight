#!/usr/bin/env ruby
# Encode/decode vectors produced by the original Ruby `Unlight::Command`
# generator, for every command of every server.
#   ruby server-rs/tools/protocol_vectors.rb > server-rs/fixtures/protocol_vectors.json
require 'json'
$VERBOSE = nil
$:.unshift File.expand_path('../../app/server/src', __dir__)
require 'protocol/command/command'

SERVICES = %i[Auth Lobby Chat Game Quest Match Data Watch Raid RaidChat RaidData RaidRank GlobalChat]
STRINGS = ['', 'a', 'テスト,1,2', "\x00\xff\n".b, 'x' * 300, '1,2,3_4']
rng = Random.new(2026)

def value(type, rng)
  case type
  when :String then STRINGS[rng.rand(STRINGS.size)].dup.force_encoding('ASCII-8BIT')
  when :int then [0, 1, 255, 65_536, 0x7fffffff, 0xffffffff, rng.rand(2**32)][rng.rand(7)]
  when :char then rng.rand(256) - 128
  when :Boolean then rng.rand(2) == 1
  end
end

def json_value(v)
  v.is_a?(String) ? { 'hex' => v.unpack1('H*') } : v
end

out = {}
SERVICES.each do |svc|
  klass = Class.new do
    attr_reader :sent, :received
    def send_data(d) ; @sent = d ; end
    def method_missing(n, *a) ; @received = [n.to_s, a] ; end
    def respond_to_missing?(*) ; true ; end
  end
  cmd = Unlight::Command.new(klass, svc)
  obj = klass.new
  send_v = Unlight::Command::SEND_COMMANDS.each_with_index.map do |c, i|
    args = (c[1] || []).map { |f| value(f[1], rng) }
    obj.public_send(c[0], *args.map { |a| a.is_a?(String) ? a.dup : a })
    { 'id' => i, 'args' => args.map { |a| json_value(a) }, 'payload' => obj.sent.unpack1('H*'), 'compressed' => !!c[2] }
  end
  recv_v = Unlight::Command::RECEIVE_COMMANDS.each_with_index.map do |c, i|
    fields = c[1] || []
    args = fields.map { |f| f[1] == :int && f[2] != 4 ? nil : value(f[1], rng) }
    body = ''.b
    fields.zip(args).each do |f, v|
      raw = case f[1]
            when :String then v
            when :int then v.nil? ? "\x07".b : [v].pack('N')
            when :char then [v].pack('c')
            when :Boolean then [v ? 1 : 0].pack('C')
            end
      body << [raw.bytesize].pack('n') if f[2] == 0
      body << raw
    end
    obj.public_send(cmd.method_list[i], body)
    name, got = obj.received
    raise "#{svc} #{c[0]}: method #{name}" unless name == c[0].to_s
    raise "#{svc} #{c[0]}: #{got.inspect} != #{args.inspect}" unless got == args
    { 'id' => i, 'args' => args.map { |a| json_value(a) }, 'body' => body.unpack1('H*') }
  end
  out[svc] = { 'send' => send_v, 'receive' => recv_v }
end
puts JSON.generate(out)
