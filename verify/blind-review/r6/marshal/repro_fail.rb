# progress_update path through real Dalli: refresh + progress += 0 + save_changes, then CACHE.set
load File.join(File.dirname(File.expand_path(__FILE__)), 'repro.rb')
puts "--- progress_update path via Dalli ---"
before = CACHE.get('achi_check_inv:1_528'); puts "  key before: progress=#{before && before.progress}"
ai = fresh_ai(528); ai.refresh; ai.progress += 0; ai.save_changes
r = CACHE.set("achi_check_inv:1_#{ai.achievement_id}", ai)
puts "  CACHE.set returned #{r.inspect}"
after = CACHE.get('achi_check_inv:1_528'); puts "  key after: progress=#{after && after.progress} (unchanged object from earlier set)"
puts "  dalli.log tail:"; puts File.readlines(File.join(File.dirname(File.expand_path(__FILE__)),'dalli.log')).grep(/Marshal|serializ/).last(2)
