#!/usr/bin/env python3
"""Subset the historical cwming.ttf to every character the client can show as Flash device text.

Flex components whose style names no fontFamily draw device text, which the Traditional Chinese build shows in
cwTeX Ming. The characters come from the CONFIG::LOCALE_TCN strings of the ActionScript source, the text columns of
the master database and the new client's own modules; what cwming lacks is left to the page's fallback fonts.
"""
import argparse
import sqlite3
from hashlib import sha256
from pathlib import Path

FONT_SHA = "094a5c7340f181059baf2c574da05f558a3dfe6b12d6323349354c64c0ecbb5e"
ROOT = Path(__file__).resolve().parents[2]
SKIP_TABLES = {"players", "avatars"}


def source_characters():
    for source in sorted((ROOT / "app/client/src").rglob("*.as")):
        lines = source.read_text(encoding="utf-8", errors="replace").splitlines()
        for index, line in enumerate(lines[:-1]):
            if "LOCALE_TCN" in line:
                yield lines[index + 1]
    for folder in ("source-login", "web-client"):
        for module in sorted((ROOT / folder).glob("*.js")):
            yield module.read_text(encoding="utf-8")
    yield (ROOT / "app/client/public/news.xml.orig").read_text(encoding="utf-8")


def master_characters(master):
    database = sqlite3.connect(f"file:{master}?mode=ro", uri=True)
    for (table,) in database.execute("select name from sqlite_master where type='table'").fetchall():
        if table in SKIP_TABLES:
            continue
        for column in database.execute(f'pragma table_info("{table}")').fetchall():
            if not (column[2] or "").lower().startswith(("varchar", "text", "string")):
                continue
            for (value,) in database.execute(f'select distinct "{column[1]}" from "{table}"'):
                if isinstance(value, str):
                    yield value


def main():
    from fontTools import subset

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font", type=Path, help="cwming.ttf")
    parser.add_argument("master", type=Path, help="Master game_dev2.db")
    parser.add_argument("output", type=Path, help="source-login/fonts/device.woff")
    args = parser.parse_args()
    if sha256(args.font.read_bytes()).hexdigest() != FONT_SHA:
        raise ValueError("Expected the historical cwming.ttf")
    wanted = set()
    for text in (*source_characters(), *master_characters(args.master)):
        wanted.update(text)
    options = subset.Options()
    options.name_IDs += [0, 13, 14]
    font = subset.load_font(args.font, options)
    cmap = font.getBestCmap()
    text = "".join(sorted(char for char in wanted if ord(char) >= 0x20 and ord(char) in cmap))
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(text=text)
    subsetter.subset(font)
    font.flavor = "woff"
    font.recalcTimestamp = False
    font.save(args.output)
    print(f"{args.output}: {len(text)} glyphs")


if __name__ == "__main__":
    main()
