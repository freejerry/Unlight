"""Quest duel differential fuzzer.

Each player (fz0000..) owns one UNSOLVE quest inventory added by the duel snapshot (mk_duel_db.py).
The driver starts that quest on the three stacks (Ruby, Rust, Ruby2), enters a row-0 land with a
monster, and then plays the duel: commands are picked from the Ruby side's view (phase, hand), with
some noise, and the same command goes to all three stacks. Duels are seeded (FZ_DUEL_SEED for Ruby
through seedduel.rb, UNLIGHT_DUEL_SEED for Rust).

The whole reply stream of each stack is compared at the end (timing can move a message across a step
boundary, so per-step slices are only used to locate the first difference).

usage: duelfuzz.py --players 0-20 --steps 120 --seed 1 --out DIR/duel.jsonl
"""
import re, argparse, json, os, random, sqlite3, sys, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply, encode_args, CMDS, SERVICE_TABLE, recv_index
from difffuzz import par, norm_fields, H, RUBY, RUST, RUBY2

SVC = 'quest'
RAID_INV = {}
QUIET = 1.15


def master_info(db):
    c = sqlite3.connect(db)
    q = {}
    for qid, a, b, cc in c.execute("select id, quest_land_id_0_0, quest_land_id_0_1, quest_land_id_0_2 from quests"):
        q[qid] = (a, b, cc)
    mon = dict(c.execute("select id, monstar_no from quest_lands"))
    inv = {}
    for name, iid, qid in c.execute("select p.name, i.id, i.quest_id from avatar_quest_inventories i join avatars a on a.id=i.avatar_id join players p on p.id=a.player_id where i.status=1 and p.name like 'fz%' order by i.id"):
        inv[name] = (iid, qid)   # the last UNSOLVE one = the one the snapshot added
    return q, mon, inv


class Stack:
    def __init__(self, base):
        self.base = base
        self.conn = None
        self.stream = []     # normalised messages, in order
        self.steps = []      # per-step slices

    def login(self, user, pw):
        uid, key, ac, alog = auth_login(H, self.base, user, pw)
        if uid is None:
            return False
        self.ac = ac
        self.conn, slog, ok = service_login(H, self.base, SVC, uid, key)
        return ok

    def send(self, name, args, quiet=QUIET, maxwait=8):
        c = self.conn
        if name.startswith('raw:'):
            c.send_raw(args)
        else:
            c.send_named(name, *args)
        fr = c.collect(quiet=quiet, maxwait=maxwait)
        msgs = [norm_fields(*decode_reply(SVC, m[0], m[1])) for m in fr]
        msgs = [m for m in msgs if m[0] != 'sc_keep_alive']   # periodic, timing only
        self.stream += msgs
        self.steps.append(msgs)
        return msgs

    def close(self):
        for x in (self.conn, getattr(self, 'ac', None)):
            if x:
                x.close()


