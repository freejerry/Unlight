"""Verify native hall mutations against a fresh isolated original Ruby Lobby."""

import argparse
import json
import re
import struct
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_source_halls import storage
from check_source_lobby import TIMEOUT, avatar, capture, open_quest_fixture, player, query, screen


BRONZE_CHOICES = ((0, 4, 2), (4, 181, 1), (0, 7, 2))
TRACE = "window.qaHallMutations"


def observe_mutations(page, origin):
    # The shared login checker already scopes decoding to its authenticated Lobby peer.
    # Observe only numeric mutation fields in the actual production codec underneath it.
    page.route(origin + "/wire.js?qa-original", lambda route: route.fulfill(
        content_type="text/javascript", body="""
      import {encodeCommand as encode, readReply as read, applySessionKey} from './wire.js?qa-halls-source';
      export * from './wire.js?qa-halls-source';
      const trace = window.qaHallMutations = {frames: new WeakMap(), sent: [], replies: []};
      const received = new WeakSet();
      const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      export function encodeCommand(command, fields, key) {
        const frame = encode(command, fields, key);
        if ([3, 5, 19, 20, 30].includes(command)) {
          const body = frame.slice(2, -1);
          applySessionKey(body, key);
          trace.frames.set(frame, [command, hex(body)]);
        }
        return frame;
      }
      export function readReply(body) {
        const reply = read(body);
        const {command} = reply;
        if (!window.qaQuestWire?.readingLobby || received.has(body)
            || ![25, 27, 28, 29, 32, 34, 35, 39, 67].includes(command)) return reply;
        // The observer parses the same framed bytes again to evaluate its accept predicate.
        received.add(body);
        trace.replies.push([command, command === 32 ? null : hex(body)]);
        return reply;
      }
    """))


def track_sends(page):
    page.evaluate("""() => {
      const peer = WebSocket.prototype;
      const send = peer.send;
      peer.send = function(frame) {
        const trace = window.qaHallMutations;
        const metadata = trace.frames.get(frame);
        if (metadata && new URL(this.url).pathname === '/socket/12002') trace.sent.push(metadata);
        return send.call(this, frame);
      };
    }""")


def wire(page):
    return page.evaluate(f"(({{sent, replies}}) => ({{sent, replies}}))({TRACE})")


def wire_since(page, checkpoint, *, keep_alive=False):
    heartbeat = {"sent": 3, "replies": 35}
    return {name: [row for row in rows[len(checkpoint[name]):] if keep_alive or row[0] != heartbeat[name]]
            for name, rows in wire(page).items()}


def packet(opcode, shape="", *fields):
    return [opcode, struct.pack("!H" + shape, opcode, *fields).hex()]


def hold_reply(page, request, response, size):
    page.evaluate("""([request, reply, bodyLength]) => {
      if (window.qaQuestWire.lobbyHold) throw Error('A reply is already held');
      window.qaQuestWire.lobbyHold = {request, reply, bodyLength, after: null, key: null, resume: null};
    }""", [request, response, size])


def await_held_reply(page):
    page.wait_for_function("() => typeof window.qaQuestWire.lobbyHold?.resume === 'function'", timeout=5000)


def deliver_reply(page):
    page.evaluate("""() => {
      const {resume} = window.qaQuestWire.lobbyHold;
      window.qaQuestWire.lobbyHold = null;
      resume();
    }""")


def open_hall(stage, name, view_id):
    stage.locator(f"#lobby-{name}-open").click()
    screen(stage, name)
    expect(stage).not_to_have_attribute("data-lobby-transition", re.compile(".+"), timeout=TIMEOUT)
    view = stage.locator(view_id)
    expect(view).to_have_attribute("data-state", "ready", timeout=TIMEOUT)
    return view


def close_hall(stage, name, view):
    view.locator(f"#lobby-{name}-back").click()
    screen(stage, "lobby")
    expect(stage.locator(f"#lobby-{name}-open")).to_be_focused(timeout=TIMEOUT)


def snapshot(args, avatar_id, player_id):
    result = storage(args.database, avatar_id, player_id)
    result["draws"] = query(args.database, "SELECT lot_type, geted_lot_no FROM lot_logs WHERE player_id = ? ORDER BY id", player_id)
    return result


