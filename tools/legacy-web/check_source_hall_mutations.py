"""Verify native hall mutations against a fresh isolated original Ruby Lobby."""

import argparse
import json
import re
import struct
from io import BytesIO
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_source_halls import storage
from check_source_lobby import (TIMEOUT, avatar, canvas_rgb, capture, check_ap_tooltip, choose_record_category,
                                lobby_record_states, music, open_quest_fixture, player, portrait_sha, query,
                                read_lobby_achievement_trace, read_record_bootstrap, screen, set_ap_fixture_timer,
                                stored_friend_links)


BRONZE_CHOICES = ((0, 4, 2), (4, 181, 1), (0, 7, 2))
SILVER_CHOICES = ((0, 3, 3), (4, 473, 1), (4, 333, 1))
GOLD_CHOICES = ((2, 7, 1), (4, 2051, 1), (0, 10, 1))
TRACE = "window.qaHallMutations"
SHOP_DECK_CASES = ("shop-deck-controls", "shop-deck-cold-controls", "shop-deck-scroll-controls")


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
        if ([3, 5, 6, 7, 8, 9, 12, 18, 19, 20, 21, 22, 23, 30, 32].includes(command)
            || (command === 17 && (trace.fullApProbe || trace.apRecovery))) {
          const body = frame.slice(2, -1);
          applySessionKey(body, key);
          trace.frames.set(frame, [command, hex(body)]);
        }
        return frame;
      }
      export function readReply(body) {
        const reply = read(body);
        const {command} = reply;
        const itemEnergy = command === 17 && trace.itemEnergy;
        const partGrant = command === 44 && trace.partGrant;
        const fullApProbe = trace.fullApProbe && [23, 24, 42].includes(command);
        if (!window.qaQuestWire?.readingLobby || received.has(body)
            || (!itemEnergy && !partGrant && !fullApProbe && ![11, 25, 27, 28, 29, 30, 31, 32, 34, 35, 39, 67, 68].includes(command))) return reply;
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


def await_held_reply(page, *, timeout=5000):
    page.wait_for_function("() => typeof window.qaQuestWire.lobbyHold?.resume === 'function'", timeout=timeout)


def deliver_reply(page, next_response=None):
    page.evaluate("""next => {
      const held = window.qaQuestWire.lobbyHold;
      if (next) {
        const [request, reply, bodyLength] = next;
        // A different response to the same request may already follow inside the held chunk.
        const key = request === held.request && reply !== held.reply ? held.key : null;
        window.qaQuestWire.lobbyHold = {request, reply, bodyLength, after: null, key, resume: null};
      } else window.qaQuestWire.lobbyHold = null;
      held.resume();
    }""", next_response)


def open_hall(stage, name, view_id):
    stage.locator(f"#lobby-{name}-open").click()
    # Leave the Entrance button before its fade ends so the original tooltip rolls out.
    origin = stage.bounding_box()
    stage.page.mouse.move(origin["x"] + 766, origin["y"] + 390)
    screen(stage, name)
    expect(stage).not_to_have_attribute("data-lobby-transition", re.compile(".+"), timeout=TIMEOUT)
    view = stage.locator(view_id)
    expect(view).to_have_attribute("data-state", "ready", timeout=TIMEOUT)
    return view


def close_hall(stage, name, view):
    view.locator(f"#lobby-{name}-back").click()
    screen(stage, "lobby")
    expect(stage.locator(f"#lobby-{name}-open")).to_be_focused(timeout=TIMEOUT)


def stage_box(stage, locator):
    frame = stage.bounding_box()
    box = locator.bounding_box()
    assert frame and box
    return [box["x"] - frame["x"], box["y"] - frame["y"], box["width"], box["height"]]


def settled_portrait_sha(portrait):
    expect(portrait).to_have_attribute("data-avatar-state", "ready", timeout=TIMEOUT)
    portrait.evaluate("""async canvas => {
      await Promise.allSettled(canvas.getAnimations().map(animation => animation.finished));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      // Warm Chromium's Canvas2D readback before comparing any premultiplied edge pixels.
      const context = canvas.getContext('2d');
      for (let index = 0; index < 3; index++) context.getImageData(0, 0, canvas.width, canvas.height);
    }""")
    expect(portrait).to_have_css("opacity", "1", timeout=TIMEOUT)
    return portrait_sha(portrait)


def snapshot(args, avatar_id, player_id):
    result = storage(args.database, avatar_id, player_id)
    result["draws"] = query(args.database, "SELECT lot_type, geted_lot_no FROM lot_logs WHERE player_id = ? ORDER BY id", player_id)
    result["slots"] = query(args.database, """SELECT d.name, s.id, s.kind, s.card_id, s.deck_position, s.card_position
        FROM chara_card_slot_inventories s JOIN chara_card_decks d ON d.id = s.chara_card_deck_id
        WHERE d.avatar_id = ? ORDER BY d.id, s.id""", avatar_id)
    result["parts"] = query(args.database, "SELECT id, avatar_part_id, used FROM part_inventories WHERE avatar_id = ? ORDER BY id", avatar_id)
    return result


def added_items(before, after, item_id, amount):
    rows = [row for row in after["items"] if row not in before["items"] and row[1] == item_id]
    assert len(rows) == amount and all(state == 0 for _, _, state in rows), rows
    return rows


def added_slot_cards(before, after, slot_kind, card_id, amount):
    rows = [row for row in after["slots"] if row not in before["slots"]]
    assert len(rows) == amount, rows
    assert all(deck == "Binder" and (kind, card, deck_pos, card_pos) == (slot_kind, card_id, 0, 0)
               for deck, _, kind, card, deck_pos, card_pos in rows), rows
    return rows


def active_ticket_ids(snapshot):
    return [inventory for inventory, item, state in snapshot["items"] if item == 9 and state == 0]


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


def check_shop_premium(page, stage, args, read):
    before = read()
    coin, = (row for row in before["cards"] if row[2] == 10011)
    assert coin[0] == "Binder" and not any(row[1] == 38 for row in before["items"])
    gems = before["currency"][0][0]
    audio = stage.locator('audio[data-bgm-scene="lobby"]')
    audio_handle = audio.element_handle()
    shop = open_hall(stage, "shop", "#lobby-shop")
    premium = shop.locator("#lobby-shop-tab-premium")
    expect(premium).to_be_visible()
    item = shop.locator("#lobby-shop-product-0-38")
    expect(item).to_be_hidden()
    premium.click()
    expect(shop).to_have_attribute("data-category", "premium")
    start = wire(page)
    products = shop.locator("#lobby-shop-products")
    for index, name, count in ((1, "parts", 132), (2, "characters", 80), (3, "other", 11), (0, "items", 4)):
        tab = shop.locator(f"#lobby-shop-subtab-{index}")
        tab.click()
        expect(tab).to_have_attribute("aria-pressed", "true")
        expect(products).to_have_attribute("data-total", str(count))
        expect(products.locator('[id^="lobby-shop-product-"]').first).to_be_visible()
        capture(stage, args.screens, f"native-premium-{name}.png", animations="allow")
    assert wire_since(page, start) == {"sent": [], "replies": []} and read() == before

    item.click()
    expect(shop.locator("#lobby-shop-product-name")).to_have_text("特製蘑菇萃取液")
    buy = shop.locator("#lobby-shop-purchase")
    confirm = shop.locator("#lobby-shop-buy-confirm")
    yes = confirm.locator("#lobby-shop-buy-yes")
    balance = shop.locator("#lobby-shop-gems")
    owned = shop.locator("#lobby-shop-product-owned")
    buy.click()
    expect(confirm).to_be_visible()
    expect(confirm.locator("#lobby-shop-buy-coins-before-5")).to_have_text("1")
    expect(confirm.locator("#lobby-shop-buy-coins-after-5")).to_have_text("0")
    expect(confirm.locator("#lobby-shop-buy-gems-before")).to_have_text(str(gems))
    expect(confirm.locator("#lobby-shop-buy-gems-after")).to_have_text(str(gems))
    capture(stage, args.screens, "native-premium-item-quote.png", animations="allow")
    confirm.locator("#lobby-shop-buy-no").click()
    expect(confirm).to_be_hidden()
    assert wire_since(page, start) == {"sent": [], "replies": []} and read() == before

    buy.click()
    hold_reply(page, 20, 25, 6)
    yes.click()
    await_held_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "pending")
    expect(stage.locator("#login-alert")).to_be_hidden()
    deliver_reply(page)
    check_alert(stage, "lobby-shop-purchase-success", "訊息", "獲得了特製蘑菇萃取液", args.screens,
                "native-premium-item-acquired.png")
    expect(owned).to_have_text("1")
    expect(balance).to_have_text(str(gems))
    expect(premium).to_be_visible()
    after = read()
    grant, = added_items(before, after, 38, 1)
    assert after == dict(before, cards=[row for row in before["cards"] if row != coin], items=before["items"] + [grant]), after
    purchase = wire_since(page, start)
    payload = str(coin[1]).encode()
    assert purchase == {"sent": [packet(19, "i", 0), packet(20, "iii", 0, 38, 1)],
                        "replies": [[32, None], packet(27, "ii", grant[0], 38),
                                    packet(29, f"I{len(payload)}s", len(payload), payload), packet(25, "i", gems)]}, purchase

    rejected_at = wire(page)
    buy.click()
    expect(confirm.locator("#lobby-shop-buy-coins-after-5")).to_have_text("-1")
    yes.click()
    check_alert(stage, "lobby-shop-purchase-error", "警告", "所持GEM或硬幣不足", args.screens,
                "native-premium-item-insufficient.png")
    rejection = wire_since(page, rejected_at)
    assert rejection == {"sent": purchase["sent"], "replies": [[32, None], packet(34, "i", 20)]}, rejection
    close_hall(stage, "shop", shop)
    shop = open_hall(stage, "shop", "#lobby-shop")
    expect(shop.locator("#lobby-shop-tab-premium")).to_be_hidden()
    expect(shop.locator("#lobby-shop-product-0-38")).to_be_hidden()
    assert audio.evaluate("(audio, original) => audio === original && !audio.paused", audio_handle)
    capture(stage, args.screens, "native-premium-locked-reentry.png", animations="allow")
    close_hall(stage, "shop", shop)
    assert read() == after
    return {"purchase": purchase, "rejection": rejection, "coinInventoryId": coin[1], "itemInventoryId": grant[0], "gems": gems}


def check_shop_premium_types(page, stage, args, read):
    initial = read()
    gems = initial["currency"][0][0]
    audio = stage.locator('audio[data-bgm-scene="lobby"]')
    audio_handle = audio.element_handle()
    shop = open_hall(stage, "shop", "#lobby-shop")
    premium = shop.locator("#lobby-shop-tab-premium")
    assert stage_box(stage, premium) == [480, 32, 96, 22]
    premium.click()
    expect(shop).to_have_attribute("data-category", "premium")
    portrait = shop.locator("#lobby-shop-avatar")
    pixels = settled_portrait_sha(portrait)
    appearance = portrait.get_attribute("data-avatar-parts")
    buy = shop.locator("#lobby-shop-purchase")
    confirm = shop.locator('#lobby-shop-buy-confirm[data-mode="quantity"]')
    yes = confirm.locator("#lobby-shop-buy-yes")
    no = confirm.locator("#lobby-shop-buy-no")
    quantity = confirm.locator("#lobby-shop-buy-quantity")
    quote_coins = confirm.locator("#lobby-shop-buy-coins-after-5")
    owned = shop.locator("#lobby-shop-product-owned")
    result = {}
    page.evaluate(f"{TRACE}.partGrant = true")
    cases = (
        ("part", 1, 1, 269, "阿貝爾的手提公仔", 25, 2, packet(23, "ii", 0, 269)),
        ("character", 2, 4, 301, "瑪爾瑟斯", 23, 10, packet(22, "iii", 0, 301, 1)),
        ("event", 3, 2, 59, "Hp恢復", 13, 3, packet(21, "iiii", 0, 3, 59, 1)),
        ("weapon", 3, 3, 27, "重生之棘", 10, 10, packet(21, "iiii", 0, 1, 27, 1)),
    )
    for name, subtab, kind, sku, title, coins, price, command in cases:
        before = read()
        physical_coins = [row for row in before["cards"] if row[2] == 10011]
        assert len(physical_coins) == coins and all(row[0] == "Binder" for row in physical_coins)
        spent = physical_coins[-price:][::-1]
        spent_csv = ",".join(str(row[1]) for row in spent).encode("ascii")
        checkpoint = wire(page)
        shop.locator(f"#lobby-shop-subtab-{subtab}").click()
        tile = shop.locator(f"#lobby-shop-product-{kind}-{sku}")
        expect(tile.locator(".lobby-shop-price")).to_have_text("0Gems")
        tile.click()
        expect(shop.locator("#lobby-shop-product-name")).to_have_text(title)
        expect(owned).to_have_text("0")
        expect(shop.locator("#lobby-shop-coins-before-5")).to_have_text(str(coins))
        expect(shop.locator("#lobby-shop-coins-after-5")).to_have_text(str(coins - price))
        buy.click()
        expect(confirm).to_be_visible()
        expect(no).to_be_focused()
        assert stage_box(stage, confirm) == [110, 230, 550, 250]
        assert stage_box(stage, quantity) == [415, 280, 35, 18]
        expect(confirm.locator("#lobby-shop-buy-name")).to_have_text(title)
        expect(quantity.locator("option")).to_have_text([str(n) for n in range(1, min(coins // price, 10) + 1)])
        expect(confirm.locator("#lobby-shop-buy-gems-before")).to_have_text(str(gems))
        expect(confirm.locator("#lobby-shop-buy-gems-after")).to_have_text(str(gems))
        expect(confirm.locator("#lobby-shop-buy-coins-before-5")).to_have_text(str(coins))
        expect(quote_coins).to_have_text(str(coins - price))
        expect(quote_coins).to_have_attribute("data-balance", "reduced")
        if name == "part":
            for drawer in ("record", "friend", "item"):
                page.keyboard.press("Tab")
                expect(shop.locator(f"#lobby-shop-{drawer}-open")).to_be_focused()
            page.keyboard.press("Tab")
            expect(quantity).to_be_focused()
            page.keyboard.press("ArrowDown")
            expect(quantity).to_have_value("2")
            expect(quote_coins).to_have_text("21")
        capture(stage, args.screens, f"native-premium-{name}-quote.png", animations="allow")
        if name == "part":
            no.click()
            expect(confirm).to_be_hidden()
            expect(buy).to_be_focused()
            buy.click()
            quantity.select_option("2")
            expect(quote_coins).to_have_text("21")
        assert read() == before and wire_since(page, checkpoint) == {"sent": [], "replies": []}

        hold_reply(page, command[0], 25, 6)
        yes.click()
        await_held_reply(page)
        expect(shop).to_have_attribute("data-purchase-state", "pending")
        expect(shop.locator("#lobby-shop-back")).to_be_disabled()
        expect(stage.locator("#login-alert")).to_be_hidden()
        after = read()
        cards = [row for row in before["cards"] if row not in spent]
        expected = dict(before, cards=cards)
        if name == "part":
            grant, = [row for row in after["parts"] if row not in before["parts"]]
            assert grant[1:] == (sku, 0), grant
            expected["parts"] = before["parts"] + [grant]
            granted = [packet(44, "ii", grant[0], sku)]
        elif name == "character":
            grant, = [row for row in after["cards"] if row not in before["cards"]]
            assert grant == ("Binder", grant[1], sku, 0), grant
            assert set(after["cards"]) == set(cards) | {grant}
            expected["cards"] = after["cards"]
            granted = [packet(31, "ii", grant[1], sku)]
        elif name == "event":
            grant, = added_slot_cards(before, after, 2, sku, 1)
            expected["slots"] = before["slots"] + [grant]
            granted = [packet(30, "iii", grant[1], 2, sku)]
        else:
            grant, achievement = [row for row in after["slots"] if row not in before["slots"]]
            assert grant == ("Binder", grant[1], 0, sku, 0, 0), grant
            assert achievement == ("Binder", achievement[1], 2, 33, 0, 0), achievement
            expected["slots"] = before["slots"] + [grant, achievement]
            granted = [packet(30, "iii", grant[1], 0, sku), packet(30, "iii", achievement[1], 2, 33)]
        assert after == expected, (name, after, expected)
        sent = [packet(19, "i", 0), command]
        replies = [[32, None], *granted, packet(29, f"I{len(spent_csv)}s", len(spent_csv), spent_csv)]
        assert wire_since(page, checkpoint) == {"sent": sent, "replies": replies}
        deliver_reply(page)
        expect(shop).to_have_attribute("data-purchase-state", "idle", timeout=TIMEOUT)
        expect(owned).to_have_text("1")
        expect(shop.locator("#lobby-shop-gems")).to_have_text(str(gems))
        expect(shop.locator("#lobby-shop-coins-before-5")).to_have_text(str(coins - price))
        if name == "part":
            check_alert(stage, "lobby-shop-purchase-success", "訊息", f"獲得了{title}", args.screens,
                        "native-premium-part-acquired.png")
        else:
            expect(stage.locator("#login-alert")).to_be_hidden()
            capture(stage, args.screens, f"native-premium-{name}-acquired.png", animations="allow")
        if name in ("part", "event"):
            expect(buy).to_be_hidden()
            expect(tile).to_be_focused()
        expect(portrait).to_have_attribute("data-avatar-parts", appearance)
        assert portrait_sha(portrait) == pixels
        assert audio.evaluate("(audio, original) => audio === original && !audio.paused", audio_handle)
        trace = wire_since(page, checkpoint)
        assert trace == {"sent": sent, "replies": [*replies, packet(25, "i", gems)]}, trace
        result[name] = {"purchase": trace, "grant": grant, "debitIds": [row[1] for row in spent], "ex": [coins, coins - price]}

    page.evaluate(f"{TRACE}.partGrant = false")
    expect(premium).to_be_visible()
    earned = any(len(entry["purchase"]["replies"]) > 4 for entry in result.values())
    if earned:
        shop.locator("#lobby-shop-back").click()
        screen(stage, "lobby")
    else:
        close_hall(stage, "shop", shop)
    notices = []
    if earned:
        # The weapon purchase completed achievement #376; its event card #33 is drawn from the master once the
        # lobby is back. The notices cover the hall buttons until each is confirmed.
        notice = stage.locator("#lobby-achievement-notice[open]")
        while True:
            expect(notice).to_have_attribute("data-state", "ready", timeout=TIMEOUT)
            notices.append(notice.evaluate("""({dataset: data}) => [data.kind,
              ...['achievementId', 'treasureType', 'itemId', 'amount', 'slotType'].map(field => +data[field] || 0)]"""))
            capture(stage, args.screens, f"native-premium-weapon-achievement-{len(notices)}.png", animations="allow")
            notice.locator("#lobby-achievement-notice-ok").click()
            try:
                expect(notice.and_(stage.locator('[data-state="ready"]'))).to_have_count(0, timeout=TIMEOUT)
                page.wait_for_timeout(1500)
                expect(notice).to_have_count(0, timeout=3000)
                break
            except AssertionError:
                assert len(notices) < 6, notices
        # The reward of #376, then the challenge that follows it.
        assert notices == [["achievement", 376, 2, 33, 1, 2], ["new-achievement", 377, 0, 0, 0, 0]], notices
        expect(stage.locator("#lobby-shop-open")).to_be_focused(timeout=TIMEOUT)
    shop = open_hall(stage, "shop", "#lobby-shop")
    expect(shop.locator("#lobby-shop-tab-premium")).to_have_count(0)
    close_hall(stage, "shop", shop)
    assert read() == after
    return {"products": result, "gems": gems, "equippedAppearance": appearance}


def check_shop_event(page, stage, args, read):
    before = read()
    shop = open_hall(stage, "shop", "#lobby-shop")
    shop.locator("#lobby-shop-tab-cards").click()
    shop.locator("#lobby-shop-subtab-3").click()
    shop.locator("#lobby-shop-product-2-1").click()
    buy = shop.locator("#lobby-shop-purchase")
    confirm = shop.locator("#lobby-shop-buy-confirm")
    yes = confirm.locator("#lobby-shop-buy-yes")
    quantity = confirm.locator("#lobby-shop-buy-quantity")
    balance = shop.locator("#lobby-shop-before-gems")
    owned = shop.locator("#lobby-shop-product-owned")
    count = sum(kind == 2 and card_id == 1 for _, _, kind, card_id, _, _ in before["slots"])
    expect(owned).to_have_text(str(count))
    buy.click()
    expect(confirm.locator("#lobby-shop-buy-name")).to_have_text("劍1卡")
    quantity.select_option("2")
    expect(confirm.locator("#lobby-shop-buy-gems-before")).to_have_text("1000")
    expect(confirm.locator("#lobby-shop-buy-gems-after")).to_have_text("800")
    capture(stage, args.screens, "09-native-shop-event-confirm-two.png", animations="allow")

    bought_at = wire(page)
    hold_reply(page, 21, 25, 6)
    yes.click()
    await_held_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "pending")
    expect(shop.locator("#lobby-shop-back")).to_be_disabled()
    expect(balance).to_have_text("1000")
    deliver_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "idle", timeout=TIMEOUT)
    expect(balance).to_have_text("800")
    expect(owned).to_have_text(str(count + 2))
    expect(stage.locator("#login-alert")).to_be_hidden()
    bought = read()
    grants = added_slot_cards(before, bought, 2, 1, 2)
    assert bought == dict(before, slots=before["slots"] + grants, currency=[(800, before["currency"][0][1])]), bought
    success = wire_since(page, bought_at)
    assert success == {"sent": [packet(19, "i", 0), packet(21, "iiii", 0, 3, 1, 2)],
                       "replies": [[32, None], *(packet(30, "iii", row[1], 2, 1) for row in grants),
                                   packet(29, "I", 0), packet(25, "i", 800)]}, success
    capture(stage, args.screens, "10-native-shop-event-purchased.png", animations="allow")

    shop.locator("#lobby-shop-product-2-3").click()
    rejected_at = wire(page)
    buy.click()
    expect(quantity.locator("option")).to_have_text(["1"])
    expect(confirm.locator("#lobby-shop-buy-gems-after")).to_have_text("-1200")
    yes.click()
    check_alert(stage, "lobby-shop-purchase-error", "警告", "所持GEM或硬幣不足", args.screens, "11-native-shop-event-insufficient.png")
    rejected = wire_since(page, rejected_at)
    assert rejected == {"sent": [packet(19, "i", 0), packet(21, "iiii", 0, 3, 3, 1)],
                        "replies": [[32, None], packet(34, "i", 20)]}, rejected
    assert read() == bought
    close_hall(stage, "shop", shop)
    return {"purchased": success, "insufficient": rejected, "purchasedInventory": [row[1] for row in grants]}


def check_shop_coin(page, stage, args, read):
    before = read()
    coin_rows = [row for row in before["cards"] if row[0] == "Binder" and row[2] in (10001, 10004)]
    assert [row[2] for row in coin_rows] == [10001] * 10 + [10004], coin_rows
    source_coin_order = [row[1] for coin_id in (10001, 10004) for row in reversed(coin_rows) if row[2] == coin_id]
    coin_csv = ",".join(map(str, source_coin_order)).encode("ascii")
    shop = open_hall(stage, "shop", "#lobby-shop")
    shop.locator("#lobby-shop-tab-cards").click()
    shop.locator("#lobby-shop-subtab-1").click()
    shop.locator("#lobby-shop-product-3-1").click()
    buy = shop.locator("#lobby-shop-purchase")
    confirm = shop.locator("#lobby-shop-buy-confirm")
    yes = confirm.locator("#lobby-shop-buy-yes")
    quantity = confirm.locator("#lobby-shop-buy-quantity")
    balance = shop.locator("#lobby-shop-before-gems")
    owned = shop.locator("#lobby-shop-product-owned")
    expect(owned).to_have_text("0")
    expect(shop.locator("#lobby-shop-product-price")).to_have_count(0)

    def check_quote(gems_before, gems_after, coin_counts):
        expect(quantity.locator("option")).to_have_text(["1"])
        expect(confirm.locator("#lobby-shop-buy-gems-before")).to_have_text(str(gems_before))
        expect(confirm.locator("#lobby-shop-buy-gems-after")).to_have_text(str(gems_after))
        for index, count_before, count_after in coin_counts:
            expect(confirm.locator(f"#lobby-shop-buy-coins-before-{index}")).to_have_text(str(count_before))
            projected = confirm.locator(f"#lobby-shop-buy-coins-after-{index}")
            expect(projected).to_have_text(str(count_after))
            expect(projected).to_have_attribute("data-balance", "insufficient" if count_after < 0 else "reduced")

    buy.click()
    expect(confirm.locator("#lobby-shop-buy-name")).to_have_text("妖魔短劍")
    expect(shop).to_have_attribute("data-buy-quote-visual", "over")
    expect(buy.locator(".shop-state-over")).to_be_visible()
    check_quote(2000, 1000, ((0, 10, 0), (3, 1, 0)))
    capture(stage, args.screens, "22-native-shop-coin-confirm.png", animations="allow")

    bought_at = wire(page)
    hold_reply(page, 21, 25, 6)
    yes.click()
    await_held_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "pending")
    expect(shop.locator("#lobby-shop-back")).to_be_disabled()
    expect(balance).to_have_text("2000")
    deliver_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "idle", timeout=TIMEOUT)
    expect(balance).to_have_text("1000")
    expect(owned).to_have_text("1")
    expect(stage.locator("#login-alert")).to_be_hidden()
    bought = read()
    (weapon,) = added_slot_cards(before, bought, 0, 1, 1)
    expected_cards = [row for row in before["cards"] if row not in coin_rows]
    assert bought == dict(before, cards=expected_cards, slots=before["slots"] + [weapon], currency=[(1000, 1)]), bought
    success = wire_since(page, bought_at)
    wire_command = packet(21, "iiii", 0, 1, 1, 1)
    coin_receipt = packet(29, f"I{len(coin_csv)}s", len(coin_csv), coin_csv)
    assert success == {"sent": [packet(19, "i", 0), wire_command],
                       "replies": [[32, None], packet(30, "iii", weapon[1], 0, 1), coin_receipt, packet(25, "i", 1000)]}, success
    capture(stage, args.screens, "23-native-shop-coin-purchased.png", animations="allow")

    rejected_at = wire(page)
    buy.click()
    check_quote(1000, 0, ((0, 0, -10), (3, 0, -1)))
    capture(stage, args.screens, "24-native-shop-coin-deficit-confirm.png", animations="allow")
    yes.click()
    check_alert(stage, "lobby-shop-purchase-error", "警告", "所持GEM或硬幣不足", args.screens, "25-native-shop-coin-insufficient.png")
    rejected = wire_since(page, rejected_at)
    assert rejected == {"sent": [packet(19, "i", 0), wire_command], "replies": [[32, None], packet(34, "i", 20)]}, rejected
    assert read() == bought
    close_hall(stage, "shop", shop)
    return {"purchased": success, "insufficient": rejected, "purchasedInventory": weapon[1], "coinsSpent": source_coin_order}


