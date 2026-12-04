#!/usr/bin/env python3
"""Exercise a combined weapon's original Deck slot moves and Data readback."""

import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_source_hall_mutations import (close_hall, drag, observe_mutations, open_hall, packet, save_deck_edit,
                                         snapshot, stage_box, track_sends, wire, wire_since)
from check_source_lobby import TIMEOUT, avatar, capture, music, open_quest_fixture, player, query, wait_logout


def observe_profile(page, origin):
    # Observe the parsed, authenticated Data SC6 without recording the rest of the profile or the session key.
    page.route(origin + "/data-bootstrap.js", lambda route: route.fulfill(content_type="text/javascript", body="""
      import { readDataProfile as decode } from './data-bootstrap.js?qa-combined-slot';
      export * from './data-bootstrap.js?qa-combined-slot';
      export async function readDataProfile(reply, signal) {
        const profile = await decode(reply, signal);
        if (profile.slotInventory && profile.deckChoices) {
          window.qaCombinedSlotProfile = {
            slots: profile.slotInventory,
            decks: profile.deckChoices.map(({index, cost}) => [index, cost]),
          };
        }
        return profile;
      }
    """))


def sign_in(browser, args, player_id, slot_count):
    origin = f"http://127.0.0.1:{args.port}"
    password = args.password_file.read_text().rstrip("\r\n")
    page = browser.new_page(viewport={"width": 780, "height": 680}, device_scale_factor=1)
    observe_mutations(page, origin)
    observe_profile(page, origin)
    stage, peers, errors = open_quest_fixture(page, origin, player_id, args.user, password, startup_records=True)
    check_peers(peers, errors)
    stage_geometry = stage.bounding_box()
    assert stage_geometry and (stage_geometry["width"], stage_geometry["height"]) == (780, 680)
    track_sends(page)
    music(page, "lobby", "ulbgm02.mp3")
    profile = page.evaluate("window.qaCombinedSlotProfile")
    assert profile and len(profile["slots"]) == slot_count
    return page, stage, peers, errors, profile


def sign_out(page, database, player_id):
    page.reload(wait_until="domcontentloaded")
    wait_logout(page, database, player_id)
    page.close()


def weapon_tab(stage):
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-slot-browse", "ready", timeout=TIMEOUT)
    expect(deck).to_have_attribute("data-deck-index", "1")
    deck.locator("#lobby-deck-tab-weapon").click()
    expect(deck).to_have_attribute("data-category", "weapon")
    return deck, deck.locator("#lobby-deck-binder"), deck.locator("#lobby-deck-party .lobby-deck-main-case")


def card(area, identity):
    return area.locator(f'button[data-slot-inventory-id="{identity}"]')


def physical_row(profile, identity):
    (row,) = [row for row in profile["slots"] if row["inventoryId"] == identity]
    return row


def packed_slots(database, avatar_id):
    return query(database, """SELECT s.id, s.card_id, s.level, s.exp, s.combine_param1_str,
        s.combine_param2, s.combine_param3 FROM chara_card_slot_inventories s
        JOIN chara_card_decks d ON s.chara_card_deck_id = d.id WHERE d.avatar_id = ? ORDER BY s.id""", avatar_id)


def check_peers(peers, errors):
    assert len(peers) == 4 and not any(peer.is_closed() for peer in peers) and not errors, errors