class View:
    """What the Ruby client knows: phase, hand ids, attack flag."""
    def __init__(self):
        self.phase = 'start'
        self.hand = []
        self.seen = set()
        self.attack = None
        self.finished = False
        self.reward = False
        self.dist = 2
        self.turn = 0
        self.tried = set()

    def feed(self, msgs):
        for name, f in msgs:
            d = dict(f)
            if name == 'sc_duel_start_turn_phase':
                self.turn = d.get('turn_count', 0) or 0
            if name in ('sc_entrant_move_action', 'sc_duel_determine_move_phase') and isinstance(d.get('dist'), int):
                self.dist = d['dist']
            elif name == 'sc_three_to_three_duel_start' and isinstance(d.get('distance'), int):
                self.dist = d['distance']
            if name in ('sc_duel_refill_phase', 'sc_duel_refill_event_phase', 'sc_entrant_special_event_card_dealed_event', 'sc_actioncard_chance_event', 'sc_entrant_special_dealed_event', 'sc_entrant_grave_dealed_event', 'sc_entrant_steal_dealed_event', 'sc_entrant_dealed_event'):
                if name.startswith('sc_entrant') or name.startswith('sc_actioncard'):
                    if not d.get('player'):
                        continue
                ids = [int(x) for x in str(d.get('list', '')).split(',') if x.strip().lstrip('-').isdigit()]
                self.hand += ids
                self.seen.update(ids)
            elif name in ('sc_entrant_move_card_add_action', 'sc_entrant_battle_card_add_action') and d.get('player'):
                if d.get('id') in self.hand:
                    self.hand.remove(d['id'])
            elif name in ('sc_entrant_move_card_remove_action', 'sc_entrant_battle_card_remove_action') and d.get('player'):
                self.hand.append(d.get('id'))
            elif name in ('sc_entrant_use_action_card_event', 'sc_entrant_discard_event') and d.get('player'):
                cid = d.get('used_card_id', d.get('discard_id'))
                if cid in self.hand:
                    self.hand.remove(cid)
            elif name == 'sc_duel_move_card_drop_phase_start':
                self.phase = 'move'
                self.tried = set()
            elif name == 'sc_duel_attack_card_drop_phase_start':
                self.phase, self.attack = 'battle', bool(d.get('attack'))
                if not self.attack and os.environ.get('FZ_WAIT_FOE'):
                    self.phase = 'wait'  # the CPU attacks first; our defence phase starts after it
                self.tried = set()
            elif name == 'sc_duel_deffence_card_drop_phase_start':
                self.phase, self.attack = 'battle', not bool(d.get('deffence'))
                self.tried = set()
            elif name in ('sc_duel_chara_change_phase_start', 'sc_duel_dead_chara_change_phase_start'):
                self.phase = 'change'
                self.chg_n = 0
            elif name in ('sc_three_to_three_duel_finish', 'sc_one_to_one_duel_finish'):
                self.phase = 'finish'
            elif name in ('sc_reward_candidate_cards_list', 'sc_bottom_dice_num', 'sc_high_low_result'):
                self.phase, self.reward = 'reward', True
            elif name in ('sc_reward_final_result', 'sc_quest_finish'):
                self.finished = True


CARD_TYPES = {}


def card_types(cid):
    """(u_type, b_type) of an action card: 1 sword, 2 arrow, 3 defence, 4 move, 5 special."""
    if not CARD_TYPES:
        db = sqlite3.connect(os.environ.get('FZ_CARD_DB', '/tmp/fz/master.db'))
        CARD_TYPES.update({r[0]: (r[1], r[2]) for r in db.execute('select id, u_type, b_type from action_cards')})
    return CARD_TYPES.get(cid, (0, 0))


def greedy(v):
    """FZ_GREEDY: play to hit (raid boss kill). Attack with every card whose face fits the distance,
    defend with every defence face, never move."""
    if v.phase == 'battle':
        want = (1 if v.dist == 1 else 2) if v.attack else 3
        for c in v.hand:
            u, b = card_types(c)
            if want in (u, b) and c not in v.tried:
                v.tried.add(c)
                return ('cs_attack_card_add' if v.attack else 'cs_deffence_card_add'), [c, 0, u == want]
        if os.environ.get('FZ_LOGIC'):
            if 'done' in v.tried:
                return 'cs_keep_alive', []
            v.tried.add('done')
        return ('cs_attack_done' if v.attack else 'cs_deffence_done'), ['', '']
    if v.phase == 'move':
        if os.environ.get('FZ_LOGIC'):   # a client sends each once per move phase, then waits
            if 'init' not in v.tried:
                return 'cs_init_done', ['', '']
            if 'move' not in v.tried:
                v.tried.add('move')
                return 'cs_move_done', [0, '', '']
            return 'cs_keep_alive', []
        return ('cs_init_done', ['', '']) if not v.tried else ('cs_move_done', [0, '', ''])
    return None


TYPE_LETTER = {'S': 1, 'A': 2, 'D': 3, 'M': 4, 'E': 5}
DIST_LETTER = {'S': 1, 'M': 2, 'L': 3}


