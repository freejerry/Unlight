#!/usr/bin/env python3
"""Export the original BuffImage clips (status icons, their value frames and the turn counter).

Use: python3 -B tools/legacy-web/extract_quest_buff_art.py ASSET_ROOT OUTPUT \
    --ffdec /path/to/ffdec_26.6.0/ffdec.jar --font /path/to/wt004.ttf

Every frame of every named root child of buff.swf is rendered at the root placement, so a cell's top-left corner
is BuffImage's own (0,0). Identical frames share one atlas cell. The Traditional Chinese help captions come from
BuffClip.as, with the subset of the original tooltip font they need.
"""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
from struct import pack, unpack_from
from subprocess import check_output
from tempfile import TemporaryDirectory

from PIL import Image

from extract_battle_card_art import FFDEC_SHA256
from extract_character_card_art import FONT_SHA, REVISION, checked_source, font_subset
from extract_quest_detail_art import DEFINITION_TAGS, TWIPS, nested_tags, png_bytes
from extract_quest_hit_art import bits, swf_tag
from source_stage_art import tags


SOURCE = ("data/image/buff.swf", "5b242805bb012bdd3eaf3f12e81e4dc9b681758aec62a26aaa76608d72886807")
# BuffImage.BUFF_NAME: the index is the server's buff ID, and 0 is the turn counter drawn beside every icon.
BUFF_NAME = ("turn", "poison", "movestop", "atk_up", "atk_down", "def_up", "def_down", "berserk", "don_act", "don_skl",
             "death", "armor", "terror", "mov_up", "mov_down", "regene", "bind", "chaos", "stigma", "weekness", "rod",
             "curse", "bless", "armor2", "poison2", "death2", "target", "dark", "doll")
# BuffClip._helpTextArray: the caption of buff ID n is entry n - 1.
HELP_ORDER = ("POISON", "PARA", "ATKUP", "ATKDOWN", "DEFUP", "DEFDOWN", "BERSERK", "NOMOVE", "NOSAP", "SELFDES", "ZOMBIE",
              "TERROR", "MOVUP", "MOVDOWN", "REGENE", "BIND", "CHAOS", "STIGMA", "STADOWN", "STICK", "CURSE", "BLESS",
              "ZOMBIE2", "POISON2", "CONTROL", "TARGET", "DARK", "DOLL")
CLIP_SOURCE = Path("app/client/src/view/scene/game/BuffClip.as")
CELL = (44, 24)
COLUMNS = 10
VIEW_SIZE = 128
ORIGIN = 48


def export_movie(source):
    records = list(tags(source))
    sprites = {unpack_from("<H", data)[0]: data for kind, data in records if kind == 39}
    definitions = bytearray()
    for kind, data in records:
        if kind in DEFINITION_TAGS:
            if unpack_from("<H", data)[0] >= 200:
                raise ValueError("Unexpected original buff definition outside the export range")
            definitions.extend(swf_tag(kind, data))
    edge = VIEW_SIZE * TWIPS
    edge_bits = edge.bit_length() + 1
    rect = bits([(edge_bits, 5), *((value, edge_bits) for value in (0, edge, 0, edge))])
    shift = ORIGIN * TWIPS
    shift_bits = shift.bit_length() + 1
    matrix = bits([(0, 2), (shift_bits, 5), (shift, shift_bits), (shift, shift_bits)])
    cells, stage, next_id = [], bytearray(), 200
    for kind, place in records:
        if kind != 26:
            continue
        flags, _, sprite_id = unpack_from("<BHH", place)
        name = re.search(rb"([a-z_0-9]+)\x00$", place)
        if flags != 0x26 or not name or sprite_id not in sprites:
            raise ValueError("Unexpected original buff root placement")
        name = name.group(1).decode()
        root_matrix = place[5:len(place) - len(name) - 1]
        frames, controls = [], bytearray()
        for nested_kind, data in nested_tags(sprites[sprite_id]):
            if nested_kind == 1:
                frames.append(bytes(controls))
            elif nested_kind in (26, 28):
                controls.extend(swf_tag(nested_kind, data))
            else:
                raise ValueError(f"Unsupported original buff control tag {nested_kind}")
        for frame, display in enumerate(frames, 1):
            # One still per original frame: the frame's display list, then the root placement, then the viewport shift.
            inner, outer, next_id = next_id, next_id + 1, next_id + 2
            definitions.extend(swf_tag(39, pack("<HH", inner, 1) + display + swf_tag(1) + swf_tag(0)))
            definitions.extend(swf_tag(39, pack("<HH", outer, 1) + swf_tag(26, pack("<BHH", 6, 1, inner) + root_matrix)
                                       + swf_tag(1) + swf_tag(0)))
            if cells:
                stage.extend(swf_tag(28, pack("<H", 1)))
            stage.extend(swf_tag(26, pack("<BHH", 6, 1, outer) + matrix))
            stage.extend(swf_tag(1))
            cells.append((name, frame))
    body = rect + pack("<HH", 24 * 256, len(cells)) + definitions + stage + swf_tag(0)
    return cells, b"FWS" + source.read_bytes()[3:4] + pack("<I", len(body) + 8) + body


