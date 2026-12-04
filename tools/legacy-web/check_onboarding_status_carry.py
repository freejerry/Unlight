#!/usr/bin/env python3
"""Check that the Battle chapter's status loop keeps its own clock across a wait (stop 944 -> 967).

Usage: check_onboarding_status_carry.py PORT WAIT_SECONDS. Prints the loop cell matched in the status box during
the following motion and at stop 967; every match must be exact, and the stop cell moves with the wait.
"""
import sys, json, io, time
from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright
D='/home/user/unlight/source-login/onboarding-tutorial-art/'
m=json.load(open(D+'chapter-3.json'))
stops={s['stopFrame']:s for s in m['segments']}
base=next(l for l in stops[920]['holdLayers'] if l['file'].startswith('chapter-3-layer-status'))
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
    page.evaluate("document.querySelector('#onboarding-tutorial-attack').click()")
    waitstop(920); page.wait_for_timeout(300)
    page.evaluate("document.querySelector('#onboarding-tutorial-continue').click()")
    waitstop(944)
    page.wait_for_timeout(int(wait*1000))
    print('mask', page.evaluate("document.querySelector('.onboarding-tutorial-movie').style.mask"))
    page.evaluate("document.querySelector('#onboarding-tutorial-action-944').click()")
    res=[]
    for i in range(14):
        page.wait_for_timeout(70)
        res.append(match(page.screenshot(clip={'x':X,'y':Y,'width':W,'height':H})))
    waitstop(967)
    page.wait_for_timeout(200)
    res.append(('stop', match(page.screenshot(clip={'x':X,'y':Y,'width':W,'height':H}))))
    assert all(row[1][0] == 0 if row[0] == 'stop' else row[0] == 0 for row in res), res
    print(wait, res)
    print('holds', page.evaluate("[...document.querySelectorAll('[data-persistent-hold]')].map(n=>n.dataset.persistentHold)"))
    b.close()
