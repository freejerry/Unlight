import json,re,collections,sys
R='/home/user/Unlight/app/server/src/protocol/command/'
files={'Auth':'authcommand.rb','Lobby':'lobbycommand.rb','Data':'datacommand.rb','Quest':'questcommand.rb','Game':'gamecommand.rb','Match':'matchcommand.rb','Chat':'chatcommand.rb','Watch':'watchcommand.rb','Raid':'raidcommand.rb','RaidChat':'raidchatcommand.rb','RaidData':'raiddatacommand.rb','RaidRank':'raidrankcommand.rb','GlobalChat':'globalchatcommand.rb'}
sv={k:k+'Server' for k in files}
cj=json.load(open('/home/user/Unlight/server-rs/protocol/commands.json'))
def load(fs):
  s=set()
  for f in fs:
    for l in open(f):
      p=l.split()
      if len(p)>=2 and p[1].isdigit(): s.add((p[0],int(p[1])))
  return s
SP=sys.argv[1]
fe=load(['/tmp/accept/cmdtrace.txt','/tmp/accept/cmdtrace-D.txt'])
sc=load([SP+'/script-tr.txt','/tmp/accept/cov/duel-trace.txt','/tmp/accept/cov/duel/trace-g.txt','/tmp/accept/cov/duel/trace-r.txt'])
fl=load([SP+'/flash-tr.txt'])
kind={}
for l in open('/tmp/accept/cov/flash-todo.txt'):
  p=l.split(); kind[(p[0],p[1])]=p[2]
rows=[];cnt=collections.Counter()
for k,fn in files.items():
  active=set(re.findall(r'^\s*\[:([a-z_0-9]+)',open(R+fn).read(),re.M))
  for c in cj[k]['receive']:
    n=c['name']
    if n not in active: continue
    key=(sv[k],c['id'])
    if key in fe: cat='FE'
    elif key in fl: cat='FLASH'
    elif key in sc: cat={'NO-SENDER':'SCRIPT-nosender','SENDER-ONLY':'SCRIPT-noUI'}.get(kind.get((k,n)),'SCRIPT-flashUI')
    else: cat='NONE-'+kind.get((k,n),'?')
    cnt[cat]+=1; rows.append((k,n,cat,key in fl,key in sc))
for r in rows: print(*r[:3], 'flash' if r[3] else '', 'script' if r[4] else '')
print(cnt, file=sys.stderr)