def feat_reqs(db, avatar_name):
    """[(distances, [type letters])] for every feat of the avatar's current deck (FZ_FEATS mode)."""
    aid, cd = db.execute('select id, current_deck from avatars where name=?', (avatar_name,)).fetchone()
    deck = [r[0] for r in db.execute('select id from chara_card_decks where avatar_id=? order by id', (aid,))][cd]
    q = db.execute("""select f.condition, f.feat_no from card_inventories ci join feat_inventories fi on fi.chara_card_id=ci.chara_card_id
        join feats f on f.id=fi.feat_id where ci.chara_card_deck_id=?""" + (' and ci.position=0' if os.environ.get('FZ_FEAT_POS0') else ''), (deck,)).fetchall()
    out = []
    for (cond, fno) in q:
        if ':' not in cond:
            continue
        dist, cards = cond.split(':', 1)
        ds = {DIST_LETTER[c] for c in dist if c in DIST_LETTER}
        letters = []
        for tok in cards.split(','):
            tok = tok.strip()
            alts = [c for c in tok if c in 'SADMEW']
            if tok.startswith('['):
                letters.append(alts[0] if alts else 'W')
            elif alts:
                letters += alts[:1] * (2 if '*' in tok else 1)
        out.append((ds, letters, cards, fno))
    return out


def feat_greedy(v):
    """FZ_FEATS: in each drop phase add one card face for every type letter the deck's feats need at
    the current distance (master values are all 9, see mk_feat_master), then finish the phase."""
    if v.phase not in ('battle', 'move'):
        return None
    need = []
    for ds, letters, *_ in v.feat_req:
        if v.dist not in ds:
            continue
        L = set(letters)
        if v.phase == 'move':
            ok = L <= {'M'}
        elif v.attack:
            ok = bool(L & {'S', 'A'}) or (L <= {'E', 'W'})
        else:
            ok = 'D' in L or (L <= {'E', 'W'})
        if ok:
            need += letters
    for want in need:
        for c in v.hand:
            if c in v.tried:
                continue
            u, b = card_types(c)
            if want == 'W' or TYPE_LETTER.get(want) in (u, b):
                v.tried.add(c)
                up = want == 'W' or u == TYPE_LETTER.get(want)
                if v.phase == 'move':
                    return 'cs_move_card_add', [c, 0, up]
                return ('cs_attack_card_add' if v.attack else 'cs_deffence_card_add'), [c, 0, up]
    if v.phase == 'move':
        return feat_greedy_move(v)
    return ('cs_attack_done' if v.attack else 'cs_deffence_done'), ['', '']


def feat_greedy_move(v):
    if True:
        # steer towards a distance that cycles 1, 2, 3 by turn, so feats of every range get a chance
        target = 1 + v.turn % 3
        wd = sorted({d for ds, _, _, fno in getattr(v, 'feat_req', []) if fno in FEAT_WANT for d in ds})
        if wd:  # steer to the distances the still-unseen feats need
            target = wd[v.turn % len(wd)]
        if 'dir' not in v.tried:
            v.tried.add('dir')
            return 'cs_set_direction', [-1 if v.dist > target else (1 if v.dist < target else 0)]
        moved = sum(x[1] for x in v.tried if isinstance(x, tuple) and x[0] == 'mv')
        left = len([c for c in v.hand if isinstance(c, int) and c and c not in v.tried])
        if v.dist != target and moved < abs(v.dist - target) and left > 3:  # move points enough to reach the target
            for c in v.hand:
                if c in v.tried or not isinstance(c, int):
                    continue
                (ut, uv), (bt, bv) = card_faces(c)
                if 4 in (ut, bt):
                    up = ut == 4
                    v.tried.update((c, ('mv', max(1, uv if up else bv))))
                    return 'cs_move_card_add', [c, 0, up]
        if 'init' not in v.tried:
            v.tried.add('init')
            return 'cs_init_done', ['', '']
        return 'cs_move_done', [0, '', '']



CARD_VALUES = {}


