"""Pin the Traditional Chinese story illustrations and decode their authored bitmaps."""

import argparse
from csv import DictReader
from hashlib import sha256
from itertools import takewhile
from json import dumps
from pathlib import Path
from struct import unpack_from

from source_stage_art import indexed_png, jpeg, tags


PROJECT = Path(__file__).resolve().parents[2]
STORIES = PROJECT / "app/server/data/csv/tcn/CharaCardStories.csv"
ART = PROJECT / "source-login/lobby-story-art"
SIZE = (720, 512)
ANIMATED = "ch40_c.swf"
PLACEMENT = bytes.fromhex("060100020000")
RECTANGLES = (
    bytes.fromhex("020078000707c00013ff0001430100d93ff4a4ffc000001015ee0f93ff7d23e17ad802f4707dea9ff800"),
    bytes.fromhex("020078000708000014000001430100d9400005000000001015ee1014007d23e07ad800f47081eaa00000"),
)


def read_illustration(path):
    # BaseLoadImage stops the original movie on load, before any subsequent frames.
    for code, payload in tags(path):
        if code == 1:
            return None
        if code not in (6, 20) or unpack_from("<H", payload)[0] != 1:
            continue
        if code == 6:
            return jpeg(path), "image/jpeg"
        if unpack_from("<HH", payload, 3) != SIZE:
            raise ValueError(f"Unexpected story bitmap size in {path.name}")
        if payload[2] == 3:
            return indexed_png(path, size=SIZE), "image/png"
        from extract_character_card_art import bitmap, png_bytes

        return png_bytes(bitmap(path, code, payload)), "image/png"
    return None


def pin_illustrations(mirror):
    with STORIES.open(encoding="utf-8", newline="") as source:
        filenames = {row["image"] for row in DictReader(source) if row["image"]}
    files = {}
    for filename in sorted(filenames):
        if Path(filename).name != filename or not filename.endswith(".swf"):
            raise ValueError(f"Unexpected story filename {filename!r}")
        path = mirror / "public/image/story" / filename
        records = list(tags(path))
        frame_count = 225 if filename == ANIMATED else 1
        picture = [(code, payload) for code, payload in takewhile(lambda record: record[0] != 1, records)
                   if code in (2, 6, 20, 26)]
        if len(picture) != 3 or sum(code == 1 for code, _ in records) != frame_count:
            raise ValueError(f"Unexpected story display list in {filename}")
        (code, bitmap), (shape, rectangle), placement = picture
        if (code not in (6, 20) or bitmap[:2] != b"\x01\x00" or shape != 2 or rectangle not in RECTANGLES
                or placement != (26, PLACEMENT)):
            raise ValueError(f"Unexpected story bitmap placement in {filename}")
        if not read_illustration(path):
            raise ValueError(f"No story artwork in {filename}")
        files[filename] = sha256(path.read_bytes()).hexdigest()
    return {"catalogueSha256": sha256(STORIES.read_bytes()).hexdigest(), "files": files}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mirror", type=Path, help="The original asset mirror with public/ and data/")
    parser.add_argument("--out", type=Path, default=ART / "illustration-sources.json")
    args = parser.parse_args()
    manifest = pin_illustrations(args.mirror)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(dumps(manifest, indent=2) + "\n", encoding="utf-8")
