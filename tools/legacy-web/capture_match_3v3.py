#!/usr/bin/env python3
"""Drive two fixed-stage clients into an original Ruby 3vs3 Match and record the Game wire.

Each account is registered through /source-login/, seeded with a three-character current deck by
tools/legacy-server/match-3v3-fixture.rb, and logged in. The host creates a 3vs3 room and the guest joins.
WebSocket frames are saved per actor so the Game bodies can become replay fixtures.
"""
import argparse
import json
import os
import subprocess
import time
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import TimeoutError as PlaywrightTimeout, expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
ENTRY = "/source-login/?lang=zh"
TIMEOUT = 20000
DIGITS = str.maketrans("0123456789abcdef", "零一二三四五六七八九甲乙丙丁戊己")


def register(page, origin, name, password):
    assert page.goto(origin + ENTRY, wait_until="domcontentloaded").ok
    stage = page.locator("#stage")
    expect(stage).to_have_attribute("data-entry", "ready", timeout=TIMEOUT)
    page.locator("#account-mode").click()
    page.locator("#username").fill(name)
    page.locator("#email").fill("test@example.invalid")
    page.locator("#password").fill(password)
    page.locator("#confirm-password").fill(password)
    page.locator("#login-submit").click()
    notice = page.locator("#login-alert")
    expect(notice).to_have_attribute("data-kind", "registration-success", timeout=TIMEOUT)
    # Leave before the onboarding continues so the fixture can create the avatar.
    page.goto("about:blank")


def seed(server, name, avatar_name, roster, weapons="", events=""):
    result = subprocess.run(
        ["ruby", str(ROOT / "tools/legacy-server/match-3v3-fixture.rb"),
         str(ROOT / "tools/legacy-server/isolated_server.rb"), name, avatar_name, ",".join(map(str, roster)),
         *([weapons or "0", events] if events else [weapons] if weapons else [])],
        cwd=server, env={**os.environ, "UNLIGHT_LEGACY_STAGE": str(server), "TZ": "UTC"},
        check=True, timeout=60, capture_output=True, text=True)
    return result.stdout.strip()


def login(page, origin, name, password):
    assert page.goto(origin + ENTRY, wait_until="domcontentloaded").ok
    stage = page.locator("#stage")
    expect(stage).to_have_attribute("data-entry", "ready", timeout=TIMEOUT)
    page.locator("#username").fill(name)
    page.locator("#password").fill(password)
    page.locator("#login-submit").click()
    return stage


def close_news(page):
    news = page.locator("#lobby-news")
    expect(news).to_have_attribute("data-state", "ready", timeout=TIMEOUT)
    expect(page.locator("#lobby-news-close")).to_be_focused(timeout=TIMEOUT)
    page.locator("#lobby-news-close").click()
    expect(news).to_be_hidden()
    page.wait_for_timeout(1500)
    expect(news).to_be_hidden()


def open_match(pages, out):
    for role, page in pages.items():
        page.locator("#lobby-match-open").click()
        view = page.locator("#lobby-match")
        expect(view).to_have_attribute("data-phase", "channels", timeout=TIMEOUT)
        page.locator("#lobby-match-channel-1").click()
        expect(view).to_have_attribute("data-phase", "rooms", timeout=TIMEOUT)
        page.screenshot(path=str(out / f"{role}-rooms.png"))


WIRE_TAP = """
  import { encodeCommand as encode, applySessionKey as apply } from './wire.js?qa-original';
  export * from './wire.js?qa-original';
  const ids = new WeakMap();
  let next = 0;
  const id = key => { if (!key) return 0; if (!ids.has(key)) ids.set(key, ++next); return ids.get(key); };
  const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  globalThis.__wire = [];
  export function encodeCommand(command, fields = [], key = null) {
    const plain = encode(command, fields, null);
    globalThis.__wire.push({ peer: id(key), dir: 'CS', at: performance.now(), data: hex(plain.subarray(2, plain.length - 1)) });
    return encode(command, fields, key);
  }
  export function applySessionKey(bytes, key) {
    apply(bytes, key);
    globalThis.__wire.push({ peer: id(key), dir: 'SC', at: performance.now(), data: hex(bytes) });
  }
"""


def tap_wire(page, origin):
    page.route(origin + "/wire.js", lambda route: route.fulfill(content_type="text/javascript", body=WIRE_TAP))


def wait_move(page):
    done = page.locator('[data-move-command="done"]')
    expect(done).to_be_visible(timeout=90000)
    expect(done).to_be_enabled(timeout=TIMEOUT)
    return done


def play_voluntary_change(pages, out):
    host, guest = pages["host"], pages["guest"]
    for page in pages.values():
        wait_move(page)
    for role, page in pages.items():
        page.screenshot(path=str(out / f"{role}-turn1-move.png"))
    change = host.locator('[data-move-command="change"]')
    expect(change).to_be_enabled(timeout=TIMEOUT)
    change.click()
    expect(host.locator("#quest-map-battle")).to_have_attribute("data-move-direction", "change", timeout=TIMEOUT) \
        if host.locator("#quest-battle[data-move-direction]").count() else None
    host.wait_for_timeout(800)
    host.locator('[data-move-command="done"]').click()
    guest.locator('[data-move-command="done"]').click()
    chooser = host.locator("#quest-battle-character-change")
    expect(chooser).to_be_visible(timeout=60000)
    host.wait_for_timeout(1500)
    host.screenshot(path=str(out / "host-change-chooser.png"))
    guest.screenshot(path=str(out / "guest-change-waiting.png"))
    target = chooser.locator('button[data-slot="1"]')
    expect(target).to_be_enabled(timeout=TIMEOUT)
    target.click()
    host.wait_for_timeout(4000)
    for role, page in pages.items():
        page.screenshot(path=str(out / f"{role}-after-change.png"))