def card_faces(cid):
    """((u_type, u_value), (b_type, b_value)) of an action card."""
    if not CARD_VALUES:
        db = sqlite3.connect(os.environ.get('FZ_CARD_DB', '/tmp/fz/master.db'))
        CARD_VALUES.update({r[0]: ((r[1], r[2]), (r[3], r[4])) for r in db.execute('select id, u_type, u_value, b_type, b_value from action_cards')})
    return CARD_VALUES.get(cid, ((0, 0), (0, 0)))


COND_RE = re.compile(r'(\[[SAEDM]+\]|[SAEDMW])([0-9])([+\-]?)(?:\*([0-9]))?')


def parse_cond(cards):
    """Feat card condition (model/feat.rb COND_CARD) -> [(types, value, mode, count)]: mode '+' total of the
    types >= value, '-' total <= value, '' a face of the type with exactly value (count times); W is any type."""
    out = []
    for m in re.finditer(r'W\*([1-9])', cards):  # W*N: at least N cards on the table (owner.table_count)
        out.append(({1, 2, 3, 4, 5}, int(m.group(1)), 'cnt', 1))
    cards = re.sub(r'W\*[1-9]', '', cards)
    for m in COND_RE.finditer(cards):
        t, n, mode, cnt = m.group(1), int(m.group(2)), m.group(3), int(m.group(4) or 1)
        if n == 0:
            continue
        types = {TYPE_LETTER[c] for c in t if c in TYPE_LETTER} or {1, 2, 3, 4, 5}
        out.append((types, n, mode, cnt))
    return out


def plan_feat(v, cond):
    """Pick (card, up) faces from the hand meeting every requirement of cond, or None. The greedy pass is
    tried over every order of the type requirements (a card one requirement takes may be the only fit of another)."""
    import itertools
    reqs = parse_cond(cond)
    base = [r for r in reqs if r[2] != 'cnt']
    cnt = [r for r in reqs if r[2] == 'cnt']
    for order in itertools.islice(itertools.permutations(base), 720):
        p = plan_feat_order(v, list(order) + cnt)
        if p:
            return p
    return None


def plan_feat_order(v, reqs):
    hand = [c for c in v.hand if isinstance(c, int)]
    used, picks = set(), []
    for types, n, mode, cnt in reqs:
        if mode == 'cnt':
            for c in hand:
                if len(picks) >= n:
                    break
                if c not in used:
                    used.add(c); picks.append((c, True))
            if len(picks) < n:
                return None
            continue
        if mode == '+' or mode == '-':
            total = 0
            faces = sorted(((val, c, up) for c in hand if c not in used
                            for up, (typ, val) in ((True, card_faces(c)[0]), (False, card_faces(c)[1])) if typ in types),
                           reverse=(mode == '+'))
            for val, c, up in faces:
                if c in used:
                    continue
                if mode == '-' and total + val > n:
                    continue
                used.add(c); picks.append((c, up)); total += val
                if mode == '+' and total >= n or mode == '-':
                    break
            if mode == '+' and total < n or mode == '-' and total == 0:
                return None
        else:
            for _ in range(cnt):
                hit = next(((c, up) for c in hand if c not in used
                            for up, (typ, val) in ((True, card_faces(c)[0]), (False, card_faces(c)[1]))
                            if typ in types and val == n), None)
                if not hit:
                    return None
                used.add(hit[0]); picks.append(hit)
    return picks


FEAT_WANT = {int(x) for x in open(os.environ['FZ_FEAT_WANT']) if x.strip()} if os.environ.get('FZ_FEAT_WANT') else set()
FEAT_PHASE = json.load(open(os.environ['FZ_FEAT_PHASE'])) if os.environ.get('FZ_FEAT_PHASE') else {}


