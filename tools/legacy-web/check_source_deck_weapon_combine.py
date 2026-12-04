#!/usr/bin/env python3
"""Verify the authored Deck weapon synthesis flow against isolated original Ruby."""

import argparse
import json
import re
import struct
import zlib
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from check_source_deck_combined_weapon_slot import observe_profile, packed_slots, physical_row, sign_out, weapon_tab
from check_source_deck_growth import observe_chain_audio
from check_source_hall_mutations import (added_slot_cards, await_held_reply, close_hall, deliver_reply, hold_reply,
                                         observe_mutations, open_hall, packet, save_deck_edit, snapshot, stage_box, track_sends, wire, wire_since)
from check_source_hall_mutations import drag as drag_to_stage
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


def check_level_up_notice(stage, alert, message):
    expect(alert.locator("#login-alert-title")).to_have_text("Level Up!!", timeout=TIMEOUT)
    text = alert.locator("#login-alert-message")
    expect(text).to_have_text(message)
    assert stage_box(stage, alert) == [303, 265, 174, 150]
    _, top, _, height = stage_box(stage, text)
    assert abs(top + height / 2 - 344) < 0.1, (top, height)
    assert stage_box(stage, alert.locator("#login-alert-ok")) == [358, 383, 64, 22]


def open_synthesis_fixture(browser, args, player_id, *, observe_exchange=False, observe_placement=False):
    origin = f"http://127.0.0.1:{args.port}"
    password = args.password_file.read_text().rstrip("\r\n")
    page = browser.new_page(viewport={"width": 780, "height": 680}, device_scale_factor=1)
    observe_profile(page, origin)
    if observe_placement:
        observe_mutations(page, origin)
    trace = observe_synthesis(page) if observe_exchange else None
    if observe_exchange:
        observe_chain_audio(page)
    stage, peers, errors = open_quest_fixture(page, origin, player_id, args.user, password, startup_records=True)
    assert len(peers) == 4 and all(not peer.is_closed() for peer in peers) and not errors, errors
    if observe_exchange:
        track_library_session_key(args.database, player_id, trace)
    if observe_placement:
        track_sends(page)
    music(page, "lobby", "ulbgm02.mp3")
    return page, stage, peers, errors, trace, page.evaluate("window.qaCombinedSlotProfile")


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
    assert all(row[6:8] == (0, 0) for row in normals.values()), before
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
    # Flash returns the mineral before the base at the same Binder seat and saves on reentry.
    reopened_ranks = {row[1]: row[7] for row in inventory() if row[5] == "Binder"}
    assert reopened_ranks == {5025: 0, 5000: 1, 1: 2}, reopened_ranks
    base_rank = reopened_ranks[1]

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
        # Synthesis updates the base in place, keeping its Binder rank and inventory type.
        assert weapon[1:8] == (master, normals[1][2], level, exp, "Binder", 0, base_rank), weapon
        assert actual == [weapon if row[0] == base else row for row in step_start if row[1] != material], actual
        page.wait_for_function("count => window.qaGrowthChain.playing >= count", arg=index, timeout=TIMEOUT)
        shot(f"{index}-presentation")
        expect(scene.locator("#lobby-deck-combine-presentation-ok")).to_be_enabled()
        click_stage(288, 613)
        expect(result).to_be_visible(timeout=TIMEOUT)
        if index == 2:
            expect(alert).to_have_attribute("data-kind", "lobby-deck-combine-notice", timeout=TIMEOUT)
            check_level_up_notice(stage, alert,
                "武器Lv提昇了2！\n合成參數的最大值提昇了2！\n追加被動技能數提昇了1！")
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
    assert [row for row in after if row[0] == base] == [(*weapon[:7], 0, *weapon[8:])], after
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
        proof = {"stage": [780, 680], "before": before, "reopenedBinderRanks": reopened_ranks, "after": after, "sent": trace["sent"],
                 "equipped": equipped, "phases": steps, "readAgainAfterLogin": True}
        (args.screens / "native-weapon-combine-proof.json").write_text(json.dumps(proof, indent=2) + "\n")


