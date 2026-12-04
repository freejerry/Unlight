import re,os,glob,sys,json
root='/home/user/Unlight/app/client/src'
files={p:open(p,errors='replace').read() for p in glob.glob(root+'/**/*.as',recursive=True)}
srv={k:v for k,v in files.items() if '/net/server/' in k}
def camel(s): return re.sub(r'_([a-z])',lambda m:m.group(1).upper(),s)
def senders(cmd):
    c=camel(cmd); out=[]
    for p,t in srv.items():
        for m in re.finditer(r'(?:command|_command|cmd)\w*\.'+c+r'\(',t):
            # enclosing function
            head=t[:m.start()]; f=re.findall(r'function\s+(\w+)',head)
            out.append((os.path.basename(p),f[-1] if f else '?'))
    return out
def callers(fn,exclude):
    res=[]
    for p,t in files.items():
        for m in re.finditer(r'\b'+fn+r'\b',t):
            line=t[:m.start()].count('\n')+1
            ctx=t[m.start()-40:m.start()]
            if 'function '+fn in t[m.start()-10:m.end()]: continue
            res.append(os.path.relpath(p,root)+':'+str(line))
    return res
for cmd in sys.argv[1:]:
    s=senders(cmd)
    if not s: print(cmd,'NO-SENDER'); continue
    for f,fn in s:
        cs=callers(fn,f)
        print(cmd,f,fn,'callers:',' '.join(cs[:4]))
