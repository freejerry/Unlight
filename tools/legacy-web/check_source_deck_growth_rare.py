#!/usr/bin/env python3
"""Verify character growth and NEXT progress against isolated original Ruby."""

import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from check_source_deck_growth import observe_chain_audio, observe_growth_wire
from check_source_hall_mutations import await_held_reply, close_hall, deliver_reply, hold_reply, open_hall, packet, snapshot, stage_box
from check_source_library import track_library_session_key
from check_source_lobby import TIMEOUT, avatar, canvas_rgb, capture, music, open_quest_fixture, player


MATERIALS = (1, 10006, 10007, 10008, 10009)
EPISODE_RECIPE = ((1, 10), (10021, 15), (10022, 15), (10006, 5), (10010, 5))
RARE_CHAIN = (
    (6, 7, ((6, 1), (2, 10), (10006, 10), (10007, 10), (10008, 10)), (7, 10012)),
    (3, 8, ((7, 1), (3, 10), (10006, 10), (10007, 10), (10008, 10)), (4, 8)),
    (8, 9, ((8, 1), (4, 10), (10007, 10), (10008, 10), (10009, 20)), (9, 10012)),
    (5, 10, ((9, 1), (5, 10), (10012, 3), (10009, 15), (10010, 30)), (10,)),
)

FACE = "canvas.lobby-deck-card-face:not([hidden])"
GROWTH_SOURCE = f"#lobby-deck-growth > .lobby-deck-growth-card {FACE}"
RED = (229, 0, 0)
MUTED_RED = (102, 76, 76)