def check_purchased_weapon_material(browser, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    avatar_id = profile[0]
    assert flags == 0 and profile[3:7] == (1000, 0, 5, 5)
    origin = f"http://127.0.0.1:{args.port}"
    password = args.password_file.read_text().rstrip("\r\n")

    def stored():
        return snapshot(args, avatar_id, player_id)

    before = stored()
    (base,) = [row for row in before["slots"] if row[3] == 9005]
    (protected,) = [row for row in before["slots"] if row[3] == 1]
    assert len([row for row in before["slots"] if row[2] == 0]) == 2 and base == ("Binder", base[1], 0, 9005, 0, 0)
    assert protected == ("Deck 1", protected[1], 0, 1, 0, 0)
    base_id = base[1]
    coins = [row for row in before["cards"] if row[0] == "Binder" and row[2] in (10001, 10004)]
    assert [row[2] for row in coins] == [10001] * 10 + [10004]
    expected_coin_ids = [row[1] for coin_id in (10001, 10004) for row in reversed(coins) if row[2] == coin_id]

    def sign_in(*, track_mutations=False):
        page = browser.new_page(viewport={"width": 780, "height": 680}, device_scale_factor=1)
        observe_profile(page, origin)
        if track_mutations:
            observe_mutations(page, origin)
            observe_chain_audio(page)
        trace = observe_synthesis(page) if track_mutations else None
        stage, peers, errors = open_quest_fixture(page, origin, player_id, args.user, password, startup_records=True)
        if trace is not None:
            track_sends(page)
            track_library_session_key(args.database, player_id, trace)
        assert len(peers) == 4 and all(not peer.is_closed() for peer in peers)
        music(page, "lobby", "ulbgm02.mp3")
        return page, stage, peers, errors, trace, page.evaluate("window.qaCombinedSlotProfile")

    page, stage, peers, errors, trace, initial_profile = sign_in(track_mutations=True)
    starting_weapon = physical_row(initial_profile, base_id)["combinedData"]
    assert starting_weapon["level"] == 1 and starting_weapon["exp"] == 5
    assert starting_weapon["base"] == [1, 0, 0, -1] and starting_weapon["add"] == [0] * 4
    starting_protected = physical_row(initial_profile, protected[1])
    frame = stage.bounding_box()
    assert frame and (frame["width"], frame["height"]) == (780, 680)

    def shot(label):
        page.mouse.move(frame["x"] + 547, frame["y"] + 653)
        capture(stage, args.screens, f"native-weapon-material-{label}.png", animations="allow")

    shop = open_hall(stage, "shop", "#lobby-shop")
    shop.locator("#lobby-shop-tab-cards").click()
    shop.locator("#lobby-shop-subtab-1").click()
    shop.locator("#lobby-shop-product-3-1").click()
    shop.locator("#lobby-shop-purchase").click()
    offer = shop.locator("#lobby-shop-buy-confirm")
    expect(offer.locator("#lobby-shop-buy-name")).to_have_text("妖魔短劍")
    expect(offer.locator("#lobby-shop-buy-gems-before")).to_have_text("1000")
    expect(offer.locator("#lobby-shop-buy-gems-after")).to_have_text("0")
    for index, amount in ((0, 10), (3, 1)):
        expect(offer.locator(f"#lobby-shop-buy-coins-before-{index}")).to_have_text(str(amount))
        expect(offer.locator(f"#lobby-shop-buy-coins-after-{index}")).to_have_text("0")
    shot("shop-quote")
    purchase_checkpoint = wire(page)
    offer.locator("#lobby-shop-buy-yes").click()
    expect(shop).to_have_attribute("data-purchase-state", "idle", timeout=TIMEOUT)
    expect(shop.locator("#lobby-shop-before-gems")).to_have_text("0")
    bought = stored()
    (purchased,) = added_slot_cards(before, bought, 0, 1, 1)
    material_id = purchased[1]
    assert set(bought["slots"]) == {*before["slots"], purchased}
    assert bought == dict(before, slots=bought["slots"],
                          cards=[row for row in before["cards"] if row not in coins], currency=[(0, 1)]), bought
    coin_csv = ",".join(map(str, expected_coin_ids)).encode("ascii")
    purchase = wire_since(page, purchase_checkpoint)
    assert purchase == {
        "sent": [packet(19, "i", 0), packet(21, "iiii", 0, 1, 1, 1)],
        "replies": [[32, None], packet(30, "iii", material_id, 0, 1),
                    packet(29, f"I{len(coin_csv)}s", len(coin_csv), coin_csv), packet(25, "i", 0)],
    }, purchase
    shot("purchased")
    close_hall(stage, "shop", shop)

    def open_weapons():
        deck = open_hall(stage, "deck", "#lobby-deck-view")
        expect(deck).to_have_attribute("data-slot-browse", "ready", timeout=TIMEOUT)
        deck.locator("#lobby-deck-tab-weapon").click()
        expect(deck).to_have_attribute("data-category", "weapon")
        return deck

    deck = open_weapons()
    deck.locator(f'#lobby-deck-binder [data-slot-inventory-id="{base_id}"]').click()
    deck.locator("#lobby-deck-combine-open").click()
    scene = deck.locator("#lobby-deck-combine")
    base_slot = scene.locator('[data-combine-slot="0"]')
    material_slot = scene.locator('[data-combine-slot="1"]')
    tile = scene.locator(f'#lobby-deck-combine-binder button[data-card-id="1"][data-inventory-id="{material_id}"]')
    submit = scene.locator("#lobby-deck-combine-submit")
    back = deck.locator("#lobby-deck-back")
    expect(base_slot).to_have_attribute("data-inventory-id", str(base_id), timeout=TIMEOUT)
    expect(tile).to_have_attribute("data-free-copies", "1")
    box = tile.bounding_box()
    assert box
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.mouse.move(frame["x"] + 165, frame["y"] + 593, steps=10)
    page.mouse.up()
    expect(material_slot).to_have_attribute("data-inventory-id", str(material_id))
    expect(submit).to_be_enabled()
    expect(scene.locator("#lobby-deck-combine-quantity-1-increase")).to_have_count(0)
    assert not trace["sent"] and not trace["replies"] and stored() == bought
    shot("selected-purchased-sword")

    hold_reply(page, 16, 15, 11)
    submit.click()
    await_held_reply(page, timeout=TIMEOUT)
    presentation = scene.locator("#lobby-deck-combine-presentation")
    comparison = scene.locator("#lobby-deck-combine-result")
    try:
        expect(presentation).to_be_hidden()
        expect(comparison).to_be_hidden()
        expect(back).to_be_disabled()
        expect(material_slot).to_have_attribute("data-inventory-id", str(material_id))
        assert page.evaluate("window.qaGrowthChain.requested") == 0
        shot("sc15-held")
    finally:
        deliver_reply(page)
    expect(presentation).to_be_visible(timeout=TIMEOUT)
    assert len(trace["sent"]) == 1 and trace["sent"][0]["physicalIds"] == [base_id, material_id]
    assert [reply["command"] for reply in trace["replies"]] == [66, 15], trace["replies"]
    raw, confirmed = trace["replies"]
    assert (confirmed["success"], confirmed["cardId"], confirmed["inventoryId"]) == (1, 9005, base_id)
    assert struct.unpack_from(">ii", bytes.fromhex(raw["uncompressedHex"])) == (base_id, 9005)
    created = presentation.locator("#lobby-deck-combine-created-weapon")
    expect(created).to_have_attribute("data-exp", "10")
    expect(created).to_have_attribute("data-level", "2")
    page.wait_for_function("window.qaGrowthChain.playing === 1", timeout=TIMEOUT)
    shot("presentation")
    presentation.locator("#lobby-deck-combine-presentation-ok").click()
    alert = stage.locator('#login-alert[data-kind="lobby-deck-combine-notice"]')
    check_level_up_notice(stage, alert, "武器Lv提昇了1！\n合成參數的最大值提昇了1！")
    expect(comparison.locator('img[src*="synthesis-level-up.png"]')).to_have_count(0)
    shot("level-up")
    alert.locator("#login-alert-ok").click()
    expect(comparison).to_have_attribute("data-exp-state", "complete")
    for name, value in (("near-attack-base", "1"), ("near-attack-add", "1"), ("near-attack-total", "2")):
        expect(comparison.locator(f'[data-result-stat="{name}"]')).to_have_text(value)
    expect(comparison.locator("#lobby-deck-combine-result-weapon")).to_have_attribute("data-inventory-id", str(base_id))
    shot("comparison")
    comparison.locator("#lobby-deck-combine-result-ok").click()
    expect(material_slot).not_to_have_attribute("data-inventory-id", str(material_id))
    expect(base_slot).to_have_attribute("data-exp", "10")
    after = stored()
    assert after == dict(bought, slots=before["slots"]), after
    back.click()
    expect(scene).to_have_count(0)
    close_hall(stage, "deck", deck)
    assert all(not peer.is_closed() for peer in peers) and not errors, errors
    page.reload(wait_until="domcontentloaded")
    wait_logout(page, args.database, player_id)
    page.close()

    page, stage, _, errors, _, restored = sign_in()
    combined = physical_row(restored, base_id)
    assert (combined["cardId"], combined["deckIndex"]) == (9005, 0)
    assert combined["combinedData"] == dict(starting_weapon, add=[1, 0, 0, 0], exp=10, level=2)
    assert physical_row(restored, protected[1]) == starting_protected
    assert material_id not in [row["inventoryId"] for row in restored["slots"]]
    deck = open_weapons()
    expect(deck.locator(f'#lobby-deck-binder [data-slot-inventory-id="{base_id}"] .lobby-deck-combine-face-level')).to_have_text("2", timeout=TIMEOUT)
    shot("relogin")
    close_hall(stage, "deck", deck)
    assert stored() == after and not errors, errors
    if args.screens:
        proof = {"stage": [780, 680], "shop": purchase, "synthesis": {"sent": trace["sent"], "replies": trace["replies"]},
                 "physicalIds": {"base": base_id, "purchased": material_id, "protected": protected[1]},
                 "before": before, "after": after, "profiles": [initial_profile, restored]}
        (args.screens / "native-weapon-material-proof.json").write_text(json.dumps(proof, indent=2) + "\n")


def check_dedicated_level_up(browser, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    avatar_id = profile[0]
    assert flags == 0

    def stored():
        return snapshot(args, avatar_id, player_id)

    before = stored()
    base, material = before["slots"]
    base_id, material_id = base[1], material[1]
    assert base == ("Binder", base_id, 0, 10000, 0, 0)
    assert material == ("Binder", material_id, 0, 5025, 0, 0)
    before_packed = packed_slots(args.database, avatar_id)
    assert (base_id, 10000, 2, 10, "0", 536881152, 0) in before_packed

    page, stage, peers, errors, trace, initial = open_synthesis_fixture(browser, args, player_id, observe_exchange=True)
    source_row = physical_row(initial, base_id)
    assert source_row["combinedData"] == {"level": 2, "exp": 10, "base": [0] * 4, "baseMax": 2, "add": [0] * 4,
                                           "addMax": 20, "counts": [0, 0], "maxCounts": [0, 0], "passiveSlots": 0,
                                           "passivePasses": []}
    deck, binder, _ = weapon_tab(stage)
    binder_card = binder.locator(f'button[data-slot-inventory-id="{base_id}"]')
    binder_card.click()
    expect(deck.locator("#lobby-deck-slot-restriction")).to_have_text("艾伯李斯特")
    entry = deck.locator("#lobby-deck-combine-open")
    expect(entry).to_be_visible(timeout=TIMEOUT)
    assert all(abs(value - expected) < .1 for value, expected in zip(stage_box(stage, entry), (591, 281, 146.1114, 54.0412)))
    capture(stage, args.screens, "native-dedicated-levelup-entry.png", animations="allow")
    entry.click()
    scene = deck.locator("#lobby-deck-combine")
    base_slot = scene.locator('[data-combine-slot="0"]')
    material_slot = scene.locator('[data-combine-slot="1"]')
    expect(base_slot).to_have_attribute("data-inventory-id", str(base_id), timeout=TIMEOUT)
    tile = scene.locator(f'#lobby-deck-combine-binder button[data-card-id="5025"][data-inventory-id="{material_id}"]')
    expect(tile).to_have_attribute("data-free-copies", "1")
    frame = stage.bounding_box()
    tile_box = tile.bounding_box()
    assert frame and tile_box and (frame["width"], frame["height"]) == (780, 680)
    page.mouse.move(tile_box["x"] + tile_box["width"] / 2, tile_box["y"] + tile_box["height"] / 2)
    page.mouse.down()
    page.mouse.move(frame["x"] + 165, frame["y"] + 593, steps=10)
    page.mouse.up()
    expect(material_slot).to_have_attribute("data-inventory-id", str(material_id))
    submit = scene.locator("#lobby-deck-combine-submit")
    expect(submit).to_be_enabled()
    assert not trace["sent"] and not trace["replies"] and stored() == before
    capture(stage, args.screens, "native-dedicated-levelup-staged.png", animations="allow")

    back = deck.locator("#lobby-deck-back")
    presentation = scene.locator("#lobby-deck-combine-presentation")
    comparison = scene.locator("#lobby-deck-combine-result")
    hold_reply(page, 16, 15, 11)
    submit.click()
    await_held_reply(page, timeout=TIMEOUT)
    try:
        expect(presentation).to_be_hidden()
        expect(comparison).to_be_hidden()
        expect(back).to_be_disabled()
        expect(material_slot).to_have_attribute("data-inventory-id", str(material_id))
        assert page.evaluate("window.qaGrowthChain.requested") == 0
        capture(stage, args.screens, "native-dedicated-levelup-sc15-held.png", animations="allow")
    finally:
        deliver_reply(page)
    expect(presentation).to_be_visible(timeout=TIMEOUT)
    assert len(trace["sent"]) == 1 and trace["sent"][0]["physicalIds"] == [base_id, material_id]
    assert [reply["command"] for reply in trace["replies"]] == [66, 15], trace["replies"]
    raw, confirmed = trace["replies"]
    assert (confirmed["success"], confirmed["cardId"], confirmed["inventoryId"]) == (1, 10000, base_id)
    assert struct.unpack_from(">ii", bytes.fromhex(raw["uncompressedHex"])) == (base_id, 10000)
    created = presentation.locator("#lobby-deck-combine-created-weapon")
    expect(created).to_have_attribute("data-level", "3")
    expect(created).to_have_attribute("data-exp", "40")
    expect(created.locator('img[data-weapon-passive="41"]')).to_be_visible(timeout=TIMEOUT)
    page.wait_for_function("window.qaGrowthChain.playing === 1", timeout=TIMEOUT)
    capture(stage, args.screens, "native-dedicated-levelup-presentation.png", animations="allow")
    presentation.locator("#lobby-deck-combine-presentation-ok").click()
    alert = stage.locator('#login-alert[data-kind="lobby-deck-combine-notice"]')
    check_level_up_notice(stage, alert,
        "武器Lv提昇了1！\n合成參數的最大值提昇了1！\n追加被動技能數提昇了1！")
    level_effect = comparison.locator('img[src*="synthesis-level-up.png"]')
    expect(level_effect).to_be_visible(timeout=TIMEOUT)
    capture(stage, args.screens, "native-dedicated-levelup-notice-entered.png", animations="allow")
    if args.screens:
        # The authored 50-frame APNG has no completion event. Match the Flash notice after the sparkles settle.
        level_effect.evaluate("async image => { await image.decode(); await new Promise(resolve => setTimeout(resolve, 2100)); }")
    capture(stage, args.screens, "native-dedicated-levelup-notice.png", animations="allow")
    alert.locator("#login-alert-ok").click()
    expect(comparison).to_have_attribute("data-exp-state", "complete")
    expect(comparison.locator(".lobby-deck-combine-restriction")).to_have_text("艾伯李斯特專用武器")
    result = comparison.locator("#lobby-deck-combine-result-weapon")
    expect(result).to_have_attribute("data-inventory-id", str(base_id))
    expect(result.locator('img[data-weapon-passive="41"]')).to_be_visible(timeout=TIMEOUT)
    innate = comparison.locator('[data-combine-passive-slot="0"][data-passive-kind="innate"]')
    unlocked = comparison.locator('[data-combine-passive-slot="1"][data-passive-kind="added"]')
    expect(innate).to_have_attribute("src", re.compile(r"/result-skill-u\.png$"))
    expect(unlocked).to_have_attribute("src", re.compile(r"/result-skill-b\.png$"))
    assert stage_box(stage, innate) == [12, 364, 536, 54]
    assert stage_box(stage, unlocked) == [12, 436, 536, 54]
    expect(comparison.locator('[data-combine-passive-id="41"]')).to_contain_text("茨林", timeout=TIMEOUT)
    for name in ("near-attack", "near-defence", "far-attack", "far-defence"):
        for field in ("base", "add", "total"):
            expect(comparison.locator(f'[data-result-stat="{name}-{field}"]')).to_have_text("0")
        cap = comparison.locator(f'[data-result-stat="{name}-cap"]')
        expect(cap).to_have_text("8")
        expect(cap).to_have_attribute("data-previous-value", "7")
    capture(stage, args.screens, "native-dedicated-levelup-comparison.png", animations="allow")
    comparison.locator("#lobby-deck-combine-result-ok").click()
    expect(base_slot).to_have_attribute("data-exp", "40")
    expect(material_slot).not_to_have_attribute("data-inventory-id", str(material_id))
    back.click()
    expect(scene).to_have_count(0)
    close_hall(stage, "deck", deck)
    after = stored()
    after_packed = packed_slots(args.database, avatar_id)
    assert after == dict(before, slots=[base]), after
    assert after_packed == [(base_id, 10000, 3, 40, "0", 536881152, 268435456)], after_packed
    assert all(not peer.is_closed() for peer in peers) and not errors, errors
    sign_out(page, args.database, player_id)

    page, stage, _, errors, _, restored = open_synthesis_fixture(browser, args, player_id)
    expected_row = dict(source_row, combinedData=dict(source_row["combinedData"], level=3, exp=40, passiveSlots=1))
    assert restored == dict(initial, slots=[expected_row])
    deck, binder, _ = weapon_tab(stage)
    restored_card = binder.locator(f'button[data-slot-inventory-id="{base_id}"]')
    restored_card.click()
    expect(restored_card.locator(".lobby-deck-combine-face-level")).to_have_text("3")
    expect(restored_card.locator('img[data-weapon-passive="41"]')).to_be_visible(timeout=TIMEOUT)
    expect(deck.locator("#lobby-deck-combine-open")).to_be_visible()
    expect(deck.locator("#lobby-deck-slot-restriction")).to_have_text("艾伯李斯特")
    capture(stage, args.screens, "native-dedicated-levelup-relogin.png", animations="allow")
    close_hall(stage, "deck", deck)
    assert stored() == after and not errors, errors
    if args.screens:
        proof = {"stage": [780, 680], "before": before, "after": after, "packed": [before_packed, after_packed],
                 "synthesis": {"sent": trace["sent"], "replies": trace["replies"]}, "profiles": [initial, restored]}
        (args.screens / "native-dedicated-levelup-proof.json").write_text(json.dumps(proof, indent=2) + "\n")


def check_dedicated_craft(browser, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    avatar_id = profile[0]
    assert flags == 0
    crosses_level = args.case == "dedicated-craft-levelup"
    retains_passive = args.case == "dedicated-craft-passive"
    start_exp = {"dedicated-craft": 105, "dedicated-craft-passive": 120, "dedicated-craft-levelup": 145}[args.case]
    result_exp = start_exp + 20
    result_level = 6 if crosses_level else 5

    def stored():
        return snapshot(args, avatar_id, player_id)

    before = stored()
    stock = {row[3]: row for row in before["slots"] if row[0] == "Binder" and row[2] == 0}
    assert set(stock) == {9005, 6001, 6003}, stock
    base, mars, haumea = (stock[card_id][1] for card_id in (9005, 6001, 6003))
    initial_packed = packed_slots(args.database, avatar_id)
    page, stage, peers, errors, trace, initial = open_synthesis_fixture(browser, args, player_id, observe_exchange=True)
    initial_base = physical_row(initial, base)
    stats = initial_base["combinedData"]
    assert (stats["level"], stats["exp"], stats["passiveSlots"], stats["base"], stats["add"]) == (
        5, start_exp, 1, [1, 0, 0, -1], [0, 0, 0, 0]), stats
    assert (stats["passivePasses"], stats["counts"], stats["maxCounts"]) == (
        ([1], [3, 0], [5, 0]) if retains_passive else ([], [0, 0], [0, 0])), stats

    def check_added_passive(card):
        expect(card.locator('img[data-weapon-passive="44"][data-weapon-passive-pass="1"]')).to_be_visible(timeout=TIMEOUT)
        expect(card.locator('[data-weapon-passive-count-for="44"]')).to_have_text("3/5")

    deck, binder, _ = weapon_tab(stage)
    source_card = binder.locator(f'button[data-slot-inventory-id="{base}"]')
    source_card.click()
    if retains_passive:
        check_added_passive(source_card)
        check_added_passive(deck.locator("#lobby-deck-preview"))
        capture(stage, args.screens, "native-dedicated-craft-occupied-binder.png", animations="allow")
    deck.locator("#lobby-deck-combine-open").click()
    scene = deck.locator("#lobby-deck-combine")

    def slot(index):
        return scene.locator(f'[data-combine-slot="{index}"]')

    submit = scene.locator("#lobby-deck-combine-submit")
    presentation = scene.locator("#lobby-deck-combine-presentation")
    comparison = scene.locator("#lobby-deck-combine-result")
    back = deck.locator("#lobby-deck-back")
    expect(slot(0)).to_have_attribute("data-inventory-id", str(base), timeout=TIMEOUT)

    def draft(card_id, identity, index):
        tile = scene.locator(f'#lobby-deck-combine-binder button[data-card-id="{card_id}"][data-inventory-id="{identity}"]')
        expect(tile).to_have_attribute("data-free-copies", "1")
        drag_to_stage(page, stage, tile, 65 + 100 * index, 593)
        expect(slot(index)).to_have_attribute("data-inventory-id", str(identity))
        expect(submit).to_be_enabled()

    def shot(label):
        page.mouse.move(548, 655)
        capture(stage, args.screens, f"native-dedicated-craft-{label}.png", animations="allow")

    draft(6001, mars, 1)
    assert not trace["sent"] and not trace["replies"] and stored() == before
    shot("single-staged")
    submit.click()
    refusal = stage.locator('#login-alert[data-kind="lobby-deck-combine-rejected"]')
    expect(refusal.locator("#login-alert-title")).to_have_text("合成結果", timeout=TIMEOUT)
    expect(refusal.locator("#login-alert-message")).to_have_text("合成失敗")
    refusal_box = stage_box(stage, refusal)
    assert refusal_box == [303, 290, 174, 100]
    assert stage_box(stage, refusal.locator("#login-alert-ok")) == [358, 358, 64, 22]
    assert [row["physicalIds"] for row in trace["sent"]] == [[base, mars]], trace
    (refused,) = trace["replies"]
    assert (refused["command"], refused["success"], refused["cardId"], refused["inventoryId"]) == (15, 0, 9005, base)
    assert stored() == before and packed_slots(args.database, avatar_id) == initial_packed
    assert page.evaluate("window.qaGrowthChain.requested") == 0
    shot("single-refused")
    refusal.locator("#login-alert-ok").click()
    expect(refusal).to_have_count(0)
    expect(slot(1)).to_have_attribute("data-inventory-id", str(mars))

    draft(6003, haumea, 2)
    assert len(trace["sent"]) == 1 and stored() == before
    shot("dual-staged")
    hold_reply(page, 16, 15, 11)
    submit.click()
    await_held_reply(page, timeout=TIMEOUT)
    try:
        expect(presentation).to_be_hidden()
        expect(back).to_be_disabled()
        expect(slot(1)).to_have_attribute("data-inventory-id", str(mars))
        expect(slot(2)).to_have_attribute("data-inventory-id", str(haumea))
        assert page.evaluate("window.qaGrowthChain.requested") == 0
        shot("sc15-held")
    finally:
        deliver_reply(page)
    expect(presentation).to_be_visible(timeout=TIMEOUT)
    assert [row["physicalIds"] for row in trace["sent"]] == [[base, mars], [base, mars, haumea]], trace
    assert [row["command"] for row in trace["replies"]] == [15, 66, 15]
    raw, confirmed = trace["replies"][-2:]
    assert (confirmed["success"], confirmed["cardId"], confirmed["inventoryId"]) == (1, 10000, base)
    assert struct.unpack_from(">ii", bytes.fromhex(raw["uncompressedHex"])) == (base, 10000)
    created = presentation.locator("#lobby-deck-combine-created-weapon")
    expect(created).to_have_attribute("data-level", str(result_level))
    expect(created).to_have_attribute("data-exp", str(result_exp))
    expect(created.locator('img[data-weapon-passive="41"]')).to_be_visible(timeout=TIMEOUT)
    if retains_passive:
        check_added_passive(created)
    page.wait_for_function("window.qaGrowthChain.playing === 1", timeout=TIMEOUT)
    shot("presentation")
    presentation.locator("#lobby-deck-combine-presentation-ok").click()
    level_effect = comparison.locator('img[src*="synthesis-level-up.png"]')
    notice_kind = "level-parameter-notice" if crosses_level else "parameter-notice"
    notice = stage.locator(f'#login-alert[data-kind="lobby-deck-combine-{notice_kind}"]')
    if crosses_level:
        expect(notice.locator("#login-alert-title")).to_have_text("Level Up!!&Parameter Up!!", timeout=TIMEOUT)
        expect(notice.locator("#login-alert-message")).to_have_text(
            "武器Lv提昇了1！\n變成艾伯李斯特專用武器了！\n合成參數的最大值提昇了6！\n全合成參數提昇了5！")
        expect(level_effect).to_be_visible(timeout=TIMEOUT)
        shot("notice-entered")
        if args.screens:
            level_effect.evaluate("async image => { await image.decode(); await new Promise(resolve => setTimeout(resolve, 2100)); }")
    else:
        expect(notice.locator("#login-alert-title")).to_have_text("Parameter Up!!", timeout=TIMEOUT)
        expect(notice.locator("#login-alert-message")).to_have_text(
            "變成艾伯李斯特專用武器了！\n全合成參數提昇了5！\n合成參數的最大值提昇了5！")
        expect(level_effect).to_have_count(0)
    notice_box = stage_box(stage, notice)
    ok_box = stage_box(stage, notice.locator("#login-alert-ok"))
    text_box = stage_box(stage, notice.locator("#login-alert-message"))
    assert notice_box == ([302, 265, 176, 150] if crosses_level else [303, 265, 174, 150])
    assert ok_box == [358, 383, 64, 22]
    _, text_top, _, text_height = text_box
    assert text_height == (52 if crosses_level else 39) and abs(text_top + text_height / 2 - 344) < 0.1, text_box
    shot("parameter-up")
    notice.locator("#login-alert-ok").click()
    expect(level_effect).to_have_count(0)
    expect(comparison).to_have_attribute("data-exp-state", "complete")
    expect(comparison.locator(".lobby-deck-combine-restriction")).to_have_text("艾伯李斯特專用武器")
    expect(comparison.locator('[data-combine-passive-id="41"]')).to_contain_text("茨林", timeout=TIMEOUT)
    expect(comparison.locator('[data-combine-passive-slot="0"][data-passive-kind="innate"]')).to_be_visible()
    expect(comparison.locator('[data-combine-passive-slot="1"][data-passive-kind="added"]')).to_be_visible()
    expect(comparison.locator('[data-combine-passive-slot="2"]')).to_have_count(0)
    if retains_passive:
        expect(comparison.locator('[data-combine-passive-slot="1"]')).to_have_attribute("data-passive-occupied", "true")
        previous_portrait = comparison.locator("#lobby-deck-combine-previous-weapon")
        expect(previous_portrait.locator('img[data-weapon-passive="44"]')).to_have_count(0)
        expect(previous_portrait.locator('[data-weapon-passive-count-for="44"]')).to_have_count(0)
        check_added_passive(comparison.locator("#lobby-deck-combine-result-weapon"))
        expect(comparison.locator('[data-combine-passive-id="44"]')).to_have_text("霸王閃擊 +", timeout=TIMEOUT)
        expect(comparison.locator('[data-combine-passive-count-for="44"]')).to_have_text("3")
        expect(comparison.locator('[data-combine-passive-caption-for="44"]')).to_contain_text("發動此技能所需要的行動卡值-1")
        expect(comparison.locator('[data-combine-passive-delta-for="44"]')).to_have_count(0)
    for name, expected in zip(("near-attack", "near-defence", "far-attack", "far-defence"), (6, 5, 5, 4)):
        expect(comparison.locator(f'[data-result-stat="{name}-add"]')).to_have_text("5")
        expect(comparison.locator(f'[data-result-stat="{name}-total"]')).to_have_text(str(expected))
        cap = comparison.locator(f'[data-result-stat="{name}-cap"]')
        expect(cap).to_have_text(str(result_level + 5))
        expect(cap).to_have_attribute("data-previous-value", "5")
    shot("comparison")
    comparison.locator("#lobby-deck-combine-result-ok").click()
    expect(slot(0)).to_have_attribute("data-card-id", "10000")
    expect(slot(0)).to_have_attribute("data-inventory-id", str(base))
    expect(slot(1)).not_to_have_attribute("data-inventory-id", str(mars))
    expect(slot(2)).not_to_have_attribute("data-inventory-id", str(haumea))
    back.click()
    expect(scene).to_have_count(0)
    close_hall(stage, "deck", deck)
    after = stored()
    expected_slots = [(name, identity, kind, 10000 if identity == base else card_id, position, index)
                      for name, identity, kind, card_id, position, index in before["slots"] if identity not in (mars, haumea)]
    assert after == dict(before, slots=expected_slots), after
    assert all(not peer.is_closed() for peer in peers) and not errors, errors
    sign_out(page, args.database, player_id)

    page, stage, _, errors, _, restored = open_synthesis_fixture(browser, args, player_id)
    updated = dict(stats, level=result_level, exp=result_exp, add=[5] * 4)
    assert restored == dict(initial, slots=[dict(initial_base, cardId=10000, combinedData=updated)
                                           if row["inventoryId"] == base else row for row in initial["slots"]
                                           if row["inventoryId"] not in (mars, haumea)])
    deck, binder, _ = weapon_tab(stage)
    restored_card = binder.locator(f'button[data-slot-inventory-id="{base}"][data-card-id="10000"]')
    restored_card.click()
    expect(restored_card.locator(".lobby-deck-combine-face-level")).to_have_text(str(result_level), timeout=TIMEOUT)
    expect(restored_card.locator('img[data-weapon-passive="41"]')).to_be_visible(timeout=TIMEOUT)
    if retains_passive:
        check_added_passive(restored_card)
        check_added_passive(deck.locator("#lobby-deck-preview"))
    expect(deck.locator("#lobby-deck-slot-restriction")).to_have_text("艾伯李斯特")
    shot("relogin")
    close_hall(stage, "deck", deck)
    assert after == stored() and not errors, errors
    if args.screens:
        proof = {"stage": [780, 680], "notice": {"refusal": refusal_box, "specialization": notice_box,
                                                "specializationText": text_box, "specializationOK": ok_box}, "before": before, "after": after,
                 "packed": [initial_packed, packed_slots(args.database, avatar_id)], "profiles": [initial, restored],
                 "synthesis": {"sent": trace["sent"], "replies": trace["replies"]}}
        (args.screens / "native-dedicated-craft-proof.json").write_text(json.dumps(proof, indent=2) + "\n")


WEAPON_PASSIVE_CASES = {
    7000: ("赤死獸的爪", 0, 43, "血之恩賜 +"),
    7001: ("玄帝的甲羅", 1, 44, "霸王閃擊 +"),
    7002: ("妖蛆的肝", 2, 45, "毒牙 +"),
    7003: ("深遠者的玉", 3, 46, "深淵 +"),
    7004: ("打火石", 10, 121, "破岩 x2"),
    7005: ("銅鑼", 13, 130, "滅龍 x2"),
}
WEAPON_PASSIVE_MATERIAL_CAPTIONS = {
    7004: "可以與Lv10以上的合成武器合成。活動期間中對可可果精靈系列有附加被動技能。（活動結束後，被動技能會消失）",
    7005: "可以與Lv3以上的武器合成。對上龍魚類會暫時發揮出有用的被動技能。(活動結束後消失)",
}
WEAPON_PASSIVE_RESULT_CAPTIONS = {
    121: "對可可果的精靈造成的傷害變為2倍",
    130: "給予龍魚類2倍的傷害值",
}
WEAPON_PASSIVE_BASES = {
    9000: ([1, 1, 0, -1], "72339623065419776"),
    9005: ([1, 0, 0, -1], "72058148088709120"),
    10000: ([0, 0, 0, 0], "0"),
    10002: ([1, 0, 0, -1], "72058148172924165"),
    10007: ([1, 0, 0, -1], "72058148172924165"),
}
WEAPON_PASSIVE_INNATES = {
    10000: (41, "茨林 +", "艾伯李斯特"),
    10002: (43, "血之恩賜 +", "古魯瓦爾多"),
    10007: (48, "致命槍擊 +", "阿奇波爾多"),
}


def check_add_passive(browser, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    avatar_id = profile[0]
    assert flags == 0
    material = args.passive_material
    material_name, passive_pass, passive_id, passive_name = WEAPON_PASSIVE_CASES[material]
    base_master = args.passive_base
    base_stats, packed_attributes = WEAPON_PASSIVE_BASES[base_master]
    innate_skill = WEAPON_PASSIVE_INNATES.get(base_master)
    dedicated = innate_skill is not None
    if dedicated:
        innate_id, innate_name, restriction = innate_skill
    add_stats = [5] * 4 if base_master in (10002, 10007) else [0] * 4
    added_slot = int(dedicated)
    start_exp = args.passive_start_exp
    end_exp = start_exp + 15
    level = 5 if start_exp >= 97 else 3
    level_text, experience_text = str(level), str(end_exp)
    cap_text = str(level + (5 if dedicated else 0))
    material_caption = WEAPON_PASSIVE_MATERIAL_CAPTIONS.get(material, "合成之後暫時附加強化被動技")
    skill_caption = WEAPON_PASSIVE_RESULT_CAPTIONS.get(passive_id, "發動此技能所需要的行動卡值-1")

    def stored():
        return snapshot(args, avatar_id, player_id)

    before = stored()
    base, *stock = before["slots"]
    used, spare = [row for row in stock if row[3] == material]
    extra_cards = [row for row in stock if row[3] != material]
    assert [row[3] for row in extra_cards] == ([7000] if base_master == 10002 else []), extra_cards
    base_id, used_id, spare_id = (row[1] for row in (base, used, spare))
    assert [base[3], used[3], spare[3]] == [base_master, material, material]
    assert all((row[0], row[2], row[4:]) == ("Binder", 0, (0, 0)) for row in before["slots"]), before
    initial_packed = packed_slots(args.database, avatar_id)
    page, stage, peers, errors, trace, initial = open_synthesis_fixture(
        browser, args, player_id, observe_exchange=True, observe_placement=True)
    assert stage_box(stage, stage) == [0, 0, 780, 680]
    source = physical_row(initial, base_id)
    stats = source["combinedData"]
    assert stats == {"level": level, "exp": start_exp, "base": base_stats, "baseMax": 2, "add": add_stats,
                     "addMax": 20, "counts": [0, 0], "maxCounts": [0, 0], "passiveSlots": 1, "passivePasses": []}, stats
    deck, binder, _ = weapon_tab(stage)
    no_placement = {"sent": [], "replies": []}
    placement_checkpoint = wire(page)
    base_tile = binder.locator(f'button[data-slot-inventory-id="{base_id}"]')
    base_tile.click()
    badge = f'img[data-weapon-passive="{passive_id}"][data-weapon-passive-pass="{passive_pass}"]'
    count = f'[data-weapon-passive-count-for="{passive_id}"]'

    def expect_new_passive(card, *, from_inventory=False):
        badge_asset = "innate" if passive_pass == 0 and not from_inventory else f"added-{passive_pass}"
        expect(card.locator(badge)).to_be_visible(timeout=TIMEOUT)
        expect(card.locator(badge)).to_have_attribute("src", re.compile(fr"/weapon-passive-{badge_asset}\.png$"))
        expect(card.locator(count)).to_have_text("5/5")
        if dedicated:
            expect_innate(card)

    def expect_innate(card):
        expect(card.locator(f'img[data-weapon-passive="{innate_id}"]')).to_be_visible(timeout=TIMEOUT)
        expect(card.locator(f'[data-weapon-passive-count-for="{innate_id}"]')).to_have_count(0)

    def shot(label):
        page.mouse.move(548, 655)
        capture(stage, args.screens, f"native-add-passive-{label}.png", animations="allow")

    expect(base_tile.locator(badge)).to_have_count(0)
    expect(base_tile.locator(f'img[src$="/weapon-{base_master}.png"]')).to_be_visible(timeout=TIMEOUT)
    if dedicated:
        expect_innate(base_tile)
        expect(deck.locator("#lobby-deck-slot-restriction")).to_have_text(restriction)
    shot("binder-before")
    deck.locator("#lobby-deck-combine-open").click()
    scene = deck.locator("#lobby-deck-combine")
    base_slot = scene.locator('[data-combine-slot="0"]')
    material_slot = scene.locator('[data-combine-slot="1"]')
    submit = scene.locator("#lobby-deck-combine-submit")
    presentation = scene.locator("#lobby-deck-combine-presentation")
    comparison = scene.locator("#lobby-deck-combine-result")
    back = deck.locator("#lobby-deck-back")
    expect(base_slot).to_have_attribute("data-inventory-id", str(base_id), timeout=TIMEOUT)
    tile = scene.locator(f'#lobby-deck-combine-binder button[data-card-id="{material}"]')
    expect(tile).to_have_attribute("data-inventory-id", str(used_id))
    expect(tile).to_have_attribute("data-free-copies", "2")
    expect(tile.locator(".lobby-deck-combine-face-name")).to_have_text(material_name, timeout=TIMEOUT)
    expect(tile.locator(".lobby-deck-combine-face-caption")).to_have_text(material_caption)
    expect(tile.locator(f'img[src$="/weapon-{material}.png"]')).to_be_visible(timeout=TIMEOUT)
    alert = stage.locator('#login-alert[data-kind="lobby-deck-combine-rejected"]')
    duplicate_alert = None
    if extra_cards:
        (duplicate,) = extra_cards
        duplicate_tile = scene.locator(f'#lobby-deck-combine-binder button[data-inventory-id="{duplicate[1]}"]')
        drag_to_stage(page, stage, duplicate_tile, 165, 593)
        expect(alert.locator("#login-alert-title")).to_have_text("警告", timeout=TIMEOUT)
        expect(alert.locator("#login-alert-message")).to_have_text("此卡片無法再追加")
        expect(submit).to_be_hidden()
        expect(material_slot).not_to_have_attribute("data-inventory-id", str(duplicate[1]))
        assert not trace["sent"] and not trace["replies"] and stored() == before
        duplicate_alert = {"panel": stage_box(stage, alert), "materialId": duplicate[1], "writes": 0}
        shot("duplicate-innate")
        alert.locator("#login-alert-ok").click()
        expect(alert).to_have_count(0)
    drag_to_stage(page, stage, tile, 165, 593)
    expect(material_slot).to_have_attribute("data-inventory-id", str(used_id))
    expect(material_slot).to_have_attribute("data-quantity", "1")
    expect(scene.locator("#lobby-deck-combine-quantity-1-increase")).to_have_count(0)
    expect(submit).to_be_enabled()
    assert not trace["sent"] and not trace["replies"] and stored() == before
    shot("staged")

    hold_reply(page, 16, 15, 11)
    submit.click()
    await_held_reply(page, timeout=TIMEOUT)
    try:
        expect(presentation).to_be_hidden()
        expect(comparison).to_be_hidden()
        expect(back).to_be_disabled()
        expect(material_slot).to_have_attribute("data-inventory-id", str(used_id))
        assert page.evaluate("window.qaGrowthChain.requested") == 0
        shot("sc15-held")
    finally:
        deliver_reply(page)
    expect(presentation).to_be_visible(timeout=TIMEOUT)
    assert [row["physicalIds"] for row in trace["sent"]] == [[base_id, used_id]], trace
    assert [row["command"] for row in trace["replies"]] == [66, 15], trace
    raw, confirmed = trace["replies"]
    assert struct.unpack_from(">ii", bytes.fromhex(raw["uncompressedHex"])) == (base_id, base_master)
    assert (confirmed["success"], confirmed["cardId"], confirmed["inventoryId"]) == (1, base_master, base_id)
    created = presentation.locator("#lobby-deck-combine-created-weapon")
    expect(created).to_have_attribute("data-level", level_text)
    expect(created).to_have_attribute("data-exp", experience_text)
    expect_new_passive(created)
    page.wait_for_function("window.qaGrowthChain.playing === 1", timeout=TIMEOUT)
    shot("presentation")
    presentation.locator("#lobby-deck-combine-presentation-ok").click()
    expect(comparison).to_have_attribute("data-exp-state", "complete", timeout=TIMEOUT)
    expect(stage.locator("#login-alert[open]")).to_have_count(0)
    expect(comparison.locator('img[src*="synthesis-level-up.png"]')).to_have_count(0)
    before_card = comparison.locator("#lobby-deck-combine-previous-weapon")
    expect(before_card.locator(badge)).to_have_count(0)
    expect_new_passive(comparison.locator("#lobby-deck-combine-result-weapon"))
    row = comparison.locator(f'[data-combine-passive-slot="{added_slot}"][data-passive-kind="added"]')
    expect(row).to_have_attribute("data-passive-occupied", "true")
    frame = "b" if dedicated else "a"
    expect(row).to_have_attribute("src", re.compile(fr"/result-skill-{frame}\.png$"))
    assert stage_box(stage, row) == [12, 364 + 72 * added_slot, 536, 54]
    expect(comparison.locator(f'[data-combine-passive-slot="{added_slot + 1}"]')).to_have_count(0)
    if dedicated:
        expect_innate(before_card)
        innate = comparison.locator('[data-combine-passive-slot="0"][data-passive-kind="innate"]')
        expect(innate).to_have_attribute("src", re.compile(r"/result-skill-u\.png$"))
        expect(comparison.locator(f'[data-combine-passive-id="{innate_id}"]')).to_have_text(innate_name)
        expect(comparison.locator(f'[data-combine-passive-count-for="{innate_id}"]')).to_have_text("@")
        expect(comparison.locator(f'[data-combine-passive-delta-for="{innate_id}"]')).to_have_count(0)
        expect(comparison.locator(".lobby-deck-combine-restriction")).to_have_text(f"{restriction}專用武器")
    expect(comparison.locator(f'[data-combine-passive-id="{passive_id}"]')).to_have_text(passive_name, timeout=TIMEOUT)
    expect(comparison.locator(f'[data-combine-passive-count-for="{passive_id}"]')).to_have_text("5")
    expect(comparison.locator(f'[data-combine-passive-delta-for="{passive_id}"]')).to_have_text("5")
    gain = comparison.locator(f'[data-combine-passive-gain-for="{passive_id}"]')
    expect(gain).to_have_attribute("src", re.compile(r"/result-mark-plus\.png$"))
    assert all(abs(actual - source) < .1 for actual, source in zip(stage_box(stage, gain), [449.05, 372.05 + 72 * added_slot, 16, 16]))
    expect(comparison.locator(f'[data-combine-passive-caption-for="{passive_id}"]')).to_contain_text(skill_caption)
    stat_names = ("near-attack", "near-defence", "far-attack", "far-defence")
    for name, base_value, add_value in zip(stat_names, base_stats, add_stats, strict=True):
        expect(comparison.locator(f'[data-result-stat="{name}-base"]')).to_have_text(str(base_value))
        expect(comparison.locator(f'[data-result-stat="{name}-add"]')).to_have_text(str(add_value))
        cap = comparison.locator(f'[data-result-stat="{name}-cap"]')
        expect(cap).to_have_text(cap_text)
        expect(cap).to_have_attribute("data-previous-value", cap_text)
    shot("comparison")

    comparison.locator("#lobby-deck-combine-result-ok").click()
    expect(base_slot).to_have_attribute("data-inventory-id", str(base_id))
    expect(base_slot).to_have_attribute("data-exp", experience_text)
    expect_new_passive(base_slot)
    expect(material_slot).not_to_have_attribute("data-inventory-id", str(used_id))
    expect(tile).to_have_attribute("data-inventory-id", str(spare_id))
    expect(tile).to_have_attribute("data-free-copies", "1")
    after = stored()
    retained_slots = [row for row in stock if row[1] != used_id]
    assert after == dict(before, slots=[base, *retained_slots]), after
    after_packed = packed_slots(args.database, avatar_id)
    retained_packed = [row for row in initial_packed if row[0] not in (base_id, used_id)]
    # The lowest nine bits of param2 carry the installed passive pass.
    assert after_packed == [(base_id, base_master, level, end_exp, packed_attributes, 580134912 + passive_pass, 268435456),
                            *retained_packed], after_packed

    drag_to_stage(page, stage, tile, 165, 593)
    expect(alert.locator("#login-alert-title")).to_have_text("警告", timeout=TIMEOUT)
    expect(alert.locator("#login-alert-message")).to_have_text("被動技能無法再增加")
    expect(material_slot).not_to_have_attribute("data-inventory-id", str(spare_id))
    expect(submit).to_be_hidden()
    assert len(trace["sent"]) == 1 and len(trace["replies"]) == 2
    assert stored() == after and packed_slots(args.database, avatar_id) == after_packed
    alert_box = stage_box(stage, alert)
    shot("full-slot")
    alert.locator("#login-alert-ok").click()
    expect(alert).to_have_count(0)
    back.click()
    expect(scene).to_have_count(0)
    expect(base_tile).to_be_visible()
    assert stored() == after and wire_since(page, placement_checkpoint) == no_placement
    rank = len(retained_slots)
    stage_wire = save_deck_edit(page, stage, deck, [packet(6, "bibbb", 0, base_id, 0, 0, rank)], base_tile,
                               on_held=lambda: shot("rank-save-held"))
    final_state = dict(after, slots=[(*base[:-1], rank), *retained_slots])
    assert stored() == final_state and packed_slots(args.database, avatar_id) == after_packed
    assert all(not peer.is_closed() for peer in peers) and not errors, errors
    sign_out(page, args.database, player_id)

    page, stage, _, errors, _, restored = open_synthesis_fixture(browser, args, player_id)
    updated = dict(stats, exp=end_exp, counts=[5, 0], maxCounts=[5, 0], passivePasses=[passive_pass])
    assert restored == dict(initial, slots=[dict(source, cardPosition=rank, combinedData=updated),
                                          *[physical_row(initial, row[1]) for row in retained_slots]])
    deck, binder, _ = weapon_tab(stage)
    restored_tile = binder.locator(f'button[data-slot-inventory-id="{base_id}"][data-card-id="{base_master}"]')
    restored_tile.click()
    expect_new_passive(restored_tile, from_inventory=True)
    expect_new_passive(deck.locator("#lobby-deck-preview"), from_inventory=True)
    if dedicated:
        expect(deck.locator("#lobby-deck-slot-restriction")).to_have_text(restriction)
    shot("relogin")
    close_hall(stage, "deck", deck)
    assert stored() == final_state and not errors, errors
    if args.screens:
        proof = {"stage": [780, 680], "fullSlotAlert": alert_box, "before": before, "after": after,
                 "recipe": {"material": material, "skillId": passive_id, "pass": passive_pass, "level": level,
                            "expBefore": start_exp, "expAfter": end_exp},
                 "weaponMaster": base_master, "afterDeckExit": final_state, "placement": stage_wire,
                 "physical": {"base": base_id, "used": used_id, "spare": spare_id}, "packed": [initial_packed, after_packed],
                 "profiles": [initial, restored], "synthesis": {"sent": trace["sent"], "replies": trace["replies"]}}
        if duplicate_alert:
            proof["duplicateAlert"] = duplicate_alert
        (args.screens / "native-add-passive-proof.json").write_text(json.dumps(proof, indent=2) + "\n")


def check_cancelled_binder_ranks(browser, args):
    reopen = args.case == "binder-rank-reopen"
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    avatar_id = profile[0]
    assert flags == 0

    def stored():
        return snapshot(args, avatar_id, player_id)

    before = stored()
    base, first, spare = before["slots"]
    base_id, first_id, spare_id = (row[1] for row in (base, first, spare))
    assert [base[3], first[3], spare[3]] == [9005, 7001, 7001]
    assert all((row[0], row[2], row[4:]) == ("Binder", 0, (0, 0)) for row in (base, first, spare)), before
    packed = packed_slots(args.database, avatar_id)
    page, stage, peers, errors, trace, initial = open_synthesis_fixture(
        browser, args, player_id, observe_exchange=True, observe_placement=True)
    no_writes = {"sent": [], "replies": []}
    checkpoint = wire(page)
    deck, _, _ = weapon_tab(stage)
    close_hall(stage, "deck", deck)
    assert wire_since(page, checkpoint) == no_writes and stored() == before

    deck, binder, _ = weapon_tab(stage)
    base_tile = binder.locator(f'button[data-slot-inventory-id="{base_id}"]')
    base_tile.click()
    entry = deck.locator("#lobby-deck-combine-open")
    back = deck.locator("#lobby-deck-back")
    scene = deck.locator("#lobby-deck-combine")
    base_slot = scene.locator('[data-combine-slot="0"]')
    material_slot = scene.locator('[data-combine-slot="1"]')
    submit = scene.locator("#lobby-deck-combine-submit")
    local_storage = before

    def shot(label):
        page.mouse.move(548, 655)
        capture(stage, args.screens, f"native-binder-rank-{label}.png", animations="allow")

    def check_local_only():
        assert wire_since(page, checkpoint) == no_writes
        assert not trace["sent"] and not trace["replies"]
        assert stored() == local_storage and packed_slots(args.database, avatar_id) == packed

    before_reopen = None
    if reopen:
        entry.click()
        expect(base_slot).to_have_attribute("data-inventory-id", str(base_id), timeout=TIMEOUT)
        expect(submit).to_be_hidden()
        shot("empty-combine")
        back.click()
        expect(scene).to_have_count(0)
        expect(base_tile).to_be_visible()
        check_local_only()
    expect(entry).to_be_visible()
    if reopen:
        hold_reply(page, 6, 68, 2)
    entry.click()
    if reopen:
        await_held_reply(page, timeout=TIMEOUT)
        try:
            expect(scene).to_have_count(0)
            expect(deck).to_have_attribute("data-edit-state", "moving")
            expect(back).to_be_disabled()
            assert wire_since(page, checkpoint) == {"sent": [packet(6, "bibbb", 0, base_id, 0, 0, 2)], "replies": []}
            shot("reopen-save-held")
        finally:
            deliver_reply(page)
    expect(base_slot).to_have_attribute("data-inventory-id", str(base_id), timeout=TIMEOUT)
    if reopen:
        before_reopen = wire_since(page, checkpoint)
        assert before_reopen == {"sent": [packet(6, "bibbb", 0, base_id, 0, 0, 2)], "replies": [packet(68)]}, before_reopen
        checkpoint = wire(page)
        local_storage = dict(before, slots=[(*base[:-1], 2), first, spare])
        check_local_only()
    tile = scene.locator('#lobby-deck-combine-binder button[data-card-id="7001"]')
    expect(tile).to_have_attribute("data-free-copies", "2")
    expect(tile).to_have_attribute("data-inventory-id", str(first_id))
    drag_to_stage(page, stage, tile, 165, 593)
    expect(material_slot).to_have_attribute("data-inventory-id", str(first_id))
    expect(submit).to_be_enabled()
    shot("staged")
    check_local_only()
    back.click()
    expect(scene).to_have_count(0)
    expect(base_tile).to_be_visible()
    expect(binder.locator('button[data-card-id="7001"]')).to_be_visible()
    shot("cancelled")
    check_local_only()

    placements = [(first_id, 1), (base_id, 2)]
    exit_placements = placements[:1] if reopen else placements
    frames = [packet(6, "bibbb", 0, identity, 0, 0, rank) for identity, rank in exit_placements]
    rank_wire = save_deck_edit(page, stage, deck, frames, base_tile, on_held=lambda: shot("save-held"))
    assert not trace["sent"] and not trace["replies"]
    after = dict(before, slots=[(*base[:-1], 2), (*first[:-1], 1), spare])
    assert stored() == after and packed_slots(args.database, avatar_id) == packed
    assert all(not peer.is_closed() for peer in peers) and not errors, errors
    sign_out(page, args.database, player_id)

    page, stage, _, errors, _, restored = open_synthesis_fixture(browser, args, player_id, observe_placement=True)
    deck, binder, _ = weapon_tab(stage)
    binder.locator(f'button[data-slot-inventory-id="{base_id}"]').click()
    expect(deck.locator("#lobby-deck-preview .lobby-deck-combine-face-level")).to_have_text("5")
    expect(deck.locator('#lobby-deck-preview img[data-weapon-passive="44"]')).to_have_count(0)
    shot("relogin")
    expected_ranks = dict(placements)
    assert restored == dict(initial, slots=[dict(row, cardPosition=expected_ranks.get(row["inventoryId"], row["cardPosition"]))
                                           for row in initial["slots"]])
    checkpoint = wire(page)
    close_hall(stage, "deck", deck)
    assert wire_since(page, checkpoint) == no_writes and stored() == after and not errors, errors

    if args.screens:
        proof = {"stage": [780, 680], "before": before, "after": after, "packed": packed, "profiles": [initial, restored],
                 "placement": rank_wire, "beforeReopen": before_reopen, "placements": placements,
                 "synthesis": {"sent": trace["sent"], "replies": trace["replies"]},
                 "cleanBackDidNotWrite": True, "combineBacksDidNotWrite": True}
        (args.screens / "native-binder-rank-proof.json").write_text(json.dumps(proof, indent=2) + "\n")


def check_flash_tray_rules(browser, args):
    """CombineEditDeck#checkCardSetList and getNowUseMaxNum on a Lv5 #9005 with extra base materials."""
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    avatar_id = profile[0]
    assert flags == 0
    before = snapshot(args, avatar_id, player_id)

    def ids(card_id):
        return [row[1] for row in before["slots"] if row[3] == card_id]

    (base_id,) = ids(9005)
    holy, (jade,), (codex,) = ids(5001), ids(5021), ids(5022)
    assert len(holy) == 3, before["slots"]
    page, stage, peers, errors, trace, initial = open_synthesis_fixture(browser, args, player_id, observe_exchange=True)
    data = physical_row(initial, base_id)["combinedData"]
    assert (data["base"], data["baseMax"], data["level"]) == ([1, 0, 0, -1], 2, 5), data

    def shot(label):
        page.mouse.move(548, 655)
        capture(stage, args.screens, f"native-tray-rules-{label}.png", animations="allow")

    deck, binder, _ = weapon_tab(stage)
    binder.locator(f'button[data-slot-inventory-id="{base_id}"]').click()
    deck.locator("#lobby-deck-combine-open").click()
    scene = deck.locator("#lobby-deck-combine")
    expect(scene.locator('[data-combine-slot="0"]')).to_have_attribute("data-inventory-id", str(base_id), timeout=TIMEOUT)
    alert = stage.locator('#login-alert[data-kind="lobby-deck-combine-rejected"]')
    submit = scene.locator("#lobby-deck-combine-submit")

    def tile(card_id):
        return scene.locator(f'#lobby-deck-combine-binder button[data-card-id="{card_id}"]')

    def refused(card_id, title, message, label):
        drag_to_stage(page, stage, tile(card_id), 165, 593)
        expect(alert.locator("#login-alert-title")).to_have_text(title, timeout=TIMEOUT)
        expect(alert.locator("#login-alert-message")).to_have_text(message)
        shot(label)
        alert.locator("#login-alert-ok").click()
        expect(alert).to_have_count(0)

    refused(5022, "警告", "此組合並不會產生效果", "codex-before-jade")
    drag_to_stage(page, stage, tile(5001), 165, 593)
    slot = scene.locator('[data-combine-slot="1"]')
    expect(slot).to_have_attribute("data-quantity", "1", timeout=TIMEOUT)
    drag_to_stage(page, stage, tile(5001), 165, 593)
    expect(slot).to_have_attribute("data-quantity", "2")
    expect(scene.locator("#lobby-deck-combine-quantity-1-increase")).to_have_count(0)
    refused(5001, "警告", "此卡片無法再追加", "holy-over-base-max")
    drag_to_stage(page, stage, tile(5021), 165, 593)
    expect(scene.locator('[data-combine-slot="2"]')).to_have_attribute("data-inventory-id", str(jade), timeout=TIMEOUT)
    scene.locator("#lobby-deck-combine-quantity-1-increase").click()
    expect(slot).to_have_attribute("data-quantity", "3")
    expect(scene.locator("#lobby-deck-combine-quantity-1-increase")).to_have_count(0)
    expect(submit).to_be_enabled()
    assert not trace["sent"] and not trace["replies"]
    shot("staged")
    submit.click()
    presentation = scene.locator("#lobby-deck-combine-presentation")
    expect(presentation).to_be_visible(timeout=TIMEOUT)
    (sent,) = [row["physicalIds"] for row in trace["sent"]]
    assert sent[0] == base_id and sorted(sent[1:4]) == sorted(holy) and sent[4] == jade, sent
    raw, confirmed = trace["replies"]
    inventory, card, *base_stats, base_max = struct.unpack_from(">iibbbbi", bytes.fromhex(raw["uncompressedHex"]))
    assert (confirmed["success"], confirmed["inventoryId"], inventory) == (1, base_id, base_id), trace
    shot("presentation")
    after = snapshot(args, avatar_id, player_id)
    remaining = sorted(row[1] for row in after["slots"])
    assert set(remaining).isdisjoint([*holy, jade]) and codex in remaining and base_id in remaining, after["slots"]
    proof = {"sent": sent, "resultCard": card, "base": base_stats, "baseMax": base_max, "replies": trace["replies"]}
    if args.screens:
        (args.screens / "native-tray-rules-proof.json").write_text(json.dumps(proof, indent=2) + "\n")
    print(json.dumps({key: proof[key] for key in ("sent", "resultCard", "base", "baseMax")}))
    page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--user", required=True)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--screens", type=Path)
    parser.add_argument("--passive-material", type=int, choices=WEAPON_PASSIVE_CASES, default=7001)
    parser.add_argument("--passive-base", type=int, choices=WEAPON_PASSIVE_BASES, default=9005)
    parser.add_argument("--passive-start-exp", type=int, choices=(35, 40, 105, 115, 125), default=105)
    parser.add_argument("--case", choices=("mineral-and-exp", "purchased-weapon", "dedicated-exp", "dedicated-craft",
                                           "dedicated-craft-levelup", "dedicated-craft-passive", "add-passive",
                                           "binder-rank-cancel", "binder-rank-reopen", "tray-rules"), default="mineral-and-exp")
    args = parser.parse_args()
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tools:
        browser = tools.chromium.launch(executable_path="/usr/bin/chromium", args=[
            "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=1",
        ])
        try:
            if args.case == "purchased-weapon":
                check_purchased_weapon_material(browser, args)
            elif args.case == "dedicated-exp":
                check_dedicated_level_up(browser, args)
            elif args.case in ("dedicated-craft", "dedicated-craft-levelup", "dedicated-craft-passive"):
                check_dedicated_craft(browser, args)
            elif args.case == "add-passive":
                check_add_passive(browser, args)
            elif args.case == "tray-rules":
                check_flash_tray_rules(browser, args)
            elif args.case in ("binder-rank-cancel", "binder-rank-reopen"):
                check_cancelled_binder_ranks(browser, args)
            else:
                check_weapons(browser, args)
        finally:
            browser.close()
    print(f"Original Ruby Deck weapon synthesis verified ({args.case})")


if __name__ == "__main__":
    main()
