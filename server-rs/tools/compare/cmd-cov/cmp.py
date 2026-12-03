import re,sys
def load(p):
    out=[];cur=None
    for line in open(p,errors="replace"):
        line=line.rstrip("\n")
        if re.match(r"^[a-z]",line):
            cur=[line,None,[]]
            if line!="sc_keep_alive" and not line.startswith("auth_reply") and line!="auth_sc_keep_alive": out.append(cur)
        elif line.startswith("  # raw") and cur: cur[1]=line
        elif line.startswith("  ") and cur: cur[2].append(line)
    return out
a=load(sys.argv[1]); b=load(sys.argv[2]); bad=0
print("replies ruby",len(a),"rust",len(b),"names equal",[x[0] for x in a]==[x[0] for x in b])
import itertools
for x,y in itertools.zip_longest(a,b,fillvalue=["-",None,[]]):
    if x[0]!=y[0]: bad+=1; print("  ORDER",x[0],"|",y[0]); continue
    if x[1]==y[1]: continue
    if x[2]!=y[2]:
        bad+=1; d=[(p,q) for p,q in zip(x[2],y[2]) if p!=q][:3]; print("  VALUE",x[0],[(p[:100],q[:100]) for p,q in d])
    else: bad+=1; print("  RAWONLY",x[0],x[1],y[1])
print("reply differences",bad)