def check_first_growth(page, args):
    episode = args.case.startswith("episode-")
    target_id = 5001 if episode else 6
    recipe = dict(EPISODE_RECIPE) if episode else dict.fromkeys(MATERIALS, 10)
    short = args.case.endswith("-short")
    label_prefix = "episode-first" if episode else "rare-first"
    face_paths = {f"/source-login/card-art/illustration-{card_id}.png" for card_id in (1, target_id, *tuple(recipe)[1:])}
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    assert flags == 0 and profile[5:7] == (5, 5)

    def read():
        return snapshot(args, profile[0], player_id)

    before = read()
    (active,) = [row for row in before["cards"] if row[0] == "Deck 1"]
    assert active[2:] == (1, 0) and not any(row[2] == target_id for row in before["cards"])
    assert before["currency"] == [(1000, 1)] and not before["slots"] and not before["payments"]
    materials = {card_id: [row[1] for row in before["cards"] if row[0] == "Binder" and row[2] == card_id] for card_id in recipe}
    original_counts = {card_id: len(ids) for card_id, ids in materials.items()}
    expected_counts = recipe.copy()
    if short:
        expected_counts[next(reversed(recipe))] -= 1
    assert original_counts == expected_counts

    trace = observe_growth_wire(page)
    observe_chain_audio(page)
    received_art = {}

    def track_art(response):
        path = urlsplit(response.url).path
        if response.ok and (path in face_paths or path.endswith("/chain-locked-5.png") or "/chain-open-5-" in path):
            received_art[path] = response

    page.on("response", track_art)
    origin = f"http://127.0.0.1:{args.port}"
    stage, sockets, errors = open_quest_fixture(page, origin, player_id, args.user, args.password_file.read_text().rstrip("\r\n"),
                                               startup_records=True)
    peers = tuple(sockets)
    assert len(peers) == 4 and not any(peer.is_closed() for peer in peers)
    music(page, "lobby", "ulbgm02.mp3")
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    track_library_session_key(args.database, player_id, trace)
    frame = stage.bounding_box()
    assert frame and (frame["width"], frame["height"]) == (780, 680)
    growth = deck.locator("#lobby-deck-growth")
    details = growth.locator("#lobby-deck-growth-details")
    opener = deck.locator("#lobby-deck-growth-open")
    active_card = deck.locator(f'#lobby-deck-party button[data-inventory-id="{active[1]}"][data-card-id="1"]')
    target = growth.locator(f'button[data-growth-target-id="{target_id}"]')
    unlock = growth.locator("#lobby-deck-growth-unlock")
    quantity = growth.locator("#lobby-deck-growth-quantity")
    result = deck.locator("#lobby-deck-growth-result")
    next_samples = {}

    def click(x, y):
        page.mouse.click(frame["x"] + x, frame["y"] + y)

    def shot(label):
        page.mouse.move(frame["x"] + 550, frame["y"] + 640)
        capture(stage, args.screens, f"native-{label_prefix}-{label}.png", animations="allow")

    def check_face(container):
        canvas = container.locator("canvas.lobby-deck-card-face:not([hidden])")
        expect(canvas).to_be_visible(timeout=TIMEOUT)
        assert canvas.evaluate("node => node.width === 168 && node.height === 240 && "
                               "node.getContext('2d').getImageData(84, 110, 1, 1).data[3] > 0")

    def browse(counts, label):
        expect(active_card).to_be_visible()
        click(214, 521)
        expect(opener).to_be_visible(timeout=TIMEOUT)
        click(664, 308)
        expect(growth).to_have_attribute("data-state", "browse", timeout=TIMEOUT)
        expect(growth.locator("button[data-growth-target-id]")).to_have_count(3)
        for card_id, x in ((2, 36), (6, 244), (5001, 452)):
            candidate = growth.locator(f'button[data-growth-target-id="{card_id}"]')
            assert stage_box(stage, candidate) == [x, 158, 91.5, 128.5]
            check_face(candidate)
        next_samples[f"source-{label}"] = canvas_rgb(page, GROWTH_SOURCE, [(70, 36), (130, 36)],
                                                       [RED, RED if counts[1] else MUTED_RED])
        next_samples[f"zero-owned-target-{label}"] = canvas_rgb(page, f'[data-growth-target-id="2"] {FACE}',
                                                                  [(65, 36), (150, 36)], [MUTED_RED, MUTED_RED])
        shot(f"tree-{label}")
        click(495 if episode else 287, 220)
        expect(target).to_have_attribute("aria-pressed", "true")
        expect(details).to_have_css("opacity", "1", timeout=TIMEOUT)
        groups = details.locator("[data-growth-material-id]")
        assert groups.evaluate_all("nodes => nodes.map(node => Number(node.dataset.growthMaterialId))") == list(recipe)
        for index, (card_id, owned) in enumerate(counts.items()):
            group = details.locator(f'[data-growth-material-id="{card_id}"]')
            required = recipe[card_id]
            enough = owned >= required
            expect(group).to_have_attribute("data-owned-count", str(owned))
            expect(group).to_have_attribute("data-required-count", str(required))
            expect(group.locator(".lobby-deck-growth-owned")).to_have_text(f"所持數x{owned}")
            needed = group.locator(".lobby-deck-growth-required")
            expect(needed).to_have_text(str(required))
            expect(needed).to_have_attribute("data-enough", str(enough).lower())
            expect(needed).to_have_css("color", "rgb(255, 255, 255)" if enough else "rgb(255, 0, 0)")
            assert stage_box(stage, group.locator(".lobby-deck-growth-card")) == [422 - 100 * index, 407, 84, 120]
            check_face(group)
        # RequirementsView renders the candidate's ingredients as foe faces.
        material = canvas_rgb(page, f'[data-growth-material-id="1"] {FACE}', [(70, 36), (130, 36)])
        assert all(tuple(pixel) not in (RED, MUTED_RED) for pixel in material), material
        next_samples[f"material-without-next-{label}"] = material
        for arrow in ("increase", "decrease"):
            expect(growth.locator(f"#lobby-deck-growth-{arrow}")).to_be_hidden()
        if all(counts[card_id] >= required for card_id, required in recipe.items()):
            expect(unlock).to_be_enabled()
            expect(unlock).to_be_visible()
            expect(quantity).to_have_text("1")
            expect(quantity).to_be_visible()
        else:
            expect(unlock).to_be_hidden()
            expect(quantity).to_be_hidden()
        shot(f"materials-{label}")

    def check_no_write(original, label):
        sent = trace["sent"][:]
        previous_replies = trace["replies"][:]
        click(712, 584)
        expect(growth).to_have_attribute("data-state", "browse")
        expect(result).to_be_hidden()
        shot(f"{label}-no-write")
        assert trace["sent"] == sent and trace["replies"] == previous_replies and read() == original
        click(736, 16)
        expect(growth).to_be_hidden(timeout=TIMEOUT)

    browse(original_counts, "four-ready-one-short" if short else "five-of-five")
    assert not trace["sent"] and not trace["replies"] and read() == before
    if short:
        check_no_write(before, "short" if episode else "nine")
        evidence = {"before": before, "after": before, "wire": trace["sent"], "short": original_counts}
    else:
        if episode:
            click(736, 16)
            expect(growth).to_be_hidden(timeout=TIMEOUT)
            expect(active_card).to_be_visible()
            assert not trace["sent"] and not trace["replies"] and read() == before
            shot("back-without-exchange")
            browse(original_counts, "reopened")
        hold_reply(page, 15, 14, None)
        click(712, 584)
        await_held_reply(page, timeout=TIMEOUT)
        expect(growth).to_have_attribute("data-state", "pending")
        expect(details).to_be_hidden()
        expect(result).to_be_hidden()
        expect(unlock).to_be_disabled()
        assert page.evaluate("window.qaGrowthChain.requested") == 0
        commands = [packet(15, "ii", target_id, 1)]
        assert trace["sent"] == commands, trace["sent"]
        (receipt,) = trace["replies"]
        ordered_spend = [inventory for ids in materials.values() for inventory in reversed(ids)]
        assert receipt["success"] and receipt["targetId"] == target_id and len(ordered_spend) == sum(recipe.values())
        assert receipt["lostInventoryIds"] == ordered_spend and active[1] not in ordered_spend
        spent = set(ordered_spend)
        result_id = receipt["resultInventoryId"]
        after = read()
        expected = {row for row in before["cards"] if row[1] not in spent} | {("Binder", result_id, target_id, 0)}
        assert set(after["cards"]) == expected and active in after["cards"]
        assert after == dict(before, cards=after["cards"])
        next_samples["held-reply"] = canvas_rgb(page, GROWTH_SOURCE, [(70, 36), (130, 36)], [RED, RED])
        shot("holding-real-episode-receipt" if episode else "holding-real-r1-receipt")
        deliver_reply(page)
        expect(growth).to_have_attribute("data-state", "result", timeout=TIMEOUT)
        expect(result).to_have_attribute("data-card-id", str(target_id))
        expect(result).to_have_attribute("data-inventory-id", str(result_id))
        expect(result).to_have_attribute("data-quantity", "1")
        expect(result).to_have_attribute("data-outcome", "confirmed")
        next_samples["after-reply"] = canvas_rgb(page, GROWTH_SOURCE, [(70, 36), (130, 36)], [RED, MUTED_RED])
        shot("result-entered")
        check_face(result)
        expect(result).to_have_attribute("data-animation", "settled", timeout=TIMEOUT)
        page.wait_for_function("() => window.qaGrowthChain.playing === 1", timeout=TIMEOUT)
        assert page.evaluate("window.qaGrowthChain.requested") == 1
        if episode:
            next_samples["episode-without-next"] = canvas_rgb(page, f'#lobby-deck-growth-result {FACE}',
                                                                [(70, 36), (130, 36)], [(88, 87, 81), (79, 77, 71)],
                                                                tolerance=4)
        else:
            next_samples["r1-five-materials"] = canvas_rgb(page, f'#lobby-deck-growth-result {FACE}',
                                                             [(x, 36) for x in (55, 60, 90, 118, 153)],
                                                             [RED, (76, 102, 76), (76, 0, 102), MUTED_RED, (76, 102, 76)],
                                                             tolerance=2)
        shot("result-settled")
        click(288, 607)
        expect(growth).to_be_hidden(timeout=TIMEOUT)
        binder_card = deck.locator(f'#lobby-deck-binder button[data-inventory-id="{result_id}"][data-card-id="{target_id}"]')
        expect(binder_card).to_be_visible()
        expect(active_card).to_be_visible()
        shot("deck-after")
        if episode:
            expect(deck).to_have_attribute("data-category", "character")
            expect(binder_card.locator(".lobby-deck-card-copies")).to_have_text("1/1")
            binder_card.click()
            check_face(binder_card)
            expect(opener).to_be_hidden()
            shot("episode-in-character-binder")
        browse(dict.fromkeys(recipe, 0), "all-five-empty-after-success")
        check_no_write(after, "empty")
        assert trace["sent"] == commands and trace["replies"] == [receipt]
        assert any(path.endswith("/chain-locked-5.png") for path in received_art)
        assert any("/chain-open-5-" in path for path in received_art), sorted(received_art)
        evidence = {"before": before, "after": after, "wire": trace["sent"], "receipt": receipt,
                    "materials": materials, "activePhysicalId": active[1], "emptyAttemptWrites": [],
                    "chainPlayback": page.evaluate("window.qaGrowthChain")}

    close_hall(stage, "deck", deck)
    assert read() == evidence["after"] and tuple(sockets) == peers and not any(peer.is_closed() for peer in peers)
    assert not errors, errors
    assert face_paths <= received_art.keys(), (face_paths - received_art.keys(), sorted(received_art))
    if args.screens:
        evidence["art"] = {path: hashlib.sha256(response.body()).hexdigest() for path, response in sorted(received_art.items())}
        evidence["nextSamples"] = next_samples
        (args.screens / f"native-{label_prefix}-proof.json").write_text(
            json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def check_rare_chain(page, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    assert flags == 0 and profile[5:7] == (5, 5)

    def read():
        return snapshot(args, profile[0], player_id)

    def binder(storage, card_id):
        return [row[1] for row in storage["cards"] if row[0] == "Binder" and row[2] == card_id]

    start = read()
    active = [row for row in start["cards"] if row[0] in ("Deck 1", "Deck 2")]
    assert [(name, card, pos) for name, _, card, pos in active] == [("Deck 1", 6, 0), ("Deck 2", 5, 0)]
    assert start["currency"] == [(1000, 1)] and not start["slots"] and not start["payments"]
    stock = {6: 1, 2: 10, 3: 10, 4: 10, 5: 10, 10006: 20, 10007: 30, 10008: 30, 10009: 35, 10010: 30, 10012: 3}
    assert {card_id: len(binder(start, card_id)) for card_id in stock} == stock
    assert all(not binder(start, card_id) for card_id in (7, 8, 9, 10))
    trace = observe_growth_wire(page)
    observe_chain_audio(page)
    origin = f"http://127.0.0.1:{args.port}"
    stage, sockets, errors = open_quest_fixture(page, origin, player_id, args.user, args.password_file.read_text().rstrip("\r\n"),
                                               startup_records=True)
    peers = tuple(sockets)
    assert len(peers) == 4 and not any(peer.is_closed() for peer in peers)
    music(page, "lobby", "ulbgm02.mp3")
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    track_library_session_key(args.database, player_id, trace)
    frame = stage.bounding_box()
    assert frame and (frame["width"], frame["height"]) == (780, 680)
    growth = deck.locator("#lobby-deck-growth")
    opener = deck.locator("#lobby-deck-growth-open")
    details = growth.locator("#lobby-deck-growth-details")
    unlock = growth.locator("#lobby-deck-growth-unlock")
    result = deck.locator("#lobby-deck-growth-result")
    active_card = deck.locator(f'#lobby-deck-party button[data-inventory-id="{active[0][1]}"]')

    def click(x, y):
        page.mouse.click(frame["x"] + x, frame["y"] + y)

    def shot(label):
        page.mouse.move(frame["x"] + 550, frame["y"] + 640)
        capture(stage, args.screens, f"native-rare-chain-{label}.png", animations="allow")

    def face(container):
        canvas = container.locator("canvas.lobby-deck-card-face:not([hidden])")
        expect(canvas).to_be_visible(timeout=TIMEOUT)
        assert canvas.evaluate("node => node.width === 168 && node.height === 240 && "
                               "node.getContext('2d').getImageData(84, 110, 1, 1).data[3] > 0")

    def browse(source, candidates):
        if source == 6:
            expect(active_card).to_be_visible()
            click(214, 521)
        else:
            source_card = deck.locator(f'#lobby-deck-binder button[data-card-id="{source}"]')
            expect(source_card).to_be_visible()
            if source == 8:
                expect(source_card).to_have_attribute("data-inventory-id", str(phases[-1]["receipt"]["resultInventoryId"]))
            source_card.click()
        expect(opener).to_be_visible(timeout=TIMEOUT)
        click(664, 308)
        expect(growth).to_have_attribute("data-state", "browse", timeout=TIMEOUT)
        targets = growth.locator("[data-growth-target-id]")
        assert targets.evaluate_all("nodes => nodes.map(node => Number(node.dataset.growthTargetId))") == list(candidates)
        boxes = {}
        for article, x in zip(candidates, (244,) if len(candidates) == 1 else (140, 348), strict=True):
            card = growth.locator(f'button[data-growth-target-id="{article}"]')
            assert stage_box(stage, card) == [x, 158, 91.5, 128.5]
            face(card)
            boxes[article] = (x + 43, 220)
        return boxes

    phases, commands = [], []
    for index, (source, target, recipe, candidates) in enumerate(RARE_CHAIN):
        tag = f"r{target - 5}"
        before = read()
        points = browse(source, candidates)
        shot(f"tree-{tag}")
        if index == 0:
            click(*points[10012])
            expect(details.locator('[data-growth-material-id="6"]')).to_have_attribute("data-required-count", "1")
            shot("ex-preview-without-dispatch")
            assert not trace["sent"] and read() == before
        click(*points[target])
        selected = growth.locator(f'button[data-growth-target-id="{target}"]')
        expect(selected).to_have_attribute("aria-pressed", "true")
        expect(details).to_have_css("opacity", "1", timeout=TIMEOUT)
        groups = details.locator("[data-growth-material-id]")
        assert groups.evaluate_all("nodes => nodes.map(node => Number(node.dataset.growthMaterialId))") == [card for card, _ in recipe]
        spent = []
        for card_index, (card_id, required) in enumerate(recipe):
            material = details.locator(f'[data-growth-material-id="{card_id}"]')
            known = binder(before, card_id)
            assert len(known) >= required
            spent.extend(reversed(known[-required:]))
            expect(material).to_have_attribute("data-owned-count", str(len(known)))
            expect(material).to_have_attribute("data-required-count", str(required))
            assert stage_box(stage, material.locator(".lobby-deck-growth-card")) == [422 - 100 * card_index, 407, 84, 120]
            face(material)
        if phases:
            assert spent[0] == phases[-1]["receipt"]["resultInventoryId"]
        expect(unlock).to_be_visible()
        expect(unlock).to_be_enabled()
        expect(growth.locator("#lobby-deck-growth-quantity")).to_have_text("1")
        assert trace["sent"] == commands and read() == before
        shot(f"materials-{tag}")
        if index == 0:
            hold_reply(page, 15, 14, None)
        click(712, 584)
        if index == 0:
            await_held_reply(page, timeout=TIMEOUT)
            expect(growth).to_have_attribute("data-state", "pending")
            expect(details).to_be_hidden()
            expect(result).to_be_hidden()
            assert page.evaluate("window.qaGrowthChain.requested") == 0
            shot(f"reply-held-{tag}")
            deliver_reply(page)
        expect(growth).to_have_attribute("data-state", "result", timeout=TIMEOUT)
        commands.append(packet(15, "ii", target, source))
        assert trace["sent"] == commands and len(trace["replies"]) == index + 1
        receipt = trace["replies"][-1]
        assert receipt["success"] and receipt["targetId"] == target and receipt["lostInventoryIds"] == spent
        physical = receipt["resultInventoryId"]
        expect(result).to_have_attribute("data-inventory-id", str(physical))
        expect(result).to_have_attribute("data-card-id", str(target))
        expect(result).to_have_attribute("data-outcome", "confirmed")
        face(result)
        expect(result).to_have_attribute("data-animation", "settled", timeout=TIMEOUT)
        page.wait_for_function("count => window.qaGrowthChain.playing === count", arg=index + 1, timeout=TIMEOUT)
        shot(f"result-{tag}")
        after = read()
        expected = {row for row in before["cards"] if row[1] not in spent} | {("Binder", physical, target, 0)}
        assert set(after["cards"]) == expected and all(row in after["cards"] for row in active)
        assert after["items"][:len(before["items"])] == before["items"]
        granted = after["items"][len(before["items"]):]
        assert [row[1:] for row in granted] == ([(10, 0)] if index == 0 else []), granted
        assert after == dict(before, cards=after["cards"], items=after["items"])
        click(288, 607)
        expect(growth).to_be_hidden(timeout=TIMEOUT)
        expect(deck.locator(f'#lobby-deck-binder button[data-inventory-id="{physical}"]')).to_be_visible()
        expect(active_card).to_be_visible()
        shot(f"deck-after-{tag}")
        phases.append({"source": source, "target": target, "recipe": recipe, "receipt": receipt,
                       "storage": after, "rewardItems": granted})

    final = read()
    assert [len(binder(final, card_id)) for card_id in (6, 7, 8, 9, 10)] == [0, 0, 0, 0, 1]
    close_hall(stage, "deck", deck)
    assert read() == final and tuple(sockets) == peers and not any(peer.is_closed() for peer in peers)
    assert not errors, errors
    if args.screens:
        proof = {"stage": [780, 680], "sent": commands, "storageBefore": start, "protectedDecks": active,
                 "phases": phases, "storageAfter": final, "chainPlayback": page.evaluate("window.qaGrowthChain"),
                 "heldFirstRealReceipt": True, "previewNeverDispatched": True}
        (args.screens / "native-rare-chain-proof.json").write_text(json.dumps(proof, ensure_ascii=False, indent=2) + "\n",
                                                                  encoding="utf-8")


def check_chaos_conversion(page, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    assert flags == 0 and profile[5:7] == (5, 5)

    def read():
        return snapshot(args, profile[0], player_id)

    start = read()
    (active,) = [row for row in start["cards"] if row[0] == "Deck 1"]
    materials = [row[1] for row in start["cards"] if row[0] == "Binder" and row[2] == 6]
    assert active[2:] == (6, 0) and len(materials) == 2 and not any(row[2] == 10012 for row in start["cards"])
    assert start["currency"] == [(1000, 1)] and not start["slots"] and not start["payments"]
    trace = observe_growth_wire(page)
    observe_chain_audio(page)
    page.add_init_script("""(() => {
      window.qaChaosClick = { requested: 0, playing: 0 };
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        const clicked = (this.currentSrc || this.src).endsWith('/ulse01.mp3');
        if (clicked) window.qaChaosClick.requested++;
        const playback = play.apply(this, args);
        if (clicked) playback.then(() => window.qaChaosClick.playing++, () => {});
        return playback;
      };
    })();""")
    origin = f"http://127.0.0.1:{args.port}"
    stage, sockets, errors = open_quest_fixture(page, origin, player_id, args.user, args.password_file.read_text().rstrip("\r\n"),
                                               startup_records=True)
    peers = tuple(sockets)
    assert len(peers) == 4 and not any(peer.is_closed() for peer in peers)
    music(page, "lobby", "ulbgm02.mp3")
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    track_library_session_key(args.database, player_id, trace)
    frame = stage.bounding_box()
    assert frame and (frame["width"], frame["height"]) == (780, 680)
    growth = deck.locator("#lobby-deck-growth")
    opener = deck.locator("#lobby-deck-growth-open")
    target = growth.locator('button[data-growth-target-id="10012"]')
    material = growth.locator('[data-growth-material-id="6"]')
    unlock = growth.locator("#lobby-deck-growth-unlock")
    quantity = growth.locator("#lobby-deck-growth-quantity")
    increase = growth.locator("#lobby-deck-growth-increase")
    decrease = growth.locator("#lobby-deck-growth-decrease")
    details = growth.locator("#lobby-deck-growth-details")
    confirm = deck.locator("#lobby-deck-growth-confirm")
    confirm_panel = confirm.locator("#lobby-deck-growth-confirm-panel")
    yes = confirm.locator("#lobby-deck-growth-confirm-yes")
    no = confirm.locator("#lobby-deck-growth-confirm-no")
    result = deck.locator("#lobby-deck-growth-result")
    equipped = deck.locator(f'#lobby-deck-party button[data-inventory-id="{active[1]}"][data-card-id="6"]')

    def click(x, y):
        page.mouse.click(frame["x"] + x, frame["y"] + y)

    def shot(label):
        page.mouse.move(frame["x"] + 550, frame["y"] + 640)
        capture(stage, args.screens, f"native-chaos-{label}.png", animations="allow")

    def open_tree():
        expect(equipped).to_be_visible()
        click(214, 521)
        expect(opener).to_be_visible(timeout=TIMEOUT)
        click(664, 308)
        expect(growth).to_have_attribute("data-state", "browse", timeout=TIMEOUT)
        assert stage_box(stage, target) == [348, 158, 91.5, 128.5]
        expect(target.locator("canvas.lobby-deck-card-face:not([hidden])")).to_be_visible(timeout=TIMEOUT)

    def select_material(owned):
        click(389, 220)
        expect(target).to_have_attribute("aria-pressed", "true")
        expect(material).to_have_attribute("data-owned-count", str(owned))
        expect(material).to_have_attribute("data-required-count", "1")
        expect(material.locator("canvas.lobby-deck-card-face:not([hidden])")).to_be_visible(timeout=TIMEOUT)
        expect(details).to_have_css("opacity", "1", timeout=TIMEOUT)

    def open_confirmation(label):
        click(712, 584)
        expect(growth).to_have_attribute("data-state", "confirming")
        expect(confirm).to_be_visible()
        expect(confirm.locator("#lobby-deck-growth-confirm-title")).to_have_text("警告")
        expect(confirm.locator("#lobby-deck-growth-confirm-message")).to_have_text("要將艾伯李斯特 R1換成混沌元素嗎？")
        expect(yes).to_have_text("YES")
        expect(no).to_have_text("NO")
        expect(details).to_be_hidden()
        assert stage_box(stage, confirm) == [0, 0, 760, 680]
        box = stage_box(stage, confirm_panel)
        yes_box, no_box = stage_box(stage, yes), stage_box(stage, no)
        assert box == [250, 280, 260, 150], box
        assert yes_box == [315, 380, 60, 23] and no_box == [385, 380, 60, 23], (yes_box, no_box)
        assert trace["sent"] == trace["replies"] == [] and read() == start
        shot(label)
        return {"panel": box, "yes": yes_box, "no": no_box}

    open_tree()
    shot("tree")
    select_material(2)
    expect(quantity).to_have_text("1")
    expect(increase).to_be_visible()
    expect(decrease).to_be_hidden()
    geometry = open_confirmation("confirm-no")
    no_clicks = page.evaluate("window.qaChaosClick.requested")
    no.click()
    expect(confirm).to_be_hidden()
    expect(growth).to_have_attribute("data-state", "browse")
    expect(target).to_have_attribute("aria-pressed", "false")
    expect(target).to_be_focused()
    expect(quantity).to_be_hidden()
    expect(unlock).to_be_hidden()
    assert page.evaluate("window.qaChaosClick.requested") == no_clicks + 1
    assert page.evaluate("window.qaGrowthChain.requested") == 0
    assert trace["sent"] == trace["replies"] == [] and read() == start
    shot("after-no")

    select_material(2)
    expect(quantity).to_have_text("1")
    click(648, 564)
    expect(quantity).to_have_text("2")
    expect(increase).to_be_hidden()
    expect(decrease).to_be_visible()
    shot("quantity-two")
    assert open_confirmation("confirm-yes-two") == geometry
    yes_clicks = page.evaluate("window.qaChaosClick.requested")
    hold_reply(page, 15, 14, None)
    yes.click()
    await_held_reply(page, timeout=TIMEOUT)
    expect(confirm).to_be_hidden()
    expect(growth).to_have_attribute("data-state", "pending")
    expect(result).to_be_hidden()
    assert page.evaluate("window.qaChaosClick.requested") == yes_clicks + 1
    assert page.evaluate("window.qaGrowthChain.requested") == 0
    expected_commands = [packet(15, "ii", 10012, 6)] * 2
    assert trace["sent"] == expected_commands, trace["sent"]
    shot("holding-real-receipt")
    deliver_reply(page)
    expect(growth).to_have_attribute("data-state", "result", timeout=TIMEOUT)
    assert len(trace["replies"]) == 2 and all(row["success"] and row["targetId"] == 10012 for row in trace["replies"])
    assert [spent for row in trace["replies"] for spent in row["lostInventoryIds"]] == materials[::-1]
    awarded = [row["resultInventoryId"] for row in trace["replies"]]
    assert len(set(awarded)) == 2
    expect(result).to_have_attribute("data-card-id", "10012")
    expect(result).to_have_attribute("data-quantity", "2")
    expect(result).to_have_attribute("data-inventory-ids", ",".join(map(str, awarded)))
    expect(result).to_have_attribute("data-animation", "settled", timeout=TIMEOUT)
    expect(result.locator('img[src*="/chain-"]')).to_have_count(0)
    expect(result.locator("canvas.lobby-deck-card-face:not([hidden])")).to_be_visible(timeout=TIMEOUT)
    page.wait_for_function("() => window.qaGrowthChain.playing === 2", timeout=TIMEOUT)
    assert page.evaluate("window.qaGrowthChain.requested") == 2
    shot("result")

    after = read()
    expected = {row for row in start["cards"] if row[1] not in materials} | {("Binder", physical, 10012, 0) for physical in awarded}
    assert set(after["cards"]) == expected and active in after["cards"] and after == dict(start, cards=after["cards"])
    click(288, 607)
    expect(growth).to_be_hidden(timeout=TIMEOUT)
    deck.locator("#lobby-deck-tab-other").click()
    binder_group = deck.locator('#lobby-deck-binder button[data-card-id="10012"]')
    expect(binder_group.locator(".lobby-deck-card-copies")).to_have_text("2/2")
    expect(equipped).to_be_visible()
    shot("binder-two")
    deck.locator("#lobby-deck-tab-character").click()
    open_tree()
    select_material(0)
    expect(quantity).to_be_hidden()
    expect(unlock).to_be_hidden()
    click(712, 584)
    expect(confirm).to_be_hidden()
    assert trace["sent"] == expected_commands and len(trace["replies"]) == 2 and read() == after
    shot("no-free-material")
    click(736, 16)
    expect(growth).to_be_hidden(timeout=TIMEOUT)
    close_hall(stage, "deck", deck)
    assert read() == after and tuple(sockets) == peers and not any(peer.is_closed() for peer in peers)
    assert not errors, errors
    if args.screens:
        evidence = {"stage": [780, 680], "warning": "要將艾伯李斯特 R1換成混沌元素嗎？", "confirmGeometry": geometry,
                    "storageBefore": start, "protectedDeckCard": active, "wire": trace["sent"], "replies": trace["replies"],
                    "storageAfter": after, "noWritesOnNoOrShortage": True, "choiceClickCount": {"no": 1, "yes": 1},
                    "chainPlayback": page.evaluate("window.qaGrowthChain")}
        (args.screens / "native-chaos-proof.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n",
                                                             encoding="utf-8")


def check_next_matrix(page, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    assert flags == 0 and profile[5:7] == (5, 5)
    before = snapshot(args, profile[0], player_id)
    equipped = [row for row in before["cards"] if row[0] != "Binder"]
    assert [(name, card_id, position) for name, _, card_id, position in equipped] == [
        ("Deck 1", 2, 0), ("Deck 2", 2, 0), ("Deck 3", 5, 0),
    ]
    assert len({row[1] for row in equipped}) == 3
    assert not any(row[0] == "Binder" and row[2] in (2, 3, 5) for row in before["cards"])
    trace = observe_growth_wire(page)
    stage, sockets, errors = open_quest_fixture(
        page, f"http://127.0.0.1:{args.port}", player_id, args.user,
        args.password_file.read_text().rstrip("\r\n"), startup_records=True,
    )
    peers = tuple(sockets)
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    track_library_session_key(args.database, player_id, trace)
    frame = stage.bounding_box()
    assert frame and (frame["width"], frame["height"]) == (780, 680)
    growth = deck.locator("#lobby-deck-growth")
    preview = f"#lobby-deck-preview {FACE}"
    normal_points = [(70, 36), (130, 36)]

    def click(x, y):
        page.mouse.click(frame["x"] + x, frame["y"] + y)

    def shot(label):
        page.mouse.move(frame["x"] + 550, frame["y"] + 640)
        capture(stage, args.screens, f"native-next-matrix-{label}.png", animations="allow")

    copies = deck.locator('#lobby-deck-binder button[data-card-id="2"] .lobby-deck-card-copies')
    expect(copies).to_have_text("0/2")
    click(214, 521)
    expect(deck.locator("#lobby-deck-card-id")).to_have_text("2")
    next_samples = {"all-decks-2-of-4": canvas_rgb(page, preview, normal_points, [RED, MUTED_RED])}
    shot("two-decks-no-binder")
    click(664, 308)
    expect(growth).to_have_attribute("data-state", "browse", timeout=TIMEOUT)
    next_samples["growth-source-2-of-4"] = canvas_rgb(page, GROWTH_SOURCE, normal_points, [RED, MUTED_RED])
    unopened_target = growth.locator('button[data-growth-target-id="3"]')
    unopened_target.click()
    expect(growth.locator("#lobby-deck-growth-unlock")).to_be_hidden()
    expect(growth.locator('[data-growth-material-id="2"]')).to_have_attribute("data-owned-count", "0")
    shot("progress-is-not-binder-affordability")
    click(736, 16)
    expect(growth).to_be_hidden(timeout=TIMEOUT)

    for index in (2, 3):
        click(48, 644)
        expect(deck).to_have_attribute("data-deck-index", str(index), timeout=TIMEOUT)
        deck.locator("#lobby-deck-party").evaluate(
            "party => Promise.allSettled(party.getAnimations({subtree:true}).map(animation => animation.finished))"
        )
        click(214, 521)
        expect(deck.locator("#lobby-deck-card-id")).to_have_text(str(equipped[index - 1][2]))
        if index == 2:
            next_samples["same-total-from-deck-2"] = canvas_rgb(page, preview, normal_points, [RED, MUTED_RED])
        else:
            next_samples["lv5-without-next"] = canvas_rgb(page, preview, normal_points,
                                                            [(86, 85, 79), (77, 75, 69)], tolerance=4)
    shot("terminal-lv5")
    close_hall(stage, "deck", deck)
    assert snapshot(args, profile[0], player_id) == before and not trace["sent"] and not trace["replies"]
    assert len(peers) == 4 and tuple(sockets) == peers and not any(peer.is_closed() for peer in peers) and not errors
    if args.screens:
        proof = {"stage": [780, 680], "equipped": equipped, "binderLv2Copies": 0, "nextSamples": next_samples,
                 "storageUnchanged": True, "wire": trace["sent"]}
        (args.screens / "native-next-matrix-proof.json").write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8")


def check_monster_coin(page, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    short = args.case == "monster-coin-short"
    high = args.case == "monster-coin-high"
    reserve_id = 20026 if high else 1002
    assert flags == 0 and profile[5:7] == (5, 5)

    def read():
        return snapshot(args, profile[0], player_id)

    def binder(storage, card_id):
        return [row[1] for row in storage["cards"] if row[0] == "Binder" and row[2] == card_id]

    start = read()
    equipped = [row for row in start["cards"] if row[0] == "Deck 1"]
    assert sorted(row[2:] for row in equipped) == [(21, 0), (reserve_id, 1)], equipped
    protected = next(row for row in equipped if row[2] == reserve_id)
    assert start["currency"] == [(1000, 1)] and not start["slots"] and not start["payments"]
    stock = {20053: 3, 20026: 4} if high else {1001: 2, 1002: 2 if short else 4, 1003: 1}
    assert {card_id: len(binder(start, card_id)) for card_id in stock} == stock
    assert all(not binder(start, coin) for coin in (10001, 10002, 10003, 10004, 10005))
    trace = observe_growth_wire(page)
    observe_chain_audio(page)
    stage, sockets, errors = open_quest_fixture(
        page, f"http://127.0.0.1:{args.port}", player_id, args.user,
        args.password_file.read_text().rstrip("\r\n"), startup_records=True,
    )
    peers = tuple(sockets)
    music(page, "lobby", "ulbgm02.mp3")
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    track_library_session_key(args.database, player_id, trace)
    frame = stage.bounding_box()
    assert frame and (frame["width"], frame["height"]) == (780, 680)
    growth = deck.locator("#lobby-deck-growth")
    opener = deck.locator("#lobby-deck-growth-open")
    details = growth.locator("#lobby-deck-growth-details")
    quantity = growth.locator("#lobby-deck-growth-quantity")
    unlock = growth.locator("#lobby-deck-growth-unlock")
    increase = growth.locator("#lobby-deck-growth-increase")
    decrease = growth.locator("#lobby-deck-growth-decrease")
    result = deck.locator("#lobby-deck-growth-result")
    reserve = deck.locator(f'#lobby-deck-party button[data-inventory-id="{protected[1]}"][data-card-id="{reserve_id}"]')
    monster_tab = deck.locator("#lobby-deck-tab-monster")

    def click(x, y):
        page.mouse.click(frame["x"] + x, frame["y"] + y)

    def shot(label):
        page.mouse.move(frame["x"] + 550, frame["y"] + 640)
        capture(stage, args.screens, f"native-monster-coin-{label}.png", animations="allow")

    def open_tree(source_id, target_id):
        if monster_tab.get_attribute("aria-pressed") != "true":
            click(144, 43)
        expect(monster_tab).to_have_attribute("aria-pressed", "true")
        card = reserve if source_id == reserve_id else deck.locator(f'#lobby-deck-binder button[data-card-id="{source_id}"]')
        card.click()
        expect(opener).to_be_visible(timeout=TIMEOUT)
        click(664, 308)
        expect(growth).to_have_attribute("data-state", "browse", timeout=TIMEOUT)
        targets = growth.locator("button[data-growth-target-id]")
        ids = [10004, 10005] if high else [source_id + 9000, 10004, 10005]
        assert targets.evaluate_all("nodes => nodes.map(node => Number(node.dataset.growthTargetId))") == ids
        if high:
            unknown = growth.get_by_role("img", name="Unknown")
            assert stage_box(stage, unknown) == [36, 158, 91.5, 128.5]
            expect(unknown.locator(FACE)).to_be_visible(timeout=TIMEOUT)
            click(80, 220)
            expect(details).to_be_empty()
        for index, target in enumerate(targets.all()):
            assert stage_box(stage, target) == [36 + 208 * (index + high), 158, 91.5, 128.5]
            expect(target.locator(FACE)).to_be_visible(timeout=TIMEOUT)
        click(80 + 208 * (ids.index(target_id) + high), 220)
        expect(growth.locator(f'button[data-growth-target-id="{target_id}"]')).to_have_attribute("aria-pressed", "true")
        expect(details).to_have_css("opacity", "1", timeout=TIMEOUT)

    def inspect_materials(storage, recipe):
        rows = details.locator("[data-growth-material-id]")
        assert rows.evaluate_all("nodes => nodes.map(node => Number(node.dataset.growthMaterialId))") == [key for key, _ in recipe]
        spent = []
        for index, (material_id, count) in enumerate(recipe):
            stock = binder(storage, material_id)
            owned = len(stock)
            row = rows.nth(index)
            expect(row).to_have_attribute("data-owned-count", str(owned))
            expect(row).to_have_attribute("data-required-count", str(count))
            digit = row.locator(".lobby-deck-growth-required")
            expect(digit).to_have_text(str(count))
            expect(digit).to_have_attribute("data-enough", str(owned >= count).lower())
            assert stage_box(stage, row.locator(".lobby-deck-growth-card")) == [422 - 100 * index, 407, 84, 120]
            expect(row.locator(FACE)).to_be_visible(timeout=TIMEOUT)
            spent.extend(reversed(stock[-count:]))
        return spent

    phases, commands = [], []
    recipes = (
        (1001, 10001, ((1001, 1),), "iron"),
        (1002, 10004, ((1002, 3),), "gold"),
        (1003, 10005, ((1001, 1), (1002, 1), (1003, 1)), "platinum"),
    )
    if high:
        recipes = ((20053, 10004, ((20053, 3),), "lv5-gold"), (20026, 10004, ((20026, 3),), "lv10-gold"))
    if not short:
        for index, (source_id, target_id, recipe, label) in enumerate(recipes):
            before = read()
            open_tree(source_id, target_id)
            spent = inspect_materials(before, recipe)
            expect(quantity).to_have_text("1")
            expect(unlock).to_be_enabled()
            if index == 0:
                if not high:
                    expect(increase).to_be_visible()
                    click(648, 564)
                    expect(quantity).to_have_text("2")
                    expect(increase).to_be_hidden()
                    shot("iron-quantity-two")
                    click(648, 605)
                    expect(quantity).to_have_text("1")
                    expect(decrease).to_be_hidden()
                hold_reply(page, 15, 14, None)
            shot(f"{label}-materials")
            assert read() == before and trace["sent"] == commands
            click(712, 584)
            expect(deck.locator("#lobby-deck-growth-confirm")).to_have_count(0)
            commands.append(packet(15, "ii", target_id, source_id))
            if index == 0:
                await_held_reply(page, timeout=TIMEOUT)
                expect(growth).to_have_attribute("data-state", "pending")
                expect(details).to_be_hidden()
                expect(result).to_be_hidden()
                assert trace["sent"] == commands and page.evaluate("window.qaGrowthChain.requested") == 0
                shot(f"{label}-reply-held")
                deliver_reply(page)
            expect(growth).to_have_attribute("data-state", "result", timeout=TIMEOUT)
            expect(result).to_have_attribute("data-card-id", str(target_id))
            expect(result).to_have_attribute("data-outcome", "confirmed")
            expect(result).to_have_attribute("data-animation", "settled", timeout=TIMEOUT)
            expect(result.locator(FACE)).to_be_visible(timeout=TIMEOUT)
            expect(result.locator('img[src*="chain-"]')).to_have_count(0)
            page.wait_for_function("count => window.qaGrowthChain.playing === count", arg=index + 1, timeout=TIMEOUT)
            assert trace["sent"] == commands and len(trace["replies"]) == index + 1
            receipt = trace["replies"][-1]
            assert receipt["success"] and receipt["targetId"] == target_id and receipt["lostInventoryIds"] == spent
            physical = receipt["resultInventoryId"]
            expect(result).to_have_attribute("data-inventory-id", str(physical))
            after = read()
            expected = {row for row in before["cards"] if row[1] not in spent} | {("Binder", physical, target_id, 0)}
            assert set(after["cards"]) == expected and all(row in after["cards"] for row in equipped)
            assert after == dict(before, cards=after["cards"])
            shot(f"{label}-result")
            click(288, 607)
            expect(growth).to_be_hidden(timeout=TIMEOUT)
            expect(reserve).to_be_visible()
            phases.append({"source": source_id, "target": target_id, "recipe": recipe, "receipt": receipt, "after": after})

    final = read()
    if high:
        open_tree(reserve_id, 10005)
        expect(unlock).to_be_hidden()
        click(712, 584)
        assert trace["sent"] == commands and read() == final
        shot("mismatched-platinum-preview")
        click(736, 16)
        expect(growth).to_be_hidden(timeout=TIMEOUT)
    open_tree(reserve_id, 10004)
    inspect_materials(final, ((reserve_id, 3),))
    expect(unlock).to_be_hidden()
    expect(quantity).to_be_hidden()
    click(712, 584)
    assert trace["sent"] == commands and read() == final
    shot("gold-insufficient-binder")
    click(736, 16)
    expect(growth).to_be_hidden(timeout=TIMEOUT)
    if not short:
        click(432, 43)
        expect(deck.locator("#lobby-deck-tab-other")).to_have_attribute("aria-pressed", "true")
        if high:
            expect(deck.locator('#lobby-deck-binder button[data-card-id="10004"] .lobby-deck-card-copies')).to_have_text("2/2")
        else:
            for phase in phases:
                coin = deck.locator(f'#lobby-deck-binder button[data-inventory-id="{phase["receipt"]["resultInventoryId"]}"]')
                expect(coin.locator(".lobby-deck-card-copies")).to_have_text("1/1")
        expect(reserve).to_be_visible()
        shot("coins-in-binder")
    close_hall(stage, "deck", deck)
    assert read() == final and tuple(sockets) == peers and len(peers) == 4 and not any(peer.is_closed() for peer in peers)
    assert not errors, errors
    if args.screens:
        proof = {"stage": [780, 680], "before": start, "protected": protected, "phases": phases, "wire": trace["sent"],
                 "after": final, "insufficientWasReadOnly": True, "sound": page.evaluate("window.qaGrowthChain")}
        (args.screens / "native-monster-coin-proof.json").write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8")


def check_growth_tree(page, args):
    """Coins and Reborn cards open RequirementsView like any CharaCard#isCompositable kind."""
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    coin = args.case == "coin-fragment"
    source_id = 10001 if coin else 2001
    assert flags == 0 and profile[5:7] == (5, 5)

    def read():
        return snapshot(args, profile[0], player_id)

    def binder(storage, card_id):
        return [row[1] for row in storage["cards"] if row[0] == "Binder" and row[2] == card_id]

    start = read()
    equipped = [row for row in start["cards"] if row[0] == "Deck 1"]
    assert [row[2] for row in equipped] == [21], equipped
    assert len(binder(start, source_id)) == (6 if coin else 1)
    trace = observe_growth_wire(page)
    observe_chain_audio(page)
    stage, sockets, errors = open_quest_fixture(
        page, f"http://127.0.0.1:{args.port}", player_id, args.user,
        args.password_file.read_text().rstrip("\r\n"), startup_records=True,
    )
    peers = tuple(sockets)
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    track_library_session_key(args.database, player_id, trace)
    frame = stage.bounding_box()
    growth = deck.locator("#lobby-deck-growth")
    opener = deck.locator("#lobby-deck-growth-open")
    details = growth.locator("#lobby-deck-growth-details")
    quantity = growth.locator("#lobby-deck-growth-quantity")
    unlock = growth.locator("#lobby-deck-growth-unlock")
    result = deck.locator("#lobby-deck-growth-result")
    label = "coin-fragment" if coin else "reborn-empty"

    def click(x, y):
        page.mouse.click(frame["x"] + x, frame["y"] + y)

    def shot(name):
        page.mouse.move(frame["x"] + 550, frame["y"] + 640)
        capture(stage, args.screens, f"native-{label}-{name}.png", animations="allow")

    if coin:
        click(432, 43)
        expect(deck.locator("#lobby-deck-tab-other")).to_have_attribute("aria-pressed", "true")
    deck.locator(f'#lobby-deck-binder button[data-card-id="{source_id}"]').first.click()
    expect(opener).to_be_visible(timeout=TIMEOUT)
    click(664, 308)
    expect(growth).to_have_attribute("data-state", "browse", timeout=TIMEOUT)
    expect(deck.locator(GROWTH_SOURCE)).to_be_visible(timeout=TIMEOUT)
    targets = growth.locator("button[data-growth-target-id]")
    ids = targets.evaluate_all("nodes => nodes.map(node => Number(node.dataset.growthTargetId))")
    commands = []
    if not coin:
        # CharaCardRequirement.up_tree(2001) is empty: only the source card, no arrow and no exchange.
        assert ids == [], ids
        expect(unlock).to_be_hidden()
        shot("tree")
        click(736, 16)
        expect(growth).to_be_hidden(timeout=TIMEOUT)
    else:
        assert ids == [10006], ids
        assert stage_box(stage, targets.first) == [244, 158, 91.5, 128.5]
        click(288, 220)
        expect(targets.first).to_have_attribute("aria-pressed", "true")
        expect(details).to_have_css("opacity", "1", timeout=TIMEOUT)
        row = details.locator("[data-growth-material-id]")
        assert row.evaluate_all("nodes => nodes.map(node => Number(node.dataset.growthMaterialId))") == [10001]
        expect(row.first).to_have_attribute("data-owned-count", "6")
        expect(row.first).to_have_attribute("data-required-count", "5")
        expect(quantity).to_have_text("1")
        expect(unlock).to_be_enabled()
        shot("materials")
        assert read() == start and trace["sent"] == []
        stock = binder(start, 10001)
        click(712, 584)
        commands.append(packet(15, "ii", 10006, 10001))
        expect(growth).to_have_attribute("data-state", "result", timeout=TIMEOUT)
        expect(result).to_have_attribute("data-card-id", "10006")
        expect(result).to_have_attribute("data-outcome", "confirmed")
        expect(result).to_have_attribute("data-animation", "settled", timeout=TIMEOUT)
        receipt = trace["replies"][-1]
        assert trace["sent"] == commands and receipt["success"] and receipt["targetId"] == 10006
        spent = receipt["lostInventoryIds"]
        assert len(spent) == 5 and set(spent) <= set(stock), (spent, stock)
        after = read()
        expected = {row for row in start["cards"] if row[1] not in spent} | {("Binder", receipt["resultInventoryId"], 10006, 0)}
        assert set(after["cards"]) == expected and after == dict(start, cards=after["cards"])
        shot("result")
        click(288, 607)
        expect(growth).to_be_hidden(timeout=TIMEOUT)
        if args.screens:
            proof = {"before": start, "wire": trace["sent"], "receipt": receipt, "after": after}
            (args.screens / "native-coin-fragment-proof.json").write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8")
    final = read()
    close_hall(stage, "deck", deck)
    assert read() == final and trace["sent"] == commands and tuple(sockets) == peers
    assert not any(peer.is_closed() for peer in peers)
    assert not errors, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--user", required=True)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--screens", type=Path)
    cases = {"rare-first": check_first_growth, "rare-first-short": check_first_growth, "rare-chain": check_rare_chain,
             "chaos-conversion": check_chaos_conversion, "episode-first": check_first_growth,
             "episode-first-short": check_first_growth, "next-matrix": check_next_matrix,
             "monster-coin": check_monster_coin, "monster-coin-short": check_monster_coin, "monster-coin-high": check_monster_coin,
             "coin-fragment": check_growth_tree, "reborn-empty": check_growth_tree}
    parser.add_argument("--case", choices=tuple(cases), default="rare-first")
    args = parser.parse_args()
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tools:
        browser = tools.chromium.launch(executable_path="/usr/bin/chromium", args=[
            "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=1",
        ])
        try:
            page = browser.new_page(viewport={"width": 780, "height": 680}, device_scale_factor=1)
            cases[args.case](page, args)
        finally:
            browser.close()
    print(f"Original Ruby Deck growth passed: {args.case}")


if __name__ == "__main__":
    main()
