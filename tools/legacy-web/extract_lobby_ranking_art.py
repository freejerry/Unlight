#!/usr/bin/env python3
"""Extract the Lobby ranking panel of entrance_rank.swf and the rank arrows of rankarrow.swf.

python3 -B tools/legacy-web/extract_lobby_ranking_art.py ASSETS OUTPUT --swfdump /path/to/swfdump
"""

import argparse
from hashlib import sha256
import json
from pathlib import Path

from extract_quest_detail_art import Movie, TWIPS, authored_primitives, png_bytes, rasterize, timeline

PANEL = ("data/image/ranking/entrance_rank.swf", "4fd9cec2feef5acf139a022ef5f7bb968c026aa53d4ef02a370bad5067d9e28e")
ARROW = ("data/image/ranking/rankarrow.swf", "64150ff8de8684e9005b6c749b06e710a7dcd2ef2f27e7cf63a73bc4dc31ff51")
# view.image.ranking.BG: _tabSet order, then the page buttons.
TABS = ("btn_bp_week", "btn_bp_all", "btn_qp_all", "btn_qp_week", "btn_event")
BUTTONS = (*TABS, "btn_back", "btn_next")
# ArrowImage._DIRECTIN_FRAME: the server's arrow value picks one of these frames; -1 hides the arrow.
ARROW_FRAMES = (1, 3, 4, 5)


def extract(assets, output, swfdump):
    output.mkdir(parents=True, exist_ok=True)
    panel = Movie(assets, Path(PANEL[0]).stem, swfdump, pin=PANEL)
    root = next(part for _, parts in timeline(panel.root) for part in parts if part.get("name") == "ranking")
    parts = list(timeline(panel.symbol(root)))[0][1]
    named = {part["name"]: part for part in parts if part.get("name")}
    if not set(BUTTONS) | {"top"} <= named.keys():
        raise ValueError("Unexpected ranking panel instances")
    files, provenance = {}, {}

    def publish(filename, placements):
        pieces, shapes = authored_primitives(panel, [panel.offset(part, root) for part in placements], preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces)
        content = png_bytes(image)
        (output / filename).write_bytes(content)
        provenance[filename] = {"source": PANEL[0], "sourceSha256": PANEL[1], "sha256": sha256(content).hexdigest(), "shapeIds": shapes}
        return {"file": filename, "x": round(x), "y": round(y), "width": image.width, "height": image.height}

    # The frame without the instances BG shows, hides or swaps.
    files["frame"] = publish("ranking-frame.png", [part for part in parts if part.get("name") not in (*BUTTONS, "top")])
    files["top"] = publish("ranking-top.png", [named["top"]])
    files["buttons"] = {}
    for name in BUTTONS:
        states = {state: publish(f"ranking-{name[4:].replace('_', '-')}-{state}.png", [named[name] | {"buttonState": state}])
                  for state in ("up", "over", "down")}
        hit, _ = authored_primitives(panel, [panel.offset(named[name] | {"buttonState": "hitTest"}, root)])
        image, x, y = rasterize(hit)
        files["buttons"][name] = states | {"hit": [round(x), round(y), image.width, image.height]}

    arrow = Movie(assets, Path(ARROW[0]).stem, swfdump, pin=ARROW)
    frames = list(timeline(arrow.root))
    files["arrows"] = {}
    for number in ARROW_FRAMES:
        pieces, shapes = authored_primitives(arrow, frames[number - 1][1], preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces)
        content = png_bytes(image)
        filename = f"ranking-arrow-{number}.png"
        (output / filename).write_bytes(content)
        provenance[filename] = {"source": ARROW[0], "sourceSha256": ARROW[1], "sourceFrame": number,
                                "sha256": sha256(content).hexdigest(), "shapeIds": shapes}
        files["arrows"][str(number)] = {"file": filename, "x": round(x), "y": round(y), "width": image.width, "height": image.height}
    index = {"tabs": list(TABS), **files, "provenance": provenance}
    (output / "ranking.json").write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--swfdump", required=True)
    args = parser.parse_args()
    extract(args.assets, args.output, args.swfdump)


if __name__ == "__main__":
    main()
