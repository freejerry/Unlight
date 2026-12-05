#!/usr/bin/env python3
"""Subset the historical minchoB (wt004.ttf) for the LoginInfoPanel title, or with --device the historical
cwming.ttf for the lobby's Flex ToolTip strings (ToolTip has no fontFamily in UL.css, so Flash draws device text).
With --option, subset minchoB for the Option view's HelpPanel check boxes (source-login/option-art/help-mincho.woff)."""
import argparse
import re
from hashlib import sha256
from pathlib import Path

FONT_SHA = "33ade736c8df39fe207a5b7dddbf2c3c6ee1f6283eaed10297b2d02e2a247a6e"
DEVICE_FONT_SHA = "094a5c7340f181059baf2c574da05f558a3dfe6b12d6323349354c64c0ecbb5e"
ROOT = Path(__file__).resolve().parents[2]
SOURCES = ("app/client/src/view/scene/lobby/Entrance.as", "app/client/src/view/scene/common/FreeDuelCountScene.as",
           "app/client/src/view/scene/common/LoginInfoPanel.as", "app/client/src/view/scene/lobby/SerialInputPanel.as")
OPTION_SOURCES = ("app/client/src/view/image/option/HelpPanel.as",)
# SerialInputPanel's tab labels (ItemListPanelTabLabel is minchoB too).
TAB_LABELS = "Serial&PassInfection"


def tcn_strings(sources=SOURCES, name=""):
    for source in sources:
        lines = (ROOT / source).read_text(encoding="utf-8").splitlines()
        for index, line in enumerate(lines):
            if line.strip() == "CONFIG::LOCALE_TCN":
                match = re.search(name + r'.*String = "(.*)";', lines[index + 1])
                if match:
                    yield match.group(1)


def main():
    from fontTools import subset

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font", type=Path, help="wt004.ttf, or cwming.ttf with --device")
    parser.add_argument("output", type=Path, help="hint.woff, or hint-device.woff with --device")
    parser.add_argument("--device", action="store_true", help="Subset the device font for the ToolTip strings")
    parser.add_argument("--option", action="store_true", help="Subset minchoB for the Option view's check boxes")
    parser.add_argument("--news", type=Path, help="With --device: cut to the glyphs of this news.xml instead (news-device.woff)")
    args = parser.parse_args()
    if sha256(args.font.read_bytes()).hexdigest() != (DEVICE_FONT_SHA if args.device else FONT_SHA):
        raise ValueError("Expected the historical cwming.ttf" if args.device else "Expected the historical wt004.ttf")
    if args.option and args.device:
        raise ValueError("--option takes wt004.ttf")
    text = "".join(sorted(set("".join(tcn_strings()) + "0123456789:[]" + ("" if args.device else TAB_LABELS))))
    if args.option:
        text = "".join(sorted(set("".join(tcn_strings(OPTION_SOURCES, "_TRANS_MSG")))))
    if args.news:
        if not args.device:
            raise ValueError("--news needs --device")
        text = "".join(sorted(set(args.news.read_text(encoding="utf-8")) - set("\r\n\t")))
    options = subset.Options()
    options.name_IDs += [0, 13, 14]
    font = subset.load_font(args.font, options)
    missing = set(map(ord, text)) - font.getBestCmap().keys()
    if missing and args.news:
        # Flash leaves what the device font lacks to the system; the page falls back the same way.
        text = "".join(char for char in text if ord(char) not in missing)
    elif missing:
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