def check_shop_character(page, stage, args, read):
    before = read()
    assert all(row[2] != 11 for row in before["cards"])
    shop = open_hall(stage, "shop", "#lobby-shop")
    shop.locator("#lobby-shop-tab-cards").click()
    shop.locator("#lobby-shop-subtab-0").click()
    shop.locator("#lobby-shop-product-4-11").click()
    buy = shop.locator("#lobby-shop-purchase")
    confirm = shop.locator("#lobby-shop-buy-confirm")
    yes = confirm.locator("#lobby-shop-buy-yes")
    quantity = confirm.locator("#lobby-shop-buy-quantity")
    balance = shop.locator("#lobby-shop-before-gems")
    owned = shop.locator("#lobby-shop-product-owned")
    expect(owned).to_have_text("0")

    tile_face = "#lobby-shop-product-4-11 canvas.lobby-shop-canvas"
    detail_face = "#lobby-shop-details[data-product='4-11'] canvas.lobby-shop-canvas"
    points = [(70, 36), (130, 36)]
    empty = [(102, 76, 76)] * 2
    full = [(229, 0, 0)] * 2

    def check_thumbnail(expected, name):
        from PIL import Image

        # These probes are on the stage after the browser composites the quarter-size face.
        canvas_rgb(page, tile_face, points, [expected] * 2)
        screenshot = stage.screenshot(path=args.screens / name if args.screens else None, scale="css", animations="allow")
        with Image.open(BytesIO(screenshot)) as frame:
            assert frame.size == (780, 680)
            rgb = frame.convert("RGB")
            probes = [rgb.getpixel((x, 126)) for x in (159, 177)]
        assert all(max(abs(value - target) for value, target in zip(pixel, expected)) <= 1 for pixel in probes), probes
        return probes

    next_samples = {"detail-empty": canvas_rgb(page, detail_face, points, empty),
                    "tile-empty": check_thumbnail((51, 38, 38), "27-native-shop-character-next-empty.png")}

    buy.click()
    expect(confirm.locator("#lobby-shop-buy-name")).to_have_text("艾依查庫")
    expect(quantity.locator("option")).to_have_text(["1", "2"])
    expect(shop).to_have_attribute("data-buy-quote-visual", "over")
    quantity.hover()
    expect(shop).to_have_attribute("data-buy-quote-visual", "")
    quantity.focus()
    page.keyboard.press("ArrowDown")
    expect(quantity).to_have_value("2")
    expect(confirm.locator("#lobby-shop-buy-gems-before")).to_have_text("2000")
    expect(confirm.locator("#lobby-shop-buy-gems-after")).to_have_text("0")
    capture(stage, args.screens, "28-native-shop-character-confirm-two.png", animations="allow")

    bought_at = wire(page)
    hold_reply(page, 22, 25, 6)
    yes.click()
    await_held_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "pending")
    expect(shop.locator("#lobby-shop-back")).to_be_disabled()
    expect(balance).to_have_text("2000")
    deliver_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "idle", timeout=TIMEOUT)
    expect(balance).to_have_text("0")
    expect(owned).to_have_text("2")
    next_samples["detail-full"] = canvas_rgb(page, detail_face, points, full)
    next_samples["tile-full"] = check_thumbnail((115, 0, 0), "29-native-shop-character-purchased.png")
    expect(stage.locator("#login-alert")).to_be_hidden()

    bought = read()
    grants = [row for row in bought["cards"] if row not in before["cards"]]
    assert len(grants) == 2 and all(deck == "Binder" and (card, pos) == (11, 0) for deck, _, card, pos in grants), grants
    assert set(bought["cards"]) == set(before["cards"]) | set(grants)
    assert bought == dict(before, cards=bought["cards"], currency=[(0, before["currency"][0][1])]), bought
    success = wire_since(page, bought_at)
    assert success == {"sent": [packet(19, "i", 0), packet(22, "iii", 0, 11, 2)],
                       "replies": [[32, None], *(packet(31, "ii", row[1], 11) for row in grants),
                                   packet(29, "I", 0), packet(25, "i", 0)]}, success

    rejected_at = wire(page)
    buy.click()
    expect(quantity.locator("option")).to_have_text(["1"])
    projected = confirm.locator("#lobby-shop-buy-gems-after")
    expect(projected).to_have_text("-1000")
    expect(projected).to_have_attribute("data-balance", "insufficient")
    yes.click()
    check_alert(stage, "lobby-shop-purchase-error", "警告", "所持GEM或硬幣不足", args.screens, "30-native-shop-character-insufficient.png")
    rejected = wire_since(page, rejected_at)
    assert rejected == {"sent": [packet(19, "i", 0), packet(22, "iii", 0, 11, 1)],
                        "replies": [[32, None], packet(34, "i", 20)]}, rejected
    assert read() == bought
    close_hall(stage, "shop", shop)
    return {"purchased": success, "insufficient": rejected, "purchasedInventory": [row[1] for row in grants],
            "nextSamples": next_samples}


def check_shop_character_focus(page, stage, args, read):
    before = read()
    checkpoint = wire(page)
    shop = open_hall(stage, "shop", "#lobby-shop")
    shop.locator("#lobby-shop-tab-cards").click()
    shop.locator("#lobby-shop-product-4-11").click()
    buy = shop.locator("#lobby-shop-purchase")
    buy.click()
    confirm = shop.locator("#lobby-shop-buy-confirm")
    expect(confirm.locator("#lobby-shop-buy-name")).to_have_text("艾依查庫")
    quantity = confirm.locator("#lobby-shop-buy-quantity")
    expect(quantity).to_have_value("1")
    expect(quantity.locator("option")).to_have_text(["1", "2"])
    quantity.click()
    expect(quantity).to_be_focused()
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    expect(quantity).to_have_value("2")
    expect(quantity).to_be_focused()
    expect(confirm).to_be_visible()
    expect(confirm.locator("#lobby-shop-buy-gems-after")).to_have_text("0")
    rect = stage_box(stage, quantity)
    assert rect == [415, 280, 35, 18], rect
    gradient = quantity.evaluate("element => getComputedStyle(element).getPropertyValue('--shop-quantity-border').trim()")
    assert gradient == "linear-gradient(#600, #4c0000)", gradient
    capture(stage, args.screens, "40-native-shop-character-quantity-focused.png", animations="allow")
    confirm.locator("#lobby-shop-buy-no").click()
    expect(confirm).to_be_hidden()
    expect(buy).to_be_focused()
    close_hall(stage, "shop", shop)
    trace = wire_since(page, checkpoint)
    assert trace == {"sent": [], "replies": []} and read() == before, trace
    return {"quantity": 2, "focusBox": rect, "borderGradient": gradient, "unmodified": trace}


def check_shop_clothes(page, stage, args, read):
    before = read()
    assert any(part_id == 42 and used & 1 for _, part_id, used in before["parts"]), before["parts"]
    assert all(part_id != 69 for _, part_id, _ in before["parts"])
    checkpoint = wire(page)
    shop = open_hall(stage, "shop", "#lobby-shop")
    portrait = shop.locator("#lobby-shop-avatar")
    expect(portrait).to_have_attribute("data-avatar-state", "ready", timeout=TIMEOUT)
    appearance = portrait.get_attribute("data-avatar-parts")
    assert appearance and "42" in appearance.split(","), appearance
    original_portrait = portrait.element_handle()
    original_pixels = settled_portrait_sha(portrait)
    clothes = shop.locator("#lobby-shop-tab-clothes")
    tops = shop.locator("#lobby-shop-subtab-0")
    bottoms = shop.locator("#lobby-shop-subtab-1")
    new_top = shop.locator("#lobby-shop-product-1-69")
    owned_top = shop.locator("#lobby-shop-product-1-42")
    name = shop.locator("#lobby-shop-product-name")
    owned = shop.locator("#lobby-shop-product-owned")
    projected = shop.locator("#lobby-shop-product-projected-count")

    def unchanged_appearance():
        expect(portrait).to_have_attribute("data-avatar-parts", appearance)
        assert portrait.evaluate("(node, original) => node === original", original_portrait)
        actual = portrait_sha(portrait)
        assert actual == original_pixels, ("Shop portrait pixels changed", original_pixels, actual)
        assert read() == before

    clothes.click()
    expect(tops).to_have_attribute("aria-pressed", "true")
    expect(shop.locator('#lobby-shop-products [id^="lobby-shop-product-"]').first).to_have_attribute("id", "lobby-shop-product-1-69")
    owned_top.click()
    expect(name).to_have_text("娃娃的襯衫")
    expect(owned).to_have_text("1")
    expect(projected).to_have_text("2")
    expect(shop.locator("#lobby-shop-purchase")).to_be_hidden()
    unchanged_appearance()
    capture(stage, args.screens, "45-native-shop-clothes-owned.png", animations="allow")

    new_top.click()
    expect(new_top).to_have_attribute("aria-pressed", "true")
    expect(name).to_have_text("娃娃的襯衫(黑)")
    expect(name).to_have_css("text-align", "right")
    thumbnail = new_top.locator("[data-atlas-source]")
    expect(thumbnail).to_have_css("background-position", "-650.5px -260.5px")
    assert stage_box(stage, thumbnail) == [36, 116, 64, 64], stage_box(stage, thumbnail)
    expect(owned).to_have_text("0")
    expect(projected).to_have_text("1")
    expect(shop.locator("#lobby-shop-before-gems")).to_have_text("6000")
    expect(shop.locator("#lobby-shop-after-gems")).to_have_text("1000")
    expect(shop.locator("#lobby-shop-product-price")).to_have_count(0)
    details = shop.locator('#lobby-shop-details[data-product="1-69"]')
    preview = details.locator("[data-atlas-source]")
    expect(preview).to_be_visible()
    expect(preview).to_have_css("background-position", "-1301px -521px")
    assert stage_box(stage, preview) == [320, 416, 128, 128], stage_box(stage, preview)
    reset = shop.locator("#lobby-shop-fit-reset")
    assert stage_box(stage, reset) == [392, 635, 96, 18], stage_box(stage, reset)
    up = reset.locator("img.shop-state-up")
    over = reset.locator("img.shop-state-over")
    expect(up).to_have_css("visibility", "visible")
    expect(over).to_have_css("visibility", "hidden")
    reset.hover()
    expect(up).to_have_css("visibility", "hidden")
    expect(over).to_have_css("visibility", "visible")
    assert over.evaluate("image => image.complete && image.naturalWidth > 0")
    capture(stage, args.screens, "46-native-shop-clothes-reset-hover.png", animations="allow")
    reset.click()
    expect(new_top).to_have_attribute("aria-pressed", "true")
    expect(name).to_have_text("娃娃的襯衫(黑)")
    unchanged_appearance()

    shop.locator("#lobby-shop-tab-items").click()
    expect(new_top).to_have_count(0)
    clothes.click()
    expect(tops).to_have_attribute("aria-pressed", "true")
    expect(new_top).to_have_attribute("aria-pressed", "true")
    expect(name).to_have_text("娃娃的襯衫(黑)")
    unchanged_appearance()
    capture(stage, args.screens, "47-native-shop-clothes-retained.png", animations="allow")
    bottoms.click()
    expect(new_top).to_have_count(0)
    expect(name).to_have_count(0)
    tops.click()
    expect(new_top).to_have_attribute("aria-pressed", "false")
    expect(name).to_have_count(0)
    unchanged_appearance()
    capture(stage, args.screens, "48-native-shop-clothes-inner-cleared.png", animations="allow")
    close_hall(stage, "shop", shop)
    trace = wire_since(page, checkpoint)
    assert trace == {"sent": [], "replies": []} and read() == before, trace
    return {"parts": appearance, "portraitSha": original_pixels, "unmodified": trace}


def check_shop_clothes_purchase(page, stage, args, read):
    before = read()
    assert any(part_id == 42 and used & 1 for _, part_id, used in before["parts"])
    assert all(part_id != 69 for _, part_id, _ in before["parts"])
    shop = open_hall(stage, "shop", "#lobby-shop")
    portrait = shop.locator("#lobby-shop-avatar")
    original_pixels = settled_portrait_sha(portrait)
    original_parts = portrait.get_attribute("data-avatar-parts")
    assert original_parts and "42" in original_parts.split(",")
    original_portrait = portrait.element_handle()
    shop.locator("#lobby-shop-tab-clothes").click()
    shirt = shop.locator("#lobby-shop-product-1-69")
    shirt.click()
    buy = shop.locator("#lobby-shop-purchase")
    confirm = shop.locator("#lobby-shop-buy-confirm")
    yes = confirm.locator("#lobby-shop-buy-yes")
    no = confirm.locator("#lobby-shop-buy-no")
    balance = shop.locator("#lobby-shop-before-gems")
    owned = shop.locator("#lobby-shop-product-owned")
    expect(owned).to_have_text("0")
    expect(balance).to_have_text("6000")
    expect(shop.locator("#lobby-shop-after-gems")).to_have_text("1000")
    expect(buy).to_be_enabled()

    def unchanged_outfit():
        expect(portrait).to_have_attribute("data-avatar-parts", original_parts)
        assert portrait.evaluate("(node, original) => node === original", original_portrait)
        assert portrait_sha(portrait) == original_pixels

    checkpoint = wire(page)
    buy.click()
    expect(confirm).to_have_attribute("data-mode", "single")
    expect(confirm.locator("#lobby-shop-buy-title")).to_have_text("確認")
    expect(confirm.locator("#lobby-shop-buy-message")).to_have_text("確定要購買這個道具？")
    for field in ("quantity", "gems-before", "gems-after"):
        expect(confirm.locator(f"#lobby-shop-buy-{field}")).to_be_hidden()
    assert stage_box(stage, confirm) == [255, 230, 250, 150]
    assert stage_box(stage, yes) == [295, 330, 60, 23]
    assert stage_box(stage, no) == [405, 330, 60, 23]
    unchanged_outfit()
    capture(stage, args.screens, "57-native-shop-clothes-buy-confirm.png", animations="allow")
    no.click()
    expect(confirm).to_be_hidden()
    expect(buy).to_be_focused()
    expect(shirt).to_have_attribute("aria-pressed", "true")
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before

    bought_at = wire(page)
    page.evaluate(f"{TRACE}.partGrant = true")
    buy.click()
    hold_reply(page, 23, 44, 10)
    yes.click()
    await_held_reply(page)
    purchase = [packet(19, "i", 0), packet(23, "ii", 0, 69)]
    expect(shop).to_have_attribute("data-purchase-state", "pending")
    expect(shop.locator("#lobby-shop-back")).to_be_disabled()
    expect(owned).to_have_text("0")
    expect(balance).to_have_text("6000")
    assert wire_since(page, bought_at) == {"sent": purchase, "replies": [[32, None]]}
    deliver_reply(page, (23, 25, 6))
    await_held_reply(page)
    bought = read()
    (grant,) = [row for row in bought["parts"] if row not in before["parts"]]
    assert grant[1:] == (69, 0), grant
    assert bought == dict(before, parts=before["parts"] + [grant], currency=[(1000, 1)]), bought
    posted = [[32, None], packet(44, "ii", grant[0], 69), packet(29, "I", 0)]
    assert wire_since(page, bought_at) == {"sent": purchase, "replies": posted}
    expect(shop).to_have_attribute("data-purchase-state", "pending")
    expect(balance).to_have_text("6000")
    unchanged_outfit()
    capture(stage, args.screens, "58-native-shop-clothes-awaiting-gems.png", animations="allow")
    deliver_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "idle", timeout=TIMEOUT)
    expect(balance).to_have_text("1000")
    expect(owned).to_have_text("1")
    expect(shop.locator("#lobby-shop-product-projected-count")).to_have_text("2")
    expect(shop.locator("#lobby-shop-after-gems")).to_have_text("-4000")
    expect(buy).to_be_visible()
    check_alert(stage, "lobby-shop-purchase-success", "訊息", "獲得了娃娃的襯衫(黑)", args.screens,
                "59-native-shop-clothes-purchased.png")
    unchanged_outfit()
    settled = wire_since(page, bought_at)
    assert settled == {"sent": purchase, "replies": posted + [packet(25, "i", 1000)]}

    duplicate_at = wire(page)
    buy.click()
    expect(confirm).to_have_attribute("data-mode", "single")
    expect(shop.locator("#lobby-shop-after-gems")).to_have_text("-4000")
    hold_reply(page, 23, 34, 6)
    yes.click()
    await_held_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "pending")
    expect(balance).to_have_text("1000")
    expect(owned).to_have_text("1")
    assert wire_since(page, duplicate_at) == {"sent": purchase, "replies": [[32, None]]} and read() == bought
    deliver_reply(page)
    check_alert(stage, "lobby-shop-purchase-error", "警告", "已經取得過的裝備", args.screens,
                "59a-native-shop-clothes-duplicate.png")
    duplicate = wire_since(page, duplicate_at)
    assert duplicate == {"sent": purchase, "replies": [[32, None], packet(34, "i", 22)]} and read() == bought, duplicate
    unchanged_outfit()

    shop.locator("#lobby-shop-product-1-42").click()
    shirt.click()
    expect(buy).to_be_hidden()
    expect(owned).to_have_text("1")
    capture(stage, args.screens, "59b-native-shop-clothes-owned-reselected.png", animations="allow")
    page.evaluate(f"{TRACE}.partGrant = false")
    close_hall(stage, "shop", shop)
    assert wire_since(page, duplicate_at) == duplicate and read() == bought
    return {"purchased": settled, "duplicate": duplicate, "physicalPart": grant[0],
            "appearance": original_parts, "portraitSha": original_pixels}


def check_shop_body_accessories(page, stage, args, read):
    shop = open_hall(stage, "shop", "#lobby-shop")
    portrait = shop.locator("#lobby-shop-avatar")
    pixels = settled_portrait_sha(portrait)
    appearance = portrait.get_attribute("data-avatar-parts")
    assert appearance and "12" in appearance.split(","), appearance
    original = portrait.element_handle()
    buy = shop.locator("#lobby-shop-purchase")
    confirm = shop.locator("#lobby-shop-buy-confirm")
    no = confirm.locator("#lobby-shop-buy-no")
    yes = confirm.locator("#lobby-shop-buy-yes")
    balance = shop.locator("#lobby-shop-before-gems")
    quote = shop.locator("#lobby-shop-after-gems")
    owned = shop.locator("#lobby-shop-product-owned")
    projected = shop.locator("#lobby-shop-product-projected-count")

    def unchanged_outfit():
        expect(portrait).to_have_attribute("data-avatar-parts", appearance)
        assert portrait.evaluate("(canvas, original) => canvas === original", original)
        assert portrait_sha(portrait) == pixels

    evidence = {}
    page.evaluate(f"{TRACE}.partGrant = true")
    for category, subtab, part, title, gems in (
        ("body", 1, 4, "紅 1", 6000),
        ("accessories", 2, 83, "眼罩（黑）", 4000),
    ):
        before = read()
        remaining = gems - 2000
        assert before["currency"] == [(gems, 1)] and not any(row[1] == part for row in before["parts"]), before
        assert any(row[1] == 12 and row[2] & 1 for row in before["parts"]), before["parts"]
        shop.locator(f"#lobby-shop-tab-{category}").click()
        category_tab = shop.locator(f"#lobby-shop-subtab-{subtab}")
        category_tab.click()
        card = shop.locator(f"#lobby-shop-product-1-{part}")
        card.click()
        expect(shop.locator("#lobby-shop-product-name")).to_have_text(title)
        expect(balance).to_have_text(str(gems))
        expect(quote).to_have_text(str(remaining))
        expect(owned).to_have_text("0")
        expect(projected).to_have_text("1")

        checkpoint = wire(page)
        buy.click()
        expect(confirm).to_have_attribute("data-mode", "single")
        expect(confirm.locator("#lobby-shop-buy-title")).to_have_text("確認")
        expect(confirm.locator("#lobby-shop-buy-message")).to_have_text("確定要購買這個道具？")
        expect(confirm.locator("#lobby-shop-buy-quantity")).to_be_hidden()
        assert stage_box(stage, confirm) == [255, 230, 250, 150]
        capture(stage, args.screens, f"native-shop-{category}-confirm.png", animations="allow")
        no.press("Enter")
        expect(confirm).to_be_hidden()
        expect(buy).to_be_focused()
        assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before

        buy.click()
        hold_reply(page, 23, 25, 6)
        yes.click()
        await_held_reply(page)
        bought = read()
        (grant,) = [row for row in bought["parts"] if row not in before["parts"]]
        assert grant[1:] == (part, 0), grant
        assert bought == dict(before, parts=before["parts"] + [grant], currency=[(remaining, 1)]), bought
        commands = [packet(19, "i", 0), packet(23, "ii", 0, part)]
        replies = [[32, None], packet(44, "ii", grant[0], part), packet(29, "I", 0)]
        assert wire_since(page, checkpoint) == {"sent": commands, "replies": replies}
        expect(shop).to_have_attribute("data-purchase-state", "pending")
        expect(shop.locator("#lobby-shop-back")).to_be_disabled()
        expect(stage.locator("#login-alert[open]")).to_have_count(0)
        expect(balance).to_have_text(str(gems))
        unchanged_outfit()
        deliver_reply(page)
        expect(shop).to_have_attribute("data-purchase-state", "idle", timeout=TIMEOUT)
        expect(balance).to_have_text(str(remaining))
        expect(owned).to_have_text("1")
        expect(projected).to_have_text("2")
        expect(buy).to_be_visible()
        check_alert(stage, "lobby-shop-purchase-success", "訊息", f"獲得了{title}", args.screens,
                    f"native-shop-{category}-purchased.png")
        unchanged_outfit()
        shop.locator("#lobby-shop-subtab-0").click()
        category_tab.click()
        card.click()
        expect(owned).to_have_text("1")
        expect(buy).to_be_hidden()
        trace = wire_since(page, checkpoint)
        assert trace == {"sent": commands, "replies": replies + [packet(25, "i", remaining)]} and read() == bought, trace
        evidence[category] = {"part": grant, "gems": [gems, remaining], "wire": trace}

    page.evaluate(f"{TRACE}.partGrant = false")
    close_hall(stage, "shop", shop)
    assert read() == bought and wire_since(page, checkpoint) == trace
    return {"purchases": evidence, "appearance": appearance, "portraitSha": pixels}


