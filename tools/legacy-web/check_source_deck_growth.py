#!/usr/bin/env python3
"""Verify the first character growth recipe against an isolated stock Ruby account."""

import argparse
import hashlib
import json
import re
import struct
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from check_source_hall_mutations import await_held_reply, close_hall, deliver_reply, hold_reply, open_hall, packet, snapshot, stage_box
from check_source_library import track_library_session_key
from check_source_lobby import TIMEOUT, avatar, capture, music, open_quest_fixture, player


EPISODE_ART = {
    "/source-login/card-illustration/5001.png": "f00bb07a3aae209249e939a604f7bd514bbd2296c530469cf64556a81e8d050c",
    "/source-login/card-art/overlay-episode-5.png": "c4335733db88373517ff688603bdbd428e99f759bf38bbc58d77d4d6bd946eef",
}
TARGET_FOCUS = "/source-login/lobby-deck-growth-art/target-focus.png"


def observe_growth_wire(page):
    trace = {"key": None, "sent": [], "replies": []}

    def watch(socket):
        if urlsplit(socket.url).path != "/socket/12002":
            return
        buffers = {"CS": bytearray(), "SC": bytearray()}

        def receive(direction, data):
            key = trace["key"]
            if not key or not isinstance(data, bytes):
                return
            pending = buffers[direction]
            pending.extend(data)
            width = 2 if direction == "CS" else 4
            while len(pending) >= width:
                size = int.from_bytes(pending[:width], "big")
                end = width + size
                if len(pending) <= end:
                    return
                assert size >= 2 and pending[end] == 10
                body = bytes(value ^ key[index % len(key)] for index, value in enumerate(pending[width:end]))
                del pending[:end + 1]
                command = int.from_bytes(body[:2], "big")
                if direction == "CS" and command in (5, 14, 15):
                    trace["sent"].append([command, body.hex()])
                elif direction == "SC" and command == 14:
                    success, target, inventory, length = struct.unpack_from(">BiiI", body, 2)
                    assert success in (0, 1) and len(body) == 15 + length
                    lost = [int(value) for value in body[15:].decode().split(",") if value]
                    trace["replies"].append({"success": bool(success), "targetId": target, "resultInventoryId": inventory,
                                             "lostInventoryIds": lost, "bodyHex": body.hex()})

        socket.on("framesent", lambda data: receive("CS", data))
        socket.on("framereceived", lambda data: receive("SC", data))

    page.on("websocket", watch)
    return trace


