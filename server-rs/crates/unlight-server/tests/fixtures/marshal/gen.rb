# Ruby 2.7.8: `ruby gen.rb > ruby.tsv`. Each line: name, Marshal.dump hex.
module Unlight; class CharaCard; end; end
module Sequel; class Model; class Errors < ::Hash; end; end; end
def obj(h); o = Unlight::CharaCard.allocate; o.instance_variable_set(:@values, h); o; end
t1 = Time.utc(2026, 12, 9, 1, 2, 3)
v = {
  'nil' => nil, 'true' => true, 'false' => false,
  'ints' => [0, 1, -1, 122, 123, -123, -124, 255, 256, -256, 65535, 2**30 - 1, 2**30, -(2**30), -(2**30) - 1, 2**62, 2**64 + 5, -(2**70)],
  'floats' => [1.5, 0.1, 1e20, 1e-5, 123456789.123, -2.5, 1e100, 0.0, -0.0, 1.5, 1e16, 0.001, 0.0001, 2.0**-1030, Float::INFINITY, -Float::INFINITY],
  'strings' => ["abc", "日本語", "\xff\x00".b, "x", "x", "".force_encoding('US-ASCII')],
  'symbols' => [:a, :b, :a, :"名前"],
  'hash' => { a: 1, b: "x", c: [nil, true] },
  'strhash' => { "k" => 1, 2 => :v },
  'times' => [Time.at(0).utc, Time.utc(2026, 12, 9, 1, 2, 3.5r), Time.at(1, 123456789, :nsec).utc, Time.at(1, 123456780, :nsec).utc, Time.at(Rational(1, 3)).utc, t1, t1],
  'wide' => [Time.utc(1800, 1, 1), Time.utc(70000, 1, 1), Time.utc(4826552, 3, 4, 5, 6, 7)],
  'joins' => [[1, 2].join(","), ["a", 1].join(","), [nil, "あ"].join(","), [].join(","), [1, "あ"].join(","), [1, "a"].join(",")],
  'uclass' => (o = obj({ id: 1 }); o.instance_variable_set(:@errors, Sequel::Model::Errors.new); o.instance_variable_set(:@this, nil); o),
  'model' => [obj({ id: 1, name: "カード", flag: false, at: t1, f: 2.5 }), obj({ id: 2, name: "x", flag: true, at: Time.utc(2020, 1, 1), f: 2.5 })],
}
v.each { |k, x| puts "#{k}\t#{Marshal.dump(x).unpack1('H*')}" }
