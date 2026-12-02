#!/usr/bin/env python3
"""Export the original Quest hit sprites from the pinned asset mirror.

Use: python3 -B tools/legacy-web/extract_quest_hit_art.py ASSET_ROOT OUTPUT \
    --ffdec /path/to/ffdec_26.6.0/ffdec.jar

Use --heal-only instead of --ffdec to extract the embedded healing bitmaps
and update an existing hit manifest without rasterizing the other effects.
Use --traps /path/to/ffdec.jar to add only the trap marks and their trigger
animations to an existing manifest.
"""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from struct import pack, unpack_from
from subprocess import check_output
from tempfile import TemporaryDirectory

from PIL import Image

from extract_battle_card_art import FFDEC_SHA256
from extract_character_card_art import REVISION, bitmap, checked_source
from extract_quest_detail_art import DEFINITION_TAGS, QUEST_STAGE_FRAME_RATE, TWIPS, nested_tags, png_bytes
from source_stage_art import tags


# Original child IDs, final reached frames (including AVM2 stop()), and parent lead-in frames.
TRACKS = {
    "slash": ("effect_hit_slash", "3592bda8ba161fa100cd8d4b9f1e5ff9faca666f588dfa7d2a8671534fa2dfa5", 11, 13, 0),
    "bullet": ("effect_hit_bullet", "042b91f16198b3fbaf423f1e51fd34567f01086d7b27b9b27a67e79d854c8b70", 5, 8, 1),
    "bulletOver": ("effect_hit_bullet_p", "86952ec2ba7a2d3a919c874a23e015545f194856f96fddf8efb7a3de84226637", 4, 8, 0),
    "blood": ("effect_dmg_blood", "c752bf12a45dbf75c2030c591023f1717d3f02de7abdd29ff32bb63c68173e30", 4, 5, 0),
}
VIEW_SIZE = 512
ORIGIN = VIEW_SIZE // 2
HEAL_SOURCE = ("data/image/game/effect_state.swf", "29a6af717ce64e095bd247b36e87c843811421d6d600e4bc902a832386a03a8e")
HEAL_SPRITE = 39
HEAL_CACHE = (-50, -50, 150, 200)  # HitHealEffect.CLIP_AREA.
HEAL_ORIGIN = (-64, -64)  # (0,1280) + (-1279,-2559) twips at cache pixel centers.


def bits(fields):
    encoded = "".join(f"{value & ((1 << width) - 1):0{width}b}" for value, width in fields)
    length = (len(encoded) + 7) // 8
    return int(encoded.ljust(length * 8, "0"), 2).to_bytes(length, "big")


def swf_tag(kind, data=b""):
    size = len(data)
    return pack("<H", (kind << 6) | min(size, 63)) + (pack("<I", size) if size >= 63 else b"") + data


