#!/usr/bin/env ruby
# Reference vectors from the original SRP implementation (needs the `gmp` gem).
#   ruby server-rs/tools/srp_vectors.rb > server-rs/fixtures/srp_vectors.json
require 'json'
require File.expand_path('../../app/server/src/net/srp', __dir__)

srp = SRP.new
srand(20261130)
cases = []
users = [['playtest', 'password1'], ['テスト', 'パス'], ['a', 'b'], ['user_with_long_name_0123456789', 'p@ss:w0rd']]
12.times do |i|
  user, pass = users[i % users.size]
  salt = Digest::SHA1.hexdigest("salt#{i}")[0, 8 + i]  # odd and even lengths
  a = Digest::SHA1.hexdigest("a#{i}")
  b = Digest::SHA1.hexdigest("b#{i}")
  b = b[1..-1] if i.odd?
  x = srp.get_private_key(user, pass, salt)
  v = srp.get_verifier(x)
  big_a = GMP::Z.new(2).powmod(a.hex, srp.instance_variable_get(:@N)).to_i.to_s(16)
  big_b = srp.get_server_public_key(b, v)
  s = srp.get_session_key(big_a, big_b, v, b)
  strong = srp.get_strong_key(s)
  m = srp.get_matcher(big_a, big_b, user, salt, strong)
  cert = srp.get_cert(big_a, m, strong)
  cases << { user: user, pass: pass, salt: salt, a: a, b: b, x: x, v: v, A: big_a, B: big_b,
             u: srp.srp_compute_u(big_a, big_b), S: s, strong: strong, matcher: m, cert: cert }
end
hex2array = ['', 'a', 'abc', '0x', 'zz', 'g1', '-1', '_a', 'a_', 'ffff0', 'A9'].map { |h| [h, srp.hex2array(h)] }
puts JSON.pretty_generate(k: srp.instance_variable_get(:@k).to_s(16), cases: cases, hex2array: hex2array)
