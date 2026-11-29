#!/usr/bin/env python3
"""Check native ShopView files against the original Traditional Chinese shop source."""

import argparse
from collections import Counter
from csv import DictReader
from hashlib import sha256
import json
from pathlib import Path

from PIL import Image

from extract_lobby_shop_art import catalogue


ROOT = Path(__file__).resolve().parents[2]
SHOP_ART = ROOT / "source-login/lobby-shop-art"
TCN_SHOP = ROOT / "app/server/data/csv/tcn/Shops.csv"
COINS = ("coin_0", "coin_1", "coin_2", "coin_3", "coin_4", "coin_ex")


def check_assets(assets, const_data):
    art = json.loads((SHOP_ART / "index.json").read_bytes())
    published = json.loads((SHOP_ART / "catalog.json").read_bytes())
    assert published == catalogue(const_data)
    with TCN_SHOP.open(encoding="utf-8-sig", newline="") as raw_source:
        model = [row for row in DictReader(raw_source) if row["shop_type"] == "0"]
    assert len(model) == published["sourceRows"] == 329
    offers = [row for row in model if not int(row["coin_ex"])]
    products = published["products"]
    assert len(offers) == len(products) == 102
    for offer, product in zip(offers, products, strict=True):
        expected = [int(offer[key]) for key in ("article_kind", "article_id", "price", *COINS)]
        assert expected == [product["kind"], product["id"], product["price"], *product["coins"]]
        assert product["name"] and product["caption"] is not None

    keys = [tab["key"] for tab in art["outer"]]
    assert keys == ["items", "cards", "body", "clothes", "accessories"]
    counts = Counter((p["category"], p["subtab"]) for p in products)
    assert [counts[k, 0] for k in keys] == [2, 7, 0, 4, 0]
    assert counts["body", 3] == 17
    assert counts["cards", 3] == len(art["events"]) == 32
    assert counts["cards", 1] == len(art["weapons"]) == 9
    assert art["grid"] == {"x": 24, "y": 104, "columns": 5, "rows": 3, "step": 95}
    # btn_card has a one-twip inset on its authored hit shape.
    assert [(tab["hit"][0], tab["hit"][1]) for tab in art["outer"]] == [
        (0, 32), (96.05, 32), (192, 32), (288, 32), (384, 32),
    ]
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
    print(f"Verified {len(products)} source ShopView products and {len(art['provenance'])} pinned artwork files.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("const_data", type=Path)
    args = parser.parse_args()
    check_assets(args.assets, args.const_data)
