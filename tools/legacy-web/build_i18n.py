#!/usr/bin/env python3
"""Build source-login/i18n/{ja,en}.json: Traditional Chinese interface and master-data text -> Japanese / English.

Sources, in priority order:
  1. tools/legacy-web/i18n/manual_*.tsv - translations for text the Flash client never had (accessibility labels,
     strings the port composes differently). One row per text: zh<TAB>ja<TAB>en, "\\n" for a line break; a zh text
     with {0}-style slots is a pattern. An empty en cell falls back to ja.
  2. The original Flash client: every CONFIG::LOCALE_TCN declaration paired with the CONFIG::LOCALE_JP / LOCALE_EN
     declaration of the same name in the same file (app/client/src, app/client/lib).
  3. Master data: app/server/data/csv/{tcn,ja,en}/ rows joined by key; the ja tables also carry *_tcn / *_en columns.

English text the original never translated falls back to Japanese (the user's rule: missing text shows Japanese).
Placeholders: AS templates use __NAME__-style slots; they become {0}, {1}... patterns in the output.
"""
import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CLIENT = ROOT / "app/client"
CSV = ROOT / "app/server/data/csv"
OUT = ROOT / "source-login/i18n"
CJK = re.compile(r"[぀-ヿ㐀-鿿＀-￯]")
STRING = re.compile(r'"((?:[^"\\]|\\.)*)"')
SLOT = re.compile(r"__[A-Z0-9_]+__")
csv.field_size_limit(1 << 30)


def unescape(text):
    try:
        return json.loads(f'"{text}"')
    except ValueError:
        return text


def strip_comments(body):
    """Drops // and /* */ comments outside string literals: commented-out alternatives would shift the positions."""
    out, index, length = [], 0, len(body)
    while index < length:
        char = body[index]
        if char == '"':
            match = STRING.match(body, index)
            end = match.end() if match else length
            out.append(body[index:end])
            index = end
        elif body.startswith("//", index):
            index = body.find("\n", index)
            index = length if index < 0 else index
        elif body.startswith("/*", index):
            index = body.find("*/", index + 2)
            index = length if index < 0 else index + 2
        else:
            out.append(char)
            index += 1
    return "".join(out)


def flash_pairs():
    """(zh, ja, en) triples from the client's locale constants."""
    declarations = {}
    for path in sorted(p for p in CLIENT.rglob("*") if p.suffix in (".as", ".mxml")):
        lines = path.read_text(encoding="utf-8", errors="replace").split("\n")
        index = 0
        while index < len(lines):
            marker = re.match(r"\s*CONFIG::LOCALE_([A-Z]+)\s*$", lines[index])
            if not marker:
                index += 1
                continue
            body = ""
            end = index + 1
            while end < len(lines):
                body += lines[end] + "\n"
                if re.search(r";\s*(//.*|/\*.*?\*/\s*)?$", lines[end]) or lines[end].strip().endswith("}"):
                    break
                end += 1
            name = re.search(r"(?:const|var|function)\s+([A-Za-z_0-9]+)", body)
            if name:
                declarations.setdefault((path, name.group(1)), {})[marker.group(1)] = [
                    unescape(s) for s in STRING.findall(strip_comments(body))]
            index = end + 1
    for locales in declarations.values():
        zh = locales.get("TCN")
        if not zh:
            continue
        for position, text in enumerate(zh):
            if not CJK.search(text):
                continue
            ja = locales.get("JP")
            en = locales.get("EN")
            yield (text,
                   ja[position] if ja and len(ja) == len(zh) else None,
                   en[position] if en and len(en) == len(zh) else None)


def read_table(path):
    if not path.exists():
        return None
    with path.open(encoding="utf-8", errors="replace", newline="") as handle:
        return list(csv.DictReader(handle))


def row_key(row, columns):
    if "id" in row and row["id"]:
        return row["id"]
    return tuple(row.get(c) for c in columns)


def data_pairs():
    tables = sorted({p.stem for p in CSV.glob("*/*.csv")})
    for table in tables:
        ja = read_table(CSV / "ja" / f"{table}.csv")
        if ja is None:
            continue
        tcn = read_table(CSV / "tcn" / f"{table}.csv")
        en = read_table(CSV / "en" / f"{table}.csv")
        base_columns = [c for c in ja[0] if c and not re.search(r"_(en|fr|kr|scn|tcn|ina|thai)$", c)] if ja else []
        key_columns = [c for c in base_columns if not any(CJK.search(r.get(c) or "") for r in ja[:200])
                       and not c.endswith("_at")][:4]
        ja_rows = {row_key(r, key_columns): r for r in ja}
        tcn_rows = {row_key(r, key_columns): r for r in tcn} if tcn else None
        en_rows = {row_key(r, key_columns): r for r in en} if en else None
        # A key column left empty in one language's table (CharaCardStories.book_type in tcn) still joins the row.
        loose = {}
        for rows in (tcn, en):
            for r in rows or ():
                for blank, column in enumerate(key_columns):
                    if not (r.get(column) or "").strip():
                        loose.setdefault((id(rows), blank, row_key(r, key_columns[:blank] + key_columns[blank + 1:])), r)

        def joined(rows, index, key, row):
            found = index.get(key)
            if found is None:
                for blank in range(len(key_columns)):
                    found = loose.get((id(rows), blank, row_key(row, key_columns[:blank] + key_columns[blank + 1:])))
                    if found is not None:
                        break
            return found or {}

        for key, row in ja_rows.items():
            for column in base_columns:
                ja_text = row.get(column) or ""
                if tcn_rows is not None:
                    zh_text = joined(tcn, tcn_rows, key, row).get(column) or ""
                else:
                    zh_text = row.get(f"{column}_tcn") or ""
                if not zh_text or not CJK.search(zh_text) or not CJK.search(ja_text + zh_text):
                    continue
                if en_rows is not None:
                    en_text = joined(en, en_rows, key, row).get(column) or ""
                else:
                    en_text = row.get(f"{column}_en") or ""
                # Feat captions keep the Japanese phase word in their machine-read "[攻撃:...]" head.
                if CJK.search(re.sub(r"^\[[^\]]*\]", "", en_text)):
                    en_text = ""
                yield zh_text, ja_text or None, en_text or None


