#!/usr/bin/env python3
"""Extract the five avatar state icons of avatar_state.swf (view.image.common.AvatarStateImage).

python3 -B tools/legacy-web/extract_avatar_state_art.py ASSETS OUTPUT --swfdump /path/to/swfdump
"""

import argparse
from hashlib import sha256
import json
from pathlib import Path

from extract_quest_detail_art import Movie, authored_primitives, png_bytes, rasterize, timeline

SOURCE = ("data/image/avatar/avatar_state.swf", "2de4b7f1922d28f2b30348718c8d8ccb7c0acfda1e4dfe906d3c58a0cf4367fc")
# AvatarStateImage._typeSet, in the order of EXP_POW, GEM_POW, AP_RECOV, INC_QUEST and SHORTEN_QUEST.
TYPES = ("up_exp", "up_gem", "short_recov_time", "inc_quest_inv", "short_quest_find")


def extract(assets, output, swfdump):
    output.mkdir(parents=True, exist_ok=True)
    movie = Movie(assets, Path(SOURCE[0]).stem, swfdump, pin=SOURCE)
    named = {part["name"]: part for _, parts in timeline(movie.root) for part in parts if part.get("name")}
    if not set(TYPES) <= named.keys():
        raise ValueError("Unexpected avatar state instances")
    icons, provenance = [], {}
    for index, name in enumerate(TYPES):
        # swfinit stops the instance on its first frame.
        pieces, shapes = authored_primitives(movie, [named[name] | {"frame": 1}], preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces)
        content = png_bytes(image)
        filename = f"avatar-state-{index}.png"
        (output / filename).write_bytes(content)
        icons.append({"file": filename, "name": name, "x": round(x), "y": round(y), "width": image.width, "height": image.height})
        provenance[filename] = {"source": SOURCE[0], "sourceSha256": SOURCE[1], "sha256": sha256(content).hexdigest(), "shapeIds": shapes}
    (output / "avatar-state.json").write_text(json.dumps({"icons": icons, "provenance": provenance}, ensure_ascii=False, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--swfdump", required=True)
    args = parser.parse_args()
    extract(args.assets, args.output, args.swfdump)


if __name__ == "__main__":
    main()
