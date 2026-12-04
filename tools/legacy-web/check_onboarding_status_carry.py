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
      new MutationObserver(() => { if ([...document.querySelectorAll('[data-persistent-overlay]')].some(n => !n.hidden))
        overlayFrames.add(Math.round((performance.now() - clicked) * 24 / 1000)); })
        .observe(v, { attributes: true, subtree: true, childList: true }); }""")
    page.evaluate(f"window.clicked = performance.now(); (document.querySelector('#onboarding-tutorial-action-{STOP}') || document.querySelector('#onboarding-tutorial-continue')).click()")
    res=[]
    for i in range(14):
        page.wait_for_timeout(70)
        res.append(match(page.screenshot(clip={'x':X,'y':Y,'width':W,'height':H})))
    waitstop(NEXT)
    page.wait_for_timeout(200)
    res.append(('stop', match(page.screenshot(clip={'x':X,'y':Y,'width':W,'height':H}))))
    print('overlay shown, frames after STOP', sorted(page.evaluate('[...overlayFrames]')))
    # A pixel or two may differ where other artwork meets the box edge (stop 1646); a wrong cell is hundreds off.
    assert all(row[1][0] <= 2 if row[0] == 'stop' else row[0] <= 2 for row in res), res
    print(wait, res)
    print('holds', page.evaluate("[...document.querySelectorAll('[data-persistent-hold]')].map(n=>n.dataset.persistentHold)"))
    b.close()
