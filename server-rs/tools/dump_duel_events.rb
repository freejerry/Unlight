#!/usr/bin/env ruby
# Dump every duel EventRule (the DSL in app/server/src/rule/event/*.rb) and the
# order each class registers them, for the Rust event runtime.
#   ruby server-rs/tools/dump_duel_events.rb > server-rs/protocol/duel_events.json
require 'json'
require 'singleton'
src = File.expand_path('../../app/server/src', __dir__)
$VERBOSE = nil
module Dalli; class Client; def initialize(*); end; def method_missing(*); end; end; end
module Unlight; MEMCACHE_CONFIG = 'localhost:0'; MEMCACHE_OPTIONS = {}; STORE_TYPE = :none; end
require 'logger'
class Logger; def self.new(*); allocate.tap { |l| l.send(:initialize, nil) }; end; end
module Sequel; def self.default_timezone=(*); end; end
%w[common_constants reward_constants cpu_data_constants constants locale_constants.rb_sb].each do |f|
  path = File.join(src, 'constants', f.end_with?('_sb') ? f : "#{f}.rb")
  eval(File.read(path, encoding: 'UTF-8'), TOPLEVEL_BINDING, path)
end
module Unlight; module Context; end; end
eval(File.read(File.join(src, 'rule/event/event.rb'), encoding: 'UTF-8').split("\n__END__").first, TOPLEVEL_BINDING)
Dir[File.join(src, 'rule/event/*.rb')].sort.each do |f|
  next if f.end_with?('/event.rb')
  code = File.read(f, encoding: 'UTF-8').gsub(/^\s*require .*$/, '')
  eval(code, TOPLEVEL_BINDING, f)
end

underscore = lambda do |w|
  w.gsub(/([A-Z]+)([A-Z][a-z])/, '\1_\2').gsub(/([a-z\d])([A-Z])/, '\1_\2').downcase
end
rules = {}
ObjectSpace.each_object(Class).select { |c| c < Unlight::EventRule }.sort_by(&:name).each do |c|
  r = c.instance
  name = underscore.(c.name.sub(/.*::/, ''))
  rules[name] = {
    rule: c.name.sub(/.*::/, ''),
    func: r.func.to_s,
    contexts: r.allow_context,
    guards: r.guard_list.map { |g| g.map { |o, m| [o.to_s, m.to_s] } },
    goals: r.goal_list.map { |g| g.map { |o, m| [o.to_s, m.to_s] } },
    type: r.type.to_s,
    hook: r.type == :instant ? nil : [r.hook_func[0].to_s, r.hook_func[1].to_s, r.hook_func[2]],
    duration: [r.duration_type.to_s, r.duration_value],
    start: r.event_type[:start],
    finish: r.event_type[:finish],
    acts: r.act_list.map(&:to_s),
  }
end

# Registration order per class, read from the sources (regist_event lines).
classes = {}
files = Dir[File.join(src, 'rule/*.rb')].sort + %w[model/action_card.rb model/chara_card.rb].map { |f| File.join(src, f) }
files.each do |f|
  cur = nil
  File.read(f, encoding: 'UTF-8').each_line do |l|
    cur = Regexp.last_match(1) if l =~ /^\s*class\s+(\w+)/
    next unless l =~ /^\s*regist_event\s+(\w+)/
    (classes[cur] ||= []) << underscore.(Regexp.last_match(1))
  end
end
classes.each_value { |l| l.each { |n| abort "unknown rule #{n}" unless rules[n] } }

lists = {}
%w[CHARA_STATE_EVENT_NO CHARA_SPECIAL_STATE_EVENT_NO CHARA_OTHER_EVENT_NO CHARA_FEAT_EVENT_NO CHARA_PASSIVE_SKILL_EVENT_NO].each do |n|
  lists[n] = Unlight.const_get(n).map { |l| l && l.map(&:to_s) }
end
lists['ACTION_EVENT_NO'] = Unlight::ACTION_EVENT_NO.map { |l| l && [l[0].to_s, *l[1..]] }
puts JSON.generate({ rules: rules, classes: classes, lists: lists })