def check_growth(page, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    assert flags == 0 and profile[5:7] == (5, 5)

    def read():
        return snapshot(args, profile[0], player_id)

    before = read()
    assert before["currency"] == [(1000, 1)] and not before["slots"] and not before["payments"]
    (active,) = [row for row in before["cards"] if row[:1] == ("Deck 1",)]
    assert active[2:] == (1, 0)
    materials = [row[1] for row in before["cards"] if row[0] == "Binder" and row[2] == 1]
    assert len(materials) == 2 and not any(row[2] == 2 for row in before["cards"])
    origin = f"http://127.0.0.1:{args.port}"
    trace = observe_growth_wire(page)
    chain = []
    episode_assets = {}

    def track_resource(response):
        path = urlsplit(response.url).path
        if path.endswith("/ulse24.mp3"):
            chain.append(response.status)
        if (path in EPISODE_ART or path == TARGET_FOCUS) and response.ok:
            episode_assets[path] = response

    page.on("response", track_resource)
    page.add_init_script("""(() => {
      const trace = window.qaGrowthChain = { requested: 0, playing: 0 };
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        const isChain = (this.currentSrc || this.src).endsWith('/ulse24.mp3');
        if (isChain) trace.requested++;
        const playback = play.apply(this, args);
        if (isChain) playback.then(() => { trace.playing++; }, () => {});
        return playback;
      };
    })();""")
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
    open_growth = deck.locator("#lobby-deck-growth-open")
    target = growth.locator('button[data-growth-target-id="2"]')
    unlock = growth.locator("#lobby-deck-growth-unlock")
    details = growth.locator("#lobby-deck-growth-details")
    material = growth.locator('[data-growth-material-id="1"]')
    result = deck.locator("#lobby-deck-growth-result")

    def click(x, y):
        page.mouse.click(frame["x"] + x, frame["y"] + y)

    def shot(name):
        capture(stage, args.screens, f"native-deck-growth-{name}.png", animations="allow")

    def browse():
        click(664, 308)
        expect(growth).to_be_visible(timeout=TIMEOUT)
        expect(growth).to_have_attribute("data-state", "browse")
        for target_id, x in ((2, 36), (6, 244), (5001, 452)):
            candidate = growth.locator(f'button[data-growth-target-id="{target_id}"]')
            expect(candidate).to_be_visible(timeout=TIMEOUT)
            bounds = stage_box(stage, candidate)
            assert bounds == [x, 158, 91.5, 128.5], (target_id, bounds)
            face = candidate.locator("canvas.lobby-deck-card-face:not([hidden])")
            expect(face).to_be_visible(timeout=TIMEOUT)
            assert face.evaluate("canvas => canvas.width === 168 && canvas.height === 240 && "
                                 "canvas.getContext('2d').getImageData(84, 110, 1, 1).data[3] === 255")
        expect(result).to_be_hidden()

    def choose(owned):
        expect(target).to_be_visible()
        click(80, 220)
        expect(material).to_have_attribute("data-owned-count", str(owned), timeout=TIMEOUT)
        expect(material).to_have_attribute("data-required-count", "2")
        expect(details).to_have_css("opacity", "1", timeout=TIMEOUT)
        expect(material.locator("canvas.lobby-deck-card-face:not([hidden])")).to_be_visible(timeout=TIMEOUT)

    click(66, 115)
    expect(open_growth).to_be_visible(timeout=TIMEOUT)
    shot("entry")
    browse()
    shot("tree")
    choose(2)
    expect(unlock).to_be_visible()
    shot("materials")
    click(736, 16)
    expect(growth).to_be_hidden(timeout=TIMEOUT)
    expect(open_growth).to_be_visible()
    assert not trace["sent"] and not trace["replies"] and read() == before
    shot("cancelled")

    browse()
    choose(2)
    expect(unlock).to_be_visible()
    expect(unlock).to_be_enabled()
    hold_reply(page, 15, 14, None)
    click(712, 584)
    await_held_reply(page, timeout=TIMEOUT)
    expect(growth).to_have_attribute("data-state", "pending")
    expect(result).to_be_hidden()
    expect(details).to_be_hidden()
    expect(unlock).to_be_visible()
    expect(unlock).to_be_disabled()
    expect(growth.locator("#lobby-deck-growth-quantity")).to_have_text("1")
    expect(target).to_have_attribute("aria-pressed", "true")
    assert page.evaluate("window.qaGrowthChain") == {"requested": 0, "playing": 0}
    assert trace["sent"] == [packet(15, "ii", 2, 1)], trace["sent"]
    (receipt,) = trace["replies"]
    assert receipt["success"] and receipt["targetId"] == 2 and receipt["lostInventoryIds"] == list(reversed(materials)), receipt
    new_id = receipt["resultInventoryId"]
    assert new_id > 0 and new_id not in materials
    after = read()
    expected_rows = {row for row in before["cards"] if row[1] not in materials} | {("Binder", new_id, 2, 0)}
    assert set(after["cards"]) == expected_rows and after == dict(before, cards=after["cards"])
    assert active in after["cards"]
    shot("pending")
    deliver_reply(page)
    expect(growth).to_have_attribute("data-state", "result", timeout=TIMEOUT)
    expect(result).to_have_attribute("data-card-id", "2")
    expect(result).to_have_attribute("data-inventory-id", str(new_id))
    shot("result-entered")
    expect(result).to_have_attribute("data-animation", "settled", timeout=TIMEOUT)
    page.wait_for_function("window.qaGrowthChain.playing === 1", timeout=TIMEOUT)
    playback = page.evaluate("window.qaGrowthChain")
    assert playback == {"requested": 1, "playing": 1}, playback
    expect(result.locator("canvas.lobby-deck-card-face:not([hidden])")).to_be_visible(timeout=TIMEOUT)
    ok = result.locator("#lobby-deck-growth-ok")
    expect(ok).to_be_visible(timeout=TIMEOUT)
    page.mouse.move(frame["x"] + 288, frame["y"] + 607)
    shot("result-settled")
    click(288, 607)
    expect(growth).to_be_hidden(timeout=TIMEOUT)
    binder_card = deck.locator(f'#lobby-deck-binder [data-inventory-id="{new_id}"][data-card-id="2"]')
    active_card = deck.locator(f'#lobby-deck-party [data-inventory-id="{active[1]}"][data-card-id="1"]')
    expect(binder_card).to_be_visible()
    expect(active_card).to_be_visible()
    shot("deck-after")

    click(183, 521)
    expect(open_growth).to_be_visible()
    browse()
    choose(0)
    if unlock.is_visible():
        expect(unlock).to_be_disabled()
    click(712, 584)
    expect(growth).to_have_attribute("data-state", "browse")
    assert trace["sent"] == [packet(15, "ii", 2, 1)] and read() == after
    shot("insufficient")
    click(736, 16)
    expect(growth).to_be_hidden(timeout=TIMEOUT)
    close_hall(stage, "deck", deck)
    assert read() == after and tuple(sockets) == peers and not any(peer.is_closed() for peer in peers)
    assert not errors, errors
    assert set(episode_assets) == {*EPISODE_ART, TARGET_FOCUS}, episode_assets
    response = episode_assets.pop(TARGET_FOCUS)
    body = response.body()
    focus_png = Image.open(BytesIO(body))
    focus_proof = {"path": TARGET_FOCUS, "status": response.status, "frames": focus_png.n_frames,
                   "size": list(focus_png.size), "pngSha256": hashlib.sha256(body).hexdigest()}
    assert focus_png.is_animated and focus_png.n_frames == 79 and focus_png.size == (183, 257), focus_proof
    episode_proof = {}
    for path, response in episode_assets.items():
        body = response.body()
        image = Image.open(BytesIO(body)).convert("RGBA")
        pixels = hashlib.sha256(image.tobytes()).hexdigest()
        assert image.size == (168, 240) and pixels == EPISODE_ART[path], (path, image.size, pixels)
        episode_proof[path] = {"status": response.status, "pngSha256": hashlib.sha256(body).hexdigest(),
                               "rgbaSha256": pixels}
    if args.screens:
        (args.screens / "native-deck-growth-proof.json").write_text(json.dumps({
            "stage": [780, 680], "sent": trace["sent"], "reply": receipt, "activePhysicalId": active[1],
            "closedWithoutWriting": True, "insufficientWithoutWriting": True, "chainPlayback": playback,
            "chainMediaStatuses": chain, "episodePreview": episode_proof, "targetFocus": focus_proof,
            "storageBefore": before, "storageAfter": after,
        }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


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
            page = browser.new_page(viewport={"width": 780, "height": 680}, device_scale_factor=1)
            check_growth(page, args)
        finally:
            browser.close()
    print("Original Ruby Deck growth passed")


if __name__ == "__main__":
    main()
