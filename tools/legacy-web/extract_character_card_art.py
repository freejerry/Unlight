#!/usr/bin/env python3
"""Extract authored character card layers from the pinned asset mirror."""

import argparse
from base64 import b64encode
from csv import DictReader
from hashlib import sha256
from io import BytesIO
import json
from math import ceil
from pathlib import Path
import re
from struct import unpack_from
from subprocess import check_output
from xml.etree import ElementTree
from zlib import decompress

from PIL import Image

from extract_quest_detail_art import (TWIPS, Movie, authored_primitives, kind, png_bytes, rasterize,
                                     rasterize_svg, shape_paths, timeline as placed_timeline, translation)
from source_stage_art import indexed_png, straight_component, tags


REVISION = "0ec2d2ffb0e294e46cd0edfb84c9778e3dd4ed0e"
FONT_REVISION = "4e7b49ea6e0dd3bf78275cc3977fe8be8ae754cc"
FONT_SHA = "33ade736c8df39fe207a5b7dddbf2c3c6ee1f6283eaed10297b2d02e2a247a6e"
DESCRIPTION_FONT_SHA = "094a5c7340f181059baf2c574da05f558a3dfe6b12d6323349354c64c0ecbb5e"
PROJECT = Path(__file__).resolve().parents[2]
CSV = PROJECT / "app/server/data/csv/ja/CharaCards.csv"
FEAT_CSV = CSV.with_name("Feats.csv")
PASSIVE_CSV = CSV.with_name("PassiveSkills.csv")
FONT_LICENSE = PROJECT / "source-login/card-art/FONT-LICENSE.txt"
ILLUSTRATION_SOURCES = FONT_LICENSE.with_name("illustration-sources.json")
FEAT_LABELS = "條件效果階段距離卡片近中遠全合計以上以下劍槍特移防無攻擊力防禦力移動力"
CARD_SIZE = (168, 240)
PLACEMENT = bytes.fromhex("060100020000")
RECTANGLES = {bytes.fromhex(value) for value in (
    "02007000068f800095f801430100d93fe7a4ffbbc0001013d8d1ff14affb25c3e36a0800",
    "0200700006900000960001430100d9400005000000001013d8d20f14b03b25c1e36a0000",
    "0200700006900000960001410100d9400005000000001013d8d20f14b03b25c1e36a0000",
)}
BITMAP_TAGS = {6, 20, 35, 36}
FRAME = ("data/image/ccframe_a.swf", "ce17bc134ef39b8aced7ef5a382ab9b21b83bf4091abc4bcf5475771be2e18ec")
UNKNOWN_CARD = ("public/image/cc00.swf", "3cdf8047b2067758958e9dfd863c3970f6b7479edf82b22e546ba2226d816c3c")
OVERLAYS = {
    "normal": ("data/image/ccframe_a_over.swf", "b1dbca3f720850122eef106f688fa5dc6bb5f196523567a56f52c8bca1b7a267"),
    "reborn": ("data/image/ccframe_b_over.swf", "0af93b453b47676f5b17594956e31455f7c7b368683f61155a202547dd7a002e"),
    "episode": ("data/image/ccframe_c_over.swf", "bc4f47ee3a34a4745406ea17d78c0ddfdb97833fed61646bf5e368b5b903ca8f"),
}
STAR = ("data/image/common/ccframe_star.swf", "d19fdceebee9fbd644b6c44446137c1650c026e7625bc232636c083cdb5c547e")
OVERLAY_SKIP = {"turn", "rare", "atk_plus", "atk_plus_s", "atk_plus_l", "def_plus", "def_plus_s", "def_plus_l"}
CHANNELS = ((1, 1, 1), (0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), (1, 1, 0), (1, 0, 1))
MODIFIER_ANCHORS = {"attack": (94, 228), "defence": (155, 228)}
MODIFIER_NAMES = {"attack": "atk_plus", "defence": "def_plus"}
MODIFIER_RANGE_SUFFIXES = {"equal": "", "near": "_s", "far": "_l"}
MODIFIER_RANGE_TINTS = {"near": "0r+255 0g+0 0b+0 256a+0", "far": "0r+0 0g+255 0b+0 256a+0"}
MODIFIER_NEUTRAL_FRAME = 10  # CharaCardOver.setAtkBonusComplete / setDefBonusComplete.
MODIFIER_FRAME_COUNT = 50


