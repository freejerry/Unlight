"""Serve the original Unlight client or native diagnostics with a loopback relay."""

import argparse
import base64
import asyncio
from contextlib import suppress
from csv import DictReader
from functools import lru_cache
from hashlib import sha256
from json import dumps, loads
from pathlib import Path
import re
from xml.etree import ElementTree

from aiohttp import WSCloseCode, WSMsgType, web
from yarl import URL

import source_stage_art


HOST = "127.0.0.1"
SERVICES = (
    ("Auth", 12001, 6, 7),
    ("Lobby", 12002, 3, 35),
    ("Data", 12003, 3, 3),
    ("Game", 12004, 3, 3),
    ("Quest", 12005, 3, 3),
    ("GlobalChat", 12020, 3, 3),
)
PORTS = tuple(port for _, port, _, _ in SERVICES)
MATCH_CHANNEL_SOURCE_HOSTS = {
    12004: HOST,
    12010: HOST,
    12016: "0.0.0.0",  # The pinned Match service advertises its original bind alias in Data SC14.
    12080: HOST,
}
RAID_PORTS = (12050, 12070, 12090, 12100)  # Raid, RaidRank, RaidChat, RaidData
ROOT = Path(__file__).resolve().parent
PUBLIC_CONFIG = ROOT.parents[1] / "app/client/public"
NATIVE_ROOT = ROOT.parents[1] / "web-client"
SOURCE_LOGIN_ROOT = ROOT.parents[1] / "source-login"
FLUID_ROOT = ROOT.parents[1] / "fluid"  # The full-screen responsive client; it reuses the source-login routes.
FLUID_TYPES = {".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json",
               ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff": "font/woff",
               ".woff2": "font/woff2", ".webp": "image/webp"}
REPLAY_BASELINE = ROOT.parent / "legacy-server/fixtures/trace-2026.json"
SERVER_CSV = ROOT.parents[1] / "app/server/data/csv"
FLASH_CONSTANTS = ROOT.parents[1] / "app/client/lib/Const.as"
FLASH_LIBRARY_SCENES = ROOT.parents[1] / "app/client/src/view/scene/library"
MAX_QUEST_IDS = 127
MAX_ACTION_CARD_IDS = 64  # One 32-card orientation bitmap for each draw kind.
MAX_QUEST_CHARACTER_CARD_IDS = 6  # Two rosters have at most three slots each.
MAX_QUEST_FEAT_IDS = 8  # Four visible slots per side.
MAX_QUEST_PASSIVE_IDS = 8  # Bounded metadata batch.
MAX_DECK_CHARACTER_CARD_IDS = 64
CHARACTER_CARD_KIND = 0  # CC_KIND_CHARA
ORDINARY_MONSTER_CARD_KIND = 1  # CC_KIND_MONSTAR
COIN_CARD_KIND = 2  # CC_KIND_COIN
FRAGMENT_CARD_KIND = 3  # CC_KIND_TIPS
CHAOS_ELEMENT_KIND = 5  # CC_KIND_EX_TIPS
MONSTER_NORMAL_COIN_IDS = (10001, 10002, 10003)
MONSTER_GOLD_COIN_ID = 10004
MONSTER_PLATINUM_COIN_ID = 10005
ORDINARY_CARD_GROWTH_COSTS = (2, 4, 6, 12)
RARE1_GROWTH_FRAGMENTS = frozenset(range(10006, 10011))
CHAOS_ELEMENT_CARD_ID = 10012  # EX_TIPS_CARD_ID
RARE_GROWTH_FRAGMENTS = {
    7: (((10006, 10), (10007, 10), (10008, 10)), ((10006, 10), (10007, 5), (10008, 5))),
    8: (((10006, 10), (10007, 10), (10008, 10)), ((10006, 10), (10007, 5), (10008, 5))),
    9: (((10007, 10), (10008, 10), (10009, 20)), ((10007, 10), (10008, 10), (10009, 10))),
    10: (((CHAOS_ELEMENT_CARD_ID, 3), (10009, 15), (10010, 30)),
         ((CHAOS_ELEMENT_CARD_ID, 2), (10009, 10), (10010, 25))),
}
REBORN_CHARACTER_CARD_KIND = 8  # CC_KIND_REBORN_CHARA
EPISODE_CHARACTER_CARD_KIND = 13  # CC_KIND_EPISODE
EPISODE_GROWTH_SOURCES = {5001: 1, 5101: 101}
EPISODE_GROWTH_FRAGMENTS = ((10021, 15), (10022, 15), (10006, 5), (10010, 5))
REBORN_CHARACTER_ID_OFFSET = 4000  # CHARACTOR_ID_OFFSET_REBORN
RENAMED_CHARACTER_IDS = {9}  # Avatar::RENAME_CHARACTORS
# REGIST_PARTS and REGIST_CARDS in app/server/src/constants/constants.rb.
AVATAR_STARTER_PART_IDS = (1, 2, 3, 5, 6, 7, 10, 11, 12, 15, 16, 17, 24, 25, 26,
                           27, 28, 29, 32, 33, 34, 37, 38, 39)
AVATAR_STARTER_CARD_IDS = (1, 21, 31, 101, 111)
TCN_NORMAL_MAP_COUNT = 36  # QUEST_CAP 35 is the zero-based last ordinary progression flag.
TCN_TUTORIAL_MAP_IDS = range(2009, 2014)
QUEST_LAND_FIELDS = tuple(
    f"quest_land_id_{column}_{row}" for column in range(5) for row in range(3)
)  # Same slot order as Quest#land_set.
NATIVE_ASSETS = {
    "image": "image/rm_shop/item_id020.png",
    "audio": "sound/bgm/ulbgm01.mp3",
}
PANEL_SKIN_URL = "/public/panel_gene.png"
PANEL_SKIN_SHA256 = "81038be00fa27a1143ac651a789d0a665d51a7be326f322685c7f6cddb85ee3b"
SOURCE_LOGIN_SWFS = {
    "data/image/title/event_title.swf": "1beaf454eb37ed427c17efe8c631c95336a6f94c2a577fae9b96a1a755102fe8",
    "data/image/title/logo.swf": "0d71262469a6c6bb3f27667b97a96bc2d73d108b985e0d5ee5441f4b18178b9d",
    "data/image/title/loading.swf": "759d3d3472b6af37946400ee31e997be92706f80e14f11bcb92f7d4aefbe3d37",
    "data/image/ageha.swf": "6057434e0237674ba226dd7b98ee1c9be65eb684ae9a5bf0186a0e28469e0320",
}
SOURCE_LOGIN_BGM_SHA256 = "82924cf090817ea98e5c6b524f46a90e6dbe3cb79ee6413ab1010aebcd085f89"
SOURCE_LOGIN_SOUND_EFFECTS = {
    "public/sound/se/ulse01.mp3": "2f67cac2f64df9a516984f9d2d579b2e3da26e58ae8545001ce0a34bdcfa6b51",
    "public/sound/se/ulse02.mp3": "a18e72cdaab4ba75d76dedbbe32ff08e460a45b5a28120da63e977c7dc5fe195",
}
SOURCE_LOBBY_SOUND_EFFECTS = {
    "public/sound/se/ulse20_a.mp3": "e604e4173ee3bbf408382b7c4b1fb91e231373480ade385884756a49edd6dfcf",
    "public/sound/se/ulse21.mp3": "70092a6b1861ec7fe3bec7bf13f516855185f7aa3b3adc754c8b9a10c22511cb",
    "public/sound/se/ulse22.mp3": "0a5aae30818ce9068889d9f3ee690cf5bbbc87ba41a8a8eb70020b7b2f17ee76",
    "public/sound/se/ulse24.mp3": "1fa3092f5f13dfba23f6964cf0f51b6228242657321e2d01d3330a37756481c4",
}
SOURCE_QUEST_BATTLE_SOUND_EFFECTS = {
    "public/sound/se/ulse05_a.mp3": "5d23fbf62de6232d6c8d6f5402ae05b17c9a8545bb230416880bffc45230c97f",
    "public/sound/se/ulse05_b.mp3": "ae6b7f558f46247dfdac9d745d6de4b4c58033f0d60cc83e01324f20c62a9cce",
    "public/sound/se/ulse06.mp3": "b0655a05ef946fe47671a2bbf67768545ed02a59f084c93d3f951773a57abde0",
    "public/sound/se/ulse07.mp3": "752ae4ec5ab51843bbf311d149c451d2fefb1b04f968e58cef232da0c43ab1f7",
    "public/sound/se/ulse08.mp3": "3140c532a2f6471fd4d3d5cf278077aebd04a691a0837d327652a8e84d6db2d7",
    "public/sound/se/ulse09.mp3": "1e9ccf21bdb3c9f9c937fc31dfeb08838b29c1e570eefca2034477027e8f2395",
    "public/sound/se/ulse10_f.mp3": "25992bf771fbd92beb3d7a44b4241721121105119959a7d20f60c76926844d61",
    "public/sound/se/ulse11.mp3": "2753418dffc7998c4afae0323c9855a597faa9578d9705d6c356bc7a838cd9e9",
    "public/sound/se/ulse12.mp3": "8310c5703786e71f0599fbf86aad4fdda663bda3095c9c03ba5574287d6f07b1",
    "public/sound/se/ulse13.mp3": "c2d0c78f2959bdae4e0cf05a3d8572b9d005efb8fe4c15d3a9ea9be5489da858",
    "public/sound/se/ulse15.mp3": "d97f878eaa31eee16dd00f478d1889da16b662673f422d4a0e7e1c2f2e796203",
    "public/sound/se/ulse16.mp3": "493b8b0ed2c64cff4fbf401f44d4fce971518e5a23106267ec4edfdbace7bea3",
    "public/sound/se/ulse17.mp3": "acd65178602c82108052c8873049c9e2f97f286630527c6d5e34d1fdf523a0f2",
    "public/sound/se/ulse18.mp3": "00ac54227f291b1a7e8ffe51307d89550dc41802f1d1b2cebdc0c59e82737add",
    "public/sound/se/ulse19.mp3": "b2e84bb685d5cb5a2f56ccf93695c3519e69ceb35e4b6296b3d88e855bfca067",
    "public/sound/se/ulse20.mp3": "0e8826dadad34f06b725c32f2aa43a9ab49a0217ff667796e6b438b6f11a8b46",
    "public/sound/se/ulse23.mp3": "35144255330e5f81d9445b831f4df7e0ee769191eaed509e6c7d53c5a594a430",
    "public/sound/se/ulse28.mp3": "6345735fa4f8686ac3c1bd093e008bcbc5d6308bbf86539c7d055c42f3de0024",
    "public/sound/se/ulse29.mp3": "78623927f2591f3ff6fe5afac445e7e6c661f485b02638a7bb49f539d3c4052a",
}
SOURCE_SCENE_TRACKS = {
    "public/sound/bgm/ulbgm02.mp3": "7ed9b16414f8691f080cc592830f0d120b372bb3aa77f183106a8c7fe6bbfbfd",
    "public/sound/bgm/ulbgm03.mp3": "ebb719112de8cc37999a487ebe13f69c5dd84f77fbc96a7adfc64df453d34ab8",
    "public/sound/bgm/bgm000.mp3": "7074134ca9d72caec00ce4251fe23d754211216e42e78c115d7dcb9e536e3b4f",
    "public/sound/bgm/bgm001.mp3": "966a1de504451efdaea5a8a86fe975ab377b19d152799c57398c8ae24931bdf2",
    "public/sound/bgm/bgm002.mp3": "7c0c2e0d453649f367f9bd15d9ae5b0477d92878b7d5f652a9847fb5567fed5d",
    "public/sound/bgm/bgm003.mp3": "6674fffd1801f8c331e6ed3a3679f64d73fb84114ffe87cd92bab47388d38acc",
    "public/sound/bgm/bgm004.mp3": "7891d31cda2657b16b327ad24176f5d0108900aa591be0ded0997a1501a9ef50",
    "public/sound/bgm/bgm005.mp3": "706cf0cc4d4b46823d5e2e2484d383e41623a4ecb92852677ddad68d111303b1",
    "public/sound/bgm/bgm006.mp3": "edf97c5cd11373b43708d09b72d763a882c806e3c780ef9b1213b7f55980c44a",
    "public/sound/bgm/bgm007.mp3": "566d624716eb337862044dc8f1389d0f3e378abe66a5fbea95189533bf3e9508",
    "public/sound/bgm/bgm008.mp3": "43244c9edb20a18a65fb4976eab27bd2717ded59ed2ae0c6806b2b72b2030838",
    "public/sound/bgm/bgm009.mp3": "2f179e7fe7b42a06f832fea02595d43cb0663e45753f7e02e838d81c66172915",
    "public/sound/bgm/bgm010.mp3": "e61f2b2c75ff54f8a8bfb01f40d678f3a551ae681f13a517881cc3d4ece22b36",
    "public/sound/bgm/bgm011.mp3": "95971edab9cab6e762ac8d59b207fc82696fcf510c544ad7a6db787ceae31789",
    "public/sound/bgm/bgm012.mp3": "0831613a0fa500d0239c422c35f2761e36d0472de577cb673e068881df67a71a",
    "public/sound/bgm/bgm013.mp3": "ac3989fc00d9c95a02fe27f8a7bf4b26d448f1883e0bd2752c8b5d6c8132ec8b",
}
SOURCE_SCENE_ART = {
    "onboarding-opening.jpg": (
        "data/image/regist/prestory_ch.swf", "b543be147b194c5e572c9c58e2494bfe3e23f4cc591b8d2f9c55168c5c2504b2",
        source_stage_art.jpeg, "image/jpeg",
    ),
    "onboarding-create.jpg": (
        "data/image/regist/make_bg.swf", "82fc4b98f75214e32544ce170f1af182c44ccae24e5abd40716f3551f5493ca8",
        source_stage_art.jpeg, "image/jpeg",
    ),
    "lobby-background.png": (
        "data/image/lobby/entrance_bg.swf", "04b573b540a394e2e2377fffed42809a7826fb936900b6badf30dbc6d2c67827",
        source_stage_art.indexed_png, "image/png",
    ),
}
# Historical cwming.ttf pin from tools/legacy-build/build.sh.
TCN_FONT_SHA256 = "094a5c7340f181059baf2c574da05f558a3dfe6b12d6323349354c64c0ecbb5e"
TCN_FONT_URL = "/tcn-device-font.ttf"


