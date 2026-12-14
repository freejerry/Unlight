#!/usr/bin/env python3
"""Check that the ja/en language switch covers the whole port, by program rather than by screenshots.

Four inventories are compared against source-login/i18n/{ja,en}.json and {ja,en}-art.json:

  1. Port text: every Han string literal in source-login/*.js, the shared modules at the repository root and
     source-login/index.html must be a table string, match a table pattern, or be listed in PORT_ALLOW below.
  2. Flash text: every Han string of a CONFIG::LOCALE_TCN declaration that the port also contains must be in the table.
  3. Master data: every Han cell of app/server/data/csv/tcn (what the backend imports and sends) must be in the table,
     apart from the columns in DATA_SKIP that no screen shows.
  4. Art: every `*_ch.swf` of the asset mirror must be read by a pipeline that has a localized rerun (an extractor in
     LOCALIZED_EXTRACTORS, a tutorial localizer, the bitmap localizer or the runtime SWF map), or be one the port does
     not use (SWF_UNUSED, with the reason). With --ffdec, every bitmap that an art folder copied from a `_ch` movie
     (sources.json / index.json provenance) is decoded from both builds: one that differs must be mapped. Also with
     --ffdec: every image, button state and sprite frame of each `_ch` interface movie is exported from both builds;
     an art file of the port that is pixel-for-pixel one of the TCN images the localized build changed, and that is
     not mapped, is reported (this finds copied layers that carry no provenance record, such as hover buttons).

Optional --misses FILE... adds strings a browser session collected with ?i18n-debug (window.__i18nMisses).
Exit status 1 when anything is uncovered.

    python3 -B tools/legacy-web/i18n/check_coverage.py --assets <Unlight-Images mirror> [--ffdec ffdec.jar]
"""
import argparse
import csv
import glob
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
PORT = ROOT / "source-login"
HAN = re.compile(r"[㐀-鿿]")
KANA = re.compile(r"[぀-ヿ]")
LITERAL = re.compile(r"'(?:[^'\\\n]|\\.)*'|\"(?:[^\"\\\n]|\\.)*\"|`(?:[^`\\]|\\.)*`")
csv.field_size_limit(1 << 30)

# Han literals that are not interface text for the table, each with the reason.
PORT_ALLOW = {
    "繁體中文": "language gate: each language names itself",
    "日本語": "language gate: each language names itself",
    "日一二三四五六": "lobby-record weekday letters; ja/en have their own (WEEKDAYS)",
    "[参加人数:": "match chat: TCN font quirk, skipped outside zh",
    "参": "match chat: TCN font quirk, skipped outside zh",
    "加人": "match chat: TCN font quirk, skipped outside zh",
    "数": "match chat: TCN font quirk, skipped outside zh",
    "無1+": "battle-card condition code, read by the chip renderer, not shown as text",
}
PORT_ALLOW_FILES = {
    # FEAT_TEXT holds one dictionary per language (zh/ja/en); the ja entries are Japanese kanji without kana.
    "battle-card.js": {"剣", "銃", "攻撃力", "防御力"},
    "quest-battle-entry.js": {"剣", "銃"},  # CONDITION_WORDS, one dictionary per language
    "lobby-record.js": {"日月火水木金土"},  # WEEKDAYS.ja
}
# Runtime text that is not the port's: news the server sends as written, the <noscript> notice no running page shows,
# names the local test database made up (channels, seeded quests), and Japanese feat-condition words (移1以上).
RUNTIME_ALLOW = re.compile(r"^([剣銃移特防無近遠0-9,以上下]+|\d+/\d+日 .*|<p>請啟用 JavaScript 以登入。</p>|測試自由頻道|隔離頻道驗收|任務[甲乙丙丁零一二三四五六七八九]+)$")
# Master-data columns no screen shows (checked in the port: only the darkroom title RareCardLot is used).
DATA_SKIP = {("RareCardLots", "description")}

