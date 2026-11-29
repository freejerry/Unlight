#!/usr/bin/env python3
"""Export pinned original Quest feat and passive timelines without ActionScript.

python3 -B tools/legacy-web/extract_quest_feat_art.py ASSETS OUTPUT \
    --ffdec /path/to/ffdec_26.6.0/ffdec.jar
"""

import argparse
from hashlib import sha256
import json
from os import getpid
from pathlib import Path
from struct import pack, unpack_from
from subprocess import Popen
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from zlib import decompress

from source_stage_art import tags


REVISION = "0ec2d2ffb0e294e46cd0edfb84c9778e3dd4ed0e"
FFDEC_SHA256 = "3f1b1993a8ab34d4910192931236074d2c69db23e23d69cd16848c851b1995c3"
FEATS = {
    "bash": {
        "ids": [25, 26], "name": "猛擊", "file": "public/image/cutinchara03_skl00.swf",
        "sha256": "59b8e17c44df7521e4887c7c2a0dda21d77a1fca1753263eb68f97c330eddf59",
        "frames": 41, "childStops": {21: 4, 25: 3},
    },
    "blood-blessing": {
        "ids": [31, 32], "name": "血之恩賜", "file": "public/image/cutinchara03_skl02.swf",
        "sha256": "053fdbd0049b7caf4069793b1d3a84d7dae18d31dfcdbadf0cc7f6fc8538438d",
        "frames": 51, "childStops": {},
    },
    "precision": {
        "ids": [1, 2], "name": "精密射擊", "file": "public/image/cutinchara01_skl00.swf",
        "sha256": "c7f34bfef8024daa333ede7e566e4e76900e2463b9fed22df4e36043590ccfb7",
        "frames": 48, "childStops": {20: 4},
    },
    "counter-guard": {
        "ids": [100], "name": "攻防抗衡", "file": "public/image/cutinchara09_skl01.swf",
        "sha256": "623ce272da2bbdeb65a89046097b347677b86e6b4f4466d5dc115eea8fe276b9",
        "frames": 46, "childStops": {}, "sourceCanvas": (944, 704),
    },
    "thorn-forest": {
        "ids": [7], "name": "茨林", "file": "public/image/cutinchara01_skl02.swf",
        "sha256": "10a5507d407ce002f37120e944495cefc7c1c6b6081aebc71aeeb2eafb731131",
        "frames": 56, "childStops": {},
    },
    "ancient-casket": {
        "ids": [491], "name": "古老之棺", "file": "public/image/cutinmon043_00_skl00.swf",
        "sha256": "95e15a6fb6fd682726c58466b283b03f96737e5d8d29eedbc65a1e7397d65e6b",
        "frames": 48, "childStops": {},
    },
    "afterimage": {
        "ids": [496], "name": "殘像劍", "file": "public/image/cutinmon043_02_skl02.swf",
        "sha256": "4275acf9ee133cf2086d78f42e1a8f8fc9340d5012d9a1fdb5c39491231a9481",
        "frames": 48, "childStops": {},
    },
    "wicked-blue-eye": {
        "ids": [521], "name": "碧之魔眼", "file": "public/image/cutinmon050_00_skl00.swf",
        "sha256": "23bb28bbb56a93dc6ce261a0a4299504fb92da94d9a1b4a53b2c81fd59c849db",
        "frames": 48, "childStops": {7: 9},
    },
    "i-choose-you": {
        "ids": [1262], "name": "I Choose You", "file": "public/image/cutinchara64_skl02.swf",
        "sha256": "8cc8fd50f386f91c43a4913faacbb1799e812c2324d4fdf8fe63fc1f6bc2270c",
        "frames": 51, "childStops": {29: 9},
    },
    "trouble-craft": {
        "ids": [1264], "name": "創贈麻煩", "file": "public/image/cutinchara64_skl03.swf",
        "sha256": "0959e55b929576574d637dfaad4e3e3c405c50f88398907de606dd29e8f584f6",
        "frames": 52, "childStops": {},
        "renderLimits": {"heap_mib": 40, "rss_budget_kib": 120 * 1024},
    },
    "spread-of-troy": {
        "ids": [1410], "name": "特洛伊擴散", "file": "public/image/cutinchara71_skl00.swf",
        "sha256": "c582cae97c0912a0d9454db7c2e05843e9cf99a67c97d78588e17c2782c9f6f5",
        "frames": 35, "childStops": {9: 5},
    },
}
PASSIVES = {
    "creator": {
        # The Traditional Chinese original gateway serves the _ch sibling for the catalog's base URL.
        "ids": [7], "name": "創造主", "file": "public/image/cutinmon099_00_psv00_ch.swf",
        "sha256": "9c03f9bc043c13c456aed266802e6238bcb2e84bba5e9070abce01af89542c89",
        "frames": 235, "sourceSprite": 20, "childStops": {}, "depth": 26,
        "framesPerSecond": 24 * 1.7,
    },
}
CLIPS = FEATS | PASSIVES
WIDTH, HEIGHT = 760, 680
VISIBLE_STAGE_WIDTH = 780
FPS = 24
RSS_BUDGET_KIB = 96 * 1024
CGROUP_MARGIN_BYTES = 160_000_000
END = b"\0\0"
FRAME = b"\x40\0"