def play_plain_move(pages, out):
    for page in pages.values():
        wait_move(page)
    for role, page in pages.items():
        page.locator('[data-move-command="done"]').click()
    pages["host"].wait_for_timeout(8000)
    for role, page in pages.items():
        page.screenshot(path=str(out / f"{role}-after-move.png"))
    # ChatBase tabs: Chat hides the duel lines, Game and All show them again.
    host = pages["host"]
    battle = host.locator("#quest-map-battle")
    for tab in ("chat", "game", "all"):
        host.locator(f"#quest-battle-chat-tab-{tab}").click()
        expect(battle).to_have_attribute("data-chat-tab", tab, timeout=TIMEOUT)
        expect(host.locator("#quest-battle-game-log")).to_be_visible(visible=tab != "chat")
        host.screenshot(path=str(out / f"host-chat-tab-{tab}.png"))


def drop_all(page, limit=8, keep=()):
    battle = page.locator("#quest-map-battle")
    hand = battle.locator("#quest-battle-player-hand .quest-battle-hand-card")
    ignored = set()
    for _ in range(limit):
        cards = hand.evaluate_all("cards => cards.filter(c => ['action', 'event'].includes(c.dataset.kind)).map(c => c.dataset.cardId)")
        cards = [card for card in cards if card not in keep and card not in ignored]
        if not cards:
            return
        before = hand.count()
        hand.and_(battle.locator(f'[data-card-id="{cards[0]}"]')).locator(".quest-battle-card-primary").click(
            position={"x": 27, "y": 18})
        try:
            page.wait_for_function("([n]) => document.querySelectorAll('#quest-battle-player-hand .quest-battle-hand-card').length < n",
                                   arg=[before], timeout=5000)
        except PlaywrightTimeout:
            # Ruby answers nothing for an event card that this phase ignores (BATTLE_RULE_EVENT_CARD_NO, e.g. focus).
            if page.locator("#quest-map-battle").evaluate("battle => battle.querySelector('.quest-battle-status')?.value") == "無法確認攻防操作。":
                raise
            print("ignored card", cards[0], flush=True)
            ignored.add(cards[0])


def play_until_defeated_change(pages, out):
    """Attacker drops every action card, defender passes, until a 3vs3 defeated-change chooser appears."""
    for page in pages.values():
        wait_move(page)
    for page in pages.values():
        # Both step forward so the next exchange is at short range, where sword cards count.
        page.locator('[data-move-command="forward"]').click()
        page.wait_for_timeout(800)
        page.locator('[data-move-command="done"]').click()
    handled = {}
    for step in range(240):
        for role, page in pages.items():
            chooser = page.locator('#quest-battle-character-change[data-kind="defeated"]')
            # The side that keeps its character also sees the panel root (thinker and the disabled OK), without slots.
            if chooser.count() and chooser.is_visible() and chooser.locator('button[data-slot]:not([disabled])').count():
                battle = page.locator("#quest-map-battle")
                next_turn = int(battle.get_attribute("data-turn")) + 1
                page.wait_for_timeout(1500)
                page.screenshot(path=str(out / f"{role}-defeated-chooser.png"))
                for other, other_page in pages.items():
                    if other != role:
                        other_page.screenshot(path=str(out / f"{other}-defeated-waiting.png"))
                target = chooser.locator('button[data-slot]:not([disabled])').first
                expect(target).to_be_enabled(timeout=TIMEOUT)
                target.click()
                expect(chooser).to_be_hidden(timeout=TIMEOUT)
                for name, shot in pages.items():
                    expect(shot.locator("#quest-map-battle")).to_have_attribute("data-turn", str(next_turn), timeout=TIMEOUT)
                    wait_move(shot)
                    shot.screenshot(path=str(out / f"{name}-after-defeated-change.png"))
                return True
            battle = page.locator("#quest-map-battle")
            done = page.locator('button[data-combat-command="done"]')
            combat_role = battle.get_attribute("data-combat-role") if battle.count() else None
            key = (battle.get_attribute("data-exchange-index") if battle.count() else None, combat_role)
            if combat_role in ("attack", "defense") and done.is_visible() and done.is_enabled() and handled.get(role) != key:
                handled[role] = key
                if combat_role == "attack":
                    drop_all(page)
                page.screenshot(path=str(out / f"{role}-combat-{key[0]}-{combat_role}.png"))
                done.click()
        pages["host"].wait_for_timeout(500)
    return False


def cards_with_face(page, kind):
    """Hand cards that carry this type on either side."""
    return page.evaluate("""async kind => {
      const cards = [...document.querySelectorAll('#quest-battle-player-hand .quest-battle-hand-card[data-kind="action"]')];
      if (!cards.length) return [];
      const query = cards.map(card => `id=${card.dataset.cardId}`).join('&');
      const catalog = new Map((await (await fetch(`/api/action-card-catalog?${query}`)).json()).cards.map(card => [card.id, card]));
      return cards.filter(card => ['upper', 'lower'].some(side => catalog.get(Number(card.dataset.cardId))?.[side]?.type === kind))
        .map(card => card.dataset.cardId);
    }""", kind)


