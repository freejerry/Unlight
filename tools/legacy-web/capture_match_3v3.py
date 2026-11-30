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
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
ENTRY = "/source-login/"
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


def seed(server, name, avatar_name, roster):
    result = subprocess.run(
        ["ruby", str(ROOT / "tools/legacy-server/match-3v3-fixture.rb"),
         str(ROOT / "tools/legacy-server/isolated_server.rb"), name, avatar_name, ",".join(map(str, roster))],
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


def drop_all(page):
    battle = page.locator("#quest-map-battle")
    hand = battle.locator("#quest-battle-player-hand .quest-battle-hand-card")
    for _ in range(8):
        cards = hand.evaluate_all("cards => cards.filter(c => c.dataset.kind === 'action').map(c => c.dataset.cardId)")
        if not cards:
            return
        before = hand.count()
        hand.and_(battle.locator(f'[data-card-id="{cards[0]}"]')).locator(".quest-battle-card-primary").click(
            position={"x": 27, "y": 18})
        page.wait_for_function("([n]) => document.querySelectorAll('#quest-battle-player-hand .quest-battle-hand-card').length < n",
                               arg=[before], timeout=TIMEOUT)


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
            if chooser.count() and chooser.is_visible():
                page.wait_for_timeout(1500)
                page.screenshot(path=str(out / f"{role}-defeated-chooser.png"))
                for other, other_page in pages.items():
                    if other != role:
                        other_page.screenshot(path=str(out / f"{other}-defeated-waiting.png"))
                target = chooser.locator('button[data-slot]:not([disabled])').first
                target.click()
                page.wait_for_timeout(6000)
                for name, shot in pages.items():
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
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    parser.add_argument("--wait", type=int, default=25, help="Seconds to record after the guest joins")
    parser.add_argument("--scenario", choices=("open", "change", "move", "defeat"), default="change")
    parser.add_argument("--rule", type=int, choices=(0, 1), default=1, help="Original room rule: 0 is 1vs1, 1 is 3vs3")
    parser.add_argument("--stop", choices=("lobby", "opening"), default="opening")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    actors = {}
    for role, roster in (("host", args.host_roster), ("guest", args.guest_roster)):
        actors[role] = {
            "name": f"m3{role[0]}" + token_hex(4), "password": token_hex(8),
            "avatar": ("對戰" if role == "host" else "挑戰") + token_hex(2).translate(DIGITS),
            "roster": [int(value) for value in roster.split(",")], "frames": [],
        }
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium, args=["--autoplay-policy=no-user-gesture-required"])
        pages = {}
        for role, actor in actors.items():
            context = browser.new_context(viewport={"width": 780, "height": 680})
            page = context.new_page()
            pages[role] = page
            register(page, origin, actor["name"], actor["password"])
            actor["seed"] = seed(server, actor["name"], actor["avatar"], actor["roster"])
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
            if args.scenario == "change":
                play_voluntary_change(pages, args.out)
            elif args.scenario == "move":
                play_plain_move(pages, args.out)
            elif args.scenario == "defeat":
                play_until_defeated_change(pages, args.out)
            for _ in range(args.wait):
                host.wait_for_timeout(1000)
            for role, page in pages.items():
                page.screenshot(path=str(args.out / f"{role}-after-join.png"))
                actors[role]["matchPhase"] = page.locator("#lobby-match").get_attribute("data-phase") \
                    if page.locator("#lobby-match").count() else None
        for role, page in pages.items():
            actors[role]["wire"] = page.evaluate("globalThis.__wire ?? []")
        browser.close()
    (args.out / "actors.json").write_text(json.dumps(actors, ensure_ascii=False, indent=1))
    print(json.dumps({role: {k: v for k, v in actor.items() if k != "frames"} for role, actor in actors.items()},
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