def tag_bytes(kind, data):
    size = len(data)
    return pack("<H", (kind << 6) | min(size, 63)) + (pack("<I", size) if size >= 63 else b"") + data


def nested_tags(data):
    position = 4
    while position + 2 <= len(data):
        header = unpack_from("<H", data, position)[0]
        position += 2
        kind, size = header >> 6, header & 63
        if size == 63:
            size = unpack_from("<I", data, position)[0]
            position += 4
        if not kind:
            break
        yield kind, data[position:position + size]
        position += size


def sprite_frame_references(records, clip):
    symbol, total = clip["sourceSprite"], clip["frames"]
    (placement,) = [payload for kind, payload in records if kind == 26]
    if placement[:5] != pack("<BHH", 6, 1, symbol):
        raise ValueError(f"Unexpected passive clip registration for {clip['file']}")
    (sprite,) = [payload for kind, payload in records
                 if kind == 39 and unpack_from("<H", payload)[0] == symbol]
    if unpack_from("<HH", sprite) != (symbol, total):
        raise ValueError(f"Unexpected passive clip frame count for {clip['file']}")
    references = []
    changed = False
    for kind, _ in nested_tags(sprite):
        if kind == 1:
            references.append(len(references) + 1 if changed or not references else references[-1])
            changed = False
        elif kind in (26, 28):
            changed = True
        else:
            raise ValueError(f"Unexpected passive display-list tag {kind} for {clip['file']}")
    if len(references) != total:
        raise ValueError(f"Incomplete passive clip timeline for {clip['file']}")
    # All placed child sprites in this source are static. A held display list
    # is therefore identical until the next PlaceObject or RemoveObject tag.
    if any(unpack_from("<HH", payload)[1] != 1 for kind, payload in records
           if kind == 39 and unpack_from("<H", payload)[0] != symbol):
        raise ValueError(f"Passive clip contains an animated secondary symbol in {clip['file']}")
    return references