def bitmap(path, code, payload):
    bitmap_id = unpack_from("<H", payload)[0]
    if code == 6:
        jpeg = payload[2:]
        if not jpeg.startswith(b"\xff\xd8") or not jpeg.endswith(b"\xff\xd9"):
            raise ValueError(f"Incomplete original JPEG in {path.name}")
        return Image.open(BytesIO(jpeg)).convert("RGBA")
    if code == 35:
        length = unpack_from("<I", payload, 2)[0]
        rgb = Image.open(BytesIO(payload[6:6 + length])).convert("RGB")
        alpha = decompress(payload[6 + length:])
        data = rgb.tobytes()
        pixels = zip(data[::3], data[1::3], data[2::3], alpha, strict=True)
        size = rgb.size
    else:
        form, width, height = unpack_from("<BHH", payload, 2)
        size = width, height
        if form == 3:
            return Image.open(BytesIO(indexed_png(
                path, size=size, bitmap_id=bitmap_id, with_alpha=code == 36,
            ))).convert("RGBA")
        if form != 5:
            raise ValueError(f"Unsupported original bitmap format in {path.name}")
        data = decompress(payload[7:])
        if code == 20:
            opaque = Image.frombytes("RGBX", size, data)
            return Image.merge("RGB", opaque.split()[1:]).convert("RGBA")
        pixels = zip(data[1::4], data[2::4], data[3::4], data[::4], strict=True)
    straight = bytes(component for r, g, b, a in pixels
                     for component in (min(255, straight_component(r, a)), min(255, straight_component(g, a)),
                                       min(255, straight_component(b, a)), a))
    return Image.frombytes("RGBA", size, straight)


def decode_card_illustration(path):
    """Return a PNG for a supported original single-frame card image."""
    records = list(tags(path))
    structural = [(code, data) for code, data in records if code not in {1, 8, 9, 69}]
    if len(structural) != 3 or sum(code == 1 for code, _ in records) != 1:
        return None
    (code, payload), shape, placement = structural
    if code not in BITMAP_TAGS or payload[:2] != b"\x01\x00" or shape[0] != 2 or shape[1] not in RECTANGLES \
            or placement != (26, PLACEMENT):
        return None
    output = bitmap(path, code, payload)
    return png_bytes(output) if output.size == CARD_SIZE else None


def checked_source(root, pin):
    relative, digest = pin
    path = root / relative
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Incorrect source digest for {relative}")
    return path


def export_card_illustrations(assets, cards, source_pins, save):
    if source_pins["assetRevision"] != REVISION:
        raise ValueError("Character illustration pins use a different asset revision")
    paths = {}
    for filename in sorted({card["chara_image"] for card in cards}):
        if not re.fullmatch(r"[a-zA-Z0-9_]+\.swf", filename):
            raise ValueError(f"Unexpected character card source path {filename!r}")
        digest = source_pins["files"].get(filename)
        if digest:
            pin = (f"public/image/{filename}", digest)
            paths[filename] = (pin, checked_source(assets, pin))

    illustrations, unavailable, by_digest = {}, {}, {}
    for card in sorted(cards, key=lambda row: int(row["id"])):
        card_id, filename = int(card["id"]), card["chara_image"]
        if filename not in paths:
            unavailable.setdefault(filename, []).append(card_id)
            continue
        pin, path = paths[filename]
        digest = pin[1]
        if digest not in by_digest:
            data = decode_card_illustration(path)
            if data is None:
                raise ValueError(f"Unexpected original illustration {pin[0]}")
            by_digest[digest] = save(f"illustration-{card_id}.png", data, pin)
        illustrations[str(card_id)] = by_digest[digest]
    return illustrations, dict(sorted(unavailable.items()))