def feat_plan(v):
    """FZ_FEATS=plan: in each drop phase choose one feat of the deck that fits the phase and distance
    (rotating by turn) whose condition the hand can meet exactly, drop those faces, then finish."""
    if v.phase not in ('battle', 'move'):
        return None
    key = (v.turn, v.phase, v.attack)
    if getattr(v, 'plan_key', None) != key:
        v.plan_key, v.plan = key, None
        v.had_plan, v.cycled = False, 0
        cands, cand_no = [], []
        for ds, letters, cond, fno in v.feat_req:
            if v.dist not in ds:
                continue
            L = set(letters)
            ph = FEAT_PHASE.get(str(fno))
            if ph:
                ok = ('move' if v.phase == 'move' else 'attack' if v.attack else 'defense') in ph
            elif v.phase == 'move':
                ok = L <= {'M'}
            elif v.attack:
                ok = bool(L & {'S', 'A'}) or (L <= {'E', 'W'})
            else:
                ok = 'D' in L or (L <= {'E', 'W'})
            if ok:
                cands.append(cond); cand_no.append(fno)
        if FEAT_WANT:
            want = [c for c, n in zip(cands, cand_no) if n in FEAT_WANT]
            cands = want or cands
        if os.environ.get('FZ_PLAN_LOG'):
            print('PLAN', v.turn, v.phase, v.attack, v.dist, cands, [(c, card_faces(c)) for c in v.hand if isinstance(c, int)], file=sys.stderr, flush=True)
        if cands:
            k = v.turn % len(cands)
            for cond in cands[k:] + cands[:k]:
                p = plan_feat(v, cond)
                if p:
                    v.plan = list(p); v.had_plan = True
                    break
    if v.plan:
        c, up = v.plan.pop(0)
        v.tried.add(c)
        if v.phase == 'move':
            return 'cs_move_card_add', [c, 0, up]
        return ('cs_attack_card_add' if v.attack else 'cs_deffence_card_add'), [c, 0, up]
    v.plan = []
    if v.phase == 'move':
        return feat_greedy_move(v)
    if os.environ.get('FZ_CYCLE') and not v.had_plan and v.cycled < int(os.environ['FZ_CYCLE']):
        # nothing fits: play a couple of cards anyway so the hand refills with new ones next turn
        rest = [c for c in v.hand if isinstance(c, int) and c and c not in v.tried]
        if len(rest) > 4:  # keep enough for the other battle of the turn
            c = rest[0]; v.tried.add(c); v.cycled += 1
            return ('cs_attack_card_add' if v.attack else 'cs_deffence_card_add'), [c, 0, True]
    return ('cs_attack_done' if v.attack else 'cs_deffence_done'), ['', '']

