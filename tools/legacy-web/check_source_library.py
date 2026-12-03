"""Play the fixed-stage Library on an isolated original Ruby account."""

import argparse
import hashlib
import json
import re
import struct
import zlib
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from check_source_hall_mutations import await_held_reply, close_hall, deliver_reply, hold_reply, open_hall, packet, stage_box
from check_source_halls import storage
from check_source_lobby import (TIMEOUT, avatar, canvas_rgb, capture, hold_lobby_reply, music, open_quest_fixture, player, query,
                               release_lobby_reply, wait_refresh_cooldown)


def observe_library_wire(page, case):
    service = "/socket/12003" if case == "story" else "/socket/12002"
    lobby_fields = {
        "favorite": {("CS", 43): 6, ("SC", 63): 6},
        "result": {("CS", 44): 10, ("CS", 3): 2, ("SC", 35): 2},
    }.get(case)

    def watch(socket):
        if urlsplit(socket.url).path != service:
            return
        buffers = {"CS": bytearray(), "SC": bytearray()}

        def receive(direction, data):
            if not result["key"] or not isinstance(data, bytes):
                return
            pending = buffers[direction]
            pending.extend(data)
            width = 2 if direction == "CS" else 4
            while len(pending) >= width:
                size = int.from_bytes(pending[:width], "big")
                end = width + size
                if len(pending) <= end:
                    return
                assert pending[end] == 10 and size >= 2
                key = result["key"]
                body = bytes(value ^ key[index % len(key)] for index, value in enumerate(pending[width:end]))
                del pending[:end + 1]
                command = int.from_bytes(body[:2], "big")
                if lobby_fields is not None:
                    if (field_width := lobby_fields.get((direction, command))) is not None:
                        assert size == field_width
                        result["sent" if direction == "CS" else "replies"].append([command, body.hex()])
                elif direction == "CS" and command != 3:
                    result["sent"].append([command, body.hex()] if command == 6 else [command])
                elif direction == "SC" and command == 10:
                    uncompressed = zlib.decompress(body[2:])
                    story, book = struct.unpack_from(">ii", uncompressed)
                    offset, values = 8, []
                    for _ in range(4):
                        length = struct.unpack_from(">I", uncompressed, offset)[0]
                        offset += 4
                        values.append(uncompressed[offset:offset + length])
                        offset += length
                    title, content, image, age = values
                    assert len(uncompressed) == offset + 4
                    version = struct.unpack_from(">i", uncompressed, offset)[0]
                    result["replies"].append([story, book, title.decode(), len(content), hashlib.sha256(content).hexdigest(),
                                              image.decode(), age.decode(), version, size])

        socket.on("framesent", lambda data: receive("CS", data))
        socket.on("framereceived", lambda data: receive("SC", data))

    result = {"key": None, "sent": [], "replies": []}
    page.on("websocket", watch)
    return result


def track_library_session_key(database, player_id, wire):
    ((session_key,),) = query(database, "SELECT session_key FROM players WHERE id = ?", player_id)
    assert re.fullmatch("[0-9a-fA-F]{40}", session_key)
    wire["key"] = bytes.fromhex(session_key)


def current_favorite(library, character_id):
    return library.locator(f'div[data-character-id="{character_id}"] img[data-favorite="true"]')


def check_favorite_stand(stage, character_id, source):
    stand = stage.locator(f'.standing-character[data-character-id="{character_id}"][data-state="ready"][data-source="{source}"]')
    expect(stand.locator("img")).to_be_visible(timeout=TIMEOUT)
    stand.evaluate("element => Promise.allSettled(element.getAnimations({subtree: true}).map(animation => animation.finished))")


