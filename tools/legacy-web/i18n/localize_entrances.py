#!/usr/bin/env python3
"""Localize lobby-art/entrances.png, the full-stage still of entrance_ch.swf.

The committed still was cut from the TCN movie's first frame without its stage colour and sale ribbon. ffdec renders
the first frame of each language build; the regions where the localized render differs from the TCN render (the
serial-code button and the INFO banner) are pasted over the committed still, with the SWF's stage colour keyed out.

    python3 -B tools/legacy-web/i18n/localize_entrances.py ASSETS FFDEC --lang ja
"""
import argparse
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[3]
STILL = ROOT / "source-login/lobby-art/entrances.png"


def render(ffdec, swf, directory):
    subprocess.run(["java", "-jar", str(ffdec), "-format", "frame:png", "-select", "1", "-export", "frame",
                    str(directory), str(swf)], check=True, capture_output=True)
    return np.asarray(Image.open(directory / "1.png").convert("RGBA")).astype(np.int16)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("assets", type=Path)
    parser.add_argument("ffdec", type=Path)
    parser.add_argument("--lang", choices=("ja", "en"), required=True)
    args = parser.parse_args()
    lobby = args.assets / "data/image/lobby"
    suffix = "jp" if args.lang == "ja" else ("en" if (lobby / "entrance_en.swf").is_file() else "jp")
    with tempfile.TemporaryDirectory() as scratch:
        scratch = Path(scratch)
        chinese = render(args.ffdec, lobby / "entrance_ch.swf", scratch / "ch")
        localized = render(args.ffdec, lobby / f"entrance_{suffix}.swf", scratch / suffix)
    stage = chinese[0, 0, :3]
    changed = np.abs(chinese - localized).max(axis=2) > 24
    labels, count = ndimage.label(ndimage.binary_dilation(changed, iterations=6))
    still = np.asarray(Image.open(STILL).convert("RGBA")).copy()
    for box in ndimage.find_objects(labels):
        ys, xs = box
        # The sale ribbon is hidden in the committed still in every language.
        if ys.stop <= 175 and xs.start < 220:
            continue
        patch = localized[ys, xs].copy()
        keyed = (np.abs(patch[..., :3] - stage).max(axis=2) == 0)
        patch[keyed] = 0
        still[ys, xs] = patch.astype(np.uint8)
    target = ROOT / f"source-login/i18n/{args.lang}/lobby-art-still/entrances.png"
    target.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(still).save(target, optimize=True)
    print(f"{count} changed regions -> {target.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
