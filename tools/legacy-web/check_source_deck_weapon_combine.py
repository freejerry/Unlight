#!/usr/bin/env python3
"""Verify the authored Deck weapon synthesis flow against isolated original Ruby."""

import argparse
import json
import struct
import zlib
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from check_source_deck_growth import observe_chain_audio
from check_source_hall_mutations import await_held_reply, close_hall, deliver_reply, hold_reply, open_hall, stage_box
from check_source_library import track_library_session_key
from check_source_lobby import TIMEOUT, avatar, capture, music, open_quest_fixture, player, query, wait_logout


def observe_synthesis(page):
    trace = {"key": None, "sent": [], "replies": []}

    def observe(socket):
        if urlsplit(socket.url).path != "/socket/12002":
            return
        pending = {"CS": bytearray(), "SC": bytearray()}

        def receive(direction, data):
            key = trace["key"]
            if not key or not isinstance(data, bytes):
                return
            queue = pending[direction]
            queue.extend(data)
            width = 2 if direction == "CS" else 4
            while len(queue) >= width:
                length = int.from_bytes(queue[:width], "big")
                end = width + length
                if len(queue) <= end:
                    break
                assert length >= 2 and queue[end] == 10
                body = bytes(value ^ key[index % len(key)] for index, value in enumerate(queue[width:end]))
                del queue[:end + 1]
                command = int.from_bytes(body[:2], "big")
                if direction == "CS" and command == 16:
                    (text_size,) = struct.unpack_from(">H", body, 2)
                    assert text_size == len(body) - 4
                    identities = list(map(int, body[4:].decode("ascii").split(",")))
                    trace["sent"].append({"physicalIds": identities, "bodyHex": body.hex()})
                if direction == "SC" and command == 66:
                    uncompressed = zlib.decompress(body[2:])
                    trace["replies"].append({"command": command, "bodyHex": body.hex(), "uncompressedHex": uncompressed.hex()})
                if direction == "SC" and command == 15:
                    success, card, inventory = struct.unpack(">Bii", body[2:])
                    trace["replies"].append({"command": command, "success": success, "cardId": card,
                                             "inventoryId": inventory, "bodyHex": body.hex()})

        socket.on("framesent", lambda data: receive("CS", data))
        socket.on("framereceived", lambda data: receive("SC", data))

    page.on("websocket", observe)
    return trace


