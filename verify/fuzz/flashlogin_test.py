import sys, time
from playwright.sync_api import sync_playwright
SX, SY = 60, 40
port, user, out = int(sys.argv[1]), sys.argv[2], sys.argv[3]
def at(p, x, y, w=500):
    p.mouse.click(SX + x, SY + y); p.wait_for_timeout(w)
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/opt/pw-browsers/chromium", args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"],
                           ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
    p = b.new_context(viewport={"width": 900, "height": 760}, service_workers="block").new_page()
    p.goto(f"http://127.0.0.1:{port}/"); p.get_by_role("button", name="開始遊戲").click()
    p.wait_for_timeout(25000)
    m = p.locator("ruffle-player #hardware-acceleration-modal:not(.hidden)")
    if m.is_visible(): m.locator(".close-modal").click()
    p.screenshot(path=f"{out}-0title.png")
    at(p, 632, 88); p.keyboard.type(user, delay=60); at(p, 632, 121); p.keyboard.type("pw" + user, delay=60)
    at(p, 614, 154, 35000); p.screenshot(path=f"{out}-1login.png")
    at(p, 380, 540, 3000); p.screenshot(path=f"{out}-2lobby.png")
    at(p, 272, 250, 20000); p.screenshot(path=f"{out}-3duel.png")
    at(p, 95, 78, 15000); p.screenshot(path=f"{out}-4channel.png")