# Extractors rerun on the localized mirrors (tools/legacy-web/i18n/README.md, build_art_manifest.py).
LOCALIZED_EXTRACTORS = {
    "extract_lobby_darkroom_art.py", "extract_lobby_deck_art.py", "extract_lobby_deck_combine_art.py",
    "extract_lobby_main_item_art.py", "extract_lobby_record_art.py", "extract_lobby_sale_art.py",
    "extract_match_art.py", "extract_quest_result_art.py", "extract_quest_bonus_item_art.py", "extract_raid_art.py",
    "extract_regist_art.py", "extract_lobby_tutorial_art.py", "extract_lobby_deck_growth_art.py",
    "extract_lobby_friend_art.py", "extract_lobby_library_art.py", "extract_lobby_shop_art.py",
    "extract_lobby_ranking_art.py", "extract_quest_bonus_art.py", "extract_quest_detail_art.py",
    "extract_lobby_achievement_art.py", "extract_item_inventory_art.py", "extract_lobby_item_art.py",
    "extract_lobby_deck_weapon_art.py",
}
# Localizers that read the `_ch` movie and its `_jp` / `_en` build themselves.
LOCALIZERS = {"localize_tutorial_frames.py", "localize_tutorial_holds.py", "localize_bitmaps.py",
              "localize_entrances.py", "build_art_manifest.py"}
SWF_UNUSED = {
    "data/image/quest/map_vote_ch.swf": "WorldMapImage character-vote buttons; the port has no vote map",
    "data/image/compo/compo_sale_ch.swf": "RequirementsView BitSaleButtonImage; not ported",
    "data/image/lobby/entrance_info_ch.swf": "EventInfoPanel; not ported",
    "data/image/quest/map_e01_ch.swf": "WorldMapImage embeds only map_e00 (tutorial) and map_e07",
    "data/image/quest/map_e02_ch.swf": "WorldMapImage embeds only map_e00 (tutorial) and map_e07",
    "data/image/quest/map_e03_ch.swf": "WorldMapImage embeds only map_e00 (tutorial) and map_e07",
    "data/image/quest/map_e04_ch.swf": "WorldMapImage embeds only map_e00 (tutorial) and map_e07",
    "data/image/quest/map_e05_ch.swf": "WorldMapImage embeds only map_e00 (tutorial) and map_e07",
    "data/image/quest/map_e06_ch.swf": "WorldMapImage embeds only map_e00 (tutorial) and map_e07",
    "data/image/quest/map_e07_ch.swf": "event world map (EVENT_MAP_CLASS_SET); the port has no event map",
    "data/image/match/roomout_ch.swf": "RoomJoinButton.OUT is never constructed by the client",
    "public/image/tutorial/tut_game_ch.swf": "no client class loads it",
    "public/image/tutorial/tut_prebattle_ch.swf": "no client class loads it",
    "public/image/tutorial/tut_prechg_ch.swf": "no client class loads it",
    "public/image/tutorial/tut_skill_ch.swf": "no client class loads it",
    "public/image/tutorial/tutorial_start_ch.swf": "no client class loads it",
}


def load_tables():
    tables = {}
    for lang in ("ja", "en"):
        data = json.loads((PORT / "i18n" / f"{lang}.json").read_text(encoding="utf-8"))
        patterns = []
        for source, _ in data["patterns"]:
            parts = re.split(r"(\{\d+\})", source)
            patterns.append(re.compile("^" + "".join("([\\s\\S]*?)" if re.fullmatch(r"\{\d+\}", p) else re.escape(p)
                                                   for p in parts) + "$"))
        tables[lang] = (data["strings"], patterns, {source for source, _ in data["patterns"]})
    return tables


def covered(tables, text):
    """Languages whose table cannot translate text."""
    text = text.strip()
    return [lang for lang, (strings, patterns, _) in tables.items()
            if text not in strings and not any(p.match(text) for p in patterns)]


def port_sources():
    files = sorted(PORT.glob("*.js")) + sorted(ROOT.glob("*.js")) + [PORT / "index.html"]
    return [f for f in files if f.name not in ("i18n-sw.js",)]