def added_items(before, after, item_id, amount):
    rows = [row for row in after["items"] if row not in before["items"] and row[1] == item_id]
    assert len(rows) == amount and all(state == 0 for _, _, state in rows), rows
    return rows


def check_alert(stage, kind, title, message, screens, filename):
    alert = stage.locator(f'#login-alert[data-kind="{kind}"]')
    expect(alert).to_be_visible(timeout=TIMEOUT)
    expect(alert.locator("#login-alert-title")).to_have_text(title)
    expect(alert.locator("#login-alert-message")).to_have_text(message)
    capture(stage, screens, filename, animations="allow")
    alert.locator("#login-alert-ok").click()
    expect(alert).to_be_hidden(timeout=TIMEOUT)


def check_shop(page, stage, args, read):
    before = read()
    shop = open_hall(stage, "shop", "#lobby-shop")
    shop.locator("#lobby-shop-tab-items").click()
    shop.locator("#lobby-shop-product-0-1").click()
    buy = shop.locator("#lobby-shop-purchase")
    confirm = shop.locator("#lobby-shop-buy-confirm")
    yes = confirm.locator("#lobby-shop-buy-yes")
    quantity = confirm.locator("#lobby-shop-buy-quantity")
    balance = shop.locator("#lobby-shop-before-gems")
    owned = shop.locator("#lobby-shop-product-owned")
    previous_count = sum(item == 1 and state == 0 for _, item, state in before["items"])
    expect(balance).to_have_text("1000")
    expect(owned).to_have_text(str(previous_count))

    cancel_at = wire(page)
    buy.click()
    expect(confirm.locator("#lobby-shop-buy-name")).to_have_text("精靈之藥")
    expect(quantity.locator("option")).to_have_text(["1", "2"])
    confirm.locator("#lobby-shop-buy-no").click()
    expect(confirm).to_be_hidden()
    expect(buy).to_be_focused()
    assert wire_since(page, cancel_at)["sent"] == [] and read() == before

    buy.click()
    quantity.select_option("2")
    expect(confirm.locator("#lobby-shop-buy-gems-before")).to_have_text("1000")
    expect(confirm.locator("#lobby-shop-buy-gems-after")).to_have_text("0")
    capture(stage, args.screens, "01-native-shop-confirm-two.png", animations="allow")
    bought_at = wire(page)
    hold_reply(page, 20, 25, 6)
    yes.click()
    await_held_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "pending")
    expect(shop.locator("#lobby-shop-back")).to_be_disabled()
    expect(balance).to_have_text("1000")
    deliver_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "idle", timeout=TIMEOUT)
    expect(balance).to_have_text("0")
    expect(owned).to_have_text(str(previous_count + 2), timeout=TIMEOUT)
    bought = read()
    grants = added_items(before, bought, 1, 2)
    assert bought == dict(before, items=before["items"] + grants, currency=[(0, before["currency"][0][1])]), bought
    success = wire_since(page, bought_at)
    assert success["sent"] == [packet(19, "i", 0), packet(20, "iii", 0, 1, 2)], success
    assert success["replies"] == [[32, None], *(packet(27, "ii", inventory, 1) for inventory, _, _ in grants),
                                  packet(29, "I", 0), packet(25, "i", 0)], success
    check_alert(stage, "lobby-shop-purchase-success", "訊息", "獲得了精靈之藥", args.screens, "02-native-shop-purchased.png")
    expect(buy).to_be_focused()

    rejected_at = wire(page)
    buy.click()
    expect(quantity.locator("option")).to_have_text(["1"])
    expect(confirm.locator("#lobby-shop-buy-gems-after")).to_have_text("-500")
    yes.click()
    check_alert(stage, "lobby-shop-purchase-error", "警告", "所持GEM或硬幣不足", args.screens, "03-native-shop-insufficient.png")
    rejected = wire_since(page, rejected_at)
    assert rejected == {"sent": [packet(19, "i", 0), packet(20, "iii", 0, 1, 1)],
                        "replies": [[32, None], packet(34, "i", 20)]}, rejected
    assert read() == bought
    close_hall(stage, "shop", shop)
    return {"purchased": success, "insufficient": rejected, "purchasedInventory": [row[0] for row in grants]}


