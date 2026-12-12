#!/usr/bin/env python3
"""Check that the source-login client keeps its clocks moving while its window gets no animation frames.

Flash runs on in a hidden window. A minimized Chromium window stops delivering frames, like a hidden tab, so this
check minimizes the window and counts frame callbacks, timers and a Web Animation.
"""
import argparse

from playwright.sync_api import sync_playwright

PROBE = """() => {
  window.probe = { frames: 0, animation: 'pending', timeout: 0, interval: 0, cleared: 'kept' };
  const frame = () => { window.probe.frames += 1; requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
}"""

HIDDEN = """() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  const node = document.createElement('div');
  document.body.append(node);
  node.animate([{ opacity: 0 }, { opacity: 1 }], 400).finished.then(() => { window.probe.animation = 'finished'; });
  const ids = [setTimeout(() => { window.probe.timeout += 1; }, 100), setInterval(() => { window.probe.interval += 1; }, 100)];
  const dropped = setTimeout(() => { window.probe.cleared = 'ran'; }, 100);
  clearTimeout(dropped);
  window.probe.ids = ids;
  return ids;
}"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=4392)
    args = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path="/opt/pw-browsers/chromium")
        context = browser.new_context()
        page = context.new_page()
        page.goto(f"http://127.0.0.1:{args.port}/source-login/?lang=zh")
        page.evaluate(PROBE)
        page.wait_for_timeout(1000)
        visible = page.evaluate("window.probe.frames")
        assert visible >= 20, f"visible frames: {visible}"
        cdp = context.new_cdp_session(page)
        window = cdp.send("Browser.getWindowForTarget")["windowId"]
        cdp.send("Browser.setWindowBounds", {"windowId": window, "bounds": {"windowState": "minimized"}})
        page.wait_for_timeout(500)
        before = page.evaluate("window.probe.frames")
        ids = page.evaluate(HIDDEN)
        assert all(value > 2 ** 30 for value in ids), f"hidden timers must run on the worker: {ids}"
        page.wait_for_timeout(2000)
        probe = page.evaluate("window.probe")
        frames = probe["frames"] - before
        assert frames >= 20, f"frames while minimized in 2 s: {frames}"
        assert probe["animation"] == "finished", probe
        assert probe["timeout"] == 1 and probe["interval"] >= 10 and probe["cleared"] == "kept", probe
        page.evaluate("() => { clearInterval(window.probe.ids[1]); window.probe.interval = 0; }")
        page.wait_for_timeout(400)
        assert page.evaluate("window.probe.interval") == 0
        cdp.send("Browser.setWindowBounds", {"windowId": window, "bounds": {"windowState": "normal"}})
        page.evaluate("() => { delete document.hidden; }")
        page.wait_for_timeout(500)
        restored = page.evaluate("[window.probe.frames, setTimeout(() => {}, 0) < 2 ** 30]")
        page.wait_for_timeout(1000)
        assert page.evaluate("window.probe.frames") - restored[0] >= 20 and restored[1], restored
        print(f"visible {visible} frames/s; minimized {frames} frames in 2 s; animation {probe['animation']}; "
              f"hidden timers {probe['timeout']}+{probe['interval']}")
        browser.close()


if __name__ == "__main__":
    main()