def matrix(value):
    sx = sy = 1.0
    skew_x = skew_y = tx = ty = 0.0
    for part in value.split():
        a, b = map(float, part[1:].split(","))
        if part.startswith("s"):
            sx, sy = a, b
        elif part.startswith("r"):
            skew_x, skew_y = a, b
        elif part.startswith("t"):
            tx, ty = a, b
        else:
            raise ValueError(f"Unknown card matrix {value}")
    return sx, skew_x, skew_y, sy, tx, ty


def timeline(container):
    display = {}
    for tag in container:
        name = kind(tag)
        if name in ("PlaceObject2", "PlaceObject3"):
            depth = int(tag.attrib["depth"])
            display[depth] = display.get(depth, {}) | tag.attrib
        elif name == "RemoveObject2":
            display.pop(int(tag.attrib["depth"]), None)
        elif name == "ShowFrame":
            yield [display[depth] for depth in sorted(display)]


class DisplayList:
    def __init__(self, source, swfdump):
        self.source = source
        self.movie = ElementTree.fromstring(check_output([swfdump, source]))
        self.symbols = {node.attrib["id"]: node for node in self.movie if "id" in node.attrib}
        # swfdump names a placement of a class-linked symbol by its class, not its ID.
        for link in self.movie.iter():
            if link.tag.endswith("Symbol") and link.get("idref") in self.symbols and link.get("className"):
                self.symbols.setdefault(link.get("className"), self.symbols[link.get("idref")])
        self.bitmaps = {str(unpack_from("<H", data)[0]): (code, data)
                        for code, data in tags(source) if code in BITMAP_TAGS}
        self.images = {}
        self.next_fill = 0

    def frame(self, content, frame_no):
        return next((placements for index, placements in enumerate(timeline(content), 1) if index == frame_no), [])

    def render(self, frame_no, size, *, skip=(), symbol=None):
        content = self.movie if symbol is None else self.symbols[symbol]
        markup = self.placements(self.frame(content, frame_no), skip=skip)
        width, height = size
        drawing = (
            f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
            f'width="{width}" height="{height}" viewBox="0 0 {width * 20} {height * 20}">{markup}</svg>'
        )
        return rasterize_svg(drawing.encode(), width, height)

    def placements(self, placements, skip=()):
        markup = []
        for placement in placements:
            if placement.get("name") in skip:
                continue
            if "clipDepth" in placement or placement.get("blendmode", "1") not in ("0", "1"):
                raise ValueError(f"Unsupported placement in {self.source.name}: {placement}")
            node = self.symbols[placement["idref"]]
            transform = ",".join(map(str, matrix(placement.get("matrix", "t0,0"))))
            if kind(node) == "DefineSprite":
                artwork = self.placements(self.frame(node, 1))
            elif kind(node) in {"DefineShape", "DefineShape2", "DefineShape3", "DefineShape4"}:
                artwork = self.shape(node)
            else:
                raise ValueError(f"Unexpected card shape {kind(node)} in {self.source.name}")
            if cxform := placement.get("cxform"):
                components = re.fullmatch(r"(-?\d+)r([+-]\d+) (-?\d+)g([+-]\d+) "
                                          r"(-?\d+)b([+-]\d+) (-?\d+)a([+-]\d+)", cxform)
                if not components:
                    raise ValueError(f"Unsupported color transform in {self.source.name}: {cxform}")
                coefficients = map(int, components.groups())
                self.next_fill += 1
                key = f"color-{self.next_fill}"
                functions = "".join(
                    f'<feFunc{channel} type="linear" slope="{slope / 256}" intercept="{offset / 255}"/>'
                    for channel, (slope, offset) in zip("RGBA", zip(coefficients, coefficients, strict=True), strict=True)
                )
                artwork = (f'<defs><filter id="{key}" color-interpolation-filters="sRGB">'
                           f'<feComponentTransfer>{functions}</feComponentTransfer></filter></defs>'
                           f'<g filter="url(#{key})">{artwork}</g>')
            markup.append(f'<g transform="matrix({transform})">{artwork}</g>')
        return "".join(markup)

    def image(self, bitmap_id):
        if bitmap_id not in self.images:
            image = bitmap(self.source, *self.bitmaps[bitmap_id])
            self.images[bitmap_id] = image.size, b64encode(png_bytes(image)).decode("ascii")
        return self.images[bitmap_id]

    def shape(self, node):
        markup = []
        for style, path in shape_paths(node):
            attributes = style.attrib
            self.next_fill += 1
            key = f"fill-{self.next_fill}"
            if kind(style) == "linestyle":
                color = attributes["color"]
                # A translucent hairline, such as the action card's 30% white edge, keeps its authored alpha.
                opacity = f' stroke-opacity="{int(color[7:], 16) / 255}"' if len(color) > 7 else ""
                markup.append(f'<path d="{path}" fill="none" stroke="{color[:7]}"{opacity} '
                              f'stroke-width="{attributes["width"]}" />')
            elif attributes["type"] == "0":
                color = attributes["color"]
                opacity = int(color[7:], 16) / 255 if len(color) > 7 else 1
                markup.append(f'<path d="{path}" fill="{color[:7]}" fill-opacity="{opacity}" fill-rule="evenodd"/>')
            elif attributes["type"] in {"65", "67"}:
                (w, h), payload = self.image(attributes["idref"])
                transform = ",".join(map(str, matrix(attributes["matrix"])))
                markup.append(
                    f'<defs><clipPath id="{key}"><path d="{path}" clip-rule="evenodd"/></clipPath></defs>'
                    f'<g clip-path="url(#{key})"><image width="{w}" height="{h}" transform="matrix({transform})" '
                    f'xlink:href="data:image/png;base64,{payload}"/></g>'
                )
            elif attributes["type"] == "16":
                transform = ",".join(map(str, matrix(attributes["matrix"])))
                stops = attributes["gradient"].split()
                stops = "".join(f'<stop offset="{int(p) / 255}" stop-color="{c[:7]}"/>'
                                for p, c in zip(stops[::2], stops[1::2], strict=True))
                markup.append(
                    f'<defs><linearGradient id="{key}" gradientUnits="userSpaceOnUse" x1="-16384" y1="0" '
                    f'x2="16384" y2="0" gradientTransform="matrix({transform})">{stops}</linearGradient></defs>'
                    f'<path d="{path}" fill="url(#{key})" fill-rule="evenodd"/>'
                )
            else:
                raise ValueError(f"Unsupported card fill in {self.source.name}: {attributes}")
        return "".join(markup)


