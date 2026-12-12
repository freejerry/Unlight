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
STILLS = {"/source-login/lobby-art/entrances.png": "lobby-art-still/entrances.png"}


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


def json_changes(before, after, path=()):
    """Paths whose values differ between two runs' index documents (lists of equal length are walked)."""
    if isinstance(before, dict) and isinstance(after, dict):
        for key in after:
            if key in before:
                yield from json_changes(before[key], after[key], (*path, key))
            else:
                yield (*path, key), after[key]
    elif isinstance(before, list) and isinstance(after, list) and len(before) == len(after):
        for index, (left, right) in enumerate(zip(before, after)):
            yield from json_changes(left, right, (*path, index))
    elif before != after:
        yield path, after


def apply_changes(document, changes):
    """Applies run-to-run changes onto the committed index; paths the committed file lacks are skipped."""
    applied = 0
    for path, value in changes:
        node = document
        try:
            for key in path[:-1]:
                node = node[key]
            if isinstance(node, dict) or (isinstance(node, list) and path[-1] < len(node)):
                node[path[-1]] = value
                applied += 1
        except (KeyError, IndexError, TypeError):
            continue
    return applied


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
        for key in [key for key, value in files.items()
                    if value.startswith(f"/source-login/i18n/{args.lang}/{directory}/")]:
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
            committed = ROOT / "source-login" / directory / relative
            if path.suffix == ".json" and baseline.is_file() and committed.is_file():
                # The runs may be partial (selective passes append to an index); only carry what the language changed.
                document = json.loads(committed.read_text(encoding="utf-8"))
                changes = [change for change in json_changes(json.loads(baseline.read_text(encoding="utf-8")),
                                                              json.loads(path.read_text(encoding="utf-8")))
                           if not str(change[0][-1]).lower().endswith("sha256")]
                if not changes or not apply_changes(document, changes):
                    continue
                destination.write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n",
                                       encoding="utf-8")
            else:
                shutil.copyfile(path, destination)
            files[f"/source-login/{directory}/{relative.as_posix()}"] = \
                f"/source-login/i18n/{args.lang}/{directory}/{relative.as_posix()}"
            changed += 1
        print(f"{directory}: {changed} localized files")
    files.update(runtime_swfs(args.assets, args.lang))
    # Stills localized by their own scripts (localize_entrances.py).
    for url, relative in STILLS.items():
        if (OUT / args.lang / relative).is_file():
            files[url] = f"/source-login/i18n/{args.lang}/{relative}"
    manifest_path.write_text(json.dumps({"lang": args.lang, "files": dict(sorted(files.items()))}, indent=0) + "\n")
    print(f"{manifest_path.name}: {len(files)} mapped paths")


if __name__ == "__main__":
    main()