def draw_darkroom_tier(page, stage, args, read, darkroom, tier, tier_id, cost, choices, caption, images):
    before = read()
    tickets = active_ticket_ids(before)
    assert len(tickets) >= cost
    button = darkroom.locator(f"#lobby-darkroom-{tier}")
    ticket_count = darkroom.locator("#lobby-darkroom-ticket-count")
    result = darkroom.locator("#lobby-darkroom-draw")
    expect(button).to_have_attribute("data-ticket-cost", str(cost))
    expect(ticket_count).to_have_text(str(len(tickets)))
    button.hover()
    expect(darkroom).to_have_attribute("data-preview", tier)

    draw_at = wire(page)
    hold_reply(page, 30, 39, 20)
    button.click()
    await_held_reply(page)
    expect(darkroom).to_have_attribute("data-draw-state", "awaiting-result")
    expect(darkroom).to_have_attribute("data-draw-tier", tier)
    expect(button).to_be_disabled()
    expect(darkroom.locator("#lobby-darkroom-back")).to_be_hidden()
    expect(ticket_count).to_have_text(str(len(tickets)))
    expect(result).to_have_count(0)
    # Match the Flash capture with the pointer off the draw buttons.
    origin = stage.bounding_box()
    page.mouse.move(origin["x"] + 570, origin["y"] + 319)
    expect(darkroom).to_have_attribute("data-preview", tier)
    if tier == "bronze":
        capture(stage, args.screens, "22-native-darkroom-bronze-preview-awaiting.png", animations="allow")
    deliver_reply(page)
    expect(darkroom).to_have_attribute("data-preview", "")

    if not args.reduced_motion:
        cards = result.locator(".lobby-darkroom-draw-card")
        expect(cards).to_have_count(3, timeout=TIMEOUT)
        for index, (kind, article, count) in enumerate(choices):
            card = cards.nth(index)
            expect(card).to_have_attribute("data-article-kind", str(kind))
            expect(card).to_have_attribute("data-article-id", str(article))
            expect(card).to_have_attribute("data-count", str(count))
            expect(card).to_have_attribute("data-outcome", "award" if index == 0 else "alternative")
        expect(darkroom).to_have_attribute("data-draw-state", "awarded", timeout=TIMEOUT)
        expect(button).to_be_hidden()
        expect(darkroom.locator("#lobby-darkroom-caption")).to_have_text(caption)
        expect(ticket_count).to_have_text(str(len(tickets)))
        if tier == "bronze":
            alternative = '#lobby-darkroom-draw [data-article-id="181"] canvas:not([hidden])'
            no_next = canvas_rgb(page, alternative, [(70, 36), (130, 36)])
            assert all(tuple(pixel) not in ((229, 0, 0), (102, 76, 76)) for pixel in no_next), no_next
        capture(stage, args.screens, images[0], animations="allow")
    expect(darkroom).to_have_attribute("data-draw-state", "complete", timeout=TIMEOUT)
    expect(ticket_count).to_have_text(str(len(tickets) - cost))
    expect(result).to_have_count(0)
    drawn = read()
    spent = tickets[:cost]
    old_items = [(inventory, item, 2 if inventory in spent else state) for inventory, item, state in before["items"]]
    (lot,) = drawn["draws"][len(before["draws"]):]
    assert lot[0] == tier_id and lot[1] > 0, lot
    expected = dict(before, items=old_items, draws=before["draws"] + [lot])
    kind, article, count = choices[0]
    if kind == 0:
        grants = added_items(before, drawn, article, count)
        expected["items"] = old_items + grants
        inventory_ids = [row[0] for row in grants]
        grant_replies = [packet(27, "ii", inventory, article) for inventory in inventory_ids]
    else:
        assert kind == 2, choices[0]
        grants = added_slot_cards(before, drawn, 2, article, count)
        expected["slots"] = before["slots"] + grants
        inventory_ids = [row[1] for row in grants]
        grant_replies = [packet(30, "iii", inventory, 2, article) for inventory in inventory_ids]
    assert drawn == expected, drawn
    success = wire_since(page, draw_at)
    assert success == {"sent": [packet(30, "b", tier_id)],
                       "replies": [*(packet(28, "i", ticket) for ticket in spent), *grant_replies,
                                   packet(39, "bib" * 3, *(value for choice in choices for value in choice))]}, success
    expect(button).to_be_enabled()
    expect(button).to_have_css("transform", "none")
    expect(darkroom.locator("#lobby-darkroom-caption")).to_have_text(caption)
    capture(stage, args.screens, images[1], animations="allow")
    return {"drawn": success, "ticketsSpent": spent, "awardedInventory": inventory_ids}


def reject_darkroom_draw(page, stage, args, read, darkroom, tier, tier_id, image):
    before = read()
    rejected_at = wire(page)
    darkroom.locator(f"#lobby-darkroom-{tier}").click()
    check_alert(stage, "lobby-darkroom-ticket-shortage", "警告", "抽獎卷不足", args.screens, image)
    expect(darkroom).to_have_attribute("data-draw-state", "rejected")
    expect(darkroom.locator("#lobby-darkroom-ticket-count")).to_have_text(str(len(active_ticket_ids(before))))
    rejected = wire_since(page, rejected_at)
    assert rejected == {"sent": [packet(30, "b", tier_id)], "replies": [packet(34, "i", 70)]}, rejected
    assert read() == before
    return rejected


def check_darkroom(page, stage, args, read):
    assert len(active_ticket_ids(read())) == 1
    darkroom = open_hall(stage, "darkroom", "#lobby-darkroom")
    darkroom.locator("#lobby-darkroom-silver").hover()
    expect(darkroom).to_have_attribute("data-preview", "silver")
    preview = '.lobby-darkroom-prize-cell[data-article-id="377"] canvas:not([hidden])'
    # The five-material purple sample can vary by two color levels in software Chromium.
    preview_next = canvas_rgb(page, preview, [(x, 36) for x in (55, 60, 90, 118, 153)],
                              [(102, 76, 76), (76, 102, 76), (76, 0, 102), (102, 76, 76), (76, 102, 76)],
                              tolerance=2)
    capture(stage, args.screens, "03-native-darkroom-silver-next-preview.png", animations="allow")
    result = draw_darkroom_tier(page, stage, args, read, darkroom, "bronze", 0, 1, BRONZE_CHOICES,
                               "恭喜您得到了「幸運四葉草 x 2」",
                               ("04-native-darkroom-award.png", "05-native-darkroom-complete.png"))
    rejected = reject_darkroom_draw(page, stage, args, read, darkroom, "bronze", 0, "06-native-darkroom-ticket-shortage.png")
    close_hall(stage, "darkroom", darkroom)
    (ticket,) = result.pop("ticketsSpent")
    return dict(result, insufficient=rejected, ticketInventory=ticket, previewNext=preview_next)


def check_darkroom_tiers(page, stage, args, read):
    assert len(active_ticket_ids(read())) == 8
    darkroom = open_hall(stage, "darkroom", "#lobby-darkroom")
    silver = draw_darkroom_tier(page, stage, args, read, darkroom, "silver", 1, 3, SILVER_CHOICES,
                               "恭喜您得到了「魔女秘藥 x 3」",
                               ("12-native-darkroom-silver-award.png", "13-native-darkroom-silver-complete.png"))
    gold = draw_darkroom_tier(page, stage, args, read, darkroom, "gold", 2, 5, GOLD_CHOICES,
                              "恭喜您得到了「劍7卡」",
                              ("14-native-darkroom-gold-award.png", "15-native-darkroom-gold-complete.png"))
    silver_zero = reject_darkroom_draw(page, stage, args, read, darkroom, "silver", 1, "16-native-darkroom-silver-empty.png")
    gold_zero = reject_darkroom_draw(page, stage, args, read, darkroom, "gold", 2, "17-native-darkroom-gold-empty.png")
    close_hall(stage, "darkroom", darkroom)
    return {"silver": silver, "gold": gold, "silverAtZero": silver_zero, "goldAtZero": gold_zero}


def check_darkroom_short(page, stage, args, read):
    assert len(active_ticket_ids(read())) == 2
    darkroom = open_hall(stage, "darkroom", "#lobby-darkroom")
    silver = reject_darkroom_draw(page, stage, args, read, darkroom, "silver", 1, "18-native-darkroom-silver-short.png")
    gold = reject_darkroom_draw(page, stage, args, read, darkroom, "gold", 2, "19-native-darkroom-gold-short.png")
    close_hall(stage, "darkroom", darkroom)
    return {"silverWithTwoTickets": silver, "goldWithTwoTickets": gold}