def face_up(page, kind, every=False):
    """Rotate one hand card, if needed, so an action card shows this type (1 sword, 2 gun, 3 defense, 4 move, 5 special).

    With `every`, each card that hides this type is turned, for feats that need several points of it.
    """
    targets = page.evaluate("""async ([kind, every]) => {
      const cards = [...document.querySelectorAll('#quest-battle-player-hand .quest-battle-hand-card[data-kind="action"]')];
      if (!cards.length) return [];
      const query = cards.map(card => `id=${card.dataset.cardId}`).join('&');
      const catalog = new Map((await (await fetch(`/api/action-card-catalog?${query}`)).json()).cards.map(card => [card.id, card]));
      const face = (card, up) => catalog.get(Number(card.dataset.cardId))?.[up ? 'upper' : 'lower']?.type;
      const hidden = cards.filter(card => face(card, card.dataset.up === 'true') !== kind && face(card, card.dataset.up !== 'true') === kind);
      if (every) return hidden.map(card => card.dataset.cardId);
      if (cards.some(card => face(card, card.dataset.up === 'true') === kind)) return [];
      return hidden.slice(0, 1).map(card => card.dataset.cardId);
    }""", [kind, every])
    for target in targets:
        card = page.locator(f'#quest-battle-player-hand .quest-battle-hand-card[data-card-id="{target}"]')
        before = card.get_attribute("data-up")
        card.locator(".quest-battle-card-rotate").click(force=True)
        page.wait_for_function("([id, up]) => document.querySelector(`#quest-battle-player-hand [data-card-id=\"${id}\"]`)?.dataset.up !== up",
                               arg=[target, before], timeout=TIMEOUT)
        page.wait_for_timeout(300)  # The hand ignores clicks for 150 ms after a rotation.


