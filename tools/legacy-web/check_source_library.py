"""Play the fixed-stage Library on an isolated original Ruby account."""

import argparse
import json
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_source_hall_mutations import close_hall, open_hall
from check_source_halls import storage
from check_source_lobby import TIMEOUT, avatar, capture, music, open_quest_fixture, player, query, wait_refresh_cooldown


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
    assert sorted(row[2] for row in before["cards"] if row[2] is not None) == [1, 7, 21, 22, 31, 1004, 2001]
    assert before["libraryFlags"] == [(3, 0)] and not before["payments"]
    origin = f"http://127.0.0.1:{args.port}"
    stage, sockets, errors = open_quest_fixture(page, origin, player_id, args.user, args.password_file.read_text().rstrip("\r\n"),
                                               startup_records=True, main_item=True)
    peers = tuple(sockets)
    assert len(peers) == 4 and not any(peer.is_closed() for peer in peers)
    music(page, "lobby", "ulbgm02.mp3")
    audio = stage.locator('audio[data-bgm-scene="lobby"]')
    original_music = audio.element_handle()
    wait_refresh_cooldown(page)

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

    details = library.locator("#lobby-library-card-fields")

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
    select(7, "艾伯李斯特", "evarist-r2")
    expect(library.locator("#lobby-library-read-story")).to_be_disabled()
    expect(library.locator("#lobby-library-read-story img")).to_have_attribute("src", re.compile("/readStory-over\\.png$"))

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
    assert all(row[0] == 3 for row in browsed["dataSent"][len(entry["dataSent"]):]), browsed
    assert read() == before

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
            check_library(page, args)
        finally:
            browser.close()
    print("Original Ruby Library browse passed")


if __name__ == "__main__":
    main()