def check_darkroom_item(page, stage, args, read, *, full_ap=False):
    ((player_id, _),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    before = read()
    physical, remaining = [inventory for inventory, definition, state in before["items"] if definition == 3 and state == 0]
    tickets = active_ticket_ids(before)
    assert profile[5:7] == (4, 5) and len(tickets) == 1
    darkroom = open_hall(stage, "darkroom", "#lobby-darkroom")
    music(page, "darkroom", "bgm012.mp3")
    audio = stage.locator('audio[data-bgm-scene="darkroom"]')
    original_audio = audio.element_handle()
    portrait = darkroom.locator("#lobby-darkroom-avatar")
    expect(portrait).to_have_attribute("data-avatar-state", "ready", timeout=TIMEOUT)
    original_portrait = settled_portrait_sha(portrait)
    stock = darkroom.locator("#lobby-darkroom-ticket-count")
    energy = darkroom.locator("#lobby-darkroom-energy")
    launcher = darkroom.locator("#lobby-darkroom-item-open")
    shell = darkroom.locator("#lobby-item-shell[open]")
    panel = shell.locator("#lobby-item")
    close = panel.locator("#lobby-item-close")
    use = panel.locator("#lobby-item-use")
    row = panel.locator('#lobby-item-rows button[data-item-id="3"]')
    count = panel.locator("#lobby-item-count")
    alert = stage.locator("#login-alert[open]")

    def unchanged_scene():
        expect(stage).to_have_attribute("data-screen", "darkroom")
        expect(darkroom).to_have_attribute("data-draw-state", "idle")
        expect(stock).to_have_text("1")
        assert audio.evaluate("(node, original) => node === original && !node.paused", original_audio)
        actual = portrait_sha(portrait)
        assert actual == original_portrait, ("Darkroom portrait pixels changed", original_portrait, actual)

    expect(energy).to_have_text("4/5")
    unchanged_scene()
    checkpoint = wire(page)
    launcher.click()
    expect(panel).to_have_attribute("data-state", "open", timeout=TIMEOUT)
    expect(panel).to_have_attribute("data-status", "ready")
    expect(close).to_be_focused()
    expect(launcher).to_have_attribute("aria-expanded", "true")
    assert stage_box(stage, panel) == [498, 107, 208, 360], stage_box(stage, panel)
    expect(use).to_be_hidden()
    expect(row).to_have_attribute("data-inventory-id", str(physical))
    expect(row).to_have_attribute("data-count", "2")
    capture(stage, args.screens, "49-native-darkroom-item-open.png", animations="allow")

    # The dialog owns pointer input even above a visible underlying draw button or Back.
    for control in (darkroom.locator("#lobby-darkroom-bronze"), darkroom.locator("#lobby-darkroom-back")):
        box = control.bounding_box()
        assert box
        page.mouse.click(box["x"] + 6, box["y"] + box["height"] / 2)
        expect(panel).to_have_attribute("data-state", "open")
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before
    row.click()
    expect(row).to_have_attribute("aria-pressed", "true")
    expect(panel.locator("#lobby-item-name")).to_have_text("魔女秘藥")
    expect(panel.locator("#lobby-item-caption")).to_have_text("完全恢復虛擬人物的行動力。")
    expect(count).to_have_text("2")
    expect(use).to_be_enabled()
    use_box = stage_box(stage, use)
    assert all(abs(actual - authored) < 0.1 for actual, authored in zip(use_box, (530, 437, 80, 24))), use_box
    capture(stage, args.screens, "50-native-darkroom-item-selected.png", animations="allow")

    use_trace = wire(page)
    page.evaluate(f"{TRACE}.itemEnergy = true")
    hold_reply(page, 18, 17, 10)
    use.click()
    await_held_reply(page)
    command = packet(18, "i", physical)
    expect(panel).to_have_attribute("data-use-state", "using")
    expect(use).to_be_disabled()
    expect(energy).to_have_text("4/5")
    expect(count).to_have_text("2")
    assert wire_since(page, use_trace) == {"sent": [command], "replies": []}
    deliver_reply(page, (18, 28, 6))
    await_held_reply(page)
    receipt_ap = packet(17, "ii", 5, 0)
    expect(energy).to_have_text("5/5")
    expect(count).to_have_text("2")
    expect(use).to_be_disabled()
    expect(close).to_be_enabled()
    expect(alert).to_have_count(0)
    unchanged_scene()
    held = wire_since(page, use_trace)
    assert held == {"sent": [command], "replies": [receipt_ap]}, held
    box = use.bounding_box()
    assert box
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    assert wire_since(page, use_trace) == held
    capture(stage, args.screens, "51-native-darkroom-item-ap-before-receipt.png", animations="allow")
    deliver_reply(page)
    expect(panel).to_have_attribute("data-use-state", "idle", timeout=TIMEOUT)
    expect(row).to_have_attribute("data-inventory-id", str(remaining))
    expect(row).to_have_attribute("data-count", "1")
    expect(row).to_have_attribute("aria-pressed", "true")
    expect(count).to_have_text("1")
    expect(alert).to_have_count(0)
    unchanged_scene()
    settled = wire_since(page, use_trace)
    assert settled == {"sent": [command], "replies": [receipt_ap, packet(28, "i", physical)]}, settled
    page.evaluate(f"{TRACE}.itemEnergy = false")
    expected_items = [(inventory, definition, 2 if inventory == physical else state) for inventory, definition, state in before["items"]]
    after = read()
    assert after == dict(before, items=expected_items) and active_ticket_ids(after) == tickets
    assert avatar(args.database, player_id) == [profile[:5] + (5,) + profile[6:]]
    assert query(args.database, "SELECT use_at IS NOT NULL FROM item_inventories WHERE id = ?", physical) == [(1,)]
    frame = stage.bounding_box()
    page.mouse.move(frame["x"] + 540, frame["y"] + 508)
    capture(stage, args.screens, "52-native-darkroom-item-settled.png", animations="allow")
    full_ap_trace = None
    if full_ap:
        expect(use).to_be_enabled(timeout=TIMEOUT)
        assert query(args.database, "SELECT state, use_at IS NULL FROM item_inventories WHERE id = ?", remaining) == [(0, 1)]
        full_at = wire(page)
        page.evaluate(f"""() => {{
          const trace = {TRACE};
          trace.itemEnergy = true;
          trace.fullApProbe = true;
          trace.fullApFeedback = [];
          new MutationObserver(records => trace.fullApFeedback.push(...records.map(record => record.oldValue)))
            .observe(document.getElementById('login-alert'), {{attributes: true, attributeFilter: ['open'], attributeOldValue: true}});
        }}""")
        hold_reply(page, 17, 24, 6)
        use.click()
        await_held_reply(page)
        probe_commands = [packet(18, "i", remaining), packet(17)]
        probe_prefix = [receipt_ap, packet(42, "b", profile[7]), packet(23, "i", 0)]
        during_full_ap = wire_since(page, full_at)
        assert during_full_ap == {"sent": probe_commands, "replies": probe_prefix}, during_full_ap
        expect(panel).to_have_attribute("data-use-state", "using")
        expect(energy).to_have_text("5/5")
        expect(count).to_have_text("1")
        expect(use).to_be_disabled()
        expect(alert).to_have_count(0)
        capture(stage, args.screens, "60-native-darkroom-item-full-ap-pending.png", animations="allow")
        deliver_reply(page)
        expect(panel).to_have_attribute("data-use-state", "idle", timeout=TIMEOUT)
        expect(panel).to_have_attribute("data-state", "open")
        expect(energy).to_have_text("5/5")
        expect(row).to_have_attribute("data-inventory-id", str(remaining))
        expect(row).to_have_attribute("aria-pressed", "true")
        expect(row).to_have_attribute("data-count", "1")
        expect(count).to_have_text("1")
        expect(alert).to_have_count(0)
        assert page.evaluate(f"{TRACE}.fullApFeedback") == []
        full_ap_trace = wire_since(page, full_at)
        assert full_ap_trace == {"sent": probe_commands, "replies": probe_prefix + [packet(24, "i", 1)]}, full_ap_trace
        page.evaluate(f"() => {{ {TRACE}.itemEnergy = false; {TRACE}.fullApProbe = false; }}")
        unchanged_scene()
        assert read() == after and avatar(args.database, player_id) == [profile[:5] + (5,) + profile[6:]]
        assert query(args.database, "SELECT state, use_at IS NOT NULL FROM item_inventories WHERE id = ?", remaining) == [(0, 1)]
        page.mouse.move(frame["x"] + 540, frame["y"] + 508)
        expect(use).to_be_enabled(timeout=TIMEOUT)
        capture(stage, args.screens, "61-native-darkroom-item-full-ap.png", animations="allow")
    else:
        assert wire_since(page, use_trace) == settled

    closed_at = wire(page)
    close.click()
    expect(shell).to_have_count(0)
    expect(launcher).to_be_focused()
    expect(launcher).to_have_attribute("aria-expanded", "false")
    unchanged_scene()
    capture(stage, args.screens, "53-native-darkroom-item-closed.png", animations="allow")
    close_hall(stage, "darkroom", darkroom)
    assert wire_since(page, closed_at) == {"sent": [], "replies": []} and read() == after
    evidence = {"held": held, "settled": settled, "consumed": physical, "remaining": remaining, "unchangedTickets": tickets}
    if full_ap_trace is not None:
        evidence["fullApAttempt"] = full_ap_trace
    return evidence


def check_darkroom_item_full_ap(page, stage, args, read):
    return check_darkroom_item(page, stage, args, read, full_ap=True)


def check_hall_record_friend(page, stage, args, read, hall, view, unchanged_scene, underlying):
    ((player_id, _),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    avatar_id = profile[0]
    ((server, capacity),) = query(args.database, "SELECT server_type, friend_max FROM avatars WHERE id = ?", avatar_id)
    records = lobby_record_states(args.database, avatar_id)
    bootstrap = read_record_bootstrap(page)
    links = stored_friend_links(args.database, player_id, server)
    inventory = read()
    assert not links, links
    assert records[2] == bootstrap[2]["state"] == 0 and bootstrap[2]["progress"] == "1", bootstrap[2]

    record_open = view.locator(f"#lobby-{hall}-record-open")
    friend_open = view.locator(f"#lobby-{hall}-friend-open")
    record = stage.locator("#lobby-record-shell[open] #lobby-record")
    friend = stage.locator("#lobby-friend-shell[open] #lobby-friend")
    assert stage_box(stage, record_open) == [712, 480, 48, 32]
    assert stage_box(stage, friend_open) == [712, 528, 48, 32]
    checkpoint = wire(page)
    achievement_trace = read_lobby_achievement_trace(page)
    friend_trace = page.evaluate("window.qaQuestWire.friends")
    friend_writes = page.evaluate("window.qaQuestWire.lobby.friendWrites.sent")

    def unchanged_drawers():
        unchanged_scene()
        assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == inventory

    def check_modal_input(panel, other_trigger, other_panel):
        for control in (other_trigger, *underlying):
            box = control.bounding_box()
            assert box
            clearance = 24 if control is other_trigger else 6
            page.mouse.click(box["x"] + clearance, box["y"] + box["height"] / 2)
            expect(panel).to_have_attribute("data-state", "open")
            expect(other_panel).to_have_count(0)
        unchanged_drawers()

    record_open.click()
    expect(record).to_have_attribute("data-state", "open", timeout=TIMEOUT)
    expect(record).to_have_attribute("data-status", "ready")
    expect(record).to_have_attribute("data-tab", "active")
    expect(record).to_have_attribute("data-category", "all")
    expect(record.locator("#lobby-record-close")).to_be_focused()
    assert stage_box(stage, record) == [52, 100, 648, 520]
    category = record.locator("#lobby-record-category")
    category.press("Enter")
    menu = record.locator("#lobby-record-category-menu")
    expect(menu).to_be_visible()
    assert menu.get_by_role("option").all_text_contents() == ["ALL", "Avatar", "Duel", "Quest", "Event", "Friend"]
    category.press("Escape")
    expect(menu).to_be_hidden()
    expect(category).to_be_focused()
    choose_record_category(record, "avatar")
    row = record.locator('#lobby-record-rows [data-achievement-id="2"]')
    expect(row).to_have_attribute("data-progress", bootstrap[2]["progress"])
    row.press("Enter")
    detail = record.locator('#lobby-record-detail[data-achievement-id="2"]')
    expect(detail.locator("#lobby-record-detail-title")).to_have_text("虛擬人物Lv到達3")
    expect(detail.locator("#lobby-record-detail-conditions")).to_contain_text(re.compile(r"1\s*/\s*3"))
    capture(stage, args.screens, f"native-{hall}-record-avatar-detail.png", animations="allow")
    check_modal_input(record, friend_open, friend)
    page.keyboard.press("Escape")
    expect(record).to_have_count(0)
    expect(record_open).to_be_focused(timeout=TIMEOUT)
    unchanged_drawers()
    record_close = read_lobby_achievement_trace(page)["sent"][len(achievement_trace["sent"]):]
    assert all(row[0] == 3 for row in record_close), record_close
    assert page.evaluate("window.qaQuestWire.friends") == friend_trace

    friend_open.press("Enter")
    expect(friend).to_have_attribute("data-state", "open", timeout=TIMEOUT)
    expect(friend).to_have_attribute("data-status", "ready")
    expect(friend).to_have_attribute("data-tab", "friend")
    expect(friend.locator("#lobby-friend-close")).to_be_focused()
    assert stage_box(stage, friend) == [125, 150, 528, 408]
    expect(friend.locator("#lobby-friend-count")).to_have_text(f"Friend 0/{capacity}")
    expect(friend.locator("#lobby-friend-page")).to_have_text("1/1")
    rows = friend.locator("#lobby-friend-rows [data-player-id]")
    expect(rows).to_have_count(0)
    capture(stage, args.screens, f"native-{hall}-friend-empty.png", animations="allow")
    check_modal_input(friend, record_open, record)
    miss = "零結果"
    assert query(args.database, "SELECT COUNT(*) FROM avatars WHERE server_type = ? AND substr(name, 1, 3) = ?",
                 server, miss) == [(0,)]
    friend.locator("#lobby-friend-tab-search").click()
    expect(friend).to_have_attribute("data-tab", "search")
    field = friend.locator("#lobby-friend-search-input")
    field.fill(miss)
    field.press("Enter")
    expect(friend).to_have_attribute("data-search-state", "idle", timeout=TIMEOUT)
    expect(field).to_have_value(miss)
    expect(rows).to_have_count(0)
    evidence = page.evaluate("window.qaQuestWire.friends")
    evidence = {key: evidence[key][len(friend_trace[key]):] for key in ("sent", "replies")}
    assert evidence["sent"][0] == [8, 17, 1, 0, 10] and evidence["sent"][-1] == [15, 16, 9], evidence
    assert all(row == [8, 17, 1, 0, 10] for row in evidence["sent"][:-1]), evidence
    list_replies = [row for row in evidence["replies"] if row[0] == 12]
    assert list_replies and all(row[2:] == [1, 0, 0, 0, 0, []] for row in list_replies), evidence
    assert [row[2] for row in evidence["replies"] if row[0] == 26] == [[]], evidence
    capture(stage, args.screens, f"native-{hall}-friend-empty-search.png", animations="allow")
    friend.locator("#lobby-friend-close").click()
    expect(friend).to_have_count(0)
    expect(friend_open).to_be_focused(timeout=TIMEOUT)
    sent_before = len(achievement_trace["sent"])
    page.wait_for_function("offset => window.qaQuestWire.lobby.achievement.sent.slice(offset).some(row => row[0] === 35)",
                           arg=sent_before, timeout=TIMEOUT)
    achievement = [row for row in read_lobby_achievement_trace(page)["sent"][sent_before:] if row[0] != 3]
    assert [row[:4] for row in achievement] == [[35, 6, 1, hall]], achievement
    assert page.evaluate("window.qaQuestWire.lobby.friendWrites.sent") == friend_writes
    assert stored_friend_links(args.database, player_id, server) == links
    assert lobby_record_states(args.database, avatar_id) == records
    unchanged_drawers()
    return {"record": {"id": 2, **bootstrap[2]}, "friendReads": evidence, "friendClose": achievement}


def check_darkroom_record_friend(page, stage, args, read):
    ((player_id, _),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    inventory = read()
    tickets = active_ticket_ids(inventory)
    assert profile[5:7] == (4, 5) and len(tickets) == 1
    darkroom = open_hall(stage, "darkroom", "#lobby-darkroom")
    music(page, "darkroom", "bgm012.mp3")
    audio = stage.locator('audio[data-bgm-scene="darkroom"]')
    original_audio = audio.element_handle()
    clock = audio.evaluate("audio => audio.currentTime")

    def unchanged_scene():
        expect(stage).to_have_attribute("data-screen", "darkroom")
        expect(darkroom).to_have_attribute("data-draw-state", "idle")
        expect(darkroom.locator("#lobby-darkroom-energy")).to_have_text("4/5")
        expect(darkroom.locator("#lobby-darkroom-ticket-count")).to_have_text("1")
        assert audio.evaluate("(audio, original) => audio === original && !audio.paused", original_audio)

    underlying = (darkroom.locator("#lobby-darkroom-bronze"), darkroom.locator("#lobby-darkroom-back"))
    evidence = check_hall_record_friend(page, stage, args, read, "darkroom", darkroom, unchanged_scene, underlying)
    assert audio.evaluate("(audio, clock) => audio.currentTime > clock", clock)
    close_hall(stage, "darkroom", darkroom)
    assert read() == inventory
    return {**evidence, "ap": list(profile[5:7]), "ticketIds": tickets}


def use_shop_potion(page, stage, args, read, panel, unchanged_shop, screenshot):
    ((player_id, _),) = player(args.database, args.user)
    before = read()
    first, remaining = [inventory for inventory, item, state in before["items"] if item == 3 and state == 0]
    assert avatar(args.database, player_id)[0][5:7] == (4, 5)
    potion = panel.locator('#lobby-item-rows button[data-item-id="3"]')
    count = panel.locator("#lobby-item-count")
    use = panel.locator("#lobby-item-use")
    at = wire(page)
    page.evaluate(f"{TRACE}.itemEnergy = true")
    hold_reply(page, 18, 17, 10)
    use.click()
    await_held_reply(page)
    command = packet(18, "i", first)
    energy = packet(17, "ii", 5, 0)
    expect(panel).to_have_attribute("data-use-state", "using")
    expect(use).to_be_disabled()
    assert wire_since(page, at) == {"sent": [command], "replies": []}
    deliver_reply(page, (18, 28, 6))
    await_held_reply(page)
    expect(stage.locator("#login-alert[open]")).to_have_count(0)
    expect(panel).to_have_attribute("data-use-state", "using")
    expect(count).to_have_text("2")
    expect(potion).to_have_attribute("data-inventory-id", str(first))
    expect(use).to_be_disabled()
    assert wire_since(page, at) == {"sent": [command], "replies": [energy]}
    assert avatar(args.database, player_id)[0][5:7] == (5, 5)
    unchanged_shop()
    capture(stage, args.screens, f"{screenshot}-ap-before-receipt.png", animations="allow")
    deliver_reply(page)
    expect(panel).to_have_attribute("data-use-state", "idle", timeout=TIMEOUT)
    expect(potion).to_have_attribute("data-inventory-id", str(remaining))
    expect(potion).to_have_attribute("aria-pressed", "true")
    expect(count).to_have_text("1")
    expect(panel).to_have_attribute("data-state", "open")
    check_alert(stage, "lobby-shop-item-used", "訊息", "使用了魔女秘藥", args.screens, f"{screenshot}-used.png")
    expect(potion).to_be_focused(timeout=TIMEOUT)
    unchanged_shop()
    settled = wire_since(page, at)
    assert settled == {"sent": [command], "replies": [energy, packet(28, "i", first)]}, settled
    items = [(inventory, item, 2 if inventory == first else state) for inventory, item, state in before["items"]]
    after = dict(before, items=items)
    assert read() == after
    page.evaluate(f"{TRACE}.itemEnergy = false")
    return settled, after


def check_shop_drawers(page, stage, args, read):
    ((player_id, _),) = player(args.database, args.user)
    before = read()
    first, _ = [inventory for inventory, item, state in before["items"] if item == 3 and state == 0]
    assert before["currency"] == [(6000, 1)] and len(active_ticket_ids(before)) == 1
    assert avatar(args.database, player_id)[0][5:7] == (4, 5)
    shop = open_hall(stage, "shop", "#lobby-shop")
    music(page, "lobby", "ulbgm02.mp3")
    audio = stage.locator('audio[data-bgm-scene="lobby"]')
    original_audio = audio.element_handle()
    clock = audio.evaluate("audio => audio.currentTime")
    shirt = shop.locator("#lobby-shop-product-1-69")
    shop.locator("#lobby-shop-tab-clothes").click()
    shirt.click()
    portrait = shop.locator("#lobby-shop-avatar")
    pixels = settled_portrait_sha(portrait)
    appearance = portrait.get_attribute("data-avatar-parts")
    assert appearance and "42" in appearance.split(","), appearance

    def unchanged_shop():
        expect(stage).to_have_attribute("data-screen", "shop")
        expect(shirt).to_have_attribute("aria-pressed", "true")
        expect(shop.locator("#lobby-shop-details")).to_have_attribute("data-product", "1-69")
        expect(shop.locator("#lobby-shop-product-name")).to_have_text("娃娃的襯衫(黑)")
        expect(shop.locator("#lobby-shop-product-owned")).to_have_text("0")
        expect(shop.locator("#lobby-shop-before-gems")).to_have_text("6000")
        expect(shop.locator("#lobby-shop-after-gems")).to_have_text("1000")
        expect(portrait).to_have_attribute("data-avatar-parts", appearance)
        assert portrait_sha(portrait) == pixels
        assert audio.evaluate("(audio, original) => audio === original && !audio.paused", original_audio)

    quote_at = wire(page)
    buy = shop.locator("#lobby-shop-purchase")
    quote = shop.locator('#lobby-shop-buy-confirm[data-mode="single"]')
    record = stage.locator("#lobby-record-shell[open] #lobby-record")
    buy.click()
    expect(quote).to_be_visible()
    shop.locator("#lobby-shop-record-open").click()
    expect(record).to_have_attribute("data-state", "open", timeout=TIMEOUT)
    expect(record).to_have_attribute("data-status", "ready")
    expect(quote).to_be_visible()
    expect(shop).to_have_attribute("data-purchase-state", "confirming")
    unchanged_shop()
    capture(stage, args.screens, "native-shop-record-above-clothes-quote.png", animations="allow")
    record.locator("#lobby-record-close").click()
    expect(record).to_have_count(0)
    expect(quote).to_be_visible()
    expect(quote.locator("#lobby-shop-buy-message")).to_have_text("確定要購買這個道具？")
    no = quote.locator("#lobby-shop-buy-no")
    expect(no).to_be_focused(timeout=TIMEOUT)
    unchanged_shop()
    no.click()
    expect(quote).to_be_hidden()
    expect(buy).to_be_focused()
    assert wire_since(page, quote_at) == {"sent": [], "replies": []} and read() == before

    underlying_controls = (shirt, shop.locator("#lobby-shop-back"))
    evidence = check_hall_record_friend(page, stage, args, read, "shop", shop, unchanged_shop, underlying_controls)
    launch = shop.locator("#lobby-shop-item-open")
    panel = stage.locator("#lobby-item-shell[open] #lobby-item")
    close = panel.locator("#lobby-item-close")
    potion = panel.locator('#lobby-item-rows button[data-item-id="3"]')
    count = panel.locator("#lobby-item-count")
    assert stage_box(stage, launch) == [712, 576, 48, 32]
    checkpoint = wire(page)
    launch.click()
    expect(panel).to_have_attribute("data-state", "open", timeout=TIMEOUT)
    expect(panel).to_have_attribute("data-status", "ready")
    expect(close).to_be_focused()
    assert stage_box(stage, panel) == [498, 107, 208, 360]
    for underlying in (*underlying_controls, shop.locator("#lobby-shop-friend-open")):
        box = underlying.bounding_box()
        assert box
        page.mouse.click(box["x"] + 6, box["y"] + box["height"] / 2)
        expect(panel).to_have_attribute("data-state", "open")
        expect(stage.locator("#lobby-friend-shell[open]")).to_have_count(0)
    potion.click()
    expect(potion).to_have_attribute("data-inventory-id", str(first))
    expect(potion).to_have_attribute("aria-pressed", "true")
    expect(panel.locator("#lobby-item-name")).to_have_text("魔女秘藥")
    expect(count).to_have_text("2")
    unchanged_shop()
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before
    capture(stage, args.screens, "native-shop-item-selected.png", animations="allow")

    settled, after = use_shop_potion(page, stage, args, read, panel, unchanged_shop, "native-shop-item")
    close.click()
    expect(panel).to_have_count(0)
    expect(launch).to_be_focused(timeout=TIMEOUT)
    unchanged_shop()
    assert audio.evaluate("(audio, clock) => audio.currentTime > clock", clock)
    close_hall(stage, "shop", shop)
    assert wire_since(page, checkpoint) == settled and read() == after
    return {**evidence, "itemUse": settled, "appearance": appearance, "gems": 6000}


def check_darkroom_ap(page, stage, args, read, *, full):
    ((player_id, _),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    energy = 5 if full else 4
    kind = "full" if full else "minutes"
    assert profile[5:7] == (energy, 5), profile
    before = read()
    (ticket,) = active_ticket_ids(before)
    darkroom = open_hall(stage, "darkroom", "#lobby-darkroom")
    music(page, "darkroom", "bgm012.mp3")
    audio = stage.locator('audio[data-bgm-scene="darkroom"]')
    original_audio = audio.element_handle()
    gauge = darkroom.locator("#lobby-darkroom-ap-gauge")
    tip = darkroom.locator("#lobby-darkroom-ap-tooltip")
    launcher = darkroom.locator("#lobby-darkroom-item-open")
    panel = darkroom.locator("#lobby-item-shell[open] #lobby-item")
    bounds = stage.bounding_box()
    assert bounds and stage_box(stage, gauge) == [659, 615, 90, 65]
    expect(gauge).to_have_attribute("aria-describedby", "lobby-darkroom-ap-tooltip")
    expect(darkroom.locator("#lobby-darkroom-energy")).to_have_text(f"{energy}/5")
    expect(darkroom.locator("#lobby-darkroom-ticket-count")).to_have_text("1")
    if not args.reduced_motion:
        assert "0.2s" in tip.evaluate("node => getComputedStyle(node).transitionDuration.split(', ')")
    trace = read_lobby_achievement_trace(page)["sent"]
    expect(tip).to_have_attribute("data-visible", "false")
    page.mouse.move(bounds["x"] + 705, bounds["y"] + 646)
    check_ap_tooltip(stage, tip, kind)
    caption = tip.inner_text()
    capture(stage, args.screens, f"native-darkroom-ap-{kind}.png", animations="allow")
    page.mouse.move(bounds["x"] + 640, bounds["y"] + 645)
    expect(tip).to_have_attribute("data-visible", "false")
    expect(tip).to_have_css("opacity", "0")

    if not full:
        page.keyboard.press("Tab")
        gauge.focus()
        check_ap_tooltip(stage, tip, kind)
        gauge.press("Tab")
        expect(tip).to_have_attribute("data-visible", "false")
        page.mouse.move(bounds["x"] + 705, bounds["y"] + 646)
        check_ap_tooltip(stage, tip, kind)
        launcher.press("Enter")
        expect(panel).to_have_attribute("data-state", "open", timeout=TIMEOUT)
        expect(tip).to_have_attribute("data-visible", "false")
        page.mouse.move(bounds["x"] + 640, bounds["y"] + 645)
        page.mouse.move(bounds["x"] + 705, bounds["y"] + 646)
        expect(tip).to_have_attribute("data-visible", "false")
        capture(stage, args.screens, "native-darkroom-ap-hidden-while-item-open.png", animations="allow")
        page.keyboard.press("Escape")
        expect(panel).to_have_count(0)
        expect(launcher).to_be_focused(timeout=TIMEOUT)
        expect(tip).to_have_attribute("data-visible", "false")
        page.mouse.move(bounds["x"] + 640, bounds["y"] + 645)
        page.mouse.move(bounds["x"] + 705, bounds["y"] + 646)
        check_ap_tooltip(stage, tip, kind)

    assert audio.evaluate("(audio, original) => audio === original && !audio.paused", original_audio)
    assert all(row[0] == 3 for row in read_lobby_achievement_trace(page)["sent"][len(trace):])
    assert read() == before and avatar(args.database, player_id) == [profile]
    close_hall(stage, "darkroom", darkroom)
    return {"kind": kind, "caption": caption, "ap": [energy, 5], "ticketId": ticket}


def check_shop_drawers_darkroom_ap(page, stage, args, read):
    partial = check_darkroom_ap(page, stage, args, read, full=False)
    shop = check_shop_drawers(page, stage, args, read)
    full = check_darkroom_ap(page, stage, args, read, full=True)
    return {"shop": shop, "partial": partial, "full": full}


def check_shop_quote_drawers(page, stage, args, read):
    before = read()
    first, _ = [inventory for inventory, item, state in before["items"] if item == 3 and state == 0]
    shop = open_hall(stage, "shop", "#lobby-shop")
    music(page, "lobby", "ulbgm02.mp3")
    audio = stage.locator('audio[data-bgm-scene="lobby"]')
    original_audio = audio.element_handle()
    portrait = shop.locator("#lobby-shop-avatar")
    original_pixels = settled_portrait_sha(portrait)
    original_parts = portrait.get_attribute("data-avatar-parts")
    shop.locator("#lobby-shop-tab-clothes").click()
    shirt = shop.locator("#lobby-shop-product-1-69")
    shirt.click()
    buy = shop.locator("#lobby-shop-purchase")
    buy.click()
    quote = shop.locator('#lobby-shop-buy-confirm[data-mode="single"]')
    expect(quote).to_be_visible()
    original_quote = quote.element_handle()
    yes = quote.locator("#lobby-shop-buy-yes")
    no = quote.locator("#lobby-shop-buy-no")
    checkpoint = wire(page)
    achievement = read_lobby_achievement_trace(page)["sent"]
    data = page.evaluate("window.qaQuestWire.friends")

    def unchanged_quote():
        expect(stage).to_have_attribute("data-screen", "shop")
        expect(shop).to_have_attribute("data-purchase-state", "confirming")
        expect(quote).to_be_visible()
        expect(quote.locator("#lobby-shop-buy-message")).to_have_text("確定要購買這個道具？")
        assert quote.evaluate("(node, original) => node === original", original_quote)
        expect(shirt).to_have_attribute("aria-pressed", "true")
        expect(shop.locator("#lobby-shop-details")).to_have_attribute("data-product", "1-69")
        expect(shop.locator("#lobby-shop-product-owned")).to_have_text("0")
        expect(shop.locator("#lobby-shop-before-gems")).to_have_text("6000")
        expect(shop.locator("#lobby-shop-after-gems")).to_have_text("1000")
        expect(portrait).to_have_attribute("data-avatar-parts", original_parts)
        assert portrait_sha(portrait) == original_pixels
        assert audio.evaluate("(node, original) => node === original && !node.paused", original_audio)

    def untouched_quote():
        unchanged_quote()
        assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before

    friend = stage.locator("#lobby-friend-shell[open] #lobby-friend")
    shop.locator("#lobby-shop-friend-open").click()
    expect(friend).to_have_attribute("data-state", "open", timeout=TIMEOUT)
    expect(friend).to_have_attribute("data-status", "ready")
    expect(friend).to_have_attribute("data-tab", "friend")
    expect(friend.locator("#lobby-friend-close")).to_be_focused()
    expect(friend.locator("#lobby-friend-rows [data-player-id]")).to_have_count(0)
    untouched_quote()
    capture(stage, args.screens, "native-shop-friend-above-clothes-quote.png", animations="allow")
    page.keyboard.press("Escape")
    expect(friend).to_have_count(0)
    expect(no).to_be_focused(timeout=TIMEOUT)
    untouched_quote()
    after_data = page.evaluate("window.qaQuestWire.friends")
    data = {field: after_data[field][len(data[field]):] for field in ("sent", "replies")}
    assert data["sent"] == [[8, 17, 1, 0, 10]], data
    assert [(row[0], row[2:]) for row in data["replies"]] == [(12, [1, 0, 0, 0, 0, []])], data
    writes = [row for row in read_lobby_achievement_trace(page)["sent"][len(achievement):] if row[0] != 3]
    assert [row[:4] for row in writes] == [[35, 6, 1, "shop"]], writes

    item = stage.locator("#lobby-item-shell[open] #lobby-item")
    shop.locator("#lobby-shop-item-open").click()
    expect(item).to_have_attribute("data-state", "open", timeout=TIMEOUT)
    expect(item).to_have_attribute("data-status", "ready")
    close = item.locator("#lobby-item-close")
    expect(close).to_be_focused()
    potion = item.locator('#lobby-item-rows button[data-item-id="3"]')
    potion.click()
    expect(potion).to_have_attribute("data-inventory-id", str(first))
    expect(potion).to_have_attribute("aria-pressed", "true")
    expect(item.locator("#lobby-item-count")).to_have_text("2")
    for control in (yes, no):
        box = control.bounding_box()
        assert box
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        expect(item).to_have_attribute("data-state", "open")
        untouched_quote()
    capture(stage, args.screens, "native-shop-item-above-clothes-quote.png", animations="allow")
    use, after = use_shop_potion(page, stage, args, read, item, unchanged_quote, "native-shop-quote-item")
    close.click()
    expect(item).to_have_count(0)
    expect(no).to_be_focused(timeout=TIMEOUT)
    unchanged_quote()
    no.click()
    expect(quote).to_be_hidden()
    expect(buy).to_be_focused()
    expect(shop).to_have_attribute("data-purchase-state", "idle")
    assert read() == after and wire_since(page, checkpoint) == use
    close_hall(stage, "shop", shop)
    return {"friendReads": data, "friendClose": writes, "itemUse": use, "appearance": original_parts}


def check_shop_quantity_drawers(page, stage, args, read):
    before = read()
    panels = ("record", "friend", "item")

    def open_drawer(shop, name):
        trigger = shop.locator(f"#lobby-shop-{name}-open")
        trigger.click()
        panel = stage.locator(f"#lobby-{name}-shell[open] #lobby-{name}")
        expect(panel).to_have_attribute("data-state", "open", timeout=TIMEOUT)
        expect(panel).to_have_attribute("data-status", "ready")
        return trigger, panel

    def close_drawer(panel, name, target):
        panel.locator(f"#lobby-{name}-close").click()
        expect(panel).to_have_count(0)
        expect(target).to_be_focused(timeout=TIMEOUT)

    shop = open_hall(stage, "shop", "#lobby-shop")
    for name in panels:
        trigger, panel = open_drawer(shop, name)
        close_drawer(panel, name, trigger)
    close_hall(stage, "shop", shop)
    assert read() == before

    shop = open_hall(stage, "shop", "#lobby-shop")
    checkpoint = wire(page)
    shop.locator("#lobby-shop-product-0-1").click()
    buy = shop.locator("#lobby-shop-purchase")
    buy.click()
    quote = shop.locator('#lobby-shop-buy-confirm[data-mode="quantity"]')
    expect(quote).to_be_visible()
    original_quote = quote.element_handle()
    amount = quote.locator("#lobby-shop-buy-quantity")
    no = quote.locator("#lobby-shop-buy-no")
    amount.select_option("2")
    no.press("Tab")
    expect(shop.locator("#lobby-shop-record-open")).to_be_focused()

    def unchanged_quote():
        expect(stage).to_have_attribute("data-screen", "shop")
        expect(shop).to_have_attribute("data-purchase-state", "confirming")
        expect(quote).to_be_visible()
        expect(amount).to_have_value("2")
        expect(quote.locator("#lobby-shop-buy-gems-before")).to_have_text("6000")
        expect(quote.locator("#lobby-shop-buy-gems-after")).to_have_text("5000")
        assert quote.evaluate("(node, original) => node === original", original_quote)

    for name in panels:
        _, panel = open_drawer(shop, name)
        unchanged_quote()
        capture(stage, args.screens, f"native-shop-{name}-above-quantity-quote.png", animations="allow")
        if name == "item":
            for control in (quote.locator("#lobby-shop-buy-yes"), no):
                box = control.bounding_box()
                assert box
                page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
                unchanged_quote()
            assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before
            panel.locator('#lobby-item-rows button[data-item-id="3"]').click()
            use, after = use_shop_potion(page, stage, args, read, panel, unchanged_quote, "native-shop-quantity-item")
        close_drawer(panel, name, no)
        unchanged_quote()
    capture(stage, args.screens, "native-shop-quantity-quote-restored.png", animations="allow")
    no.click()
    expect(quote).to_be_hidden()
    expect(buy).to_be_focused(timeout=TIMEOUT)
    close_hall(stage, "shop", shop)
    assert read() == after and wire_since(page, checkpoint) == use
    return {"panels": panels, "quantity": 2, "purchaseWrites": 0, "itemUse": use}


def check_shop_pending_drawers(page, stage, args, read):
    page.set_viewport_size({"width": 1111, "height": 821})
    before = read()
    assert all(part_id != 69 for _, part_id, _ in before["parts"])
    panels = (("record", 496), ("friend", 544), ("item", 592))
    stage_bounds = stage.bounding_box()
    assert stage_bounds and stage_bounds["x"] == 165.5 and stage_bounds["y"] == 70.5, stage_bounds
    assert page.evaluate("devicePixelRatio") == 1.25
    shop = stage.locator("#lobby-shop")

    def open_drawer(name, y):
        trigger = shop.locator(f"#lobby-shop-{name}-open")
        expect(trigger).to_be_enabled()
        page.mouse.click(stage_bounds["x"] + 736, stage_bounds["y"] + y)
        drawer = stage.locator(f"#lobby-{name}-shell[open] #lobby-{name}")
        expect(drawer).to_have_attribute("data-state", "open", timeout=TIMEOUT)
        expect(drawer).to_have_attribute("data-status", "ready", timeout=TIMEOUT)
        return trigger, drawer

    def close_drawer(name, drawer, trigger):
        drawer.locator(f"#lobby-{name}-close").click()
        expect(drawer).to_have_count(0)
        expect(trigger).to_be_focused()

    paths = ("**/item-inventory-art/index.json", "**/lobby-shop-art/catalog.json")
    held = []
    for path in paths:
        page.route(path, lambda route: held.append(route))
    checkpoint = wire(page)
    try:
        stage.locator("#lobby-shop-open").click()
        screen(stage, "shop")
        expect(stage).not_to_have_attribute("data-lobby-transition", re.compile(".+"), timeout=TIMEOUT)
        expect(shop).to_have_attribute("data-state", "loading")
        expect(shop.locator("#lobby-shop-backdrop img")).to_be_visible()
        expect(shop.locator('#lobby-shop-chrome img[src$="/header.png"]')).to_be_visible()
        expect(shop.locator("#lobby-shop-product-0-1")).to_have_count(0)
        for name, y in panels:
            trigger, drawer = open_drawer(name, y)
            close_drawer(name, drawer, trigger)
        expect(shop).to_have_attribute("data-state", "loading")
        assert len(held) == len(paths), [route.request.url for route in held]
    finally:
        for route in held:
            route.continue_()
        for path in paths:
            page.unroute(path)
    expect(shop).to_have_attribute("data-state", "ready", timeout=TIMEOUT)
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before

    shop.locator("#lobby-shop-tab-clothes").click()
    shop.locator("#lobby-shop-product-1-69").click()
    shop.locator("#lobby-shop-purchase").click()
    quote = shop.locator('#lobby-shop-buy-confirm[data-mode="single"]')
    expect(quote).to_be_visible()
    canvas = quote.locator(":scope > .stage-panel-skin")
    expect(canvas).to_have_attribute("width", "312", timeout=TIMEOUT)
    expect(canvas).to_have_attribute("height", "187", timeout=TIMEOUT)
    capture(stage, args.screens, "native-shop-pending-compact-confirm.png", animations="allow")
    bought_at = wire(page)
    page.evaluate(f"{TRACE}.partGrant = true")
    hold_reply(page, 23, 25, 6)
    quote.locator("#lobby-shop-buy-yes").click()
    await_held_reply(page)
    expect(quote).to_be_hidden()
    expect(shop).to_have_attribute("data-purchase-state", "pending")
    expect(shop.locator("#lobby-shop-back")).to_be_disabled()
    expect(shop.locator("#lobby-shop-before-gems")).to_have_text("6000")
    expect(shop.locator("#lobby-shop-product-owned")).to_have_text("1")
    bought = read()
    (grant,) = [row for row in bought["parts"] if row not in before["parts"]]
    assert grant[1:] == (69, 0), grant
    assert bought == dict(before, parts=before["parts"] + [grant], currency=[(1000, 1)]), bought
    purchase = [packet(19, "i", 0), packet(23, "ii", 0, 69)]
    posted = [[32, None], packet(44, "ii", grant[0], 69), packet(29, "I", 0)]
    for name, y in panels:
        trigger, drawer = open_drawer(name, y)
        capture(stage, args.screens, f"native-shop-pending-{name}.png", animations="allow")
        if name != "item":
            close_drawer(name, drawer, trigger)
    potion = drawer.locator('#lobby-item-rows button[data-item-id="3"]')
    potion.click()
    use = drawer.locator("#lobby-item-use")
    expect(use).to_be_disabled()
    box = use.bounding_box()
    assert box
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    assert wire_since(page, bought_at) == {"sent": purchase, "replies": posted}
    potion.focus()
    deliver_reply(page)
    expect(shop).to_have_attribute("data-purchase-state", "idle", timeout=TIMEOUT)
    check_alert(stage, "lobby-shop-purchase-success", "訊息", "獲得了娃娃的襯衫(黑)", args.screens,
                "native-shop-pending-purchase-settled.png")
    expect(potion).to_be_focused()
    expect(use).to_be_enabled()
    close_drawer("item", drawer, trigger)
    expect(shop.locator("#lobby-shop-before-gems")).to_have_text("1000")
    expect(shop.locator("#lobby-shop-product-owned")).to_have_text("1")
    close_hall(stage, "shop", shop)
    trace = wire_since(page, bought_at)
    assert trace == {"sent": purchase, "replies": posted + [packet(25, "i", 1000)]} and read() == bought
    return {"metadataHeld": paths, "drawers": [name for name, _ in panels], "purchase": trace,
            "part": grant, "closingBalance": 1000}


def check_darkroom_ap_expiry(page, stage, args, read):
    server = args.database.parent.parent
    if args.database != server / "data/game_dev2.db" or not (server / ".legacy-server-staging").is_file():
        raise ValueError("AP expiry requires a disposable Ruby stage created by run.py")
    ((player_id, _),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    assert profile[5:7] == (4, 5)
    ((interval,),) = query(args.database, "SELECT recovery_interval FROM avatars WHERE id = ?", profile[0])
    assert interval > 60
    inventory = read()
    (ticket,) = active_ticket_ids(inventory)
    page.evaluate(f"{TRACE}.apRecovery = {TRACE}.itemEnergy = true")
    page.wait_for_function("() => !window.qaLastLobbyRefresh || performance.now() - window.qaLastLobbyRefresh >= 2000",
                           timeout=TIMEOUT)
    rebase = 14
    set_ap_fixture_timer(server, args.user, rebase, authenticated=True)
    entry = wire(page)
    darkroom = open_hall(stage, "darkroom", "#lobby-darkroom")
    music(page, "darkroom", "bgm012.mp3")
    page.wait_for_function(f"offset => {TRACE}.replies.slice(offset).some(row => row[0] === 17)",
                           arg=len(entry["replies"]), timeout=TIMEOUT)
    entry_wire = wire_since(page, entry)
    countdowns = [struct.unpack("!Hii", bytes.fromhex(body)) for opcode, body in entry_wire["replies"] if opcode == 17]
    assert [row for row in entry_wire["sent"] if row[0] == 17] == [packet(17)]
    assert 1 <= len(countdowns) <= 2 and all(opcode == 17 and ap == 4 and 1 <= remaining <= rebase
                                              for opcode, ap, remaining in countdowns), entry_wire

    audio = stage.locator('audio[data-bgm-scene="darkroom"]')
    original_audio = audio.element_handle()
    portrait = darkroom.locator("#lobby-darkroom-avatar")
    picture = settled_portrait_sha(portrait)
    expected_avatar = profile[:5] + (5,) + profile[6:]
    tip = darkroom.locator("#lobby-darkroom-ap-tooltip")
    energy = darkroom.locator("#lobby-darkroom-energy")
    stock = darkroom.locator("#lobby-darkroom-ticket-count")
    bounds = stage.bounding_box()
    assert bounds
    expect(tip).to_have_attribute("data-visible", "false")
    due_at = wire(page)
    hold_reply(page, 17, 17, 10)
    page.mouse.move(bounds["x"] + 705, bounds["y"] + 646)
    check_ap_tooltip(stage, tip, "seconds")
    expect(energy).to_have_text("4/5")
    capture(stage, args.screens, "native-darkroom-ap-before-expiry.png", animations="allow")

    await_held_reply(page, timeout=TIMEOUT + 4000)
    try:
        page.wait_for_timeout(2200)
        held = wire_since(page, due_at)
        assert held == {"sent": [packet(17)], "replies": []}, held
        expect(energy).to_have_text("4/5")
        expect(stock).to_have_text("1")
        check_ap_tooltip(stage, tip, "minutes")
        expect(tip).to_have_text(f"到下一次回復還剩{interval // 60}分鐘{interval % 60}秒。")
        assert avatar(args.database, player_id) == [expected_avatar] and read() == inventory
        capture(stage, args.screens, "native-darkroom-ap-held-sc17.png", animations="allow")
    finally:
        deliver_reply(page)

    expect(energy).to_have_text("5/5", timeout=TIMEOUT)
    check_ap_tooltip(stage, tip, "full")
    expect(stock).to_have_text("1")
    assert audio.evaluate("(audio, original) => audio === original && !audio.paused", original_audio)
    assert portrait_sha(portrait) == picture
    assert avatar(args.database, player_id) == [expected_avatar] and read() == inventory
    settled = wire_since(page, due_at)
    assert settled["sent"] == [packet(17)] and 1 <= len(settled["replies"]) <= 3, settled
    assert all(row == packet(17, "ii", 5, 0) for row in settled["replies"]), settled
    capture(stage, args.screens, "native-darkroom-ap-recovered.png", animations="allow")
    page.evaluate(f"{TRACE}.apRecovery = {TRACE}.itemEnergy = false")
    close_hall(stage, "darkroom", darkroom)
    return {"entry": entry_wire, "held": held, "recovered": settled, "ticketId": ticket}


def check_darkroom_item_pending(page, stage, args, read):
    before = read()
    (ticket,) = active_ticket_ids(before)
    potions = [inventory for inventory, item, state in before["items"] if item == 3 and state == 0]
    assert len(potions) == 2
    darkroom = open_hall(stage, "darkroom", "#lobby-darkroom")
    music(page, "darkroom", "bgm012.mp3")
    audio = stage.locator('audio[data-bgm-scene="darkroom"]')
    original_audio = audio.element_handle()
    expect(darkroom.locator("#lobby-darkroom-energy")).to_have_text("4/5")
    gold = darkroom.locator("#lobby-darkroom-gold")
    launcher = darkroom.locator("#lobby-darkroom-item-open")
    panel = darkroom.locator("#lobby-item-shell[open] #lobby-item")
    row = panel.locator('#lobby-item-rows button[data-item-id="3"]')
    stock = darkroom.locator("#lobby-darkroom-ticket-count")
    checkpoint = wire(page)

    hold_reply(page, 30, 34, 6)
    gold.click()
    await_held_reply(page)
    expect(darkroom).to_have_attribute("data-draw-state", "awaiting-result")
    expect(launcher).to_be_enabled()
    expect(stock).to_have_text("1")
    launcher.click()
    expect(panel).to_have_attribute("data-state", "open", timeout=TIMEOUT)
    expect(panel.locator("#lobby-item-close")).to_be_focused()
    row.click()
    expect(row).to_be_focused()
    expect(row).to_have_attribute("data-inventory-id", str(potions[0]))
    expect(row).to_have_attribute("aria-pressed", "true")
    held = wire_since(page, checkpoint)
    assert held == {"sent": [packet(30, "b", 2)], "replies": []} and read() == before, held
    capture(stage, args.screens, "54-native-darkroom-item-gold-held.png", animations="allow")

    deliver_reply(page)
    alert = stage.locator('#login-alert[data-kind="lobby-darkroom-ticket-shortage"]')
    expect(alert.locator("#login-alert-ok")).to_be_focused(timeout=TIMEOUT)
    expect(panel).to_have_attribute("data-state", "open")
    check_alert(stage, "lobby-darkroom-ticket-shortage", "警告", "抽獎卷不足", args.screens,
                "55-native-darkroom-item-gold-rejected.png")
    expect(row).to_be_focused()
    expect(row).to_have_attribute("aria-pressed", "true")
    expect(darkroom).to_have_attribute("data-draw-state", "rejected")
    expect(stock).to_have_text("1")
    expect(panel.locator("#lobby-item-count")).to_have_text("2")
    assert audio.evaluate("(node, original) => node === original && !node.paused", original_audio)
    capture(stage, args.screens, "56-native-darkroom-item-gold-focus-restored.png", animations="allow")
    panel.locator("#lobby-item-close").click()
    expect(panel).to_have_count(0)
    expect(launcher).to_be_focused()
    close_hall(stage, "darkroom", darkroom)
    settled = wire_since(page, checkpoint)
    assert settled == {"sent": held["sent"], "replies": [packet(34, "i", 70)]} and read() == before, settled
    return {"held": held, "settled": settled, "unchangedTicket": ticket, "unchangedPotions": potions}


def drag(page, stage, card, x, y, *, moving=None):
    card.scroll_into_view_if_needed()
    source = card.bounding_box()
    origin = stage.bounding_box()
    assert source and origin
    page.mouse.move(source["x"] + source["width"] / 2, source["y"] + source["height"] / 2)
    page.mouse.down()
    page.mouse.move(origin["x"] + x, origin["y"] + y, steps=8)
    if moving:
        moving()
    page.mouse.up()


def interrupt_deck_drag(page, stage, deck, card, screens, *, grab=None, destination=(270, 520)):
    card.scroll_into_view_if_needed()
    source = card.bounding_box()
    origin = stage.bounding_box()
    assert source and origin
    point = (origin["x"] + destination[0], origin["y"] + destination[1])
    source_point = (origin["x"] + grab[0], origin["y"] + grab[1]) if grab else (
        source["x"] + source["width"] / 2, source["y"] + source["height"] / 2,
    )
    ghost = deck.locator(".lobby-deck-drag-ghost")
    before = wire(page)
    page.mouse.move(*source_point)
    page.mouse.down()
    try:
        page.mouse.move(*point, steps=8)
        expect(deck).to_have_attribute("data-edit-state", "dragging")
        expect(ghost).to_be_visible()
        expect(card).to_have_attribute("data-dragged", "true")
        page.evaluate("window.dispatchEvent(new Event('blur'))")
        expect(deck).to_have_attribute("data-edit-state", "idle")
        expect(ghost).to_have_count(0)
        expect(card).not_to_have_attribute("data-dragged", "true")
    finally:
        page.mouse.up()
    expect(deck).to_have_attribute("data-edit-state", "idle")
    assert wire_since(page, before) == {"sent": [], "replies": []}
    page.mouse.click(*source_point)
    expect(card).to_have_attribute("aria-pressed", "true")
    expect(deck.locator("#lobby-deck-slot-1")).to_have_attribute("data-drop-state", "available")
    capture(stage, screens, "native-deck-selection-after-interrupted-drag.png", animations="allow")


def drag_after_page_scroll(page, stage, deck, card, x, y, screens):
    viewport = page.viewport_size
    assert viewport
    page.set_viewport_size({"width": 1110, "height": 500})
    page.evaluate("window.scrollTo(0, 0)")
    source, origin = card.bounding_box(), stage.bounding_box()
    assert source and origin and origin == {"x": 165, "y": 0, "width": 780, "height": 680}
    page.mouse.move(source["x"] + source["width"] / 2, source["y"] + source["height"] / 2)
    page.mouse.down()
    try:
        # Leave the Binder's own scroll region before wheeling the document with button 1 down.
        page.mouse.move(origin["x"] + x, origin["y"] + 430, steps=8)
        expect(deck).to_have_attribute("data-edit-state", "dragging")
        ghost = deck.locator(".lobby-deck-drag-ghost")
        expect(ghost).to_be_visible()
        page.mouse.wheel(0, 200)
        page.wait_for_function("() => window.scrollY >= 120", timeout=TIMEOUT)
        scrolled = stage.bounding_box()
        assert scrolled and scrolled["y"] - origin["y"] <= -120 and scrolled["x"] == origin["x"]
        release = [scrolled["x"] + x, scrolled["y"] + y]
        assert 0 < release[1] < 500
        page.mouse.move(*release, steps=5)
        ghost_box = ghost.bounding_box()
        assert ghost_box
        if screens:
            page.screenshot(path=screens / "native-deck-drag-after-wheel-viewport.png", scale="css")
    finally:
        page.mouse.up()
        page.set_viewport_size(viewport)
        page.evaluate("window.scrollTo(0, 0)")
    expect(deck).to_have_attribute("data-edit-state", "draft")
    ghost_center = [ghost_box["x"] + ghost_box["width"] / 2, ghost_box["y"] + ghost_box["height"] / 2]
    assert all(abs(a - b) <= 1 for a, b in zip(ghost_center, release)), (ghost_box, release)
    return {"stageBeforeWheel": origin, "stageAfterWheel": scrolled, "clientDrop": release,
            "stageDrop": [x, y], "dragGhostCenter": ghost_center}


def save_deck_edit(page, stage, deck, commands, visible_card, *, on_held=None):
    checkpoint = wire(page)
    back = deck.locator("#lobby-deck-back")
    completion = {5: 67, 6: 68}
    gates = [(command[0], completion[command[0]], 2) for command in commands]
    acknowledgements = [packet(response) for _, response, _ in gates]
    hold_reply(page, *gates[0])
    back.click()
    for index in range(len(commands)):
        await_held_reply(page)
        expect(stage).to_have_attribute("data-screen", "deck")
        expect(deck).to_have_attribute("data-edit-state", "moving")
        expect(back).to_be_disabled()
        expect(visible_card).to_be_visible()
        pending = wire_since(page, checkpoint)
        assert pending == {"sent": commands[:index + 1], "replies": acknowledgements[:index]}, pending
        if on_held:
            on_held()
        deliver_reply(page, gates[index + 1] if index + 1 < len(gates) else None)
    screen(stage, "lobby")
    expect(stage.locator("#lobby-deck-open")).to_be_focused(timeout=TIMEOUT)
    trace = wire_since(page, checkpoint, keep_alive=True)
    for name, mutations, fence in (("sent", commands, packet(3)), ("replies", acknowledgements, packet(35))):
        rows = trace[name]
        positions = [index for index, row in enumerate(rows) if row != fence]
        assert [rows[index] for index in positions] == mutations, trace
        for start, end in zip(positions, positions[1:] + [len(rows)], strict=True):
            assert fence in rows[start + 1:end], trace
    return trace


def check_shop_deck_controls(page, stage, args, read):
    before = read()
    with_scroll = args.case == "shop-deck-scroll-controls"
    width, height = (1111, 821) if with_scroll else (1110, 820)
    page.set_viewport_size({"width": width, "height": height})
    origin = stage.bounding_box()
    assert origin == {"x": (width - 780) / 2, "y": (height - 680) / 2, "width": 780, "height": 680}
    assert page.evaluate("window.devicePixelRatio") == 1.25

    def click(x, y):
        page.mouse.click(origin["x"] + x, origin["y"] + y)

    def show(filename):
        capture(stage, args.screens, filename, animations="allow")

    thumbnail_path = "/source-login/lobby-item-art/item-1.png"
    hold_thumbnail = args.case == "shop-deck-cold-controls" or with_scroll
    thumbnail_routes = []
    if hold_thumbnail:
        page.route(f"**{thumbnail_path}", lambda route: thumbnail_routes.append(route))
    reset_hover_path = "/source-login/lobby-shop-art/fit-reset-over.png"
    reset_routes = []
    if with_scroll:
        page.route(f"**{reset_hover_path}", lambda route: reset_routes.append(route))
    shop = open_hall(stage, "shop", "#lobby-shop")
    thumbnail = shop.locator(f'#lobby-shop-product-0-1 img[src="{thumbnail_path}"]')
    reset_hover = shop.locator(f'#lobby-shop-fit-reset img[src$="{reset_hover_path}"]')
    if hold_thumbnail:
        expect(thumbnail).to_be_attached(timeout=TIMEOUT)
        assert thumbnail.evaluate("image => image.naturalWidth") == 0
        assert thumbnail_routes, "Initial Shop did not request the exact held thumbnail"
    opened = wire(page)

    def start_held_drawer(name, y):
        url = f"**/source-login/lobby-{name}-art/index.json"
        routes = []
        page.route(url, lambda route: routes.append(route))
        with page.expect_request(url):
            click(736, y)
        expect(stage.locator(f"#lobby-{name}-shell")).to_have_count(0)
        assert len(routes) == 1
        return url, routes[0]

    def release_drawer(url, route, name):
        route.continue_()
        page.unroute(url)
        expect(stage.locator(f"#lobby-{name}-shell")).to_have_count(0)

    if with_scroll:
        record_url, record_route = start_held_drawer("record", 496)
        click(736, 544)
        friend = stage.locator("#lobby-friend-shell[open] #lobby-friend")
        expect(friend).to_have_attribute("data-status", "ready", timeout=TIMEOUT)
        click(736, 16)
        click(736, 592)
        expect(friend).to_have_attribute("data-state", "open")
        expect(stage.locator("#lobby-item-shell")).to_have_count(0)
        screen(stage, "shop")
        show("native-shop-friend-after-held-record.png")
        friend.locator("#lobby-friend-close").click()
        expect(friend).to_have_count(0)
        release_drawer(record_url, record_route, "record")

    def check_drawers(label, quote=None):
        for name, y in (("record", 496), ("friend", 544), ("item", 592)):
            launcher = shop.locator(f"#lobby-shop-{name}-open")
            click(736, y)
            drawer = stage.locator(f"#lobby-{name}-shell[open] #lobby-{name}")
            expect(drawer).to_have_attribute("data-state", "open", timeout=TIMEOUT)
            expect(drawer).to_have_attribute("data-status", "ready", timeout=TIMEOUT)
            closer = drawer.locator(f"#lobby-{name}-close")
            expect(closer).to_be_focused()
            if quote is not None:
                expect(quote).to_be_visible()
                expect(shop).to_have_attribute("data-purchase-state", "confirming")
            show(f"native-fractional-shop-{label}-{name}.png")
            closer.click()
            expect(drawer).to_have_count(0)
            expect(quote.locator("#lobby-shop-buy-no") if quote is not None else launcher).to_be_focused(timeout=TIMEOUT)

    check_drawers("idle")
    if with_scroll:
        expect(reset_hover).to_be_attached(timeout=TIMEOUT)
        assert reset_routes and reset_hover.evaluate("image => image.naturalWidth") == 0
    panels = {}
    for mode, tile, rectangle, integer_origin_pixels, half_origin_edges in (
        ("quantity", "0-1", [110, 230, 550, 250], [688, 313], [344, 376, 1032, 688]),
        ("single", "1-69", [255, 230, 250, 150], [313, 188], [526, 376, 838, 563]),
    ):
        if mode == "single":
            shop.locator("#lobby-shop-tab-clothes").click()
        shop.locator(f"#lobby-shop-product-{tile}").click()
        buy = shop.locator("#lobby-shop-purchase")
        buy.click()
        quote = shop.locator(f'#lobby-shop-buy-confirm[data-mode="{mode}"]')
        canvas = quote.locator(":scope > .stage-panel-skin")
        expect(canvas).to_be_visible(timeout=TIMEOUT)
        assert stage_box(stage, quote) == rectangle
        # The skin covers whole device pixels, so its size follows where the centred stage falls in this viewport.
        pixels = quote.evaluate("""panel => {
          const {left, top, right, bottom} = panel.getBoundingClientRect(), ratio = devicePixelRatio;
          return [Math.round(right * ratio) - Math.round(left * ratio), Math.round(bottom * ratio) - Math.round(top * ratio)];
        }""")
        assert all(0 <= expected - actual <= 1 for expected, actual in zip(integer_origin_pixels, pixels)), pixels
        if with_scroll:
            left, top, right, bottom = half_origin_edges
            pixels = [right - left, bottom - top]
        expect(canvas).to_have_attribute("width", str(pixels[0]), timeout=TIMEOUT)
        expect(canvas).to_have_attribute("height", str(pixels[1]), timeout=TIMEOUT)
        panels[mode] = {"rectangle": rectangle, "canvasPixels": pixels}
        if with_scroll:
            box = canvas.bounding_box()
            assert box
            x, y, width, height = (box[key] for key in ("x", "y", "width", "height"))
            edges = [value * 1.25 for value in (x, y, x + width, y + height)]
            assert all(abs(actual - expected) < 0.04 for actual, expected in zip(edges, half_origin_edges, strict=True)), edges
            panels[mode]["canvasEdges"] = half_origin_edges
            seam = canvas.evaluate("""canvas => {
              const context = canvas.getContext('2d');
              return Array.from(context.getImageData(Math.floor(canvas.width * .76), 73, 1, 4).data);
            }""")
            assert seam == [33, 46, 68, 255] * 4, (mode, seam)
            panels[mode]["topSliceSeamRgba"] = [seam[i:i + 4] for i in range(0, len(seam), 4)]
        show(f"native-fractional-shop-{mode}-confirm.png")
        check_drawers(mode, quote)
        quote.locator("#lobby-shop-buy-no").click()
        expect(quote).to_be_hidden()
        expect(buy).to_be_focused()
        if hold_thumbnail and mode == "quantity":
            assert thumbnail.evaluate("image => image.naturalWidth") == 0
            show("native-cold-shop-thumbnail-held.png")
            for route in thumbnail_routes:
                route.continue_()
            page.unroute(f"**{thumbnail_path}")
            thumbnail.evaluate("image => image.decode()")
            expect(thumbnail).to_be_visible(timeout=TIMEOUT)
            assert thumbnail.evaluate("image => image.naturalWidth") > 0
            show("native-cold-shop-thumbnail-ready.png")
            if with_scroll:
                buy.click()
                expect(quote).to_be_visible()
                quote_images = quote.locator("img")
                quote_images.evaluate_all("images => Promise.allSettled(images.map(image => image.decode()))")
                show("native-shop-quantity-with-art.png")
                if args.screens:
                    page.screenshot(path=args.screens / "native-shop-quantity-device.png", scale="device")
                quote.locator("#lobby-shop-buy-no").click()
                expect(quote).to_be_hidden()
    if with_scroll:
        assert reset_hover.evaluate("image => image.naturalWidth") == 0
        show("native-cold-shop-reset-hover-held.png")
        for route in reset_routes:
            route.continue_()
        page.unroute(f"**{reset_hover_path}")
        reset_hover.evaluate("image => image.decode()")
        assert reset_hover.evaluate("image => image.naturalWidth") > 0
        show("native-cold-shop-reset-hover-ready.png")
    close_hall(stage, "shop", shop)
    if with_scroll:
        shop = open_hall(stage, "shop", "#lobby-shop")
        item_url, item_route = start_held_drawer("item", 592)
        click(736, 16)
        screen(stage, "lobby")
        release_drawer(item_url, item_route, "item")
        expect(stage.locator("#lobby-shop-open")).to_be_focused(timeout=TIMEOUT)
        show("native-shop-back-after-held-item.png")
    assert wire_since(page, opened) == {"sent": [], "replies": []} and read() == before
    checks = [row for row in read_lobby_achievement_trace(page)["sent"] if row[0] == 35 and row[3] == "shop"]
    assert len(checks) == (4 if with_scroll else 3), checks

    (inventory,) = [row[1] for row in before["cards"] if row[0] == "Binder" and row[2] == 1]
    image_path = "**/source-login/card-art/illustration-1.png"
    held = []
    page.route(image_path, lambda route: held.append(route))
    deck_assets = ("slot-cards.json", "next-over.png") if hold_thumbnail else ()
    deck_routes = []
    for asset in deck_assets:
        page.route(f"**/source-login/lobby-deck-art/{asset}", lambda route: deck_routes.append(route))
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    source = deck.locator(f'#lobby-deck-binder button[data-inventory-id="{inventory}"]')
    target = deck.locator(f'#lobby-deck-party button[data-inventory-id="{inventory}"]')
    expect(source).to_have_attribute("data-draggable-card", "true")
    expect(source.locator(".lobby-deck-card-fallback")).to_be_visible()
    assert held, "The exact optional #1 drawing never reached the authenticated browser"
    next_hover = deck.locator('#lobby-deck-next img[src$="/next-over.png"]')
    case_skins = {}
    member_cost = deck.locator(".lobby-deck-member-cost")
    if deck_assets:
        expect(next_hover).to_be_attached(timeout=TIMEOUT)
        assert next_hover.evaluate("image => image.naturalWidth") == 0
        assert {route.request.url.rsplit("/", 1)[-1] for route in deck_routes} == set(deck_assets), deck_routes
        assert stage_box(stage, deck.locator(".lobby-deck-main-case .lobby-deck-case-paper")) == [115, 443, 329, 156]
        for category, y, tab_box in (("weapon", 522, [420, 500, 24, 45]), ("event", 570, [420, 545, 24, 47]),
                                     ("character", 474, [420, 453, 24, 47])):
            click(432, y)
            expect(deck).to_have_attribute("data-category", category)
            if with_scroll:
                tab = deck.locator(f"#lobby-deck-case-tab-{category}")
                assert stage_box(stage, tab) == tab_box
                expect(member_cost).to_have_count(1, timeout=TIMEOUT)
                assert stage_box(stage, member_cost) == [110, 605, 150, 24]
                page.mouse.move(origin["x"] + 555, origin["y"] + 600)
                for selector in (".lobby-deck-main-case", ".lobby-deck-side-left", ".lobby-deck-side-right"):
                    case = deck.locator(selector)
                    paper = case.locator(".lobby-deck-case-paper")
                    equipped_layer = case.locator(".lobby-deck-slot-case.lobby-deck-slot-case-paper-only")
                    expect(paper).to_have_count(1)
                    expect(paper).to_have_css("opacity", "1")
                    if category == "character":
                        expect(equipped_layer).to_have_count(0)
                        expect(case.locator('.lobby-deck-case-tab img[data-skin="up"]')).to_have_count(0)
                    else:
                        expect(equipped_layer).to_have_count(1)
                        expect(equipped_layer).to_have_css("opacity", "0.5")
                        for tab_kind in ("character", "weapon", "event"):
                            for skin in ("up", "over"):
                                art = case.locator(f'[data-case-category="{tab_kind}"] > img[data-skin="{skin}"]')
                                expect(art).to_have_attribute("src", re.compile(rf"/slot-case-{tab_kind}-{skin}\.png$"))
                case_skins[category] = {"tab": tab_box, "characterPaperOpacity": 1, "visibleMemberCosts": 1,
                                        "equipmentPaperOpacity": None if category == "character" else .5}
            show(f"native-cold-deck-lower-{category}.png")
    if with_scroll:
        click(432, 522)
        expect(deck).to_have_attribute("data-category", "weapon")
    click(48, 644)
    expect(deck).to_have_attribute("data-deck-index", "2")
    deck.locator("#lobby-deck-party").evaluate(
        "party => Promise.all(party.getAnimations({subtree: true}).map(animation => animation.finished))")
    deck.locator('.lobby-deck-side-right [data-case-category="weapon"]').click()
    expect(deck).to_have_attribute("data-category", "weapon")
    deck_index, position, drop_point = 2, 0, (183, 535)
    if deck_assets:
        click(16, 644)
        expect(deck).to_have_attribute("data-deck-index", "1")
        deck.locator("#lobby-deck-party").evaluate(
            "party => Promise.all(party.getAnimations({subtree: true}).map(animation => animation.finished))")
        if with_scroll:
            expect(member_cost).to_have_count(0)
            show("native-deck-cost-cleared-after-empty-weapon.png")
        deck_index, position, drop_point = 1, 1, (270, 520)
    click(45, 44)
    expect(deck).to_have_attribute("data-category", "character")
    if with_scroll:
        expect(member_cost).to_have_count(1)
    drag_at = wire(page)
    scroll_proof = drag_after_page_scroll(page, stage, deck, source, *drop_point, args.screens) if with_scroll else None
    if not with_scroll:
        drag(page, stage, source, *drop_point)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    expect(target).to_have_attribute("data-deck-position", str(position))
    expect(target.locator(".lobby-deck-card-fallback")).to_be_visible()
    assert wire_since(page, drag_at) == {"sent": [], "replies": []} and read() == before
    show("native-cold-deck-draft-without-illustration.png")
    if deck_assets:
        with page.expect_response(lambda response: response.url.endswith("/lobby-deck-art/slot-cards.json") and response.ok):
            for route in deck_routes:
                route.continue_()
        for asset in deck_assets:
            page.unroute(f"**/source-login/lobby-deck-art/{asset}")
        next_hover.evaluate("image => image.decode()")
        assert next_hover.evaluate("image => image.naturalWidth") > 0
    for route in held:
        route.continue_()
    page.unroute(image_path)
    expect(target.locator(".lobby-deck-card-face:not([hidden])")).to_be_visible(timeout=TIMEOUT)
    expect(target.locator(".lobby-deck-card-fallback")).to_be_hidden()
    expect(deck).to_have_attribute("data-edit-state", "draft")
    show("native-cold-deck-draft-illustration-ready.png")

    saved = save_deck_edit(page, stage, deck, [packet(5, "iii", inventory, deck_index, position)], target)
    after = read()
    deck_name = f"Deck {deck_index}"
    cards = set(before["cards"]) - {("Binder", inventory, 1, 0), (deck_name, None, None, None)} | {(
        deck_name, inventory, 1, position,
    )}
    assert set(after["cards"]) == cards and after == dict(before, cards=after["cards"])
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    if deck_index == 2:
        click(48, 644)
    expect(target).to_have_attribute("data-deck-position", str(position))
    expect(target.locator(".lobby-deck-card-face:not([hidden])")).to_be_visible(timeout=TIMEOUT)
    deck.locator("#lobby-deck-party").evaluate(
        "party => Promise.all(party.getAnimations({subtree: true}).map(animation => animation.finished))")
    assert stage_box(stage, deck.locator(".lobby-deck-main-case .lobby-deck-case-paper")) == [115, 443, 329, 156]
    show("native-cold-deck-saved.png")
    if with_scroll:
        click(432, 522)
        expect(deck).to_have_attribute("data-category", "weapon")
        expect(deck.locator(".lobby-deck-slot-parameters:not([hidden])")).to_have_count(1, timeout=TIMEOUT)
        show("native-deck-lower-weapon-with-art.png")
    close_hall(stage, "deck", deck)
    return {"dpr": 1.25, "panels": panels, "achievementChecks": checks, "heldIllustrationRequests": len(held),
            **({"heldShopThumbnailRequests": len(thumbnail_routes), "shopThumbnail": thumbnail_path} if hold_thumbnail else {}),
            **({"heldDeckOptionalAssets": sorted(deck_assets)} if deck_assets else {}),
            **({"heldShopResetHover": reset_hover_path, "scrollDrag": scroll_proof,
                "deckCaseSkins": case_skins, "heldDrawerRecovery": ["Record → Friend", "Item → Lobby"]} if with_scroll else {}),
            "deckSave": saved, "cardInventory": inventory, "deckIndex": deck_index, "deckPosition": position}


def check_deck_selector_character_pending(page, stage, args, read):
    before = read()
    roster = equipped_roster(before)
    catalog_url = re.compile(r"/api/deck-character-catalog\?ids=")
    held = []
    checkpoint = wire(page)
    page.route(catalog_url, lambda route: held.append(route))
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-character-catalog", "loading")
    expect(deck).to_have_attribute("data-deck-index", "1")
    expect(party_inventory(deck, roster[0][1])).not_to_have_attribute("data-draggable-card", "true")
    origin = stage.bounding_box()
    assert origin and (origin["width"], origin["height"]) == (780, 680)

    def click(x, y):
        page.mouse.click(origin["x"] + x, origin["y"] + y)

    def settle(index):
        expect(deck).to_have_attribute("data-deck-index", str(index))
        deck.locator("#lobby-deck-party").evaluate(
            "party => Promise.allSettled(party.getAnimations({subtree: true}).map(animation => animation.finished))")
        assert stage_box(stage, deck.locator(".lobby-deck-main-case .lobby-deck-case-paper")) == [115, 443, 329, 156]

    click(48, 644)
    settle(2)
    # DeckCase wires its three tabs whatever the deck holds, so the empty deck's own weapon tab answers too.
    click(432, 522)
    expect(deck).to_have_attribute("data-category", "weapon")
    click(432, 474)
    expect(deck).to_have_attribute("data-category", "character")
    deck.locator('.lobby-deck-side-right [data-case-category="weapon"]').click()
    expect(deck).to_have_attribute("data-category", "weapon")
    expect(deck).to_have_attribute("data-deck-index", "2")
    capture(stage, args.screens, "native-deck-character-catalog-held-empty-weapon.png", animations="allow")
    click(338, 43)
    expect(deck).to_have_attribute("data-category", "event")
    click(16, 644)
    settle(1)
    click(432, 474)
    expect(deck).to_have_attribute("data-category", "character")
    expect(deck).to_have_attribute("data-character-catalog", "loading")
    assert len(held) == 1, [route.request.url for route in held]
    with page.expect_response(lambda response: catalog_url.search(response.url) and response.ok):
        held[0].continue_()
    page.unroute(catalog_url)
    expect(deck).to_have_attribute("data-character-catalog", "ready")
    expect(deck).to_have_attribute("data-category", "character")
    for _, inventory_id, _, position in roster:
        card = party_inventory(deck, inventory_id)
        expect(card).to_have_attribute("data-deck-position", str(position))
        expect(card).to_have_attribute("data-draggable-card", "true")
        expect(card.locator(".lobby-deck-card-face")).to_be_visible()
    capture(stage, args.screens, "native-deck-character-catalog-restored.png", animations="allow")
    close_hall(stage, "deck", deck)
    trace = wire_since(page, checkpoint)
    assert trace == {"sent": [], "replies": []} and read() == before
    return {"held": len(held), "deckIndices": [1, 2, 1], "categories": ["character", "weapon", "event", "character"],
            "unmodified": trace}


def check_deck_scroll_drag(page, stage, args, read):
    before = read()
    (inventory,) = [row[1] for row in before["cards"] if row[0] == "Binder" and row[2] == 1]
    catalog_url = re.compile(r"/api/deck-character-catalog\?ids=")
    catalog_requests = []

    def fail_first_catalog(route):
        catalog_requests.append(route.request.url)
        if len(catalog_requests) == 1:
            route.fulfill(status=503)
        else:
            route.continue_()

    if args.case == "deck-catalog-retry":
        page.route(catalog_url, fail_first_catalog)
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    source = deck.locator(f'#lobby-deck-binder button[data-inventory-id="{inventory}"]')
    target = deck.locator(f'#lobby-deck-party button[data-inventory-id="{inventory}"]')
    expect(source).to_have_attribute("data-draggable-card", "true")
    if args.case == "deck-catalog-retry":
        expect(deck).to_have_attribute("data-character-catalog", "ready")
        assert len(catalog_requests) == 2 and catalog_requests[0] == catalog_requests[1], catalog_requests
        page.unroute(catalog_url, fail_first_catalog)
    checkpoint = wire(page)
    proof = drag_after_page_scroll(page, stage, deck, source, 270, 520, args.screens)
    expect(target).to_have_attribute("data-deck-position", "1")
    assert read() == before and wire_since(page, checkpoint) == {"sent": [], "replies": []}
    capture(stage, args.screens, "native-deck-scroll-draft.png", animations="allow")
    saved = save_deck_edit(page, stage, deck, [packet(5, "iii", inventory, 1, 1)], target)
    after = read()
    assert set(after["cards"]) == (set(before["cards"]) - {("Binder", inventory, 1, 0)} | {("Deck 1", inventory, 1, 1)})
    assert after == dict(before, cards=after["cards"])
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(target).to_have_attribute("data-deck-position", "1")
    capture(stage, args.screens, "native-deck-scroll-saved.png", animations="allow")
    close_hall(stage, "deck", deck)
    return {"scrollDrag": proof, "deckSave": saved, "cardInventory": inventory,
            **({"catalogRequests": catalog_requests} if catalog_requests else {})}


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
    interrupt_deck_drag(page, stage, deck, card, args.screens)
    drag(page, stage, card, 710, 140)
    ghost = deck.locator('.lobby-deck-drag-ghost')
    expect(ghost).to_have_count(0)
    duplicate = binder.locator('button[data-card-id="22"]')
    expect(duplicate.locator('canvas.lobby-deck-card-face:not([hidden])')).to_be_visible(timeout=TIMEOUT)
    duplicate.click()
    expect(deck.locator('#lobby-deck-card-id')).to_have_text('22')
    capture(stage, args.screens, 'native-grunwald-lv2-inspected.png', animations='allow')
    alert = stage.locator('#login-alert[data-kind="lobby-deck-duplicate-character"]')
    drag(page, stage, duplicate, 270, 520, moving=lambda: expect(alert).to_be_hidden())
    expect(alert.locator('#login-alert-ok')).to_be_focused(timeout=TIMEOUT)
    assert stage_box(stage, alert) == [303, 290, 174, 100]
    expect(deck.locator('#lobby-deck-status')).to_be_hidden()
    expect(ghost).to_have_count(0)
    check_alert(stage, 'lobby-deck-duplicate-character', '警告', '無法放入相同的角色', args.screens,
                'native-duplicate-grunwald-warning.png')
    expect(duplicate).to_be_focused()
    expect(deck.locator('#lobby-deck-party [data-card-id="22"]')).to_have_count(0)
    expect(slot).to_have_attribute("data-drop-state", "available")
    expect(party_card).to_have_count(0)
    assert wire_since(page, no_write_at)["sent"] == [] and read() == before

    drag(page, stage, card, 270, 520)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    expect(slot).to_have_attribute("data-drop-state", "occupied")
    expect(party_card).to_be_visible()
    assert wire_since(page, no_write_at)["sent"] == [] and read() == before
    capture(stage, args.screens, "07-native-deck-binder-draft.png", animations="allow")

    success = save_deck_edit(page, stage, deck, [packet(5, "iii", candidate, 1, 1)], party_card)
    placed = read()
    assert set(placed["cards"]) == (set(before["cards"]) - {("Binder", candidate, 1, 0)}
                                    | {("Deck 1", candidate, 1, 1)}), placed
    assert placed == dict(before, cards=placed["cards"])
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")
    expect(party_card).to_be_visible()
    expect(slot).to_have_attribute("data-drop-state", "occupied")
    assert read() == placed
    capture(stage, args.screens, "08-native-deck-binder-saved.png", animations="allow")
    close_hall(stage, "deck", deck)
    return {"placement": success, "movedInventory": candidate,
            "duplicateCharacter": {"card": 22, "equippedCard": 21, "modal": [303, 290, 174, 100],
                                   "mutationRequests": 0, "storageUnchanged": True}}


def check_deck_side_card_drag(page, stage, args, read):
    before = read()
    (inventory,) = [row[1] for row in before["cards"] if row[0] == "Binder" and row[2] == 1]
    assert ("Deck 2", None, None, None) in before["cards"]
    selector = f'button[data-inventory-id="{inventory}"][data-card-id="1"]'

    def deck_two():
        deck = open_hall(stage, "deck", "#lobby-deck-view")
        expect(deck).to_have_attribute("data-deck-index", "1")
        expect(deck.locator("#lobby-deck-name")).to_have_attribute("data-current", "true")
        deck.locator("#lobby-deck-next").click()
        expect(deck).to_have_attribute("data-deck-index", "2")
        deck.locator("#lobby-deck-party").evaluate(
            "party => Promise.all(party.getAnimations({subtree:true}).map(animation => animation.finished))")
        return deck

    deck = deck_two()
    source = deck.locator(f'#lobby-deck-binder {selector}')
    member = deck.locator(f'.lobby-deck-main-case {selector}')
    expect(source).to_have_attribute("data-draggable-card", "true")
    before_drag = wire(page)
    drag(page, stage, source, 183, 535)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    expect(member).to_have_attribute("data-deck-position", "0")
    assert wire_since(page, before_drag) == {"sent": [], "replies": []} and read() == before
    installed = save_deck_edit(page, stage, deck, [packet(5, "iii", inventory, 2, 0)], member)
    saved = read()
    cards = set(before["cards"]) - {("Binder", inventory, 1, 0), ("Deck 2", None, None, None)}
    assert set(saved["cards"]) == cards | {("Deck 2", inventory, 1, 0)}
    assert saved == dict(before, cards=saved["cards"])

    deck = deck_two()
    expect(member).to_have_attribute("data-draggable-card", "true")
    capture(stage, args.screens, "native-deck-side-occupied-and-reopened.png", animations="allow")
    before_return = wire(page)
    covered = (185, 523)
    exposed = (214, 521)
    binder_drop = (270, 180)
    bounds = stage.bounding_box()
    assert bounds

    def point(x, y):
        return bounds["x"] + x, bounds["y"] + y

    def return_card_from(grab, *, dragging):
        page.mouse.move(*point(*grab))
        page.mouse.down()
        try:
            page.mouse.move(*point(*binder_drop), steps=8)
            expect(deck.locator(".lobby-deck-drag-ghost")).to_have_count(int(dragging))
        finally:
            page.mouse.up()

    # With DeckArea's rotationY projected, the left case ends near x 87 (check_source_halls.py measures it) and
    # leaves the first seat free; the unrotated case this step once assumed reached x 202.
    left_paper = deck.locator(".lobby-deck-side-left .lobby-deck-case-paper").bounding_box()
    assert left_paper and left_paper["x"] + left_paper["width"] - bounds["x"] < 143, left_paper
    assert member.evaluate("(card, [x,y]) => card.contains(document.elementFromPoint(x, y))", point(*covered))
    page.mouse.move(*point(60, 520))
    page.mouse.down()
    try:
        page.mouse.move(*point(*binder_drop), steps=8)
        expect(deck.locator(".lobby-deck-drag-ghost")).to_have_count(0)
    finally:
        page.mouse.up()
    expect(deck).to_have_attribute("data-edit-state", "idle")
    assert wire_since(page, before_return) == {"sent": [], "replies": []} and read() == saved
    assert member.evaluate("(card, [x,y]) => card.contains(document.elementFromPoint(x, y))", point(*exposed))
    interrupt_deck_drag(page, stage, deck, member, args.screens, grab=exposed, destination=binder_drop)
    assert read() == saved
    return_card_from(exposed, dragging=True)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    expect(member).to_have_count(0)
    expect(source).to_be_visible()
    assert wire_since(page, before_return) == {"sent": [], "replies": []} and read() == saved
    capture(stage, args.screens, "native-deck-side-return-draft.png", animations="allow")
    returned = save_deck_edit(page, stage, deck, [packet(5, "iii", inventory, 0, 0)], source)
    assert read() == before
    deck = deck_two()
    expect(deck.locator("#lobby-deck-slot-0")).to_have_attribute("data-drop-state", "available")
    expect(source).to_be_visible()
    expect(member).to_have_count(0)
    close_hall(stage, "deck", deck)
    return {"cardInventory": inventory, "coveredGrab": covered, "exposedGrab": exposed, "placed": installed, "returned": returned}


def check_deck_remove(page, stage, args, read):
    before = read()
    starter, removed, follower = sorted((row for row in before["cards"] if row[0] == "Deck 1"), key=lambda row: row[3])
    assert [(row[2], row[3]) for row in (starter, removed, follower)] == [(21, 0), (1, 1), (31, 2)]
    assert all(deck != "Deck 1" for deck, *_ in before["slots"])
    candidate, survivor = removed[1], follower[1]
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")
    party = deck.locator("#lobby-deck-party")
    party_card = party.locator(f'[data-inventory-id="{candidate}"][data-card-id="1"]')
    next_card = party.locator(f'[data-inventory-id="{survivor}"][data-card-id="31"]')
    binder_card = deck.locator(f'#lobby-deck-binder [data-inventory-id="{candidate}"][data-card-id="1"]')
    empty_slot = deck.locator("#lobby-deck-slot-2")
    expect(party_card).to_have_attribute("data-deck-position", "1")
    expect(next_card).to_have_attribute("data-deck-position", "2")
    expect(binder_card).to_have_count(0)

    draft_at = wire(page)
    drag(page, stage, party_card, 270, 180)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    expect(party_card).to_have_count(0)
    expect(next_card).to_have_attribute("data-deck-position", "1")
    expect(next_card).to_have_css("transform", "none")
    expect(binder_card).to_be_visible()
    expect(empty_slot).to_have_attribute("data-drop-state", "available")
    assert wire_since(page, draft_at)["sent"] == [] and read() == before
    capture(stage, args.screens, "20-native-deck-remove-draft.png", animations="allow")

    trace = save_deck_edit(page, stage, deck, [packet(5, "iii", candidate, 0, 0)], binder_card)
    saved = read()
    expected_cards = set(before["cards"]) - {removed, follower} | {("Binder", candidate, 1, 0), ("Deck 1", survivor, 31, 1)}
    assert set(saved["cards"]) == expected_cards and saved == dict(before, cards=saved["cards"]), saved

    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(party_card).to_have_count(0)
    expect(next_card).to_have_attribute("data-deck-position", "1")
    expect(binder_card).to_be_visible()
    expect(empty_slot).to_have_attribute("data-drop-state", "available")
    assert read() == saved
    capture(stage, args.screens, "21-native-deck-remove-saved.png", animations="allow")
    close_hall(stage, "deck", deck)
    return {"removal": trace, "removedInventory": candidate, "compactedInventory": survivor}


def check_deck_reorder(page, stage, args, read):
    before = read()
    roster = sorted((row for row in before["cards"] if row[0] == "Deck 1"), key=lambda row: row[3])
    assert [(row[2], row[3]) for row in roster] == [(21, 0), (1, 1), (31, 2)]
    assert all(deck_name != "Deck 1" for deck_name, *_ in before["slots"])
    first, middle, last = [row[1] for row in roster]
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")
    party = deck.locator("#lobby-deck-party")
    physical = [party.locator(f'[data-inventory-id="{inventory}"]') for inventory in (first, middle, last)]

    def check_positions(positions):
        for card, position in zip(physical, positions, strict=True):
            expect(card).to_have_attribute("data-deck-position", str(position))

    check_positions((0, 1, 2))
    placed_at = wire(page)
    drag(page, stage, physical[0], 410, 535)
    check_positions((0, 1, 2))
    expect(deck).not_to_have_attribute("data-edit-state", "draft")
    assert wire_since(page, placed_at)["sent"] == [] and read() == before

    drag(page, stage, physical[0], 360, 540)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    check_positions((2, 1, 0))
    for card in (physical[0], physical[2]):
        expect(card).to_have_css("transform", "none")
    assert wire_since(page, placed_at)["sent"] == [] and read() == before
    capture(stage, args.screens, "26-native-deck-reorder-draft.png", animations="allow")

    commands = [packet(5, "iii", first, 1, 2), packet(5, "iii", last, 1, 0)]
    held_states = []
    trace = save_deck_edit(page, stage, deck, commands, physical[0], on_held=lambda: held_states.append(read()))
    held_positions = [{row[1]: row[3] for row in snapshot["cards"] if row[0] == "Deck 1"} for snapshot in held_states]
    assert held_positions == [{first: 2, middle: 1, last: 2}, {first: 2, middle: 1, last: 0}], held_positions
    saved = read()
    expected_cards = set(before["cards"]) - {roster[0], roster[2]} | {("Deck 1", first, 21, 2), ("Deck 1", last, 31, 0)}
    assert set(saved["cards"]) == expected_cards and saved == held_states[1] == dict(before, cards=saved["cards"]), saved
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    check_positions((2, 1, 0))
    capture(stage, args.screens, "27-native-deck-reorder-saved.png", animations="allow")
    close_hall(stage, "deck", deck)
    return {"reorder": trace, "partyBefore": [first, middle, last], "partyAfter": [last, middle, first],
            "rubyPositionsWhileWaiting": held_positions}


def equipped_roster(snapshot):
    roster = sorted((row for row in snapshot["cards"] if row[0] == "Deck 1"), key=lambda row: row[3])
    assert [(row[2], row[3]) for row in roster] == [(21, 0), (1004, 1), (31, 2)], roster
    return roster


def party_inventory(deck, inventory_id):
    return deck.locator(f'#lobby-deck-party [data-inventory-id="{inventory_id}"]')


def check_deck_remove_equipped(page, stage, args, read):
    before = read()
    leader, removed, moved = equipped_roster(before)
    slots = {(row[2], row[3]): row for row in before["slots"] if row[0] == "Deck 1"}
    weapon, returned_event, shifted_event = (slots[key] for key in ((0, 1), (2, 17), (2, 9)))
    changes = [
        (weapon, (*weapon[:4], 1, 0)),
        # Flash’s Binder sort puts #22 first, and its colored cell precedes the neutral event.
        (returned_event, ("Binder", *returned_event[1:4], 0, 1)),
        (shifted_event, (*shifted_event[:4], 1, 0)),
    ]

    page.set_viewport_size({"width": 1110, "height": 820})
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")
    expect(deck).to_have_attribute("data-slot-browse", "ready", timeout=TIMEOUT)
    source = party_inventory(deck, removed[1])
    returned_card = deck.locator(f'#lobby-deck-binder [data-inventory-id="{removed[1]}"]')
    successor = party_inventory(deck, moved[1])
    checkpoint = wire(page)

    def grab():
        expect(deck).to_have_attribute("data-edit-state", "dragging")
        expect(deck.locator(".lobby-deck-drag-ghost")).to_be_visible()
        capture(stage, args.screens, "native-deck-equipped-dragging.png", animations="allow")

    def check_slots():
        equipped = deck.locator("#lobby-deck-party")
        binder = deck.locator("#lobby-deck-binder")
        deck.locator("#lobby-deck-tab-weapon").click()
        expect(equipped.locator(f'[data-slot-inventory-id="{weapon[1]}"]')).to_have_attribute("data-deck-position", "1")
        deck.locator("#lobby-deck-tab-event").click()
        expect(binder.locator(f'[data-slot-inventory-id="{returned_event[1]}"]')).to_be_visible()
        event = equipped.locator(f'[data-slot-inventory-id="{shifted_event[1]}"]')
        expect(event).to_have_attribute("data-deck-position", "1")
        expect(event).to_have_attribute("data-card-position", "0")

    drag(page, stage, source, 270, 180, moving=grab)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    expect(source).to_have_count(0)
    expect(successor).to_have_attribute("data-deck-position", "1")
    expect(returned_card).to_be_hidden()
    check_slots()
    capture(stage, args.screens, "native-deck-equipped-return-draft.png", animations="allow")
    deck.locator("#lobby-deck-tab-monster").click()
    expect(returned_card).to_be_visible()
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before

    commands = [packet(5, "iii", removed[1], 0, 0)]
    commands.extend(packet(6, "bIbbb", kind, inventory, 0 if name == "Binder" else 1, seat, cell)
                    for _, (name, inventory, kind, _, seat, cell) in changes)
    snapshots = []
    trace = save_deck_edit(page, stage, deck, commands, returned_card, on_held=lambda: snapshots.append(read()))
    expected_cards = set(before["cards"]) - {removed, moved} | {("Binder", removed[1], removed[2], 0), (*moved[:3], 1)}
    assert all(set(state["cards"]) == expected_cards for state in snapshots), snapshots
    expected_slots = set(before["slots"])
    assert set(snapshots[0]["slots"]) == expected_slots
    for (old, new), state in zip(changes, snapshots[1:], strict=True):
        expected_slots = expected_slots - {old} | {new}
        assert set(state["slots"]) == expected_slots, state
    saved = read()
    assert saved == snapshots[-1] == dict(before, cards=saved["cards"], slots=saved["slots"])
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(party_inventory(deck, leader[1])).to_have_attribute("data-deck-position", "0")
    expect(successor).to_have_attribute("data-deck-position", "1")
    check_slots()
    capture(stage, args.screens, "native-deck-equipped-return-saved.png", animations="allow")
    close_hall(stage, "deck", deck)
    return {"save": trace, "returnedCharacter": removed[1], "equipmentChanges": changes}


def check_deck_remove_sole(page, stage, args, read):
    before = read()
    (member,) = [row for row in before["cards"] if row[0] == "Deck 1"]
    inventory, card_id = member[1:3]
    assert card_id == 21 and not before["slots"] and before["currency"] == [(1000, 1)]
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    source = party_inventory(deck, inventory)
    returned = deck.locator(f'#lobby-deck-binder [data-inventory-id="{inventory}"]')
    first_slot = deck.locator("#lobby-deck-slot-0")
    checkpoint = wire(page)
    drag(page, stage, source, 270, 180)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    expect(first_slot).to_have_attribute("data-drop-state", "available")
    expect(returned).to_be_visible()
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before
    capture(stage, args.screens, "native-deck-sole-character-return-draft.png", animations="allow")
    removed = save_deck_edit(page, stage, deck, [packet(5, "iii", inventory, 0, 0)], returned)
    empty = read()
    expected_cards = set(before["cards"]) - {member} | {("Binder", inventory, card_id, 0), ("Deck 1", None, None, None)}
    assert set(empty["cards"]) == expected_cards and empty == dict(before, cards=empty["cards"]), empty

    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")
    expect(first_slot).to_have_attribute("data-drop-state", "available")
    expect(source).to_have_count(0)
    capture(stage, args.screens, "native-deck-sole-character-return-saved.png", animations="allow")
    drag(page, stage, returned, 183, 535)
    expect(source).to_have_attribute("data-deck-position", "0")
    expect(first_slot).to_have_attribute("data-drop-state", "occupied")
    assert read() == empty
    restored = save_deck_edit(page, stage, deck, [packet(5, "iii", inventory, 1, 0)], source)
    assert read() == before
    return {"returnedPhysicalCard": inventory, "removed": removed, "restored": restored}


def check_deck_clear_sole_equipped(page, stage, args, read):
    return check_deck_clear(page, stage, args, read, [21], ((0, 208, 0, 0), (2, 1, 0, 0)))


def check_deck_clear_mixed(page, stage, args, read):
    return check_deck_clear(page, stage, args, read, [21, 1004, 31],
                            ((0, 1, 2, 0), (0, 208, 0, 1), (2, 9, 2, 1), (2, 17, 1, 2), (2, 1, 0, 3)))


def check_deck_clear(page, stage, args, read, definitions, equipment):
    before = read()
    roster = sorted((row for row in before["cards"] if row[0] == "Deck 1"), key=lambda row: row[3])
    assert [row[2:] for row in roster] == list(zip(definitions, range(len(definitions)), strict=True)), roster
    slots = {(row[2], row[3], row[4]): row for row in before["slots"] if row[0] == "Deck 1"}
    assert set(slots) == {layout[:3] for layout in equipment} and len(slots) == len(before["slots"]), slots
    moves = [(slots[(kind, definition, seat)], cell) for kind, definition, seat, cell in equipment]

    def decks():
        return query(args.database, """SELECT d.id, d.name, a.current_deck FROM chara_card_decks d
            JOIN avatars a ON a.id = d.avatar_id JOIN players p ON p.id = a.player_id
            WHERE p.name = ? ORDER BY d.id""", args.user)

    retained_decks = decks()
    assert [row[1:] for row in retained_decks] == [(name, 1) for name in ("Binder", "Deck 1", "Deck 2", "Deck 3")]
    music(page, "lobby", "ulbgm02.mp3")
    lobby_audio = stage.locator('audio[data-bgm-scene="lobby"]')
    original_audio = lobby_audio.element_handle()
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")
    expect(deck).to_have_attribute("data-slot-browse", "ready", timeout=TIMEOUT)
    party = deck.locator("#lobby-deck-party .lobby-deck-main-case")
    binder = deck.locator("#lobby-deck-binder")
    first = party_inventory(deck, roster[0][1])
    returned = binder.locator(f'[data-inventory-id="{roster[0][1]}"]')

    def empty_party():
        expect(deck).to_have_attribute("data-deck-index", "1")
        expect(party.locator(".lobby-deck-card")).to_have_count(0)
        expect(deck.locator("#lobby-deck-total")).to_have_text("0")
        expect(deck.locator("#lobby-deck-slot-0")).to_have_attribute("data-drop-state", "available")
        for row in roster:
            if row[2] != 1004:
                expect(binder.locator(f'[data-inventory-id="{row[1]}"]')).to_be_visible()

    def select_tab(name):
        deck.locator(f"#lobby-deck-tab-{name}").click()
        expect(deck).to_have_attribute("data-category", name)

    def returned_slots(label):
        for tab, kind in (("weapon", 0), ("event", 2)):
            select_tab(tab)
            expect(party.locator("[data-slot-inventory-id]")).to_have_count(0)
            for slot, _ in moves:
                if slot[2] == kind:
                    card = binder.locator(f'[data-slot-inventory-id="{slot[1]}"][data-card-id="{slot[3]}"]')
                    expect(card).to_be_visible()
                    expect(card.locator(".lobby-deck-card-copies")).to_have_text("1/1")
            capture(stage, args.screens, f"native-deck-clear-{tab}-{label}.png", animations="allow")
        if len(roster) > 1:
            select_tab("monster")
            (monster,) = [row for row in roster if row[2] == 1004]
            expect(binder.locator(f'[data-inventory-id="{monster[1]}"]')).to_be_visible()
        select_tab("character")

    assert stage_box(stage, first) == [143, 463, 84, 120]
    capture(stage, args.screens, "native-deck-before.png", animations="allow")
    checkpoint = wire(page)
    drag(page, stage, first, 270, 180)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    empty_party()
    capture(stage, args.screens, "native-deck-clear-draft.png", animations="allow")
    returned_slots("draft")
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before

    ordered = list(reversed(roster))
    commands = [packet(5, "iii", row[1], 0, 0) for row in ordered]
    commands.extend(packet(6, "bIbbb", row[2], row[1], 0, 0, cell) for row, cell in moves)
    snapshots = []
    trace = save_deck_edit(page, stage, deck, commands, returned, on_held=lambda: snapshots.append(read()))
    expected_cards = set(before["cards"])
    expected_slots = set(before["slots"])
    for index, (old, state) in enumerate(zip(ordered, snapshots[:len(roster)], strict=True)):
        expected_cards = expected_cards - {old} | {("Binder", old[1], old[2], 0)}
        if index == len(roster) - 1:
            expected_cards.add(("Deck 1", None, None, None))
        assert set(state["cards"]) == expected_cards and set(state["slots"]) == expected_slots, state
        assert state == dict(before, cards=state["cards"]), state
    for (old, cell), state in zip(moves, snapshots[len(roster):], strict=True):
        expected_slots = expected_slots - {old} | {("Binder", *old[1:4], 0, cell)}
        assert set(state["cards"]) == expected_cards and set(state["slots"]) == expected_slots, state
        assert state == dict(before, cards=state["cards"], slots=state["slots"]), state
    assert read() == snapshots[-1]
    capture(stage, args.screens, "native-lobby-after-clear.png", animations="allow")

    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-slot-browse", "ready", timeout=TIMEOUT)
    empty_party()
    capture(stage, args.screens, "native-deck-clear-saved.png", animations="allow")
    returned_slots("saved")
    close_hall(stage, "deck", deck)
    assert read() == snapshots[-1] and decks() == retained_decks
    assert lobby_audio.evaluate("(audio, original) => audio === original && !audio.paused", original_audio)
    return {"before": before, "after": snapshots[-1], "decks": retained_decks,
            "save": trace, "rubyWhileRepliesHeld": snapshots}


def check_deck_sidebar_flip(page, stage):
    deck = stage.locator('#lobby-deck-view')
    preview = deck.locator('#lobby-deck-preview-character')
    flip = preview.get_by_role('button', name=re.compile('^翻轉'))
    binder_card = deck.locator('#lobby-deck-binder button[data-card-id="22"]')
    party_card = deck.locator('#lobby-deck-party .lobby-deck-main-case button[data-card-id="21"]')
    checkpoint = wire(page)

    def face(expected):
        expect(preview).to_have_attribute('data-face', expected, timeout=TIMEOUT)
        expect(flip).not_to_have_attribute('aria-disabled', 'true', timeout=TIMEOUT)
        expect(flip).to_have_attribute('aria-pressed', str(expected == 'back').lower())
        expect(preview.locator('canvas')).to_be_visible(visible=expected == 'front')

    binder_card.click()
    expect(preview).to_have_attribute('data-card-id', '22')
    expect(flip).to_be_visible(timeout=TIMEOUT)
    assert stage_box(stage, preview) == [580, 38, 168, 240]
    face('front')
    flip.click(position={'x': 82, 'y': 200})
    face('back')
    selected = preview.locator('[data-feat-index="1"]')
    selected.click()
    expect(selected).to_have_attribute('aria-pressed', 'true')
    face('back')

    party_card.click()
    expect(preview).to_have_attribute('data-card-id', '21')
    expect(flip).to_be_visible(timeout=TIMEOUT)
    face('front')
    binder_card.click()
    expect(preview).to_have_attribute('data-card-id', '22')
    expect(flip).to_be_visible(timeout=TIMEOUT)
    face('back')
    expect(selected).to_have_attribute('aria-pressed', 'true')
    flip.focus()
    page.keyboard.press('Enter')
    face('front')
    trace = wire_since(page, checkpoint)
    assert trace == {'sent': [], 'replies': []}, trace
    return {'partyMaster': 21, 'binderMaster': 22, 'bounds': [580, 38, 168, 240],
            'retainedSkillIndex': 1, 'finalFace': 'front', 'wire': trace}


def check_deck_monster_first(page, stage, args, read):
    before = read()
    roster = equipped_roster(before)
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")
    checkpoint = wire(page)
    extra = deck.locator('#lobby-deck-binder button[data-card-id="1"]')
    ghost = deck.locator(".lobby-deck-drag-ghost")
    expect(extra).to_have_attribute("data-draggable-card", "true", timeout=TIMEOUT)
    drag(page, stage, extra, 360, 532, moving=lambda: expect(ghost).to_be_visible())
    expect(ghost).to_have_count(0)
    expect(extra).to_be_visible()
    expect(stage.locator("#login-alert")).to_be_hidden()
    expect(deck.locator("#lobby-deck-status")).to_be_hidden()
    expect(deck).to_have_attribute("data-edit-state", "idle")
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before
    for origin, x, output in ((1, 183, args.screens), (0, 272, None)):
        card = party_inventory(deck, roster[origin][1])
        drag(page, stage, card, x, 532)
        alert = stage.locator('#login-alert[data-kind="lobby-deck-monster-first"]')
        expect(alert.locator("#login-alert-ok")).to_be_focused(timeout=TIMEOUT)
        expect(deck.locator("#lobby-deck-card-name")).to_have_text("古魯瓦爾多" if origin == 0 else "蝙蝠")
        if origin == 0:
            page.keyboard.press("Escape")
            expect(alert).to_be_hidden()
        else:
            check_alert(stage, "lobby-deck-monster-first", "警告", "怪物卡無法放置於牌組第一張。", output,
                        "31-native-deck-monster-first.png")
        expect(deck).to_have_attribute("data-edit-state", "rejected")
        expect(card).to_be_focused()
        for _, inventory_id, _, original_position in roster:
            expect(party_inventory(deck, inventory_id)).to_have_attribute("data-deck-position", str(original_position))
        assert read() == before
    trace = wire_since(page, checkpoint)
    assert trace == {"sent": [], "replies": []}, trace
    total = deck.locator("#lobby-deck-total")
    expected_total = 24
    slot_costs = []
    for _, _, kind, card_id, _, _ in [slot for slot in before["slots"] if slot[0] == "Deck 1"]:
        table = {0: "weapon_cards", 2: "event_cards"}[kind]
        ((cost,),) = query(args.database, f"SELECT card_cost FROM {table} WHERE id = ?", card_id)
        expected_total += cost
        slot_costs.append((kind, card_id, cost))
    expect(total).to_have_text(str(expected_total))
    expect(total).to_have_css("font-size", "34px")
    assert stage_box(stage, total) == [412, 600, 150, 32]
    members = deck.locator(".lobby-deck-member-cost")
    expect(members).to_have_text(["8", "8", "8"])
    for seat, x in enumerate((110, 199, 288)):
        assert stage_box(stage, members.nth(seat)) == [x, 605, 150, 24]
    sidebar = check_deck_sidebar_flip(page, stage)
    card_cost = deck.locator("#lobby-deck-card-cost")
    expect(card_cost).to_have_css("font-size", "10px")
    expect(card_cost).to_have_css("text-align", "center")
    assert stage_box(stage, card_cost) == [707, 454, 40, 16]
    tip = deck.locator("#lobby-deck-cost-tooltip")
    card_box = card_cost.bounding_box()
    assert card_box
    page.mouse.move(card_box["x"] + 20, card_box["y"] + 8)
    expect(tip).to_be_hidden()
    tooltip_bounds = {}
    for category, kind in (("weapon", 0), ("event", 2)):
        _, master, cost = next(row for row in slot_costs if row[0] == kind)
        deck.locator(f"#lobby-deck-tab-{category}").click()
        weapon = deck.locator(f'#lobby-deck-party button[data-slot-inventory-id][data-card-id="{master}"]')
        expect(weapon).to_be_visible(timeout=TIMEOUT)
        weapon.click()
        field = deck.locator("#lobby-deck-slot-cost")
        expect(field).to_have_text(str(cost))
        assert stage_box(stage, field) == [636, 378, 125, 16]
        field.hover(position={"x": 118, "y": 8})
        expect(tip).to_be_visible(timeout=TIMEOUT)
        assert tip.inner_text() == "卡片的牌組需求值。\n影響牌組編輯。"
        # The Flex ToolTip stops at the stage edge and its face 3 px inside it; the face starts at cursor + (14, 23).
        page.wait_for_function("""() => Math.abs(document.getElementById('lobby-deck-cost-tooltip').getBoundingClientRect().right
          - document.getElementById('stage').getBoundingClientRect().right + 3) < 1""", timeout=TIMEOUT)
        bounds = stage_box(stage, tip)
        assert abs(bounds[0] + bounds[2] - 777) < 1 and bounds[1] == 409 and bounds[3] == 42, bounds
        capture(stage, args.screens, f"native-deck-{category}-cost-tooltip.png", animations="allow")
        tooltip_bounds[category] = bounds
        page.mouse.move(10, 10)
        expect(tip).to_be_hidden()
    deck.locator("#lobby-deck-tab-character").click()
    close_hall(stage, "deck", deck)
    assert wire_since(page, checkpoint) == trace and read() == before
    return {"keptRoster": [row[1] for row in roster], "fullPartyDropReturnedSilently": True,
            "cost": {"total": expected_total, "memberCosts": [8, 8, 8], "tooltips": tooltip_bounds},
            "sidebarFlip": sidebar, "unmodified": trace}


def check_deck_equipped(page, stage, args, read):
    before = read()
    roster = equipped_roster(before)
    owned_slots = [row for row in before["slots"] if row[0] == "Deck 1"]
    assert {row[2:] for row in owned_slots} == {(0, 208, 0, 0), (2, 1, 0, 0), (2, 17, 1, 1), (0, 1, 2, 0), (2, 9, 2, 0)}
    moving_slots = sorted((row for row in owned_slots if row[4] != 1), key=lambda row: (row[2], row[4], row[5], row[1]))
    moved_slots = {row[1]: (*row[:4], 2 - row[4], row[5]) for row in moving_slots}
    first, middle, last = [row[1] for row in roster]
    hold_event_colors = args.case == "deck-selector-event-pending"
    event_catalog = re.compile(r"/api/deck-character-catalog\?(?:[^#]*&)?eventIds=")
    held_catalog = []
    if hold_event_colors:
        page.route(event_catalog, lambda route: held_catalog.append(route))
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")

    def check_positions(positions):
        for inventory_id, position in zip((first, middle, last), positions, strict=True):
            expect(party_inventory(deck, inventory_id)).to_have_attribute("data-deck-position", str(position))

    check_positions((0, 1, 2))
    checkpoint = wire(page)
    first_card = party_inventory(deck, first)
    if hold_event_colors:
        origin = stage.bounding_box()
        assert origin and (origin["width"], origin["height"]) == (780, 680)

        def click(x, y):
            page.mouse.click(origin["x"] + x, origin["y"] + y)

        def settle_index(index):
            expect(deck).to_have_attribute("data-deck-index", str(index))
            deck.locator("#lobby-deck-party").evaluate(
                "party => Promise.allSettled(party.getAnimations({subtree: true}).map(animation => animation.finished))")

        click(48, 644)
        settle_index(2)
        click(338, 43)
        expect(deck).to_have_attribute("data-category", "event")
        click(16, 644)
        settle_index(1)
        for category, y in (("weapon", 522), ("event", 570), ("character", 474)):
            click(432, y)
            expect(deck).to_have_attribute("data-category", category)
            capture(stage, args.screens, f"native-deck-event-held-{category}.png", animations="allow")
        assert held_catalog and deck.get_attribute("data-slot-browse") != "ready"
        expect(first_card).to_have_attribute("data-draggable-card", "true")
        drag(page, stage, first_card, 360, 540)
        expect(deck).to_have_attribute("data-edit-state", "rejected")
        expect(deck.locator("#lobby-deck-status")).to_have_text("此角色或目標位置的裝備資料需先確認。")
        check_positions((0, 1, 2))
        assert read() == before and wire_since(page, checkpoint) == {"sent": [], "replies": []}
        capture(stage, args.screens, "native-deck-event-held-equipped-drop-rejected.png", animations="allow")
        with page.expect_response(lambda response: event_catalog.search(response.url) and response.ok):
            for route in held_catalog:
                route.continue_()
        page.unroute(event_catalog)
        expect(deck).to_have_attribute("data-slot-browse", "ready", timeout=TIMEOUT)

    drag(page, stage, first_card, 360, 540)
    expect(deck).to_have_attribute("data-edit-state", "draft")
    check_positions((2, 1, 0))
    expect(first_card).to_have_css("transform", "none")
    expect(party_inventory(deck, last)).to_have_css("transform", "none")
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before
    capture(stage, args.screens, "32-native-deck-equipped-draft.png", animations="allow")

    commands = [packet(5, "iii", first, 1, 2), packet(5, "iii", last, 1, 0)]
    commands.extend(packet(6, "bIbbb", row[2], row[1], 1, 2 - row[4], row[5]) for row in moving_slots)
    held = []
    trace = save_deck_edit(page, stage, deck, commands, first_card, on_held=lambda: held.append(read()))
    assert held[0]["slots"] == held[1]["slots"] == before["slots"]
    expected_slots = list(before["slots"])
    for changed, state in zip(moving_slots, held[2:], strict=True):
        expected_slots[expected_slots.index(changed)] = moved_slots[changed[1]]
        assert state["slots"] == expected_slots, state
    saved = read()
    expected_cards = set(before["cards"]) - {roster[0], roster[2]} | {("Deck 1", first, 21, 2), ("Deck 1", last, 31, 0)}
    assert set(saved["cards"]) == expected_cards and saved == dict(before, cards=saved["cards"], slots=expected_slots), saved
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    check_positions((2, 1, 0))
    assert read() == saved
    capture(stage, args.screens, "33-native-deck-equipped-saved.png", animations="allow")
    close_hall(stage, "deck", deck)
    return {"reorder": trace, "partyBefore": [first, middle, last], "partyAfter": [last, middle, first],
            **({"heldEventCatalogRequests": [route.request.url for route in held_catalog]} if hold_event_colors else {}),
            "equipmentBefore": owned_slots, "equipmentAfter": [row for row in expected_slots if row[0] == "Deck 1"]}


def check_deck_slot_browse(page, stage, args, read):
    before = read()
    equipped_roster(before)
    checkpoint = wire(page)
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-deck-index", "1")
    art = deck.locator('#lobby-deck-chrome img[src$="/lobby-deck-art/background.png"]')
    expect(art).to_be_visible()
    assert art.evaluate("image => image.complete && image.naturalWidth === 760 && image.naturalHeight === 680")
    binder = deck.locator("#lobby-deck-binder")
    party = deck.locator("#lobby-deck-party .lobby-deck-main-case")
    details = deck.locator("#lobby-deck-slot-details")

    def check_face(card):
        painted = card.locator("canvas.lobby-deck-card-face")
        expect(painted).to_be_visible(timeout=TIMEOUT)
        assert painted.evaluate("""canvas => canvas.getContext('2d').getImageData(
            Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data[3] > 0""")

    def inspect(card, table, card_id):
        ((name, cost, caption),) = query(args.database, f"SELECT name, card_cost, caption FROM {table} WHERE id = ?", card_id)
        card.click()
        expect(card).to_have_attribute("aria-pressed", "true")
        name_field = details.locator("#lobby-deck-slot-name")
        expect(name_field).to_be_visible()
        expect(name_field).to_have_text(name)
        expect(details.locator("#lobby-deck-slot-cost")).to_have_text(str(cost))
        expect(details.locator("#lobby-deck-slot-caption")).to_have_text(caption)
        check_face(deck.locator("#lobby-deck-preview"))
        return name

    evidence = {}
    for index, (tab_name, kind, table, binder_id, equipped_id, used_id, total) in enumerate((
        ("weapon", 0, "weapon_cards", 2, 208, 208, 2),
        ("event", 2, "event_cards", 9, 9, 17, 3),
    )):
        tab = deck.locator(f"#lobby-deck-tab-{tab_name}")
        tab.click()
        expect(tab).to_have_attribute("aria-pressed", "true")
        owned = [row for row in before["slots"] if row[2] == kind]
        copies = [row[1] for row in owned if row[0] == "Binder" and row[3] == binder_id]
        equipped = [row for row in owned if row[0] == "Deck 1"]
        assert len(copies) == 2 and sum(row[3] == binder_id for row in owned) == total
        assert len(equipped) == (2 if kind == 0 else 3)
        expect(party.locator("[data-slot-inventory-id]")).to_have_count(len(equipped))
        for _, inventory, _, card_id, position, slot in equipped:
            card = party.locator(f'[data-slot-inventory-id="{inventory}"][data-card-id="{card_id}"]')
            expect(card).to_have_attribute("data-deck-position", str(position))
            expect(card).to_have_attribute("data-card-position", str(slot))
            check_face(card)
            expected = [143 + 89 * position, 463, 84, 120] if kind == 0 else [
                142 + 89 * position + 30 * (slot % 3), 468.5 + 65 * (slot // 3), 28, 43,
            ]
            assert stage_box(stage, card) == expected, (card_id, stage_box(stage, card), expected)

        # The authored numeric sort promotes the second Weapon #2 in this stock roster.
        representative = copies[1] if kind == 0 else copies[0]
        free_card = binder.locator(f'[data-card-id="{binder_id}"][data-slot-inventory-id="{representative}"]')
        expect(free_card).to_have_attribute("data-free-copies", "2")
        expect(free_card.locator(".lobby-deck-card-copies")).to_have_text(f"2/{total}")
        check_face(free_card)
        assert stage_box(stage, free_card) == [112, 55, 84, 120]
        used_group = binder.locator(f'[data-card-id="{used_id}"]')
        expect(used_group).to_have_attribute("data-free-copies", "0")
        expect(used_group.locator(".lobby-deck-card-copies")).to_have_text("0/1")
        expect(used_group).not_to_have_attribute("data-slot-inventory-id", re.compile(r"\d+"))
        expect(used_group).to_have_css("opacity", "0.3")

        binder_name = inspect(free_card, table, binder_id)
        capture(stage, args.screens, f"{34 + 3 * index}-native-deck-{tab_name}-binder.png", animations="allow")
        equipped_card = party.locator(f'[data-card-id="{equipped_id}"]')
        equipped_name = inspect(equipped_card, table, equipped_id)
        expect(free_card).to_have_attribute("aria-pressed", "false")
        capture(stage, args.screens, f"{35 + 3 * index}-native-deck-{tab_name}-equipped.png", animations="allow")
        deck.locator("#lobby-deck-next").click()
        expect(deck).to_have_attribute("data-deck-index", "2")
        # The name is the rename field (Flash DeckEditor name TextInput); the number sits before it.
        expect(deck.locator("#lobby-deck-name > span")).to_have_text("2. ")
        expect(deck.locator("#lobby-deck-name input")).to_have_value("Deck 2")
        expect(party.locator("[data-slot-inventory-id]")).to_have_count(0)
        expect(free_card.locator(".lobby-deck-card-copies")).to_have_text(f"2/{total}")
        assert read() == before
        capture(stage, args.screens, f"{36 + 3 * index}-native-deck-{tab_name}-empty.png", animations="allow")
        deck.locator("#lobby-deck-previous").click()
        expect(deck).to_have_attribute("data-deck-index", "1")
        expect(party.locator("[data-slot-inventory-id]")).to_have_count(len(equipped))
        evidence[tab_name] = {"binder": binder_name, "equipped": equipped_name, "copies": f"2/{total}", "deckTwoPhysicalCount": 0}

    close_hall(stage, "deck", deck)
    trace = wire_since(page, checkpoint)
    assert trace == {"sent": [], "replies": []} and read() == before, trace
    return {"tabs": evidence, "unmodified": trace}


def check_deck_slot_edit(page, stage, args, read):
    before = read()
    equipped_roster(before)

    def slot_rows(location, kind, definition):
        return [row for row in before["slots"] if (row[0], row[2], row[3]) == (location, kind, definition)]

    reserve_weapon, weapon = slot_rows("Binder", 0, 2)
    event, reserve_event = slot_rows("Binder", 2, 9)
    (white_event,) = slot_rows("Binder", 2, 33)
    (old_weapon,) = slot_rows("Deck 1", 0, 208)
    (old_event,) = slot_rows("Deck 1", 2, 17)
    assert old_weapon[4:] == (0, 0) and old_event[4:] == (1, 1)

    checkpoint = wire(page)
    deck = open_hall(stage, "deck", "#lobby-deck-view")
    expect(deck).to_have_attribute("data-slot-browse", "ready", timeout=TIMEOUT)
    expect(deck).to_have_attribute("data-deck-index", "1")
    binder = deck.locator("#lobby-deck-binder")
    party = deck.locator("#lobby-deck-party .lobby-deck-main-case")
    member_cost = deck.locator(".lobby-deck-member-cost").first
    weapon_tab = deck.locator("#lobby-deck-tab-weapon")
    event_tab = deck.locator("#lobby-deck-tab-event")

    def card(area, row):
        return area.locator(f'[data-slot-inventory-id="{row[1]}"]')

    def equipped(row, seat, position):
        current = card(party, row)
        expect(current).to_have_attribute("data-deck-position", str(seat))
        expect(current).to_have_attribute("data-card-position", str(position))
        return current

    def expect_draft_only():
        expect(deck).to_have_attribute("data-edit-state", "draft")
        assert wire_since(page, checkpoint) == {"sent": [], "replies": []}
        assert read() == before

    expect(member_cost).to_be_visible()
    weapon_tab.click()
    # DeckArea.loadDeckData revealed the occupied rows on the character tab; a tab change alone keeps them.
    expect(member_cost).to_be_visible()
    incoming_weapon = binder.locator('[data-slot-kind="0"][data-card-id="2"]')
    expect(incoming_weapon).to_have_attribute("data-slot-inventory-id", str(weapon[1]))
    expect(incoming_weapon).to_have_attribute("data-draggable-card", "true")
    equipped(old_weapon, 0, 0)
    for x, y in ((710, 140), (180, 540)):
        drag(page, stage, incoming_weapon, x, y)
        expect(incoming_weapon).to_be_visible()
        expect(incoming_weapon).to_have_css("opacity", "1")
        expect(card(party, weapon)).to_have_count(0)
        expect(deck).not_to_have_attribute("data-edit-state", "draft")
        assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before

    drag(page, stage, card(party, old_weapon), 270, 180)
    expect_draft_only()
    expect(card(binder, old_weapon)).to_be_visible()
    expect(card(party, old_weapon)).to_have_count(0)
    expect(incoming_weapon).to_have_attribute("data-slot-inventory-id", str(weapon[1]))
    drag(page, stage, incoming_weapon, 180, 540)
    expect_draft_only()
    equipped(weapon, 0, 0)
    expect(card(binder, reserve_weapon).locator(".lobby-deck-card-copies")).to_have_text("1/2")
    capture(stage, args.screens, "41-native-deck-weapon-edit-draft.png", animations="allow")

    event_tab.click()
    expect(member_cost).to_be_visible()
    incoming_white = card(binder, white_event)
    expect(incoming_white).to_have_attribute("data-draggable-card", "true")
    drag(page, stage, incoming_white, 180, 540)
    expect(incoming_white).to_be_visible()
    expect(incoming_white).to_have_css("opacity", "1")
    expect(card(party, white_event)).to_have_count(0)
    assert wire_since(page, checkpoint) == {"sent": [], "replies": []} and read() == before
    drag(page, stage, incoming_white, 270, 540)
    equipped(white_event, 1, 0)
    equipped(old_event, 1, 1)
    expect_draft_only()
    drag(page, stage, card(binder, event), 180, 540)
    equipped(event, 0, 1)
    expect(card(binder, reserve_event).locator(".lobby-deck-card-copies")).to_have_text("1/3")
    expect_draft_only()
    drag(page, stage, card(party, old_event), 270, 180)
    expect(card(party, old_event)).to_have_count(0)
    expect(card(binder, old_event)).to_be_visible()
    expect_draft_only()
    capture(stage, args.screens, "42-native-deck-event-edit-draft.png", animations="allow")

    moves = ((old_weapon, 0, 0, 2), (weapon, 1, 0, 0), (white_event, 1, 1, 0), (event, 1, 0, 1),
             (reserve_event, 0, 0, 1), (old_event, 0, 0, 2))
    commands = [packet(6, "bIbbb", row[2], row[1], index, seat, position) for row, index, seat, position in moves]
    held = []
    trace = save_deck_edit(page, stage, deck, commands, card(party, event), on_held=lambda: held.append(read()))
    expected_slots = {row[1]: row for row in before["slots"]}
    for (row, index, seat, position), state in zip(moves, held, strict=True):
        expected_slots[row[1]] = ("Binder" if index == 0 else "Deck 1", *row[1:4], seat, position)
        assert set(state["slots"]) == set(expected_slots.values()) and state == dict(before, slots=state["slots"]), state
    assert read() == held[-1]

    deck = open_hall(stage, "deck", "#lobby-deck-view")
    weapon_tab.click()
    equipped(weapon, 0, 0)
    expect(card(binder, old_weapon)).to_be_visible()
    capture(stage, args.screens, "43-native-deck-weapon-edit-saved.png", animations="allow")
    event_tab.click()
    equipped(white_event, 1, 0)
    equipped(event, 0, 1)
    expect(card(binder, old_event)).to_be_visible()
    capture(stage, args.screens, "44-native-deck-event-edit-saved.png", animations="allow")
    close_hall(stage, "deck", deck)
    assert read() == held[-1]
    return {"save": trace, "before": before["slots"], "after": held[-1]["slots"]}


def check_mutations(page, args):
    ((player_id, flags),) = player(args.database, args.user)
    (profile,) = avatar(args.database, player_id)
    assert flags == 0
    def read():
        return snapshot(args, profile[0], player_id)

    seeded = read()
    starting_gems = 2000 if args.case in ("reorder-coin", "deck-reorder", "shop-coin", "equipped-character",
                                         "deck-equipped", "deck-selector-event-pending", "deck-remove-equipped", "deck-monster-first", "shop-character", "slot-browse",
                                         "deck-slot-browse", "shop-character-focus", "slot-edit", "deck-clear-sole-equipped",
                                         "deck-clear-mixed", "deck-selector-character-pending") else 1000
    if args.case in ("clothes-potion", "shop-clothes", "darkroom-item", "darkroom-item-pending",
                     "clothes-purchase-full-ap", "shop-clothes-purchase", "darkroom-item-full-ap",
                     "body-accessory-record-friend", "shop-body-accessories", "darkroom-record-friend",
                     "shop-drawers-darkroom-ap", "shop-quote-drawers", "shop-quantity-drawers", "shop-pending-drawers",
                     "darkroom-ap-expiry"):
        starting_gems = 6000
    assert seeded["currency"] == [(starting_gems, 1)] and not seeded["draws"], "Use a fresh mutation fixture"
    assert not any(state == 1 for _, state in seeded["payments"]), "Use a fixture without an undelivered payment"
    origin = f"http://127.0.0.1:{args.port}"
    observe_mutations(page, origin)
    password = args.password_file.read_text().rstrip("\r\n")
    social = args.case in ("body-accessory-record-friend", "darkroom-record-friend",
                           "shop-drawers-darkroom-ap", "shop-quote-drawers", "shop-quantity-drawers", "shop-pending-drawers",
                           *SHOP_DECK_CASES)
    stage, core, errors = open_quest_fixture(page, origin, player_id, args.user, password, startup_records=True,
                                            lobby_record=social, lobby_friends=social)
    initial_peers = tuple(core)
    assert page.evaluate(f"Boolean({TRACE})"), "The QA codec did not initialize"
    track_sends(page)
    suites = {
        "shop": check_shop, "darkroom": check_darkroom, "deck": check_deck,
        "shop-event": check_shop_event, "darkroom-tiers": check_darkroom_tiers, "darkroom-short": check_darkroom_short,
        "deck-remove": check_deck_remove, "deck-reorder": check_deck_reorder, "shop-coin": check_shop_coin,
        "deck-equipped": check_deck_equipped, "deck-selector-event-pending": check_deck_equipped,
        "deck-selector-character-pending": check_deck_selector_character_pending,
        "deck-monster-first": check_deck_monster_first, "shop-character": check_shop_character,
        "deck-remove-equipped": check_deck_remove_equipped, "deck-remove-sole": check_deck_remove_sole,
        "deck-clear-sole-equipped": check_deck_clear_sole_equipped, "deck-clear-mixed": check_deck_clear_mixed,
        "deck-slot-browse": check_deck_slot_browse, "shop-character-focus": check_shop_character_focus,
        "slot-edit": check_deck_slot_edit,
        "shop-clothes": check_shop_clothes, "darkroom-item": check_darkroom_item,
        "darkroom-item-pending": check_darkroom_item_pending,
        "shop-clothes-purchase": check_shop_clothes_purchase, "darkroom-item-full-ap": check_darkroom_item_full_ap,
        "shop-body-accessories": check_shop_body_accessories, "darkroom-record-friend": check_darkroom_record_friend,
        "shop-drawers-darkroom-ap": check_shop_drawers_darkroom_ap,
        "shop-quote-drawers": check_shop_quote_drawers, "darkroom-ap-expiry": check_darkroom_ap_expiry,
        "shop-pending-drawers": check_shop_pending_drawers,
        "shop-quantity-drawers": check_shop_quantity_drawers, "shop-premium": check_shop_premium,
        "shop-premium-types": check_shop_premium_types,
        "shop-deck-controls": check_shop_deck_controls,
        "shop-deck-cold-controls": check_shop_deck_controls,
        "shop-deck-scroll-controls": check_shop_deck_controls,
        "deck-scroll-drag": check_deck_scroll_drag,
        "deck-catalog-retry": check_deck_scroll_drag,
        "deck-side-card-drag": check_deck_side_card_drag,
    }
    groups = {
        "all": ("shop", "darkroom", "deck"), "commerce": ("shop", "darkroom"),
        "extended": ("shop-event", "darkroom-tiers", "deck-remove"),
        "reorder-coin": ("deck-reorder", "shop-coin", "darkroom"),
        "equipped-character": ("deck-monster-first", "deck-equipped", "shop-character"),
        "slot-browse": ("deck-slot-browse", "shop-character-focus"),
        "clothes-potion": ("shop-clothes", "darkroom-item-pending", "darkroom-item"),
        "clothes-purchase-full-ap": ("shop-clothes-purchase", "darkroom-item-full-ap"),
        "body-accessory-record-friend": ("shop-body-accessories", "darkroom-record-friend", "darkroom-item-pending"),
    }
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
    parser.add_argument("--case", choices=("all", "commerce", "shop", "darkroom", "deck", "extended",
                                          "shop-event", "darkroom-tiers", "darkroom-short", "deck-remove",
                                          "reorder-coin", "shop-coin", "deck-reorder", "equipped-character",
                                          "deck-equipped", "deck-selector-event-pending", "deck-remove-equipped", "deck-remove-sole", "deck-monster-first",
                                          "deck-clear-sole-equipped", "deck-clear-mixed",
                                          "deck-selector-character-pending",
                                          "shop-character", "slot-browse",
                                          "deck-slot-browse", "shop-character-focus", "slot-edit", "clothes-potion",
                                          "shop-clothes", "darkroom-item", "darkroom-item-pending",
                                          "clothes-purchase-full-ap", "shop-clothes-purchase", "darkroom-item-full-ap",
                                          "body-accessory-record-friend", "shop-body-accessories", "darkroom-record-friend",
                                          "shop-drawers-darkroom-ap", "shop-quote-drawers", "shop-quantity-drawers",
                                          "shop-pending-drawers",
                                          "darkroom-ap-expiry", "shop-premium", "shop-premium-types", "deck-scroll-drag", "deck-catalog-retry", "deck-side-card-drag",
                                          *SHOP_DECK_CASES), default="all",
                        help="Use the matching Ruby seed mode.")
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
            fractional_origin = args.case == "shop-pending-drawers"
            dpr = 1.25 if fractional_origin or args.case in SHOP_DECK_CASES else 1
            page = browser.new_page(viewport={"width": 780, "height": 680}, device_scale_factor=dpr,
                                    reduced_motion="reduce" if args.reduced_motion else "no-preference")
            check_mutations(page, args)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
