#!/usr/bin/env python3
"""Pin the authored LobbyStandChara `up` artwork and settled stage placement."""

import argparse
from csv import DictReader
from hashlib import sha256
import json
from pathlib import Path
from struct import unpack_from

from extract_character_card_art import (
    BITMAP_TAGS, DisplayList, PROJECT, REVISION, bitmap, kind, matrix, png_bytes, timeline,
)
from extract_quest_detail_art import bounds
from source_stage_art import tags


CATALOGUE = PROJECT / 'app/server/data/csv/ja'
ART = PROJECT / 'source-login/lobby-art'
ACTORS = 'public/image/standchara'
LOBBY_ORIGIN = (-80, 80)
SETTLED_FRAME = 14
REUSE_OPENINGS = {1: '1', 4001: '2001'}


def original_bitmap(path, bitmap_id):
    for code, payload in tags(path):
        if code in BITMAP_TAGS and unpack_from('<H', payload)[0] == bitmap_id:
            return bitmap(path, code, payload)
    raise ValueError(f'No authored bitmap {bitmap_id} in {path.name}')


def read_favorite_stand(path, bitmap_id):
    return png_bytes(original_bitmap(path, bitmap_id))


def table(name):
    with (CATALOGUE / f'{name}.csv').open(encoding='utf-8-sig', newline='') as rows:
        return list(DictReader(rows))


def extract(assets, output, swfdump):
    output.mkdir(parents=True, exist_ok=True)
    battle_art = json.loads((ART.parent / 'battle-card-art/index.json').read_text())
    sources = {}

    def make_descriptor(actor, stem, result=False):
        source = f'{ACTORS}/{stem}.swf'
        path = assets / source
        digest = sha256(path.read_bytes()).hexdigest()
        movie = DisplayList(path, swfdump)
        up, = (node for node in movie.frame(movie.movie, 1) if node.get('name') == 'up')
        up_symbol = movie.symbols[up['idref']]
        frames = list(timeline(up_symbol))
        if len(frames) != 25 or frames[:2] != [[], []]:
            raise ValueError(f'Unexpected original up timeline in {path.name}')
        layer, = frames[SETTLED_FRAME - 1]
        shape = movie.symbols[layer['idref']]
        sx, skew_x, skew_y, sy, tx, ty = matrix(layer['matrix'])
        root_sx, root_skew_x, root_skew_y, root_sy, root_x, root_y = matrix(up['matrix'])
        if (root_sx, root_skew_x, root_skew_y, root_sy, skew_x, skew_y) != (1, 0, 0, 1, 0, 0):
            raise ValueError(f'Unexpected up transform in {path.name}')
        stage_x = LOBBY_ORIGIN[0] + (root_x + tx) / 20
        stage_y = LOBBY_ORIGIN[1] + (root_y + ty) / 20

        def placed(file, left, top, width, height):
            return {'file': file, 'x': round(stage_x + sx * left, 4), 'y': round(stage_y + sy * top, 4),
                    'width': round(sx * width, 4), 'height': round(sy * height, 4)}

        data = {'source': source, 'sourceSha256': digest, 'sourceInstance': 'up',
                'sourceFrame': SETTLED_FRAME, 'frameRate': 24, 'sourceShape': int(layer['idref']),
                'offsets': [[round((matrix(frame[0]['matrix'])[4] - tx) / 20, 4),
                             round((matrix(frame[0]['matrix'])[5] - ty) / 20, 4)] if frame else None
                            for frame in frames[:SETTLED_FRAME]]}
        if actor == 39 and not result:
            return data | blau_poses(movie, shape, placed, output)

        (fill,) = [node for node in shape if kind(node) == 'fillstyle' and node.get('idref') in movie.bitmaps]
        if kind(shape) != 'DefineShape' or fill.get('type') != '67':
            raise ValueError(f'Expected original bitmap-filled stand in {path.name}')
        bitmap_id = int(fill.attrib['idref'])
        image = original_bitmap(path, bitmap_id)
        left, top, right, bottom = bounds(shape)
        fx, fskew_x, fskew_y, fy, ftx, fty = matrix(fill.attrib['matrix'])
        # The authored fill maps the complete bitmap to a rectangle, down to subpixel clipping at the edges.
        if (fskew_x, fskew_y) != (0, 0) or any(abs(value) > 2 for value in
                (left - ftx, top - fty, right - ftx - fx * image.width, bottom - fty - fy * image.height)):
            raise ValueError(f'Bitmap placement exceeds authored rectangle in {path.name}')
        if not result and actor in REUSE_OPENINGS:
            opening = battle_art['stands'][REUSE_OPENINGS[actor]]['opening']
            reuse = battle_art['provenance'][opening['file']]
            if reuse['sourceSha256'] != digest or reuse['sourceShape'] != int(layer['idref']):
                raise ValueError(f'Original battle opening differs from Lobby stand in {path.name}')
            art = placed(f'/source-login/battle-card-art/{opening["file"]}',
                         opening['x'], opening['y'], opening['width'], opening['height'])
            return data | art

        bundled_grunwald = actor == 3 and not result
        filename = 'grunwald.png' if bundled_grunwald else f'{stem}.png'
        destination = output / 'favorite-stands' / filename
        destination.parent.mkdir(exist_ok=True)
        contents = png_bytes(image)
        destination.write_bytes(contents)
        image_digest = sha256(contents).hexdigest()
        if bundled_grunwald:
            file = 'favorite-stands/grunwald.png'
            data.update(bitmapId=bitmap_id, sha256=image_digest)
        else:
            file = f'/source-login/favorite-stand/{filename}'
            sources[filename] = {'source': source, 'sourceSha256': digest, 'bitmapId': bitmap_id, 'sha256': image_digest}
        return data | placed(file, left / 20, top / 20, (right - left) / 20, (bottom - top) / 20)

    result_items = {row['id']: int(row['cond']) for row in table('AvatarItems') if row['kind'] == '5'}
    result_actors = set(result_items.values())
    eligible = {int(row['charactor_id']) for row in table('CharaCards') if row['kind'] in ('0', '8')}
    actors = {int(row['id']): row for row in table('Charactors') if int(row['id']) in eligible}
    if set(actors) != eligible:
        raise ValueError('Missing original eligible Library character')
    roster = {}
    for actor, row in sorted(actors.items()):
        stem = row['lobby_image']
        roster[actor] = {'name': row['name_tcn'] or row['name']} | make_descriptor(actor, stem)
        if actor in result_actors:
            roster[actor]['result'] = make_descriptor(actor, f'{stem}_res0', result=True)

    manifest = {'assetRevision': REVISION, 'assetRepository': 'https://github.com/ni-light/Unlight-Images',
                'assetLicense': 'CC-BY-ND-4.0', 'stage': [760, 680], 'characters': roster,
                'resultItems': result_items, 'sourceFiles': sources}
    (output / 'favorite-stands.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')