def pick(rng, v, noise):
    """Next command (name, args) from the client's view."""
    if v.phase == 'wait':
        return 'cs_keep_alive', []
    if getattr(v, 'feat_req', None) and rng.random() > noise:
        g = feat_plan(v) if os.environ.get('FZ_FEAT_PLAN') else feat_greedy(v)
        if g:
            return g
    if getattr(v, 'items', None) and v.phase in ('move', 'battle') and rng.random() < 0.08:
        return 'cs_avatar_use_item', ([v.items.pop(), 0] if SVC == 'quest' else [v.items.pop()])
    if os.environ.get('FZ_GREEDY') and rng.random() > noise:
        g = greedy(v)
        if g:
            if g[0] in ('cs_init_done',):
                v.tried.add('init')
            return g
    hand = v.hand or list(v.seen) or [1]
    card = lambda: rng.choice(hand) if rng.random() > 0.08 else rng.choice([0, -1, 999999, rng.choice(list(v.seen) or [1])])
    idx = lambda: rng.choice([0, 0, 1, 2, 3, 5]) if rng.random() > 0.05 else rng.choice([-1, 127, 255])
    if os.environ.get('FZ_LOGIC'):   # only what a client sends: cards in hand, small indexes, no stray commands
        card = lambda: rng.choice(hand)
        idx = lambda: rng.choice([0, 0, 1, 2])
    tf = lambda: rng.random() < 0.5
    if rng.random() < noise and not os.environ.get('FZ_LOGIC'):
        name = rng.choice([x['name'] for x in CMDS[SERVICE_TABLE[SVC]]['recv'][19 if SVC == 'quest' else 6:]] + (['cs_quest_abort', 'cs_avatar_use_item'] if SVC == 'quest' else ['cs_avatar_use_item', 'cs_request_notice', 'cs_give_up_profound']))
        args = []
        for fname, typ, size in next(x for x in CMDS[SERVICE_TABLE[SVC]]['recv'] if x['name'] == name)['args']:
            if typ == 'int':
                args.append(card() if fname in ('card', 'id', 'inv_id') else rng.choice([0, 1, 2, -1]))
            elif typ == 'char':
                args.append(idx())
            elif typ == 'Boolean':
                args.append(tf())
            else:
                args.append(rng.choice(['', '0', '1,2']))
        return name, args
    p = v.phase
    if p == 'start':
        return 'cs_start_ok', []
    if p == 'move':
        r = rng.random()
        if r < 0.35:
            return 'cs_move_card_add', [card(), idx(), tf()]
        if r < 0.42:
            return 'cs_move_card_remove', [card(), idx()]
        if r < 0.5:
            return 'cs_card_rotate', [card(), rng.choice([0, 1, 2]), idx(), tf()]
        if r < 0.58:
            return 'cs_set_direction', [rng.choice([0, 1, 2, 3])]
        if r < 0.80:
            return 'cs_init_done', ['', '']
        return 'cs_move_done', [rng.choice([0, 1, 2, 3, 1, 2]), '', '']
    if p == 'battle':
        r = rng.random()
        att = v.attack if rng.random() < 0.9 else not v.attack
        add, rem, done = (('cs_attack_card_add', 'cs_attack_card_remove', 'cs_attack_done') if att else
                          ('cs_deffence_card_add', 'cs_deffence_card_remove', 'cs_deffence_done'))
        if r < 0.4:
            return add, [card(), idx(), tf()]
        if r < 0.5:
            return rem, [card(), idx()]
        if r < 0.58:
            return 'cs_card_rotate', [card(), rng.choice([0, 1, 2]), idx(), tf()]
        return done, ['', '']
    if p == 'change':
        if os.environ.get('FZ_CHANGE_SEQ'):   # FZ_CHANGE_SEQ=3,1: these indexes in order in every change phase
            seq = [int(x) for x in os.environ['FZ_CHANGE_SEQ'].split(',')]
            n = getattr(v, 'chg_n', 0); v.chg_n = n + 1
            return 'cs_chara_change', [seq[n % len(seq)]]
        if os.environ.get('FZ_LOGIC'):
            return 'cs_chara_change', [rng.choice([0, 1, 2])]
        return 'cs_chara_change', [rng.choice([0, 1, 2, 0, 1, 3])]
    if p in ('finish', 'reward'):
        return rng.choice(['cs_result_up', 'cs_result_down', 'cs_result_cancel', 'cs_retry_reward', 'cs_result_up']), []
    return 'cs_start_ok', []


def first_diff(a, b):
    for i, (x, y) in enumerate(zip(a, b)):
        if x != y:
            return i
    return min(len(a), len(b)) if len(a) != len(b) else -1


def turns(stream):
    """Split at each turn start; each turn as a sorted multiset (AI/client interleaving is timing)."""
    out, cur = [], []
    for m in stream:
        if m[0] == 'sc_duel_start_turn_phase':
            out.append(sorted(json.dumps(x, ensure_ascii=False) for x in cur)); cur = []
        cur.append(m)
    out.append(sorted(json.dumps(x, ensure_ascii=False) for x in cur))
    return out


def turn_diff(a, b, a2):
    ta, tb, t2 = turns(a), turns(b), turns(a2)
    for i in range(max(len(ta), len(tb))):
        x = ta[i] if i < len(ta) else None
        y = tb[i] if i < len(tb) else None
        z = t2[i] if i < len(t2) else None
        if x != z:
            return -1, i      # originals disagree from here on
        if x != y:
            return i, -1
    return -1, -1