def check_port(tables):
    gaps = {}
    for path in port_sources():
        allowed = PORT_ALLOW_FILES.get(path.name, set())
        for line in path.read_text(encoding="utf-8").split("\n"):
            stripped = line.strip()
            if stripped.startswith(("//", "*", "/*")):
                continue
            code = re.sub(r"\s//.*$", "", line)
            found = [match.group(0) for match in LITERAL.finditer(code)]
            # Literals inside a template's ${...} (`${up ? '正向' : '反向'}`) are texts of their own.
            found += [inner.group(0) for raw in found if raw[0] == "`"
                      for expression in re.findall(r"\$\{([^}]*)\}", raw) for inner in LITERAL.finditer(expression)]
            for raw in found:
                text = raw[1:-1].replace("\\n", "\n")
                if not HAN.search(text) or KANA.search(text) or text in PORT_ALLOW or text in allowed:
                    continue
                if raw[0] == "`":
                    slots = iter(range(99))
                    text = re.sub(r"\$\{[^}]*\}", lambda _: "{%d}" % next(slots), text)
                    if all(text in tables[lang][2] for lang in tables):
                        continue
                    if not HAN.search(re.sub(r"\{\d+\}", "", text)):
                        continue
                lines = [part for part in text.split("\n") if HAN.search(part)]
                missing = covered(tables, text)
                if missing and len(lines) > 1 and not any(covered(tables, part) for part in lines):
                    missing = []
                if missing:
                    gaps.setdefault(text, set()).add(path.name)
    return gaps


def check_flash(tables, port_text):
    sys.path.insert(0, str(ROOT / "tools/legacy-web"))
    import build_i18n
    gaps = set()
    for zh, _, _ in build_i18n.flash_pairs():
        zh = zh.strip()
        # Short fragments ('要向') are parts of templates the port literal check already covers whole.
        if len(HAN.findall(zh)) >= 5 and (zh if len(zh) < 40 else zh[:40]) in port_text and covered(tables, zh):
            gaps.add(zh)
    return gaps


def check_data(tables):
    gaps = {}
    for path in sorted((ROOT / "app/server/data/csv/tcn").glob("*.csv")):
        with path.open(encoding="utf-8", newline="") as handle:
            for row in csv.DictReader(handle):
                for column, value in row.items():
                    if not value or (path.stem, column) in DATA_SKIP or not HAN.search(value) or KANA.search(value):
                        continue
                    if covered(tables, value):
                        gaps.setdefault(f"{path.stem}.{column}", []).append(value.strip())
    return gaps


def check_swfs(assets):
    names = subprocess.check_output(["git", "-C", str(assets), "ls-tree", "-r", "--name-only", "HEAD"],
                                    text=True).split("\n")
    readers = {}
    texts = {path: path.read_text(encoding="utf-8", errors="ignore")
             for path in list((ROOT / "tools/legacy-web").glob("*.py")) + list((ROOT / "tools/legacy-web/i18n").glob("*.py"))
             + list(PORT.glob("*.js")) + [p for p in PORT.glob("*-art/*.json")]}
    gaps = []
    for name in (n for n in names if n.endswith("_ch.swf")):
        stem = Path(name).name.removesuffix(".swf")
        users = {p for p, text in texts.items() if stem in text}
        handled = any(p.name in LOCALIZED_EXTRACTORS or p.name in LOCALIZERS or p.suffix == ".json"
                      or p.name == "quest-story.js" for p in users)
        if name.startswith("public/image/quest_story/") or (name.startswith("public/image/cutin")):
            handled = True  # story movies: bake_swf_art.mjs --lang + build_art_manifest.runtime_movies; cut-ins carry no text
        if not handled and name not in SWF_UNUSED:
            gaps.append((name, sorted(p.name for p in users)))
        readers[name] = users
    return gaps