def export_movie(source, sprite_id, stop_frame, lead_frames):
    records = list(tags(source))
    (sprite,) = [data for kind, data in records if kind == 39 and unpack_from("<H", data)[0] == sprite_id]
    first_placement = next(i for i, (kind, _) in enumerate(records) if kind == 26)
    if sum(kind == 1 for kind, _ in records[:first_placement]) != lead_frames:
        raise ValueError(f"Unexpected original sprite start in {source.name}")
    root = records[first_placement][1]
    if root[:6] != pack("<BHHB", 6 | (16 if lead_frames else 0), 1, sprite_id, 0):
        raise ValueError(f"Unexpected original hit registration point in {source.name}")

    # Render each original display list as a separate still on a known transparent viewport.
    # This retains the original PlaceObject operations and avoids advancing nested clips in the exporter.
    frames = []
    controls = bytearray()
    for kind, data in nested_tags(sprite):
        if kind == 1:
            frames.append(bytes(controls))
            if len(frames) == stop_frame:
                break
        elif kind in (26, 28):
            controls.extend(swf_tag(kind, data))
        else:
            raise ValueError(f"Unsupported original hit control tag {kind} in {source.name}")
    if len(frames) != stop_frame:
        raise ValueError(f"Incomplete original hit timeline in {source.name}")

    definitions = bytearray()
    for kind, data in records:
        if kind in DEFINITION_TAGS and kind != 39:
            if unpack_from("<H", data)[0] >= 100:
                raise ValueError(f"Unexpected original definition outside export range in {source.name}")
            definitions.extend(swf_tag(kind, data))

    # SWF RECT and MATRIX are signed bitfields in twips. The sole added transform
    # places registration (0,0) at the exact integer center of the export viewport.
    edge = VIEW_SIZE * TWIPS
    edge_bits = edge.bit_length() + 1
    rect = bits([(edge_bits, 5), *((value, edge_bits) for value in (0, edge, 0, edge))])
    shift = ORIGIN * TWIPS
    shift_bits = shift.bit_length() + 1
    matrix = bits([(0, 2), (shift_bits, 5), (shift, shift_bits), (shift, shift_bits)])
    stage = bytearray()
    for index, display in enumerate(frames, 100):
        definitions.extend(swf_tag(39, pack("<HH", index, 1) + display + swf_tag(1) + swf_tag(0)))
        if index > 100:
            stage.extend(swf_tag(28, pack("<H", 1)))
        stage.extend(swf_tag(26, pack("<BHH", 6, 1, index) + matrix))
        stage.extend(swf_tag(1))
    body = rect + pack("<HH", 24 * 256, stop_frame) + definitions + stage + swf_tag(0)
    return b"FWS" + source.read_bytes()[3:4] + pack("<I", len(body) + 8) + body


# TrapEffect ("trap_a" to "trap_e": frame 1 with two turns left, frame 2 with one) and TrapActionEffect
# ("trap_act_a" to "trap_act_e": 11 frames, stopped on the last): root child name -> sprite ID and frame count.
# A sprite ID of None renders the root placement itself, which carries that child's filter.
TRAP_SOURCES = {
    "mark": ("effect_trap", "96999258f0e025f8068fe617d432f79a058724e2276366fa8a1c3baaf41daed5", {"a": (7, 2), "b": (11, 2), "c": (12, 2), "d": (13, 2), "e": (None, 1)}, "trap_"),
    "action": ("effect_trap_act", "c6f646bcb6425d51452ddd8f2c44b6c947f38a0dccef981ebaba006121a7c75b", {"a": (5, 11), "b": (9, 11), "c": (13, 11), "d": (17, 11), "e": (21, 11)},
               "trap_act_"),
}
TRAP_VIEW = 1024


def stills_movie(source, displays, view):
    """One frame per display list, each drawn at the centre of a transparent `view` pixel square."""
    records = list(tags(source))
    definitions = bytearray()
    for kind, data in records:
        if kind in DEFINITION_TAGS or kind == 39:
            if unpack_from("<H", data)[0] >= 100:
                raise ValueError(f"Unexpected original definition outside export range in {source.name}")
            definitions.extend(swf_tag(kind, data))
    edge = view * TWIPS
    edge_bits = edge.bit_length() + 1
    rect = bits([(edge_bits, 5), *((value, edge_bits) for value in (0, edge, 0, edge))])
    shift = view // 2 * TWIPS
    shift_bits = shift.bit_length() + 1
    matrix = bits([(0, 2), (shift_bits, 5), (shift, shift_bits), (shift, shift_bits)])
    stage = bytearray()
    for index, display in enumerate(displays, 100):
        definitions.extend(swf_tag(39, pack("<HH", index, 1) + display + swf_tag(1) + swf_tag(0)))
        if index > 100:
            stage.extend(swf_tag(28, pack("<H", 1)))
        stage.extend(swf_tag(26, pack("<BHH", 6, 1, index) + matrix))
        stage.extend(swf_tag(1))
    body = rect + pack("<HH", 24 * 256, len(displays)) + definitions + stage + swf_tag(0)
    return b"FWS" + source.read_bytes()[3:4] + pack("<I", len(body) + 8) + body


