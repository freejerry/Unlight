#!/usr/bin/env python3
"""Quest pending-row delete, drop, present and abort through the new client (frontend 2b7de0d); records decrypted Quest frames."""
import json, sys, sqlite3
from urllib.parse import urlsplit
sys.path.insert(0, "/tmp/fe-quest/tools/legacy-web")
from playwright.sync_api import expect, sync_playwright
from check_source_lobby import ENTRY, TIMEOUT, screen

port, db, user, out = int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
pending, drop, present, abort = (int(x) for x in sys.argv[5].split(","))
frames = []; log = []

def watch(socket):
    if urlsplit(socket.url).path != "/socket/12005":
        return
    buf = {"CS": bytearray(), "SC": bytearray()}
    def rx(d, data):
        if not isinstance(data, bytes):
            return
        k = bytes.fromhex(sqlite3.connect(db).execute("select session_key from players where name=?", (user,)).fetchone()[0])
        p = buf[d]; p.extend(data); w = 2 if d == "CS" else 4
        while len(p) >= w:
            n = int.from_bytes(p[:w], "big"); end = w + n
            if len(p) <= end:
                return
            body = bytes(v ^ k[i % len(k)] for i, v in enumerate(p[w:end])); del p[:end + 1]
            frames.append([d, int.from_bytes(body[:2], "big"), body[2:].hex()])
    socket.on("framesent", lambda x: rx("CS", x)); socket.on("framereceived", lambda x: rx("SC", x))

def yes(page):
    y = page.locator("#lobby-friend-confirm-yes"); expect(y).to_be_visible(timeout=TIMEOUT)
    log.append(page.locator("#lobby-friend-confirm-message").inner_text()); y.click()

with sync_playwright() as t:
    b = t.chromium.launch(executable_path="/usr/bin/chromium", args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    page = b.new_page(viewport={"width": 780, "height": 680})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("websocket", watch)
    page.goto(f"http://127.0.0.1:{port}" + ENTRY, wait_until="domcontentloaded")
    stage = page.locator("#stage")
    expect(stage).to_have_attribute("data-entry", "ready", timeout=TIMEOUT)
    page.locator("#username").fill(user); page.locator("#password").fill("playpass1"); page.locator("#login-submit").click()
    screen(stage, "lobby"); page.wait_for_timeout(3000)
    for _ in range(12):
        close = page.locator("#lobby-news-close"); ok = page.get_by_role("dialog").get_by_role("button", name="OK")
        if close.is_visible(): close.click()
        elif ok.count() and ok.first.is_visible(): ok.first.click()
        else: break
        page.wait_for_timeout(1500)
    page.locator("#lobby-quest-load").click()
    screen(stage, "quest-map")
    quest = page.locator("#quest-map-view")
    expect(quest).to_have_attribute("data-state", "ready", timeout=TIMEOUT)
    page.wait_for_timeout(2500)
    row = lambda i: page.locator(f'#quest-map-inventory > li[data-inventory-id="{i}"] .quest-map-row-open')
    cmd = lambda k: page.locator(f'[data-quest-command="{k}"]')
    page.screenshot(path=f"{out}-0-map.png")
    # A row still being searched for: clicking it asks to delete.
    row(pending).click(); yes(page); page.wait_for_timeout(2500)
    page.screenshot(path=f"{out}-1-pending.png")
    # Drop a found quest from its detail.
    row(drop).click(); page.wait_for_timeout(1500); expect(cmd("drop")).to_be_enabled(timeout=TIMEOUT); cmd("drop").click(); yes(page)
    page.wait_for_timeout(2500); page.screenshot(path=f"{out}-2-drop.png")
    # Present one to the friend.
    row(present).click(); page.wait_for_timeout(1500); expect(cmd("present")).to_be_enabled(timeout=TIMEOUT); cmd("present").click()
    pick = page.locator('[data-friend-action="present"]').first
    expect(pick).to_be_enabled(timeout=TIMEOUT); page.wait_for_timeout(1000); pick.click(); yes(page)
    page.wait_for_timeout(3000); page.screenshot(path=f"{out}-3-present.png")
    alert = page.locator("#login-alert")
    if alert.is_visible():
        log.append("alert " + alert.inner_text()); alert.get_by_role("button").first.click(); page.wait_for_timeout(1000)
    # Start one, then give it up.
    row(abort).click(); page.wait_for_timeout(1500); expect(cmd("start")).to_be_enabled(timeout=TIMEOUT); cmd("start").click()
    page.wait_for_timeout(6000); page.screenshot(path=f"{out}-4-started.png")
    if not cmd("quit").is_visible():
        row(abort).click(); page.wait_for_timeout(1500)
    expect(cmd("quit")).to_be_enabled(timeout=TIMEOUT); cmd("quit").click(); yes(page)
    page.wait_for_timeout(5000); page.screenshot(path=f"{out}-5-abort.png")
    b.close()
json.dump({"frames": frames, "errors": errors, "log": log}, open(f"{out}.json", "w"), indent=0)
print("frames", len(frames), "errors", errors, "log", log)