def check_bitmaps(assets, ffdec, scratch):
    sys.path.insert(0, str(ROOT / "tools/legacy-web/i18n"))
    import localize_bitmaps as lb
    gaps = []
    for lang in ("ja", "en"):
        mapped = json.loads((PORT / "i18n" / f"{lang}-art.json").read_text())["files"]
        for folder in sorted(p for p in PORT.iterdir() if p.is_dir() and p.name.endswith("-art")):
            records = []
            for index in list(folder.glob("sources.json")) + list(folder.glob("index.json")):
                lb.layers(json.loads(index.read_text(encoding="utf-8")), records)
            by_movie = {}
            for file, source, bitmap in records:
                by_movie.setdefault(source, {})[file] = bitmap
            for source, files in sorted(by_movie.items()):
                chinese = assets / source
                localized = lb.localized_movie(chinese, lang) if chinese.is_file() else None
                if localized is None:
                    continue
                ids = set(files.values())
                ours = lb.decode(ffdec, chinese, ids, scratch)
                theirs = lb.decode(ffdec, localized, ids, scratch)
                for file, bitmap in files.items():
                    url = f"/source-login/{folder.name}/{file}"
                    if url in mapped or bitmap not in ours or bitmap not in theirs or not (folder / file).is_file():
                        continue
                    if lb.differs(lb.pixels(ours[bitmap]), lb.pixels(theirs[bitmap])) > lb.SAME:
                        gaps.append((lang, url, source, bitmap))
    return gaps


