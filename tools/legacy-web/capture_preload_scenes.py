#!/usr/bin/env python3
"""Record which files the source-login client requests in each scene, for build_preload_manifest.py.

Registers a disposable account through check_source_lobby's account flow (which searches the first Quest), logs in
again under emulated latency, opens the Quest map, starts Quest 1 and clicks its first land. The page records every
resource it loads and the moments the screen changed, the duel element appeared, the hand was dealt and every
dealt card face was drawn. The preload manifest is refused for the capture, so the requests show what each scene
asks for by itself. Also prints how long the dealt hand waited for its faces.

    python3 -B tools/legacy-web/capture_preload_scenes.py --port 4392 \\
      --database <ruby work dir>/app/server/data/game_dev2.db --out /tmp/preload-capture.json
"""
import argparse
import json
import sys
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_source_lobby as qa  # noqa: E402

RECORDER = r"""
(() => {
  performance.setResourceTimingBufferSize(20000);
  const log = window.qaPreloadScenes = { marks: [] };
  const now = () => Math.round(performance.now());
  new MutationObserver(() => {
    const screen = document.querySelector('#stage')?.dataset.screen;
    if (screen && !log.marks.some(([name]) => name === `screen:${screen}`)) log.marks.push([`screen:${screen}`, now()]);
    if (!log.battle && document.querySelector('#quest-map-battle')) log.marks.push(['battle-element', log.battle = now()]);
    const faces = document.querySelectorAll('.quest-battle-hand-card canvas');
    if (faces.length && !log.dealt) log.marks.push(['hand-cards', log.dealt = now()]);
    if (faces.length && !log.drawn && [...faces].every(face => face.getAttribute('role') === 'img')) {
      log.marks.push(['hand-painted', log.drawn = now()]);
    }
  }).observe(document, { subtree: true, childList: true, attributes: true });
})();
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--database", type=lambda name: Path(name).resolve(), required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--latency-ms", type=int, default=200, help="Emulated round trip added to every request")
    parser.add_argument("--with-preload", action="store_true", help="Keep the preload manifest (to measure it)")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    qa.TIMEOUT = 90_000
    expect.set_options(timeout=60_000)
    secrets = []
    qa.token_hex = lambda size: (secrets.append(token_hex(size)), secrets[-1])[1]
    with sync_playwright() as tool:
        browser = tool.chromium.launch(executable_path=args.chromium,
                                       args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="reduce")
        qa.check(page, origin, args.database, None, qa.STARTER_CHOICES[0], verify_login_rose=False)
        page.close()
        name, password = "flowqa" + secrets[0], secrets[1]
        ((player_id, _),) = qa.player(args.database, name)
        ((avatar_id, *_),) = qa.avatar(args.database, player_id)
        page = browser.new_page(viewport={"width": 780, "height": 680})
        page.add_init_script(RECORDER)
        if not args.with_preload:
            page.route("**/preload-manifest.json", lambda route: route.abort())
        if args.latency_ms:
            network = page.context.new_cdp_session(page)
            network.send("Network.enable")
            network.send("Network.emulateNetworkConditions", {
                "offline": False, "latency": args.latency_ms,
                "downloadThroughput": 4_000_000, "uploadThroughput": 1_000_000,
            })
        stage, _, _ = qa.open_quest_fixture(page, origin, player_id, name, password)
        (quest,) = qa.quest_inventory(args.database, avatar_id)
        page.locator("#lobby-quest-load").click()
        qa.screen(stage, "quest-map")
        expect(page.locator("#quest-map-view")).to_have_attribute("data-state", "ready", timeout=qa.TIMEOUT)
        page.locator(f'#quest-map-inventory > li[data-inventory-id="{quest[0]}"] .quest-map-row-open').click()
        detail = page.locator("#quest-map-detail")
        expect(detail).to_have_attribute("data-quest-status", "1")
        detail.locator('[data-quest-command="start"]').click()
        expect(detail).to_have_attribute("data-quest-status", "2", timeout=qa.TIMEOUT)
        page.evaluate("() => window.qaPreloadScenes.marks.push(['click-land', Math.round(performance.now())])")
        detail.locator('button.quest-map-detail-land[data-slot="1"]').click()
        page.wait_for_function("() => window.qaPreloadScenes.drawn", timeout=120_000)
        page.wait_for_timeout(3000)
        capture = page.evaluate("""() => ({
          marks: window.qaPreloadScenes.marks,
          res: performance.getEntriesByType('resource')
            .map(entry => [entry.name.replace(location.origin, ''), Math.round(entry.startTime), Math.round(entry.responseEnd)]),
        })""")
        browser.close()
    args.out.write_text(json.dumps(capture, indent=0) + "\n")
    marks = dict(capture["marks"])
    print(f"Lobby at {marks['screen:lobby']} ms; land click to hand {marks['hand-cards'] - marks['click-land']} ms; "
          f"hand faces drawn {marks['hand-painted'] - marks['hand-cards']} ms after the deal.")


if __name__ == "__main__":
    main()
