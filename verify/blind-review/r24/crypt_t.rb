p [nil].pack('H*'), [''].pack('H*'), ['zz'].pack('H*'), ['a'].pack('H*')
load '/dev/null'
module Unlight; end
src = File.read('/home/user/Unlight/app/server/src/net/crypt.rb_orig').sub("require 'constants'", "")
eval(src)
x = Unlight::Crypt::XOR.new(nil)
p x.encrypt("")
begin; x.encrypt("\x00\x01ab"); rescue => e; p [e.class, e.message]; end
begin; x.decrypt("\x00\x01"); rescue => e; p [:dec, e.class, e.message]; end
