"""Compare every /api catalogue of serve.py with web-client/static-api.js over a static build.

python3 -B tools/legacy-web/check_static_api.py --site <build_static.py --out> --assets <public> --source-login-wasm <wasm>
Pass the same --server-offset, --match-channel and --raid as the build. Each query is answered by the live handler
and by the static tables; status and body must be equal.
"""

import argparse
import asyncio
from json import dumps, loads
from pathlib import Path
import subprocess
import sys

from aiohttp.test_utils import TestClient, TestServer

import serve


def chunks(values, size):
    values = list(values)
    return [values[index:index + size] for index in range(0, len(values), size)]


def queries():
    quests, maps = serve.native_quest_catalog()
    quest_ids = sorted(quests)
    map_ids = sorted(maps)
    profounds = sorted(serve.native_raid_profound_catalog())
    actions = sorted(serve.native_action_card_catalog())
    hp = sorted(serve.native_quest_character_card_catalog())
    feats = sorted(serve.native_quest_feat_catalog())
    passives = sorted(serve.native_quest_passive_catalog())
    deck = sorted(serve.native_deck_character_card_catalog())
    weapons = sorted(serve.native_deck_slot_card_catalog(True))
    events = sorted(serve.native_deck_slot_card_catalog(False))
    names = serve.native_raid_reward_names()
    levels = sorted({row["level"] for row in names["treasures"]})

    def ids(name, values):
        return "&".join(f"{name}={value}" for value in values)

    requests = ["/api/services", "/api/assets", "/api/match-channel-config", "/api/avatar-starter-catalog",
                "/api/deck-character-names", "/api/library-catalog", "/api/unknown", "/api/replay-baseline-x"]
    # Quests: every quest alone and in full batches, every map, repeats, unknown IDs and rejected forms.
    requests += [f"/api/quest-catalog?id={quest}" for quest in quest_ids]
    requests += [f"/api/quest-catalog?{ids('id', batch)}" for batch in chunks(quest_ids, 127)]
    requests += [f"/api/quest-catalog?map={area}" for area in [*map_ids, 999, 37, 2008, 2014]]
    requests += [f"/api/quest-catalog?id={quest_ids[3]}&id=999999&id={quest_ids[1]}&id={quest_ids[3]}&map={map_ids[0]}",
                 "/api/quest-catalog?id=007", "/api/quest-catalog", "/api/quest-catalog?id=0", "/api/quest-catalog?id=-1",
                 "/api/quest-catalog?id=a", "/api/quest-catalog?id=", "/api/quest-catalog?map=1&map=2",
                 "/api/quest-catalog?id=2147483648", "/api/quest-catalog?id=2147483647", "/api/quest-catalog?id=12345678901",
                 f"/api/quest-catalog?{ids('id', range(1, 129))}", f"/api/quest-catalog?{ids('id', range(1, 128))}"]
    requests += [f"/api/raid-profound-catalog?id={value}" for value in profounds]
    requests += [f"/api/raid-profound-catalog?{ids('id', batch)}" for batch in chunks(profounds, 127)]
    requests += ["/api/raid-profound-catalog", "/api/raid-profound-catalog?id=0", "/api/raid-profound-catalog?id=99999",
                 f"/api/raid-profound-catalog?{ids('id', range(1, 129))}"]
    # Raid rewards: every name table and card face, every treasure level and rejected forms.
    items = [f"1_{card}_0" for card in sorted(names["cards"])] + [f"1_{card}_2" for card in hp[:50]]
    items += [f"2_{card}_{slot}" for card in weapons for slot in (0, 1)] + [f"2_{card}_2" for card in events]
    items += [f"3_{item}_0" for item in sorted(names["items"])] + [f"4_{part}_1" for part in sorted(names["parts"])]
    items += ["1_999999_0", "2_999999_0", "2_1_1", "3_0_0", "4_999999_2"]
    requests += [f"/api/raid-reward-catalog?{ids('item', batch)}" for batch in chunks(items, 127)]
    requests += [f"/api/raid-reward-catalog?level={level}" for level in [*levels, 0, 999, "0001"]]
    requests += [f"/api/raid-reward-catalog?{ids('item', items[:5])}&level={levels[0]}",
                 "/api/raid-reward-catalog", "/api/raid-reward-catalog?level=1&level=2", "/api/raid-reward-catalog?item=5_1_0",
                 "/api/raid-reward-catalog?item=1_1_3", "/api/raid-reward-catalog?item=1_12345678901_0",
                 "/api/raid-reward-catalog?level=a", f"/api/raid-reward-catalog?{ids('item', ['1_1_0'] * 128)}",
                 "/api/raid-reward-catalog?item=1_1_0&item=1_1_0"]
    requests += [f"/api/action-card-catalog?{ids('id', batch)}" for batch in chunks(actions, 64)]
    requests += [f"/api/action-card-catalog?id={card}" for card in actions[:300]]
    requests += ["/api/action-card-catalog", "/api/action-card-catalog?id=0", f"/api/action-card-catalog?{ids('id', range(1, 66))}",
                 "/api/action-card-catalog?id=99999&id=1&id=1"]
    requests += [f"/api/quest-character-cards?ids={','.join(map(str, batch))}" for batch in chunks([*hp, 999999], 6)]
    requests += ["/api/quest-character-cards", "/api/quest-character-cards?ids=1,2,3,4,5,6,7", "/api/quest-character-cards?ids=1&ids=2",
                 "/api/quest-character-cards?ids=1,,2", "/api/quest-character-cards?ids=1,1,1", "/api/quest-character-cards?ids="]
    for name, values, size in (("quest-feat-catalog", feats, 8), ("quest-passive-catalog", passives, 8)):
        requests += [f"/api/{name}?ids={','.join(map(str, batch))}" for batch in chunks([*values, 999999], size)]
        requests += [f"/api/{name}", f"/api/{name}?ids=1,2,3,4,5,6,7,8,9", f"/api/{name}?ids=0", f"/api/{name}?ids=1&ids=2"]
    for name, values in (("ids", deck), ("eventIds", events), ("weaponIds", weapons)):
        requests += [f"/api/deck-character-catalog?{name}={','.join(map(str, batch))}" for batch in chunks([*values, 999999], 64)]
    requests += [f"/api/deck-character-catalog?ids={deck[0]},{deck[5]}&eventIds={events[0]}&weaponIds={weapons[2]},{weapons[2]}",
                 "/api/deck-character-catalog", "/api/deck-character-catalog?ids=1&ids=2", "/api/deck-character-catalog?ids=0",
                 f"/api/deck-character-catalog?ids={','.join(map(str, range(1, 66)))}", "/api/deck-character-catalog?eventIds=",
                 f"/api/deck-character-catalog?weaponIds={','.join(map(str, range(1, 65)))}"]
    return requests