def check_weapons(browser, args):
    ((player_id, flags),) = player(args.database, args.user)
    (original_profile,) = avatar(args.database, player_id)
    avatar_id = original_profile[0]
    assert flags == 0

    def inventory():
        return query(args.database, """
            SELECT i.id, i.card_id, i.weapon_type, i.level, i.exp, d.name, i.deck_position, i.card_position,
                i.combine_param1_str, i.combine_param2, i.combine_param3
            FROM chara_card_slot_inventories i JOIN chara_card_decks d ON d.id = i.chara_card_deck_id
            WHERE d.avatar_id = ? ORDER BY i.id
        """, avatar_id)

    before = inventory()
    normals = {row[1]: row for row in before if row[5] == "Binder"}
    assert set(normals) == {1, 5000, 5025}, before
    (equipped,) = [row for row in before if row[5] == "Deck 1"]
    assert equipped[1:8] == (208, 0, 1, 0, "Deck 1", 0, 0), equipped
    base = normals[1][0]

    def new_page():
        return browser.new_page(viewport={"width": 780, "height": 680}, device_scale_factor=1)

    def sign_in(page):
        stage, peers, errors = open_quest_fixture(page, f"http://127.0.0.1:{args.port}", player_id, args.user,
                                                  args.password_file.read_text().rstrip("\r\n"), startup_records=True)
        music(page, "lobby", "ulbgm02.mp3")
        deck = open_hall(stage, "deck", "#lobby-deck-view")
        expect(deck).to_have_attribute("data-slot-browse", "ready", timeout=TIMEOUT)
        deck.locator("#lobby-deck-tab-weapon").click()
        expect(deck).to_have_attribute("data-category", "weapon")
        return stage, peers, errors, deck

    page = new_page()
    trace = observe_synthesis(page)
    observe_chain_audio(page)
    stage, peers, errors, deck = sign_in(page)
    original_peers = tuple(peers)
    track_library_session_key(args.database, player_id, trace)
    stage_frame = stage.bounding_box()
    assert stage_frame and (stage_frame["width"], stage_frame["height"]) == (780, 680)
    scene = deck.locator("#lobby-deck-combine")
    entry = deck.locator("#lobby-deck-combine-open")
    back = deck.locator("#lobby-deck-back")
    submit = scene.locator("#lobby-deck-combine-submit")
    result = scene.locator("#lobby-deck-combine-result")
    presentation = scene.locator("#lobby-deck-combine-presentation")
    base_slot = scene.locator('[data-combine-slot="0"]')
    first_material = scene.locator('[data-combine-slot="1"]')
    alert = stage.locator("#login-alert[open]")

    def shot(label):
        page.mouse.move(stage_frame["x"] + 547, stage_frame["y"] + 653)
        capture(stage, args.screens, f"native-weapon-combine-{label}.png", animations="allow")

    def click_stage(x, y):
        page.mouse.click(stage_frame["x"] + x, stage_frame["y"] + y)

    def tile(card_id):
        return scene.locator(f'#lobby-deck-combine-binder button[data-card-id="{card_id}"]')

    def drag(source, x, y):
        box = source.bounding_box()
        assert box
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.mouse.down()
        page.mouse.move(stage_frame["x"] + x, stage_frame["y"] + y, steps=10)
        page.mouse.up()

    def enter():
        card = deck.locator(f'#lobby-deck-binder button[data-slot-inventory-id="{base}"]')
        card.click()
        expect(entry).to_be_visible(timeout=TIMEOUT)
        bounds = stage_box(stage, entry)
        assert all(abs(actual - source) < 0.1 for actual, source in zip(bounds, (591, 281, 146.1114, 54.0412))), bounds
        entry.click()
        expect(scene).to_be_visible(timeout=TIMEOUT)
        expect(base_slot).to_have_attribute("data-inventory-id", str(base), timeout=TIMEOUT)

    enter()
    shot("entry")
    drag(tile(5025), 165, 593)
    expect(alert).to_be_visible(timeout=TIMEOUT)
    expect(alert.locator("#login-alert-message")).to_have_text("此卡片與基底卡不合")
    shot("bad-material")
    alert.locator("#login-alert-ok").click()
    expect(alert).to_have_count(0)
    assert not trace["sent"] and not trace["replies"] and inventory() == before

    drag(tile(5000), 165, 593)
    expect(first_material).to_have_attribute("data-card-id", "5000")
    shot("material-before-reset")
    scene.locator("#lobby-deck-combine-reset").click()
    expect(submit).to_be_disabled()
    expect(tile(1)).to_be_visible()
    shot("reset")
    back.click()
    expect(scene).to_be_hidden(timeout=TIMEOUT)
    assert not trace["sent"] and not trace["replies"] and inventory() == before
    enter()

    steps = []
    latest_card = None
    for index, (material, level, exp) in enumerate(((5000, 1, 5), (5025, 3, 35)), 1):
        step_start = inventory()
        drag(tile(material), 165, 593)
        expect(first_material).to_have_attribute("data-card-id", str(material))
        expect(submit).to_be_enabled()
        shot(f"{index}-staged")
        assert inventory() == step_start and len(trace["sent"]) == index - 1
        if index == 1:
            hold_reply(page, 16, 15, 11)
        submit.click()
        if index == 1:
            await_held_reply(page, timeout=TIMEOUT)
            try:
                expect(presentation).to_be_hidden()
                expect(result).to_be_hidden()
                expect(back).to_be_disabled()
                expect(first_material).to_have_attribute("data-card-id", str(material))
                assert page.evaluate("window.qaGrowthChain.requested") == 0
                shot("1-same-socket-reply-held")
            finally:
                deliver_reply(page)
        expect(presentation).to_be_visible(timeout=TIMEOUT)
        assert len(trace["sent"]) == index and trace["sent"][-1]["physicalIds"] == [base, normals[material][0]]
        assert [reply["command"] for reply in trace["replies"]] == [66, 15] * index, trace["replies"]
        raw, confirmed = trace["replies"][-2:]
        assert confirmed["success"] == 1 and confirmed["inventoryId"] == base
        master = confirmed["cardId"]
        assert master in (9003, 9004, 9005) and (latest_card is None or latest_card == master)
        latest_card = master
        assert struct.unpack_from(">ii", bytes.fromhex(raw["uncompressedHex"])) == (base, master)
        created = presentation.locator("#lobby-deck-combine-created-weapon")
        expect(created).to_have_attribute("data-level", str(level))
        expect(created).to_have_attribute("data-exp", str(exp))
        expect(created.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
        actual = inventory()
        (weapon,) = [row for row in actual if row[0] == base]
        # The persisted inventory type remains the original value. Ruby's combined? uses EXP.
        assert weapon[1:8] == (master, normals[1][2], level, exp, "Binder", 0, 0), weapon
        assert actual == [weapon if row[0] == base else row for row in step_start if row[1] != material], actual
        page.wait_for_function("count => window.qaGrowthChain.playing >= count", arg=index, timeout=TIMEOUT)
        shot(f"{index}-presentation")
        expect(scene.locator("#lobby-deck-combine-presentation-ok")).to_be_enabled()
        click_stage(288, 613)
        expect(result).to_be_visible(timeout=TIMEOUT)
        if index == 2:
            expect(alert).to_have_attribute("data-kind", "lobby-deck-combine-notice", timeout=TIMEOUT)
            expect(alert.locator("#login-alert-title")).to_have_text("Level Up!!")
            expect(alert.locator("#login-alert-message")).to_have_text(
                "武器Lv提昇了2！\n合成參數的最大值提昇了2！\n追加被動技能數提昇了1！")
            assert stage_box(stage, alert) == [303, 265, 174, 150]
            expect(result.locator('img[src*="synthesis-level-up.png"]')).to_be_visible(timeout=TIMEOUT)
            shot("2-level-up")
            alert.locator("#login-alert-ok").click()
        expect(result.locator("#lobby-deck-combine-result-weapon .lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
        expect(result).to_have_attribute("data-exp-state", "complete", timeout=TIMEOUT)
        shot(f"{index}-comparison")
        expect(scene.locator("#lobby-deck-combine-result-ok")).to_be_enabled()
        click_stage(284, 619)
        expect(result).to_be_hidden(timeout=TIMEOUT)
        expect(base_slot).to_have_attribute("data-inventory-id", str(base))
        expect(base_slot).to_have_attribute("data-card-id", str(master))
        steps.append({"weapon": weapon, "materialInventoryId": normals[material][0], "wire": [raw, confirmed]})

    back.click()
    expect(scene).to_be_hidden(timeout=TIMEOUT)
    expect(deck.locator(f'#lobby-deck-binder button[data-slot-inventory-id="{base}"]')).to_have_attribute("data-card-id", str(latest_card))
    expect(deck.locator("#lobby-deck-slot-level")).to_have_text("-")
    expect(deck.locator("#lobby-deck-preview .lobby-deck-combine-face-level")).to_have_text("3")
    shot("back-to-binder")
    close_hall(stage, "deck", deck)
    after = inventory()
    assert len(after) == 2 and equipped in after and avatar(args.database, player_id) == [original_profile]
    assert tuple(peers) == original_peers and len(peers) == 4 and not any(peer.is_closed() for peer in peers) and not errors, errors
    page.reload(wait_until="domcontentloaded")
    wait_logout(page, args.database, player_id)
    page.close()

    page = new_page()
    stage, _, errors, deck = sign_in(page)
    restored = deck.locator(f'#lobby-deck-binder button[data-slot-inventory-id="{base}"]')
    expect(restored).to_have_attribute("data-card-id", str(latest_card))
    restored.click()
    expect(restored.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
    expect(deck.locator("#lobby-deck-slot-level")).to_have_text("-")
    expect(deck.locator("#lobby-deck-preview .lobby-deck-combine-face-level")).to_have_text("3")
    expect(deck.locator("#lobby-deck-combine-open")).to_be_visible()
    capture(stage, args.screens, "native-weapon-combine-relogin.png", animations="allow")
    close_hall(stage, "deck", deck)
    assert inventory() == after and not errors, errors
    if args.screens:
        proof = {"stage": [780, 680], "before": before, "after": after, "sent": trace["sent"],
                 "equipped": equipped, "phases": steps, "readAgainAfterLogin": True}
        (args.screens / "native-weapon-combine-proof.json").write_text(json.dumps(proof, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--user", required=True)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--screens", type=Path)
    args = parser.parse_args()
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tools:
        browser = tools.chromium.launch(executable_path="/usr/bin/chromium", args=[
            "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=1",
        ])
        try:
            check_weapons(browser, args)
        finally:
            browser.close()
    print("Original Ruby Deck weapon synthesis verified through level 3 and re-login")


if __name__ == "__main__":
    main()
