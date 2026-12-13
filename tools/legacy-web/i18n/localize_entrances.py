#!/usr/bin/env python3
"""Localize lobby-art/entrances.png, the full-stage still of entrance_ch.swf, and the hover button states over it.

The committed still was cut from the TCN movie's first frame without its stage colour and sale ribbon. ffdec renders
the first frame of each language build; the regions where the localized render differs from the TCN render (the
serial-code button and the INFO banner) are pasted over the committed still, with the SWF's stage colour keyed out.

The hover layers (lobby-art/hover: up/over of each entrance button) are the movie's DefineButton2 states. Every
button is exported from both builds; a hover file that is a state of a TCN button whose localized twin differs (the
serial-code button) is replaced by that twin's state and mapped in <lang>-art.json. The English build numbers its
symbols differently, so a changed button's twin is the one localized button of the same size that matches no TCN
button.

    python3 -B tools/legacy-web/i18n/localize_entrances.py ASSETS FFDEC --lang ja
"""
import json
import argparse
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[3]
STILL = ROOT / "source-login/lobby-art/entrances.png"
HOVER = ROOT / "source-login/lobby-art/hover"
STATES = {"up": "1_up.png", "over": "2_over.png"}
SAME = 6  # largest premultiplied difference that still counts as the same image


def buttons(ffdec, swf, directory):
    subprocess.run(["java", "-jar", str(ffdec), "-format", "button:png", "-export", "button", str(directory), str(swf)],
                   check=True, capture_output=True)
    return {folder.name: {state: np.asarray(Image.open(folder / name).convert("RGBA")).astype(np.int32)
                          for state, name in STATES.items() if (folder / name).is_file()}
            for folder in sorted(directory.iterdir()) if folder.is_dir()}


def differs(a, b):
    """Largest premultiplied difference, ignoring up to 0.5 % stray pixels (export edge rounding)."""
    if a.shape != b.shape:
        return 255
    pa, pb = a[..., :3] * a[..., 3:] // 255, b[..., :3] * b[..., 3:] // 255
    pixel = np.maximum(np.abs(pa - pb).max(axis=2), np.abs(a[..., 3] - b[..., 3]))
    return int(np.percentile(pixel, 99.5))


def localize_hover(chinese, localized, lang):
    """Hover state files whose TCN button differs in the localized build -> that build's state image."""
    unchanged = {name for name, states in chinese.items()
                 if any(all(differs(states[s], other[s]) <= SAME for s in states) for other in localized.values())}
    twins = {}
    for name, states in chinese.items():
        if name in unchanged:
            continue
        shape = states["up"].shape
        candidates = [other for other, loc in localized.items() if loc["up"].shape == shape
                      and not any(differs(loc["up"], ch["up"]) <= SAME for ch in chinese.values())]
        if len(candidates) == 1:
            twins[name] = candidates[0]
        else:
            print(f"no single localized twin for {name}: {candidates}")
    index = json.loads((HOVER / "index.json").read_text())
    written = {}
    out = ROOT / f"source-login/i18n/{lang}/lobby-art-hover"
    for symbol, entry in sorted(index["buttons"].items()):
        for state in STATES:
            file = entry.get(state)
            if not file:
                continue
            committed = np.asarray(Image.open(HOVER / file).convert("RGBA")).astype(np.int32)
            source = next((name for name, states in chinese.items()
                           if state in states and differs(states[state], committed) <= SAME), None)
            if source is None or source not in twins:
                continue
            out.mkdir(parents=True, exist_ok=True)
            Image.fromarray(localized[twins[source]][state].astype(np.uint8)).save(out / file, optimize=True)
            written[f"/source-login/lobby-art/hover/{file}"] = f"/source-login/i18n/{lang}/lobby-art-hover/{file}"
            print(f"{symbol} {state}: {source} -> {twins[source]}")
    manifest_path = ROOT / f"source-login/i18n/{lang}-art.json"
    manifest = json.loads(manifest_path.read_text())
    files = {k: v for k, v in manifest["files"].items() if not v.startswith(f"/source-login/i18n/{lang}/lobby-art-hover/")}
    files.update(written)
    manifest["files"] = dict(sorted(files.items()))
    manifest_path.write_text(json.dumps({"lang": lang, "files": manifest["files"]}, indent=0) + "\n")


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
        localize_hover(buttons(args.ffdec, lobby / "entrance_ch.swf", scratch / "ch-buttons"),
                       buttons(args.ffdec, lobby / f"entrance_{suffix}.swf", scratch / f"{suffix}-buttons"), args.lang)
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
