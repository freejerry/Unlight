#!/usr/bin/env python3
"""Play one original Ruby 3vs3 Match between a native host and an original Flash guest.

The native host (port 4390) attacks with every card, as in `capture_match_3v3.py --scenario finish --aggressive`.
The guest runs the original Unlight.swf in Ruffle (Flash gateway, port 4391) and is left idle, so its own
timers and the Ruby phase timeouts drive it. Its stage is captured whenever it changes, giving the original
client's view of losing characters, the defeated change and the result for the same game.
"""
import argparse
import hashlib
import io
import json
import subprocess
import time
from pathlib import Path
from secrets import token_hex

from PIL import Image
from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm
import check_browser as cb

STAGE_X, STAGE_Y = 60, 40  # Ruffle stage offset on the Flash gateway page at 900x760


# Every attribute and child change under the battle stage, with the time it happened (performance.now()).
HOST_TRACE = """
globalThis.__trace = [];
// voice.js lists each CharaVoice.GenerateUrl here, as the DEBUG Flash logs "url : ".
globalThis.__unlightVoiceUrls = { push: url => globalThis.__trace.push([performance.now(), 'voice', 'url', url]) };
const describe = node => node.nodeType !== 1 ? '#text'
  : node.localName + (node.id ? '#' + node.id : '') + (node.classList?.length ? '.' + [...node.classList].slice(0, 2).join('.') : '');
new MutationObserver(records => {
  const at = performance.now();
  for (const record of records) {
    const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
    if (!target?.closest?.('#quest-map-battle')) continue;
    if (record.type === 'attributes') {
      if (record.attributeName === 'style') continue;
      globalThis.__trace.push([at, describe(target), record.attributeName, target.getAttribute(record.attributeName)]);
    } else if (record.type === 'characterData') {
      globalThis.__trace.push([at, describe(target), '#text', target.textContent.slice(0, 60)]);
    } else {
      for (const node of record.addedNodes) globalThis.__trace.push([at, describe(target), '+', describe(node)]);
      for (const node of record.removedNodes) globalThis.__trace.push([at, describe(target), '-', describe(node)]);
    }
  }
}).observe(document, { subtree: true, attributes: true, childList: true, characterData: true });
"""


KEEP_SOCKETS = """(() => {
  const Native = window.WebSocket;
  window.__sockets = [];
  window.WebSocket = class extends Native {
    constructor(...args) { super(...args); window.__sockets.push(this); }
  };
})();"""


def drop_socket(page, port):
    """Close the page's open WebSockets to /socket/PORT, as a server or network drop would."""
    return page.evaluate(f"""() => {{ const hit = window.__sockets.filter(s => s.readyState === 1
        && new URL(s.url).pathname.endsWith('/{port}')); hit.forEach(s => s.close()); return hit.length; }}""")


def flash_page(browser, origin, log_sink=None, init_script=None):
    context = browser.new_context(viewport={"width": 900, "height": 760}, service_workers="block")
    if init_script:
        context.add_init_script(init_script)
    page = context.new_page()
    cb.route_original_debug_bridge(page, origin)
    if log_sink:
        cb.route_flash_log(page, origin, log_sink)
    page.goto(origin + "/")
    page.get_by_role("button", name="開始遊戲").click()
    page.wait_for_timeout(25000)
    modal = page.locator("ruffle-player #hardware-acceleration-modal:not(.hidden)")
    if modal.is_visible():
        modal.locator(".close-modal").click()
    return page


def at(page, x, y, wait=500):
    page.mouse.click(STAGE_X + x, STAGE_Y + y)
    page.wait_for_timeout(wait)


def flash_login(page, name, password):
    at(page, 632, 88)
    page.keyboard.type(name, delay=60)
    at(page, 632, 121)
    page.keyboard.type(password, delay=60)
    at(page, 614, 154, 35000)
    at(page, 380, 540, 3000)   # news OK
    at(page, 272, 250, 20000)  # DUEL
    at(page, 95, 78, 15000)    # first channel