def native_asset_files(assets, filenames=NATIVE_ASSETS):
    if assets is None:
        return {}

    assets = assets.resolve()
    files = {}
    for kind, filename in filenames.items():
        path = (assets / filename).resolve()
        if not path.is_relative_to(assets) or not path.is_file():
            raise ValueError(f"--assets must contain a regular file at {filename}")
        files[kind] = path
    return files


def pinned_native_asset(assets, filename, digest):
    if assets is None:
        return None
    # The build's original asset checkout has public/ and data/ next to each other.
    root = assets.resolve().parent
    try:
        path = (root / filename).resolve()
        if (path.is_relative_to(root) and path.is_file()
                and sha256(path.read_bytes()).hexdigest() == digest):
            return path
    except (OSError, RuntimeError):
        pass
    return None


def native_panel_skin(assets):
    return pinned_native_asset(assets, "data/image/panel_gene.png", PANEL_SKIN_SHA256)


def packaged_source_asset(filename, digest):
    path = SOURCE_LOGIN_ROOT / "assets" / filename
    if not path.is_file() or sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f"--source-login-wasm requires the original asset at source-login/assets/{filename}")
    return path


def validate_source_login_wasm(path):
    try:
        path = path.resolve()
        if path.is_file():
            with path.open("rb") as file:
                if file.read(8) == b"\x00asm\x01\x00\x00\x00":
                    return path
    except (OSError, RuntimeError):
        pass
    raise ValueError("--source-login-wasm must point to a WebAssembly module")


def source_avatar_levels():
    # Avatar.nextExp indexes the original client table up to LEVEL_MAX.
    source = (ROOT.parents[1] / "app/client/lib/Const.as").read_text(encoding="utf-8")
    level_max = int(source.split("const LEVEL_MAX:int", 1)[1].split(";", 1)[0].split("=", 1)[1])
    table = source.split("const LEVEL_EXP_TABLE:Array", 1)[1].split("[", 1)[1].split("]", 1)[0]
    values = " ".join(line.partition("//")[0] for line in table.splitlines())
    thresholds = [int(value) for value in values.split(",") if value.strip()]
    if level_max < 1 or len(thresholds) < level_max or thresholds[0] != 0:
        raise ValueError("Invalid avatar level progression in Const.as")
    descriptions = source.split("const LEVEL_UP_STR:Array", 1)[1].split("[", 1)[1].split("];", 1)[0]
    descriptions = " ".join(line.partition("//")[0] for line in descriptions.splitlines())
    messages = re.findall(r"\[([^\]]*)\]", descriptions)
    ap_bonus_levels = [level for level, message in enumerate(messages) if message.strip() == "_TRANS_AP1UP"]
    return {"levelMax": level_max, "thresholds": thresholds[:level_max], "apBonusLevels": ap_bonus_levels}


