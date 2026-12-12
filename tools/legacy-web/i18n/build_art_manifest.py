#!/usr/bin/env python3
"""Collect the localized art of one language into source-login/i18n/<lang>/ and write <lang>-art.json.

Each art extractor is run three times in throwaway worktrees (see README.md in this folder): once on the original
mirror (zh) and once per localized mirror made by localized_assets.py. Files whose bytes differ between the zh run and
the localized run are the language's own art; they are copied next to the tables and mapped from their usual path.
The zh rerun, not the committed art, is the baseline, so encoder or tool drift between runs never counts as a
translation. Runtime SWFs (feat and story clips, /public/image) map to their `_jp` / `_en` builds.

    python3 -B tools/legacy-web/i18n/build_art_manifest.py --lang ja --zh WT_ZH --localized WT_JA --assets MIRROR \
        --dirs lobby-darkroom-art match-art ...
"""
import argparse
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "source-login/i18n"


def runtime_swfs(assets, lang):
    """URL -> localized URL for SWFs the client loads itself."""
    files = {}
    order = ("_jp",) if lang == "ja" else ("_en", "_jp")
    image = assets / "public/image"
    for source in sorted(image.rglob("*_ch.swf")):
        stem = source.name.removesuffix("_ch.swf")
        localized = next((source.with_name(stem + suffix + ".swf") for suffix in order
                          if source.with_name(stem + suffix + ".swf").is_file()), None)
        if localized is None:
            continue
        relative = source.parent.relative_to(image)
        base = "/public/image/" + (relative.as_posix() + "/" if relative.parts else "")
        files[f"{base}{stem}.swf"] = f"{base}{localized.name}"
        files[f"{base}{source.name}"] = f"{base}{localized.name}"
        if relative.parts == ("quest_story",):
            files[f"/source-login/story-clip/{stem}.swf"] = f"/source-login/story-clip/{localized.name}"
        if not relative.parts and stem.startswith("cutin"):
            files[f"/source-login/feat-clip/{stem}.swf"] = f"/source-login/feat-clip/{localized.name}"
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--lang", choices=("ja", "en"), required=True)
    parser.add_argument("--zh", type=Path, required=True, help="worktree of the zh rerun")
    parser.add_argument("--localized", type=Path, required=True, help="worktree of the localized run")
    parser.add_argument("--assets", type=Path, required=True, help="the original Unlight-Images mirror")
    parser.add_argument("--dirs", nargs="+", required=True, help="source-login art folders the runs rebuilt")
    args = parser.parse_args()
    manifest_path = OUT / f"{args.lang}-art.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"files": {}}
    files = manifest["files"]
    for directory in args.dirs:
        zh_dir = args.zh / "source-login" / directory
        lang_dir = args.localized / "source-login" / directory
        target_dir = OUT / args.lang / directory
        for key in [key for key in files if key.startswith(f"/source-login/{directory}/")]:
            del files[key]
        if target_dir.exists():
            shutil.rmtree(target_dir)
        changed = 0
        for path in sorted(p for p in lang_dir.rglob("*") if p.is_file()):
            relative = path.relative_to(lang_dir)
            baseline = zh_dir / relative
            if baseline.is_file() and baseline.read_bytes() == path.read_bytes():
                continue
            destination = target_dir / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, destination)
            files[f"/source-login/{directory}/{relative.as_posix()}"] = \
                f"/source-login/i18n/{args.lang}/{directory}/{relative.as_posix()}"
            changed += 1
        print(f"{directory}: {changed} localized files")
    files.update(runtime_swfs(args.assets, args.lang))
    manifest_path.write_text(json.dumps({"lang": args.lang, "files": dict(sorted(files.items()))}, indent=0) + "\n")
    print(f"{manifest_path.name}: {len(files)} mapped paths")


if __name__ == "__main__":
    main()