def slots_to_pattern(zh, target):
    names = []
    def number(match):
        if match.group(0) not in names:
            names.append(match.group(0))
        return "{%d}" % names.index(match.group(0))
    source = SLOT.sub(number, zh)
    if len(names) == 0:
        return None
    translated = SLOT.sub(lambda m: "{%d}" % names.index(m.group(0)) if m.group(0) in names else m.group(0), target)
    literal = SLOT.sub("", zh)
    if len(CJK.findall(literal)) < 2:
        return None
    return source, translated


def read_manual():
    manual = {"strings": {}, "patterns": {}}
    for path in sorted((ROOT / "tools/legacy-web/i18n").glob("manual_*.tsv")):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip() or line.startswith("#"):
                continue
            cells = [cell.replace("\\n", "\n") for cell in line.split("\t")]
            if len(cells) not in (2, 3):
                raise SystemExit(f"{path.name}:{number}: expected zh, ja and en cells")
            zh, ja, en = (cells + [""])[:3]
            kind = "patterns" if re.search(r"\{\d+\}", zh) else "strings"
            manual[kind][zh] = {"ja": ja, "en": en or ja}
    return manual


def main():
    manual = read_manual()
    tables = {"ja": {}, "en": {}}
    patterns = {"ja": {}, "en": {}}
    conflicts = 0
    latin = {}
    borrowed = set()  # English entries that hold Japanese for want of English; a later real English text replaces them
    sources = [("manual", ((zh, v.get("ja"), v.get("en")) for zh, v in manual.get("strings", {}).items())),
               ("flash", flash_pairs()), ("data", data_pairs())]
    for origin, pairs in sources:
        for zh, ja, en in pairs:
            zh, ja, en = (value.strip() if isinstance(value, str) else value for value in (zh, ja, en))
            if not zh or (not ja and not en):
                continue
            # Some locale declarations are mispaired in the original (a JP constant holding English, an EN constant
            # holding Chinese); a Japanese text without Japanese script or an English text with Han is not used.
            if ja and not re.search(r"[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]", ja):
                latin.setdefault(zh, ja)  # used only when no source has Japanese script for this text
                ja = None
            if en and re.search(r"[\u3400-\u9fff]", en) and origin != "manual":
                en = None
            ja = ja or None
            en_final = en or ja
            for lang, text in (("ja", ja), ("en", en_final)):
                if not text:
                    continue
                pattern = slots_to_pattern(zh, text) if origin != "data" else None
                if pattern:
                    patterns[lang].setdefault(pattern[0], pattern[1])
                if zh in tables[lang] and not (lang == "en" and en and zh in borrowed):
                    if tables[lang][zh] != text and origin != "data":
                        conflicts += 1
                    continue
                tables[lang][zh] = text
                if lang == "en":
                    (borrowed.discard if en else borrowed.add)(zh)
    for zh, text in latin.items():
        tables["ja"].setdefault(zh, text)
        tables["en"].setdefault(zh, text)
    # Multi-line strings often reach the DOM one line per text node (split by <br>); map line to line when the line
    # counts agree and the line has no translation of its own.
    for lang in ("ja", "en"):
        for zh, text in list(tables[lang].items()):
            zh_lines, lines = zh.split("\n"), text.split("\n")
            if len(zh_lines) > 1 and len(zh_lines) == len(lines):
                for zh_line, line in zip(zh_lines, lines):
                    zh_line, line = zh_line.strip(), line.strip()
                    if zh_line and line and CJK.search(zh_line) and zh_line not in tables[lang]:
                        tables[lang][zh_line] = line
    for source, target in manual.get("patterns", {}).items():
        for lang in ("ja", "en"):
            text = target.get(lang) or target.get("ja")
            if text:
                patterns[lang][source] = text
    for lang in ("ja", "en"):
        ordered = sorted(patterns[lang].items(), key=lambda item: -len(re.sub(r"\{\d+\}", "", item[0])))
        document = {"strings": tables[lang], "patterns": ordered}
        (OUT / f"{lang}.json").write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n",
                                           encoding="utf-8")
        print(f"{lang}: {len(tables[lang])} strings, {len(ordered)} patterns")
    print(f"{conflicts} interface strings with differing translations (first kept)")


if __name__ == "__main__":
    sys.exit(main())