def blau_poses(movie, shape, placed, output):
    from extract_battle_card_art import render

    # standchara39_fla.ch39_2_2 chooses gotoAndStop(2 + floor(random() * 17)).
    poses = list(timeline(shape))
    if len(poses) != 18:
        raise ValueError('Unexpected original Blau pose timeline')
    ordered = [tuple(tuple(node.items()) for node in frame) for frame in poses[1:]]
    groups = list(dict.fromkeys(ordered))
    art = []
    (output / 'favorite-stands').mkdir(exist_ok=True)
    view = (-420, -600, 840, 850)
    for index, pose in enumerate(groups, 1):
        image = render(movie, [dict(node) for node in pose], view)
        left, top, right, bottom = image.getbbox()
        if left == 0 or top == 0 or right == view[2] or bottom == view[3]:
            raise ValueError('Original Blau pose exceeds the export bounds')
        file = f'favorite-stands/blau-{index}.png'
        data = png_bytes(image.crop((left, top, right, bottom)))
        (output / file).write_bytes(data)
        art.append(placed(file, view[0] + left, view[1] + top, right - left, bottom - top)
                   | {'sha256': sha256(data).hexdigest()})
    return art[0] | {'poses': art, 'poseOrder': [groups.index(pose) for pose in ordered]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('--swfdump', type=Path, required=True)
    parser.add_argument('--out', type=Path, default=ART)
    args = parser.parse_args()
    extract(args.assets, args.out, args.swfdump)
