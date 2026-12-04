#!/usr/bin/env python3
"""Check that the Battle chapter's status loop keeps its own clock across a wait (default stop 944 -> 967).

Usage: check_onboarding_status_carry.py PORT WAIT_SECONDS [STOP]. Prints the loop cell matched in the status box
during the motion after STOP and at the next stop; every match must be exact, and the stop cell moves with the wait.
"""
import sys, json, io, time
from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright
D='/home/user/unlight/source-login/onboarding-tutorial-art/'
m=json.load(open(D+'chapter-3.json'))
stops={s['stopFrame']:s for s in m['segments']}
STOP=int(sys.argv[3]) if len(sys.argv)>3 else 944
TRACK=next(t for t in m['persistentHolds'] if t.get('punch') and t['fromFrame']<=STOP<t['throughFrame'])
NEXT=next(s['stopFrame'] for s in m['segments'] if s['startFrame']==STOP+1)
base=next(l for l in stops[TRACK['fromFrame']]['holdLayers'] if l['file'].startswith('chapter-3-layer-status'))
atlas=Image.open(D+base['file']).convert('RGBA')
W,H,C=base['width'],base['height'],base['sheet']['columns']
cells=[atlas.crop((k%C*W,k//C*H,k%C*W+W,k//C*H+H)) for k in range(25)]
X,Y=base['x'],base['y']
def match(shot):
    img=Image.open(io.BytesIO(shot)).convert('RGBA')
    best=None
    for k,c in enumerate(cells):
        exp=Image.new('RGBA',(W,H),(0,0,0,255)); exp.alpha_composite(c)
        d=ImageChops.difference(img.convert('RGB'),exp.convert('RGB')).convert('L')
        n=sum(d.histogram()[7:])
        best=min(best or (n,k),(n,k))
    return best
port, wait = int(sys.argv[1]), float(sys.argv[2])
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/chromium')
    page=b.new_page(viewport={'width':780,'height':680})
    page.goto(f'http://127.0.0.1:{port}/')
    page.evaluate("""async () => {
      document.head.innerHTML += '<link rel=stylesheet href=/source-login/onboarding.css>';
      document.body.innerHTML = '<div id=host style="position:fixed;left:0;top:0;width:780px;height:680px;background:#000"></div>';
      const { mountOnboardingTutorial } = await import('/source-login/onboarding-tutorial.js');
      window.ctl = new AbortController();
      mountOnboardingTutorial(document.getElementById('host'), { chapter: 2, signal: ctl.signal, onUnavailable: e => { window.unavail = e; } });
    }""")
    v=page.locator('#onboarding-tutorial')
    def waitstop(f, state=None):
        page.wait_for_function(f"() => document.querySelector('#onboarding-tutorial')?.dataset.frame === '{f}' && document.querySelector('#onboarding-tutorial').dataset.state !== 'playing'", timeout=60000)
    # skip to menu: click continue whenever waiting until frame 105
    t=time.time()
    while v.get_attribute('data-frame')!='105':
        if v.get_attribute('data-state')=='waiting': page.evaluate("document.querySelector('#onboarding-tutorial-continue').click()")
        page.wait_for_timeout(300)
        assert time.time()-t<120, (v.get_attribute('data-frame'), v.get_attribute('data-state'), page.evaluate('window.unavail'))
    page.wait_for_timeout(500)
    lane='attack' if STOP<1527 else 'defense'
    page.evaluate(f"document.querySelector('#onboarding-tutorial-{lane}').click()")
    while not (v.get_attribute('data-frame')==str(STOP) and v.get_attribute('data-state') in ('waiting','checkpoint')):
        f,st=v.get_attribute('data-frame'),v.get_attribute('data-state')
        if st=='checkpoint' and page.locator(f'#onboarding-tutorial-action-{f}').count():
            page.evaluate(f"document.querySelector('#onboarding-tutorial-action-{f}').click()")
        elif st=='waiting': page.evaluate("document.querySelector('#onboarding-tutorial-continue').click()")
        page.wait_for_timeout(250)
        assert time.time()-t<300, (f, st, page.evaluate('window.unavail'))
    page.wait_for_timeout(int(wait*1000))
    print('mask', page.evaluate("document.querySelector('.onboarding-tutorial-movie').style.mask"))
    # Frames at which an overlay cell (artwork crossing the box, drawn over the carried loop) shows.
    # The motion frame is the time since the click over 24 fps (data-frame only marks stops).
    page.evaluate("""() => { window.overlayFrames = new Set(); window.clicked = performance.now() + 1e9;
      const v = document.querySelector('#onboarding-tutorial');
      new MutationObserver(() => { if ([...document.querySelectorAll('[data-persistent-overlay], [data-persistent-rows]')].some(n => !n.hidden))
        overlayFrames.add(Math.round((performance.now() - clicked) * 24 / 1000)); })
        .observe(v, { attributes: true, subtree: true, childList: true }); }""")
    page.evaluate(f"window.clicked = performance.now(); (document.querySelector('#onboarding-tutorial-action-{STOP}') || document.querySelector('#onboarding-tutorial-continue')).click()")
    res=[]
    R=TRACK.get('rows')
    def row_at(frame):
        return next((r for f, r in reversed(R['frames']) if f <= frame), None) if R else None
    def row_match(shot):
        """The closest (pixels, (row, cell)) among the rows, with shot taken on black like the stage."""
        return min((sum(ImageChops.difference(shot,c).convert('L').histogram()[24:]),cell) for cell,c in candidates)
    def hide_others():
        page.evaluate("keep => document.querySelectorAll('[data-persistent-hold]').forEach(n => { if (n.dataset.persistentHold !== keep) n.style.opacity = '0'; })", str(TRACK['fromFrame']))
    # Every way the box can be drawn: a row cell, or a loop cell with or without an overlay cell over it.
    candidates=[]
    O=TRACK.get('overlay')
    def cell_of(atlas, w, h, columns, k):
        return atlas.crop((k%columns*w, k//columns*h, k%columns*w+w, k//columns*h+h))
    if R or O:
        period=TRACK['layer']['sheet']['frames']
        loop_atlas=Image.open(D+TRACK['layer']['file']).convert('RGBA')
        loop_cells=[cell_of(loop_atlas, W, H, TRACK['layer']['sheet']['columns'], k) for k in range(period)]
        over_atlas=O and Image.open(D+O['file']).convert('RGBA')
        overs=[None]+[cell_of(over_atlas, O['width'], O['height'], O['columns'], o)
                      for o in sorted({o for _, o in O['frames'] if o is not None})] if O else [None]
        for k in range(period):
            for o, over in enumerate(overs):
                c=Image.new('RGBA',(W,H),(0,0,0,255)); c.alpha_composite(loop_cells[k])
                if over: c.alpha_composite(over)
                candidates.append((('loop',o,k),c.convert('RGB')))
        if R:
            rows_atlas=Image.open(D+R['file']).convert('RGBA')
            for row in sorted({r for _, r in R['frames'] if r is not None}):
                for k in range(period):
                    c=Image.new('RGBA',(W,H),(0,0,0,255))
                    c.alpha_composite(rows_atlas.crop((k*W,row*H,(k+1)*W,(row+1)*H)))
                    candidates.append((('row',row,k),c.convert('RGB')))
    changing=[f for f, r in (R['frames'] if R else []) + (O['frames'] if O else []) if STOP < f < NEXT and r is not None]
    rows_from=min(changing) if changing else None
    if rows_from:
        # Where art changes in the box (overlays and rows), every shot with the other carried actors hidden must
        # be exactly one of those drawings.
        page.wait_for_timeout(max(0, int(1000*(rows_from-STOP)/24)-100))
        shots=[]
        for i in range(8):
            hide_others()
            shots.append(Image.open(io.BytesIO(page.screenshot(clip={'x':X,'y':Y,'width':W,'height':H}))).convert('RGB'))
            page.wait_for_timeout(60)
        rows=[row_match(shot) for shot in shots]
        import os
        if os.environ.get('ROWS_DEBUG'):
            shots[0].save(os.environ['ROWS_DEBUG'])
        print('drawings', rows)
        assert all(n == 0 for n, _ in rows), rows
    for i in range(0 if rows_from else 14):
        page.wait_for_timeout(70)
        res.append(match(page.screenshot(clip={'x':X,'y':Y,'width':W,'height':H})))
    waitstop(NEXT)
    page.wait_for_timeout(200)
    if NEXT <= TRACK['throughFrame'] and row_at(NEXT) is not None:
        hide_others()
        res.append(('stop', row_match(Image.open(io.BytesIO(page.screenshot(clip={'x':X,'y':Y,'width':W,'height':H}))).convert('RGB'))))
    elif NEXT <= TRACK['throughFrame']:  # the next stop is still on the carried clock
        res.append(('stop', match(page.screenshot(clip={'x':X,'y':Y,'width':W,'height':H}))))
    print('overlay or rows shown, frames after STOP', sorted(page.evaluate('[...overlayFrames]')))
    # A pixel or two may differ where other artwork meets the box edge (stop 1646); a wrong cell is hundreds off.
    assert all(row[1][0] <= 2 if row[0] == 'stop' else row[0] <= 2 for row in res), res
    print(wait, res)
    print('holds', page.evaluate("[...document.querySelectorAll('[data-persistent-hold]')].map(n=>n.dataset.persistentHold)"))
    b.close()