def font_subset(source, filename, source_name, expected_sha, glyphs, text_sources):
    from fontTools import subset

    if sha256(source.read_bytes()).hexdigest() != expected_sha:
        raise ValueError(f"Expected historical card font {source_name}")
    options = subset.Options()
    options.name_IDs += [0, 13, 14]
    options.name_languages = ["*"]
    font = subset.load_font(source, options)
    coverage = set(font.getBestCmap())
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=glyphs & coverage)
    subsetter.subset(font)
    font.flavor = "woff"
    font.recalcTimestamp = False
    buffer = BytesIO()
    font.save(buffer)
    data = buffer.getvalue()
    return data, {
        "file": filename, "source": f"res/data/{source_name}",
        "repository": "https://github.com/UnlightCloud/shell", "revision": FONT_REVISION,
        "sourceSha256": expected_sha, "sha256": sha256(data).hexdigest(),
        "license": "GPL-2.0-or-later", "licenseFile": FONT_LICENSE.name,
        "locale": "zh-Hant", "codepoints": len(glyphs & coverage),
        "missingGlyphs": "".join(map(chr, sorted(glyphs - coverage))),
        "textSources": text_sources,
    }


def write_font(source, destination, cards):
    """Keep the historical minchoB subset format used by the original UI extractors."""
    from fontTools import subset

    if sha256(source.read_bytes()).hexdigest() != FONT_SHA:
        raise ValueError("Card font must be the historical wt004.ttf (minchoB)")
    options = subset.Options()
    options.name_IDs += [0, 13, 14]
    font = subset.load_font(source, options)
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(text="".join(card["name_tcn"] for card in cards))
    subsetter.subset(font)
    font.flavor = "woff"
    font.recalcTimestamp = False
    font.save(destination)


