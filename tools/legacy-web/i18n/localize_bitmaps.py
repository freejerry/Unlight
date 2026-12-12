#!/usr/bin/env python3
"""Swap art that the extractors copied straight from a TCN SWF bitmap for the same bitmap of the localized build.

Many source-login art folders record, in sources.json / index.json, layers taken unchanged from one bitmap tag of a
`*_ch.swf` ({"source": "...X_ch.swf", "bitmapId": N}). The Japanese and English builds of those movies keep the
bitmap ids (only the baked text differs), so this script decodes bitmap N of both builds with FFDec, checks that the
committed file is the TCN bitmap, and writes the localized bitmap beside the other localized art:
source-login/i18n/<lang>/<folder>-bitmaps/<file>, mapped in <lang>-art.json. Files another localization step already
maps are left alone. English falls back to the Japanese build where the mirror has no `_en` movie.

    python3 -B tools/legacy-web/i18n/localize_bitmaps.py ASSETS --lang ja --ffdec FFDEC.jar --scratch /tmp/bitmaps
"""
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
ART = ROOT / "source-login"
OUT = ART / "i18n"
SAME = 6  # largest per-channel difference between the committed file and the TCN decode


def layers(node, found):
    if isinstance(node, dict):
        for key, value in node.items():
            if isinstance(value, dict) and str(value.get("source", "")).endswith("_ch.swf"):
                ids = value.get("bitmapIds")
                bitmap = value.get("bitmapId", ids[0] if isinstance(ids, list) and len(ids) == 1 else None)
                if isinstance(bitmap, int):
                    found.append((key, value["source"], bitmap))
            layers(value, found)
    elif isinstance(node, list):
        for value in node:
            layers(value, found)
    return found


def localized_movie(source, lang):
    stem = source.name.removesuffix("_ch.swf")
    for suffix in (["jp"] if lang == "ja" else ["en", "jp"]):
        candidate = source.parent / f"{stem}_{suffix}.swf"
        if candidate.is_file():
            return candidate
    return None


def decode(ffdec, movie, ids, scratch):
    folder = scratch / movie.stem
    if not (folder / ".done").exists():
        folder.mkdir(parents=True, exist_ok=True)
        subprocess.run(["java", "-Djava.awt.headless=true", "-jar", str(ffdec), "-selectid",
                        ",".join(map(str, sorted(ids))), "-format", "image:png", "-export", "image", str(folder),
                        str(movie)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        (folder / ".done").write_text("")
    images = {}
    for path in folder.rglob("*.png"):
        head = path.stem.split("_")[0]
        if head.isdigit():
            images[int(head)] = path
    return images


def pixels(path):
    return np.asarray(Image.open(path).convert("RGBA"), dtype=np.int32)


def differs(a, b):
    """Largest premultiplied difference: straight colour under (nearly) clear alpha does not count."""
    if a.shape != b.shape:
        return 255
    pa = a[..., :3] * a[..., 3:] // 255
    pb = b[..., :3] * b[..., 3:] // 255
    return max(int(np.abs(pa - pb).max()), int(np.abs(a[..., 3] - b[..., 3]).max()))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("assets", type=Path)
    parser.add_argument("--lang", choices=("ja", "en"), required=True)
    parser.add_argument("--ffdec", type=Path, required=True)
    parser.add_argument("--scratch", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, help="language art map to update (default source-login/i18n/<lang>-art.json)")
    parser.add_argument("--dirs", nargs="*", help="art folders (default: every folder with such layers)")
    args = parser.parse_args()
    manifest_path = args.manifest or OUT / f"{args.lang}-art.json"
    manifest = json.loads(manifest_path.read_text())
    mapped = manifest["files"]
    folders = [ART / name for name in args.dirs] if args.dirs else sorted(
        path for path in ART.iterdir() if path.is_dir() and path.name.endswith("-art"))
    for folder in folders:
        records = []
        for index in list(folder.glob("sources.json")) + list(folder.glob("index.json")):
            layers(json.loads(index.read_text(encoding="utf-8")), records)
        by_movie = {}
        for file, source, bitmap in records:
            by_movie.setdefault(source, {})[file] = bitmap
        written = 0
        target_dir = OUT / args.lang / f"{folder.name}-bitmaps"
        prefix = f"/source-login/i18n/{args.lang}/{folder.name}-bitmaps/"
        for key in [key for key, value in mapped.items() if value.startswith(prefix)]:
            del mapped[key]
        for source, files in sorted(by_movie.items()):
            chinese_movie = args.assets / source
            localized = localized_movie(chinese_movie, args.lang) if chinese_movie.is_file() else None
            if localized is None:
                continue
            ids = set(files.values())
            ours = decode(args.ffdec, chinese_movie, ids, args.scratch)
            theirs = decode(args.ffdec, localized, ids, args.scratch)
            for file, bitmap in sorted(files.items()):
                url = f"/source-login/{folder.name}/{file}"
                committed = folder / file
                if url in mapped or not committed.is_file() or bitmap not in ours or bitmap not in theirs:
                    continue
                if ours[bitmap].read_bytes() == theirs[bitmap].read_bytes():
                    continue
                mine, other = pixels(ours[bitmap]), pixels(theirs[bitmap])
                current = pixels(committed)
                if differs(current, mine) > SAME:
                    print(f"  {folder.name}/{file}: committed art is not bitmap {bitmap} of {source}; kept")
                    continue
                if differs(mine, other) <= SAME:
                    continue
                target_dir.mkdir(parents=True, exist_ok=True)
                image = Image.fromarray(other.astype(np.uint8), "RGBA")
                if committed.suffix.lower() in (".jpg", ".jpeg"):
                    image.convert("RGB").save(target_dir / file, quality=92)
                elif committed.suffix.lower() == ".webp":
                    image.save(target_dir / file, lossless=True)
                else:
                    image.save(target_dir / file, optimize=True)
                mapped[url] = prefix + file
                written += 1
        if written:
            print(f"{folder.name}: {written} localized bitmaps", flush=True)
    manifest_path.write_text(json.dumps({"lang": args.lang, "files": dict(sorted(mapped.items()))}, indent=0) + "\n")


if __name__ == "__main__":
    main()