def check_slots(browser, args):
    ((player_id, flags),) = player(args.database, args.user)
    (original_profile,) = avatar(args.database, player_id)
    avatar_id = original_profile[0]
    assert flags == 0 and original_profile[3:7] == (1000, 0, 5, 5)
    def stored():
        return snapshot(args, avatar_id, player_id)

    def packed():
        return packed_slots(args.database, avatar_id)

    before = stored()
    (fresh_combined,) = [row for row in before["slots"] if row[3] == 9005]
    (fresh_old,) = [row for row in before["slots"] if row[3] == 208]
    combined_id, old_id = fresh_combined[1], fresh_old[1]
    assert len(before["slots"]) == 2 and fresh_combined == ("Binder", combined_id, 0, 9005, 0, 0)
    assert fresh_old == ("Deck 1", old_id, 0, 208, 0, 0)
    original_parameters = packed()
    assert (combined_id, 9005, 3, 35, "72058148088709120", 536881152, 268435456) in original_parameters

    def check_data(profile, combined_deck, combined_slot, old_deck, old_slot, cost):
        assert [1, cost] in profile["decks"], profile["decks"]
        combined = physical_row(profile, combined_id)
        old = physical_row(profile, old_id)
        fields = ("cardId", "kind", "deckIndex", "deckPosition", "cardPosition", "combined")
        assert [combined[key] for key in fields] == [9005, 0, combined_deck, 0, combined_slot, True], combined
        assert [old[key] for key in fields] == [208, 0, old_deck, 0, old_slot, False], old
        assert combined["combinedData"] == {"base": [1, 0, 0, -1], "add": [0, 0, 0, 0], "baseMax": 2,
            "addMax": 20, "level": 3, "exp": 35, "counts": [0, 0], "maxCounts": [0, 0], "passiveSlots": 1,
            "passivePasses": []}, combined

    def compare_storage(combined, old):
        current = stored()
        assert set(current["slots"]) == {combined, old} and current == dict(before, slots=current["slots"]), current
        assert packed() == original_parameters and avatar(args.database, player_id) == [original_profile]
        return current["slots"]

    def show(stage, label):
        capture(stage, args.screens, f"native-combined-slot-{label}.png", animations="allow")

    def check_details(deck):
        expect(deck.locator("#lobby-deck-slot-name")).to_have_text("強化匕首")
        expect(deck.locator("#lobby-deck-slot-level")).to_have_text("-")
        expect(deck.locator("#lobby-deck-slot-cost")).to_have_text("1")
        face = deck.locator("#lobby-deck-preview .lobby-deck-combine-face")
        expect(face).to_be_visible(timeout=TIMEOUT)
        expect(face.locator(".lobby-deck-combine-face-level")).to_have_text("3")
        expect(face.locator(".lobby-deck-combine-face-attr")).to_have_text(["1", "0", "0", "0", "0", "0", "-1", "0"])

    def drag_moves(page, stage, deck, binder, party, removed, installed, total, *, show_combined_ghost=False):
        checkpoint = wire(page)
        start = stored()
        drag(page, stage, card(party, removed), 270, 180)
        expect(deck.locator("#lobby-deck-total")).to_have_text("8")
        expect(card(binder, removed)).to_be_visible()
        expect(card(party, removed)).to_have_count(0)
        assert stored() == start and wire_since(page, checkpoint) == {"sent": [], "replies": []}

        def moving():
            if show_combined_ghost:
                ghost = deck.locator(f'.lobby-deck-drag-ghost[data-slot-physical-id="{installed}"]')
                expect(ghost.locator(".lobby-deck-combine-face")).to_be_visible()
                show(stage, "combined-drag")

        drag(page, stage, card(binder, installed), 180, 540, moving=moving)
        expect(deck).to_have_attribute("data-edit-state", "draft")
        placed = card(party, installed)
        expect(placed).to_have_attribute("data-deck-position", "0")
        expect(placed).to_have_attribute("data-card-position", "0")
        expect(deck.locator("#lobby-deck-total")).to_have_text(str(total))
        assert stored() == start and wire_since(page, checkpoint) == {"sent": [], "replies": []}
        return placed

    goes_to_binder = lambda row: ("Binder", *row[1:4], 0, 1)
    equips = lambda row: ("Deck 1", *row[1:4], 0, 0)

    page, stage, peers, errors, initial_profile = sign_in(browser, args, player_id, 2)
    check_data(initial_profile, 0, 0, 1, 0, 10)
    deck, binder, party = weapon_tab(stage)
    combined = card(binder, combined_id)
    expect(combined.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
    expect(combined).to_have_attribute("data-draggable-card", "true")
    expect(deck.locator("#lobby-deck-total")).to_have_text("10")
    combined.click()
    check_details(deck)
    expect(deck.locator("#lobby-deck-combine-open")).to_be_visible(timeout=TIMEOUT)
    show(stage, "binder-before")

    checkpoint = wire(page)
    drag(page, stage, combined, 180, 540)
    expect(card(party, old_id)).to_be_visible()
    expect(card(party, combined_id)).to_have_count(0)
    expect(deck).not_to_have_attribute("data-edit-state", "draft")
    expect(deck.locator("#lobby-deck-total")).to_have_text("10")
    assert compare_storage(fresh_combined, fresh_old) == before["slots"]
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []}

    placed = drag_moves(page, stage, deck, binder, party, old_id, combined_id, 9, show_combined_ghost=True)
    expect(placed.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
    assert stage_box(stage, placed) == [143, 463, 84, 120]
    dim_copy = binder.locator(f'button[data-slot-physical-id="{combined_id}"][data-free-copies="0"]')
    expect(dim_copy.locator(".lobby-deck-card-copies")).to_have_text("0/1")
    show(stage, "equip-draft")
    equipped_wire = [packet(6, "bIbbb", 0, old_id, 0, 0, 1), packet(6, "bIbbb", 0, combined_id, 1, 0, 0)]
    held = []
    equipped_trace = save_deck_edit(page, stage, deck, equipped_wire, placed, on_held=lambda: held.append(stored()["slots"]))
    assert set(held[0]) == {fresh_combined, goes_to_binder(fresh_old)}
    assert set(held[1]) == {equips(fresh_combined), goes_to_binder(fresh_old)}
    compare_storage(equips(fresh_combined), goes_to_binder(fresh_old))
    check_peers(peers, errors)
    sign_out(page, args.database, player_id)

    page, stage, peers, errors, equipped_profile = sign_in(browser, args, player_id, 2)
    check_data(equipped_profile, 1, 0, 0, 1, 9)
    deck, binder, party = weapon_tab(stage)
    placed = card(party, combined_id)
    expect(placed.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
    placed.click()
    check_details(deck)
    expect(deck.locator("#lobby-deck-combine-open")).to_be_hidden(timeout=TIMEOUT)
    expect(deck.locator("#lobby-deck-total")).to_have_text("9")
    show(stage, "equipped-after-login")

    ordinary = drag_moves(page, stage, deck, binder, party, combined_id, old_id, 10)
    returned = card(binder, combined_id)
    expect(returned.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
    show(stage, "return-draft")
    returned_wire = [packet(6, "bIbbb", 0, combined_id, 0, 0, 1), packet(6, "bIbbb", 0, old_id, 1, 0, 0)]
    held = []
    return_trace = save_deck_edit(page, stage, deck, returned_wire, ordinary, on_held=lambda: held.append(stored()["slots"]))
    assert set(held[0]) == {goes_to_binder(fresh_combined), goes_to_binder(fresh_old)}
    assert set(held[1]) == {goes_to_binder(fresh_combined), fresh_old}
    final_slots = compare_storage(goes_to_binder(fresh_combined), fresh_old)
    check_peers(peers, errors)
    sign_out(page, args.database, player_id)

    page, stage, peers, errors, returned_profile = sign_in(browser, args, player_id, 2)
    check_data(returned_profile, 0, 1, 1, 0, 10)
    deck, binder, party = weapon_tab(stage)
    card(binder, combined_id).click()
    expect(card(party, old_id)).to_be_visible()
    expect(card(binder, combined_id).locator(".lobby-deck-combine-face")).to_be_visible()
    check_details(deck)
    expect(deck.locator("#lobby-deck-combine-open")).to_be_visible(timeout=TIMEOUT)
    expect(deck.locator("#lobby-deck-total")).to_have_text("10")
    show(stage, "returned-after-login")
    before_back = wire(page)
    close_hall(stage, "deck", deck)
    assert wire_since(page, before_back) == {"sent": [], "replies": []}
    assert compare_storage(goes_to_binder(fresh_combined), fresh_old) == final_slots
    check_peers(peers, errors)
    if args.screens:
        proof = {"stage": [780, 680], "occupiedWasReadOnly": True, "before": before["slots"], "after": final_slots,
                 "unchangedParameters": original_parameters, "physicalIds": [combined_id, old_id],
                 "equip": equipped_trace, "return": return_trace, "profiles": [initial_profile, equipped_profile, returned_profile]}
        (args.screens / "native-combined-slot-proof.json").write_text(json.dumps(proof, indent=2) + "\n")


def check_dedicated_slot(browser, args):
    ((player_id, flags),) = player(args.database, args.user)
    (original_profile,) = avatar(args.database, player_id)
    avatar_id = original_profile[0]
    assert flags == 0 and original_profile[3:7] == (1000, 0, 5, 5)

    def stored():
        return snapshot(args, avatar_id, player_id)

    before = stored()
    (initial_slot,) = before["slots"]
    identity = initial_slot[1]
    assert initial_slot == ("Binder", identity, 0, 10000, 0, 0), initial_slot
    assert [(card_id, position) for name, _, card_id, position in before["cards"] if name == "Deck 1"] == [(21, 0), (3, 1)]
    packed = packed_slots(args.database, avatar_id)
    assert packed == [(identity, 10000, 2, 10, "0", 536881152, 0)], packed
    equipped_slot = ("Deck 1", identity, 0, 10000, 1, 0)

    def check_storage(slot):
        assert stored() == dict(before, slots=[slot])
        assert packed_slots(args.database, avatar_id) == packed

    def check_data(profile, deck_index, deck_position, cost):
        assert [1, cost] in profile["decks"], profile["decks"]
        row = physical_row(profile, identity)
        fields = ("cardId", "kind", "deckIndex", "deckPosition", "cardPosition", "combined")
        assert [row[key] for key in fields] == [10000, 0, deck_index, deck_position, 0, True], row
        data = row["combinedData"]
        assert (data["level"], data["exp"], data["baseMax"], data["addMax"], data["passiveSlots"]) == (2, 10, 2, 20, 0), data
        assert data["base"] == data["add"] == [0, 0, 0, 0], data
        return data

    def check_details(deck):
        expect(deck.locator("#lobby-deck-slot-caption")).to_have_css("font-size", "10px")
        expect(deck.locator("#lobby-deck-slot-caption")).to_have_css("letter-spacing", "1px")
        for field, text in {
            "name": "凱旋之棘", "restriction": "艾伯李斯特", "level": "-", "cost": "1",
            "caption": "展現出征服者威嚴的儀式用長劍",
        }.items():
            expect(deck.locator(f"#lobby-deck-slot-{field}")).to_have_text(text)
        face = deck.locator("#lobby-deck-preview .lobby-deck-combine-face")
        expect(face).to_be_visible(timeout=TIMEOUT)
        expect(face.locator(".lobby-deck-combine-face-level")).to_have_text("2")
        expect(face.locator(".lobby-deck-combine-face-attr")).to_have_text(["0"] * 8)
        expect(face.locator('img[data-weapon-passive="41"]')).to_be_visible()

    def show(stage, label):
        capture(stage, args.screens, f"native-dedicated-slot-{label}.png", animations="allow")

    page, stage, peers, errors, initial = sign_in(browser, args, player_id, 1)
    original_data = check_data(initial, 0, 0, 22)
    deck, binder, party = weapon_tab(stage)
    source = card(binder, identity)
    target = card(party, identity)
    total = deck.locator("#lobby-deck-total")
    expect(source).to_have_attribute("data-draggable-card", "true")
    expect(source.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
    expect(total).to_have_text("22")
    source.click()
    check_details(deck)
    expect(deck.locator("#lobby-deck-combine-open")).to_be_visible(timeout=TIMEOUT)
    show(stage, "binder-before")

    checkpoint = wire(page)
    drag(page, stage, source, 180, 540)
    expect(target).to_have_count(0)
    expect(deck).not_to_have_attribute("data-edit-state", "draft")
    expect(total).to_have_text("22")
    check_storage(initial_slot)
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []}
    show(stage, "wrong-actor")

    drag(page, stage, source, 270, 540)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    expect(target).to_have_attribute("data-deck-position", "1")
    expect(target).to_have_attribute("data-card-position", "0")
    expect(target.locator('img[data-weapon-passive="41"]')).to_be_visible(timeout=TIMEOUT)
    assert stage_box(stage, target) == [232, 463, 84, 120]
    expect(binder.locator(f'[data-slot-physical-id="{identity}"][data-free-copies="0"] .lobby-deck-card-copies')).to_have_text("0/1")
    expect(total).to_have_text("23")
    check_storage(initial_slot)
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []}
    show(stage, "equip-draft")
    installed = save_deck_edit(page, stage, deck, [packet(6, "bIbbb", 0, identity, 1, 1, 0)], target,
                               on_held=lambda: check_storage(equipped_slot))
    check_storage(equipped_slot)
    check_peers(peers, errors)
    sign_out(page, args.database, player_id)

    page, stage, peers, errors, equipped = sign_in(browser, args, player_id, 1)
    assert check_data(equipped, 1, 1, 23) == original_data
    deck, binder, party = weapon_tab(stage)
    target = card(party, identity)
    expect(target.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
    target.click()
    check_details(deck)
    expect(deck.locator("#lobby-deck-combine-open")).to_be_hidden()
    show(stage, "equipped-after-login")

    checkpoint = wire(page)
    drag(page, stage, target, 270, 180)
    returned_card = card(binder, identity)
    expect(target).to_have_count(0)
    expect(returned_card).to_have_attribute("data-free-copies", "1")
    expect(deck.locator("#lobby-deck-total")).to_have_text("22")
    check_storage(equipped_slot)
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []}
    show(stage, "return-draft")
    returned = save_deck_edit(page, stage, deck, [packet(6, "bIbbb", 0, identity, 0, 0, 0)], returned_card,
                              on_held=lambda: check_storage(initial_slot))
    check_storage(initial_slot)
    check_peers(peers, errors)
    sign_out(page, args.database, player_id)

    page, stage, peers, errors, after = sign_in(browser, args, player_id, 1)
    assert check_data(after, 0, 0, 22) == original_data
    deck, binder, _ = weapon_tab(stage)
    card(binder, identity).click()
    check_details(deck)
    expect(deck.locator("#lobby-deck-combine-open")).to_be_visible(timeout=TIMEOUT)
    show(stage, "returned-after-login")
    checkpoint = wire(page)
    close_hall(stage, "deck", deck)
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []}
    check_storage(initial_slot)
    check_peers(peers, errors)
    if args.screens:
        proof = {"stage": [780, 680], "wrongActorWasReadOnly": True, "packed": packed, "physicalId": identity,
                 "equip": installed, "return": returned, "profiles": [initial, equipped, after]}
        (args.screens / "native-dedicated-slot-proof.json").write_text(json.dumps(proof, indent=2) + "\n")


def check_crest_slot(browser, args):
    """A Crest-made dedicated weapon other than #10000 uses its own WeaponCard restriction (DeckEditor.as)."""
    ((player_id, flags),) = player(args.database, args.user)
    (original_profile,) = avatar(args.database, player_id)
    avatar_id = original_profile[0]
    assert flags == 0

    def stored():
        return snapshot(args, avatar_id, player_id)

    before = stored()
    (initial_slot,) = [row for row in before["slots"] if row[3] == args.crest_weapon]
    identity = initial_slot[1]
    materials = [row for row in before["slots"] if row[3] != args.crest_weapon]
    assert initial_slot == ("Binder", identity, 0, args.crest_weapon, 0, 0), initial_slot
    assert all(row[0] == "Binder" for row in materials), materials
    assert [(card_id, position) for name, _, card_id, position in before["cards"] if name == "Deck 1"] == [(21, 0), (3, 1)]
    packed = packed_slots(args.database, avatar_id)
    equipped_slot = ("Deck 1", identity, 0, args.crest_weapon, 0, 0)
    returned_slot = ("Binder", identity, 0, args.crest_weapon, 0, len(materials))

    def check_storage(slot):
        current = stored()
        assert current == dict(before, slots=current["slots"]), current
        assert sorted(current["slots"]) == sorted([slot, *materials]), current["slots"]
        assert packed_slots(args.database, avatar_id) == packed

    def show(stage, label):
        capture(stage, args.screens, f"native-crest-slot-{args.crest_weapon}-{label}.png", animations="allow")

    page, stage, peers, errors, initial = sign_in(browser, args, player_id, len(before["slots"]))
    (initial_cost,) = [cost for index, cost in initial["decks"] if index == 1]
    deck, binder, party = weapon_tab(stage)
    source = card(binder, identity)
    target = card(party, identity)
    total = deck.locator("#lobby-deck-total")
    expect(source).to_have_attribute("data-draggable-card", "true")
    expect(source.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
    shown_total = int(total.inner_text())
    source.click()
    expect(deck.locator("#lobby-deck-slot-restriction")).to_have_text(args.crest_restriction)
    expect(deck.locator("#lobby-deck-slot-cost")).to_have_text("1")
    name = deck.locator("#lobby-deck-slot-name").inner_text()
    show(stage, "binder-before")

    checkpoint = wire(page)
    drag(page, stage, source, 270, 540)
    expect(target).to_have_count(0)
    expect(deck).not_to_have_attribute("data-edit-state", "draft")
    expect(total).to_have_text(str(shown_total))
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []}
    check_storage(initial_slot)
    show(stage, "wrong-actor")

    drag(page, stage, source, 180, 540)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    expect(target).to_have_attribute("data-deck-position", "0")
    expect(target.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
    assert stage_box(stage, target) == [143, 463, 84, 120]
    expect(total).to_have_text(str(shown_total + 1))
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []}
    show(stage, "equip-draft")
    installed = save_deck_edit(page, stage, deck, [packet(6, "bIbbb", 0, identity, 1, 0, 0)], target,
                               on_held=lambda: check_storage(equipped_slot))
    check_storage(equipped_slot)
    check_peers(peers, errors)
    sign_out(page, args.database, player_id)

    page, stage, peers, errors, equipped = sign_in(browser, args, player_id, len(before["slots"]))
    (equipped_cost,) = [cost for index, cost in equipped["decks"] if index == 1]
    assert equipped_cost > initial_cost, (initial_cost, equipped_cost)
    deck, binder, party = weapon_tab(stage)
    target = card(party, identity)
    expect(target.locator(".lobby-deck-combine-face")).to_be_visible(timeout=TIMEOUT)
    expect(deck.locator("#lobby-deck-total")).to_have_text(str(shown_total + 1))
    target.click()
    expect(deck.locator("#lobby-deck-slot-name")).to_have_text(name)
    show(stage, "equipped-after-login")
    checkpoint = wire(page)
    drag(page, stage, target, 270, 180)
    returned_card = card(binder, identity)
    expect(target).to_have_count(0)
    expect(deck.locator("#lobby-deck-total")).to_have_text(str(shown_total))
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []}
    returned = save_deck_edit(page, stage, deck, [packet(6, "bIbbb", 0, identity, 0, 0, len(materials))], returned_card,
                              on_held=lambda: check_storage(returned_slot))
    check_storage(returned_slot)
    check_peers(peers, errors)
    sign_out(page, args.database, player_id)

    page, stage, peers, errors, after = sign_in(browser, args, player_id, len(before["slots"]))
    assert [cost for index, cost in after["decks"] if index == 1] == [initial_cost]
    sign_out(page, args.database, player_id)
    if args.screens:
        proof = {"weapon": args.crest_weapon, "name": name, "physicalId": identity, "deckCost": [initial_cost, equipped_cost],
                 "shownTotal": [shown_total, shown_total + 1], "equip": installed, "return": returned}
        (args.screens / f"native-crest-slot-{args.crest_weapon}-proof.json").write_text(json.dumps(proof, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--user", required=True)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--screens", type=Path)
    parser.add_argument("--case", choices=("ordinary", "dedicated", "crest"), default="ordinary")
    parser.add_argument("--crest-weapon", type=int, default=10002, help="weapon-synthesis-passive-dedicated base")
    parser.add_argument("--crest-restriction", default="古魯瓦爾多")
    args = parser.parse_args()
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tools:
        browser = tools.chromium.launch(executable_path="/usr/bin/chromium", args=[
            "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=1",
        ])
        try:
            {"dedicated": check_dedicated_slot, "crest": check_crest_slot}.get(args.case, check_slots)(browser, args)
        finally:
            browser.close()
    print("Original Ruby combined weapon equip, return, and Data SC6 readback verified")


if __name__ == "__main__":
    main()