def signature(path):
    """Size and coarse premultiplied pixels: equal for the same art exported twice, different for other text."""
    from PIL import Image
    import numpy as np
    pixels = np.asarray(Image.open(path).convert("RGBA")).astype(np.int32)
    if pixels[..., 3].max() == 0 or pixels.shape[0] * pixels.shape[1] < 64:
        return None
    premultiplied = pixels[..., :3] * pixels[..., 3:] // 255
    return pixels.shape[:2], (np.concatenate([premultiplied, pixels[..., 3:]], axis=2) // 16).astype(np.uint8).tobytes()


# Art the localized build redrew without any text of the language (checked by eye once; same words in every build).
COPIED_ALLOW = {
    "/source-login/quest-art/quest-search-ok-up.png": "OK button; the English build draws a smaller OK",
    "/source-login/quest-art/quest-search-ok-over.png": "OK button; the English build draws a smaller OK",
    "/source-login/quest-result-art/quest-clear.png": "QUEST CLEAR! / Congratulations! in every build",
}


def changed_tcn_images(assets, ffdec, scratch):
    """Signature -> movie, for every exported TCN image that its localized build no longer has."""
    changed = {}
    for chinese in sorted(assets.glob("data/image/**/*_ch.swf")):
        stem = chinese.name.removesuffix("_ch.swf")
        signatures = {}
        for suffix in ("ch", "jp", "en"):
            movie = chinese.with_name(f"{stem}_{suffix}.swf")
            if not movie.is_file():
                continue
            folder = scratch / "exports" / chinese.parent.name / f"{stem}_{suffix}"
            if not (folder / ".done").exists():
                folder.mkdir(parents=True, exist_ok=True)
                subprocess.run(["java", "-Djava.awt.headless=true", "-jar", str(ffdec), "-format",
                                "sprite:png,button:png,image:png_gif_jpeg", "-export", "sprite,button,image",
                                str(folder), str(movie)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                (folder / ".done").write_text("")
            signatures[suffix] = {sig for path in folder.rglob("*.png") if (sig := signature(path))}
        for suffix in ("jp", "en"):
            for sig in signatures["ch"] - signatures.get(suffix, signatures["ch"]):
                changed.setdefault(sig, set()).add(f"{chinese.relative_to(assets)} ({suffix})")
    return changed


def localized_twin(assets, scratch, movie, suffix, path):
    """The localized build's export at the same place as the TCN export equal to path, if it has the same size."""
    from PIL import Image
    chinese = assets / movie
    stem = chinese.name.removesuffix("_ch.swf")
    base = scratch / "exports" / chinese.parent.name
    sig = signature(path)
    for export in (base / f"{stem}_ch").rglob("*.png"):
        if signature(export) == sig:
            twin = base / f"{stem}_{suffix}" / export.relative_to(base / f"{stem}_ch")
            if twin.is_file() and Image.open(twin).size == Image.open(path).size:
                return twin
    return None


def check_copied_art(assets, ffdec, scratch, fix=False):
    from PIL import Image
    changed = changed_tcn_images(assets, ffdec, scratch)
    maps = {lang: json.loads((PORT / "i18n" / f"{lang}-art.json").read_text())["files"] for lang in ("ja", "en")}
    gaps = []
    for path in sorted(PORT.glob("*-art/**/*.png")):
        url = "/" + path.relative_to(ROOT).as_posix()
        sig = signature(path)
        movies = changed.get(sig) if sig else None
        if not movies:
            continue
        for lang, suffix in (("ja", "jp"), ("en", "en")):
            # English falls back to the Japanese build only for movies that have no English build.
            relevant = [m for m in movies if m.endswith(f"({suffix})") or (suffix == "en" and m.endswith("(jp)")
                        and not (assets / m.split(" ")[0].replace("_ch.swf", "_en.swf")).is_file())]
            if relevant and url not in maps[lang] and url not in COPIED_ALLOW:
                movie, build = sorted(relevant)[0].split(" ")
                twin = localized_twin(assets, scratch, movie, build.strip("()"), path) if fix else None
                if twin is None:
                    gaps.append(f"{lang} {url} = TCN art of {sorted(relevant)[0]}")
                    continue
                folder = path.parent.relative_to(PORT).as_posix().replace("/", "-")
                target = PORT / "i18n" / lang / f"{folder}-copies" / path.name
                target.parent.mkdir(parents=True, exist_ok=True)
                Image.open(twin).convert("RGBA").save(target, optimize=True)
                maps[lang][url] = "/" + target.relative_to(ROOT).as_posix()
                print(f"    fixed: {lang} {url} <- {twin}")
    if fix:
        for lang, files in maps.items():
            (PORT / "i18n" / f"{lang}-art.json").write_text(
                json.dumps({"lang": lang, "files": dict(sorted(files.items()))}, indent=0) + "\n")
    return gaps


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--assets", type=Path, required=True, help="Unlight-Images mirror (git checkout)")
    parser.add_argument("--ffdec", type=Path, help="FFDec jar: also compare every copied _ch bitmap")
    parser.add_argument("--scratch", type=Path, default=Path("/tmp/i18n-coverage"))
    parser.add_argument("--fix", action="store_true", help="with --ffdec: map copied TCN art to its localized twin")
    parser.add_argument("--misses", nargs="*", type=Path, default=[], help="__i18nMisses JSON files")
    args = parser.parse_args()
    tables = load_tables()
    failed = False

    def report(title, items):
        nonlocal failed
        print(f"{title}: {len(items)}")
        for item in items:
            print("   ", item)
        failed |= bool(items)

    port = check_port(tables)
    report("port literals without a translation", [f"{text!r} ({', '.join(sorted(files))})" for text, files in sorted(port.items())])
    port_text = "".join(p.read_text(encoding="utf-8") for p in port_sources()).replace("\\n", "\n")
    report("Flash TCN text used by the port without a translation", sorted(map(repr, check_flash(tables, port_text))))
    data = check_data(tables)
    report("master-data cells without a translation",
           [f"{column}: {len(values)} e.g. {values[0]!r}" for column, values in sorted(data.items())])
    report("_ch movies with no localized pipeline", [f"{name} (read by {', '.join(users) or 'nothing found'})"
                                                     for name, users in check_swfs(args.assets)])
    if args.ffdec:
        report("copied _ch bitmaps that differ in the localized build but are not mapped",
               [f"{lang} {url} <- {source}#{bitmap}" for lang, url, source, bitmap in
                check_bitmaps(args.assets, args.ffdec, args.scratch)])
    if args.ffdec:
        report("TCN art copied into the port without its localized version", check_copied_art(args.assets, args.ffdec, args.scratch, args.fix))
    if args.misses:
        outputs = {text for strings, _, _ in tables.values() for text in strings.values()}
        seen = set()
        for path in args.misses:
            for text in json.loads(path.read_text(encoding="utf-8")):
                body = text.split(": ", 1)[1] if text.startswith("@") else text
                if (covered(tables, body) and not KANA.search(body) and body not in outputs
                        and not RUNTIME_ALLOW.match(body)):
                    seen.add(text)
        report("runtime text the page could not translate", sorted(seen))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