def root_child(records, name):
    """The root PlaceObject2/3 that names a child: its raw tag and its translation in pixels."""
    for kind, data in records:
        if kind not in (26, 70) or name.encode() + b"\0" not in data:
            continue
        flags = data[0]
        offset = 4 if kind == 70 else 3  # flags (one or two bytes) and depth
        if kind == 70 and data[1] & 8:
            raise ValueError("Unsupported class name in a root placement")
        if not flags & 2 or not flags & 4:
            raise ValueError("Unexpected root placement")
        offset += 2
        # MATRIX without scale or rotation: two zero bits, then the translation.
        stream = int.from_bytes(data[offset:offset + 9], "big")
        total = 72
        if stream >> (total - 2):
            raise ValueError("Unexpected scaled root placement")
        width = (stream >> (total - 7)) & 31
        def signed(position):
            value = (stream >> (total - 7 - position - width)) & ((1 << width) - 1) if width else 0
            return value - (1 << width) if width and value >> (width - 1) else value
        return swf_tag(kind, data), (signed(0) / TWIPS, signed(width) / TWIPS)
    raise ValueError(f"Missing root child {name}")


def export_traps(assets, output, ffdec, manifest):
    provenance = manifest.setdefault("provenance", {})
    traps = manifest["traps"] = {}
    for group, (name, digest, children, prefix) in TRAP_SOURCES.items():
        relative = f"data/image/game/{name}.swf"
        source = checked_source(assets, (relative, digest))
        records = list(tags(source))
        displays, owners = [], []
        offsets = {}
        for key, (sprite_id, count) in children.items():
            placement, offsets[key] = root_child(records, prefix + key)
            if sprite_id is None:
                # The filter belongs to the root placement, so the child is drawn through it, at its own position.
                displays.append(placement)
                owners.append((key, 1))
                offsets[key] = (0.0, 0.0)
                continue
            (sprite,) = [data for kind, data in records if kind == 39 and unpack_from("<H", data)[0] == sprite_id]
            controls = bytearray()
            frames = 0
            for kind, data in nested_tags(sprite):
                if kind == 1:
                    frames += 1
                    displays.append(bytes(controls))
                    owners.append((key, frames))
                    if frames == count:
                        break
                elif kind in (26, 28, 70):
                    controls.extend(swf_tag(kind, data))
                elif kind != 0:
                    raise ValueError(f"Unsupported trap control tag {kind} in {source.name}")
            if frames != count:
                raise ValueError(f"Incomplete trap timeline {prefix}{key} in {source.name}")
        tracks = {key: [] for key in children}
        files = {}
        with TemporaryDirectory(prefix="unlight-trap-frames-") as directory:
            scratch = Path(directory)
            movie = scratch / source.name
            movie.write_bytes(stills_movie(source, displays, TRAP_VIEW))
            check_output(["java", "-Xmx512m", "-Djava.awt.headless=true", f"-Duser.home={scratch}", "-jar", ffdec,
                          "-onerror", "abort", "-format", "frame:png", "-export", "frame", scratch, movie])
            for number, (key, frame) in enumerate(owners, 1):
                with Image.open(scratch / f"{number}.png") as captured:
                    image = captured.convert("RGBA")
                if image.size != (TRAP_VIEW, TRAP_VIEW):
                    raise ValueError(f"Unexpected export viewport in {relative}")
                bounds = image.getchannel("A").getbbox()
                if bounds is None:
                    tracks[key].append(None)
                    continue
                left, top, right, bottom = bounds
                if min(left, top) <= 0 or max(right, bottom) >= TRAP_VIEW:
                    raise ValueError(f"Trap frame touches the export viewport edge in {relative}")
                cropped = image.crop(bounds)
                pixels = png_bytes(cropped)
                pixel_digest = sha256(pixels).hexdigest()
                if pixel_digest not in files:
                    filename = f"trap-{group}-{key}-{frame:02}.png"
                    (output / filename).write_bytes(pixels)
                    provenance[filename] = {"source": relative, "sourceSha256": digest, "sourceInstance": prefix + key,
                                            "sourceFrame": frame, "sha256": pixel_digest}
                    files[pixel_digest] = filename
                tracks[key].append({"file": files[pixel_digest], "x": left - TRAP_VIEW // 2, "y": top - TRAP_VIEW // 2,
                                    "width": cropped.width, "height": cropped.height})
        traps[group] = {key: {"x": offsets[key][0], "y": offsets[key][1], "frames": frames,
                              **({"framesPerSecond": QUEST_STAGE_FRAME_RATE} if group == "action" else {})}
                        for key, frames in tracks.items()}


