$SERVER_NAME = 'match-channel-fixture'
require_relative 'isolated_server'
include Unlight

match_port, game_port, chat_port, watch_port = ARGV.map { |port| Integer(port, 10) }
abort 'The Match fixture requires an empty channel table.' unless Channel.count.zero?

# MatchServer locates its channel by the advertised host and actual listening port.
# The runner enforces a loopback bind separately via loopback.rb.
channel = Channel.new(
  name: '測試自由頻道', caption: '隔離頻道驗收', order: 0,
  server_type: SERVER_SB, rule: CRULE_FREE, max: DUEL_CHANNEL_MAX,
  host: '0.0.0.0', port: match_port,
  duel_host: '127.0.0.1', duel_port: game_port,
  chat_host: '127.0.0.1', chat_port: chat_port,
  watch_host: '127.0.0.1', watch_port: watch_port,
  state: DSS_DOWN
)
channel.id = 1
channel.save