def captions():
    project = Path(__file__).resolve().parents[2]
    text = (project / CLIP_SOURCE).read_text(encoding="utf-8")
    listed = re.search(r"_helpTextArray:Array[^=]*=\s*\[(.*?)\];", text, re.S)
    order = tuple(re.findall(r"^\s*\[_TRANS_MSG_(\w+)\],", listed.group(1), re.M)) if listed else ()
    if order != HELP_ORDER:
        raise ValueError("Unexpected BuffClip help order")
    found = dict(re.findall(r'CONFIG::LOCALE_TCN\s+private static const _TRANS_MSG_(\w+)\s*:String = "([^"]*)"', text))
    return [found[key] for key in HELP_ORDER], sha256((project / CLIP_SOURCE).read_bytes()).hexdigest()


def generate(args):
    if sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError("Expected ffdec.jar from the JPEXS 26.6.0 ZIP release")
    source = checked_source(args.assets, SOURCE)
    cells, movie_bytes = export_movie(source)
    timelines, images, order = {}, {}, []
    with TemporaryDirectory(prefix="unlight-buff-frames-") as directory:
        scratch = Path(directory)
        movie = scratch / source.name
        movie.write_bytes(movie_bytes)
        check_output(["java", "-Xmx256m", "-Djava.awt.headless=true", f"-Duser.home={scratch}", "-jar", args.ffdec,
                      "-onerror", "abort", "-format", "frame:png", "-export", "frame", scratch, movie])
        for number, (name, _) in enumerate(cells, 1):
            with Image.open(scratch / f"{number}.png") as captured:
                image = captured.convert("RGBA")
            if image.size != (VIEW_SIZE, VIEW_SIZE):
                raise ValueError("Unexpected buff export viewport")
            left, top, right, bottom = image.getchannel("A").getbbox()
            if left < ORIGIN or top < ORIGIN or right > ORIGIN + CELL[0] or bottom > ORIGIN + CELL[1]:
                raise ValueError(f"Original buff clip {name} exceeds its atlas cell")
            cell = image.crop((ORIGIN, ORIGIN, ORIGIN + CELL[0], ORIGIN + CELL[1]))
            key = cell.tobytes()
            if key not in images:
                images[key] = len(order)
                order.append(cell)
            timelines.setdefault(name, []).append(images[key])
    if set(timelines) != {*BUFF_NAME, "time"}:
        raise ValueError("Unexpected original buff clip names")
    atlas = Image.new("RGBA", (COLUMNS * CELL[0], -(-len(order) // COLUMNS) * CELL[1]))
    for index, cell in enumerate(order):
        atlas.paste(cell, (index % COLUMNS * CELL[0], index // COLUMNS * CELL[1]))
    args.output.mkdir(parents=True, exist_ok=True)
    pixels = png_bytes(atlas)
    (args.output / "buffs.png").write_bytes(pixels)
    help_text, clip_digest = captions()
    font, font_provenance = font_subset(args.font, "help-mincho.woff", "wt004.ttf", FONT_SHA,
                                        {ord(char) for line in help_text for char in line},
                                        [{"source": CLIP_SOURCE.as_posix(), "sourceSha256": clip_digest, "locale": "TCN"}])
    # The original font has no glyph for 呪 in the curse caption; Flash also falls back to a device font there.
    if font_provenance["missingGlyphs"] != "呪":
        raise ValueError(f'Original tooltip font lacks {font_provenance["missingGlyphs"]}')
    font_provenance["licenseFile"] = "../card-art/FONT-LICENSE.txt"
    (args.output / "help-mincho.woff").write_bytes(font)
    relative, digest = SOURCE
    manifest = {
        "assetRevision": REVISION, "assetRepository": "https://github.com/ni-light/Unlight-Images",
        "assetLicense": "CC-BY-ND-4.0", "renderer": "JPEXS FFDec 26.6.0", "rendererSha256": FFDEC_SHA256,
        "source": relative, "sourceSha256": digest, "atlas": "buffs.png", "atlasSha256": sha256(pixels).hexdigest(),
        "cell": list(CELL), "columns": COLUMNS,
        # Atlas cell of each original frame, first frame first.
        "turn": timelines["turn"],
        "buffs": {str(buff_id): timelines[name] for buff_id, name in enumerate(BUFF_NAME) if buff_id},
        "captions": {str(buff_id): line for buff_id, line in enumerate(help_text, 1)},
        "captionSource": CLIP_SOURCE.as_posix(), "captionSourceSha256": clip_digest, "font": font_provenance,
    }
    (args.output / "index.json").write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--ffdec", type=Path, required=True)
    parser.add_argument("--font", type=Path, required=True)
    generate(parser.parse_args())


if __name__ == "__main__":
    main()