def play_to_finish(pages, out, seconds=540, aggressive=False, passive_guest=False, on_tick=None, attack_face=None,
                   hold=None, meek=(), move_face=None, stay=False, keep_chooser=False, change_turns=(), defense_face=None,
                   idle_move_turns=()):
    """Keep closing to short range and attacking with every action card until both peers show the result."""
    handled = {}
    shots = set()
    last = {}

    def saved(role, page):
        # A negative attack face is hoarded: those cards stay in hand until an attack holds two points of it, with up
        # to two gun cards so that attack has points at middle range.
        face = (attack_face or {}).get(role) or 0
        if face >= 0:
            # A Move-drop face is saved for the Move phase.
            return cards_with_face(page, move_face[role]) if move_face and move_face.get(role) else ()
        hoard = cards_with_face(page, -face)
        return hoard + [card for card in cards_with_face(page, 2) if card not in hoard][:2]
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        finished = 0
        for role, page in pages.items():
            state = page.evaluate("""() => { const b = document.querySelector('#quest-map-battle'); if (!b) return null;
              const d = b.dataset; return [d.turn, d.phase, d.exchangePhase, d.exchangeIndex, d.combatRole, d.outcomeState,
              d.characterChangeKind ?? '', d.characterChangePresentation ?? '', d.characterChangeFailure ?? '', d.moveResult ?? '',
              b.querySelector('.quest-battle-status')?.value ?? ''].join(' '); }""")
            if state != last.get(role):
                last[role] = state
                print(round(time.monotonic(), 1), role, state, flush=True)
        if all(" uncertain " in (value or "") for value in last.values()) and len(last) == len(pages):
            return False
        for role, page in pages.items():
            battle = page.locator("#quest-map-battle")
            if page.locator("#quest-battle-result").count() and page.locator("#quest-battle-result").is_visible():
                finished += 1
                if (role, "result") not in shots:
                    shots.add((role, "result"))
                    # The outcome clip (win/lose call) plays for about 0.6 s after a 0.5 s shade.
                    for frame in range(16):
                        page.screenshot(path=str(out / f"{role}-finish-call-{frame:02d}.png"))
                        page.wait_for_timeout(60)
                    page.wait_for_timeout(1200)
                    page.screenshot(path=str(out / f"{role}-finish-result.png"))
                continue
            if not battle.count():
                continue
            turn = battle.get_attribute("data-turn")
            chooser = page.locator("#quest-battle-character-change")
            if chooser.count() and chooser.is_visible():
                if keep_chooser:
                    continue  # Left open, so a spectator can join inside the character change phase.
                target = chooser.locator("button[data-slot]:not([disabled])").first
                tried = handled.get((role, "chooser"))
                if target.count() and (tried is None or tried[0] != turn or time.monotonic() - tried[1] > 4):
                    if tried is None or tried[0] != turn:
                        page.wait_for_timeout(1200)
                        page.screenshot(path=str(out / f"{role}-turn{turn}-chooser.png"))
                    handled[(role, "chooser")] = (turn, time.monotonic())
                    target.click()
                continue
            done = page.locator('[data-move-command="done"]')
            if done.count() and done.is_visible() and done.is_enabled() and handled.get((role, "move")) != turn:
                handled[(role, "move")] = turn
                change = page.locator('[data-move-command="change"]')
                if turn and int(turn) in change_turns and change.count() and change.is_enabled():
                    # The Move phase's own change command (a voluntary change instead of moving).
                    change.click()
                    page.wait_for_timeout(800)
                    page.screenshot(path=str(out / f"{role}-turn{turn}-change-command.png"))
                    print(round(time.monotonic(), 1), role, "change command", turn, flush=True)
                    done.click()
                    continue
                forward = page.locator('[data-move-command="forward"]')
                if not stay and forward.is_enabled():
                    forward.click()
                    page.wait_for_timeout(600)
                if move_face and move_face.get(role):
                    # One card of this type in the Move drop, for a movement feat such as E1+.
                    try:
                        face_up(page, move_face[role])
                        shown = page.evaluate("""kind => [...document.querySelectorAll('#quest-battle-player-hand .quest-battle-hand-card')]
                          .filter(card => Number(card.dataset.faceType) !== kind).map(card => card.dataset.cardId)""", move_face[role])
                        drop_all(page, limit=1, keep=shown)
                    except Exception as error:
                        print(round(time.monotonic(), 1), role, "move drop failed", str(error).splitlines()[0][:160], flush=True)
                elif aggressive and not stay and not (passive_guest and role == "guest") and battle.get_attribute("data-distance") != "1":
                    # Spend a few cards on movement so swords reach; this also triggers movement feats.
                    try:
                        drop_all(page, limit=3, keep=saved(role, page))
                    except Exception:
                        pass
                if turn and int(turn) in idle_move_turns:
                    # Cards stay on the table without OK: the server's Move timer closes the phase.
                    page.screenshot(path=str(out / f"{role}-turn{turn}-idle-move.png"))
                    print(round(time.monotonic(), 1), role, "move left to the timer", turn, flush=True)
                    continue
                try:
                    # A knockout as Move starts closes the phase under the pointer: nothing is left to commit.
                    done.click(timeout=3000)
                except Exception as error:
                    print(round(time.monotonic(), 1), role, "move done skipped", str(error).splitlines()[0][:120], flush=True)
                continue
            fight = page.locator('button[data-combat-command="done"]')
            combat_role = battle.get_attribute("data-combat-role")
            key = (turn, battle.get_attribute("data-exchange-index"), combat_role)
            if combat_role in ("attack", "defense") and fight.is_visible() and fight.is_enabled() and handled.get(role) != key:
                handled[role] = key
                if hold is not None and hold.get(role) == key:
                    continue
                # A passive guest commits empty defenses so the host can wipe out its whole party.
                if combat_role == "defense" and defense_face and defense_face.get(role):
                    # One card of this type alone, for a defense feat that needs the damage to land (反撃の狼煙).
                    try:
                        face_up(page, defense_face[role])
                        shown = page.evaluate("""kind => [...document.querySelectorAll('#quest-battle-player-hand .quest-battle-hand-card')]
                          .filter(card => Number(card.dataset.faceType) !== kind).map(card => card.dataset.cardId)""", defense_face[role])
                        drop_all(page, limit=1, keep=shown)
                    except Exception as error:
                        print(round(time.monotonic(), 1), role, "defense drop failed", str(error).splitlines()[0][:160], flush=True)
                elif role not in meek and not (passive_guest and role == "guest" and combat_role == "defense"):
                    try:
                        if combat_role == "attack" and attack_face and attack_face.get(role):
                            face_up(page, abs(attack_face[role]), every=attack_face[role] < 0)
                        hoard = saved(role, page)
                        if combat_role == "attack" and (attack_face or {}).get(role, 0) < 0:
                            # Attack with the whole hand once the hoard meets a two-point feat condition; pass until then.
                            ready = page.evaluate("""kind => {
                              const faces = [...document.querySelectorAll('#quest-battle-player-hand .quest-battle-hand-card')]
                                .map(card => [Number(card.dataset.faceType), Number(card.dataset.faceValue)]);
                              const armed = faces.some(([type]) => type === (document.querySelector('#quest-map-battle').dataset.distance === '1' ? 1 : 2));
                              return armed && faces.filter(([type]) => type === kind).reduce((sum, [, value]) => sum + value, 0) >= 2;
                            }""", -attack_face[role])
                            hoard = () if ready else None
                        if hoard is not None:
                            drop_all(page, limit=2 if hold is not None and role in hold else 8, keep=hoard)
                    except Exception as error:
                        print(round(time.monotonic(), 1), role, "drop failed", str(error).splitlines()[0][:160], flush=True)
                if (role, turn) not in shots:
                    shots.add((role, turn))
                    page.screenshot(path=str(out / f"{role}-turn{turn}-{combat_role}.png"))
                if hold is not None and role in hold:
                    # The cards stay on the table until the phase timeout confirms them.
                    hold[role] = key
                    continue
                fight.click()
        if on_tick:
            on_tick()
        if finished == len(pages):
            return claim_rewards(pages, out)
        next(iter(pages.values())).wait_for_timeout(500)
    return False


def stay_idle(pages, out, seconds=600):
    """Click nothing after joining: GameServer#checkMouseOperation warns at 5 idle minutes and leaves at 8."""
    seen = {}
    started = time.monotonic()
    while time.monotonic() - started < seconds:
        for role, page in pages.items():
            alert = page.locator("#login-alert[open]")
            kind = alert.get_attribute("data-kind") if alert.count() else None
            battle = page.locator("#quest-map-battle")
            turn = battle.get_attribute("data-turn") if battle.count() else None
            state = (kind, turn)
            if seen.get(role) != state:
                seen[role] = state
                elapsed = round(time.monotonic() - started)
                print(elapsed, role, "alert", kind, "turn", turn, flush=True)
                page.screenshot(path=str(out / f"{role}-idle-{elapsed:04}-{kind or 'none'}.png"))
        pages["host"].wait_for_timeout(5000)
    return seen


