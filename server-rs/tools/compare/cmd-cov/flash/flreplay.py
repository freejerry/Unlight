#!/usr/bin/env python3
"""Keep one Ruffle session of the original Unlight.swf open and run commands appended to cmd.txt.
Commands: click X Y [waitms] | type TEXT | key NAME | wait MS | shot NAME | move X Y | quit"""
import sys, time
from pathlib import Path
sys.path.insert(0, "/tmp/fe-latest/tools/legacy-web")
from playwright.sync_api import sync_playwright
import check_browser as cb

OUT = Path(sys.argv[2]); OUT.mkdir(parents=True, exist_ok=True); CMD = OUT / "cmd.txt"; LOG = OUT / "driver.log"
SX, SY = 60, 40
origin = "http://127.0.0.1:" + sys.argv[1]
CMD.write_text(Path(sys.argv[3]).read_text() if len(sys.argv) > 3 else "")
def log(*a):
    with LOG.open("a") as f: print(*a, file=f, flush=True)
with sync_playwright() as tool:
    browser = tool.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"], ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
    context = browser.new_context(viewport={"width": 900, "height": 760}, service_workers="block")
    page = context.new_page()
    cb.route_original_debug_bridge(page, origin)
    page.on("console", lambda m: log("console", m.text[:300]))
    page.goto(origin + "/")
    page.get_by_role("button", name="開始遊戲").click()
    page.wait_for_timeout(25000)
    modal = page.locator("ruffle-player #hardware-acceleration-modal:not(.hidden)")
    if modal.is_visible():
        modal.locator(".close-modal").click()
    log("ready")
    done = 0
    while True:
        lines = CMD.read_text().splitlines()
        if len(lines) <= done:
            page.wait_for_timeout(300); continue
        line = lines[done]; done += 1
        p = line.split(" ", 1); c = p[0]; a = p[1] if len(p) > 1 else ""
        try:
            if c == "click":
                v = a.split(); page.mouse.click(SX + int(v[0]), SY + int(v[1])); page.wait_for_timeout(int(v[2]) if len(v) > 2 else 500)
            elif c == "move":
                v = a.split(); page.mouse.move(SX + int(v[0]), SY + int(v[1])); page.wait_for_timeout(300)
            elif c == "type": page.keyboard.type(a, delay=60)
            elif c == "key": page.keyboard.press(a)
            elif c == "wait": page.wait_for_timeout(int(a))
            elif c == "shot": page.locator("#stage").screenshot(path=str(OUT / (a + ".png")))
            elif c == "quit": break
            log("done", done, line)
        except Exception as e:
            log("error", done, line, repr(e)[:300])
    browser.close()