def native_quest_catalog():
    with (SERVER_CSV / "ja/QuestMaps.csv").open(encoding="utf-8-sig", newline="") as source:
        maps = {
            int(row["id"]): {
                "id": int(row["id"]), "name": row["name_tcn"] or row["name"],
                "clearTarget": int(row["difficulty"]), "caption": row["caption_tcn"] or "",
                "ap": int(row["ap"]),
            }
            for row in DictReader(source)
        }
    treasure_types = {}
    fixed_gem_treasures = {}
    fixed_character_treasures = {}
    fixed_grant_treasures = {}
    own_card_treasures = {}
    bonus_game_treasures = {}
    character_cards = {}
    with suppress(OSError):
        character_cards = native_quest_character_card_catalog()
    with suppress(OSError):
        with (SERVER_CSV / "ja/TreasureDatas.csv").open(encoding="utf-8-sig", newline="") as source:
            for row in DictReader(source):
                with suppress(TypeError, ValueError):
                    treasure_id, treasure_type = (int(row.get(key)) for key in ("id", "treasure_type"))
                    if not (0 < treasure_id <= 0x7fffffff and 0 <= treasure_type <= 0x7fffffff):
                        continue
                    treasure_types[treasure_id] = treasure_type
                    allocation, slot_type, value = (
                        int(row.get(key)) for key in ("allocation_type", "slot_type", "value")
                    )
                    if allocation != 0 or not (0 <= slot_type <= 0x7fffffff and 0 < value <= 0x7fffffff):
                        continue
                    fixed = {"treasureId": treasure_id, "type": treasure_type, "slotType": slot_type, "value": value}
                    # Source TREASURE_ALLOC_TYPE_NONE, TG_CHARA_CARD and TG_GEM.
                    if treasure_type == 1 and value in character_cards:
                        fixed_character_treasures[treasure_id] = fixed
                    elif treasure_type in (2, 3) and slot_type <= 2:
                        # TG_SLOT_CARD and TG_AVATAR_ITEM create one inventory row of the stored card or item.
                        fixed_grant_treasures[treasure_id] = fixed
                    elif treasure_type == 5:
                        fixed_gem_treasures[treasure_id] = fixed
                    elif treasure_type == 6 and slot_type == 1 and value == 1:
                        # TG_OWN_CARD stores a level. Avatar#get_own_card resolves the grant at runtime.
                        own_card_treasures[treasure_id] = fixed
                    elif treasure_type == 7 and slot_type == 1 and 1 <= value <= 8:
                        # TG_BONUS_GAME stores the authored reward-game level.
                        bonus_game_treasures[treasure_id] = fixed
    land_rows = []
    with suppress(OSError):
        with (SERVER_CSV / "ja/QuestLands.csv").open(encoding="utf-8-sig", newline="") as source:
            land_rows = list(DictReader(source))
    lands = {}
    land_contents = {}
    for row in land_rows:
        land_id = int(row["id"])
        lands[land_id] = {
            "id": land_id, "name": row["name_tcn"] or "", "caption": row["caption_tcn"] or "",
        }
        contents = land_contents[land_id] = {}
        with suppress(TypeError, ValueError):
            stage = int(row.get("stage"))
            if 0 <= stage <= 0x7fffffff:
                contents["stage"] = stage
        with suppress(TypeError, ValueError):
            enemy_id = int(row.get("monstar_no"))
            if 0 <= enemy_id <= 0x7fffffff:
                contents["enemyId"] = enemy_id
                treasure_id = int(row.get("treasure_no"))
                event_id = int(row.get("event_no"))
                if all(0 <= value <= 0x7fffffff for value in (treasure_id, event_id)):
                    contents["eventNo"] = event_id
                    # QuestLand#treasure_genre uses the master type and falls back to the stored ID.
                    contents["treasureType"] = treasure_types.get(treasure_id, treasure_id)
                    contents["emptyTerrain"] = (enemy_id, treasure_id, event_id) == (0, 0, 0)
                    if event_id == 0 and (gem_treasure := fixed_gem_treasures.get(treasure_id)):
                        if enemy_id == 0:
                            contents["fixedGemTreasure"] = gem_treasure
                        elif gem_treasure["slotType"] == 1:
                            contents["fixedBattleGemTreasure"] = gem_treasure
                    if treasure_id in fixed_character_treasures:
                        contents["fixedCharacterTreasure"] = fixed_character_treasures[treasure_id]
                    if treasure_id in fixed_grant_treasures:
                        contents["fixedGrantTreasure"] = fixed_grant_treasures[treasure_id]
                    if enemy_id > 0 and event_id == 0:
                        if treasure_id in own_card_treasures:
                            contents["ownCardTreasure"] = own_card_treasures[treasure_id]
                        if "stage" in contents and treasure_id in bonus_game_treasures:
                            contents["bonusGameTreasure"] = bonus_game_treasures[treasure_id]
    quests = {}
    with (SERVER_CSV / "tcn/Quests.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            if row["name"]:
                quest_id = int(row["id"])
                map_id = int(row["quest_map_id"])
                area = maps.get(map_id, {})
                slots = [int(row[field] or 0) for field in QUEST_LAND_FIELDS]
                land_ids = dict.fromkeys(slots)
                # Quest.startRow takes the last occupied slot in the first column.
                first_slot = next((slot for slot in (2, 1, 0) if slots[slot] > 0), None)
                first = lands.get(slots[first_slot]) if first_slot is not None else None
                first_land = None
                if first and first["name"].strip() and first["caption"].strip():
                    first_land = {"slot": first_slot, **first, **land_contents.get(first["id"], {})}
                positions = []
                for slot, land_id in enumerate(slots):
                    if land_id <= 0:
                        continue
                    column, lane = divmod(slot, 3)
                    mask = int(row[f"next_{column}_{lane}"] or 0)
                    # Quest#check_road_exist? addresses the next column using lane bits 4, 2, 1.
                    next_start = (column + 1) * 3
                    next_slots = [
                        target for target, bit in zip(range(next_start, next_start + 3), (4, 2, 1))
                        if target < len(slots) and slots[target] > 0 and mask & bit
                    ]
                    land = lands.get(land_id, {"id": land_id, "name": "", "caption": ""})
                    position = {
                        "slot": slot, **land, "nextMask": mask, "nextSlots": next_slots,
                        **land_contents.get(land_id, {}),
                    }
                    positions.append(position)
                quests[quest_id] = {
                    "id": quest_id, "name": row["name"], "map": area.get("name", ""),
                    "mapId": map_id, "mapClearTarget": area.get("clearTarget"),
                    "caption": row["caption"] or "",
                    "ap": int(row["ap"]),
                    "difficulty": int(row["difficulty"]), "rarity": int(row["rarity"]),
                    "kind": int(row["kind"]), "storyNo": int(row["story_no"] or 0),
                    "lands": [lands[land_id] for land_id in land_ids if land_id > 0 and land_id in lands],
                    "firstLand": first_land,
                    "positions": positions,
                }
    return quests, {
        key: area for key, area in maps.items()
        if 1 <= key <= TCN_NORMAL_MAP_COUNT or key in TCN_TUTORIAL_MAP_IDS
    }


def native_action_card_catalog():
    filler_ids = set()
    with (SERVER_CSV / "ja/EventCards.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            if row["filler"] == "1":
                # Ruby allocates physical IDs within each band across both entrants' event decks.
                first_id = int(row["event_no"])
                filler_ids.update(range(first_id, first_id + 2 * int(row["max_in_deck"])))

    cards = {}
    with (SERVER_CSV / "tcn/ActionCards.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            card_id = int(row["id"])
            event_no = int(row["event_no"])
            cards[card_id] = {
                "id": card_id,
                "upper": {"type": int(row["u_type"]), "value": int(row["u_value"])},
                "lower": {"type": int(row["b_type"]), "value": int(row["b_value"])},
                "caption": row["caption"],
                "image": row["image"] or "",
                "eventNo": event_no,
                "stockEventFiller": card_id in filler_ids and event_no == 0,
            }
    return cards


def native_quest_character_card_catalog():
    # The Traditional Chinese import uses this shared master when no TCN override exists.
    with (SERVER_CSV / "ja/CharaCards.csv").open(encoding="utf-8-sig", newline="") as source:
        return {int(row["id"]): int(row["hp"]) for row in DictReader(source)}


def native_raid_profound_catalog():
    """ProfoundData#get_data_csv_str, the row create_const_data.rb bakes into the client's ConstData.PROFOUND_DATA."""
    hp = native_quest_character_card_catalog()
    with (SERVER_CSV / "ja/CpuCardDatas.csv").open(encoding="utf-8-sig", newline="") as source:
        bosses = {int(row["id"]): row for row in DictReader(source)}
    def names(file, label=lambda row: row["name_tcn"] or row["name"]):
        with (SERVER_CSV / "ja" / file).open(encoding="utf-8-sig", newline="") as source:
            return {int(row["id"]): label(row) for row in DictReader(source)}

    cards = names("CharaCards.csv", lambda row: f'Lv{int(row["level"])}{row["name_tcn"] or row["name"]}')
    items, parts = names("AvatarItems.csv"), names("AvatarParts.csv")

    def item_label(kind, item_id, count):
        # RaidInfo.setItems. A slot card stays blank there: its sctType is still a string when the switch compares it
        # with the integer SCT_* constants, so no case matches.
        if kind == 1:
            return f"{cards.get(item_id, '')}×{count}"
        if kind == 3:
            return f"{items.get(item_id, '')}×{count}"
        if kind == 4:
            return f"{parts.get(item_id, '')}×{count}"
        return f"{count}Gem" if kind == 5 else ""

    all_bonus = {}
    with (SERVER_CSV / "ja/ProfoundTreasureDatas.csv").open(encoding="utf-8-sig", newline="") as source:
        rows = [{key: int(value) for key, value in row.items()} for row in DictReader(source)]
    # get_level_treasure_list orders by type and rank_min; PRF_TRS_TYPE_ALL (3) is the participation reward.
    for row in sorted(rows, key=lambda row: (row["prf_trs_type"], row["rank_min"])):
        if row["prf_trs_type"] == 3:
            all_bonus.setdefault(row["level"], []).append({
                "type": row["treasure_type"], "id": row["treasure_id"], "num": row["value"], "slotType": row["slot_type"],
                "label": item_label(row["treasure_type"], row["treasure_id"], row["value"]),
            })
    catalog = {}
    with (SERVER_CSV / "ja/ProfoundDatas.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            boss = bosses.get(int(row["core_monster_id"]))
            cards = [int(card) for card in boss["chara_card_id"].split("+")] if boss else []
            profound_id = int(row["id"])
            catalog[profound_id] = {
                "id": profound_id, "type": int(row["prf_type"]), "name": row["name_tcn"] or row["name"],
                "rarity": int(row["rarity"]), "level": int(row["level"]), "questMapId": int(row["quest_map_id"]),
                "stage": int(row["stage"]), "bossCardId": cards[0] if cards else 0,
                "bossName": (boss["name_tcn"] or boss["name"]) if boss else "Boss",
                "bossMaxHp": sum(hp.get(card, 0) for card in cards),
                "caption": row["caption_tcn"] or row["caption"] or "",
                "allItems": all_bonus.get(int(row["treasure_level"]), []), "memberLimit": int(row["member_limit"]),
            }
    return catalog


@lru_cache(maxsize=1)
def native_raid_reward_names():
    """The names ProfoundNoticePanel reads from CharaCard, WeaponCard, EventCard, AvatarItem and AvatarPart."""
    def rows(file):
        with (SERVER_CSV / "ja" / file).open(encoding="utf-8-sig", newline="") as source:
            return list(DictReader(source))

    def names(file):
        return {int(row["id"]): row["name_tcn"] or row["name"] for row in rows(file)}

    # A character or reborn character card (CC_KIND_CHARA 0, CC_KIND_REBORN_CHARA 8) carries "Lv" and its level.
    cards = {int(row["id"]): (f'Lv{int(row["level"])}' if int(row["kind"]) in (0, 8) else "") + (row["name_tcn"] or row["name"])
             for row in rows("CharaCards.csv")}
    treasures = [{key: int(value) for key, value in row.items()} for row in rows("ProfoundTreasureDatas.csv")]
    return {"cards": cards, "weapons": names("WeaponCards.csv"), "events": names("EventCards.csv"),
            "items": names("AvatarItems.csv"), "parts": names("AvatarParts.csv"), "treasures": treasures}


def native_raid_reward_name(kind, item_id, slot_type):
    """TG_CHARA_CARD 1, TG_SLOT_CARD 2 (SCT_WEAPON 0, SCT_EQUIP 1, SCT_EVENT 2), TG_AVATAR_ITEM 3, TG_AVATAR_PART 4."""
    names = native_raid_reward_names()
    if kind == 1:
        return names["cards"].get(item_id)
    if kind == 2:
        return {0: names["weapons"], 2: names["events"]}.get(slot_type, {}).get(item_id)
    if kind == 3:
        return names["items"].get(item_id)
    if kind == 4:
        return names["parts"].get(item_id)
    return None


def native_raid_treasure_bonus(level):
    """ProfoundNoticePanel.getBonusItemNames over ProfoundTreasureData.getFoundBonus and getRankBonus of one level."""
    def label(row):
        if row["treasure_type"] == 5:
            return f'{row["value"]}Gem'
        name = native_raid_reward_name(row["treasure_type"], row["treasure_id"], row["slot_type"]) or ""
        return f'{name}×{row["value"]}'

    rows = [row for row in native_raid_reward_names()["treasures"] if row["level"] == level]
    # PRF_TRS_TYPE_FOUND 2, PRF_TRS_TYPE_RANK 0; the client keeps the ConstData order.
    return {"found": [label(row) for row in rows if row["prf_trs_type"] == 2],
            "rank": [{"min": row["rank_min"], "max": row["rank_max"], "label": label(row)}
                     for row in rows if row["prf_trs_type"] == 0]}


@lru_cache(maxsize=1)
def native_quest_feat_catalog():
    # Feat.as derives the type from the caption phase.
    phase_types = {"攻撃": "atk", "防御": "deff", "移動": "mov"}
    feats = {}
    with (SERVER_CSV / "ja/Feats.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            name = row["name_tcn"] or row["name"]
            caption = row["caption_tcn"] or row["caption"]
            phase = caption.partition("[")[2].partition("]")[0].partition(":")[0]
            feat_id = int(row["id"])
            feats[feat_id] = {
                "id": feat_id,
                "featNo": int(row["feat_no"]),
                "name": name,
                "kind": phase_types.get(phase, "atk"),
                "caption": caption,
                "condition": row["condition"],
                "power": int(row["pow"]),
                "effectImage": row["effect_image"],
            }
    return feats


@lru_cache(maxsize=1)
def native_quest_passive_catalog():
    definitions = {}
    # TCN uses the shared PassiveSkills master and imports its localized columns.
    with (SERVER_CSV / "ja/PassiveSkills.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            passive_id = int(row["id"])
            name = row["name_tcn"] or row["name"]
            caption = row["caption_tcn"] or row["caption"]
            # Match PassiveSkill#replaced_caption, including the spacing around a removed "+".
            caption = caption.replace("__POW__", str(int(row["pow"]))).replace("__NAME__", name.replace("+", ""))
            definitions[passive_id] = {
                "id": passive_id,
                "passiveNo": int(row["passive_skill_no"]),
                "name": name,
                "caption": caption,
            }
    return definitions


def native_character_passives():
    definitions = native_quest_passive_catalog()
    passives = {}
    # CharaCard#passives_id preserves the inventory row order.
    with (SERVER_CSV / "tcn/PassiveSkillInventories.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            if passive := definitions.get(int(row["passive_skill_id"])):
                passives.setdefault(int(row["chara_card_id"]), []).append(passive)
    return passives


def native_rare_growth_sources(target, recipe, cards):
    if not target or target["kind"] != CHARACTER_CARD_KIND or target["level"] != target["rarity"] - 5:
        return ()
    rarity = target["rarity"]
    if rarity == 6:
        if not 4 <= len(recipe) <= 5:
            return ()
    elif rarity not in RARE_GROWTH_FRAGMENTS or len(recipe) != 5:
        return ()
    ordinary = cards.get(recipe[0 if rarity == 6 else 1]["cardId"])
    if not (ordinary and ordinary["kind"] == CHARACTER_CARD_KIND and 1 <= ordinary["rarity"] <= 5
            and ordinary["level"] == target["level"] and ordinary["characterId"] == target["characterId"]):
        return ()
    if rarity == 6:
        if (recipe[0]["count"] == 10 and len({row["cardId"] for row in recipe}) == len(recipe)
                and sum(row["count"] for row in recipe) in (40, 50)
                and all(row["cardId"] in RARE1_GROWTH_FRAGMENTS and cards.get(row["cardId"], {}).get("kind") == FRAGMENT_CARD_KIND
                        and row["count"] in (5, 10, 15, 20, 25) for row in recipe[1:])):
            return (ordinary["id"],)
        return ()

    previous = cards.get(recipe[0]["cardId"])
    tail = tuple((row["cardId"], row["count"]) for row in recipe[2:])
    if (recipe[0]["count"] == 1 and recipe[1]["count"] == 10 and previous
            and previous["kind"] == CHARACTER_CARD_KIND and previous["level"] == target["level"] - 1
            and previous["rarity"] == rarity - 1 and previous["characterId"] == target["characterId"]
            and previous["nextCardId"] == target["id"] and tail in RARE_GROWTH_FRAGMENTS.get(rarity, ())
            and all(cards.get(card_id, {}).get("kind") == (CHAOS_ELEMENT_KIND if card_id == CHAOS_ELEMENT_CARD_ID else FRAGMENT_CARD_KIND)
                    for card_id, _ in tail)):
        return (previous["id"], ordinary["id"])
    return ()


def native_episode_growth_source(target, recipe, cards):
    if not target or target["kind"] != EPISODE_CHARACTER_CARD_KIND or target["level"] != 1 or target["rarity"] != 6:
        return None
    source_id = EPISODE_GROWTH_SOURCES.get(target["id"])
    source = cards.get(source_id)
    if not (source and source["kind"] == CHARACTER_CARD_KIND and source["level"] == 1 and 1 <= source["rarity"] <= 5
            and target["parentId"] == source["characterId"] and target["characterId"] != source["characterId"]):
        return None
    expected = [{"cardId": card_id, "count": count} for card_id, count in ((source_id, 10), *EPISODE_GROWTH_FRAGMENTS)]
    if recipe == expected and all(cards.get(card_id, {}).get("kind") == FRAGMENT_CARD_KIND
                                  for card_id, _ in EPISODE_GROWTH_FRAGMENTS):
        return source_id
    return None


def native_deck_growth(cards):
    requirements = {}
    destinations = {}
    with (SERVER_CSV / "ja/CharaCardRequirements.csv").open(encoding="utf-8-sig", newline="") as source:
        # GrowthTree's up and down lists preserve the imported requirement order.
        for row in DictReader(source):
            target, material, count = map(int, (row["chara_card_id"], row["require_chara_card_id"], row["require_num"]))
            requirements.setdefault(target, []).append({"cardId": material, "count": count})
            destinations.setdefault(material, []).append(target)

    rare_sources = {target: native_rare_growth_sources(cards.get(target), recipe, cards)
                    for target, recipe in requirements.items()}
    episode_sources = {target: native_episode_growth_source(cards.get(target), recipe, cards)
                       for target, recipe in requirements.items() if target in EPISODE_GROWTH_SOURCES}
    for card_id, card in cards.items():
        # CharaCard#isCompositable opens RequirementsView for these kinds; monsters get their coins below.
        if card["kind"] not in (CHARACTER_CARD_KIND, COIN_CARD_KIND, REBORN_CHARACTER_CARD_KIND):
            continue
        next_id = card.get("nextCardId", 0)
        next_card = cards.get(next_id)
        ordinary = (card["kind"] == CHARACTER_CARD_KIND and 1 <= card["rarity"] <= 5
                    and card["level"] <= len(ORDINARY_CARD_GROWTH_COSTS)
                    and next_card and next_card["kind"] == CHARACTER_CARD_KIND and next_card["level"] == card["level"] + 1
                    and 1 <= next_card["rarity"] <= 5 and next_card["characterId"] == card["characterId"]
                    and requirements.get(next_id) == [{"cardId": card_id, "count": ORDINARY_CARD_GROWTH_COSTS[card["level"] - 1]}])
        upgrades = []
        # CharaCardRequirement.up_tree lists every card that requires this one; RequirementsView shows each with
        # GrowthTree#down as its materials and its chain count.
        for target_id in dict.fromkeys(destinations.get(card_id, ())):
            if target_id not in cards:
                continue
            upgrade = {"cardId": target_id, "requirements": requirements[target_id],
                       "standardLevelUp": bool(ordinary and target_id == next_id), "chainCount": len(requirements[target_id])}
            if card_id in rare_sources[target_id]:
                upgrade["rareLevelUp"] = True
            if card_id == episode_sources.get(target_id):
                upgrade["episodeLevelUp"] = True
            upgrades.append(upgrade)
        chaos_element = cards.get(CHAOS_ELEMENT_CARD_ID)
        # up_tree appends EX_TIPS_CARD_ID for a CC_KIND_CHARA card above rarity 5.
        if (card["kind"] == CHARACTER_CARD_KIND and card["rarity"] > 5 and chaos_element
                and chaos_element["kind"] == CHAOS_ELEMENT_KIND):
            upgrades.append({"cardId": CHAOS_ELEMENT_CARD_ID, "requirements": [{"cardId": card_id, "count": 1}],
                             "standardLevelUp": False, "chaosConversion": True, "chainCount": 0})
        card["growth"] = {"upgrades": upgrades}


def native_monster_coin_growth(cards, master_cards):
    coin_ids = (*MONSTER_NORMAL_COIN_IDS, MONSTER_GOLD_COIN_ID, MONSTER_PLATINUM_COIN_ID)
    if any(cards.get(coin_id, {}).get("kind") != COIN_CARD_KIND for coin_id in coin_ids):
        return

    families = {}
    # The stock SQLite CharaCard.filter(charactor_id: ...).limit(3) reads by primary key.
    for row in sorted(master_cards, key=lambda row: int(row["id"])):
        families.setdefault(int(row["charactor_id"]), []).append(int(row["id"]))

    for card_id, card in cards.items():
        level = card["level"]
        if card["kind"] != ORDINARY_MONSTER_CARD_KIND or level not in (1, 2, 3, 5, 10):
            continue
        # Ruby's empty COIN_SET entry is parsed by GrowthTree as the Unknown card (ID 0).
        normal_coin = MONSTER_NORMAL_COIN_IDS[level - 1] if level <= len(MONSTER_NORMAL_COIN_IDS) else 0
        # RequirementsView shows these by arithmetic even for repeat monster families.
        trio = list(range(card_id - level + 1, card_id - level + 4))
        # CharaCardRequirement.exchange takes the first three cards of the character instead. Flash still offers
        # the exchange whenever the Binder holds its own trio, and Ruby decides what is consumed.
        consumed = families[card["characterId"]][:3]
        platinum_matches = all(material in cards for material in trio)
        recipes = (
            (normal_coin, ((card_id, 1),) if normal_coin else (), bool(normal_coin)),
            (MONSTER_GOLD_COIN_ID, ((card_id, 3),), True),
            (MONSTER_PLATINUM_COIN_ID, tuple((material, 1) for material in trio), platinum_matches),
        )
        upgrades = []
        for target, materials, executable in recipes:
            upgrade = {"cardId": target, "requirements": [{"cardId": material, "count": count} for material, count in materials],
                       "standardLevelUp": False, "chainCount": 0}
            if executable:
                upgrade["monsterConversion"] = True
            if target == MONSTER_PLATINUM_COIN_ID and consumed != trio:
                upgrade["consumes"] = [{"cardId": material, "count": 1} for material in consumed]
            upgrades.append(upgrade)
        card["growth"] = {"upgrades": upgrades}


def native_deck_character_card_catalog():
    with (SERVER_CSV / "ja/Charactors.csv").open(encoding="utf-8-sig", newline="") as source:
        characters = {int(row["id"]): row for row in DictReader(source)}

    # CharaCard#feats_id uses FeatInventory order.
    feats = native_quest_feat_catalog()
    skills = {}
    with (SERVER_CSV / "ja/FeatInventories.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in sorted(DictReader(source), key=lambda row: int(row["id"])):
            if feat := feats.get(int(row["feat_id"])):
                skills.setdefault(int(row["chara_card_id"]), []).append(feat)

    passives = native_character_passives()
    with (SERVER_CSV / "ja/CharaCards.csv").open(encoding="utf-8-sig", newline="") as source:
        master_cards = list(DictReader(source))

    level_one_cards = {}
    for row in master_cards:
        if int(row["level"]) == 1 and 1 <= int(row["rarity"]) <= 5:
            key = (int(row["charactor_id"]), row["name_tcn"] or row["name"])
            level_one_cards.setdefault(key, []).append(int(row["id"]))

    cards = {}
    for row in master_cards:
        card_id = int(row["id"])
        character_id = int(row["charactor_id"])
        name = row["name_tcn"] or ""
        if character_id not in characters or not name.strip():
            continue
        kind = int(row["kind"])
        parent_id = int(characters[character_id]["parent_id"] or 0) or character_id
        # Match CharaCard#parent_id and #unlight_charactor_id independently.
        unlight_id = character_id
        if kind == REBORN_CHARACTER_CARD_KIND and character_id > REBORN_CHARACTER_ID_OFFSET:
            unlight_id -= REBORN_CHARACTER_ID_OFFSET
        card = {
            "id": card_id,
            "name": name,
            "nameEn": row["name_en"] or "",
            "abName": row["ab_name_tcn"] or "",
            "voiceActor": characters[character_id]["chara_voice_tcn"] or "",
            "caption": row["caption_tcn"] or row["caption"],
            "standImage": row["stand_image"],
            "skills": skills.get(card_id, []),
            "passives": passives.get(card_id, []),
            "kind": kind,
            "level": int(row["level"]),
            "slot": int(row["slot"]),
            "hp": int(row["hp"]),
            "ap": int(row["ap"]),
            "dp": int(row["dp"]),
            "rarity": int(row["rarity"]),
            "deckCost": int(row["deck_cost"]),
            "characterId": character_id,
            "unlightCharacterId": unlight_id,
            "parentId": parent_id,
        }
        if kind == CHARACTER_CARD_KIND:
            card["nextCardId"] = int(row["next_id"] or 0)
        if kind in (CHARACTER_CARD_KIND, REBORN_CHARACTER_CARD_KIND, EPISODE_CHARACTER_CARD_KIND):
            # Avatar#get_own_card uses the vanguard's base character, with one renamed character.
            base_id = unlight_id if kind in (CHARACTER_CARD_KIND, REBORN_CHARACTER_CARD_KIND) else parent_id
            own_card_name = name
            if base_id in RENAMED_CHARACTER_IDS and base_id in characters:
                base = characters[base_id]
                own_card_name = base["name_tcn"] or base["name"]
            matches = level_one_cards.get((base_id, own_card_name), ())
            if len(matches) == 1:
                card["ownCardLevel1Id"] = matches[0]
        cards[card_id] = card
    with suppress(OSError):
        native_deck_growth(cards)
    native_monster_coin_growth(cards, master_cards)
    return cards


def library_grid_rows(source, table):
    labels = dict(re.findall(
        r'CONFIG::LOCALE_TCN\s+private static const (_TRANS_(?:CHAR|MONS)\w+)\s*:\s*String\s*=\s*"([^"\r\n]*)"',
        source,
    ))
    match = re.search(rf"public static const {table}:Array\s*=\s*\[(.*?)\];", source, re.DOTALL)
    if match is None:
        raise ValueError(f"Original Library table is missing: {table}")
    rows = []
    for card_group, label, count, offset, flag in re.findall(
        r"^\s*\[(\d+),\s*(_TRANS_\w+),\s*(\d+),\s*(\d+)(?:,\s*(\d+))?\]",
        match[1], re.MULTILINE,
    ):
        if label not in labels:
            raise ValueError(f"Original TCN Library label is missing: {label}")
        row = {"id": int(card_group), "name": labels[label], "markCount": int(count), "markOffset": int(offset)}
        if flag:
            row["questFlag"] = int(flag)
        rows.append(row)
    if not rows:
        raise ValueError(f"Original Library table is empty: {table}")
    return rows


@lru_cache(maxsize=1)
def native_library_catalog():
    characters = (FLASH_LIBRARY_SCENES / "CharaCardListScene.as").read_text(encoding="utf-8-sig")
    monsters = (FLASH_LIBRARY_SCENES / "MonsterCardListScene.as").read_text(encoding="utf-8-sig")
    with (SERVER_CSV / "ja/Charactors.csv").open(encoding="utf-8-sig", newline="") as source:
        parents = {int(row["id"]): int(row["parent_id"] or 0) for row in DictReader(source)}
    story_ids = {}
    stories = []
    with (SERVER_CSV / "tcn/CharaCardStories.csv").open(encoding="utf-8-sig", newline="") as source:
        # The original locale import allocates story IDs sequentially in CSV order.
        # CharaCard#story_id uses the first imported story for its card.
        for story_id, row in enumerate(DictReader(source), 1):
            story_ids.setdefault(int(row["chara_card_id"]), story_id)
            stories.append({"id": story_id, "title": row["title"], "ageNo": row["age_no"]})
    cards = []
    with (SERVER_CSV / "ja/CharaCards.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            card_id = int(row["id"])
            character_id = int(row["charactor_id"])
            cards.append({
                "id": card_id, "kind": int(row["kind"]), "characterId": character_id,
                "parentId": parents.get(character_id) or character_id, "level": int(row["level"]),
                "rarity": int(row["rarity"]), "storyId": story_ids.get(card_id, 0),
            })
    cards.sort(key=lambda card: card["id"])
    return {
        "characters": library_grid_rows(characters, "CARD_LIST"),
        "reborn": library_grid_rows(characters, "REBORN_CARD_LIST"),
        "monsters": library_grid_rows(monsters, "CARD_LIST"),
        "cards": cards,
        "stories": stories,
    }


def deck_slot_restriction_names():
    source = FLASH_CONSTANTS.read_text(encoding="utf-8-sig")
    definitions = dict(re.findall(
        r'CONFIG::LOCALE_TCN\s+private static const (_TRANS_NAME_\w+|_TRANS_CHARA_GROUP_REGIMENT)'
        r'\s*:\s*String\s*=\s*"([^"\r\n]*)"',
        source,
    ))
    names = source.partition("public static const CHARACTOR_NAME:Array = [")[2].partition("];")[0]
    symbols = re.findall(r"^\s*(_TRANS_NAME_\w+)\s*,\s*$", names, re.MULTILINE)
    labels = {
        str(i): re.sub(r"\s*\(.+\)$", "", definitions[symbol])
        for i, symbol in enumerate(symbols, 1) if symbol in definitions
    }
    labels["regiment"] = definitions.get("_TRANS_CHARA_GROUP_REGIMENT")
    return labels


@lru_cache(maxsize=1)
def native_deck_character_filter_names():
    """SelectArea's CharaSelectComboBox lists Const.CHARACTOR_NAME[1..CARD_LENGTH] whatever the avatar owns."""
    source = FLASH_CONSTANTS.read_text(encoding="utf-8-sig")
    definitions = dict(re.findall(
        r'CONFIG::LOCALE_TCN\s+private static const (_TRANS_NAME_\w+)\s*:\s*String\s*=\s*"([^"\r\n]*)"', source,
    ))
    names = source.partition("public static const CHARACTOR_NAME:Array = [")[2].partition("];")[0]
    symbols = re.findall(r"^\s*(_TRANS_NAME_\w+)\s*,\s*$", names, re.MULTILINE)
    length = int(re.search(r"CONFIG::LOCALE_TCN\s+public static const CARD_LENGTH:int = (\d+);", source)[1])
    return [definitions[symbol] for symbol in symbols[:length]]


@lru_cache(maxsize=2)
def native_deck_slot_card_catalog(weapon):
    filename = "WeaponCards.csv" if weapon else "EventCards.csv"
    labels = {}
    if weapon:
        with suppress(OSError):
            labels = deck_slot_restriction_names()
    cards = {}
    with (SERVER_CSV / "ja" / filename).open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            card_id = int(row["id"])
            restriction = row["restriction"]
            restricted_names = [labels.get(token) for token in restriction.split("|") if token]
            # The TCN import uses the locale columns even where their authored value is empty.
            card = {
                "id": card_id,
                "name": row["name_tcn"],
                "caption": row["caption_tcn"],
                "image": row["image"],
                "cardCost": int(row["card_cost"]),
                "restriction": restriction,
                "restrictionLabel": ",".join(dict.fromkeys(restricted_names)) if all(restricted_names) else None,
            }
            if weapon:
                card.update(weaponNo=int(row["weapon_no"]), weaponType=int(row["weapon_type"]),
                            passiveIds=[int(value) for value in row["passive_id"].split("|") if value],
                            materialUseCount=int(row["material_use_cnt"]), materialAddParams=int(row["material_add_param"]),
                            materialExp=int(row["material_exp"]))
            else:
                card.update(color=int(row["color"]), eventNo=int(row["event_no"]), maxInDeck=int(row["max_in_deck"]))
            cards[card_id] = card
    return cards


def native_card_illustration_refs():
    with (SERVER_CSV / "ja/CharaCards.csv").open(encoding="utf-8-sig", newline="") as source:
        return {int(row["id"]): row["chara_image"] for row in DictReader(source)}


def native_avatar_starter_catalog():
    parts = {}
    with (SERVER_CSV / "ja/AvatarParts.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            part_id = int(row["id"])
            name = row["name_tcn"] or ""
            if part_id in AVATAR_STARTER_PART_IDS and name.strip():
                role = int(row["parts_type"])
                if 0 <= role <= 3:
                    parts[part_id] = {"id": part_id, "type": role, "name": name}

    cards = {}
    with (SERVER_CSV / "ja/CharaCards.csv").open(encoding="utf-8-sig", newline="") as source:
        for row in DictReader(source):
            card_id = int(row["id"])
            name = row["name_tcn"] or ""
            if card_id in AVATAR_STARTER_CARD_IDS and name.strip():
                cards[card_id] = {"id": card_id, "name": name}

    return {
        "parts": [parts[part_id] for part_id in AVATAR_STARTER_PART_IDS if part_id in parts],
        "cards": [cards[card_id] for card_id in AVATAR_STARTER_CARD_IDS if card_id in cards],
    }


def client_config(server_offset, direct_sockets, path=None):
    try:
        root = ElementTree.parse(path or PUBLIC_CONFIG / "config.xml.orig").getroot()
    except (OSError, ElementTree.ParseError) as error:
        raise ValueError(f"Invalid client config XML: {error}") from error
    states = root.findall("host/state")
    if (root.tag != "XML" or root.findtext("version") != "multi_servers_111003"
            or len(states) != 1 or (states[0].text or "").strip() not in {"0", "1", "2"}):
        raise ValueError("Client config must contain multi_servers_111003 and one host/state of 0, 1 or 2")
    for node in root.findall(".//host/*/*/name"):
        node.text = HOST
    for node in root.findall(".//host/data_servers/*/port"):
        node.text = "12003"
    if direct_sockets:
        for node in root.findall(".//host/*/*/port"):
            port = int(node.text)
            if port in PORTS:
                node.text = str(port + server_offset)
    return ElementTree.tostring(root, encoding="utf-8", xml_declaration=True)


def match_channel_player(server_offset, match_channel=True, raid=False):
    # config.xml keeps the Raid services on their original ports; the relay adds the offset.
    aliases = [dict(host=HOST, port=port, logicalPort=port) for port in RAID_PORTS] if raid else []
    for logical_port, host in (MATCH_CHANNEL_SOURCE_HOSTS.items() if match_channel else ()):
        advertised_port = logical_port + server_offset
        if host == HOST and advertised_port in PORTS:
            if advertised_port != logical_port:
                raise ValueError("--match-channel requires an offset that does not collide with original client ports")
            continue
        aliases.append(dict(host=host, port=advertised_port, logicalPort=logical_port))

    source = (ROOT / "player.js").read_text(encoding="utf-8")
    socket_proxy = """      socketProxy: serverPorts.map(port => ({
        host: "127.0.0.1",
        port,
        proxyUrl: new URL("/socket/" + port, location.href.replace(/^http/, "ws")).href,
      })),"""
    if source.count(socket_proxy) != 1:
        raise ValueError("Original player.js socketProxy block changed")
    additional_proxies = f""".concat({dumps(aliases)}.map(({{host, port, logicalPort}}) => ({{
        host,
        port,
        proxyUrl: new URL("/socket/" + logicalPort, location.href.replace(/^http/, "ws")).href,
      }}))),"""
    return source.replace(socket_proxy, socket_proxy.removesuffix(",") + additional_proxies, 1).encode("utf-8")


def page_origin(value):
    try:
        url = URL(value)
        if url.scheme in ("https", "http") and url.host and url.user is None and url.path in ("", "/") \
                and not url.query_string and not url.fragment:
            return str(url.origin())
    except ValueError:
        pass
    raise argparse.ArgumentTypeError("use the page's origin, such as https://unlight.pages.dev")


def gateway_relay_ports(server_offset, match_channel=False, raid=False):
    """The ports the relay forwards: the six services, and the Match channel and Raid services when enabled."""
    ports = set(PORTS)
    if match_channel:
        ports.update(MATCH_CHANNEL_SOURCE_HOSTS)
    if raid:
        ports.update(RAID_PORTS)
    if any(not 0 < port + server_offset <= 65535 for port in ports):
        raise ValueError("ports must be between 1 and 65535")
    return ports


def https_origin(value):
    try:
        url = URL(value)
        if url.scheme == "https" and url.host and url.user is None:
            return str(url.origin())
    except ValueError:
        pass
    raise argparse.ArgumentTypeError("use the HTTPS URL from the authenticated preview")


def validate_news(path):
    try:
        feed = ElementTree.parse(path).getroot()
    except (OSError, ElementTree.ParseError) as error:
        raise ValueError(f"--news must point to a readable news XML file: {error}") from error
    if feed.find("news") is None:
        raise ValueError("--news XML must have the original client's news element")
    return path.resolve()


def relay_handler(relay_ports, origins, server_offset, backend_host=HOST):
    """The WebSocket to TCP relay of /socket/{port}: one browser socket per backend connection."""
    async def relay(request):
        port = int(request.match_info["port"])
        if port not in relay_ports:
            raise web.HTTPNotFound()
        if request.headers.get("Origin") not in origins:
            raise web.HTTPForbidden()

        socket = web.WebSocketResponse(max_msg_size=1024 * 1024)
        if not socket.can_prepare(request).ok:
            raise web.HTTPBadRequest()
        try:
            reader, writer = await asyncio.wait_for(
                asyncio.open_connection(backend_host, port + server_offset), timeout=3
            )
        except (OSError, TimeoutError) as error:
            raise web.HTTPServiceUnavailable() from error

        async def forward_to_browser():
            while data := await reader.read(65536):
                await socket.send_bytes(data)

        async def forward_to_upstream():
            async for message in socket:
                if message.type != WSMsgType.BINARY:
                    break
                writer.write(message.data)
                await writer.drain()

        try:
            await socket.prepare(request)
            pipes = (asyncio.create_task(forward_to_browser()), asyncio.create_task(forward_to_upstream()))
            close_code = WSCloseCode.OK
            try:
                await asyncio.wait(pipes, return_when=asyncio.FIRST_COMPLETED)
            finally:
                for pipe in pipes:
                    pipe.cancel()
                for pipe in pipes:
                    try:
                        await pipe
                    except asyncio.CancelledError:
                        pass
                    except OSError:
                        close_code = WSCloseCode.INTERNAL_ERROR
            # Stop both forwarding tasks before completing the WebSocket close handshake.
            await socket.close(code=close_code)
        finally:
            writer.close()
            with suppress(OSError):
                await writer.wait_closed()
        return socket
    return relay


def create_gateway_app(relay_ports, origins, server_offset, backend_host=HOST):
    """Only the relay, for a deployment whose pages are on a static host (see build_static.py)."""
    async def health(_request):
        return web.Response(text="ok", headers={"Cache-Control": "no-store"})

    app = web.Application()
    app.router.add_get(r"/socket/{port:\d+}", relay_handler(relay_ports, origins, server_offset, backend_host))
    app.router.add_get("/healthz", health)
    return app


def create_app(
    client, assets, ruffle, listen_port, server_offset,
    preview_origin=None, direct_sockets=False, *, native=False, news=None,
    tcn_device_font=None, source_login_wasm=None, match_channel=False, raid=False, config_file=None,
    allowed_origins=(),
):
    if config_file is not None:
        client_config(server_offset, direct_sockets, config_file)
    relay_ports = set(PORTS)
    if raid:
        if direct_sockets or preview_origin:
            raise ValueError("--raid requires a loopback WebSocket gateway")
        relay_ports.update(RAID_PORTS)
    if match_channel:
        if direct_sockets or preview_origin:
            raise ValueError("--match-channel requires a loopback WebSocket gateway")
        relay_ports.update(MATCH_CHANNEL_SOURCE_HOSTS)
        if any(not 0 < port + server_offset <= 65535 for port in relay_ports):
            raise ValueError("ports must be between 1 and 65535")
    if native and (preview_origin or direct_sockets):
        raise ValueError("native mode uses loopback WebSocket clients")
    if native and tcn_device_font is not None:
        raise ValueError("--tcn-device-font is only available in Ruffle mode")
    if source_login_wasm is not None:
        if not native:
            raise ValueError("--source-login-wasm requires --native")
        source_login_wasm = validate_source_login_wasm(source_login_wasm)
        if news is None:
            # The same file the Flash client reads, so both lobbies open on the same update information.
            news = PUBLIC_CONFIG / "news.xml.orig"
    if news is not None:
        news = validate_news(news)
    origins = {f"http://{HOST}:{listen_port}", *allowed_origins}
    socket_sources = [f"ws://{HOST}:{listen_port}"]
    if preview_origin:
        origins.add(preview_origin)
        socket_sources.append("wss://" + URL(preview_origin).host_port_subcomponent)
    csp = "; ".join((
        "default-src 'self'",
        "script-src 'self'" if native else "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self'" if native else "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "worker-src 'self' blob:",
        "connect-src 'self' " + " ".join(socket_sources),
        "object-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
    ))

    fluid_classic_hashes = []

    async def add_headers(request, response):
        policy = csp
        if source_login_wasm is not None and request.path == "/source-login/":
            policy = csp.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'")
        elif source_login_wasm is not None and request.path.startswith("/fluid/"):
            # The responsive client frames its own classic screens (same origin) and decodes SWF art too. The classic
            # page's one inline script is the import map that hands it the shared session (fluid_classic_assets).
            hashes = "".join(f" 'sha256-{digest}'" for digest in fluid_classic_hashes)
            policy = csp.replace("script-src 'self'", f"script-src 'self' 'wasm-unsafe-eval'{hashes}").replace(
                "frame-ancestors 'none'", "frame-ancestors 'self'")
        response.headers["Content-Security-Policy"] = policy
        response.headers["X-Content-Type-Options"] = "nosniff"

    async def static_asset(request):
        filename = (assets / request.match_info["filename"]).resolve()
        if not filename.is_relative_to(assets):
            raise web.HTTPNotFound()
        if filename.suffix.lower() == ".swf" and not filename.stem.endswith("_ch"):
            chinese = filename.with_stem(f"{filename.stem}_ch").resolve()
            if chinese.is_relative_to(assets) and chinese.is_file():
                filename = chinese
        if not filename.is_file():
            raise web.HTTPNotFound()
        return web.FileResponse(filename)

    relay = relay_handler(relay_ports, origins, server_offset)

    def serve_file(path, headers=None):
        async def handle_file(_request):
            return web.FileResponse(path, headers=headers)
        return handle_file

    def serve_bytes(data, content_type):
        async def handle_bytes(_request):
            return web.Response(body=data, content_type=content_type)
        return handle_bytes

    async def config(_request):
        return web.Response(
            body=client_config(server_offset, direct_sockets, config_file),
            content_type="application/xml", headers={"Cache-Control": "no-store"},
        )

    app = web.Application()
    app.on_response_prepare.append(add_headers)
    app.router.add_get(r"/socket/{port:\d+}", relay)
    app.router.add_get("/public/config.xml", config)
    news_path = news if native else news or PUBLIC_CONFIG / "news.xml.orig"
    if news_path is not None:
        app.router.add_get(
            "/public/news.xml", serve_file(news_path, {"Content-Type": "application/xml"})
        )

    if native:
        app.router.add_get("/", serve_file(NATIVE_ROOT / "index.html"))
        app.router.add_get("/replay/", serve_file(NATIVE_ROOT / "replay.html"))
        app.router.add_get("/api/replay-baseline", serve_file(REPLAY_BASELINE))
        if match_channel:
            async def match_channel_config(_request):
                return web.json_response({"serverOffset": server_offset}, headers={"Cache-Control": "no-store"})

            app.router.add_get("/api/match-channel-config", match_channel_config)
        for filename in (
            "client.js", "style.css", "transport.js", "session.js",
            "wire.js", "srp.js", "login.js", "panel.js", "panel-webgl.js", "data-bootstrap.js", "quest-data.js", "achievement-data.js",
            "friend-data.js", "friend-search-order.js", "lobby-ranking.js", "library-data.js", "match-data.js", "match-duel-data.js", "match-watch-data.js", "raid-data.js", "duel-message.js", "operation-clock.js", "match-duel-reward.js",
            "replay.js", "replay-model.js", "replay.css", "news.js", "deploy.js", "static-api.js",
        ):
            app.router.add_get(f"/{filename}", serve_file(NATIVE_ROOT / filename))


        asset_urls = dict.fromkeys(NATIVE_ASSETS)
        diagnostic_assets = NATIVE_ASSETS if source_login_wasm is None else {"image": NATIVE_ASSETS["image"]}
        for kind, path in native_asset_files(assets, diagnostic_assets).items():
            url = f"/public/{NATIVE_ASSETS[kind]}"
            asset_urls[kind] = url
            app.router.add_get(url, serve_file(path))
        panel = native_panel_skin(assets)
        asset_urls["panel"] = PANEL_SKIN_URL if panel else None
        if panel:
            app.router.add_get(PANEL_SKIN_URL, serve_file(panel))
        if source_login_wasm is not None:
            source_panel = packaged_source_asset("panel_gene.png", PANEL_SKIN_SHA256)
            bgm = f"public/{NATIVE_ASSETS['audio']}"
            asset_urls["audio"] = f"/{bgm}"
            sound_assets = (
                {bgm: SOURCE_LOGIN_BGM_SHA256} | SOURCE_LOGIN_SOUND_EFFECTS | SOURCE_SCENE_TRACKS
                | SOURCE_LOBBY_SOUND_EFFECTS | SOURCE_QUEST_BATTLE_SOUND_EFFECTS
            )
            for filename, digest in sound_assets.items():
                path = packaged_source_asset(filename.removeprefix("public/"), digest)
                app.router.add_get(f"/{filename}", serve_file(path, {"Content-Type": "audio/mpeg"}))
            for target, (filename, digest, decode, content_type) in SOURCE_SCENE_ART.items():
                if path := pinned_native_asset(assets, filename, digest):
                    app.router.add_get(f"/source-login/assets/{target}", serve_bytes(decode(path), content_type))
            starter_parts = SOURCE_LOGIN_ROOT / "assets/starter-parts"
            for icon in sorted(starter_parts.glob("*")):
                if icon.suffix in (".jpg", ".png"):
                    app.router.add_get(f"/source-login/assets/starter-parts/{icon.stem}", serve_file(icon))
            if path := pinned_native_asset(assets, *source_stage_art.starter_portrait_source):
                for card_id in source_stage_art.starter_portrait_ids:
                    body = source_stage_art.decode_starter_portrait(card_id, path)
                    app.router.add_get(f"/source-login/assets/starter-cards/{card_id}", serve_bytes(body, "image/png"))
            for filename, digest in SOURCE_LOGIN_SWFS.items():
                path = packaged_source_asset(Path(filename).name, digest)
                app.router.add_get(f"/source-login/assets/{path.name}", serve_file(path))
            app.router.add_get("/source-login/", serve_file(SOURCE_LOGIN_ROOT / "index.html"))
            avatar_levels = source_avatar_levels()

            async def avatar_level_curve(_request):
                return web.json_response(avatar_levels)

            app.router.add_get("/source-login/avatar-levels.json", avatar_level_curve)
            for filename in (
                "style.css", "login.js", "stage.js", "stage-zoom.js", "stage-clock.js", "announce.js", "news-feed.js", "panel-skin.js", "swf-vector.js", "title-motion.js", "news.js", "bgm.js",
                "onboarding.js", "onboarding.css", "onboarding-tutorial.js", "lobby.js", "lobby.css", "lobby-achievement.js", "lobby-achievement.css",
                "lobby-tutorial.js", "lobby-tutorial.css",
                "lobby-ap-tooltip.js", "lobby-ap-tooltip.css", "flex-tooltip.js", "flex-scrollbar.js", "flex-select-list.js", "background-clock.js", "lobby-ranking.js", "lobby-art/ranking.json", "avatar-state.js",
                "lobby-record.js", "lobby-record.css",
                "lobby-item.js", "lobby-item.css", "lobby-friend.js", "lobby-friend.css",
                "lobby-main-item.js", "lobby-main-item.css", "item-inventory-data.js",
                "lobby-darkroom.js", "lobby-darkroom.css", "lobby-deck.js", "lobby-deck.css", "lobby-deck-slot-card.js",
                "lobby-deck-growth.js", "lobby-deck-growth.css", "lobby-deck-combine.js", "lobby-deck-combine-rules.js", "lobby-deck-combine.css",
                "lobby-shop.js", "lobby-shop.css", "lobby-library.js", "lobby-library.css",
                "lobby-library-story.js", "lobby-library-story.css",
                "lobby-friend-invite.js", "lobby-friend-invite.css", "friend-invite-code.js", "lobby-serial.js", "lobby-serial.css",
                "match.js", "match.css", "match-duel.js",
                "raid.js", "raid-notice.js", "raid-help.js", "raid.css", "raid-duel.js", "flex-combo.js", "error-strings.js",
                "options.js", "options.css",
                "quest-map.js", "quest-map.css", "quest-preview-data.js", "quest-battle-entry.js",
                "quest-battle-move.js", "quest-battle-change.js", "quest-battle-reserve.js", "quest-battle-exchange.js", "quest-battle-feat.js", "swf-clip.js", "swf-clip-player.js",
                "quest-battle-buff.js",
                "quest-battle-weapon-modifiers.js",
                "quest-dice-roll.js", "quest-hit-effect.js", "quest-battle-trap.js",
                "quest-battle-result.js", "quest-battle-bonus.js", "quest-treasure-panel.js", "quest-story.js", "opening-pop.js", "voice.js", "dialogue-text.js", "treasure-card-face.js",
                "character-card.js", "character-card-next.js", "battle-card.js",
                "lobby-avatar.js", "avatar-layer.js", "preferences.js", "avatar-catalog.json", "avatar-wardrobe/index.json",
                "asset-preload.js", "preload-manifest.json",
            ):
                app.router.add_get(f"/source-login/{filename}", serve_file(SOURCE_LOGIN_ROOT / filename))
            app.router.add_get("/source-login/lobby-ap-tooltip.woff",
                               serve_file(SOURCE_LOGIN_ROOT / "lobby-ap-tooltip.woff", {"Content-Type": "font/woff"}))
            app.router.add_get("/source-login/lobby-art/hint.woff",
                               serve_file(SOURCE_LOGIN_ROOT / "lobby-art/hint.woff", {"Content-Type": "font/woff"}))
            app.router.add_get("/source-login/lobby-art/hint-device.woff",
                               serve_file(SOURCE_LOGIN_ROOT / "lobby-art/hint-device.woff", {"Content-Type": "font/woff"}))
            app.router.add_get("/source-login/lobby-art/news-device.woff",
                               serve_file(SOURCE_LOGIN_ROOT / "lobby-art/news-device.woff", {"Content-Type": "font/woff"}))
            app.router.add_get("/source-login/lobby-art/sale-mincho.woff",
                               serve_file(SOURCE_LOGIN_ROOT / "lobby-art/sale-mincho.woff", {"Content-Type": "font/woff"}))
            app.router.add_get("/source-login/lobby-art/status-digits.woff",
                               serve_file(SOURCE_LOGIN_ROOT / "lobby-art/status-digits.woff", {"Content-Type": "font/woff"}))
            for name in (
                "ap", "ap-fill", "ap-frame", "ap-mask", "background", "entrances", "favorite", "friend", "header",
                "item", "ranking", "record", "status", "sale", *(f"duel-stars-{count}" for count in range(4)),
                "ranking-frame", "ranking-top", *(f"avatar-state-{kind}" for kind in range(5)), *(f"ranking-arrow-{frame}" for frame in (1, 3, 4, 5)),
                *(f"ranking-{name}-{state}" for name in ("bp-week", "bp-all", "qp-all", "qp-week", "event", "back", "next")
                  for state in ("up", "over", "down")),
            ):
                filename = f"lobby-art/{name}.png"
                app.router.add_get(f"/source-login/{filename}", serve_file(SOURCE_LOGIN_ROOT / filename))
            favorite = SOURCE_LOGIN_ROOT / "lobby-art/favorite-stands.json"
            app.router.add_get("/source-login/lobby-art/favorite-stands.json", serve_file(favorite))
            favorite_art = favorite.parent / "favorite-stands"
            for image in sorted(favorite_art.glob("*.png")):
                app.router.add_get(f"/source-login/lobby-art/favorite-stands/{image.name}", serve_file(image))
            favorite_sources = {}
            with suppress(OSError):
                favorite_sources = loads(favorite.read_bytes())["sourceFiles"]
            for filename in favorite_sources:
                app.router.add_get(f"/source-login/favorite-stand/{filename}", serve_file(favorite_art / filename))
            hover_root = SOURCE_LOGIN_ROOT / "lobby-art/hover"
            app.router.add_get("/source-login/lobby-art/hover/index.json", serve_file(hover_root / "index.json"))
            for image in sorted(hover_root.glob("*.png")):
                app.router.add_get(f"/source-login/lobby-art/hover/{image.name}", serve_file(image))
            achievement_art = SOURCE_LOGIN_ROOT / "lobby-achievement-art"
            app.router.add_get("/source-login/lobby-achievement-art/index.json", serve_file(achievement_art / "index.json"))
            for artifact in sorted(achievement_art.glob("*")):
                if artifact.suffix in (".png", ".woff"):
                    headers = {"Content-Type": "font/woff"} if artifact.suffix == ".woff" else None
                    app.router.add_get(f"/source-login/lobby-achievement-art/{artifact.name}", serve_file(artifact, headers))
            record_art = SOURCE_LOGIN_ROOT / "lobby-record-art"
            for artifact in sorted(record_art.glob("*")):
                if artifact.suffix in (".png", ".woff") or artifact.name in ("index.json", "catalogue.json"):
                    headers = {"Content-Type": "font/woff"} if artifact.suffix == ".woff" else None
                    app.router.add_get(f"/source-login/lobby-record-art/{artifact.name}", serve_file(artifact, headers))
            lobby_item_art = SOURCE_LOGIN_ROOT / "lobby-item-art"
            for artifact in sorted(lobby_item_art.glob("*")):
                if artifact.suffix in (".png", ".woff") or artifact.name == "index.json":
                    headers = {"Content-Type": "font/woff"} if artifact.suffix == ".woff" else None
                    app.router.add_get(f"/source-login/lobby-item-art/{artifact.name}", serve_file(artifact, headers))
            for directory in (
                "lobby-main-item-art", "item-inventory-art", "lobby-darkroom-art", "lobby-deck-art", "lobby-shop-art", "lobby-library-art",
                "lobby-story-art", "lobby-deck-growth-art", "lobby-deck-combine-art", "lobby-deck-weapon-art", "onboarding-tutorial-art",
                "lobby-tutorial-art", "match-art", "raid-art", "regist-art",
            ):
                for artifact in sorted((SOURCE_LOGIN_ROOT / directory).glob("*")):
                    if (artifact.suffix in (".png", ".jpg", ".woff", ".json")
                            or directory in ("onboarding-tutorial-art", "lobby-tutorial-art", "match-art", "regist-art") and artifact.suffix == ".webp"):
                        media_type = {".woff": "font/woff", ".webp": "image/webp"}.get(artifact.suffix)
                        headers = {"Content-Type": media_type} if media_type else None
                        app.router.add_get(f"/source-login/{directory}/{artifact.name}", serve_file(artifact, headers))
            lobby_friend_art = SOURCE_LOGIN_ROOT / "lobby-friend-art"
            for artifact in sorted(lobby_friend_art.glob("*")):
                if artifact.suffix in (".png", ".woff") or artifact.name == "index.json":
                    headers = {"Content-Type": "font/woff"} if artifact.suffix == ".woff" else None
                    app.router.add_get(f"/source-login/lobby-friend-art/{artifact.name}", serve_file(artifact, headers))
            invite_art = SOURCE_LOGIN_ROOT / "lobby-friend-invite-art"
            for artifact in sorted(invite_art.glob("*")):
                if artifact.suffix == ".png" or artifact.name == "index.json":
                    app.router.add_get(f"/source-login/lobby-friend-invite-art/{artifact.name}", serve_file(artifact))
            for name in ("background.jpg", "back.png", "back-over.png", "help-mincho.woff"):
                filename = f"option-art/{name}"
                headers = {"Content-Type": "font/woff"} if name.endswith(".woff") else None
                app.router.add_get(f"/source-login/{filename}", serve_file(SOURCE_LOGIN_ROOT / filename, headers))
            quest_art = SOURCE_LOGIN_ROOT / "quest-art"
            for document in ("sources.json", "worlds.json"):
                app.router.add_get(f"/source-login/quest-art/{document}", serve_file(quest_art / document))
            for image in sorted(quest_art.glob("*")):
                if image.suffix in (".png", ".jpg"):
                    app.router.add_get(f"/source-login/quest-art/{image.name}", serve_file(image))
            for name in ("index.json", "deck-stock.png"):
                filename = f"quest-deck-stock-art/{name}"
                app.router.add_get(f"/source-login/{filename}", serve_file(SOURCE_LOGIN_ROOT / filename))
            quest_feat_art = SOURCE_LOGIN_ROOT / "quest-feat-art"
            for artifact in sorted(quest_feat_art.glob("*")):
                if artifact.suffix == ".png" or artifact.name == "index.json":
                    app.router.add_get(f"/source-login/quest-feat-art/{artifact.name}", serve_file(artifact))
            feat_clip_name = re.compile(r"cutin[0-9a-z_]+\.swf")
            story_clip_name = re.compile(r"(quest_story_[a-g]|eventstory_0[0-6]_[a-d])\.swf|quest_story_talk\.swf|op_hukidashi\.swf")
            clip_headers = {"Content-Type": "application/x-shockwave-flash"}

            # FeatImage uses effect_image, with the TCN variant selected when the source has one.
            async def source_feat_clip(request):
                name = request.match_info["filename"]
                if not feat_clip_name.fullmatch(name):
                    raise web.HTTPNotFound()
                bundled = SOURCE_LOGIN_ROOT / "feat-clip" / name
                if assets is not None:
                    original = assets / "image" / name
                    chinese = original.with_stem(f"{original.stem}_ch")
                    if not original.stem.endswith("_ch") and chinese.is_file():
                        original = chinese
                    if original.is_file():
                        return web.FileResponse(original, headers=clip_headers)
                return web.FileResponse(bundled, headers=clip_headers)

            # QuestStoryBGImage loads localized captions; QuestStoryDialogueImage and OpeningPop embed their balloons.
            async def source_story_clip(request):
                name = request.match_info["filename"]
                if not story_clip_name.fullmatch(name):
                    raise web.HTTPNotFound()
                bundled = SOURCE_LOGIN_ROOT / "story-clip" / name
                if assets is not None:
                    if name == "op_hukidashi.swf":
                        original = assets.parent / "data" / "image" / "game" / "opening" / name
                    elif name == "quest_story_talk.swf":
                        original = assets.parent / "data" / "image" / "quest_story" / name
                    else:
                        original = assets / "image" / "quest_story" / f"{name[:-4]}_ch.swf"
                    if original.is_file():
                        return web.FileResponse(original, headers=clip_headers)
                return web.FileResponse(bundled, headers=clip_headers)

            app.router.add_get("/source-login/feat-clip/{filename}", source_feat_clip)
            app.router.add_get("/source-login/story-clip/{filename}", source_story_clip)
            card_art = SOURCE_LOGIN_ROOT / "card-art"
            app.router.add_get("/source-login/card-art/index.json", serve_file(card_art / "index.json"))
            for artifact in sorted(card_art.glob("*")):
                if artifact.suffix in (".png", ".woff"):
                    app.router.add_get(f"/source-login/card-art/{artifact.name}", serve_file(artifact))
            battle_card_art = SOURCE_LOGIN_ROOT / "battle-card-art"
            app.router.add_get("/source-login/battle-card-art/index.json", serve_file(battle_card_art / "index.json"))
            for artifact in sorted(battle_card_art.glob("*.png")):
                app.router.add_get(f"/source-login/battle-card-art/{artifact.name}", serve_file(artifact))
            for name in ("index.json", "buffs.png"):
                filename = f"quest-buff-art/{name}"
                app.router.add_get(f"/source-login/{filename}", serve_file(SOURCE_LOGIN_ROOT / filename))
            quest_hit_art = SOURCE_LOGIN_ROOT / "quest-hit-art"
            app.router.add_get("/source-login/quest-hit-art/index.json", serve_file(quest_hit_art / "index.json"))
            for image in sorted(quest_hit_art.glob("*.png")):
                app.router.add_get(f"/source-login/quest-hit-art/{image.name}", serve_file(image))
            quest_result_art = SOURCE_LOGIN_ROOT / "quest-result-art"
            app.router.add_get("/source-login/quest-result-art/index.json", serve_file(quest_result_art / "index.json"))
            for artifact in sorted(quest_result_art.glob("*")):
                if artifact.suffix in (".png", ".woff"):
                    headers = {"Content-Type": "font/woff"} if artifact.suffix == ".woff" else None
                    app.router.add_get(f"/source-login/quest-result-art/{artifact.name}", serve_file(artifact, headers))

            illustration_hashes = {}
            with suppress(OSError):
                illustration_hashes = loads((card_art / "illustration-sources.json").read_bytes())["files"]
            if illustration_hashes:
                illustration_refs = native_card_illustration_refs()

                @lru_cache(maxsize=64)
                def card_illustration(filename):
                    digest = illustration_hashes.get(filename)
                    if not digest or Path(filename).name != filename or not filename.endswith(".swf"):
                        return None
                    path = pinned_native_asset(assets, f"public/image/{filename}", digest)
                    if not path:
                        return None
                    from extract_character_card_art import decode_card_illustration

                    return decode_card_illustration(path)

                async def source_card_illustration(request):
                    card_id = request.match_info["card_id"]
                    if not card_id.isascii() or not card_id.isdecimal() or len(card_id) > 10:
                        raise web.HTTPNotFound()
                    filename = illustration_refs.get(int(card_id))
                    try:
                        image = await asyncio.to_thread(card_illustration, filename) if filename else None
                    except ModuleNotFoundError as error:
                        if error.name != "PIL":
                            raise
                        raise web.HTTPServiceUnavailable(text="On-demand character art requires Pillow.") from error
                    if image is None:
                        raise web.HTTPNotFound()
                    return web.Response(body=image, content_type="image/png")

                app.router.add_get("/source-login/card-illustration/{card_id}.png", source_card_illustration)

            story_art = SOURCE_LOGIN_ROOT / "lobby-story-art"
            story_images = {}
            with suppress(OSError):
                story_images = loads((story_art / "illustration-sources.json").read_bytes()).get("images", {})
            for filename, image in story_images.items():
                path = story_art / "illustrations" / image["file"]
                app.router.add_get(f"/source-login/story-image/{filename}", serve_file(path))
            for sheet in sorted((SOURCE_LOGIN_ROOT / "avatar-wardrobe").glob("sheet-*.png")):
                app.router.add_get(f"/source-login/avatar-wardrobe/{sheet.name}", serve_file(sheet))
            app.router.add_get("/source-login/assets/panel_gene.png", serve_file(source_panel))
            app.router.add_get("/source-login/fonts/device.woff", serve_file(
                SOURCE_LOGIN_ROOT / "fonts/device.woff", {"Content-Type": "font/woff"},
            ))
            app.router.add_get("/source-login/fonts/quest-caption-mincho.woff", serve_file(
                SOURCE_LOGIN_ROOT / "fonts/quest-caption-mincho.woff", {"Content-Type": "font/woff"},
            ))
            app.router.add_get("/source-login/fonts/dialogue-mincho.woff", serve_file(
                SOURCE_LOGIN_ROOT / "fonts/dialogue-mincho.woff", {"Content-Type": "font/woff"},
            ))
            app.router.add_get("/source-login/fonts/bradley-gratis.ttf", serve_file(
                SOURCE_LOGIN_ROOT / "fonts/bradley-gratis.ttf", {"Content-Type": "font/ttf"},
            ))
            app.router.add_get("/source-login/asset-decoder.wasm", serve_file(
                source_login_wasm, {"Content-Type": "application/wasm"},
            ))
            if FLUID_ROOT.is_dir():
                fluid_root = FLUID_ROOT.resolve()

                async def fluid_file(request):
                    # Looked up per request, so files added while the gateway runs are served too.
                    relative = request.match_info["path"] or "index.html"
                    path = (fluid_root / relative).resolve()
                    if (not path.is_relative_to(fluid_root) or path.suffix not in FLUID_TYPES
                            or not path.is_file()):
                        raise web.HTTPNotFound()
                    return web.FileResponse(path, headers={"Content-Type": FLUID_TYPES[path.suffix],
                                                           "Cache-Control": "no-cache"})

                classic_page, classic_hash, classic_shim = fluid_classic_assets()
                fluid_classic_hashes.append(classic_hash)
                app.router.add_get("/fluid/classic.html", serve_bytes(classic_page, "text/html"))
                app.router.add_get("/fluid/classic/session-shim.js", serve_bytes(classic_shim, "text/javascript"))
                app.router.add_get("/fluid/{path:.*}", fluid_file)

        async def services(_request):
            return web.json_response({"services": [
                {"name": name, "port": port, "ping": ping, "pong": pong}
                for name, port, ping, pong in SERVICES
            ]})

        async def assets_info(_request):
            return web.json_response(asset_urls)

        quests, maps = {}, {}
        with suppress(OSError):
            quests, maps = native_quest_catalog()
        cards = {}
        with suppress(OSError):
            cards = native_action_card_catalog()
        character_hp = {}
        with suppress(OSError):
            character_hp = native_quest_character_card_catalog()
        quest_feats = None
        with suppress(OSError):
            quest_feats = native_quest_feat_catalog()
        quest_passives = None
        with suppress(OSError):
            quest_passives = native_quest_passive_catalog()
        deck_characters = None
        with suppress(OSError):
            deck_characters = native_deck_character_card_catalog()
        avatar_starters = None
        with suppress(OSError):
            avatar_starters = native_avatar_starter_catalog()

        async def quest_catalog(request):
            values = request.query.getall("id", [])
            map_values = request.query.getall("map", [])
            requested = values + map_values
            if not requested or len(values) > MAX_QUEST_IDS or len(map_values) > 1 or any(
                not value.isascii() or not value.isdecimal() or len(value) > 10
                for value in requested
            ):
                raise web.HTTPBadRequest(text="Pass positive quest IDs or one map ID.")
            if any(not 0 < int(value) <= 2**31 - 1 for value in requested):
                raise web.HTTPBadRequest(text="Pass positive quest IDs or one map ID.")
            ids = dict.fromkeys(map(int, values))
            area = maps.get(int(map_values[0])) if map_values else None
            return web.json_response({
                "quests": [quests[quest_id] for quest_id in ids if quest_id in quests],
                "map": area,
            })

        raid_profounds = {}
        with suppress(OSError):
            raid_profounds = native_raid_profound_catalog()

        async def raid_profound_catalog(request):
            values = request.query.getall("id", [])
            if not 1 <= len(values) <= MAX_QUEST_IDS or any(
                not value.isascii() or not value.isdecimal() or len(value) > 10
                or not 0 < int(value) <= 2**31 - 1 for value in values
            ):
                raise web.HTTPBadRequest(text="Pass positive Profound data IDs.")
            ids = dict.fromkeys(map(int, values))
            return web.json_response({"profounds": [raid_profounds[data_id] for data_id in ids if data_id in raid_profounds]})

        async def raid_reward_catalog(request):
            levels = request.query.getall("level", [])
            items = request.query.getall("item", [])
            if len(levels) > 1 or len(items) > MAX_QUEST_IDS or any(
                not value.isascii() or not value.isdecimal() or len(value) > 10 for value in levels
            ) or any(not re.fullmatch(r"[1-4]_\d{1,10}_[0-2]", value) for value in items):
                raise web.HTTPBadRequest(text="Pass one treasure level and TYPE_ID_SLOTTYPE items.")
            try:
                names = {}
                cards = {}
                for value in dict.fromkeys(items):
                    kind, item_id, slot_type = map(int, value.split("_"))
                    name = native_raid_reward_name(kind, item_id, slot_type)
                    if name is not None:
                        names[value] = name
                    # The faces of CharaCardClip, WeaponCardClip and EventCardClip, as the card renderers take them.
                    if kind == 1 and item_id in character_hp and item_id in (deck_characters or {}):
                        definition = deck_characters[item_id]
                        cards[value] = {"id": item_id, "hp": character_hp[item_id],
                                        **{field: definition[field] for field in ("name", "abName", "kind", "level", "slot", "ap", "dp")}}
                    elif kind == 2 and slot_type in (0, 2):
                        card = native_deck_slot_card_catalog(slot_type == 0).get(item_id)
                        if card:
                            cards[value] = {**card, "kind": slot_type}
                bonus = native_raid_treasure_bonus(int(levels[0])) if levels else None
            except OSError:
                raise web.HTTPServiceUnavailable(text="Raid reward data is unavailable.") from None
            return web.json_response({"names": names, "cards": cards, "bonus": bonus})

        async def action_card_catalog(request):
            values = request.query.getall("id", [])
            if not 1 <= len(values) <= MAX_ACTION_CARD_IDS or any(
                not value.isascii() or not value.isdecimal() or len(value) > 10
                or not 0 < int(value) <= 2**31 - 1 for value in values
            ):
                raise web.HTTPBadRequest(text="Pass positive action card IDs.")
            ids = dict.fromkeys(map(int, values))
            return web.json_response({"cards": [cards[card_id] for card_id in ids if card_id in cards]})

        async def quest_character_cards(request):
            query = request.query.getall("ids", [])
            if len(query) != 1:
                raise web.HTTPBadRequest(text="Pass one comma-separated list of character card IDs.")
            values = query[0].split(",", MAX_QUEST_CHARACTER_CARD_IDS)
            if len(values) > MAX_QUEST_CHARACTER_CARD_IDS or any(
                not value.isascii() or not value.isdecimal() or len(value) > 10
                or not 0 < int(value) <= 2**31 - 1 for value in values
            ):
                raise web.HTTPBadRequest(text="Pass up to six positive character card IDs.")
            definitions = deck_characters or {}
            cards = []
            for card_id in dict.fromkeys(map(int, values)):
                if card_id not in character_hp:
                    continue
                card = {"id": card_id, "hp": character_hp[card_id]}
                definition = definitions.get(card_id)
                if definition:
                    for field in ("name", "abName", "kind", "level", "slot", "ap", "dp"):
                        card[field] = definition[field]
                cards.append(card)
            return web.json_response({"cards": cards}, headers={"Cache-Control": "no-store"})

        async def avatar_starter_catalog(_request):
            headers = {"Cache-Control": "no-store"}
            if avatar_starters is None:
                raise web.HTTPServiceUnavailable(text="Avatar starter metadata is unavailable.", headers=headers)
            return web.json_response(avatar_starters, headers=headers)

        async def deck_character_catalog(request):
            headers = {"Cache-Control": "no-store"}
            query = request.query.getall("ids", [])
            event_query = request.query.getall("eventIds", [])
            weapon_query = request.query.getall("weaponIds", [])
            groups = (query, event_query, weapon_query)
            if not any(groups) or any(len(group) > 1 for group in groups):
                raise web.HTTPBadRequest(text="Pass character, event or weapon card IDs.", headers=headers)

            def catalog_ids(group):
                if not group:
                    return ()
                values = group[0].split(",", MAX_DECK_CHARACTER_CARD_IDS)
                if len(values) > MAX_DECK_CHARACTER_CARD_IDS or any(
                    not value.isascii() or not value.isdecimal() or len(value) > 10
                    or not 0 < int(value) <= 2**31 - 1 for value in values
                ):
                    raise web.HTTPBadRequest(text="Pass up to 64 positive IDs per list.", headers=headers)
                return dict.fromkeys(map(int, values))

            ids, event_ids, weapon_ids = map(catalog_ids, groups)
            if ids and deck_characters is None:
                raise web.HTTPServiceUnavailable(text="Deck character metadata is unavailable.", headers=headers)
            result = {"cards": [deck_characters[card_id] for card_id in ids if card_id in deck_characters]}
            for key, requested_ids, weapon in (("events", event_ids, False), ("weapons", weapon_ids, True)):
                if not requested_ids:
                    continue
                try:
                    slot_cards = native_deck_slot_card_catalog(weapon)
                except OSError:
                    raise web.HTTPServiceUnavailable(text="Deck slot card metadata is unavailable.", headers=headers)
                result[key] = [slot_cards[card_id] for card_id in requested_ids if card_id in slot_cards]
            return web.json_response(result, headers=headers)

        async def library_catalog(_request):
            headers = {"Cache-Control": "no-store"}
            try:
                catalog = native_library_catalog()
            except (OSError, ValueError):
                raise web.HTTPServiceUnavailable(text="Library metadata is unavailable.", headers=headers)
            return web.json_response(catalog, headers=headers)

        async def quest_feat_catalog(request):
            headers = {"Cache-Control": "no-store"}
            query = request.query.getall("ids", [])
            if len(query) != 1:
                raise web.HTTPBadRequest(text="Pass one comma-separated list of feat IDs.", headers=headers)
            values = query[0].split(",", MAX_QUEST_FEAT_IDS)
            if len(values) > MAX_QUEST_FEAT_IDS or any(
                not value.isascii() or not value.isdecimal() or len(value) > 10
                or not 0 < int(value) <= 2**31 - 1 for value in values
            ):
                raise web.HTTPBadRequest(text="Pass up to eight positive feat IDs.", headers=headers)
            if quest_feats is None:
                raise web.HTTPServiceUnavailable(text="Quest feat metadata is unavailable.", headers=headers)
            ids = dict.fromkeys(map(int, values))
            return web.json_response({"feats": [quest_feats[feat_id] for feat_id in ids if feat_id in quest_feats]}, headers=headers)

        async def quest_passive_catalog(request):
            headers = {"Cache-Control": "no-store"}
            query = request.query.getall("ids", [])
            if len(query) != 1:
                raise web.HTTPBadRequest(text="Pass one comma-separated list of passive IDs.", headers=headers)
            values = query[0].split(",", MAX_QUEST_PASSIVE_IDS)
            if len(values) > MAX_QUEST_PASSIVE_IDS or any(
                not value.isascii() or not value.isdecimal() or len(value) > 10
                or not 0 < int(value) <= 2**31 - 1 for value in values
            ):
                raise web.HTTPBadRequest(text="Pass up to eight positive passive IDs.", headers=headers)
            if quest_passives is None:
                raise web.HTTPServiceUnavailable(text="Quest passive metadata is unavailable.", headers=headers)
            ids = dict.fromkeys(map(int, values))
            return web.json_response({
                "passives": [quest_passives[passive_id] for passive_id in ids if passive_id in quest_passives],
            }, headers=headers)

        app.router.add_get("/api/services", services)
        app.router.add_get("/api/assets", assets_info)
        app.router.add_get("/api/quest-catalog", quest_catalog)
        app.router.add_get("/api/raid-profound-catalog", raid_profound_catalog)
        app.router.add_get("/api/raid-reward-catalog", raid_reward_catalog)
        app.router.add_get("/api/action-card-catalog", action_card_catalog)
        app.router.add_get("/api/quest-character-cards", quest_character_cards)
        app.router.add_get("/api/quest-feat-catalog", quest_feat_catalog)
        app.router.add_get("/api/quest-passive-catalog", quest_passive_catalog)
        app.router.add_get("/api/avatar-starter-catalog", avatar_starter_catalog)
        app.router.add_get("/api/deck-character-catalog", deck_character_catalog)
        async def deck_character_names(_request):
            headers = {"Cache-Control": "no-store"}
            try:
                names = native_deck_character_filter_names()
            except (OSError, KeyError, TypeError):
                raise web.HTTPServiceUnavailable(text="Character names are unavailable.", headers=headers) from None
            return web.json_response({"names": names}, headers=headers)

        app.router.add_get("/api/deck-character-names", deck_character_names)
        app.router.add_get("/api/library-catalog", library_catalog)
        return app

    index_path = ROOT / "index.html"
    head_tags = []
    if news is not None:
        head_tags.append('<meta name="unlight-title-news" content="1">')
    if tcn_device_font is not None:
        try:
            font_bytes = tcn_device_font.read_bytes()
        except OSError as error:
            raise ValueError(f"--tcn-device-font must point to a readable cwming.ttf: {error}") from error
        if sha256(font_bytes).hexdigest() != TCN_FONT_SHA256:
            raise ValueError("--tcn-device-font must match the pinned historical cwming.ttf SHA-256")
        head_tags.append(f'<meta name="unlight-tcn-device-font" content="{TCN_FONT_URL}">')

        async def device_font(_request):
            return web.Response(body=font_bytes, content_type="font/ttf")

        app.router.add_get(TCN_FONT_URL, device_font)
    if head_tags:
        tags = "".join(f"  {tag}\n" for tag in head_tags)
        index = index_path.read_text(encoding="utf-8").replace("</head>", tags + "</head>", 1)

        async def classic_index(_request):
            return web.Response(text=index, content_type="text/html")

        app.router.add_get("/", classic_index)
    else:
        app.router.add_get("/", serve_file(index_path))
    app.router.add_get("/player.css", serve_file(ROOT / "player.css"))
    player = (serve_bytes(match_channel_player(server_offset, match_channel, raid), "text/javascript") if match_channel or raid
              else serve_file(ROOT / "player.js"))
    app.router.add_get("/player.js", player)
    app.router.add_get("/Unlight.swf", serve_file(client))
    app.router.add_get("/public/{filename:.*}", static_asset)
    app.router.add_static("/ruffle/", ruffle)
    return app


FLUID_CLASSIC_IMPORT_MAP = '{"imports":{"/session.js":"/fluid/classic/session-shim.js"}}'
SESSION_EXPORT = re.compile(r"^export (?:async )?(?:function\*?|const|let|class) ([A-Za-z0-9_$]+)", re.M)


def fluid_classic_assets():
    """The classic (fixed-stage) client as the responsive client frames it for screens it has not redrawn yet.

    The page is source-login/index.html with an import map in front of its modules, so every `/session.js` import
    resolves to a shim that re-exports the framing page's own session module (one session, one SessionError class)
    and a boot module that signs the classic client in with the session the framing page already holds.
    """
    page = (SOURCE_LOGIN_ROOT / "index.html").read_text(encoding="utf-8")
    head = ('<script type="importmap">' + FLUID_CLASSIC_IMPORT_MAP + '</script>\n'
            '    <link rel="stylesheet" href="/fluid/classic/classic-frame.css" />\n'
            '    <script type="module" src="/fluid/classic/classic-boot.js"></script>\n    ')
    marker = '<link rel="stylesheet" href="/source-login/style.css" />'
    if marker not in page:
        raise ValueError("source-login/index.html changed: cannot frame the classic client")
    page = page.replace(marker, head + marker, 1)
    digest = base64.b64encode(sha256(FLUID_CLASSIC_IMPORT_MAP.encode()).digest()).decode()
    names = SESSION_EXPORT.findall((NATIVE_ROOT / "session.js").read_text(encoding="utf-8"))
    own = {"startSession", "registerAccount"}
    shared = [name for name in names if name not in own]
    shim = (
        "// Generated by serve.py: the framing page's session module, re-exported for the classic client.\n"
        "import { classicStartSession, classicRegisterAccount } from '/fluid/classic/classic-session.js';\n"
        "const shared = window.parent.fluidSessionModule;\n"
        "if (!shared) throw new Error('The classic client must be framed by /fluid/.');\n"
        f"export const {{ {', '.join(shared)} }} = shared;\n"
        "export const startSession = classicStartSession;\n"
        "export const registerAccount = classicRegisterAccount;\n"
    )
    return page.encode(), digest, shim.encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--client", type=Path, help="Compiled Unlight SWF")
    parser.add_argument("--assets", type=Path, help="Original assets' public directory")
    parser.add_argument("--ruffle", type=Path, help="Extracted Ruffle Web release")
    parser.add_argument("--news", type=Path, help="An existing original-client news.xml feed")
    parser.add_argument("--client-config", type=Path, help="An original-client config.xml override")
    parser.add_argument("--tcn-device-font", type=Path, help="Use the pinned historical cwming.ttf for Ruffle device text")
    parser.add_argument("--source-login-wasm", type=Path, help="Serve the opt-in source login page with this WASM decoder")
    parser.add_argument("--port", type=int, default=4330, help="HTTP port")
    parser.add_argument("--server-offset", type=int, default=0, help="Offset of legacy TCP ports")
    parser.add_argument("--preview-origin", type=https_origin, help="URL of an authenticated HTTP preview")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--direct-sockets", action="store_true", help="Use TCP ports for Ruffle Desktop")
    modes.add_argument("--native", action="store_true", help="Serve loopback native diagnostics")
    parser.add_argument("--match-channel", action="store_true", help="Proxy the isolated Match channel over loopback WebSockets")
    parser.add_argument("--raid", action="store_true", help="Proxy the four Raid services over loopback WebSockets")
    parser.add_argument("--allow-origin", type=page_origin, action="append", default=[],
                        help="Also accept WebSockets from this page origin (repeatable)")
    parser.add_argument("--gateway-only", action="store_true",
                        help="Serve only the WebSocket relay, for pages built by build_static.py")
    parser.add_argument("--host", help="Listen address (default 127.0.0.1)")
    parser.add_argument("--backend-host", default=HOST, help="Host of the backend's TCP services (gateway only)")
    args = parser.parse_args()
    if args.gateway_only:
        if (args.client or args.ruffle or args.native or args.direct_sockets or args.preview_origin
                or args.source_login_wasm or args.news or args.tcn_device_font or args.client_config or args.assets):
            parser.error("--gateway-only serves the relay alone")
        if not args.allow_origin:
            parser.error("--gateway-only needs --allow-origin for the page that connects")
        if not 0 < args.port <= 65535:
            parser.error("ports must be between 1 and 65535")
        try:
            ports = gateway_relay_ports(args.server_offset, args.match_channel, args.raid)
        except ValueError as error:
            parser.error(str(error))
        app = create_gateway_app(ports, set(args.allow_origin), args.server_offset, args.backend_host)
        web.run_app(app, host=args.host or HOST, port=args.port)
        return
    if args.backend_host != HOST:
        parser.error("--backend-host is for --gateway-only")
    if args.preview_origin and args.direct_sockets:
        parser.error("--direct-sockets is for a loopback Ruffle Desktop session")
    if args.match_channel and (args.preview_origin or args.direct_sockets):
        parser.error("--match-channel requires a loopback WebSocket gateway")
    if not 0 < args.port <= 65535 or any(not 0 < port + args.server_offset <= 65535 for port in PORTS):
        parser.error("ports must be between 1 and 65535")
    if args.source_login_wasm is not None and not args.native:
        parser.error("--source-login-wasm requires --native")
    if args.native:
        if args.client or args.ruffle or args.preview_origin:
            parser.error("--native cannot use --client, --ruffle, or --preview-origin")
        try:
            app = create_app(
                None, args.assets, None, args.port, args.server_offset,
                native=True, news=args.news, tcn_device_font=args.tcn_device_font,
                source_login_wasm=args.source_login_wasm, match_channel=args.match_channel, raid=args.raid,
                config_file=args.client_config, allowed_origins=args.allow_origin,
            )
        except ValueError as error:
            parser.error(str(error))
    else:
        if not all((args.client, args.assets, args.ruffle)):
            parser.error("--client, --assets, and --ruffle are required in Ruffle mode")
        if not args.client.is_file():
            parser.error("--client must point to a compiled SWF")
        with args.client.open("rb") as file:
            if file.read(3) not in (b"FWS", b"CWS", b"ZWS"):
                parser.error("--client must point to a compiled SWF")
        if not (args.assets / "sound/bgm/ulbgm01.mp3").is_file():
            parser.error("--assets must point to the original public assets")
        if not (args.ruffle / "ruffle.js").is_file():
            parser.error("--ruffle must point to an extracted Ruffle Web release")
        try:
            app = create_app(
                args.client.resolve(), args.assets.resolve(), args.ruffle.resolve(),
                args.port, args.server_offset, args.preview_origin, args.direct_sockets,
                news=args.news, tcn_device_font=args.tcn_device_font, match_channel=args.match_channel, raid=args.raid,
                config_file=args.client_config, allowed_origins=args.allow_origin,
            )
        except ValueError as error:
            parser.error(str(error))
    web.run_app(app, host=args.host or ("0.0.0.0" if args.preview_origin else HOST), port=args.port)


if __name__ == "__main__":
    main()