def export_heal(assets, output, effects, provenance):
    source = checked_source(assets, HEAL_SOURCE)
    records = list(tags(source))
    (sprite,) = [data for kind, data in records if kind == 39 and unpack_from("<H", data)[0] == HEAL_SPRITE]
    # The named root child places each rectangular, non-smoothed bitmap at
    # the same registration. The other frames only replace its character ID.
    if (26, bytes.fromhex("260100270018000a006865616c00")) not in records:
        raise ValueError(f"Unexpected original heal registration in {source.name}")
    shape_ids = range(2, 39, 2)
    timeline = []
    for frame, shape_id in enumerate(shape_ids, 1):
        placement = pack("<BHH", 6 if frame == 1 else 3, 1, shape_id)
        if frame == 1:
            placement += bytes.fromhex("1bb01b0080")
        timeline.extend(((26, placement), (1, b"")))
    timeline.extend(((28, pack("<H", 1)), (1, b"")))
    if unpack_from("<HH", sprite) != (HEAL_SPRITE, 20) or list(nested_tags(sprite)) != timeline:
        raise ValueError(f"Unexpected original heal timeline in {source.name}")

    definitions = {unpack_from("<H", data)[0]: (kind, data) for kind, data in records if kind in (2, 36)}
    frames = []
    relative, source_digest = HEAL_SOURCE
    clip_x, clip_y, clip_width, clip_height = HEAL_CACHE
    origin_x, origin_y = HEAL_ORIGIN
    for frame, shape_id in enumerate(shape_ids, 1):
        bitmap_id = shape_id - 1
        shape_kind, shape = definitions[shape_id]
        # Each DefineShape covers the same 128x256 bitmap tile. The bitmap
        # fill has no effective scale change at the integer cache pixels.
        rectangle = (pack("<H", shape_id) + bytes.fromhex("700004ff80009ff80143") + pack("<H", bitmap_id)
                     + bytes.fromhex("d93fe004ffc000001015a9ff0007c53ffecb00f8d803d89ff000"))
        kind, data = definitions[bitmap_id]
        if (shape_kind, shape) != (2, rectangle) or kind != 36 or unpack_from("<BHH", data, 2) != (5, 128, 256):
            raise ValueError(f"Unexpected original heal bitmap {bitmap_id} in {source.name}")
        image = bitmap(source, kind, data)
        left, top, right, bottom = image.getchannel("A").getbbox()
        x, y = origin_x + left, origin_y + top
        if x < clip_x or y < clip_y or origin_x + right > clip_x + clip_width or origin_y + bottom > clip_y + clip_height:
            raise ValueError(f"Original heal bitmap {bitmap_id} exceeds the cache border")
        cropped = image.crop((left, top, right, bottom))
        pixels = png_bytes(cropped)
        filename = f"heal-{frame:02}.png"
        (output / filename).write_bytes(pixels)
        frames.append({"file": filename, "x": x, "y": y, "width": cropped.width, "height": cropped.height})
        provenance[filename] = {"source": relative, "sourceSha256": source_digest, "sourceSprite": HEAL_SPRITE,
                                "sourceFrame": frame, "sourceBitmap": bitmap_id, "sha256": sha256(pixels).hexdigest()}
    effects["heal"] = {"frames": [*frames, None], "framesPerSecond": QUEST_STAGE_FRAME_RATE, "holdLast": False,
                       "sourceFramesPerSecond": 24, "sourceCache": list(HEAL_CACHE), "decoder": "SWF DefineBitsLossless2"}


