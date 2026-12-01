import re,sys
root=(sys.argv[1] if len(sys.argv)>1 else '/tmp/legacy-serve/app/server')+'/src/'
q=open(root+'quest.rb').read()
if '$QT' not in q:
    a=q.index('    EM::PeriodicTimer.new(0.3')
    b=q.index('    # 1分に一回')
    q=q[:a]+'''    $QT = 0
    EM::PeriodicTimer.new(0.1, proc {
      $QT += 1
      begin
        MultiDuel.update if $QT % 3 == 0
      rescue =>e
        SERVER_LOG.fatal("QuestServer: [QUEST:] fatal error #{e}:#{e.backtrace}")
      end
      begin
        AI.update if $QT % 10 == 0
      rescue =>e
        SERVER_LOG.fatal("QuestServer: [AI:] fatal error #{e}:#{e.backtrace}")
      end
    })
'''+q[b:]
    open(root+'quest.rb','w').write(q)
m=open(root+'rule/multi_duel.rb').read()
if '/qd/seed' not in m:
    m=m.replace("     super\n     create_context", "     Kernel.srand(Integer(File.read('/tmp/claude-0/qd/seed'))) if File.exist?('/tmp/claude-0/qd/seed')\n     $QT = 0\n     super\n     create_context",1)
    open(root+'rule/multi_duel.rb','w').write(m)
