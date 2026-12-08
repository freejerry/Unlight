[1e19, 1e30, -1e19, 2.0**63, 1.5e20, -(2.0**63), 2.0**64, 2.0**64+2.0**12*3, -(2.0**64), 1.8446744073709552e19, 2.0**63+2048, -(2.0**63)-2048, 3.0e300, -3.7e25, 9.223372036854775e18, -9.223372036854775e18].each do |f|
  printf("%-25s N=%-12s n=%-6s c=%-5s q=%s\n", f, ([f].pack('N').unpack1('N') rescue $!.class), ([f].pack('n').unpack1('n') rescue $!.class), ([f].pack('c').unpack1('c') rescue $!.class), ([f].pack('q').unpack1('q') rescue $!.class))
end
p (2.0**63).to_i % 2**32, (1e19).to_i
