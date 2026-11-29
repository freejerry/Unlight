#!/usr/bin/env python3
"""Export the Traditional Chinese Flash ShopView display list and bundled shop catalog."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
from struct import unpack_from

from extract_battle_card_art import CARD_VIEW, EVENTS, MARKS, render
from extract_character_card_art import DisplayList, REVISION, bitmap, checked_source
from extract_lobby_main_item_art import hit_rect, lighten, source_art
from extract_lobby_record_art import CONST_DATA_DIGEST, CONST_DATA_SOURCE, const_rows
from extract_quest_bonus_item_art import button_records
from extract_quest_detail_art import TWIPS, authored_primitives, png_bytes, rasterize, timeline
from source_stage_art import tags


SHOP = "data/image/shop"
SOURCES = {
    "shop_ch": "102801443d4207e4df7a1de8f0b36632c7bfb691a4bc2de1eca04fa992f9ae54",
    "shopitem_panel_ch": "29334a304399dcc5a60ba10deb18f30a32260c38c634f8cd9dcda434a1945fc2",
    "btn_item": "3ed00618ef83617a2e6afddcaf722cdcc140d29c061c7c6f7005fe9115886600",
    "btn_card": "2f84caf333273ebf692cd4bdcb76399e7a1867ddea4e6d72324b0f04253e0f2a",
    "btn_body": "140adc523e8899c59cc87591274e19cd07d936414ecbe8009c73c1926b38186d",
    "btn_cloth": "dd47f4a3d44e38c61fd020c4416ab017afe9d30d1cf3c13722ce6abb0f9fd416",
    "btn_acc": "01a5c37b6808c24ce0c92c75739fa98a141e462b84b02ff95e23420fdf163245",
    "btn_premiere": "d29a2ad47375a14ee71fb285967258973a14e815f128a54ffd56cc59bbfaf358",
    "shopitem_base": "89f29dd4486772198e869293f7fe289a6f002bd7b7d9f79e6416d68ac32a2db7",
    "fit_reset_ch": "ae846f81d22d251f36ef98750cf163913fa492251ffba0e2ac8dd8b8323b8b42",
    "shop_buy": "b191289776157afdef7d5f7dc441f7d3159a128dac6b3051046bdbe7fcb61386",
}
CATEGORIES = (
    ("items", "item", "a"), ("cards", "card", "e"), ("body", "body", "b"),
    ("clothes", "cloth", "c"), ("accessories", "acc", "d"), ("premium", "premiere", "z"),
)
CARD_FRAME = ("data/image/item_cardframe.swf", "ccc9f157c5cabcf205d290a96911436882ff9b2942bde277ea53dd21baf1383e")
COIN_PRICE = ("data/image/shop/coin_price.swf", "7682dcc3065f58bba4b71e24738f21f387ac17ac5d29654a61f5aa107c9873e8")
EVENT_SOURCES = EVENTS | {f"card_ev_{name}.swf": (f"public/image/card_event/card_ev_{name}.swf", pin)
                          for name, pin in {
    "050": "1d9dc72961acb4f0706ace69ea14a5517e9756382a262cde5344867e924853fd",
    "120": "8034e21c9b302cb0d3bd2d030a897198147409b49d30afe7ddd6b2b50f6e3710",
    "140": "3262dedf9d7eb12997c491b7548aea4101c1b6e365af3a5518e4fab71eb8cf07",
    "501": "19bac364cbf881da4533f02d207bbaece7e9249f58f543dbf02edd8abee7c57e",
    "520": "bd44ec3bce66e81394290d12f5460b287a188818ad24065b9e676158450305c2",
    "505": "aa4a4626f21b5630866afed2b948ce51a6a166a890657f58f8912121aa0824bc",
    "506": "7fd2d4435a7a1680d0585febd571a5f40dc06fbcff5235fb35debc94689434e7",
    "521": "aa1545e9c2f880e091807261953e4986cffbf5193b1c7e34a910429684afd9bd",
    "522": "9ffdfcc89410b7c44e573c00a5879e7392182b8a7073d329e428f74078ca9ade",
}.items()}
WEAPON_SOURCES = {
    "a000": "0d2b7cfdc2537ccdb63fa28e351bc7cea643129b329aaa1f14506f68c0f7a74f",
    "b000": "9b119783d161b69b3a7265b2b0f04984bd06e214b7c2e04965c8eadf260ee1bc",
    "c000": "d355960b10cb0ebad7d82458f2db7cfd0d0f7aba59c9aa0f986ab88dd8655a8b",
    "a001": "49626b3eb67abc4ca79a730b0515c7f347a3409a9be83aac709e0f0c89ab3df3",
    "b001": "7a5ec8487bdaeb0de3336e840d2a13d52f244adec57f8adcd0804becb4f269c2",
    "c001": "9668ae2a8875f87690e142fb97ad2453455a76329685f681f1283a37ff4f7ebf",
    "f000": "0befc799fbc1d9071d6054beee33dbb926ee04fbbdb2496a7c94b96b4d83896f",
    "g000": "423f4b8f90d9d68ae7ddc9222a370da4bc5114f25d527bbdbb05e4c8c9214d06",
    "h000": "1d6504f6b25f85a4681ed6d3eacc5a55ba2386f372b6ac39ec9d5b26a3d79def",
}
PREMIUM_WEAPON_SOURCES = {
    "a001": "4771008a6f46a732e0294bd31c2447dcfa13b6ad71425f636687d44afae6c3c0",
    "c001": "5156dcd7cf2545dda4faa9812c055f84d0042618bfec7ab8974c8fc438df5acc",
    "d001": "89161d0c3c0d353a8726b93f860a44a44cb85ba93b73e7531dbe32e316977f59",
    "k001": "1ece671b643d44a001119d699d4e236f85c0a6076284d32be9d1a0ee165904e2",
    "l001": "1bca2e56de73381d3732cc08d4f89c506a6c9df8169aa0b62b17839a3a881384",
    "o001": "7d53d8bcd4401d48330f0f3009b455ded1bf263e765befe0dc2775516c48da61",
    "p001": "4076841f86c8a7baf98c7421b7b7ed9a95e6d8e4b5abf63108689c3fb7af0525",
}


def at(layer, x, y):
    return layer | {"x": layer["x"] + x, "y": layer["y"] + y}


def translate_button(button, x, y):
    a, b, w, h = button["hit"]
    return {state: at(layer, x, y) for state, layer in button.items() if state != "hit"} | {
        "hit": [a + x, b + y, w, h],
    }


def catalogue(source_path):
    source = checked_source(source_path.parent, (source_path.name, CONST_DATA_DIGEST)).read_text()
    raw = re.search(r"public static const SHOP_DATA:Array\s*=\s*\[\n(.*?)\n\s*\];", source, re.DOTALL)[1]
    (shop_type, rows), = (json.loads(line.strip().rstrip(",")) for line in raw.splitlines() if line.strip())
    if shop_type != 0:
        raise ValueError("Unexpected shop type in published Traditional Chinese catalog")
    masters = [{row[0]: row for row in const_rows(source, table)} for table in (
        "AVATAR_ITEM", "AVATAR_PART", "EVENT_CARD", "WEAPON_CARD", "CHARA_CARD",
    )]
    actions = {row[0]: row for row in const_rows(source, "ACTION_CARD")}
    products = []
    premium = []
    for kind, id, price, *rest in rows:
        coins = rest[:6]
        if kind not in range(len(masters)):
            continue
        row = masters[kind][id]
        category = "cards"
        if kind == 0:
            category, subtab, caption = "items", row[3], row[9]
        elif kind == 1:
            genre, subtab = divmod(row[3], 10)
            category, caption = ("body", "clothes", "accessories")[genre], row[11]
        elif kind == 2:
            subtab, caption = 3, row[8]
        elif kind == 3:
            subtab, caption = 1, row[6]
        else:
            subtab, caption = 0, row[14]
        product = {"kind": kind, "id": id, "category": category, "subtab": subtab, "name": row[1],
                   "caption": caption, "price": price, "coins": coins, "viewFrame": rest[6]}
        if kind == 2:
            action_id, ut, uv, lt, lv, event_no, image, caption = actions[row[2]]
            product["action"] = {"id": action_id, "upper": {"type": ut, "value": uv},
                                 "lower": {"type": lt, "value": lv}, "image": image, "eventNo": event_no,
                                 "caption": caption}
            product["color"] = row[4]
        if kind == 3:
            product["weaponImage"] = row[5]
        if kind == 4:
            product["character"] = dict(zip(
                ("id", "name", "abName", "level", "hp", "ap", "dp", "rarity", "deckCost", "slot"), row[:10],
                strict=True,
            )) | {"kind": row[21]}
        if coins[5] > 0:
            product.update(category="premium", subtab=(0, 1, 3, 3, 2)[kind])
            # The original appends Body, Clothes, then Accessories, and Event before Weapon in ETC.
            premium.append((row[3] // 10 if kind == 1 else 0, product))
        else:
            products.append(product)
    premium.sort(key=lambda entry: (entry[1]["subtab"], entry[1]["kind"], entry[0]))
    products.extend(product for _, product in premium)
    coin_items = [masters[4][id][1] for id in (10001, 10002, 10003, 10004, 10005, 10011)]
    return {"shopType": shop_type, "source": CONST_DATA_SOURCE, "sourceSha256": CONST_DATA_DIGEST,
            "sourceRows": len(rows), "coinNames": coin_items, "products": products}


def extract_cards(assets, swfdump, publish, catalog):
    movie = DisplayList(checked_source(assets, CARD_FRAME), swfdump)
    normal_and_color_frames = {0: 4} | {color: 8 + color for color in range(1, 8)}
    frames = {}
    for color, frame in normal_and_color_frames.items():
        image = movie.render(frame, (168, 240), skip=("rare",))
        if not image.getbbox():
            raise ValueError(f"Missing original shop card frame: {frame}")
        file = f"card-frame-{color}.png"
        publish(file, png_bytes(image), CARD_FRAME, sourceFrame=frame)
        frames[color] = {"file": file, "x": 0, "y": 0, "width": image.width, "height": image.height}
    weapons = {}
    for family, prefix, pins in (("b", "weapon", WEAPON_SOURCES), ("f", "weapon-premium", PREMIUM_WEAPON_SOURCES)):
        for shape, pin in pins.items():
            name = f"item_{family}_{shape}.swf"
            source, _, draw, _ = source_art(
                assets, swfdump, (f"public/image/card_weapon/{name}", pin), publish, dump_options=(),
            )
            _, placements = next(timeline(source.root))
            weapons[name] = draw(f"{prefix}-{shape}.png", placements, sourceFrame=1)

    events = {}
    movies = {}
    for product in catalog["products"]:
        if product["kind"] != 2:
            continue
        action = product["action"]
        name, frame = action["image"], action["upper"]["value"]
        pin = EVENT_SOURCES[name]
        if name not in movies:
            movies[name] = DisplayList(checked_source(assets, pin), swfdump)
        movie = movies[name]
        art = render(movie, movie.frame(movie.movie, frame), CARD_VIEW, skip=MARKS)
        if not art.getbbox():
            raise ValueError(f"Missing original event card artwork: {name} frame {frame}")
        file = f"event-{product['id']}.png"
        publish(file, png_bytes(art), pin, sourceFrame=frame, sourceActionId=action["id"])
        events[product["id"]] = {"file": file, "x": 56, "y": 57, "width": art.width, "height": art.height}
    return {"cardFrames": frames, "weapons": weapons, "events": events}


def purchase_art(assets, swfdump, publish):
    movie, _, draw, _ = read_shop_art(assets, swfdump, "shop_buy", publish)
    _, placements = next(timeline(movie.root))
    return draw("purchase-balance.png", placements, sourceFrame=1)


def coin_price_art(assets, publish):
    source = checked_source(assets, COIN_PRICE)
    (record,) = [(tag, data) for tag, data in tags(source)
                 if tag == 36 and unpack_from("<H", data)[0] == 1]
    image = bitmap(source, *record)
    if image.size != (12, 12) or not image.getbbox():
        raise ValueError("Unexpected original coin price marker")
    file = "coin-price.png"
    publish(file, png_bytes(image), COIN_PRICE, sourceFrame=1, sourceBitmap=1, sourceShape=2)
    return {"file": file, "x": 0, "y": 0, "width": 12, "height": 12}


def read_shop_art(assets, swfdump, name, publish):
    # Flex's encoder relinks byte-identical definitions in the stock top tab movies.
    # Plain XML retains both definitions, which Movie checks against the original tags.
    return source_art(assets, swfdump, (f"{SHOP}/{name}.swf", SOURCES[name]), publish, dump_options=())


def export_assets(assets, output, swfdump, catalog):
    output.mkdir(parents=True, exist_ok=True)
    provenance = {}

    def publish(file, payload, pin, **metadata):
        (output / file).write_bytes(payload)
        provenance[file] = {"source": pin[0], "sourceSha256": pin[1], "sha256": sha256(payload).hexdigest(), **metadata}

    def source(name):
        return read_shop_art(assets, swfdump, name, publish)

    movie, _, draw, _ = source("shop_ch")
    _, placements = next(timeline(movie.root))
    backdrop = draw("background.png", [p for p in placements if p.get("name") != "sale"], sourceFrame=1)
    _, _, _, fit = source("fit_reset_ch")
    reset = fit("fit-reset", "reset")["up"]

    outer = []
    for index, (key, name, letter) in enumerate(CATEGORIES):
        movie, _, draw, button = source(f"btn_{name}")
        _, placements = next(timeline(movie.root))
        base = [p for p in placements if not p.get("name")]
        selected = draw(f"outer-{key}-selected.png", base, sourceFrame=1)
        art = button(f"outer-{key}", f"btn_{letter}", base) | {"selected": selected}
        outer.append({"key": key} | translate_button(art, 96 * index, 32))

    movie, save, draw, button = source("shopitem_panel_ch")
    _, placements = next(timeline(movie.root))
    panel = draw("panel.png", [p for p in placements if not p.get("name")], sourceFrame=1)
    selected = draw("inner-selected.png", [movie.instance("tab_base_a") | {"matrix": "t0,0"}], sourceFrame=1)
    tab = movie.instance("tab_a")
    states = button_records(movie, tab)
    up = draw("inner-up.png", states["up"], sourceStates=["up"])
    (hover,) = states["over"]

    def blended(file, background, highlight, **metadata):
        crop = (0, 0, 96 * TWIPS, 32 * TWIPS)
        rear, rear_shapes = authored_primitives(movie, [background], preserve_stroke_alpha=True)
        front, front_shapes = authored_primitives(movie, [highlight], preserve_stroke_alpha=True)
        base, x, y = rasterize(rear, crop)
        effect, _, _ = rasterize(front, crop)
        return save(file, lighten(base, effect), x, y,
                    sourceShapes=rear_shapes + front_shapes, sourceBlendMode=5, **metadata)

    down = blended("inner-down.png", *states["down"], sourceStates=["down"])
    motion = list(timeline(movie.symbol(hover)))
    if len(motion) != 8:
        raise ValueError("Unexpected ShopView subtab hover timeline")
    frames = [blended(f"inner-over-{i}.png", *placements, sourceStates=["over"], sourceFrame=i)
              for i, (_, placements) in enumerate(motion, 1)]
    inner = []
    for index, letter in enumerate("abcde"):
        entry = movie.instance(f"tab_{letter}")
        hit = hit_rect(movie, entry, button_records(movie, entry)["hitTest"])
        x, y = hit[:2]
        inner.append({"hit": hit, "label": [38 + 96 * index, 63, 80, 30],
                      "selected": at(selected, x, y), "up": at(up, x, y), "down": at(down, x, y),
                      "over": at(frames[0], x, y), "hoverFrames": [at(f, x, y) for f in frames]})
    pager = {key: button(f"page-{key}", f"btn_p_{name}") for key, name in (
        ("first", "first"), ("previous", "back"), ("next", "next"), ("last", "end"),
    )}
    purchase = button("purchase", "btn_buy")["up"]
    movie, _, draw, button = source("shopitem_base")
    _, placements = next(timeline(movie.root))
    base = [p for p in placements if not p.get("name")]
    tile = button("tile", "btn_base", base)
    tile["selected"] = draw("tile-selected.png", base, sourceFrame=1)
    balance = purchase_art(assets, swfdump, publish)
    return {
        "assetRevision": REVISION, "background": backdrop, "fitReset": reset, "panel": panel, "purchase": purchase,
        "purchaseBalance": balance, "coinPrice": coin_price_art(assets, publish),
        "outer": outer, "inner": inner, "pager": pager, "tile": tile,
        "grid": {"x": 24, "y": 104, "columns": 5, "rows": 3, "step": 95},
        "sourceFps": 40.8, **extract_cards(assets, swfdump, publish, catalog), "provenance": provenance,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("const_data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--swfdump", default="swfdump")
    args = parser.parse_args()
    catalog = catalogue(args.const_data)
    artwork = export_assets(args.assets, args.output, args.swfdump, catalog)
    for name, data in (("index", artwork), ("catalog", catalog)):
        (args.output / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
