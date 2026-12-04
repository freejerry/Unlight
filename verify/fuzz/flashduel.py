"""flashduel.py STACK OUT [SECONDS] [SEED]: the original Flash client (Ruffle, via serve_fz.py) as the guest of a
Match duel against a scripted host on one stack. STACK is ruby (base 16000, gateway 4441) or rust (17000, 4442).
The host fz0140 (Python, duelfuzz.View/pick, seeded) creates a 3vs3 room; the Flash guest fz0141 logs in, enters
the channel and joins it, then presses OK in every lit phase (hand cards cannot be dropped under Ruffle).
Saves the host's decoded Match/Game streams to OUT/host.json and stage shots OUT/flash-NNN.png; the Flash side's
traffic is in the gateway relay log (decode with flashdec.py)."""
import sys, io, json, time, random, os
os.environ['FZ_GREEDY'] = '1'
sys.path.insert(0, '/tmp/fz/work')
from PIL import Image
from playwright.sync_api import sync_playwright
from fuzzlib import decode_reply
from difffuzz import norm_fields
import duelfuzz
from duelfuzz import View, pick
duelfuzz.SVC = "game"
from pvpfuzz import Side, nm

stack, out = sys.argv[1], sys.argv[2]
secs = int(sys.argv[3]) if len(sys.argv) > 3 else 600
seed = int(sys.argv[4]) if len(sys.argv) > 4 else 7
base, port = {'ruby': (16000, 4441), 'rust': (17000, 4442)}[stack]
os.makedirs(out, exist_ok=True)
SX, SY = 60, 40
A = Side(base, 'fz0140')
assert A.login() is True, 'host login'
log = []
def note(*a):
    s = '%.1f %s' % (time.time(), ' '.join(map(str, a))); print(stack, s, flush=True); log.append(s)

def mcollect(q=0.8):
    fr = A.m.collect(quiet=q, maxwait=3)
    A.match_stream += [norm_fields(*decode_reply('match', x[0], x[1])) for x in fr]
    return [decode_reply('match', x[0], x[1]) for x in fr]

def gcollect(q=1.0):
    fr = A.g.collect(quiet=q, maxwait=6)
    new = nm('game', fr); A.stream += new
    return new

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/opt/pw-browsers/chromium',
                           args=['--autoplay-policy=no-user-gesture-required', '--use-gl=angle', '--use-angle=swiftshader'],
                           ignore_default_args=['--enable-unsafe-swiftshader', '--mute-audio'])
    p = b.new_context(viewport={'width': 900, 'height': 760}, service_workers='block').new_page()
    def at(x, y, w=500):
        p.mouse.click(SX + x, SY + y); p.wait_for_timeout(w)
    def press(x, y):
        p.mouse.move(SX + x, SY + y, steps=2); p.wait_for_timeout(400)
        p.mouse.down(); p.wait_for_timeout(500); p.mouse.up(); p.wait_for_timeout(700)
    shot = [0]
    def snap(tag=''):
        shot[0] += 1; p.screenshot(path='%s/flash-%03d%s.png' % (out, shot[0], tag))
    p.goto('http://127.0.0.1:%d/' % port); p.get_by_role('button', name='開始遊戲').click()
    p.wait_for_timeout(25000)
    m = p.locator('ruffle-player #hardware-acceleration-modal:not(.hidden)')
    if m.is_visible(): m.locator('.close-modal').click()
    u = 'fz0141'
    at(632, 88); p.keyboard.type(u, delay=60); at(632, 121); p.keyboard.type('pw' + u, delay=60)
    at(614, 154, 35000); [(press(380, 540), p.wait_for_timeout(2500)) for _ in range(8)]; snap('-lobby')
    at(272, 250, 20000); at(95, 78, 15000); snap('-channel')
    A.m.send_named('cs_create_room', 'fz', 0, int(os.environ.get('FZ_RULE', '1')), 0, 0)
    msgs = mcollect()
    rid = [dict(f).get('id') for n, f in msgs if n == 'sc_create_room_id']
    note('room', rid, [n for n, f in msgs])
    p.wait_for_timeout(4000); snap('-rooms')
    at(185, 68, 1500); at(440, 294, 3000); snap('-joined')
    note('match after join', [n for n, f in mcollect(1.5)])
    A.g.send_named('cs_match_start', rid[0])
    gcollect(2.0)
    v = View(); v.feed(A.stream)
    rng = random.Random(seed)
    sent_at = [-1]; last = [None]; t0 = time.time(); last_shot = 0; acted = 0; last_ka = time.time(); cmds = []
    while time.time() - t0 < secs and not v.finished:
        now = time.time()
        if now - last_ka > 30:
            last_ka = now
            A.m.send(A.m.ka_id); A.g.send(A.g.ka_id)
        if now - last_shot > 5:
            last_shot = now; snap()
        img = Image.open(io.BytesIO(p.screenshot(clip={'x': SX, 'y': SY + 60, 'width': 780, 'height': 12}))).convert('RGB')
        lit = [x for x in (290, 410, 560) if max(img.getpixel((x, 6))) - min(img.getpixel((x, 6))) > 80]
        if lit and now - acted > 6:
            acted = now; press(566, 600); p.mouse.move(SX + 620, SY + 300)
        n0 = len(A.stream)
        # Lockstep: the host sends only after the server answered its last command (the stream grew), and its
        # choice depends on the view alone (greedy play; other phases from an RNG keyed by turn/phase/count).
        if n0 != sent_at[0]:
            sent_at[0] = n0
            key = (v.turn, v.phase, len(v.hand), sorted(v.hand))
            name, args = pick(random.Random(str(key) + str(seed)), v, 0.0)
            if name not in ('cs_quest_abort',) and (key, name, args) != last[0]:
                last[0] = (key, name, args)
                cmds.append([round(now - t0, 1), name, args])
                A.g.send_named(name, *args)
        gcollect(0.6)
        v.feed(A.stream[n0:])
    gcollect(3.0); mcollect(1.0)
    p.wait_for_timeout(8000); snap('-end')
    note('finished', v.finished, 'phase', v.phase, 'cmds', len(cmds))
    json.dump(dict(match=A.match_stream, game=A.stream, cmds=cmds, log=log), open(out + '/host.json', 'w'), ensure_ascii=False, default=str)
    b.close()
A.close()
