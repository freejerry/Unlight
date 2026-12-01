# Dumps, for every distinct Feat condition/caption head in Feats.csv, what the original Feat model generates
# from its condition/caption: the check code, the AI distance/card/phase
# conditions. The Rust port (rule/feat.rs) is tested against this output.
#
#   ruby dump_feat_conditions.rb <app/server/src/model/feat.rb> <Feats.csv> > feat_conditions.json
require 'csv'
require 'json'

module ActionCard
  BLNK, SWD, ARW, DEF, MOVE, SPC, EVT, FCS = (0..7).to_a
end

src = File.read(ARGV[0], encoding: 'UTF-8')
body = src[/^\s*COND_DIST = \[.*?WILD_CARD = 31\n/m]
defs = %w[condition_check_gen ai_dist_cond_gen ai_card_cond_gen ai_phase_cond_gen condition_str_gen].map do |name|
  src[/^    def self::#{name}\(str\)\n.*?^    end\n/m] or abort "missing #{name}"
end
Feat = Class.new
Feat.class_eval(body + defs.join)

out = []
CSV.read(ARGV[1], headers: true, encoding: 'bom|utf-8').each do |row|
  cond = row['condition'].to_s
  caption = row['caption'].to_s
  head = caption.split('|').first.to_s
  out << [cond, head, Feat.condition_check_gen(cond.dup), Feat.ai_dist_cond_gen(cond.dup),
          Feat.ai_card_cond_gen(cond.dup).map { |a| [a[0].to_s, a[1], a[2]] }, Feat.ai_phase_cond_gen(head)]
end
# one line per distinct row
puts "[\n" + out.uniq.map { |r| JSON.generate(r) }.join(",\n") + "\n]"
