import sys
root=(sys.argv[1] if len(sys.argv)>1 else '/tmp/legacy-serve/app/server')+'/src/'
q=open(root+'game.rb').read()
if '$QT' not in q:
    a=q.index('    EM::PeriodicTimer.new(0.3')
    b=q.index('    # 1分の間に')
    q=q[:a]+'''    $QT = 0
    EM::PeriodicTimer.new(0.1, proc {
      $QT += 1
      begin
        MultiDuel.update if $QT % 3 == 0
      rescue =>e
        SERVER_LOG.fatal("GameServer: [DUEL:] fatal error #{e}:#{e.backtrace}")
      end
      begin
        AI.update if $QT % 10 == 0
      rescue =>e
        SERVER_LOG.fatal("GameServer: [AI:] fatal error #{e}:#{e.backtrace}")
      end
    })
'''+q[b:]
    open(root+'game.rb','w').write(q)
m=open(root+'rule/multi_duel.rb').read()
if '/qd/seed' not in m:
    m=m.replace("     super\n     create_context", "     Kernel.srand(Integer(File.read('/tmp/claude-0/qd/seed'))) if File.exist?('/tmp/claude-0/qd/seed')\n     $QT = 0\n     super\n     create_context",1)
    open(root+'rule/multi_duel.rb','w').write(m)

# Raid server: the same single 100ms clock.
r=open(root+'raid.rb').read()
if '$QT' not in r:
    a=r.index('    EM::PeriodicTimer.new(0.3')
    b=r.index('    # 1分に一回で')
    r=r[:a]+"""    $QT = 0
    EM::PeriodicTimer.new(0.1, proc {
      $QT += 1
      begin
        MultiDuel.update if $QT % 3 == 0
      rescue =>e
        SERVER_LOG.fatal("RaidServer: [RAID:] fatal error #{e}:#{e.backtrace}")
      end
      begin
        AI.update if $QT % 10 == 0
      rescue =>e
        SERVER_LOG.fatal("RaidServer: [AI:] fatal error #{e}:#{e.backtrace}")
      end
    })
"""+r[b:]
    open(root+'raid.rb','w').write(r)

# SRP: UL_SRP_RAND in the environment replaces the server secret of rand_hex (comparison runs only).
p=root+'net/srp.rb'
q=open(p).read()
if 'UL_SRP_RAND' not in q:
    q=q.replace("  def rand_hex\n","  def rand_hex\n    return ENV['UL_SRP_RAND'] if ENV['UL_SRP_RAND']\n",1)
    open(p,'w').write(q)