HOLD_FRAMES = """(() => {
  // A hidden tab gets no animation frames at all. Callbacks are kept until the page is shown again.
  const native = window.requestAnimationFrame.bind(window);
  let held = [];
  window.__holdFrames = false;
  window.requestAnimationFrame = callback => native(time => {
    if (window.__holdFrames) held.push(callback);
    else callback(time);
  });
  window.__showPage = () => {
    window.__holdFrames = false;
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
    const batch = held;
    held = [];
    for (const callback of batch) callback(performance.now());
  };
  window.__hidePage = () => {
    window.__holdFrames = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
})()"""


def follow_in_background(pages, seconds=480, turns=1):
    """Hide the host like a background tab (no animation frames, document.hidden) and let both sides idle.

    The server moves the duel on by its phase timers; the host has to follow it without frames. Only evaluate() is
    used on the host, because screenshots and actionability checks wait for a frame.
    """
    state = """() => { const battle = document.querySelector('#quest-map-battle');
      return battle ? [battle.dataset.turn ?? null, battle.dataset.phase ?? null] : null; }"""
    host, guest = pages["host"], pages["guest"]
    for page in (guest, host):
        expect(page.locator("#quest-map-battle[data-turn]")).to_have_count(1, timeout=120000)
    host.evaluate("() => window.__hidePage()")
    cdp = host.context.new_cdp_session(host)
    window = cdp.send("Browser.getWindowForTarget")["windowId"]
    cdp.send("Browser.setWindowBounds", {"windowId": window, "bounds": {"windowState": "minimized"}})
    started = time.monotonic()
    seen = {}
    behind = 0
    while time.monotonic() - started < seconds:
        now = {"host": host.evaluate(state), "guest": guest.evaluate(state)}
        for role, value in now.items():
            if seen.get(role) != value:
                seen[role] = value
                print(round(time.monotonic() - started), role, value, flush=True)
        behind = behind + 1 if now["host"] != now["guest"] else 0
        if now["host"] == now["guest"] and int(now["guest"][0] or 0) > turns:
            break
        guest.wait_for_timeout(2000)
    result = {"host": seen.get("host"), "guest": seen.get("guest"), "seconds": round(time.monotonic() - started),
              "behind_seconds": behind * 2}
    print("background", result, flush=True)
    cdp.send("Browser.setWindowBounds", {"windowId": window, "bounds": {"windowState": "normal"}})
    host.evaluate("() => window.__showPage()")
    if seen.get("host") != seen.get("guest") or int(seen["guest"][0] or 0) <= turns:
        raise SystemExit(f"The hidden host did not follow the duel: {result}")
    return result


def hover_after_claim(page, role, out, points):
    """Record the Flex help tip at stage points once the reward was taken (ResultScene keeps _cardsContainer)."""
    box = page.locator("#stage").bounding_box()
    for x, y in points:
        page.mouse.move(box["x"] + x - 30, box["y"] + y - 30)
        page.mouse.move(box["x"] + x, box["y"] + y, steps=4)
        page.wait_for_timeout(1300)
        tip = page.locator(".flex-tooltip:not(.flex-tooltip-held)")
        text = tip.first.text_content() if tip.count() else None
        print(round(time.monotonic(), 1), role, "claim hover", (x, y), repr(text), flush=True)
        page.screenshot(path=str(out / f"{role}-claim-hover-{x}-{y}.png"))


CLAIM_HOVER = []
# Called with the page right before and right after the bonus game's Get, e.g. to read the reward cards' tips.
GET_HOOKS = {}


def claim_rewards(pages, out, seconds=90):
    """Close each result, take the offered reward directly, and wait until both peers report the claim."""
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        settled = 0
        for role, page in pages.items():
            battle = page.locator("#quest-map-battle")
            state = battle.get_attribute("data-outcome-state") if battle.count() else "left"
            if state in ("settled", "left"):
                settled += 1
                continue
            for selector in ("#quest-battle-result-ok", "#quest-battle-bonus-get", "#quest-battle-bonus-exit"):
                button = page.locator(selector)
                if button.count() and button.is_visible() and button.is_enabled():
                    page.screenshot(path=str(out / f"{role}-{selector[1:]}.png"))
                    if selector == "#quest-battle-bonus-get" and "before" in GET_HOOKS:
                        GET_HOOKS["before"](page)
                    button.click()
                    print(round(time.monotonic(), 1), role, "clicked", selector, state, flush=True)
                    page.wait_for_timeout(1500)
                    page.wait_for_timeout(1500)
                    page.screenshot(path=str(out / f"{role}-after-{selector[1:]}.png"))
                    if selector == "#quest-battle-bonus-get" and "after" in GET_HOOKS:
                        GET_HOOKS["after"](page)
                    if CLAIM_HOVER and selector == "#quest-battle-bonus-get":
                        hover_after_claim(page, role, out, CLAIM_HOVER)
                    break
        if settled == len(pages):
            for role, page in pages.items():
                page.screenshot(path=str(out / f"{role}-claimed.png"))
            return True
        pages["host"].wait_for_timeout(700)
    return False


def record_frames(page, log):
    def attach(socket):
        url = socket.url
        socket.on("framesent", lambda payload: log.append({"url": url, "dir": "CS", "data": hexify(payload)}))
        socket.on("framereceived", lambda payload: log.append({"url": url, "dir": "SC", "data": hexify(payload)}))
    page.on("websocket", attach)