def check_favorite(page, stage, library, args, read, before, wire, show, origin, player_id):
    box = stage.bounding_box()
    assert box and (box["width"], box["height"]) == (780, 680)

    def hit(x, y):
        page.mouse.click(box["x"] + x, box["y"] + y)

    def show_favorite(label):
        show(f"favorite-{label}")

    evarist = library.locator("#lobby-library-favorite-1")
    grunwald = library.locator("#lobby-library-favorite-3")
    selected_evarist, selected_grunwald = current_favorite(library, 1), current_favorite(library, 3)
    expect(library).to_have_attribute("data-favorite-state", "idle")
    expect(selected_grunwald).to_be_visible()
    expect(grunwald).to_have_count(0)
    expect(library.locator('[data-character-id="2"] [data-favorite]')).to_have_count(0)
    show_favorite("library-before")
    hit(520, 190)
    hit(520, 166)
    assert wire["sent"] == [] and read() == before
    page.mouse.move(box["x"] + 520, box["y"] + 142)
    expect(evarist.locator('img[data-skin="over"]')).to_be_visible()
    assert all(abs(actual - expected) <= .05 for actual, expected in
               zip(stage_box(stage, evarist), [512.05, 134.05, 15.95, 15.95], strict=True))
    show_favorite("evarist-hover")

    hold_reply(page, 43, 63, 6)
    hit(520, 142)
    await_held_reply(page)
    expect(library).to_have_attribute("data-favorite-state", "pending")
    expect(evarist).to_have_attribute("aria-disabled", "true")
    expect(selected_grunwald).to_be_visible()
    expect(selected_evarist).to_have_count(0)
    assert read() == dict(before, libraryFlags=[(1, 0)])
    page.mouse.move(box["x"] + 640, box["y"] + 605)
    show_favorite("evarist-held")
    hit(520, 142)
    assert wire["sent"] == [packet(43, "i", 1)], wire["sent"]
    deliver_reply(page)
    expect(library).to_have_attribute("data-favorite-state", "idle")
    expect(selected_evarist).to_be_visible()
    expect(grunwald).to_be_visible()
    expect(library.locator("#lobby-library-mark-1")).to_be_focused()
    show_favorite("evarist-selected")
    hit(520, 142)
    assert wire["sent"] == [packet(43, "i", 1)]
    close_hall(stage, "library", library)
    check_favorite_stand(stage, 1, "standchara01.swf")
    show_favorite("lobby-after")

    library = open_hall(stage, "library", "#lobby-library-view")
    expect(selected_evarist).to_be_visible()
    show_favorite("library-reopened")
    library.locator("#lobby-library-tab-monster").click()
    expect(library).to_have_attribute("data-tab", "monster")
    expect(library.locator("#lobby-library-mark-1004")).to_be_visible()
    expect(library.locator('[data-character-id="102"] [data-favorite]')).to_have_count(0)
    hit(520, 166)
    assert wire["sent"] == [packet(43, "i", 1)]
    show_favorite("monsters")

    library.locator("#lobby-library-tab-character").click()
    library.locator("#lobby-library-reborn").click()
    expect(library).to_have_attribute("data-tab", "reborn")
    expect(library.locator("#lobby-library-favorite-4001")).to_be_enabled()
    hit(520, 142)
    expect(current_favorite(library, 4001)).to_be_visible()
    expect(library).to_have_attribute("data-favorite-state", "idle")
    assert wire["sent"] == [packet(43, "i", 1), packet(43, "i", 4001)]
    assert wire["replies"] == [packet(63, "i", 1), packet(63, "i", 4001)]
    after = dict(before, libraryFlags=[(4001, 0)])
    assert read() == after
    show_favorite("reborn-selected")
    close_hall(stage, "library", library)
    check_favorite_stand(stage, 4001, "standchara01n.swf")
    show_favorite("lobby-reborn")
    context = page.context
    page.close()
    relogin = context.new_page()
    try:
        returned, sockets, errors = open_quest_fixture(
            relogin, origin, player_id, args.user, args.password_file.read_text().rstrip("\r\n"), startup_records=True,
        )
        music(relogin, "lobby", "ulbgm02.mp3")
        check_favorite_stand(returned, 4001, "standchara01n.swf")
        capture(returned, args.screens, "native-library-favorite-relogin-lobby.png", animations="allow")
        library = open_hall(returned, "library", "#lobby-library-view")
        library.locator("#lobby-library-reborn").click()
        expect(library).to_have_attribute("data-tab", "reborn")
        expect(current_favorite(library, 4001)).to_be_visible()
        capture(returned, args.screens, "native-library-favorite-relogin-reborn.png", animations="allow")
        assert len(sockets) == 4 and not any(peer.is_closed() for peer in sockets)
        assert not errors and read() == after, errors
    finally:
        relogin.close()
    if args.screens:
        (args.screens / "native-library-favorite-proof.json").write_text(json.dumps({
            "stage": [780, 680], "sent": wire["sent"], "replies": wire["replies"], "heldOldFavorite": 3,
            "normalFavorite": 1, "rebornFavorite": 4001, "afterRelogin": 4001,
            "standingArt": {"3": "standchara03.swf", "1": "standchara01.swf", "4001": "standchara01n.swf"},
            "nonFavoriteStorageUnchanged": True,
        }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def check_result_portrait(page, stage, library, args, read, before, wire, origin, player_id):
    (ticket,) = [row for row in before["items"] if row[1] == 506]
    assert ticket[2] == 0 and [row[2] for row in before["items"] if row[1] == 501] == [0]
    assert all(row[1] != 502 for row in before["items"])
    switched = dict(before, items=[(row[0], 506, 1) if row == ticket else row for row in before["items"]])
    ordinary, alternate = "standchara03.swf", "standchara03_res0.swf"

    def show(stage, label):
        capture(stage, args.screens, f"native-library-result-{label}.png", animations="allow")

    def change(page, stage, library, wire, choice, box, after):
        toggle = library.locator("#lobby-library-result-3")
        state = "b" if choice else "a"
        previous = "a" if choice else "b"
        expect(toggle).to_have_attribute("data-result-portrait", previous)
        sent_at, replied_at = len(wire["sent"]), len(wire["replies"])
        hold_lobby_reply(page, 3, 35, 2, after=44)
        page.mouse.click(box["x"] + 200, box["y"] + 191)
        await_held_reply(page, timeout=TIMEOUT)
        expect(library).to_have_attribute("data-result-portrait-state", "pending")
        expect(toggle).to_have_attribute("data-result-portrait", previous)
        expect(toggle).to_have_attribute("aria-disabled", "true")
        assert read() == after
        expect(library.locator("#lobby-library-result-1")).to_have_attribute("data-result-portrait", "a")
        page.mouse.move(box["x"] + 640, box["y"] + 605)
        show(stage, f"{state}-held")
        outgoing = wire["sent"][sent_at:]
        assert [row for row in outgoing if row[0] == 44] == [packet(44, "ii", 3, choice)], outgoing
        expected_write_fence = [packet(44, "ii", 3, choice), packet(3)]
        assert outgoing[-2:] == expected_write_fence, outgoing
        assert packet(35) in wire["replies"][replied_at:]
        release_lobby_reply(page)
        expect(library).to_have_attribute("data-result-portrait-state", "idle")
        expect(toggle).to_have_attribute("data-result-portrait", state)
        expect(toggle).to_have_attribute("aria-pressed", str(bool(choice)).lower())
        expect(toggle).to_be_focused()
        expect(library.locator("#lobby-library-result-1")).to_have_attribute("data-result-portrait", "a")
        show(stage, f"{state}-confirmed")
        return {"writeThenFence": expected_write_fence, "fenceReply": packet(35), "persistedTicket": choice,
                "drawnDuringHeldPong": previous}

    box = stage.bounding_box()
    assert box and (box["width"], box["height"]) == (780, 680)
    toggle = library.locator('#lobby-library-result-3[data-result-character-id="3"]')
    expect(toggle).to_have_attribute("data-result-portrait", "a")
    expect(toggle).to_have_attribute("aria-pressed", "false")
    expect(library.locator("#lobby-library-mark-91")).to_be_visible()
    expect(library.locator("#lobby-library-result-10")).to_have_count(0)
    page.mouse.click(box["x"] + 200, box["y"] + 359)
    assert all(row[0] != 44 for row in wire["sent"]) and read() == before
    show(stage, "no-ticket")
    assert stage_box(stage, toggle) == [192, 183, 16, 16]
    page.mouse.move(box["x"] + 200, box["y"] + 191)
    expect(toggle.locator('img[data-skin="over"]')).to_be_visible()
    show(stage, "a-hover")
    first = change(page, stage, library, wire, 1, box, switched)
    close_hall(stage, "library", library)
    check_favorite_stand(stage, 3, alternate)
    show(stage, "lobby-b")

    context = page.context
    page.close()
    relogin = context.new_page()
    try:
        new_wire = observe_library_wire(relogin, "result")
        returned, sockets, errors = open_quest_fixture(
            relogin, origin, player_id, args.user, args.password_file.read_text().rstrip("\r\n"), startup_records=True,
        )
        music(relogin, "lobby", "ulbgm02.mp3")
        check_favorite_stand(returned, 3, alternate)
        show(returned, "lobby-b-relogin")
        library = open_hall(returned, "library", "#lobby-library-view")
        expect(library.locator("#lobby-library-result-3")).to_have_attribute("data-result-portrait", "b")
        expect(library.locator("#lobby-library-result-10")).to_have_count(0)
        assert read() == switched
        show(returned, "b-relogin")
        track_library_session_key(args.database, player_id, new_wire)
        second = change(relogin, returned, library, new_wire, 0, returned.bounding_box(), before)
        close_hall(returned, "library", library)
        check_favorite_stand(returned, 3, ordinary)
        show(returned, "lobby-a-reset")
        assert len(sockets) == 4 and not any(peer.is_closed() for peer in sockets)
        assert not errors and read() == before, errors
    finally:
        relogin.close()
    if args.screens:
        (args.screens / "native-library-result-proof.json").write_text(json.dumps({
            "stage": [780, 680], "resultPhysicalId": ticket[0], "switches": [first, second], "relogin": "b",
            "unownedToggleMissing": True, "nonResultDataUnchanged": True, "stands": [ordinary, alternate, ordinary],
        }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def check_story(page, stage, library, wire, show, version):
    reader = library.locator("#lobby-library-story-reader")
    advance = reader.locator("#lobby-library-story-text")
    viewport = reader.locator("#lobby-library-story-text-viewport")
    mark = reader.locator("#lobby-library-story-read-mark img")
    exit_button = reader.locator("#lobby-library-story-exit")
    (r1, r2) = ("3395年 「泥濘」", "3397年 「晚餐會」")
    first_sentence = {
        12: "在宮殿定期舉辦的晚餐會，是貴族與政治家等，也就是所謂帝國支配階級的高級官僚們的聚會。",
        1: "下午過後，開始下起了冰冷的雪。",
    }
    box = stage.bounding_box()
    assert box and (box["width"], box["height"]) == (780, 680)

    def hit(x, y):
        page.mouse.click(box["x"] + x, box["y"] + y)

    def ready(story_id, title, label):
        expect(reader).to_have_attribute("data-story-id", str(story_id))
        expect(reader).to_have_attribute("data-story-state", "ready", timeout=TIMEOUT)
        expect(reader).to_have_attribute("data-illustration", "ready", timeout=TIMEOUT)
        expect(reader).to_have_attribute("data-sentence", "0")
        expect(reader.locator("#lobby-library-story-title")).to_have_text(title)
        expect(reader.locator(".lobby-library-story-unread").first).to_be_hidden()
        expect(mark).to_be_hidden()
        expect(advance).to_be_focused()
        assert stage_box(stage, advance) == [38, 113, 695, 475]
        assert stage_box(stage, exit_button)[:2] == [712, 68]
        music(page, "story", "bgm013.mp3")
        show(label)

    def reveal(story_id):
        hit(90, 424)
        expect(reader).to_have_attribute("data-revealing", "true")
        hit(90, 424)
        expect(reader).to_have_attribute("data-sentence", "1")
        expect(reader).to_have_attribute("data-revealing", "false")
        expect(reader.locator("#lobby-library-story-body > span").first).to_have_text(first_sentence[story_id])
        expect(mark).to_be_visible()
        show(f"story-{story_id}-first-reveal")

    def complete_sentence(number):
        hit(90, 424)
        if reader.get_attribute("data-revealing") == "true":
            hit(90, 424)
        expect(reader).to_have_attribute("data-sentence", str(number))

    def close(focus, tab):
        hit(724, 80)
        expect(reader).to_have_count(0)
        expect(focus).to_be_focused()
        expect(library).to_have_attribute("data-tab", tab)
        expect(library).to_have_attribute("data-page", "0")
        music(page, "lobby", "ulbgm02.mp3")

    r2_button = library.locator("#lobby-library-read-story")
    hit(616, 615)
    ready(12, r2, "story-12-title")
    reveal(12)
    for completed in range(2, 19):
        complete_sentence(completed)
        if int(reader.get_attribute("data-page")):
            break
    scroll = viewport.evaluate("element => element.scrollTop")
    assert scroll > 0 and completed == 18, (scroll, completed)
    show("story-12-scrolled")
    for number in range(19, 25):
        complete_sentence(number)
    assert viewport.evaluate("element => element.scrollTop") == scroll
    expect(mark).to_be_visible()
    show("story-12-scrolled-through-24")
    close(r2_button, "character")
    expect(library.locator("#lobby-library-card-fields")).to_have_attribute("data-card-id", "7")
    show("story-12-return")

    library.locator("#lobby-library-tab-story").click()
    expect(library).to_have_attribute("data-tab", "story")
    for locked_id, y in ((4, 146), (14, 178)):
        locked = library.locator(f'[data-story-id="{locked_id}"][data-unlocked="false"]')
        expect(locked).to_be_visible()
        expect(locked).to_be_disabled()
        hit(150, y)
        expect(reader).to_have_count(0)
    assert wire["sent"] == [[6, "000600000000000c0000"]], wire["sent"]
    show("story-locked-after-clicks")
    r1_heading = library.locator('[data-story-id="1"][data-unlocked="true"]')
    r2_heading = library.locator('[data-story-id="12"][data-unlocked="true"]')
    expect(r1_heading).to_have_text(r1)
    expect(r2_heading).to_have_text(r2)
    hit(390, 130)
    ready(1, r1, "story-1-title")
    reveal(1)
    close(r1_heading, "story")
    show("story-1-return")
    hit(390, 162)
    ready(12, r2, "story-12-cached")
    close(r2_heading, "story")
    show("story-12-cached-return")
    assert wire["sent"] == [[6, "000600000000000c0000"], [6, "00060000000000010000"]], wire["sent"]
    assert [reply[:-1] for reply in wire["replies"]] == [
        [12, 1, r2, 7512, "ed40f53135a1f57aca609686efafe6e3fbcc96ae7aa01d90892ab61111deb417",
         "ch01_b.swf", "3397_011", version],
        [1, 1, r1, 11841, "9869f63fd72bdace897989e4473a7dd3b33b983cb5d656ef697736007cbb4a56",
         "ch01_a.swf", "3395_010", version],
    ], wire["replies"]
    # The deflated packet holds this stage's version bytes, so its length moves by a byte between imports.
    assert all(abs(reply[-1] - size) <= 2 for reply, size in zip(wire["replies"], (3756, 5892), strict=True)), wire["replies"]
    library.locator("#lobby-library-tab-character").click()
    return {"sent": wire["sent"], "replies": wire["replies"], "locked": [4, 14], "scroll": scroll,
            "firstScrolledSentence": completed, "comparedScrolledSentence": 24,
            "bgm": {"reader": "bgm013.mp3", "library": "ulbgm02.mp3"}}


def check_library(page, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    assert flags == 0

    def read():
        result = storage(args.database, profile[0], player_id)
        result["libraryFlags"] = query(args.database, "SELECT favorite_chara_id, quest_flag FROM avatars WHERE id = ?", profile[0])
        return result

    def traffic():
        return page.evaluate("window.qaQuestWire.lobby.mainItem")

    before = read()
    cards = [1, 7, 21, 22, 31, 1004, 2001]
    if args.case == "result":
        cards.insert(5, 91)
    assert sorted(row[2] for row in before["cards"] if row[2] is not None) == cards
    assert before["libraryFlags"] == [(3, 0)] and not before["payments"]
    origin = f"http://127.0.0.1:{args.port}"
    library_wire = observe_library_wire(page, args.case) if args.case != "browse" else None
    stage, sockets, errors = open_quest_fixture(page, origin, player_id, args.user, args.password_file.read_text().rstrip("\r\n"),
                                               startup_records=True, main_item=True)
    peers = tuple(sockets)
    assert len(peers) == 4 and not any(peer.is_closed() for peer in peers)
    music(page, "lobby", "ulbgm02.mp3")
    audio = stage.locator('audio[data-bgm-scene="lobby"]')
    original_music = audio.element_handle()
    wait_refresh_cooldown(page)
    if args.case in ("favorite", "result"):
        check_favorite_stand(stage, 3, "standchara03.swf")
        capture(stage, args.screens, f"native-library-{args.case}-lobby-before.png", animations="allow")

    opening = traffic()
    library = open_hall(stage, "library", "#lobby-library-view")
    expect(library).to_have_attribute("data-tab", "character")
    expect(library).to_have_attribute("data-page", "0")
    expect(library.locator("#lobby-library-title")).to_be_focused()
    entry = traffic()
    entry_sent = [row for row in entry["sent"][len(opening["sent"]):] if row[0] != 3]
    assert entry_sent == [[17, 2], [25, 6, 0]], entry_sent
    size = stage.bounding_box()
    assert size and (size["width"], size["height"]) == (780, 680)
    library.evaluate("element => Promise.allSettled(element.getAnimations({subtree: true}).map(animation => animation.finished))")
    expect(library.locator("#lobby-library-profile")).to_be_visible()
    expect(library.locator("#lobby-library-avatar")).to_be_hidden()
    expect(library.locator("#lobby-library-energy")).to_have_text("5/5")
    expect(library.locator("#lobby-library-gems")).to_have_text("1000")
    expect(library.locator("#lobby-library-free-duel-stars")).to_have_attribute("src", "/source-login/lobby-art/duel-stars-3.png")

    def show(label):
        capture(stage, args.screens, f"native-library-{label}.png", animations="allow")

    if library_wire is not None:
        track_library_session_key(args.database, player_id, library_wire)
    if args.case == "favorite":
        check_favorite(page, stage, library, args, read, before, library_wire, show, origin, player_id)
        assert tuple(sockets) == peers and not errors, errors
        return
    if args.case == "result":
        check_result_portrait(page, stage, library, args, read, before, library_wire, origin, player_id)
        assert tuple(sockets) == peers and not errors, errors
        return

    details = library.locator("#lobby-library-card-fields")
    next_samples = {}

    def select(card, title, label):
        library.locator(f"#lobby-library-mark-{card}").click()
        expect(details).to_have_attribute("data-card-id", str(card))
        expect(details).to_have_attribute("data-portrait", "ready", timeout=TIMEOUT)
        expect(library.locator("#lobby-library-card-name")).to_have_text(re.compile(title))
        show(label)

    expect(library.locator('div[data-character-id="3"] img[data-favorite="true"]')).to_be_visible()
    show("default")
    expect(library.locator("#lobby-library-tab-quest")).to_be_disabled()
    unowned = library.locator('[data-owned="false"][data-character-id="1"][data-mark-index="1"]')
    expect(unowned).to_be_disabled()
    expect(details).not_to_have_attribute("data-card-id", re.compile(".+"))
    select(1, "艾伯李斯特", "evarist")
    expect(library.locator("#lobby-library-read-story")).to_be_hidden()
    face = "#lobby-library-preview canvas:not([hidden])"
    next_samples["lv1-half"] = canvas_rgb(page, face, [(70, 36), (130, 36)], [(229, 0, 0), (102, 76, 76)])
    select(7, "艾伯李斯特", "evarist-r2")
    # The five-material purple sample can vary by two color levels in software Chromium.
    next_samples["r2-five-materials"] = canvas_rgb(page, face, [(x, 36) for x in (55, 60, 90, 118, 153)],
                                                  [(229, 0, 0), (76, 102, 76), (76, 0, 102), (102, 76, 76), (76, 102, 76)],
                                                  tolerance=2)
    expect(library.locator("#lobby-library-read-story")).to_be_enabled()
    expect(library.locator("#lobby-library-read-story img")).to_have_attribute("src", re.compile("/readStory-over\\.png$"))
    story_proof = None
    if args.case == "story":
        # CharaCardStory#version: the row's update time modulo MODEL_CACHE_INT, so it follows this stage's import.
        ((story_version,),) = query(args.database, """SELECT CAST(strftime('%s', updated_at) AS INTEGER) % 10000000
            FROM chara_card_stories ORDER BY updated_at DESC LIMIT 1""")
        story_proof = check_story(page, stage, library, library_wire, show, story_version)
        library_wire["key"] = None
        assert read() == before

    library.locator("#lobby-library-next").click()
    expect(library).to_have_attribute("data-page", "1")
    expect(library.locator("#lobby-library-mark-1")).to_be_hidden()
    show("page-two")
    library.locator("#lobby-library-previous").click()
    expect(library).to_have_attribute("data-page", "0")
    expect(library.locator("#lobby-library-mark-1")).to_be_visible()

    library.locator("#lobby-library-reborn").click()
    expect(library).to_have_attribute("data-tab", "reborn")
    expect(library.locator("#lobby-library-unlight")).to_be_visible()
    select(2001, "艾伯李斯特", "reborn-evarist")
    no_next = canvas_rgb(page, face, [(70, 36), (130, 36)])
    assert all(tuple(pixel) not in ((229, 0, 0), (102, 76, 76)) for pixel in no_next), no_next
    next_samples["reborn-without-recipe"] = no_next
    library.locator("#lobby-library-tab-story").click()
    expect(library).to_have_attribute("data-tab", "story")
    for story, title in ((1, "泥濘"), (12, "晚餐會")):
        expect(library.locator(f'[data-story-id="{story}"][data-unlocked="true"]')).to_contain_text(title)
    show("story-titles")

    library.locator("#lobby-library-tab-monster").click()
    expect(library).to_have_attribute("data-tab", "monster")
    select(1004, "蝙蝠", "bat")
    browsed = traffic()
    assert all(row[0] == 3 for row in browsed["sent"][len(entry["sent"]):]), browsed
    assert [row for row in browsed["dataSent"][len(entry["dataSent"]):] if row[0] != 3] == (
        [[6, 10], [6, 10]] if story_proof else []), browsed
    assert read() == before

    if story_proof:
        music(page, "lobby", "ulbgm02.mp3")
        original_music = audio.element_handle()
    assert audio.evaluate("(element, original) => element === original && !element.paused", original_music)
    close_hall(stage, "library", library)
    expect(stage.locator("#lobby-library-open")).to_be_focused()
    assert tuple(sockets) == peers and not any(peer.is_closed() for peer in peers)
    assert read() == before and not errors, errors
    assert audio.evaluate("(element, original) => element === original && !element.paused", original_music)
    show("return")
    if args.screens:
        (args.screens / "native-library-proof.json").write_text(json.dumps({
            "stage": [780, 680], "entry": entry_sent, "browseLobby": browsed["sent"][len(entry["sent"]):],
            "browseData": browsed["dataSent"][len(entry["dataSent"]):], "storage": before, "connections": len(peers),
            "nextSamples": next_samples,
            **({"story": story_proof} if story_proof else {}),
        }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--user", required=True)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--screens", type=Path)
    parser.add_argument("--case", choices=("browse", "story", "favorite", "result"), default="browse")
    args = parser.parse_args()
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tools:
        browser = tools.chromium.launch(executable_path="/usr/bin/chromium", args=[
            "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=1",
        ])
        try:
            context = browser.new_context(viewport={"width": 780, "height": 680}, device_scale_factor=1)
            page = context.new_page()
            check_library(page, args)
        finally:
            browser.close()
    print(f"Original Ruby Library {args.case} passed")


if __name__ == "__main__":
    main()
