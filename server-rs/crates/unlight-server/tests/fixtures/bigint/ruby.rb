require 'sequel'
DB = Sequel.sqlite
DB.create_table(:t){ primary_key :id; Integer :progress }
class T < Sequel::Model(:t); end
t = T.create(progress: 1)
vals = [2**62-1, 2**62, 2**62+1, 2**63-1, 2**63, 2**63+1, 2**64+3, 10**30+7, -(2**63), -(2**63)-1, -(10**25)-3, 3*10**300, 2**1023*3/2+12345, 123456789012345678901234567890123]
# SQLite reads Sequel's decimal literal itself: long mantissas and values near the largest double.
srand(5)
vals += [2**1024 - 2**970, 2**1024 - 2**971, 2**1024 - 1, 2**1024, -(2**1024) + 2**970 - 1, 2**1023 + 2**970 - 1]
vals += Array.new(300) { (rand(2) == 0 ? 1 : -1) * rand(10**(20 + rand(290))) }
vals.each do |v|
  t.progress = v; t.save_changes
  r = begin; DB[:t].first[:progress]; rescue FloatDomainError => e; "RAISE"; end
  puts ["S", v, r, DB["select typeof(progress) as k from t"].first[:k]].join("\t")
end
# Integer + Float typecast
[[0, 1.5], [2**62-1, 0.75], [2**62+5, 1.25], [2**63+12345, 1.5], [9007199254740993, 0.5], [2**64+2**11+1, -0.25], [-(2**70)-1, 3.0], [10**40+1, 1e20], [4611686018427387903, 1.0e10]].each do |a, f|
  t.progress = a + f
  puts ["A", a, f.to_r.to_s, t.progress].join("\t")
end
