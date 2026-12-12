#!/usr/bin/env python3
"""Run an art extractor against a localized mirror made by localized_assets.py.

The extractors pin the SHA-256 of every Traditional Chinese source SWF. Here hashlib.sha256 reports the pinned
`_ch` digest for the bytes of its localized substitute, so the same extractor code exports the Japanese or English
build unchanged. Everything else (ffdec, swfdump, output checks) sees the real localized files.

    python3 -B tools/legacy-web/i18n/run_localized.py MIRROR -- tools/legacy-web/extract_x.py MIRROR OUT ...
"""
import hashlib
import json
import runpy
import sys
from pathlib import Path

mirror = Path(sys.argv[1])
if sys.argv[2] != "--":
    raise SystemExit("usage: run_localized.py MIRROR -- SCRIPT ARGS...")
remap = {entry["localizedSha256"]: entry["sha256"]
         for entry in json.loads((mirror / "localized.json").read_text())["files"]}
_real = hashlib.sha256


class _Localized:
    name = "sha256"
    digest_size = 32
    block_size = 64

    def __init__(self, data=b"", **kwargs):
        self._hash = _real(data, **kwargs) if data else _real(**kwargs)

    def update(self, data):
        self._hash.update(data)

    def copy(self):
        clone = _Localized()
        clone._hash = self._hash.copy()
        return clone

    def hexdigest(self):
        digest = self._hash.hexdigest()
        return remap.get(digest, digest)

    def digest(self):
        return bytes.fromhex(self.hexdigest())


hashlib.sha256 = _Localized
script = sys.argv[3]
sys.argv = [script, *sys.argv[4:]]
sys.path.insert(0, str(Path(script).resolve().parent))
runpy.run_path(script, run_name="__main__")
