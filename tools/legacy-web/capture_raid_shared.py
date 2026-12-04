#!/usr/bin/env python3
"""Two new-client accounts on one Profound: the boss HP they fight is shared.

The finder gets a vortex from `raid-profound-fixture.rb` and the helper joins it by its code. The helper waits on
the Raid scene with the vortex selected while the finder plays a boss duel, then must see the finder's damage come in
(`sc_send_boss_damage`: numbers over the vortex, the Log line and the HP label) and start its own duel against the
lowered HP. The script prints both clients' HP readings next to ProfoundLog in the isolated Ruby database and asserts
they agree. Needs `run.py serve --raid` and a native gateway started with `--raid`.
"""
import argparse
import re
import sqlite3
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm
from capture_raid import grant_profounds


def open_raid(page, origin, name, password):
    stage = cm.login(page, origin, name, password)
    expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
    cm.close_news(page)
    page.locator("#lobby-raid-open").click()
    expect(page.locator("#lobby-raid")).to_have_attribute("data-phase", "ready", timeout=cm.TIMEOUT)
    page.wait_for_timeout(1500)
    return stage


def start_duel(page, turns):
    page.locator(".raid-vortex-hit >> nth=0").click()
    page.wait_for_timeout(800)
    page.locator("#lobby-raid-start").click()
    page.wait_for_timeout(800)
    page.locator("#lobby-raid-start-turn").click()
    page.locator(f"#lobby-raid-start-turns [role=option] >> nth={turns - 1}").click()
    page.locator("#lobby-raid-start-ok").click()


def hp_label(page):
    return page.locator(".raid-info-hp").inner_text()


def logged_damage(database, profound):
    with sqlite3.connect(database) as db:
        rows = db.execute("select avatar_id, damage from profound_logs where profound_id = ?", (profound,)).fetchall()
    return sum(damage for _, damage in rows), rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--roster", default="1")
    parser.add_argument("--profound", default="1,1", help="MAP,COUNT[,DATA_ID] for the finder's vortex")
    parser.add_argument("--turns", type=int, default=3, help="Turns picked on the start panel")
    parser.add_argument("--play", type=int, default=300, help="Seconds the finder's duel may take")
    parser.add_argument("--watch", type=float, default=25, help="Seconds the helper is watched after the duel")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    server = (args.server / "app/server").resolve()
    database = server / "data/game_dev2.db"
    args.out.mkdir(parents=True, exist_ok=True)
    origin = f"http://127.0.0.1:{args.port}"
    accounts = {role: ("rs" + token_hex(4), token_hex(8)) for role in ("finder", "helper")}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium)
        pages = {}
        for role in accounts:
            page = browser.new_context(viewport={"width": 780, "height": 680}, device_scale_factor=1).new_page()
            page.on("pageerror", lambda error, role=role: print(role, "pageerror", str(error)[:300], flush=True))
            pages[role] = page
        for role, (name, password) in accounts.items():
            cm.register(pages[role], origin, name, password)
            print(role, cm.seed(server, name, "共享" + token_hex(2).translate(cm.DIGITS),
                                [int(card) for card in args.roster.split(",")]), flush=True)
        granted = grant_profounds(server, accounts["finder"][0], args.profound.split(","))
        print("granted", granted, flush=True)
        profound = int(re.search(r":profound=>(\d+)", granted).group(1))
        code = re.search(r':hash=>"([^"]+)"', granted).group(1)
        finder, helper = pages["finder"], pages["helper"]
        stages = {role: open_raid(pages[role], origin, *accounts[role]) for role in accounts}

        helper.locator("#lobby-raid-code").click()
        helper.locator("#lobby-raid-code-input").fill(code)
        helper.locator("#lobby-raid-code-confirm").click()
        helper.wait_for_timeout(2500)
        print("helper count", helper.locator("#lobby-raid-count").inner_text(), "hp", hp_label(helper), flush=True)
        stages["helper"].screenshot(path=str(args.out / "01-helper-joined.png"))
        before = hp_label(helper)

        start_duel(finder, args.turns)
        expect(stages["finder"]).to_have_attribute("data-screen", "raid-duel", timeout=cm.TIMEOUT)
        finished = cm.play_to_finish({"finder": finder}, args.out, seconds=args.play, aggressive=True)
        print("finder finished", finished, "opponent hp", finder.locator("#quest-battle-opponent-hp strong").inner_text(), flush=True)
        total, rows = logged_damage(database, profound)
        print("ProfoundLog", rows, "total", total, flush=True)
        assert total > 0, "the finder's duel logged no damage"

        # The helper sees the finder's hits through its own HP polling.
        seen = []
        for index in range(int(args.watch / 0.5)):
            helper.wait_for_timeout(500)
            labels = helper.locator(".raid-vortex-damage").all_inner_texts()
            if labels and len(seen) < 6:
                stages["helper"].screenshot(path=str(args.out / f"02-helper-damage-{len(seen):02d}.png"))
            if labels:
                seen.append((index / 2, labels, hp_label(helper)))
        after = hp_label(helper)
        log = helper.locator(".raid-chat-box >> nth=0").locator(".raid-chat-log").inner_text().splitlines()
        stages["helper"].screenshot(path=str(args.out / "03-helper-after.png"))
        print("helper damage", seen, flush=True)
        print("helper hp", before, "->", after, "log", log, flush=True)
        now, maximum = (int(value) for value in after.split("/"))
        assert maximum - now == total, (after, total)
        assert seen, "no damage number shown to the helper"

        # Back from the result, the finder reads the same HP.
        for _ in range(20):
            if stages["finder"].get_attribute("data-screen") == "raid":
                break
            ok = finder.locator("#quest-battle-result-ok")
            if ok.count() and ok.is_visible() and ok.is_enabled():
                ok.click()
            finder.wait_for_timeout(1500)
        finder.locator(".raid-vortex-hit >> nth=0").click()
        finder.wait_for_timeout(1500)
        print("finder hp", hp_label(finder), flush=True)
        assert hp_label(finder) == after, (hp_label(finder), after)

        # The helper's own duel opens on the shared HP.
        start_duel(helper, 1)
        expect(stages["helper"]).to_have_attribute("data-screen", "raid-duel", timeout=cm.TIMEOUT)
        opponent = helper.locator("#quest-battle-opponent-hp strong")
        expect(opponent).to_have_text(str(now), timeout=cm.TIMEOUT)
        helper.wait_for_timeout(1500)
        stages["helper"].screenshot(path=str(args.out / "04-helper-duel.png"))
        print("helper duel opponent hp", opponent.inner_text(), flush=True)
        browser.close()


if __name__ == "__main__":
    main()