class Recorder:
    """Save the Flash stage whenever it changes, at most once per `every` seconds."""

    def __init__(self, page, out, every=2.0, hover=None, prefix="flash"):
        self.page, self.out, self.every, self.hover, self.prefix = page, out, every, hover, prefix
        self.last, self.digest, self.count, self.frames = 0.0, None, 0, []
        self.touched = time.monotonic()

    def __call__(self, force=False):
        now = time.monotonic()
        if self.prefix == "flash" and now - self.touched > 60:
            # GameServer#checkMouseOperation warns after 5 idle minutes and leaves the Duel after 8; only clicks count.
            # Click the empty sky above the field, then the alert's OK in case the warning already opened.
            self.touched = now
            at(self.page, 380, 150, 200)
            at(self.page, 390, 368, 200)
        if not force and now - self.last < self.every:
            return
        self.last = now
        if self.hover:
            # Rest the pointer on a stage point, e.g. a status icon, for eight seconds out of sixteen, so the saved
            # frames show it both with and without its tooltip.
            x, y = self.hover if int(now / 8) % 2 else (700, 120)
            self.page.mouse.move(STAGE_X + x, STAGE_Y + y)
            self.page.wait_for_timeout(120)
        data = self.page.locator("#stage").screenshot()
        digest = hashlib.sha1(data).hexdigest()
        if digest == self.digest:
            return
        self.digest = digest
        self.count += 1
        name = f"{self.prefix}-{self.count:03d}.png"
        (self.out / name).write_bytes(data)
        self.frames.append({"file": name, "at": round(now, 1)})
        print(round(now, 1), self.prefix, "frame", name, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4390)
    parser.add_argument("--flash-port", type=int, default=4391)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--host-roster", default="1,41,351")
    parser.add_argument("--guest-roster", default="21,141,191")
    parser.add_argument("--host-weapons", default="", help="Weapon card IDs by party position, 0 for none, e.g. 4,0,0")
    parser.add_argument("--guest-weapons", default="")
    parser.add_argument("--host-events", default="", help="Event card IDs for the first character's slots, e.g. 3,1000")
    parser.add_argument("--guest-events", default="")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    parser.add_argument("--seconds", type=int, default=900)
    parser.add_argument("--rule", type=int, choices=(0, 1), default=1, help="0 for 1vs1 (one card per roster), 1 for 3vs3")
    parser.add_argument("--host-attack-face", type=int, default=0,
                        help="As capture_match_watch.py: the type the host turns up before each attack; negative hoards it")
    parser.add_argument("--stay", action="store_true", help="The host neither steps forward nor spends cards on movement")
    parser.add_argument("--flash-hover", default="", help="Stage point X,Y the Flash pointer rests on, e.g. 332,326 for "
                                                          "the guest's first status icon")
    parser.add_argument("--host-shots", action="store_true",
                        help="Also save the native host's stage whenever it changes (host-stage-NNN.png)")
    parser.add_argument("--hover-tour", default="", help="Stage points X,Y;X,Y;... both pointers rest on in turn, "
                        "saving tip-NN-flash.png and tip-NN-host.png")
    parser.add_argument("--hover-loop", action="store_true", help="Repeat the hover tour until the capture ends")
    parser.add_argument("--flash-plays", action="store_true",
                        help="The Flash guest presses OK in every phase (it reads the phase bar's colour), so an idle "
                        "guest does not wait out each timer. Its presses on hand cards did not drop them under Ruffle; "
                        "to let it win use the stack's --duel-events damage=0/99")
    parser.add_argument("--host-leaves", type=int, default=0,
                        help="Close the new-client host this many seconds into the first move phase and save the "
                             "Flash guest's stage as left-NN-flash.png")
    parser.add_argument("--drop", default="",
                        help="ROLE:PORT, e.g. guest:12004 or host:12004: in the first move phase that client's "
                             "connection to PORT is closed, then both stages are saved")
    parser.add_argument("--result-tour", default="", help="Stage points X,Y;X,Y;... both pointers rest on, in a loop, "
                        "once the duel has finished (result-NN-flash.png / result-NN-host.png)")
    parser.add_argument("--result-get", action="store_true",
                        help="With --result-tour: both press 得到卡片 (448,155) before the tour, so it covers the "
                             "screen after the reward was taken")
    parser.add_argument("--host-trace", action="store_true",
                        help="Record the new client's battle DOM changes with performance.now() into actors.json")
    parser.add_argument("--flash-console", action="store_true",
                        help="Save the DEBUG build's log.writeLog console lines with timestamps to flash-console.txt")
    parser.add_argument("--inspect-foe", default="",
                        help="Seconds after the guest joins, e.g. 150,330: both clients rest on the foe's status bar "
                             "(110,17) to raise its card, then press the card (110,170) to turn it, saving "
                             "foe-NN-{front,back}-{flash,host}.png")
    parser.add_argument("--chat-tabs", action="store_true",
                        help="Both clients click the Chat, Game and All log tabs in turn; saves tab-<name>-<client>.png")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    flash_origin = f"http://127.0.0.1:{args.flash_port}"
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    actors = {}
    for role, roster in (("host", args.host_roster), ("guest", args.guest_roster)):
        actors[role] = {
            "name": f"m3{role[0]}" + token_hex(4), "password": token_hex(8),
            "avatar": ("對戰" if role == "host" else "挑戰") + token_hex(2).translate(cm.DIGITS),
            "roster": [int(value) for value in roster.split(",")], "frames": [],
            "weapons": getattr(args, f"{role}_weapons"), "events": getattr(args, f"{role}_events"),
        }
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"],
            ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
        context = browser.new_context(viewport={"width": 780, "height": 680})
        host = context.new_page()
        if args.host_trace:
            host.add_init_script(HOST_TRACE)
        if args.drop:
            host.add_init_script(KEEP_SOCKETS)
        for role, actor in actors.items():
            cm.register(host, origin, actor["name"], actor["password"])
            try:
                actor["seed"] = cm.seed(server, actor["name"], actor["avatar"], actor["roster"], actor["weapons"],
                                        actor["events"])
            except subprocess.CalledProcessError as error:
                raise SystemExit(f"Fixture failed: {(error.stderr or error.stdout or '').strip()[-400:]}")
        cm.record_frames(host, actors["host"]["frames"])
        cm.tap_wire(host, origin)
        cm.login(host, origin, actors["host"]["name"], actors["host"]["password"])
        cm.close_news(host)
        cm.open_match({"host": host}, args.out)
        host.locator("#lobby-match-create-room").click()
        expect(host.locator("#lobby-match")).to_have_attribute("data-phase", "create", timeout=cm.TIMEOUT)
        host.locator("#lobby-match-room-rule").click()
        host.locator(f"#lobby-match-room-rule-option-{args.rule}").click()
        host.locator("#lobby-match-create-submit").click()
        expect(host.locator("#lobby-match")).to_have_attribute("data-phase", "hosting", timeout=cm.TIMEOUT)

        sink = None
        if args.flash_console:
            console_file = (args.out / "flash-console.txt").open("w", buffering=1)
            sink = lambda ms, level, text: console_file.write(f"{ms / 1000:10.3f} {level} {text}\n")
        guest = flash_page(browser, flash_origin, sink, KEEP_SOCKETS if args.drop else None)
        cm.record_frames(guest, actors["guest"]["frames"])
        flash_login(guest, actors["guest"]["name"], actors["guest"]["password"])
        record = Recorder(guest, args.out, hover=[int(value) for value in args.flash_hover.split(",")] if args.flash_hover else None)
        record(force=True)
        if args.host_trace:
            # Save the host's wire and DOM trace every 30 s, so a capture cut off by a timeout still keeps them.
            traced, saved = record, [time.monotonic()]

            def record(force=False):
                traced(force)
                if time.monotonic() - saved[0] > 30:
                    saved[0] = time.monotonic()
                    (args.out / "host-trace.json").write_text(json.dumps(host.evaluate(
                        "({ wire: globalThis.__wire ?? [], trace: globalThis.__trace ?? [] })")))
            record.frames = traced.frames
        if args.host_shots:
            flash_record, host_record = record, Recorder(host, args.out, prefix="host-stage")
            record = lambda force=False: (flash_record(force), host_record(force))
            record.frames = flash_record.frames
        if args.chat_tabs:
            # ChatBase tab_a/b/c on the stage; one step every 12 s from 60 s after the guest joins.
            steps = [("chat", (478, 596)), ("game", (478, 619)), ("all", (478, 573))]
            plain, joined, clip = record, time.monotonic(), {"x": STAGE_X, "y": STAGE_Y, "width": 780, "height": 680}

            def record(force=False):
                plain(force)
                if steps and time.monotonic() - joined > 60 + 12 * (3 - len(steps)):
                    name, (x, y) = steps.pop(0)
                    at(guest, x, y, 0)
                    host.mouse.click(x, y)
                    guest.mouse.move(STAGE_X + 620, STAGE_Y + 300)
                    host.mouse.move(620, 300)
                    guest.wait_for_timeout(1500)
                    guest.screenshot(path=str(args.out / f"tab-{name}-flash.png"), clip=clip)
                    host.screenshot(path=str(args.out / f"tab-{name}-host.png"))
            record.frames = plain.frames
        if args.hover_tour:
            # Rest both pointers on each stage point for the Flex help tip (0.5 s), one point every 7 s from 45 s after
            # the guest joins; the pointer comes in from the side so each point is a fresh roll over.
            tour = [tuple(int(value) for value in point.split(",")) for point in args.hover_tour.split(";")]
            before, joined, clip = record, time.monotonic(), {"x": STAGE_X, "y": STAGE_Y, "width": 780, "height": 680}
            total, points, done = len(tour), list(tour), [0]

            def record(force=False):
                before(force)
                if not tour and args.hover_loop:
                    tour.extend(points)
                if tour and time.monotonic() - joined > 45 + 7 * done[0]:
                    x, y = tour.pop(0)
                    done[0] += 1
                    index = done[0]
                    # The new client's page can be scrolled: measure where its stage is.
                    top = host.evaluate("() => document.querySelector('#quest-map-battle')?.getBoundingClientRect().top ?? 0")
                    for page, dx, dy in ((guest, STAGE_X, STAGE_Y), (host, 0, top)):
                        page.mouse.move(dx + x - 8, dy + y - 8)
                        page.mouse.move(dx + x, dy + y, steps=4)
                    guest.wait_for_timeout(2500)
                    guest.screenshot(path=str(args.out / f"tip-{index:02d}-flash.png"), clip=clip)
                    host.screenshot(path=str(args.out / f"tip-{index:02d}-host.png"))
                    # Every battle element drawn under the point, innermost last; most of them take no pointer events.
                    under = host.evaluate(
                        "([x, y]) => { const stage = document.querySelector('#quest-map-battle')?.getBoundingClientRect();"
                        " if (!stage) return [];"
                        " const px = stage.left + x, py = stage.top + y;"
                        " return [Math.round(stage.top), ...Array.from(document.querySelectorAll('#quest-map-battle *'))"
                        ".filter(node => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0"
                        " && r.width < 700 && px >= r.left && px < r.right && py >= r.top && py < r.bottom; })"
                        ".map(node => { const r = node.getBoundingClientRect(); return node.tagName.toLowerCase()"
                        " + (node.id ? '#' + node.id : '') + (typeof node.className === 'string' && node.className"
                        " ? '.' + node.className.trim().split(' ').join('.') : '') + ' ' + Math.round(r.width) + 'x'"
                        " + Math.round(r.height); }).slice(-9)]; }", [x, y])
                    print("tip", index, x, y, under, flush=True)
            record.frames = before.frames
        if args.inspect_foe:
            # DuelCharaCards: the foe's tab raises its card on roll over; a press on the card turns it over.
            moments = sorted(int(value) for value in args.inspect_foe.split(","))
            looked, joined_at, clip = record, time.monotonic(), {"x": STAGE_X, "y": STAGE_Y, "width": 780, "height": 680}

            def record(force=False):
                looked(force)
                if not moments or time.monotonic() - joined_at < moments[0]:
                    return
                index = len(args.inspect_foe.split(",")) - len(moments)
                moments.pop(0)
                # The page footer scrolls the viewport; bring the stage's top edge (the foe's tab) into view first.
                top = host.evaluate("""() => { const stage = document.querySelector('#quest-map-battle');
                  stage?.scrollIntoView({block: 'start', inline: 'start', behavior: 'instant'});
                  return stage?.getBoundingClientRect().top ?? 0; }""")
                pages = ((guest, STAGE_X, STAGE_Y), (host, 0, top))
                for page, dx, dy in pages:
                    page.mouse.move(dx + 102, dy + 40)
                    page.mouse.move(dx + 110, dy + 17, steps=4)
                guest.wait_for_timeout(2500)
                print("foe tab", host.evaluate("""() => [...document.querySelectorAll('[data-opponent-trigger]')].map(node => {
                  const tab = node.closest('[data-side]'); const r = node.getBoundingClientRect();
                  return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height),
                    tab?.parentElement?.hidden, tab?.parentElement?.inert, node.getAttribute('aria-expanded')]; })"""), flush=True)
                guest.screenshot(path=str(args.out / f"foe-{index:02d}-front-flash.png"), clip=clip)
                host.screenshot(path=str(args.out / f"foe-{index:02d}-front-host.png"))
                for page, dx, dy in pages:
                    # Ruffle loses a press and release in one instant: hold it.
                    page.mouse.move(dx + 110, dy + 170, steps=3)
                    page.wait_for_timeout(400)
                    page.mouse.down()
                    page.wait_for_timeout(500)
                    page.mouse.up()
                guest.wait_for_timeout(2500)
                guest.screenshot(path=str(args.out / f"foe-{index:02d}-back-flash.png"), clip=clip)
                host.screenshot(path=str(args.out / f"foe-{index:02d}-back-host.png"))
                for page, dx, dy in pages:
                    page.mouse.move(dx + 110, dy + 170)
                    page.wait_for_timeout(300)
                    page.mouse.down()
                    page.wait_for_timeout(500)
                    page.mouse.up()
                    page.mouse.move(dx + 620, dy + 300, steps=3)
                print(round(time.monotonic(), 1), "inspected foe", index, flush=True)
            record.frames = looked.frames
        if args.flash_plays:
            # PhaseArea: the lit pill is purple (Move, x 290), red (attack) or blue (defense) at x 410 or 560, y 66.
            watched, acted = record, [0.0]

            def record(force=False):
                watched(force)
                image = Image.open(io.BytesIO(guest.screenshot(
                    clip={"x": STAGE_X, "y": STAGE_Y + 60, "width": 780, "height": 12}))).convert("RGB")
                lit = [(x, image.getpixel((x, 6))) for x in (290, 410, 560)]
                lit = [(x, colour) for x, colour in lit if max(colour) - min(colour) > 80]
                # Under Ruffle the hand opens seconds after the pill lights, so repeat until the phase ends.
                if not lit or time.monotonic() - acted[0] < 6:
                    return
                acted[0] = time.monotonic()
                # At Ruffle's two or three frames a second a press and release in one instant is lost: hold each press.
                def press(x, y):
                    guest.mouse.move(STAGE_X + x, STAGE_Y + y, steps=2)
                    guest.wait_for_timeout(400)
                    guest.mouse.down()
                    guest.wait_for_timeout(500)
                    guest.mouse.up()
                    guest.wait_for_timeout(700)
                press(566, 600)
                guest.mouse.move(STAGE_X + 620, STAGE_Y + 300)
            record.frames = watched.frames
        at(guest, 185, 68, 1500)   # the host's room
        at(guest, 440, 294, 1000)  # join
        record(force=True)

        if args.drop:
            role, port = args.drop.split(":")
            cm.wait_move(host)
            guest.wait_for_timeout(3000)
            print("dropped", role, drop_socket(host if role == "host" else guest, int(port)), flush=True)
            clip = {"x": STAGE_X, "y": STAGE_Y, "width": 780, "height": 680}
            for index in range(16):
                guest.wait_for_timeout(2500)
                guest.screenshot(path=str(args.out / f"drop-{index:02d}-flash.png"), clip=clip)
                host.locator("#stage").screenshot(path=str(args.out / f"drop-{index:02d}-host.png"))
            browser.close()
            return
        if args.host_leaves:
            # The new client goes away in the first move phase; Flash shows what the original server tells it.
            cm.wait_move(host)
            for _ in range(args.host_leaves):
                guest.wait_for_timeout(1000)
                record()
            host.context.close()
            clip = {"x": STAGE_X, "y": STAGE_Y, "width": 780, "height": 680}
            for index in range(12):
                guest.wait_for_timeout(2500)
                guest.screenshot(path=str(args.out / f"left-{index:02d}-flash.png"), clip=clip)
            browser.close()
            return
        actors["host"]["finished"] = cm.play_to_finish(
            {"host": host}, args.out, seconds=args.seconds, aggressive=True, on_tick=record,
            attack_face={"host": args.host_attack_face}, stay=args.stay)
        # Keep following the Flash guest through its own result and reward screens.
        tour = [tuple(int(value) for value in point.split(",")) for point in args.result_tour.split(";") if point]
        clip = {"x": STAGE_X, "y": STAGE_Y, "width": 780, "height": 680}
        for second in range(120 if tour else 60):
            guest.wait_for_timeout(1000)
            record()
            if tour and second == 3:
                # The result OK (656,616) opens the reward game, where the reward cards and their tips are.
                top = host.evaluate("() => document.querySelector('#quest-map-battle')?.getBoundingClientRect().top ?? 0")
                for page, dx, dy in ((guest, STAGE_X, STAGE_Y), (host, 0, top)):
                    page.mouse.move(dx + 656, dy + 616)
                    page.wait_for_timeout(400)
                    page.mouse.down()
                    page.wait_for_timeout(500)
                    page.mouse.up()
            if tour and args.result_get and second == 8:
                top = host.evaluate("() => document.querySelector('#quest-map-battle')?.getBoundingClientRect().top ?? 0")
                for page, dx, dy in ((guest, STAGE_X, STAGE_Y), (host, 0, top)):
                    page.mouse.move(dx + 448, dy + 155)
                    page.wait_for_timeout(400)
                    page.mouse.down()
                    page.wait_for_timeout(500)
                    page.mouse.up()
            if tour and second >= 11 and second % 5 == 1:
                index = (second - 11) // 5
                x, y = tour[index % len(tour)]
                top = host.evaluate("() => document.querySelector('#quest-map-battle')?.getBoundingClientRect().top ?? 0")
                for page, dx, dy in ((guest, STAGE_X, STAGE_Y), (host, 0, top)):
                    page.mouse.move(dx + x - 8, dy + y - 8)
                    page.mouse.move(dx + x, dy + y, steps=4)
                guest.wait_for_timeout(1500)
                guest.screenshot(path=str(args.out / f"result-{index:02d}-flash.png"), clip=clip)
                host.screenshot(path=str(args.out / f"result-{index:02d}-host.png"))
        for _ in range(60):
            guest.wait_for_timeout(1000)
            record()
        actors["host"]["wire"] = host.evaluate("globalThis.__wire ?? []")
        if args.host_trace:
            actors["host"]["trace"] = host.evaluate("globalThis.__trace ?? []")
        actors["guest"]["flashFrames"] = record.frames
        browser.close()
    (args.out / "actors.json").write_text(json.dumps(actors, ensure_ascii=False, indent=1))
    print(json.dumps({role: {k: v for k, v in actor.items() if k not in ("frames", "wire")}
                      for role, actor in actors.items()}, ensure_ascii=False))


if __name__ == "__main__":
    main()
