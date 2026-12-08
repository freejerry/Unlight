"""mk_names_db.py SRC DST: avatar (and player-visible) names with backslashes, quotes, LIKE wildcards, gsub
replacement escapes and commas for the fz avatars (players 2..51), so every reply that carries names (friend lists,
search, chat, rankings, notices, profound owner names) and every SQL literal built from them is exercised."""
import sys, shutil, sqlite3
src, dst = sys.argv[1], sys.argv[2]
shutil.copy(src, dst)
db = sqlite3.connect(dst)
SUF = ['\\', '\\\\', '\\0', '\\1', '\\&', "\\'", "'", '%', '_', 'a%b', 'a_b', ',', '"', '\\n', '\\x41', '#{1}', '%s', '\\\\0', '&', '\\k<a>']
rows = db.execute("select a.id, a.name from avatars a where a.player_id between 2 and 51 order by a.id").fetchall()
for k, (aid, name) in enumerate(rows):
    new = 'n%02d%s' % (k, SUF[k % len(SUF)])
    db.execute("update avatars set name=? where id=?", (new, aid))
db.execute("update players set login_at=strftime('%Y-%m-%d %H:%M:%f','now') where name like 'fz%'")
db.commit()
for r in db.execute("select id,name from avatars where player_id between 2 and 23"): print(r)