def character_fonts(bold, body, output, cards):
    with FEAT_CSV.open(encoding="utf-8-sig", newline="") as source:
        feats = list(DictReader(source))
    with PASSIVE_CSV.open(encoding="utf-8-sig", newline="") as source:
        passives = list(DictReader(source))
    # Match the gateway's TCN column preference and retain original punctuation.
    names = [card["name_tcn"] for card in cards]
    names.extend(row["name_tcn"] or row["name"] for row in feats + passives)
    descriptions = [row["caption_tcn"] or row["caption"] for row in feats + passives]
    descriptions.append(FEAT_LABELS)

    def corpus(strings):
        # Placeholder expansion uses ASCII powers and punctuation.
        return set(range(32, 127)) | {ord(char) for string in strings for char in string if char.isprintable()}

    csv_source = "app/server/data/csv/ja/"
    cards_source = {"source": csv_source + CSV.name, "sourceSha256": sha256(CSV.read_bytes()).hexdigest(),
                    "columns": ["name_tcn"]}
    feats_source = {"source": csv_source + FEAT_CSV.name, "sourceSha256": sha256(FEAT_CSV.read_bytes()).hexdigest(),
                    "rows": len(feats)}
    passives_source = {"source": csv_source + PASSIVE_CSV.name,
                       "sourceSha256": sha256(PASSIVE_CSV.read_bytes()).hexdigest(), "rows": len(passives)}
    name_columns = {"columns": ["name_tcn", "name"]}
    caption_columns = {"columns": ["caption_tcn", "caption"]}
    bold_data, bold_metadata = font_subset(
        bold, "card-names.woff", "wt004.ttf", FONT_SHA, corpus(names),
        [cards_source, feats_source | name_columns, passives_source | name_columns],
    )
    body_data, body_metadata = font_subset(
        body, "card-feat-description.woff", "cwming.ttf", DESCRIPTION_FONT_SHA, corpus(descriptions),
        [feats_source | caption_columns, passives_source | caption_columns],
    )
    license_path = output / FONT_LICENSE.name
    if license_path.resolve() != FONT_LICENSE:
        license_path.write_bytes(FONT_LICENSE.read_bytes())
    (output / bold_metadata["file"]).write_bytes(bold_data)
    (output / body_metadata["file"]).write_bytes(body_data)
    return {"font": bold_metadata, "descriptionFont": body_metadata}


def modifier_frame(movie, placements, mode):
    # Flash multiplies tint into the visible card and glyph. Preserve the layers
    # separately because antialiased pixels depend on the backdrop. Some
    # multi-digit frames alternate normal and multiply layers that overlap.
    sequences = []
    for part in placements:
        blend = part.get("blendmode")
        if blend and (blend != "3" or part.get("cxform") != MODIFIER_RANGE_TINTS.get(mode)):
            raise ValueError(f"Unexpected original {mode} weapon modifier blend mode or tint")
        if sequences and not blend and not sequences[-1][0]:
            sequences[-1][1].append(part)
        else:
            sequences.append((bool(blend), [part]))
    if sequences[0][0] or any(blend for blend, _ in sequences) != (mode in MODIFIER_RANGE_TINTS):
        raise ValueError(f"Unexpected original {mode} weapon modifier layer order")
    authored = [authored_primitives(movie, parts, preserve_stroke_alpha=True)[0] for _, parts in sequences]
    all_pieces = [piece for layer in authored for piece in layer]
    crop = (min(piece.bounds[0] for piece in all_pieces), min(piece.bounds[1] for piece in all_pieces),
            max(piece.bounds[2] for piece in all_pieces), max(piece.bounds[3] for piece in all_pieces))
    layers = [(rasterize(pieces, crop)[0], blend) for pieces, (blend, _) in zip(authored, sequences, strict=True)]
    return layers, crop[0] / TWIPS, crop[1] / TWIPS