def export_movie(source, feat):
    raw = source.read_bytes()
    if sha256(raw).hexdigest() != feat["sha256"]:
        raise ValueError(f"Expected pinned original artifact {feat['file']}")
    body = decompress(raw[8:]) if raw[:3] == b"CWS" else raw[8:]
    rect_end = (5 + 4 * (body[0] >> 3) + 7) // 8
    fps, total = unpack_from("<HH", body, rect_end)
    has_root_sprite = "sourceSprite" in feat
    if (fps, total) != (FPS * 256, 1 if has_root_sprite else feat["frames"]):
        raise ValueError(f"Unexpected FeatImage frame clock in {source.name}")
    records = list(tags(source))
    references = sprite_frame_references(records, feat) if has_root_sprite else range(1, feat["frames"] + 1)
    result = bytearray(body[:rect_end + 2] + pack("<H", feat["frames"]))
    prepared = set()
    for kind, payload in records:
        # The external Loader composes transparent content. Drop publication
        # background, ABC, SymbolClass and Scene/FrameLabel scripting metadata.
        if kind in (9, 76, 82, 86):
            continue
        if kind == 39:
            symbol, frames = unpack_from("<HH", payload)
            if symbol in feat["childStops"]:
                stop = feat["childStops"][symbol]
                if not 0 < stop <= frames:
                    raise ValueError(f"Unexpected child stop in {source.name} symbol {symbol}")
                retained = bytearray()
                shown = 0
                for child_kind, data in nested_tags(payload):
                    if child_kind not in (1, 26, 28, 70):
                        raise ValueError(f"Unexpected child control tag in {source.name} symbol {symbol}")
                    retained.extend(tag_bytes(child_kind, data))
                    shown += child_kind == 1
                    if shown == stop:
                        break
                if shown != stop:
                    raise ValueError(f"Incomplete child timeline in {source.name} symbol {symbol}")
                # The only AVM2 frame actions are stop() at these source frames.
                # Keep displaying the stopped source composition to root end.
                payload = pack("<HH", symbol, total) + retained + FRAME * (total - stop) + END
                prepared.add(symbol)
        result.extend(tag_bytes(kind, payload))
    if prepared != feat["childStops"].keys():
        raise ValueError(f"Missing source child stop controls in {source.name}")
    if has_root_sprite:
        # Keep the original root placement while exposing each child frame to FFDec.
        result.extend(FRAME * (feat["frames"] - 1))
    result.extend(END)
    return b"FWS" + raw[3:4] + pack("<I", len(result) + 8) + result, references


def rss_kib(pid):
    path = Path(f"/proc/{pid}/status")
    try:
        return next(int(line.split()[1]) for line in path.read_text().splitlines() if line.startswith("VmRSS:"))
    except (FileNotFoundError, ProcessLookupError, StopIteration):
        return 0


def available_cgroup_memory():
    try:
        path = Path("/sys/fs/cgroup")
        return int((path / "memory.max").read_text()) - int((path / "memory.current").read_text())
    except (FileNotFoundError, ValueError):
        return None


def render_frames(ffdec, movie, destination, *, heap_mib=24, rss_budget_kib=RSS_BUDGET_KIB, selected=()):
    # A single interpreter worker avoids the Java JIT and GUI memory overhead.
    # Feed no ABC to FFDec. It rasterizes original SWF display-list primitives.
    command = [
        "java", "-Xint", "-Xms6m", f"-Xmx{heap_mib}m", "-Xss192k", "-XX:MaxMetaspaceSize=18m",
        "-XX:CompressedClassSpaceSize=6m", "-XX:ReservedCodeCacheSize=3m",
        "-XX:ActiveProcessorCount=1", "-XX:+UseSerialGC", "-Djava.awt.headless=true",
        f"-Duser.home={destination}", "-jar", str(ffdec), "-onerror", "abort",
    ]
    if selected:
        command.extend(("-select", ",".join(map(str, selected))))
    command.extend(("-format", "frame:png", "-export", "frame", str(destination), str(movie)))
    destination.mkdir()
    with (destination.parent / f"{movie.stem}.log").open("w+") as log:
        with Popen(command, stdout=log, stderr=log) as process:
            deadline = monotonic() + 240
            while process.poll() is None:
                spare = available_cgroup_memory()
                if rss_kib(getpid()) + rss_kib(process.pid) > rss_budget_kib or (
                    spare is not None and spare < CGROUP_MARGIN_BYTES
                ) or monotonic() > deadline:
                    process.kill()
                    raise RuntimeError(f"Stopped bounded frame export for {movie.stem}")
                sleep(.03)
            if process.returncode:
                log.seek(0)
                raise RuntimeError(log.read().strip())


