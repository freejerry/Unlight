#!/usr/bin/env python3
"""Reproduce the two first-Move Jaime traces using a copied original TCN master."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

from run import stage_server


HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
FIXTURE = REPO / "tools/legacy-web/fixtures/quest-jaime-move.json"
ROW_KEYS = ("opcode", "fields", "turn", "tick", "bodyHex")
FACE_KEYS = ("id", "index", "up", "type", "value")


def record_case(ruby, server, mode, seed):
    capture = subprocess.run(
        [ruby, str(HERE / "quest-jaime-move.rb"), str(seed), mode],
        cwd=server,
        env=dict(os.environ, UNLIGHT_LEGACY_STAGE=str(server), TZ="UTC"),
        capture_output=True,
        text=True,
        timeout=40,
    )
    if capture.returncode:
        raise SystemExit((capture.stdout + capture.stderr)[-4000:])
    trace = json.loads(next(
        row[len("TRACE "):] for row in capture.stdout.splitlines() if row.startswith("TRACE ")
    ))
    assert (trace["quest"], trace["map"], trace["decks"]) == (
        1, 1, {"player": [701], "opponents": [[1004]]},
    )
    battle, = trace["battles"]
    proof = trace["joker"]
    initial = next(row for row in battle["replies"] if row["opcode"] == 40)
    return {
        "seed": seed,
        "selected": {key: proof["selected"][key] for key in FACE_KEYS},
        "startingStock": initial["fields"][0],
        "preMoveStock": proof["beforeStock"],
        "endStock": proof["afterStock"],
        **{
            key: [{field: row[field] for field in ROW_KEYS} for row in battle[key]]
            for key in ("commands", "replies")
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--master", type=Path, required=True, help="Original imported TCN SQLite master")
    parser.add_argument("--ruby", default="ruby", help="Ruby 2.7 with the legacy server gems")
    args = parser.parse_args()
    expected = json.loads(FIXTURE.read_text())
    with tempfile.TemporaryDirectory(prefix="unlight-jaime-fixture-") as scratch:
        server, revision = stage_server(
            Path(scratch), REPO, expected["sourceRevision"], 0, args.master.resolve(strict=True), True,
        )
        assert revision == expected["sourceRevision"]
        for mode, reference in expected["cases"].items():
            actual = record_case(args.ruby, server, mode, reference["seed"])
            if actual != reference:
                changed = [key for key in reference if reference[key] != actual[key]]
                raise SystemExit(f"Original {mode} trace differs in {', '.join(changed)}.")
            print(f"{mode} seed {actual['seed']} matches original command and reply bytes.")


if __name__ == "__main__":
    main()