def export_weapon_modifiers(assets, output, swfdump):
    # The overlays share one exact glyph alphabet. Verify all authored frames
    # across normal, Reborn and Episode frames before storing only one atlas.
    frames = {}
    sources = {}
    for group, pin in OVERLAYS.items():
        movie = Movie(assets, group, swfdump, pin=pin, dump_options=())
        clips = {}
        for stat, prefix in MODIFIER_NAMES.items():
            anchor_x, anchor_y = MODIFIER_ANCHORS[stat]
            for mode, suffix in MODIFIER_RANGE_SUFFIXES.items():
                instance = prefix + suffix
                node = movie.instance(instance)
                if translation(node["matrix"]) != (anchor_x * TWIPS, anchor_y * TWIPS):
                    raise ValueError(f"Unexpected original weapon modifier registration for {group}/{instance}")
                sprite = movie.symbol(node)
                original_frames = list(placed_timeline(sprite))
                if len(original_frames) != MODIFIER_FRAME_COUNT:
                    raise ValueError(f"Unexpected original weapon modifier frame count for {group}/{instance}")
                clips[instance] = movie.original_id(node)
                for frame, (_, placements) in enumerate(original_frames, 1):
                    if frame == MODIFIER_NEUTRAL_FRAME:
                        if placements:
                            raise ValueError(f"Expected empty original weapon modifier frame for {group}/{instance}")
                        continue
                    modifier = frame - MODIFIER_NEUTRAL_FRAME
                    layers, x, y = modifier_frame(movie, placements, mode)
                    original, original_x, original_y = frames.setdefault((mode, modifier), (layers, x, y))
                    if ((x, y) != (original_x, original_y) or len(original) != len(layers)
                            or any(image.size != previous.size or image.tobytes() != previous.tobytes() or blend != old_blend
                                   for (image, blend), (previous, old_blend) in zip(layers, original))):
                        raise ValueError(f"Original modifier glyph differs for {group}/{instance} frame {frame}")
        sources[group] = {"source": pin[0], "sourceSha256": pin[1], "sprites": clips}

    columns = 12
    cell_width = max(layers[0][0].width for layers, _, _ in frames.values()) + 2
    cell_height = max(layers[0][0].height for layers, _, _ in frames.values()) + 2
    layer_count = sum(len(layers) for layers, _, _ in frames.values())
    atlas = Image.new("RGBA", (columns * cell_width, ceil(layer_count / columns) * cell_height))
    glyphs = {mode: {} for mode in MODIFIER_RANGE_SUFFIXES}

    def paste(image, index):
        sx = index % columns * cell_width + 1
        sy = index // columns * cell_height + 1
        atlas.paste(image, (sx, sy))
        return {"sx": sx, "sy": sy}

    extra_index = len(frames)
    for index, ((mode, modifier), (layers, x, y)) in enumerate(frames.items()):
        (image, _), *extra = layers
        layer = {**paste(image, index), "width": image.width, "height": image.height, "x": x, "y": y}
        if extra:
            layer["layers"] = [{**paste(piece, extra_index + offset), "multiply": blend}
                               for offset, (piece, blend) in enumerate(extra)]
        extra_index += len(extra)
        glyphs[mode][str(modifier)] = layer

    file = "weapon-modifiers.png"
    data = png_bytes(atlas)
    (output / file).write_bytes(data)
    return {
        "atlas": {"file": file, "width": atlas.width, "height": atlas.height, "sha256": sha256(data).hexdigest()},
        "glyphs": glyphs,
        "anchors": {**MODIFIER_ANCHORS, "nearStackOffsetY": -10},
        "minModifier": 1 - MODIFIER_NEUTRAL_FRAME,
        "maxModifier": MODIFIER_FRAME_COUNT - MODIFIER_NEUTRAL_FRAME,
        "neutralFrame": MODIFIER_NEUTRAL_FRAME,
        "sources": sources,
    }


