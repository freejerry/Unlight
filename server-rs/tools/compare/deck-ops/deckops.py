#!/usr/bin/env python3
"""Deck CARD+1 copy, rename and reset through the new client; records decrypted Lobby frames."""
import json, sys, sqlite3, time
from urllib.parse import urlsplit
sys.path.insert(0, "/tmp/fe-latest/tools/legacy-web")
from playwright.sync_api import expect, sync_playwright
from check_source_lobby import ENTRY, TIMEOUT, screen
from check_source_hall_mutations import open_hall

port, db, user, out = int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
key = bytes.fromhex(sqlite3.connect(db).execute("select session_key from players where name=?", (user,)).fetchone()[0] or "00")
frames = []

def watch(socket):
    path = urlsplit(socket.url).path
    if path != "/socket/12002":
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

with sync_playwright() as t:
    b = t.chromium.launch(executable_path="/usr/bin/chromium", args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    page = b.new_page(viewport={"width": 780, "height": 680})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("websocket", watch)
    origin = f"http://127.0.0.1:{port}"
    page.goto(origin + ENTRY, wait_until="domcontentloaded")
    stage = page.locator("#stage")
    expect(stage).to_have_attribute("data-entry", "ready", timeout=TIMEOUT)
    page.locator("#username").fill(user); page.locator("#password").fill("playpass1"); page.locator("#login-submit").click()
    screen(stage, "lobby")
    # The login news, then any Record dialogs (achievement notices), as a player closes them.
    page.wait_for_timeout(3000)
    for _ in range(12):
        close = page.locator("#lobby-news-close")
        ok = page.get_by_role("dialog").get_by_role("button", name="OK")
        if close.is_visible():
            close.click()
        elif ok.count() and ok.first.is_visible():
            ok.first.click()
        else:
            break
        page.wait_for_timeout(1500)
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    page.wait_for_timeout(1500)
    page.screenshot(path=f"{out}-1-deck.png")
    # CARD+1: pick the binder card 1, press the dupe plate and YES.
    card = deck.locator('#lobby-deck-binder [data-card-id="1"]').first
    card.click(); page.wait_for_timeout(800)
    dupe = deck.locator("#lobby-deck-dupe")
    expect(dupe).to_be_visible(timeout=TIMEOUT)
    count = deck.locator("#lobby-deck-dupe-count").inner_text()
    dupe.click()
    yes = page.locator("#lobby-deck-dupe-confirm-yes"); expect(yes).to_be_visible(timeout=TIMEOUT); yes.click()
    page.wait_for_timeout(3000)
    page.screenshot(path=f"{out}-2-dupe.png")
    alert = page.locator("#login-alert")
    msg = alert.inner_text() if alert.is_visible() else ""
    if alert.is_visible():
        alert.get_by_role("button").first.click(); page.wait_for_timeout(1500)
    count2 = deck.locator("#lobby-deck-dupe-count").inner_text()
    # Rename: click the name field, type, Enter.
    name = deck.locator("#lobby-deck-name input")
    name.click(); page.keyboard.type('New,"Deck'); page.keyboard.press("Enter")
    page.wait_for_timeout(2000)
    page.screenshot(path=f"{out}-3-rename.png")
    # Reset: the reset plate, then Back saves the removals.
    deck.locator("#lobby-deck-delete").click(); page.wait_for_timeout(1500)
    page.screenshot(path=f"{out}-4-reset.png")
    deck.locator("#lobby-deck-back").click()
    screen(stage, "lobby"); page.wait_for_timeout(4000)
    page.screenshot(path=f"{out}-5-lobby.png")
    b.close()
json.dump({"frames": frames, "errors": errors, "counts": [count, count2], "message": msg}, open(f"{out}.json", "w"), indent=0)
print("frames", len(frames), "errors", errors, "counts", count, count2)
