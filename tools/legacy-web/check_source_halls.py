"""Browse the three native lobby halls on a prepared isolated Ruby account."""

import argparse
import json
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_source_lobby import (
    TIMEOUT, avatar, capture, music, open_quest_fixture, owned_avatar_items, player, query, screen,
)


def storage(database, avatar_id, player_id):
    return {
        "cards": query(database, """SELECT d.name, i.id, i.chara_card_id, i.position
            FROM chara_card_decks d LEFT JOIN card_inventories i ON i.chara_card_deck_id = d.id
            WHERE d.avatar_id = ? ORDER BY d.id, i.id""", avatar_id),
        "items": owned_avatar_items(database, avatar_id),
        "currency": query(database, "SELECT gems, current_deck FROM avatars WHERE id = ?", avatar_id),
        "payments": query(database, "SELECT id, result FROM payment_logs WHERE player_id = ? ORDER BY id", player_id),
    }


def check_halls(page, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    avatar_id = profile[0]
    before = storage(args.database, avatar_id, player_id)
    assert flags == 0
    assert not any(result == 1 for _, result in before["payments"]), "Use a fixture without an undelivered payment"
    assert ("Deck 2", None, None, None) in before["cards"], "Use a fixture with an empty second deck"
    binder = {card for deck, _, card, _ in before["cards"] if deck == "Binder"}
    assert {1, 5} <= binder, "Add both original Binder cards to this isolated fixture"
    tickets = sum(item == 9 and state < 2 for _, item, state in before["items"])
    assert tickets == 5

    origin = f"http://127.0.0.1:{args.port}"
    password = args.password_file.read_text().rstrip("\r\n")
    stage, sockets, errors = open_quest_fixture(page, origin, player_id, args.user, password,
                                               startup_records=True, main_item=True)
    core = tuple(sockets)
    assert len(core) == 4
    music(page, "lobby", "ulbgm02.mp3")
    page.locator('audio[data-bgm-scene="lobby"]').evaluate("audio => window.qaHallsLobbyMusic = audio")
    capture(stage, args.screens, "01-native-lobby.png", animations="allow")

    def assert_audio_retained():
        assert page.locator('audio[data-bgm-scene="lobby"]').evaluate(
            "audio => audio === window.qaHallsLobbyMusic && !audio.paused"
        )

    def traffic():
        return page.evaluate("window.qaQuestWire.lobby.mainItem.sent")

    def open_hall(name, view_id):
        trigger = page.locator(f"#lobby-{name}-open")
        expect(trigger).to_be_enabled(timeout=TIMEOUT)
        offset = len(traffic())
        trigger.click()
        screen(stage, name)
        expect(stage).not_to_have_attribute("data-lobby-transition", re.compile(".+"), timeout=TIMEOUT)
        view = stage.locator(view_id)
        expect(view).to_have_attribute("data-state", "ready", timeout=TIMEOUT)
        expect(view.locator('h1[tabindex="-1"]')).to_be_focused(timeout=TIMEOUT)
        return view, offset

    def back(name, view, starting_wire):
        view.locator(f"#lobby-{name}-back").click()
        screen(stage, "lobby")
        expect(page.locator(f"#lobby-{name}-open")).to_be_focused(timeout=TIMEOUT)
        assert tuple(sockets) == core and all(not socket.is_closed() for socket in core)
        wire = traffic()[starting_wire:]
        assert all(packet[0] in (3, 17, 25, 35) for packet in wire), wire
        expected_payment_check = [] if name == "deck" else [[25, 6, 0]]
        assert [packet for packet in wire if packet[0] == 25] == expected_payment_check
        return wire

    deck, deck_wire = open_hall("deck", "#lobby-deck-view")
    assert_audio_retained()
    expect(deck).to_have_attribute("data-deck-index", "1")
    expect(deck.locator('#lobby-deck-party [data-card-id="21"]').first).to_be_visible()
    expect(deck.locator('#lobby-deck-binder [data-card-id="1"]').first).to_be_visible()
    capture(stage, args.screens, "02-native-deck.png", animations="allow")
    deck.locator("#lobby-deck-next").click()
    expect(deck).to_have_attribute("data-deck-index", "2")
    expect(deck.locator('#lobby-deck-party [data-card-id="21"]')).to_have_count(0)
    capture(stage, args.screens, "03-native-deck-empty.png", animations="allow")
    deck.locator("#lobby-deck-previous").click()
    expect(deck).to_have_attribute("data-deck-index", "1")
    deck_trace = back("deck", deck, deck_wire)
    assert_audio_retained()

    shop, shop_wire = open_hall("shop", "#lobby-shop")
    assert_audio_retained()
    expect(shop.locator("#lobby-shop-gems")).to_have_text(str(profile[3]))
    expect(shop.locator("#lobby-shop-before-gems")).to_be_empty()
    expect(shop.locator("#lobby-shop-after-gems")).to_be_empty()
    capture(stage, args.screens, "04-native-shop-default.png", animations="allow")
    products = shop.locator('#lobby-shop-products [id^="lobby-shop-product-"]')
    for category, populated_subtab in (("items", 0), ("cards", 0), ("body", 1), ("clothes", 0), ("accessories", 2)):
        tab = shop.locator(f"#lobby-shop-tab-{category}")
        tab.click()
        expect(tab).to_have_attribute("aria-pressed", "true")
        if populated_subtab:
            expect(products).to_have_count(0)
            shop.locator(f"#lobby-shop-subtab-{populated_subtab}").click()
        expect(products.first).to_be_visible()
        if category == "items":
            potion = shop.locator("#lobby-shop-product-0-1")
            expect(potion.locator(".lobby-shop-price")).to_have_text("500Gems")
            expect(potion.locator(".lobby-shop-price")).to_have_css("color", "rgb(0, 0, 0)")
            potion.click()
            expect(shop.locator("#lobby-shop-product-name")).to_have_text("精靈之藥")
            expect(shop.locator("#lobby-shop-before-gems")).to_have_text(str(profile[3]))
            expect(shop.locator("#lobby-shop-after-gems")).to_have_text(str(profile[3] - 500))
        capture(stage, args.screens, f"04-native-shop-{category}.png", animations="allow")
    shop_trace = back("shop", shop, shop_wire)
    assert_audio_retained()

    darkroom, darkroom_wire = open_hall("darkroom", "#lobby-darkroom")
    music(page, "darkroom", "bgm012.mp3")
    expect(darkroom.locator("#lobby-darkroom-avatar")).to_have_attribute("data-avatar-state", "ready", timeout=TIMEOUT)
    expect(darkroom.locator("#lobby-darkroom-ticket-count")).to_have_text(str(tickets))
    capture(stage, args.screens, "05-native-darkroom.png", animations="allow")
    for tier, cost in (("bronze", 1), ("silver", 3), ("gold", 5)):
        button = darkroom.locator(f"#lobby-darkroom-{tier}")
        expect(button).to_have_attribute("data-ticket-cost", str(cost))
        button.hover()
        expect(darkroom).to_have_attribute("data-preview", tier)
        expect(darkroom.locator(".lobby-darkroom-prize-cell[data-article-id]").first).to_be_visible()
        capture(stage, args.screens, f"05-native-darkroom-{tier}.png", animations="allow")
    darkroom_trace = back("darkroom", darkroom, darkroom_wire)
    music(page, "lobby", "ulbgm02.mp3")
    assert page.locator('audio[data-bgm-scene="lobby"]').evaluate("audio => audio !== window.qaHallsLobbyMusic")
    capture(stage, args.screens, "06-native-back-to-lobby.png", animations="allow")
    assert storage(args.database, avatar_id, player_id) == before, "Browsing mutated the isolated account"
    assert not errors, errors
    if args.screens:
        (args.screens / "native-evidence.json").write_text(json.dumps({
            "stage": [780, 680],
            "reducedMotion": args.reduced_motion,
            "tickets": tickets,
            "coreConnectionsRetained": len(core),
            "storageUnchanged": True,
            "lobbyCommands": {"deck": deck_trace, "shop": shop_trace, "darkroom": darkroom_trace},
        }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--user", required=True)
    parser.add_argument("--database", type=lambda path: Path(path).resolve(), required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--chromium", default="/usr/bin/chromium")
    parser.add_argument("--screens", type=Path)
    parser.add_argument("--reduced-motion", action="store_true")
    args = parser.parse_args()
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tools:
        browser = tools.chromium.launch(executable_path=args.chromium, args=[
            "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=1",
        ])
        try:
            page = browser.new_page(viewport={"width": 780, "height": 680}, device_scale_factor=1,
                                    reduced_motion="reduce" if args.reduced_motion else "no-preference")
            check_halls(page, args)
        finally:
            browser.close()
    print("Deck, Shop, and Darkroom browse, audio, storage, and same-session Back passed.")


if __name__ == "__main__":
    main()
