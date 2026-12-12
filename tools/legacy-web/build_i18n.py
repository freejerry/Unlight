#!/usr/bin/env python3
"""Build source-login/i18n/{ja,en}.json: Traditional Chinese interface and master-data text -> Japanese / English.

Sources, in priority order:
  1. source-login/i18n/manual.json  - translations for text the Flash client never had (accessibility labels,
     strings the port composes differently). {"zh": {"ja": "...", "en": "..."}}; "patterns" for templates.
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
                if re.search(r";\s*(//.*)?$", lines[end]) or lines[end].strip().endswith("}"):
                    break
                end += 1
            name = re.search(r"(?:const|var|function)\s+([A-Za-z_0-9]+)", body)
            if name:
                declarations.setdefault((path, name.group(1)), {})[marker.group(1)] = [
                    unescape(s) for s in STRING.findall(body)]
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
        for key, row in ja_rows.items():
            for column in base_columns:
                ja_text = row.get(column) or ""
                if tcn_rows is not None:
                    zh_text = (tcn_rows.get(key) or {}).get(column) or ""
                else:
                    zh_text = row.get(f"{column}_tcn") or ""
                if not zh_text or not CJK.search(zh_text) or not CJK.search(ja_text + zh_text):
                    continue
                if en_rows is not None:
                    en_text = (en_rows.get(key) or {}).get(column) or ""
                else:
                    en_text = row.get(f"{column}_en") or ""
                if CJK.search(en_text):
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


def main():
    manual_path = OUT / "manual.json"
    manual = json.loads(manual_path.read_text(encoding="utf-8")) if manual_path.exists() else {}
    tables = {"ja": {}, "en": {}}
    patterns = {"ja": {}, "en": {}}
    conflicts = 0
    sources = [("manual", ((zh, v.get("ja"), v.get("en")) for zh, v in manual.get("strings", {}).items())),
               ("flash", flash_pairs()), ("data", data_pairs())]
    for origin, pairs in sources:
        for zh, ja, en in pairs:
            zh, ja, en = (value.strip() if isinstance(value, str) else value for value in (zh, ja, en))
            if not zh or (not ja and not en):
                continue
            ja = ja or None
            en_final = en or ja
            for lang, text in (("ja", ja), ("en", en_final)):
                if not text:
                    continue
                pattern = slots_to_pattern(zh, text) if origin != "data" else None
                if pattern:
                    patterns[lang].setdefault(pattern[0], pattern[1])
                if zh in tables[lang]:
                    if tables[lang][zh] != text and origin != "data":
                        conflicts += 1
                    continue
                tables[lang][zh] = text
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
