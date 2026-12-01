require 'dalli'
module OfflineCache
  def initialize(*); @store = {}; end
  def get(key, *); b = @store[key]; Marshal.load(b) if b; end
  def set(key, value, *); @store[key] = Marshal.dump(value); true; end
  def delete(key, *); @store.delete(key); true; end
  def flush_all(*); @store.clear; true; end
  def flush(*); @store.clear; true; end
end
Dalli::Client.prepend(OfflineCache)
require 'sequel'
$SERVER_NAME = 'cpu-init-probe'
require_relative 'isolated_server'
include Unlight
CharaCardDeck.initialize_CPU_deck
puts "ok"