def check_darkroom(page, stage, args, read):
    before = read()
    (ticket,) = [inventory for inventory, item, state in before["items"] if item == 9 and state == 0]
    darkroom = open_hall(stage, "darkroom", "#lobby-darkroom")
    bronze = darkroom.locator("#lobby-darkroom-bronze")
    ticket_count = darkroom.locator("#lobby-darkroom-ticket-count")
    result = darkroom.locator("#lobby-darkroom-draw")
    expect(ticket_count).to_have_text("1")

    draw_at = wire(page)
    hold_reply(page, 30, 39, 20)
    bronze.click()
    await_held_reply(page)
    expect(darkroom).to_have_attribute("data-draw-state", "awaiting-result")
    expect(bronze).to_be_disabled()
    expect(darkroom.locator("#lobby-darkroom-back")).to_be_hidden()
    expect(ticket_count).to_have_text("1")
    expect(result).to_have_count(0)
    deliver_reply(page)

    if not args.reduced_motion:
        cards = result.locator(".lobby-darkroom-draw-card")
        expect(cards).to_have_count(3, timeout=TIMEOUT)
        for index, (kind, article, count) in enumerate(BRONZE_CHOICES):
            card = cards.nth(index)
            expect(card).to_have_attribute("data-article-kind", str(kind))
            expect(card).to_have_attribute("data-article-id", str(article))
            expect(card).to_have_attribute("data-count", str(count))
            expect(card).to_have_attribute("data-outcome", "award" if index == 0 else "alternative")
        expect(darkroom).to_have_attribute("data-draw-state", "awarded", timeout=TIMEOUT)
        expect(bronze).to_be_hidden()
        expect(darkroom.locator("#lobby-darkroom-caption")).to_have_text("恭喜您得到了「幸運四葉草 x 2」")
        expect(ticket_count).to_have_text("1")
        capture(stage, args.screens, "04-native-darkroom-award.png", animations="allow")
    expect(darkroom).to_have_attribute("data-draw-state", "complete", timeout=TIMEOUT)
    expect(ticket_count).to_have_text("0")
    expect(result).to_have_count(0)
    drawn = read()
    grants = added_items(before, drawn, 4, 2)
    old_items = [(inventory, item, 2 if inventory == ticket else state) for inventory, item, state in before["items"]]
    (lot,) = drawn["draws"]
    assert lot[0] == 0 and lot[1] > 0, lot
    assert drawn == dict(before, items=old_items + grants, draws=[lot]), drawn
    success = wire_since(page, draw_at)
    assert success == {"sent": [packet(30, "b", 0)], "replies": [packet(28, "i", ticket),
                       *(packet(27, "ii", inventory, 4) for inventory, _, _ in grants),
                       packet(39, "bib" * 3, *(value for choice in BRONZE_CHOICES for value in choice))]}, success
    capture(stage, args.screens, "05-native-darkroom-complete.png", animations="allow")

    rejected_at = wire(page)
    bronze.click()
    check_alert(stage, "lobby-darkroom-ticket-shortage", "警告", "抽獎卷不足", args.screens, "06-native-darkroom-ticket-shortage.png")
    rejected = wire_since(page, rejected_at)
    assert rejected == {"sent": [packet(30, "b", 0)], "replies": [packet(34, "i", 70)]}, rejected
    assert read() == drawn
    close_hall(stage, "darkroom", darkroom)
    return {"drawn": success, "insufficient": rejected, "ticketInventory": ticket,
            "awardedInventory": [row[0] for row in grants]}


def drag(page, stage, card, x, y):
    card.scroll_into_view_if_needed()
    source = card.bounding_box()
    origin = stage.bounding_box()
    assert source and origin
    page.mouse.move(source["x"] + source["width"] / 2, source["y"] + source["height"] / 2)
    page.mouse.down()
    page.mouse.move(origin["x"] + x, origin["y"] + y, steps=8)
    page.mouse.up()


