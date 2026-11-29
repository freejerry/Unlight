#!/usr/bin/env python3
"""Verify Evarist R1 and its five material groups against isolated original Ruby."""

import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from check_source_deck_growth import observe_chain_audio, observe_growth_wire
from check_source_hall_mutations import await_held_reply, close_hall, deliver_reply, hold_reply, open_hall, packet, snapshot, stage_box
from check_source_library import track_library_session_key
from check_source_lobby import TIMEOUT, avatar, capture, music, open_quest_fixture, player


MATERIALS = (1, 10006, 10007, 10008, 10009)
ART = {"/source-login/card-art/illustration-1.png",
       *(f"/source-login/card-illustration/{card_id}.png" for card_id in (6, *MATERIALS[1:]))}


def check_rare_growth(page, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    assert flags == 0 and profile[5:7] == (5, 5)

    def read():
        return snapshot(args, profile[0], player_id)

    before = read()
    (active,) = [row for row in before["cards"] if row[0] == "Deck 1"]
    assert active[2:] == (1, 0) and not any(row[2] == 6 for row in before["cards"])
    assert before["currency"] == [(1000, 1)] and not before["slots"] and not before["payments"]
    materials = {card_id: [row[1] for row in before["cards"] if row[0] == "Binder" and row[2] == card_id] for card_id in MATERIALS}
    original_counts = {card_id: len(ids) for card_id, ids in materials.items()}
    short = args.case == "rare-first-short"
    assert list(original_counts.values()) == [10, 10, 10, 10, 9 if short else 10]

    trace = observe_growth_wire(page)
    observe_chain_audio(page)
    received_art = {}

    def track_art(response):
        path = urlsplit(response.url).path
        if response.ok and (path in ART or path.endswith("/chain-locked-5.png") or "/chain-open-5-" in path):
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
    target = growth.locator('button[data-growth-target-id="6"]')
    unlock = growth.locator("#lobby-deck-growth-unlock")
    quantity = growth.locator("#lobby-deck-growth-quantity")
    result = deck.locator("#lobby-deck-growth-result")

    def click(x, y):
        page.mouse.click(frame["x"] + x, frame["y"] + y)

    def shot(label):
        page.mouse.move(frame["x"] + 550, frame["y"] + 640)
        capture(stage, args.screens, f"native-rare-first-{label}.png", animations="allow")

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
        shot(f"tree-{label}")
        click(287, 220)
        expect(target).to_have_attribute("aria-pressed", "true")
        expect(details).to_have_css("opacity", "1", timeout=TIMEOUT)
        groups = details.locator("[data-growth-material-id]")
        assert groups.evaluate_all("nodes => nodes.map(node => Number(node.dataset.growthMaterialId))") == list(MATERIALS)
        for index, (card_id, owned) in enumerate(counts.items()):
            group = details.locator(f'[data-growth-material-id="{card_id}"]')
            expect(group).to_have_attribute("data-owned-count", str(owned))
            expect(group).to_have_attribute("data-required-count", "10")
            expect(group.locator(".lobby-deck-growth-owned")).to_have_text(f"所持數x{owned}")
            needed = group.locator(".lobby-deck-growth-required")
            expect(needed).to_have_text("10")
            expect(needed).to_have_attribute("data-enough", str(owned >= 10).lower())
            expect(needed).to_have_css("color", "rgb(255, 255, 255)" if owned >= 10 else "rgb(255, 0, 0)")
            assert stage_box(stage, group.locator(".lobby-deck-growth-card")) == [422 - 100 * index, 407, 84, 120]
            check_face(group)
        for arrow in ("increase", "decrease"):
            expect(growth.locator(f"#lobby-deck-growth-{arrow}")).to_be_hidden()
        if all(owned >= 10 for owned in counts.values()):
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
        check_no_write(before, "nine")
        evidence = {"before": before, "after": before, "wire": trace["sent"], "short": original_counts}
    else:
        hold_reply(page, 15, 14, None)
        click(712, 584)
        await_held_reply(page, timeout=TIMEOUT)
        expect(growth).to_have_attribute("data-state", "pending")
        expect(details).to_be_hidden()
        expect(result).to_be_hidden()
        expect(unlock).to_be_disabled()
        assert page.evaluate("window.qaGrowthChain.requested") == 0
        assert trace["sent"] == [packet(15, "ii", 6, 1)], trace["sent"]
        (receipt,) = trace["replies"]
        ordered_spend = [inventory for ids in materials.values() for inventory in reversed(ids)]
        assert receipt["success"] and receipt["targetId"] == 6 and len(ordered_spend) == 50
        assert receipt["lostInventoryIds"] == ordered_spend and active[1] not in ordered_spend
        spent = set(ordered_spend)
        result_id = receipt["resultInventoryId"]
        after = read()
        expected = {row for row in before["cards"] if row[1] not in spent} | {("Binder", result_id, 6, 0)}
        assert set(after["cards"]) == expected and active in after["cards"]
        assert after == dict(before, cards=after["cards"])
        shot("holding-real-r1-receipt")
        deliver_reply(page)
        expect(growth).to_have_attribute("data-state", "result", timeout=TIMEOUT)
        expect(result).to_have_attribute("data-card-id", "6")
        expect(result).to_have_attribute("data-inventory-id", str(result_id))
        expect(result).to_have_attribute("data-quantity", "1")
        expect(result).to_have_attribute("data-outcome", "confirmed")
        shot("result-entered")
        check_face(result)
        expect(result).to_have_attribute("data-animation", "settled", timeout=TIMEOUT)
        page.wait_for_function("() => window.qaGrowthChain.playing === 1", timeout=TIMEOUT)
        assert page.evaluate("window.qaGrowthChain.requested") == 1
        shot("result-settled")
        click(288, 607)
        expect(growth).to_be_hidden(timeout=TIMEOUT)
        expect(deck.locator(f'#lobby-deck-binder [data-inventory-id="{result_id}"][data-card-id="6"]')).to_be_visible()
        expect(active_card).to_be_visible()
        shot("deck-after")
        browse(dict.fromkeys(MATERIALS, 0), "all-five-empty-after-success")
        check_no_write(after, "empty")
        assert trace["sent"] == [packet(15, "ii", 6, 1)] and trace["replies"] == [receipt]
        assert any(path.endswith("/chain-locked-5.png") for path in received_art)
        assert any("/chain-open-5-" in path for path in received_art), sorted(received_art)
        evidence = {"before": before, "after": after, "wire": trace["sent"], "receipt": receipt,
                    "materials": materials, "activePhysicalId": active[1], "emptyAttemptWrites": [],
                    "chainPlayback": page.evaluate("window.qaGrowthChain")}

    close_hall(stage, "deck", deck)
    assert read() == evidence["after"] and tuple(sockets) == peers and not any(peer.is_closed() for peer in peers)
    assert not errors, errors
    assert ART <= received_art.keys(), (ART - received_art.keys(), sorted(received_art))
    if args.screens:
        evidence["art"] = {path: hashlib.sha256(response.body()).hexdigest() for path, response in sorted(received_art.items())}
        (args.screens / "native-rare-first-proof.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n",
                                                                  encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--user", required=True)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--screens", type=Path)
    parser.add_argument("--case", choices=("rare-first", "rare-first-short"), default="rare-first")
    args = parser.parse_args()
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tools:
        browser = tools.chromium.launch(executable_path="/usr/bin/chromium", args=[
            "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=1",
        ])
        try:
            page = browser.new_page(viewport={"width": 780, "height": 680}, device_scale_factor=1)
            check_rare_growth(page, args)
        finally:
            browser.close()
    print(f"Original Ruby Deck growth passed: {args.case}")


if __name__ == "__main__":
    main()
