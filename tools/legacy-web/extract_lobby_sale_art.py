#!/usr/bin/env python3
"""Extract the Lobby's sale ribbon (Entrance `sale`) and the minchoB glyphs of its remaining-time label.

Usage: python3 -B tools/legacy-web/extract_lobby_sale_art.py ASSETS --mincho-font /path/to/wt004.ttf
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from struct import unpack_from

from extract_character_card_art import FONT_REVISION, FONT_SHA, bitmap, checked_source, write_font
from extract_quest_detail_art import png_bytes
from source_stage_art import tags

REPO = Path(__file__).resolve().parents[2]
OUTPUT = REPO / "source-login/lobby-art"
ENTRANCE = ("data/image/lobby/entrance_ch.swf", "c55eb915e4faf6dee079b6f9c7a20503b06fa4fa4fa3052196c119d5fde3ddd9")
# Entrance._TRANS_AREA_SALE (TCN) around TimeFormat.toString, which also writes "d", "h" and "m".
TIME_GLYPHS = "剩餘時間[]0123456789:dhm-."


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("--mincho-font", type=Path, required=True)
    args = parser.parse_args()
    source = checked_source(args.assets, ENTRANCE)
    images = {unpack_from("<H", data)[0]: bitmap(source, code, data)
              for code, data in tags(source) if code == 36 and unpack_from("<H", data)[0] == 146}
    sale = images[146]
    if sale.size != (192, 24):
        raise ValueError("Unexpected original sale ribbon size")
    content = png_bytes(sale)
    (OUTPUT / "sale.png").write_bytes(content)
    font = OUTPUT / "sale-mincho.woff"
    write_font(args.mincho_font, font, [{"name_tcn": TIME_GLYPHS}])
    sources = json.loads((OUTPUT / "sources.json").read_text(encoding="utf-8"))
    # Root PlaceObject2 of sprite 148 (shape 147, bitmap 146) as `sale` at depth 84, matrix t161,2921 twips.
    sources["layers"]["sale.png"] = {
        "source": ENTRANCE[0], "sourceSha256": ENTRANCE[1], "sourceBitmap": 146, "sourceShape": 147,
        "sourceSprite": 148, "sourceInstance": "sale", "sourceDepth": 84,
        "x": 161 / 20, "y": 2921 / 20, "width": 192, "height": 24, "sha256": sha256(content).hexdigest(),
    }
    sources["layers"]["sale-mincho.woff"] = {
        "source": "res/data/wt004.ttf", "sourceRevision": FONT_REVISION, "sourceSha256": FONT_SHA,
        "glyphs": TIME_GLYPHS, "sha256": sha256(font.read_bytes()).hexdigest(),
    }
    (OUTPUT / "sources.json").write_text(json.dumps(sources, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
