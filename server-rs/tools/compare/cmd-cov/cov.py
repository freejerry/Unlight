# cov.py TRACE... : Ruby receive commands per service, marked by whether a traced run sent them.
import json,re,sys,glob,collections
R='/home/user/Unlight/app/server/src/protocol/command/'
files={'Auth':'authcommand.rb','Lobby':'lobbycommand.rb','Chat':'chatcommand.rb','Game':'gamecommand.rb','Quest':'questcommand.rb','Match':'matchcommand.rb','Data':'datacommand.rb','Watch':'watchcommand.rb','Raid':'raidcommand.rb','RaidChat':'raidchatcommand.rb','RaidData':'raiddatacommand.rb','RaidRank':'raidrankcommand.rb','GlobalChat':'globalchatcommand.rb'}
sv={'Auth':'AuthServer','Lobby':'LobbyServer','Chat':'ChatServer','Game':'GameServer','Quest':'QuestServer','Match':'MatchServer','Data':'DataServer','Watch':'WatchServer','Raid':'RaidServer','RaidChat':'RaidChatServer','RaidData':'RaidDataServer','RaidRank':'RaidRankServer','GlobalChat':'GlobalChatServer'}
cj=json.load(open('/home/user/Unlight/server-rs/protocol/commands.json'))
seen=collections.Counter()
for t in sys.argv[1:]:
  for f in glob.glob(t):
    for l in open(f):
      p=l.split()
      if len(p)>=2: seen[(p[0],int(p[1]))]+=1
tot=hit=0; miss={}
for k,fn in files.items():
  active=set(re.findall(r'^\s*\[:([a-z_0-9]+)',open(R+fn).read(),re.M))
  m=[]
  for c in cj[k]['receive']:
    n=c['name']
    if n not in active: continue
    tot+=1
    if seen[(sv[k],c['id'])]: hit+=1
    else: m.append(f"{c['id']}:{n}")
  miss[k]=m
for k,m in miss.items(): print(k,len(m),' '.join(m))
print('total',tot,'sent',hit)
