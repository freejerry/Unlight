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
from capture_raid import grant_profounds, open_raid_entry


def open_raid(page, origin, name, password):
    stage = cm.login(page, origin, name, password)
    expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
    cm.close_news(page)
    open_raid_entry(page)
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


def set_copy_type(finder, index):
    """The finder's code panel: pick a copy permission (0 no limit, 1 finder only, 2 finder and friends) and save."""
    finder.locator("#lobby-raid-url").click()
    expect(finder.locator("#lobby-raid-copy-panel")).to_be_visible(timeout=cm.TIMEOUT)
    finder.locator("#lobby-raid-copy-type").click()
    finder.locator(f"#lobby-raid-copy-types [role=option] >> nth={index}").click()
    finder.locator("#lobby-raid-copy-change").click()
    finder.wait_for_timeout(1500)


def check_permissions(finder, helper, stages, out, code):
    """RaidDataServer#cs_request_profound_hash: only the finder, everyone (0) or the finder's friends (2) get the code;
    anyone else gets ERROR_PRF_CANT_HASH_COPY, which BaseCtrl.errorAlert shows."""
    finder.locator(".raid-vortex-hit >> nth=0").click()
    helper.locator(".raid-vortex-hit >> nth=0").click()
    finder.wait_for_timeout(800)
    for index, (copy_type, allowed) in enumerate([(1, False), (2, False), (0, True)]):
        set_copy_type(finder, copy_type)
        helper.locator("#lobby-raid-url").click()
        helper.wait_for_timeout(2000)
        stages["helper"].screenshot(path=str(out / f"00-permission-{copy_type}.png"))
        alert = helper.locator("#login-alert")
        panel = helper.locator("#lobby-raid-copy-panel")
        shown = alert.is_visible() and alert.inner_text().replace("\n", " ")
        print("copy type", copy_type, "alert", shown, "panel", panel.is_visible() and panel.get_attribute("data-hash"),
              "owner", panel.get_attribute("data-owner"), flush=True)
        if allowed:
            assert panel.is_visible() and panel.get_attribute("data-hash") == code and panel.get_attribute("data-owner") == "false"
            helper.locator("#lobby-raid-copy-close").click()
        else:
            assert shown and "目前代碼無法複製。" in shown, shown
            helper.locator("#login-alert button").click()
        helper.wait_for_timeout(800)


def back_to_raid(page, stage):
    """Close the boss duel's result and wait for the Raid scene."""
    for _ in range(30):
        if stage.get_attribute("data-screen") == "raid":
            break
        ok = page.locator("#quest-battle-result-ok")
        if ok.count() and ok.is_visible() and ok.is_enabled():
            ok.click()
        page.wait_for_timeout(1500)
    expect(page.locator("#lobby-raid")).to_have_attribute("data-phase", "ready", timeout=cm.TIMEOUT)
    page.wait_for_timeout(2000)


def hp_label(page):
    return page.locator(".raid-info-hp").inner_text()


