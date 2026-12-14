#!/usr/bin/env python3
"""Write source-login/preload-manifest.json, the stage asset lists that source-login/asset-preload.js loads.

Each group is loaded when the player opens that function (login, Quest, a duel), all at once, before the scene is
shown; nothing is fetched ahead for a function that has not been opened. Flash downloaded its 17 MB main SWF (all
embedded UI, card and battle art) behind the Flex preloader, kept the loading rose up until the Lobby was ready
(Main.loadingStart … loadingEnd), and GameView#loading waited for every duel layer's show thread before adding the
stage. The new client fetches each image on first use, so the manifest lists what each stage needs:

- lobby: the Lobby art that a recorded login requested (``--capture``, from capture_preload_scenes.py), without the
  player's own avatar parts, which the Lobby loads itself.
- questMap: the Quest art that the recorded run requested between the Lobby and the first land click, without map
  images of other areas and the deck's own cards.
- battle: every file named by the duel indices (quest-art sources.json "battle", battle-card-art, quest-result-art,
  quest-hit-art, quest-deck-stock-art, quest-buff-art) and anything else the recorded duel requested, except
  per-character art (stands, cut-in faces, character cards, stage backgrounds), which a duel adds for its own
  characters, and the Raid parts.
- raid: the Raid-only duel HUD parts (sources.json battle.hud.raid), loaded only when a Raid duel opens.
- battleSounds: the duel sound effects.
- sizes: the bytes of every listed source-login file, for the loading meter under the rose.

``--check-origin`` asks a running serve.py for every listed file, so a path that the gateway does not serve fails
the build instead of the page.
"""
import argparse
import json
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "source-login"
PREFIX = "/source-login/"
IMAGE = re.compile(r"\.(png|jpg)$")
# Duel art that depends on the characters, the stage or the boss: asset-preload.js picks it per duel.
PER_DUEL = re.compile(
    r"^/source-login/(battle-card-art/stand-|quest-art/quest-battle-move-face-|quest-art/quest-battle-stage|"
    r"card-art/|card-illustration/|quest-feat-art/|feat-anim/|avatar-wardrobe/|lobby-art/favorite-stands/)"
)
# BGM.as/SE.as effects of a duel (source-login/bgm.js questCueFiles) and the result jingles.
BATTLE_SOUNDS = [
    f"/public/sound/se/{name}.mp3" for name in (
        "ulse05_a", "ulse05_b", "ulse06", "ulse07", "ulse08", "ulse09", "ulse10_f", "ulse11", "ulse12", "ulse13",
        "ulse15", "ulse16", "ulse17", "ulse18", "ulse19", "ulse20", "ulse20_a", "ulse21", "ulse23", "ulse28", "ulse29",
    )
]


def files(node, found):
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "file" and isinstance(value, str) and IMAGE.search(value) and "/" not in value:
                found.add(value)
            else:
                files(value, found)
    elif isinstance(node, list):
        for value in node:
            files(value, found)
    return found


def indexed(directory, document, *, drop=()):
    index = json.loads((ROOT / directory / document).read_text())
    for key in drop:
        index.pop(key, None)
    return {f"{PREFIX}{directory}/{name}" for name in files(index, set())} | {f"{PREFIX}{directory}/{document}"}


def battle_files():
    """The duel art named by the indices, and separately the Raid-only HUD parts."""
    sources = json.loads((ROOT / "quest-art/sources.json").read_text())["battle"]
    sources.pop("stages", None)
    sources.get("hud", {}).get("movePresentation", {}).pop("cutIns", None)
    raid = {f"{PREFIX}quest-art/{name}" for name in files(sources.get("hud", {}).pop("raid", {}), set())}
    found = {f"{PREFIX}quest-art/{name}" for name in files(sources, set())}
    found |= indexed("battle-card-art", "index.json",
                     drop=("stands", "resultStands", "transformStands", "provenance"))
    for directory in ("quest-result-art", "quest-hit-art", "quest-deck-stock-art", "quest-buff-art"):
        found |= indexed(directory, "index.json")
    return found - raid, raid


def recorded(capture, start, end):
    marks = capture["marks"]
    begin = next((at for name, at in marks if name == start), 0) if start else 0
    finish = next((at for name, at in marks if name == end), float("inf")) if end else float("inf")
    for name, started, _ in capture["res"]:
        path = name.split("?")[0]
        if (begin <= started < finish and path.startswith(PREFIX) and path != f"{PREFIX}preload-manifest.json"
                and re.search(r"\.(png|jpg|json|woff|ttf)$", path)):
            yield path


def file_sizes(paths):
    """Bytes of each listed file under source-login, for the loading meter's total before the files arrive."""
    return {path: (ROOT / path[len(PREFIX):]).stat().st_size for path in sorted(paths)
            if path.startswith(PREFIX) and (ROOT / path[len(PREFIX):]).is_file()}


def served(origin, paths):
    missing = []
    for path in sorted(paths):
        try:
            with urllib.request.urlopen(origin + path) as response:
                response.read()
        except Exception as error:  # noqa: BLE001 - any failure means the gateway does not serve it
            missing.append(f"{path}: {error}")
    if missing:
        raise SystemExit("Not served:\n" + "\n".join(missing))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--capture", type=Path, required=True,
                        help="capture_preload_scenes.py output: a login, Quest map and first duel deal")
    parser.add_argument("--out", type=Path, default=ROOT / "preload-manifest.json")
    parser.add_argument("--check-origin", help="Running serve.py origin, e.g. http://127.0.0.1:4392")
    args = parser.parse_args()
    capture = json.loads(args.capture.read_text())
    lobby = {path for path in recorded(capture, None, "screen:quest-pending") if not PER_DUEL.match(path)}
    lobby -= {f"{PREFIX}avatar-catalog.json", f"{PREFIX}avatar-levels.json"}
    quest_map = {path for path in recorded(capture, "screen:quest-pending", "click-land")
                 if not PER_DUEL.match(path) and not re.match(r"^/source-login/quest-art/map(0[2-9]|[1-9]\d)", path)}
    indexed_battle, raid = battle_files()
    # Every Quest screen part (all maps, their landmarks, the land board's tiles and pawns, list and picker art) is
    # common to that screen: hovering a land or switching the map must not fetch. Load them all on entering it.
    quest_map |= {f"{PREFIX}quest-art/{image.name}" for image in (ROOT / "quest-art").iterdir()
                  if IMAGE.search(image.name) and not image.name.startswith("quest-battle-")} - raid
    battle = indexed_battle | {path for path in recorded(capture, "click-land", None) if not PER_DUEL.match(path)}
    quest_map -= lobby
    battle -= lobby | quest_map | raid
    manifest = {
        "lobby": sorted(lobby),
        "questMap": sorted(quest_map),
        "battle": sorted(battle),
        "battleSounds": BATTLE_SOUNDS,
        "raid": sorted(raid - lobby - quest_map),
    }
    if args.check_origin:
        served(args.check_origin, set().union(*manifest.values()))
    manifest["sizes"] = file_sizes(set().union(*manifest.values()))
    args.out.write_text(json.dumps(manifest, indent=1) + "\n")
    sizes = {name: sum((ROOT / path[len(PREFIX):]).stat().st_size for path in paths
                   if path.startswith(PREFIX) and (ROOT / path[len(PREFIX):]).is_file())
             for name, paths in manifest.items() if name != "sizes"}
    print({name: (len(manifest[name]), f"{size / 1e6:.1f} MB") for name, size in sizes.items()})


if __name__ == "__main__":
    main()
