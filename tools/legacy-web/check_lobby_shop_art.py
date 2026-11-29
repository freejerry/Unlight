#!/usr/bin/env python3
"""Check native ShopView files against the original Traditional Chinese shop source."""

import argparse
from collections import Counter
from csv import DictReader
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

from PIL import Image

from extract_character_card_art import decode_card_illustration
from extract_lobby_shop_art import catalogue


ROOT = Path(__file__).resolve().parents[2]
FRONTEND = ROOT / "source-login"
SHOP_ART = FRONTEND / "lobby-shop-art"
TCN_SHOP = ROOT / "app/server/data/csv/tcn/Shops.csv"
PARTS = ROOT / "app/server/data/csv/ja/AvatarParts.csv"
CHARACTERS = ROOT / "app/server/data/csv/ja/CharaCards.csv"
COINS = ("coin_0", "coin_1", "coin_2", "coin_3", "coin_4", "coin_ex")


def offer_tuple(row):
    return tuple(int(row[key]) for key in ("article_kind", "article_id", "price", *COINS))


def product_tuple(row):
    return (row["kind"], row["id"], row["price"], *row["coins"])


def check_premium_resources(assets, art, products):
    inventory = json.loads((FRONTEND / "item-inventory-art/index.json").read_bytes())
    card_art = json.loads((FRONTEND / "card-art/index.json").read_bytes())
    card_sources = json.loads((FRONTEND / "card-art/illustration-sources.json").read_bytes())["files"]
    with CHARACTERS.open(encoding="utf-8-sig", newline="") as source:
        portraits = {row["id"]: row["chara_image"] for row in DictReader(source)}
    for product in products:
        kind, definition = product["kind"], str(product["id"])
        if kind in (0, 1):
            item = inventory[("items", "parts")[kind]][definition]
            icon = item["icon"]
            assert icon, product
            file = icon["url"].removeprefix("/source-login/")
            assert (FRONTEND / file).exists() or file == f"avatar-part-icon/{definition}"
            if kind == 1:
                assert item["durationMinutes"] == 0
        elif kind == 2:
            assert (SHOP_ART / art["events"][definition]["file"]).exists()
        elif kind == 3:
            assert (SHOP_ART / art["weapons"][product["weaponImage"]]["file"]).exists()
        else:
            local = card_art["illustrations"].get(definition)
            if local:
                with Image.open(FRONTEND / "card-art" / local) as portrait:
                    assert portrait.size == (168, 240)
                continue
            ref = portraits[definition]
            source = assets / "public/image" / ref
            assert sha256(source.read_bytes()).hexdigest() == card_sources[ref]
            decoded = decode_card_illustration(source)
            assert decoded, product
            with Image.open(BytesIO(decoded)) as portrait:
                assert portrait.size == (168, 240)


def check_assets(assets, const_data):
    art = json.loads((SHOP_ART / "index.json").read_bytes())
    published = json.loads((SHOP_ART / "catalog.json").read_bytes())
    assert published == catalogue(const_data)
    with TCN_SHOP.open(encoding="utf-8-sig", newline="") as raw_source:
        model = [row for row in DictReader(raw_source) if row["shop_type"] == "0"]
    assert len(model) == published["sourceRows"] == 329
    offers = [row for row in model if not int(row["coin_ex"])]
    products = [row for row in published["products"] if row["category"] != "premium"]
    assert len(offers) == len(products) == 102
    for offer, product in zip(offers, products, strict=True):
        assert offer_tuple(offer) == product_tuple(product)
        assert product["name"] and product["caption"] is not None

    with PARTS.open(encoding="utf-8-sig", newline="") as source:
        part_genres = {row["id"]: int(row["parts_type"]) // 10 for row in DictReader(source)}

    def premium_order(row):
        kind = int(row["article_kind"])
        return ((0, 1, 3, 4, 2)[kind], part_genres[row["article_id"]] if kind == 1 else 0)

    premium_offers = sorted((row for row in model if int(row["coin_ex"]) > 0), key=premium_order)
    premium = [row for row in published["products"] if row["category"] == "premium"]
    assert len(premium_offers) == len(premium) == 227
    assert [offer_tuple(row) for row in premium_offers] == [product_tuple(row) for row in premium]
    assert Counter((row["kind"], row["subtab"]) for row in premium) == {(0, 0): 4, (1, 1): 132, (4, 2): 80, (2, 3): 4, (3, 3): 7}
    assert all(row["name"] and row["caption"] is not None and row["price"] == 0 and row["coins"][:5] == [0] * 5
               for row in premium)
    assert product_tuple(premium[0]) == (0, 38, 0, 0, 0, 0, 0, 0, 1)
    check_premium_resources(assets, art, premium)

    keys = [tab["key"] for tab in art["outer"]]
    assert keys == ["items", "cards", "body", "clothes", "accessories", "premium"]
    counts = Counter((p["category"], p["subtab"]) for p in products)
    assert [counts[k, 0] for k in keys[:-1]] == [2, 7, 0, 4, 0]
    assert counts["body", 3] == 17
    assert counts["cards", 3] == 32 and len(art["events"]) == 36
    assert counts["cards", 1] == 9 and len(art["weapons"]) == 16
    assert art["grid"] == {"x": 24, "y": 104, "columns": 5, "rows": 3, "step": 95}
    # btn_card has a one-twip inset on its authored hit shape.
    assert [(tab["hit"][0], tab["hit"][1]) for tab in art["outer"]] == [
        (0, 32), (96.05, 32), (192, 32), (288, 32), (384, 32), (480, 32),
    ]
    assert art["outer"][-1]["hit"] == [480, 32, 96, 22]
    assert all(len(tab["hoverFrames"]) == 8 for tab in art["inner"])
    assert [products[0]["id"], products[0]["name"], products[0]["price"]] == [1, "精靈之藥", 500]
    balance = art["purchaseBalance"]
    assert (balance["x"], balance["y"], balance["width"], balance["height"]) == (0, 0, 448, 48)

    for file, record in art["provenance"].items():
        target = SHOP_ART / file
        assert sha256(target.read_bytes()).hexdigest() == record["sha256"]
        assert sha256((assets / record["source"]).read_bytes()).hexdigest() == record["sourceSha256"]
        with Image.open(target) as image:
            assert image.mode == "RGBA" and image.getchannel("A").getbbox()
    print(f"Verified {len(products)} ordinary and {len(premium)} Premium ShopView products, "
          f"their resources, and {len(art['provenance'])} pinned artwork files.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("const_data", type=Path)
    args = parser.parse_args()
    check_assets(args.assets, args.const_data)
