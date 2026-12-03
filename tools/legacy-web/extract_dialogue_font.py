#!/usr/bin/env python3
"""Subset the historical minchoB (wt004.ttf) for the dialogue balloons.

DialogueTextField draws every Dialogue (duel openings, Quest openings and the Quest story's lines) in the embedded
minchoB at 18 px. The text is the master database's dialogues; a name put in for ${avatar_name} and anything the
font lacks is left to the device font.
"""
import argparse
import sqlite3
from hashlib import sha256
from pathlib import Path

FONT_SHA = "33ade736c8df39fe207a5b7dddbf2c3c6ee1f6283eaed10297b2d02e2a247a6e"


def main():
    from fontTools import subset

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font", type=Path, help="wt004.ttf")
    parser.add_argument("master", type=Path, help="Master game_dev2.db")
    parser.add_argument("output", type=Path, help="source-login/fonts/dialogue-mincho.woff")
    args = parser.parse_args()
    if sha256(args.font.read_bytes()).hexdigest() != FONT_SHA:
        raise ValueError("Expected the historical wt004.ttf")
    database = sqlite3.connect(f"file:{args.master}?mode=ro", uri=True)
    contents = [value for (value,) in database.execute("select content from dialogues") if isinstance(value, str)]
    wanted = set("".join(contents)) | set(map(chr, range(32, 127)))
    options = subset.Options()
    options.name_IDs += [0, 13, 14]
    font = subset.load_font(args.font, options)
    cmap = font.getBestCmap()
    text = "".join(sorted(char for char in wanted if ord(char) in cmap))
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(text=text)
    subsetter.subset(font)
    font.flavor = "woff"
    font.recalcTimestamp = False
    font.save(args.output)
    missing = "".join(sorted(char for char in wanted if ord(char) >= 0x20 and ord(char) not in cmap))
    print(f"{args.output}: {len(text)} glyphs, left to the device font: {missing!r}")


if __name__ == "__main__":
    main()
