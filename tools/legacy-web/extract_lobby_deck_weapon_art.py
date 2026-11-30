#!/usr/bin/env python3
"""Package the original WeaponCards artwork for the Deck binder and equipment display."""

import argparse
from collections import defaultdict
from csv import DictReader
from hashlib import sha256
import json
from pathlib import Path
from subprocess import check_call, check_output
from tempfile import TemporaryDirectory

from PIL import Image

from extract_battle_card_art import FFDEC_SHA256
from extract_character_card_art import PROJECT, REVISION
from extract_lobby_deck_combine_art import ICON_ORIGIN, export_swf
from extract_quest_detail_art import png_bytes
from source_stage_art import tags


MASTER = Path('app/server/data/csv/ja/WeaponCards.csv')
ASSET_ROOT = Path('public/image/card_weapon')
VIEWPORT = (-168, 168, -168, 168)


def existing_icons():
    indexes = [
        ('lobby-deck-art', 'slot-cards.json', 'weapons', 'files'),
        ('lobby-shop-art', 'index.json', 'weapons', 'provenance'),
        ('lobby-deck-combine-art', 'index.json', 'card', 'files'),
    ]
    for directory, name, container, provenance in indexes:
        index = json.loads((PROJECT / 'source-login' / directory / name).read_text())
        icons = index[container]['icons'] if container == 'card' else index[container]
        for reference, layer in icons.items():
            source = index[provenance].get(layer['file'])
            if source and source.get('sourceFrame') == 1 and source['source'] == (ASSET_ROOT / reference).as_posix():
                artwork = layer | {'file': f'../{directory}/{layer["file"]}', 'sha256': source['sha256']}
                yield reference, (artwork, source['sourceSha256'])


def render_icons(movies, output, ffdec):
    with TemporaryDirectory(prefix='unlight-deck-weapon-') as scratch:
        directory = Path(scratch)
        inputs = directory / 'movies'
        frames = directory / 'frames'
        inputs.mkdir()
        for reference, movie in movies.items():
            records = list(tags(movie))
            frame_count = sum(kind == 1 for kind, _ in records)
            if not frame_count:
                raise ValueError(f'Original weapon file has no root frames: {reference}')
            (inputs / reference).write_bytes(export_swf(movie, VIEWPORT, records, frame_count))
        check_call(['java', '-Djava.awt.headless=true', f'-Duser.home={directory}', '-Xms16m', '-Xmx128m',
                    '-XX:ActiveProcessorCount=2', '-jar', str(ffdec), '-ignorebackground', '-select', '1',
                    '-onerror', 'abort', '-format', 'frame:png', '-export', 'frame', str(frames), str(inputs)])
        for reference in movies:
            with Image.open(frames / reference / '1.png') as original:
                image = original.convert('RGBA')
            bounds = image.getbbox()
            if bounds is None:
                yield reference, None
                continue
            left, top, right, bottom = bounds
            if left == 0 or top == 0 or right == image.width or bottom == image.height:
                raise ValueError(f'Original weapon image reaches the export viewport: {reference}')
            file = f'{Path(reference).stem}.png'
            data = png_bytes(image.crop(bounds))
            (output / file).write_bytes(data)
            yield reference, {'file': file, 'x': left + VIEWPORT[0], 'y': top + VIEWPORT[2],
                              'width': right - left, 'height': bottom - top}


def extract(assets, output, ffdec):
    if sha256(ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Unexpected FFDec renderer build')
    asset_files = set(check_output(['git', '-C', str(assets), 'ls-tree', '-r', '--name-only', REVISION, '--',
                                    ASSET_ROOT.as_posix()], text=True).splitlines())
    if not asset_files:
        raise ValueError('The original pinned weapon directory is unavailable')
    check_call(['git', '-C', str(assets), 'diff', '--quiet', REVISION, '--', ASSET_ROOT.as_posix()])
    output.mkdir(parents=True, exist_ok=True)
    master = PROJECT / MASTER
    references = defaultdict(list)
    with master.open(encoding='utf-8-sig', newline='') as csv_file:
        for row in DictReader(csv_file):
            references[row['image']].append(int(row['id']))
    shared = {}
    for reference, entry in existing_icons():
        shared.setdefault(reference, entry)
    entries = {}
    movies = {}
    for reference, ids in sorted(references.items()):
        path = ASSET_ROOT / reference
        entry = {'cardIds': sorted(ids)}
        entries[reference] = entry
        if not reference:
            entry['state'] = 'no-source-reference'
        elif path.as_posix() not in asset_files:
            entry.update(state='source-unavailable', source=path.as_posix())
        else:
            movie = assets / path
            digest = sha256(movie.read_bytes()).hexdigest()
            entry.update(source=path.as_posix(), sourceSha256=digest, sourceFrame=1)
            reused = shared.get(reference)
            if reused and reused[1] == digest:
                entry.update(state='ready', **reused[0])
            else:
                movies[reference] = movie
    if movies:
        for reference, layer in render_icons(movies, output, ffdec):
            if layer:
                file = output / layer['file']
                entries[reference].update(state='ready', sha256=sha256(file.read_bytes()).hexdigest(), **layer)
            else:
                entries[reference]['state'] = 'authored-transparent-frame'
    manifest = {'assetRevision': REVISION, 'assetRepository': 'https://github.com/ni-light/Unlight-Images',
                'assetLicense': 'CC-BY-ND-4.0', 'source': MASTER.as_posix(),
                'sourceSha256': sha256(master.read_bytes()).hexdigest(), 'sourceCardOrigin': list(ICON_ORIGIN),
                'renderer': 'JPEXS FFDec 26.6.0', 'rendererSha256': FFDEC_SHA256, 'weapons': entries}
    (output / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    extract(args.assets, args.output, args.ffdec)


if __name__ == '__main__':
    main()
