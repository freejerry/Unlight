#!/usr/bin/env python3
"""Make a Japanese or English view of the Unlight-Images mirror for the art extractors.

The Traditional Chinese port reads the `_ch` builds of the localized SWFs. The mirror also holds the `_jp` and `_en`
builds of the same files (CPA's switch_resorce.rb picked one per release). This writes a symlink tree in which every
`X_ch.swf` points at `X_jp.swf` (ja) or at `X_en.swf`, falling back to `X_jp.swf` when the English build has no such
file (the user's rule: missing English shows Japanese). A JSON map records each substitution with both SHA-256s so
run_localized.py can let the extractors' source pins accept the localized bytes.

    python3 -B tools/legacy-web/i18n/localized_assets.py ASSETS OUT --lang ja
"""
import argparse
import json
import os
from hashlib import sha256
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("assets", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--lang", choices=("ja", "en"), required=True)
    args = parser.parse_args()
    assets = args.assets.resolve(strict=True)
    if args.out.exists():
        raise SystemExit(f"{args.out} already exists")
    substitutions = []
    for source in sorted(assets.rglob("*")):
        relative = source.relative_to(assets)
        target = args.out / relative
        if source.is_dir():
            target.mkdir(parents=True, exist_ok=True)
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        chosen = source
        if source.name.endswith("_ch.swf"):
            stem = source.name.removesuffix("_ch.swf")
            candidates = [f"{stem}_jp.swf"] if args.lang == "ja" else [f"{stem}_en.swf", f"{stem}_jp.swf"]
            for name in candidates:
                if (source.parent / name).is_file():
                    chosen = source.parent / name
                    break
            if chosen != source:
                substitutions.append({
                    "path": relative.as_posix(), "localized": chosen.name,
                    "sha256": sha256(source.read_bytes()).hexdigest(),
                    "localizedSha256": sha256(chosen.read_bytes()).hexdigest(),
                })
            else:
                print(f"no {args.lang} build of {relative}")
        os.symlink(chosen, target)
    (args.out / "localized.json").write_text(json.dumps({"lang": args.lang, "files": substitutions}, indent=1))
    print(f"{len(substitutions)} localized SWFs substituted")


if __name__ == "__main__":
    main()