def logged_damage(database, profound):
    with sqlite3.connect(database) as db:
        rows = db.execute("select avatar_id, damage from profound_logs where profound_id = ?", (profound,)).fetchall()
    # ProfoundLog.get_all_damage: avatar rows are damage, avatar_id 0 rows are the boss healing itself.
    return sum(damage if avatar > 0 else -damage for avatar, damage in rows), rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--roster", default="1")
    parser.add_argument("--profound", default="1,1", help="MAP,COUNT[,DATA_ID] for the finder's vortex")
    parser.add_argument("--turns", type=int, default=6, help="Turns picked on the start panel")
    parser.add_argument("--play", type=int, default=300, help="Seconds each of the finder's duels may take")
    parser.add_argument("--duels", type=int, default=5, help="Boss duels the finder may fight until one logs damage")
    parser.add_argument("--watch", type=float, default=25, help="Seconds the helper is watched after the duel")
    parser.add_argument("--permissions", action="store_true",
                        help="Before the duel, check the code button's copy permission: owner only and friends only refuse"
                             " the helper (not a friend), no limit shows the helper the code")
    parser.add_argument("--finished-start", action="store_true",
                        help="Mark the vortex defeated behind the helper's back, then press start: the server refuses"
                             " (ERROR_PRF_FINISHED) and the scene must take the mouse back")
    parser.add_argument("--no-duel", action="store_true", help="Stop after the permission check")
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
            seeded = cm.seed(server, name, "共享" + token_hex(2).translate(cm.DIGITS), [int(card) for card in args.roster.split(",")])
            print(role, seeded, flush=True)
            # Enough AP for every duel the finder may need (each takes turns x the vortex level).
            with sqlite3.connect(database) as db:
                db.execute("update avatars set energy = 99, energy_max = 99 where id = ?",
                           (int(seeded.split(":avatar=>", 1)[1].split(",", 1)[0]),))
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

        if args.finished_start:
            helper.locator(".raid-vortex-hit >> nth=0").click()
            with sqlite3.connect(database) as db:
                db.execute("update profounds set state = 2 where id = ?", (profound,))  # PRF_ST_FINISH
            start_duel(helper, 1)
            helper.wait_for_timeout(2500)
            stages["helper"].screenshot(path=str(args.out / "00-finished-start.png"))
            alert = helper.locator("#login-alert")
            text = alert.is_visible() and alert.inner_text().replace("\n", " ")
            print("finished start", stages["helper"].get_attribute("data-screen"), "alert", text, flush=True)
            assert text and "戰鬥已經結束" in text, text
            helper.locator("#login-alert button").click()
            helper.wait_for_timeout(1000)
            print("phase", helper.locator("#lobby-raid").get_attribute("data-phase"), flush=True)
            helper.locator("#lobby-raid-start").click()
            helper.wait_for_timeout(800)
            assert helper.locator("#lobby-raid-start-ok").is_visible(), "the scene did not take the mouse back"
            browser.close()
            return
        if args.permissions:
            check_permissions(finder, helper, stages, args.out, code)
            if args.no_duel:
                browser.close()
                return
        # The helper's HP polling can bring the hits while the finder still fights: note every damage number shown.
        helper.evaluate("""() => { window.__damageSeen = [];
          new MutationObserver(() => { for (const node of document.querySelectorAll('.raid-vortex-damage')) {
            if (node.dataset.noted) continue; node.dataset.noted = '1';
            window.__damageSeen.push([Math.round(performance.now()), node.textContent,
              document.querySelector('.raid-info-hp')?.textContent]); } })
            .observe(document.querySelector('#lobby-raid'), { childList: true, subtree: true }); }""")
        # A weak deck may land no hit in a short duel; the finder fights again until the log has damage.
        for duel in range(args.duels):
            if duel:
                back_to_raid(finder, stages["finder"])
            start_duel(finder, args.turns)
            expect(stages["finder"]).to_have_attribute("data-screen", "raid-duel", timeout=cm.TIMEOUT)
            finished = cm.play_to_finish({"finder": finder}, args.out, seconds=args.play, aggressive=True)
            print("finder duel", duel + 1, "finished", finished, "opponent hp",
                  finder.locator("#quest-battle-opponent-hp strong").inner_text(), flush=True)
            total, rows = logged_damage(database, profound)
            print("ProfoundLog", rows, "total", total, flush=True)
            if total > 0:
                break
        assert total > 0, f"{args.duels} duels of the finder logged no damage"

        # The helper sees the finder's hits through its own HP polling.
        shots = 0
        for index in range(int(args.watch / 0.5)):
            helper.wait_for_timeout(500)
            if helper.locator(".raid-vortex-damage").count() and shots < 6:
                stages["helper"].screenshot(path=str(args.out / f"02-helper-damage-{shots:02d}.png"))
                shots += 1
        seen = helper.evaluate("window.__damageSeen")
        after = hp_label(helper)
        log = helper.locator(".raid-chat-box >> nth=0").locator(".raid-chat-log").inner_text().splitlines()
        stages["helper"].screenshot(path=str(args.out / "03-helper-after.png"))
        print("helper damage", seen, flush=True)
        print("helper hp", before, "->", after, "log", log, flush=True)
        now, maximum = (int(value) for value in after.split("/"))
        assert maximum - now == total, (after, total)
        assert seen, "no damage number shown to the helper"

        # Back from the result, the finder reads the same HP.
        back_to_raid(finder, stages["finder"])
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