def generate(args):
    args.output.mkdir(parents=True, exist_ok=True)
    if args.weapon_modifiers_only:
        index = args.output / "index.json"
        manifest = json.loads(index.read_text())
        if manifest.get("assetRevision") != REVISION:
            raise ValueError("Card artwork manifest uses a different asset revision")
        manifest["weaponModifiers"] = export_weapon_modifiers(args.assets, args.output, args.swfdump)
        index.write_text(json.dumps(manifest, indent=2) + "\n")
        return
    with CSV.open(encoding="utf-8-sig", newline="") as source:
        cards = list(DictReader(source))
    if args.fonts_only:
        index = args.output / "index.json"
        manifest = json.loads(index.read_text())
        if manifest.get("assetRevision") != REVISION:
            raise ValueError("Card artwork manifest uses a different asset revision")
        manifest.update(character_fonts(args.font, args.body_font, args.output, cards))
        index.write_text(json.dumps(manifest, indent=2) + "\n")
        return

    layers = {}
    def save(name, data, source, number=1):
        (args.output / name).write_bytes(data)
        layers[name] = {"source": source[0], "sourceSha256": source[1], "sourceFrame": number,
                        "sha256": sha256(data).hexdigest()}
        return name

    base_movie = DisplayList(checked_source(args.assets, FRAME), args.swfdump)
    base = {}
    for frame in (2, 7, 8, 9):
        name = f"frame-{frame}.png"
        base[str(frame)] = save(name, png_bytes(base_movie.render(frame, CARD_SIZE)), FRAME, frame)

    overlays, empty_slots = {}, {}
    for group, pin in OVERLAYS.items():
        movie = DisplayList(checked_source(args.assets, pin), args.swfdump)
        overlays[group] = {}
        for n in range(1, len(list(timeline(movie.movie))) + 1):
            result = movie.render(n, CARD_SIZE, skip=OVERLAY_SKIP)
            if result.getbbox():
                overlays[group][str(n)] = save(f"overlay-{group}-{n}.png", png_bytes(result), pin, n)
        rare = next(item["idref"] for item in movie.frame(movie.movie, 1) if item.get("name") == "rare")
        empty = movie.render(1, (70, 15), symbol=rare)
        empty_slots[group] = save(f"slots-{group}.png", png_bytes(empty), pin)

    star_movie = DisplayList(checked_source(args.assets, STAR), args.swfdump)
    star = star_movie.render(1, (10, 10))
    assert star.getbbox()
    red, green, blue, alpha = star.split()
    black = Image.new("L", star.size)
    stars = {
        str(index): save(f"star-{index}.png", png_bytes(Image.merge(
            "RGBA", tuple(channel if active else black for channel, active in zip((red, green, blue), color)) + (alpha,),
        )), STAR)
        for index, color in enumerate(CHANNELS, 1)
    }
    pin_data = ILLUSTRATION_SOURCES.read_bytes()
    illustrations, unavailable = export_card_illustrations(args.assets, cards, json.loads(pin_data), save)
    unknown = DisplayList(checked_source(args.assets, UNKNOWN_CARD), args.swfdump)
    illustrations = {"0": save("illustration-0.png", png_bytes(unknown.render(1, CARD_SIZE)), UNKNOWN_CARD), **illustrations}
    (args.output / ILLUSTRATION_SOURCES.name).write_bytes(pin_data)

    fonts = character_fonts(args.font, args.body_font, args.output, cards)
    manifest = {
        "assetRevision": REVISION, "assetRepository": "https://github.com/ni-light/Unlight-Images",
        "assetLicense": "CC-BY-ND-4.0", "width": CARD_SIZE[0], "height": CARD_SIZE[1],
        "base": base, "overlays": overlays, "emptySlots": empty_slots, "stars": stars,
        "illustrations": illustrations,
        "unavailableIllustrations": unavailable,
        **fonts,
        "layers": layers,
        "weaponModifiers": export_weapon_modifiers(args.assets, args.output, args.swfdump),
    }
    (args.output / "index.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--swfdump", type=Path)
    parser.add_argument("--font", type=Path)
    parser.add_argument("--body-font", type=Path, help="Pinned cwming.ttf, defaulting to the directory of --font")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--fonts-only", action="store_true", help="refresh the two fonts in an existing card-art output")
    mode.add_argument("--weapon-modifiers-only", action="store_true", help="refresh the weapon glyphs in existing card art")
    args = parser.parse_args()
    if not args.fonts_only and args.swfdump is None:
        parser.error("--swfdump is required for card artwork extraction")
    if not args.weapon_modifiers_only:
        if args.font is None:
            parser.error("--font is required for font extraction")
        args.body_font = args.body_font or args.font.with_name("cwming.ttf")
    generate(args)