def check_deck(page, stage, args, read):
    before = read()
    (candidate,) = [inventory for deck, inventory, card, _ in before["cards"] if deck == "Binder" and card == 1]
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")
    expect(deck.locator('#lobby-deck-party [data-card-id="21"]')).to_be_visible()
    binder = deck.locator('#lobby-deck-binder')
    card = binder.locator(f'button[data-inventory-id="{candidate}"]')
    slot = deck.locator("#lobby-deck-slot-1")
    party_card = deck.locator(f'#lobby-deck-party [data-inventory-id="{candidate}"][data-card-id="1"]')
    no_write_at = wire(page)
    drag(page, stage, card, 710, 140)
    drag(page, stage, binder.locator('button[data-card-id="22"]'), 270, 520)
    expect(slot).to_have_attribute("data-drop-state", "available")
    expect(party_card).to_have_count(0)
    assert wire_since(page, no_write_at)["sent"] == [] and read() == before

    drag(page, stage, card, 270, 520)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    expect(slot).to_have_attribute("data-drop-state", "occupied")
    expect(party_card).to_be_visible()
    assert wire_since(page, no_write_at)["sent"] == [] and read() == before
    capture(stage, args.screens, "07-native-deck-binder-draft.png", animations="allow")

    placed_at = wire(page)
    back = deck.locator("#lobby-deck-back")
    hold_reply(page, 5, 67, 2)
    back.click()
    await_held_reply(page)
    expect(stage).to_have_attribute("data-screen", "deck")
    expect(deck).to_have_attribute("data-edit-state", "moving")
    expect(back).to_be_disabled()
    expect(party_card).to_be_visible()
    assert wire_since(page, placed_at) == {"sent": [packet(5, "iii", candidate, 1, 1)], "replies": []}
    deliver_reply(page)
    screen(stage, "lobby")
    expect(stage.locator("#lobby-deck-open")).to_be_focused(timeout=TIMEOUT)
    placed = read()
    assert set(placed["cards"]) == (set(before["cards"]) - {("Binder", candidate, 1, 0)}
                                    | {("Deck 1", candidate, 1, 1)}), placed
    assert placed == dict(before, cards=placed["cards"])
    success = wire_since(page, placed_at, keep_alive=True)
    actual = {"sent": packet(5, "iii", candidate, 1, 1), "replies": packet(67)}
    fencing = {"sent": packet(3), "replies": packet(35)}
    for name, rows in success.items():
        assert [row for row in rows if row != fencing[name]] == [actual[name]], success
        assert fencing[name] in rows[rows.index(actual[name]) + 1:], success
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")
    expect(party_card).to_be_visible()
    expect(slot).to_have_attribute("data-drop-state", "occupied")
    assert read() == placed
    capture(stage, args.screens, "08-native-deck-binder-saved.png", animations="allow")
    close_hall(stage, "deck", deck)
    return {"placement": success, "movedInventory": candidate}


def check_mutations(page, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    assert flags == 0
    def read():
        return snapshot(args, profile[0], player_id)

    seeded = read()
    assert seeded["currency"] == [(1000, 1)] and not seeded["draws"], "Use a fresh mutation fixture"
    assert not any(state == 1 for _, state in seeded["payments"]), "Use a fixture without an undelivered payment"
    origin = f"http://127.0.0.1:{args.port}"
    observe_mutations(page, origin)
    password = args.password_file.read_text().rstrip("\r\n")
    stage, core, errors = open_quest_fixture(page, origin, player_id, args.user, password, startup_records=True)
    initial_peers = tuple(core)
    assert page.evaluate(f"Boolean({TRACE})"), "The QA codec did not initialize"
    track_sends(page)
    suites = {"shop": check_shop, "darkroom": check_darkroom, "deck": check_deck}
    groups = {"all": tuple(suites), "commerce": ("shop", "darkroom")}
    cases = groups.get(args.case, (args.case,))
    evidence = {name: suites[name](page, stage, args, read) for name in cases}
    assert len(initial_peers) == 4 and tuple(core) == initial_peers and all(not peer.is_closed() for peer in core)
    assert not errors, errors
    if args.screens:
        (args.screens / "native-mutation-evidence.json").write_text(json.dumps(
            {"stage": [780, 680], "motionReduced": args.reduced_motion, "halls": evidence},
            ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Original Ruby hall mutations passed: " + ", ".join(evidence), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--user", required=True)
    parser.add_argument("--database", type=lambda path: Path(path).resolve(), required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--case", choices=("all", "commerce", "shop", "darkroom", "deck"), default="all")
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
            check_mutations(page, args)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
