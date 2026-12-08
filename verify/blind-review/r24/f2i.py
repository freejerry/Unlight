import struct, math, sys
def rust(f):
    if abs(f) < 9223372036854775808.0:
        return int(f)  # trunc
    bits = struct.unpack('<Q', struct.pack('<d', f))[0]
    exp = ((bits >> 52) & 0x7ff) - 1075
    m = (bits & ((1<<52)-1)) | (1<<52)
    v = 0 if exp >= 64 else (m << exp) & (2**64-1)
    if f < 0: v = (-v) & (2**64-1)
    return v - 2**64 if v >= 2**63 else v
fs=[1e19,1e30,-1e19,2.0**63,1.5e20,-(2.0**63),2.0**64,2.0**64+2.0**12*3,-(2.0**64),2.0**63+2048,-(2.0**63)-2048,3.0e300,-3.7e25,9.223372036854775e18,-9.223372036854775e18]
for f in fs:
    r=rust(f); print(f"{f!r:25} N={r & 0xffffffff:<12} n={r&0xffff:<6} c={(r&0xff) - (256 if r&0x80 else 0):<5} q={r}  exact_mod64={ (int(f) % 2**64) - (2**64 if int(f)%2**64>=2**63 else 0)}")