def run_player(user, steps, seed, q, mon, inv, out, noise):
    rng = random.Random(seed)
    if SVC == 'raid':
        if user not in RAID_INV:
            return None
        inv.setdefault(user, (RAID_INV[user], 0))
    if user not in inv:
        return None
    iid, qid = inv[user]
    lands = q.get(qid, (0, 0, 0))
    pos = [i for i, l in enumerate(lands) if l and mon.get(l, 0) > 0] or [0]
    st = [Stack(RUBY), Stack(RUST), Stack(RUBY2)]
    oks = par(*[lambda s=s: s.login(user, 'pw' + user) for s in st])
    if not (oks[0] is True and oks[2] is True):
        raise SystemExit('original login failed at %s: %s' % (user, oks))
    if oks[1] is not True:
        out.write(json.dumps(dict(user=user, kind='login_fail', ok=oks)) + '\n')
        [s.close() for s in st]
        return 1
    cmds = []
    def do(name, args):
        cmds.append([name, args])
        par(*[lambda s=s: s.send(name, args) for s in st])
    if SVC == 'raid':
        do('cs_boss_duel_start', [RAID_INV[user], rng.choice([5, 10, 15]), 1])
    else:
        do('cs_quest_start', [iid, 1])
        do('cs_quest_next_land', [iid, 1, rng.choice(pos)])
    v = View()
    if os.environ.get('FZ_USE_ITEMS'):  # FZ_USE_ITEMS=DB: now and then use one of the player's unused items mid-duel
        # kind 4 (profound finders) draw from Kernel#rand, which the original shares with the seeded duel dice
        idb = sqlite3.connect(os.environ['FZ_USE_ITEMS'])
        v.items = [r[0] for r in idb.execute("select i.id from item_inventories i join avatars a on a.id=i.avatar_id join players p on p.id=a.player_id join avatar_items ai on ai.id=i.avatar_item_id where p.name=? and i.state=0 and ai.kind<>4 order by i.id", (user,))]
        random.Random(seed).shuffle(v.items)
    if os.environ.get('FZ_FEATS'):  # feat-driven play against the CPU too (mk_lowhp_db.py snapshots)
        v.feat_req = feat_reqs(sqlite3.connect(os.environ['FZ_FEATS']), 'av' + user[2:])
    v.feed(st[0].stream)
    # FZ_DROP: the connection closes at a random step (all three stacks at once); with FZ_DROP=relogin the
    # player logs in again a few steps later and plays on, else the run ends after the close
    drop_at = rng.randint(3, int(os.environ.get('FZ_DROP_MAX', 60))) if os.environ.get('FZ_DROP') else -1
    for k in range(steps):
        if v.finished:
            break
        if k == drop_at and os.environ.get('FZ_DROP') == 'term':
            # FZ_DROP=term: every server of the three stacks gets SIGTERM at this step (termall.sh)
            import subprocess
            subprocess.run(['/tmp/fz/work/termall.sh'])
            cmds.append(['X:term', []])
            break
        if k == drop_at and os.environ.get('FZ_DROP') in ('nego', 'login', 'logout'):
            # FZ_DROP=nego/login/logout: a negotiation (uid 0, another player's id, or a huge id), a login with a
            # wrong sign, or a logout arrives mid-duel on the duel connection; then the duel goes on
            mode = os.environ['FZ_DROP']
            if mode == 'nego':
                do('negotiation', [rng.choice([0, 3, 99999, 2**31 - 1])])
            elif mode == 'login':
                do('login', ['ok', 'badsign'])
            else:
                do('logout', [])
            cmds.append(['X:' + mode, []])
            continue
        if k == drop_at:
            par(*[lambda s=s: s.conn.close() for s in st])
            cmds.append(['X:drop', []])
            for s in st:
                s.stream.append(['DROP', []]); s.steps.append([['DROP', []]])
            time.sleep(float(os.environ.get('FZ_DROP_WAIT', 3)))
            if os.environ.get('FZ_DROP') != 'relogin':
                break
            oks = par(*[lambda s=s: s.login(user, 'pw' + user) for s in st])
            cmds.append(['X:relogin', [str(oks)]])
            n0 = len(st[0].stream)
            par(*[lambda s=s: s.send('cs_keep_alive', [], quiet=2.0) for s in st])
            if SVC == 'raid':
                do('cs_boss_duel_start', [RAID_INV[user], rng.choice([5, 10, 15]), 1])
            else:
                do('cs_quest_start', [iid, 1])
                do('cs_quest_next_land', [iid, 1, rng.choice(pos)])
            v = View()
            if os.environ.get('FZ_FEATS'):
                v.feat_req = feat_reqs(sqlite3.connect(os.environ['FZ_FEATS']), 'av' + user[2:])
            v.feed(st[0].stream[n0:])
            continue
        name, args = pick(rng, v, noise)
        do(name, args)
        v.feed(st[0].steps[-1])
    if SVC == 'quest' and os.environ.get('FZ_QDELETE'):
        # FZ_QDELETE: walk on through the map, then delete the quest (clear count, week records, D-cded7a1 path)
        for p in range(len(lands)):
            do('cs_quest_next_land', [iid, 1, p])
        do('cs_quest_delete', [iid])
    # drain: let timers finish anything pending
    par(*[lambda s=s: s.send('cs_keep_alive', [], quiet=2.0) for s in st])
    a, b, a2 = (s.stream for s in st)
    rec = dict(user=user, seed=seed, quest=qid, inv=iid, ncmd=len(cmds), nmsg=[len(a), len(b), len(a2)],
               phase=v.phase, finished=v.finished)
    ndi = first_diff(a, a2)
    di = first_diff(a, b)
    rec['nd_at'] = ndi
    rec['turn_diff'], rec['turn_nd'] = turn_diff(a, b, a2)
    rec['diff_at'] = di
    if di >= 0 and (ndi < 0 or di < ndi):
        # locate the step
        n = 0
        for si, sl in enumerate(st[0].steps):
            if n + len(sl) > di:
                break
            n += len(sl)
        rec.update(kind='DIFF', step=si, cmds=cmds[max(0, si - 6):si + 2],
                   ruby=a[max(0, di - 3):di + 6], rust=b[max(0, di - 3):di + 6])
    elif rec['turn_diff'] >= 0:
        rec['kind'] = 'TURN_DIFF'
    else:
        rec['kind'] = 'same' if di < 0 else 'nd'
    out.write(json.dumps(rec, ensure_ascii=False, default=str) + '\n')
    out.flush()
    # full streams for later reading
    with open(out.name.replace('.jsonl', '.streams.jsonl'), 'a') as f:
        f.write(json.dumps(dict(user=user, cmds=cmds, ruby=a, rust=b, ruby2=a2), ensure_ascii=False, default=str) + '\n')
    [s.close() for s in st]
    return rec['kind']


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--players', default='0-9')
    ap.add_argument('--steps', type=int, default=120)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--noise', type=float, default=0.08)
    ap.add_argument('--db', default='/tmp/fz/duel.db')
    ap.add_argument('--out', default='/tmp/fz/duel.jsonl')
    ap.add_argument('--mode', default='quest')
    o = ap.parse_args()
    global SVC
    if o.mode == 'raid':
        SVC = 'raid'
        c = sqlite3.connect(o.db)
        RAID_INV.update({n: i for n, i in c.execute("select p.name, pi.id from profound_inventories pi join avatars a on a.id=pi.avatar_id join players p on p.id=a.player_id")})
    q, mon, inv = master_info(o.db)
    lo, hi = map(int, o.players.split('-'))
    with open(o.out, 'a') as out:
        for i in range(lo, hi + 1):
            user = 'fz%04d' % i
            t = time.time()
            r = run_player(user, o.steps, o.seed * 100000 + i, q, mon, inv, out, o.noise)
            print(user, r, '%.0fs' % (time.time() - t), flush=True)


if __name__ == '__main__':
    main()
