"""Write a selectable-reward notice (type 26) for a new account and claim its second choice in the lobby.

Usage: python3 -B tools/legacy-web/capture_lobby_selectable.py OUT RUBY_WORK_DIR ACHIEVEMENT_ID
"""
import sys, subprocess
from pathlib import Path
from secrets import token_hex
sys.path.insert(0, "/home/user/unlight/tools/legacy-web")
from playwright.sync_api import sync_playwright
import capture_match_3v3 as cm
import capture_raid as cr
out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
server = (Path(sys.argv[2]) / "app/server").resolve(); aid = sys.argv[3]
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/opt/pw-browsers/chromium")
    page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
    page.on("console", lambda m: print("C", m.type, m.text[:200]) if m.type in ("error", "warning") else None)
    name, password = "se" + token_hex(4), token_hex(8)
    cm.register(page, "http://127.0.0.1:4392", name, password)
    for a in range(4):
        try: print(cm.seed(server, name, "選擇" + token_hex(2).translate(cm.DIGITS), [1])); break
        except subprocess.CalledProcessError:
            if a == 3: raise
    print(cr.grant_profounds(server, name, ["1"], notices=f"26:{aid}"))
    cm.login(page, "http://127.0.0.1:4392", name, password)
    d = page.locator("#lobby-achievement-notice")
    for i in range(40):
        page.wait_for_timeout(500)
        if d.count() and d.get_attribute("data-kind") == "selectable-achievement" and d.get_attribute("data-state") == "ready": break
        n = page.locator("#lobby-news-close")
        if n.count() and n.is_visible(): n.click()
        ok = page.locator('#lobby-achievement-notice[data-state="ready"]:not([data-kind="selectable-achievement"]) #lobby-achievement-notice-ok')
        if ok.count() and ok.is_visible(): ok.click()
    print("state", d.evaluate("n => JSON.stringify(n.dataset)") if d.count() else None)
    page.screenshot(path=str(out / f"sel-{aid}-1.png"))
    d.locator('[role="combobox"]').click(); page.wait_for_timeout(400)
    page.screenshot(path=str(out / f"sel-{aid}-2.png"))
    d.locator('[role="option"]').nth(1).click(); page.wait_for_timeout(2500)
    page.screenshot(path=str(out / f"sel-{aid}-3.png"))
    d.locator("#lobby-achievement-notice-ok").click(); page.wait_for_timeout(4000)
    print("after", d.evaluate("n => JSON.stringify(n.dataset)") if d.count() else None)
    page.screenshot(path=str(out / f"sel-{aid}-4.png"))
    browser.close()
