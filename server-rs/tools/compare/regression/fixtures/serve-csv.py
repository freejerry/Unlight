# serve-csv.py QUEST:LAND[,..] <serve.py args>: the frontend gateway with a quest's first-slot land replaced in a private CSV copy
# (the "paired test directory" of the frontend's isolated fixtures); the frontend worktree is not touched.
import csv,os,shutil,sys,tempfile
from pathlib import Path
sys.path.insert(0,'/tmp/fe-latest/tools/legacy-web')
import serve
spec=sys.argv.pop(1)  # '-' = no land change
d=Path(tempfile.mkdtemp(prefix='gwcsv-'))
shutil.copytree(serve.SERVER_CSV,d/'csv')
for lang in ('ja','tcn'):
    f=d/'csv'/lang/'Quests.csv'
    rows=list(csv.reader(f.open(encoding='utf-8-sig',newline='')))
    col=rows[0].index('quest_land_id_0_1')
    for s in ([] if spec=='-' else spec.split(',')):
        q,l=s.split(':')
        for r in rows[1:]:
            if r[0]==q: r[col]=l
    with f.open('w',encoding='utf-8-sig',newline='') as o: csv.writer(o,quoting=csv.QUOTE_NONNUMERIC).writerows(rows)
# HP=card:hp replaces a character card's hp (the frontend's private max-HP fixtures).
if os.environ.get('GWHP'):
    c,h=os.environ['GWHP'].split(':')
    for lang in ('ja','tcn'):
        f=d/'csv'/lang/'CharaCards.csv'
        if not f.exists(): continue
        rows=list(csv.reader(f.open(encoding='utf-8-sig',newline='')))
        col=rows[0].index('hp')
        for r in rows[1:]:
            if r[0]==c: r[col]=h
        with f.open('w',encoding='utf-8-sig',newline='') as o: csv.writer(o,quoting=csv.QUOTE_NONNUMERIC).writerows(rows)
serve.SERVER_CSV=d/'csv'
serve.main()