def hexify(payload):
    if isinstance(payload, str):
        return payload.encode().hex()
    return bytes(payload).hex()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4390)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--host-roster", default="21,1,31")
    parser.add_argument("--guest-roster", default="21,3,41")
    parser.add_argument("--host-weapons", default="", help="Weapon card IDs by party position, 0 for none, e.g. 4,0,0")
    parser.add_argument("--guest-weapons", default="")
    parser.add_argument("--host-events", default="", help="Event card IDs for the first character's slots, e.g. 38,40,61")
    parser.add_argument("--guest-events", default="")
    parser.add_argument("--leave-at-result", action="store_true",
                        help="leave scenario: the guest goes once the host's result is up (use a turn-1 damage probe)")
    parser.add_argument("--leave-at-change", action="store_true",
                        help="leave scenario: the guest goes once its defeated-change selector is open "
                             "(use a probe that knocks the guest out, e.g. --duel-events '1:damage=1/99')")
    parser.add_argument("--leave-early", type=int, default=0,
                        help="leave scenario: the guest goes this many ms after joining instead of in the move phase")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    parser.add_argument("--wait", type=int, default=25, help="Seconds to record after the guest joins")
    parser.add_argument("--scenario", choices=("open", "change", "move", "defeat", "finish", "idle", "background", "leave"), default="change")
    parser.add_argument("--rule", type=int, choices=(0, 1), default=1, help="Original room rule: 0 is 1vs1, 1 is 3vs3")
    parser.add_argument("--aggressive", action="store_true", help="Also play movement cards to close in (finish scenario)")
    parser.add_argument("--passive-guest", action="store_true", help="Guest keeps its cards so the host can wipe it out (finish scenario)")
    parser.add_argument("--stop", choices=("lobby", "opening"), default="opening")
    parser.add_argument("--opening-frames", type=int, metavar="MS",
                        help="Save both openings every MS milliseconds (ROLE-opening-NNN.png) until they leave")
    parser.add_argument("--no-background-clock", action="store_true",
                        help="Serve an empty background-clock.js to show the stall it prevents (background scenario)")
    parser.add_argument("--draw", action="store_true", help="Neither side plays combat cards, so 18 turns end level (finish scenario)")
    parser.add_argument("--free-duels", type=int, choices=range(4), help="Set both avatars' free duel count before login")
    parser.add_argument("--avatar-exp", type=int, help="Set both avatars' experience before login")
    parser.add_argument("--return", dest="back", action="store_true",
                        help="After the result (finish scenario), take the rewards and record the Match view both return to")
    parser.add_argument("--claim-hover", default="",
                        help="Stage points to hover right after Get, e.g. 237,440;237,515")
    parser.add_argument("--lobby-notices", action="store_true",
                        help="With --return: leave Match for the lobby and save each achievement notice that opens there")
    args = parser.parse_args()
    CLAIM_HOVER.extend(tuple(int(n) for n in point.split(",")) for point in args.claim_hover.split(";") if point)
    origin = f"http://127.0.0.1:{args.port}"
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    actors = {}
    for role, roster in (("host", args.host_roster), ("guest", args.guest_roster)):
        actors[role] = {
            "name": f"m3{role[0]}" + token_hex(4), "password": token_hex(8),
            "avatar": ("對戰" if role == "host" else "挑戰") + token_hex(2).translate(DIGITS),
            "roster": [int(value) for value in roster.split(",")], "frames": [],
            "weapons": getattr(args, f"{role}_weapons"), "events": getattr(args, f"{role}_events"),
        }
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium, args=["--autoplay-policy=no-user-gesture-required"])
        pages = {}
        for role, actor in actors.items():
            context = browser.new_context(viewport={"width": 780, "height": 680})
            page = context.new_page()
            page.on("pageerror", lambda error, role=role: print(f"{role} pageerror: {error}", flush=True))
            page.on("console", lambda message, role=role: message.type == "error" and print(f"{role} console: {message.text}", flush=True))
            page.on("response", lambda response, role=role: response.status == 404 and print(f"{role} 404: {response.url}", flush=True))
            pages[role] = page
            register(page, origin, actor["name"], actor["password"])
            for attempt in range(3):
                try:
                    actor["seed"] = seed(server, actor["name"], actor["avatar"], actor["roster"], actor["weapons"],
                                         actor.get("events", ""))
                    break
                except subprocess.CalledProcessError as error:
                    # The original name check can refuse a random name; the account still has no avatar.
                    if attempt == 2 or "unused original avatar name" not in (error.stderr or ""):
                        raise SystemExit(f"Fixture failed: {(error.stderr or error.stdout or '').strip()[-400:]}")
                    actor["avatar"] = actor["avatar"][:2] + token_hex(2).translate(DIGITS)
            if args.free_duels is not None:
                # Avatar#duel_energy_use spends AP once the free duels are gone.
                subprocess.run(["sqlite3", str(server / "data/game_dev2.db"),
                                f"update avatars set free_duel_count={args.free_duels} where name='{actor['avatar']}'"], check=True)
            if args.avatar_exp is not None:
                # Avatar#check_level_up runs on the next gain, so a win can cross a level achievement.
                subprocess.run(["sqlite3", str(server / "data/game_dev2.db"),
                                f"update avatars set exp={args.avatar_exp} where name='{actor['avatar']}'"], check=True)
            if args.scenario == "background" and role == "host":
                context.add_init_script(HOLD_FRAMES)
            if args.no_background_clock:
                page.route(origin + "/source-login/background-clock.js",
                           lambda route: route.fulfill(content_type="text/javascript", body=""))
            record_frames(page, actor["frames"])
            tap_wire(page, origin)
            login(page, origin, actor["name"], actor["password"])
        for role, page in pages.items():
            close_news(page)
            page.screenshot(path=str(args.out / f"{role}-lobby.png"))
        if args.stop != "lobby":
            open_match(pages, args.out)
            host, guest = pages["host"], pages["guest"]
            host.locator("#lobby-match-create-room").click()
            expect(host.locator("#lobby-match")).to_have_attribute("data-phase", "create", timeout=TIMEOUT)
            host.locator("#lobby-match-room-rule").click()
            host.locator(f"#lobby-match-room-rule-option-{args.rule}").click()
            host.screenshot(path=str(args.out / "host-create-3v3.png"))
            host.locator("#lobby-match-create-submit").click()
            expect(host.locator("#lobby-match")).to_have_attribute("data-phase", "hosting", timeout=TIMEOUT)
            room_id = host.locator("#lobby-match").get_attribute("data-host-room-id")
            row = guest.locator(f'[data-room-id="{room_id}"]')
            expect(row).to_be_visible(timeout=TIMEOUT)
            row.click()
            guest.screenshot(path=str(args.out / "guest-room-selected.png"))
            guest.locator("#lobby-match-join-room").click()
            if args.opening_frames:
                # Both openings, frame by frame until their scenes leave: OpeningPop shows each side's own line.
                expect(host.locator("#quest-battle-intro")).to_have_count(1, timeout=TIMEOUT)
                for shot in range(1, 121):
                    present = 0
                    for role, page in pages.items():
                        if page.locator("#quest-battle-intro").count():
                            present += 1
                            page.screenshot(path=str(args.out / f"{role}-opening-{shot:03d}.png"))
                    if not present:
                        break
                    host.wait_for_timeout(args.opening_frames)
            if args.scenario == "change":
                play_voluntary_change(pages, args.out)
            elif args.scenario == "move":
                play_plain_move(pages, args.out)
            elif args.scenario == "defeat":
                if not play_until_defeated_change(pages, args.out):
                    raise RuntimeError("Defeated character replacement did not occur.")
            elif args.scenario == "idle":
                actors["host"]["idle"] = stay_idle(pages, args.out)
            elif args.scenario == "background":
                actors["host"]["background"] = follow_in_background(pages)
            elif args.scenario == "leave" and args.leave_at_result:
                # With --duel-events '1:damage=1/99' the host wins in turn 1; the guest goes at the result.
                expect(host.locator("#quest-map-battle[data-outcome-state]")).to_have_count(1, timeout=120000)
                host.wait_for_timeout(2500)
                host.screenshot(path=str(args.out / "host-before-leave.png"))
                guest.context.close()
                del pages["guest"]
                print(round(time.monotonic(), 1), "guest leaves at the result", flush=True)
                host.wait_for_timeout(2500)
                alert = host.locator("#login-alert")
                if alert.count() and alert.is_visible():
                    print(round(time.monotonic(), 1), "host alert", alert.inner_text().replace("\n", " / "), flush=True)
                    host.screenshot(path=str(args.out / "host-leave-alert.png"))
                    host.locator("#login-alert-ok").click()
                print(round(time.monotonic(), 1), "claimed", claim_rewards(pages, args.out), flush=True)
                host.wait_for_timeout(3000)
                host.screenshot(path=str(args.out / "host-leave-end.png"))
                print(round(time.monotonic(), 1), "host state",
                      host.locator("#quest-map-battle").get_attribute("data-outcome-state")
                      if host.locator("#quest-map-battle").count() else "left", flush=True)
            elif args.scenario == "leave":
                # The guest's browser goes away in the first move phase; the host is followed to whatever the
                # original server decides.
                if args.leave_early:
                    # Before both sides are ready: GameServer answers ERROR_GAME_NOT_START.
                    host.wait_for_timeout(args.leave_early)
                elif args.leave_at_change:
                    expect(guest.locator('#quest-battle-character-change[data-kind="defeated"]')).to_be_visible(timeout=120000)
                    guest.locator("#stage").screenshot(path=str(args.out / "guest-before-leave.png"))
                else:
                    wait_move(host)
                    wait_move(guest)
                stage = host.locator("#stage")
                stage.screenshot(path=str(args.out / "host-before-leave.png"))
                print(round(time.monotonic(), 1), "guest leaves; host phase",
                      host.locator("#quest-map-battle").get_attribute("data-phase")
                      if host.locator("#quest-map-battle").count() else "no battle yet", flush=True)
                guest.context.close()
                del pages["guest"]
                back = False
                for _ in range(80):
                    host.wait_for_timeout(500)
                    alert = host.locator("#login-alert")
                    if alert.count() and alert.is_visible():
                        stage.screenshot(path=str(args.out / "host-leave-alert.png"))
                        print(round(time.monotonic(), 1), "host alert", alert.inner_text().replace("\n", " / "), flush=True)
                        host.locator("#login-alert-ok").click()
                        if not args.leave_early and host.locator("#quest-map-battle").count():
                            host.wait_for_timeout(6000)
                    rooms = host.locator('#lobby-match[data-phase="rooms"]')
                    if rooms.count() and rooms.is_visible() and not host.locator("#quest-map-battle").count():
                        # ERROR_GAME_ABORT or ERROR_GAME_NOT_START sends the host back to the room list.
                        print(round(time.monotonic(), 1), "host back in the room list", flush=True)
                        stage.screenshot(path=str(args.out / "host-leave-rooms.png"))
                        back = True
                        # The returned MatchView must be able to host again on the same connections.
                        host.locator("#lobby-match-create-room").click()
                        expect(host.locator("#lobby-match")).to_have_attribute("data-phase", "create", timeout=TIMEOUT)
                        host.locator("#lobby-match-create-submit").click()
                        expect(host.locator("#lobby-match")).to_have_attribute("data-phase", "hosting", timeout=TIMEOUT)
                        print(round(time.monotonic(), 1), "host hosts a new room",
                              host.locator("#lobby-match").get_attribute("data-host-room-id"), flush=True)
                        break
                    if not args.leave_early and host.locator("#quest-map-battle").count() \
                            and not (alert.count() and alert.is_visible()) and _ > 16:
                        break
                if not back:
                    # The original AI now plays the guest's seat.
                    actors["host"]["finished"] = play_to_finish({"host": host}, args.out, seconds=420, aggressive=True)
                stage.screenshot(path=str(args.out / "host-leave-end.png"))
            elif args.scenario == "finish":
                try:
                    actors["host"]["finished"] = play_to_finish(
                        pages, args.out, aggressive=args.aggressive, passive_guest=args.passive_guest,
                        **({"meek": ("host", "guest"), "seconds": 1500} if args.draw else {}))
                except Exception:
                    # Keep both stages and Game wires of a match that stops, for replay.mjs.
                    for role, page in pages.items():
                        page.screenshot(path=str(args.out / f"{role}-stopped.png"))
                        (args.out / f"{role}-wire.json").write_text(json.dumps(page.evaluate("globalThis.__wire ?? []")))
                    raise
            if args.back:
                # Result OK, then the reward as offered, until MatchView is back with its room list.
                deadline = time.monotonic() + 150
                pending = dict(pages)
                while pending and time.monotonic() < deadline:
                    for role, page in list(pending.items()):
                        if page.locator('#lobby-match[data-phase="rooms"]').count() and not page.locator("#quest-battle").count():
                            del pending[role]
                            continue
                        for control in ("#quest-battle-result-ok", "#quest-battle-bonus-get", "#quest-battle-bonus-claim"):
                            button = page.locator(f"button{control}:not([disabled])")
                            if button.count() and button.is_visible():
                                button.click()
                                break
                    host.wait_for_timeout(700)
                host.wait_for_timeout(4000)
                for role, page in pages.items():
                    actors[role]["returned"] = role not in pending
                    actors[role]["chatLog"] = page.locator("#lobby-match-chat-message").text_content()
                    actors[role]["avatarLayer"] = page.evaluate(
                        "() => [...document.querySelectorAll('[id$=free-duel-count], .ap')].map(n => n.id + ':' + n.textContent + ':' + n.getAttribute('style'))")
                    page.screenshot(path=str(args.out / f"{role}-returned.png"))
            if args.back and args.lobby_notices:
                # LobbyNotice opens the achievements cleared by the duel once the lobby is back.
                for role, page in pages.items():
                    page.locator("#lobby-match-channel-back:not([disabled])").click()
                    page.wait_for_timeout(2500)
                    page.locator("#lobby-match-back:not([disabled])").click()
                    shown, quiet = [], time.monotonic()
                    while time.monotonic() - quiet < 8 and len(shown) < 12:
                        notice = page.locator('#lobby-achievement-notice[open][data-state="ready"]')
                        if notice.count() and notice.is_visible():
                            shown.append(notice.inner_text().strip().splitlines()[:3])
                            page.screenshot(path=str(args.out / f"{role}-lobby-notice-{len(shown):02d}.png"))
                            combo = notice.locator('[role="combobox"]')
                            if combo.count() and combo.is_visible():
                                # A selectable reward keeps OK disabled until one entry is chosen.
                                combo.click()
                                notice.locator('[role="option"]').first.click()
                                page.wait_for_timeout(300)
                                page.screenshot(path=str(args.out / f"{role}-lobby-notice-{len(shown):02d}-chosen.png"))
                            notice.locator("#lobby-achievement-notice-ok:not([disabled])").click()
                            quiet = time.monotonic()
                        page.wait_for_timeout(400)
                    actors[role]["lobbyNotices"] = shown
                    print(role, "lobby notices", shown, flush=True)
            for _ in range(args.wait):
                host.wait_for_timeout(1000)
            for role, page in pages.items():
                page.evaluate("scrollTo(0, 0)")  # Focusing the chat input can scroll the stage's top row away.
                page.screenshot(path=str(args.out / f"{role}-after-join.png"))
                actors[role]["matchPhase"] = page.locator("#lobby-match").get_attribute("data-phase") \
                    if page.locator("#lobby-match").count() else None
        for role, page in pages.items():
            actors[role]["wire"] = page.evaluate("globalThis.__wire ?? []")
        browser.close()
    (args.out / "actors.json").write_text(json.dumps(actors, ensure_ascii=False, indent=1))
    if args.scenario == "finish" and args.stop == "opening":
        if not actors["host"]["finished"]:
            raise RuntimeError("The match result did not appear on both clients.")
        if args.back and not all(actor["returned"] for actor in actors.values()):
            raise RuntimeError("The match room list did not reopen on both clients.")
    print(json.dumps({role: {k: v for k, v in actor.items() if k != "frames"} for role, actor in actors.items()},
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
