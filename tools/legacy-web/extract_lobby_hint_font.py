#!/usr/bin/env python3
"""Subset the historical minchoB (wt004.ttf) for the lobby's Flex ToolTip strings and the LoginInfoPanel title."""
import argparse
import re
from hashlib import sha256
from pathlib import Path

FONT_SHA = "33ade736c8df39fe207a5b7dddbf2c3c6ee1f6283eaed10297b2d02e2a247a6e"
ROOT = Path(__file__).resolve().parents[2]
SOURCES = ("app/client/src/view/scene/lobby/Entrance.as", "app/client/src/view/scene/common/FreeDuelCountScene.as",
           "app/client/src/view/scene/common/LoginInfoPanel.as")


def tcn_strings():
    for source in SOURCES:
        lines = (ROOT / source).read_text(encoding="utf-8").splitlines()
        for index, line in enumerate(lines):
            if line.strip() == "CONFIG::LOCALE_TCN":
                match = re.search(r'String = "(.*)";', lines[index + 1])
                if match:
                    yield match.group(1)


def main():
    from fontTools import subset

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font", type=Path, help="wt004.ttf")
    parser.add_argument("output", type=Path, help="hint.woff")
    args = parser.parse_args()
    if sha256(args.font.read_bytes()).hexdigest() != FONT_SHA:
        raise ValueError("Expected the historical wt004.ttf")
    text = "".join(sorted(set("".join(tcn_strings()) + "0123456789:[]")))
    options = subset.Options()
    options.name_IDs += [0, 13, 14]
    font = subset.load_font(args.font, options)
    missing = set(map(ord, text)) - font.getBestCmap().keys()
    if missing:
        raise ValueError(f"Missing glyphs {missing}")
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(text=text)
    subsetter.subset(font)
    font.flavor = "woff"
    font.recalcTimestamp = False
    font.save(args.output)
    print(f"{args.output}: {len(text)} glyphs")


if __name__ == "__main__":
    main()