def collect_frames(output, exports, index):
    from PIL import Image
    from extract_quest_detail_art import png_bytes

    provenance = index["provenance"]
    for key, (frames_dir, references) in exports.items():
        feat = CLIPS[key]
        source_canvas = feat.get("sourceCanvas", (WIDTH, HEIGHT))
        frames, files = {}, {}
        for number in dict.fromkeys(references):
            with Image.open(frames_dir / f"{number}.png") as original:
                image = original.convert("RGBA")
            if image.size != source_canvas:
                raise ValueError(f"Unexpected original stage crop for {key} frame {number}")
            # The Loader displays only the battle viewport, while the other
            # side still mirrors around Unlight.WIDTH (760px) in FeatImage.as.
            if image.width > VISIBLE_STAGE_WIDTH or image.height > HEIGHT:
                image = image.crop((0, 0, VISIBLE_STAGE_WIDTH, HEIGHT))
            bounds = image.getbbox()
            if bounds is None:
                frames[number] = None
                continue
            left, top, _, _ = bounds
            result = image.crop(bounds)
            png = png_bytes(result)
            digest = sha256(png).hexdigest()
            if digest not in files:
                file = f"{key}-{number:02}.png"
                (output / file).write_bytes(png)
                files[digest] = file
                provenance[file] = {"source": feat["file"], "sourceSha256": feat["sha256"],
                                    "sourceFrame": number, "sha256": digest}
                if "sourceSprite" in feat:
                    provenance[file]["sourceSprite"] = feat["sourceSprite"]
            frames[number] = {"file": files[digest], "x": left, "y": top, "width": result.width, "height": result.height}
        timeline = [frames[number] for number in references]
        if timeline[-1] is not None or not any(timeline):
            raise ValueError(f"Unexpected original final frame for {key}")
        data = {"name": feat["name"], "framesPerSecond": feat.get("framesPerSecond", FPS), "frames": timeline, "holdLast": False,
                "source": feat["file"], "sourceSha256": feat["sha256"], "sourceChildStops": feat["childStops"]}
        if "sourceCanvas" in feat:
            data["sourceCanvas"] = list(source_canvas)
        if "sourceSprite" in feat:
            data.update(sourceSprite=feat["sourceSprite"], sourceFramesPerSecond=FPS, depth=feat["depth"])
        definitions = index.setdefault("passives" if key in PASSIVES else "feats", {})
        definitions.update((id, data) for id in feat["ids"])
    (output / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf8")


def extract(assets, output, ffdec, clip=None):
    if sha256(ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError("Expected the pinned JPEXS FFDec 26.6.0 renderer")
    index = {"assetRevision": REVISION, "renderer": "JPEXS FFDec 26.6.0", "rendererSha256": FFDEC_SHA256,
             "stage": [WIDTH, HEIGHT], "depth": 33, "otherMirrorX": WIDTH, "cue": "/public/sound/se/ulse13.mp3",
             "feats": {}, "provenance": {}}
    if clip:
        previous = json.loads((output / "index.json").read_text(encoding="utf8"))
        if any(previous[key] != value for key, value in index.items() if key not in ("feats", "provenance")):
            raise ValueError("Feat art manifest uses different source or stage settings")
        index = previous
    with TemporaryDirectory(prefix="unlight-feat-render-") as directory:
        scratch = Path(directory)
        exports = {}
        for key in (clip,) if clip else CLIPS:
            feat = CLIPS[key]
            movie = scratch / f"{key}.swf"
            source, references = export_movie(assets / feat["file"], feat)
            movie.write_bytes(source)
            selected = tuple(dict.fromkeys(references)) if "sourceSprite" in feat else ()
            destination = scratch / key
            exports[key] = destination, references
            render_frames(ffdec, movie, destination, selected=selected, **feat.get("renderLimits", {}))
        output.mkdir(parents=True, exist_ok=True)
        collect_frames(output, exports, index)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--ffdec", type=Path, required=True)
    parser.add_argument("--clip", choices=CLIPS, help="refresh only this cut-in in an existing output")
    args = parser.parse_args()
    extract(args.assets, args.output, args.ffdec, args.clip)


if __name__ == "__main__":
    main()
