#!/usr/bin/env python3
"""Subset the historical minchoB (wt004.ttf) for the quest map's captions and its search panels.

UL.css gives QuestCaptionTitleLabel, QuestCaptionLabel and GetSendPanelLabel the embedded minchoB with no weight, and
the font holds the Traditional Chinese glyphs, so Flash draws these lines in it. The text comes from the master
database's quests and quest maps and the CONFIG::LOCALE_TCN strings of the sources below; what the font lacks is left
to the device font.
"""
import argparse
import re
import sqlite3
from hashlib import sha256
from pathlib import Path

FONT_SHA = "33ade736c8df39fe207a5b7dddbf2c3c6ee1f6283eaed10297b2d02e2a247a6e"
ROOT = Path(__file__).resolve().parents[2]
SOURCES = ("app/client/src/view/image/quest/QuestCaption.as", "app/client/src/view/image/quest/GetSendPanel.as",
           "app/client/src/view/image/quest/GetResultPanel.as", "app/client/src/view/scene/quest/QuestList.as")


def tcn_strings():
    for source in SOURCES:
        lines = (ROOT / source).read_text(encoding="utf-8").splitlines()
        for index, line in enumerate(lines):
            if line.strip() == "CONFIG::LOCALE_TCN":
                match = re.search(r'String = "(.*)";', lines[index + 1])
                if match:
                    yield re.sub(r"<[^>]*>|\\n", "", match.group(1))


def master_strings(master):
    database = sqlite3.connect(f"file:{master}?mode=ro", uri=True)
    for query in ("select name from quests", "select caption from quests", "select name from quest_maps"):
        for (value,) in database.execute(query):
            if isinstance(value, str):
                yield value


def main():
    from fontTools import subset

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font", type=Path, help="wt004.ttf")
    parser.add_argument("master", type=Path, help="Master game_dev2.db")
    parser.add_argument("output", type=Path, help="source-login/fonts/quest-caption-mincho.woff")
    args = parser.parse_args()
    if sha256(args.font.read_bytes()).hexdigest() != FONT_SHA:
        raise ValueError("Expected the historical wt004.ttf")
    wanted = set("".join((*tcn_strings(), *master_strings(args.master)))) | set(map(chr, range(32, 127)))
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