async def live(app, requests):
    results = []
    async with TestClient(TestServer(app)) as client:
        for request in requests:
            response = await client.get(request)
            text = await response.text()
            body = loads(text) if response.content_type == "application/json" else text
            results.append({"status": response.status, "body": body})
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--assets", type=Path)
    parser.add_argument("--source-login-wasm", type=Path, required=True)
    parser.add_argument("--server-offset", type=int, default=0)
    parser.add_argument("--match-channel", action="store_true")
    parser.add_argument("--raid", action="store_true")
    args = parser.parse_args()
    app = serve.create_app(None, args.assets.resolve() if args.assets else None, None, 0, args.server_offset, native=True,
                           source_login_wasm=args.source_login_wasm, match_channel=args.match_channel, raid=args.raid)
    requests = queries()
    expected = asyncio.run(live(app, requests))
    node = subprocess.run(["node", str(Path(__file__).with_name("static_api_answers.mjs")), str(args.site)],
                          input=dumps(requests), capture_output=True, text=True, check=True)
    actual = loads(node.stdout)
    failures = [(request, want, got) for request, want, got in zip(requests, expected, actual) if want != got]
    for request, want, got in failures[:10]:
        print(f"MISMATCH {request}\n  serve.py: {dumps(want, ensure_ascii=False)[:400]}\n  static:   {dumps(got, ensure_ascii=False)[:400]}")
    statuses = {}
    for result in expected:
        statuses[result["status"]] = statuses.get(result["status"], 0) + 1
    print(f"{len(requests) - len(failures)}/{len(requests)} /api answers equal (serve.py statuses {statuses})")
    sys.exit(1 if failures or len(actual) != len(requests) else 0)


if __name__ == "__main__":
    main()
