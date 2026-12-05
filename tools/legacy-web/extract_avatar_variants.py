#!/usr/bin/env python3
"""List the avatar parts that pick a random frame when they load.

Many part movies (head dolls, hand figures, fairies, some hair) run
`gotoAndStop(first + Math.floor(Math.random() * count))` in their first frame script, so each loaded copy stops on one
of `count` variants. This script finds them: it reads every catalogued part movie, decompiles the ones with more than
one root frame with JPEXS FFDec, and writes `{name: [first, last]}` for the random ones. Any other multi-frame script
stops the export, so a new pattern is not missed. Movies with more frames but no script loop between identical
frames and are left out.

    python3 -B tools/legacy-web/extract_avatar_variants.py --mirror <assets> --ffdec /tmp/ffdec/ffdec.jar \
        --output source-login/avatar-variants.json
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
import struct
import subprocess
from tempfile import TemporaryDirectory
import zlib

from package_avatar_assets import MANIFEST, PART_DIRECTORY

RANDOM = re.compile(r"gotoAndStop\((\d+) \+ Math\.floor\(Math\.random\(\) \* (\d+)\)\);")
FRAME_SCRIPT = re.compile(r"function (frame\d+)\(\) : \*\s*\{(.*?)\}", re.S)


def root_frames(data):
    if data[:3] == b"CWS":
        data = data[:8] + zlib.decompress(data[8:])
    elif data[:3] != b"FWS":
        raise ValueError("Unexpected SWF signature")
    rect = (5 + 4 * (data[8] >> 3) + 7) // 8
    return struct.unpack_from("<H", data, 8 + rect + 2)[0]


def frame_scripts(ffdec, movie, scratch):
    out = scratch / movie.stem
    subprocess.run(["java", "-Djava.awt.headless=true", "-jar", str(ffdec), "-export", "script", str(out), str(movie)],
                   check=True, capture_output=True, timeout=300)
    source = "\n".join(file.read_text(encoding="utf-8") for file in sorted(out.rglob("*.as")))
    return {name: " ".join(body.split()) for name, body in FRAME_SCRIPT.findall(source)}


def classify(name, frames, scripts):
    if not scripts:
        return None
    first = scripts.get("frame1", "")
    if first == "stop();":
        return None
    match = RANDOM.fullmatch(first)
    others = {key: value for key, value in scripts.items() if key != "frame1" and value != "stop();"}
    if not match or others:
        raise ValueError(f"Unexpected frame script in {name}: {first!r} {others!r}")
    start, count = int(match[1]), int(match[2])
    if start < 1 or count < 1 or start + count - 1 > frames:
        raise ValueError(f"Random frame range outside the timeline in {name}")
    return [start, start + count - 1]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--mirror", type=Path, required=True)
    parser.add_argument("--ffdec", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=4)
    args = parser.parse_args()
    catalogue = json.loads(MANIFEST.read_text(encoding="utf-8"))
    movies = []
    for path, expected in sorted(catalogue["assets"].items()):
        if not path.startswith(f"{PART_DIRECTORY}/"):
            continue
        file = args.mirror / path
        data = file.read_bytes()
        if sha256(data).hexdigest() != expected["sha256"]:
            raise ValueError(f"Incorrect original asset: {path}")
        frames = root_frames(data)
        if frames > 1:
            movies.append((file, frames))
    with TemporaryDirectory() as temporary, ThreadPoolExecutor(args.jobs) as pool:
        scratch = Path(temporary)
        scripts = list(pool.map(lambda item: frame_scripts(args.ffdec, item[0], scratch), movies))
    variants = {}
    for (file, frames), found in zip(movies, scripts):
        span = classify(file.stem, frames, found)
        if span:
            variants[file.stem] = span
    result = {"assetRevision": catalogue["assetRevision"], "variants": dict(sorted(variants.items()))}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(f"{len(movies)} multi-frame part movies, {len(variants)} pick a random frame "
          f"({sum(last - first + 1 for first, last in variants.values())} variants).")


if __name__ == "__main__":
    main()