def export_hits(args, effects, provenance):
    for key, (name, digest, sprite_id, stop_frame, lead_frames) in TRACKS.items():
        relative = f"data/image/game/{name}.swf"
        source = checked_source(args.assets, (relative, digest))
        frames = [None] * lead_frames
        files = {}
        with TemporaryDirectory(prefix="unlight-hit-frames-") as directory:
            scratch = Path(directory)
            movie = scratch / source.name
            movie.write_bytes(export_movie(source, sprite_id, stop_frame, lead_frames))
            check_output(["java", "-Xmx256m", "-Djava.awt.headless=true", f"-Duser.home={scratch}", "-jar", args.ffdec,
                          "-onerror", "abort", "-format", "frame:png", "-export", "frame", scratch, movie])
            for number in range(1, stop_frame + 1):
                with Image.open(scratch / f"{number}.png") as captured:
                    image = captured.convert("RGBA")
                if image.size != (VIEW_SIZE, VIEW_SIZE):
                    raise ValueError(f"Unexpected export viewport in {relative}")
                bounds = image.getchannel("A").getbbox()
                if bounds is None:
                    frames.append(None)
                    continue
                left, top, right, bottom = bounds
                if min(left, top) <= 0 or max(right, bottom) >= VIEW_SIZE:
                    raise ValueError(f"Original hit frame touches the export viewport edge in {relative}")
                cropped = image.crop(bounds)
                pixels = png_bytes(cropped)
                pixel_digest = sha256(pixels).hexdigest()
                if pixel_digest not in files:
                    filename = f"{key}-{number:02}.png"
                    (args.output / filename).write_bytes(pixels)
                    provenance[filename] = {"source": relative, "sourceSha256": digest,
                                            "sourceSprite": sprite_id, "sourceFrame": number, "sha256": pixel_digest}
                    files[pixel_digest] = filename
                frames.append({"file": files[pixel_digest], "x": left - ORIGIN, "y": top - ORIGIN,
                               "width": cropped.width, "height": cropped.height})
        effects[key] = {"frames": frames, "framesPerSecond": QUEST_STAGE_FRAME_RATE, "holdLast": frames[-1] is not None}


def generate(args):
    if args.ffdec and sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError("Expected ffdec.jar from the JPEXS 26.6.0 ZIP release")
    args.output.mkdir(parents=True, exist_ok=True)
    index = args.output / "index.json"
    manifest = {"assetRevision": REVISION, "assetRepository": "https://github.com/ni-light/Unlight-Images",
                "assetLicense": "CC-BY-ND-4.0", "renderer": "JPEXS FFDec 26.6.0", "rendererSha256": FFDEC_SHA256}
    if (args.heal_only or args.traps) and index.exists():
        previous = json.loads(index.read_text(encoding="utf-8"))
        if any(previous.get(key) != value for key, value in manifest.items()):
            raise ValueError("Existing hit manifest was generated from a different source revision")
        manifest = previous
    effects, provenance = manifest.setdefault("effects", {}), manifest.setdefault("provenance", {})
    if args.traps:
        if sha256(args.traps.read_bytes()).hexdigest() != FFDEC_SHA256:
            raise ValueError("Expected ffdec.jar from the JPEXS 26.6.0 ZIP release")
        export_traps(args.assets, args.output, args.traps, manifest)
        index.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        return
    if args.ffdec:
        export_hits(args, effects, provenance)
    export_heal(args.assets, args.output, effects, provenance)
    index.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("output", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--ffdec", type=Path)
    mode.add_argument("--heal-only", action="store_true")
    mode.add_argument("--traps", type=Path, metavar="FFDEC")
    generate(parser.parse_args())


if __name__ == "__main__":
    main()
