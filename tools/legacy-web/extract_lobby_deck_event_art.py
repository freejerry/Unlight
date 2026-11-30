#!/usr/bin/env python3
"""Bundle the original ActionCard faces used by every owned EventCard master."""

from argparse import ArgumentParser
from csv import DictReader
from hashlib import sha256
import json
from pathlib import Path
from subprocess import check_output

from PIL import Image

from extract_battle_card_art import CARD_VIEW, MARKS, render
from extract_character_card_art import DisplayList, REVISION, checked_source, timeline
from extract_quest_detail_art import png_bytes


REPO = Path(__file__).resolve().parents[2]
MASTERS = REPO / 'app/server/data/csv/ja'
BATTLE_ART = REPO / 'source-login/battle-card-art'
WIDTH, HEIGHT = CARD_VIEW[2:]
COLUMNS = 10


def records(filename):
    with (MASTERS / filename).open(encoding='utf-8-sig', newline='') as file:
        return {int(row['id']): row for row in DictReader(file)}


def value_frame(value):
    value = int(value)
    return 9 if value > 9 else 9 + abs(value) if value < 1 else value


def layer(index, info):
    file = BATTLE_ART / info['file']
    provenance = index['provenance'][info['file']]
    if sha256(file.read_bytes()).hexdigest() != provenance['sha256']:
        raise ValueError(f'Artwork differs from the pinned assembly input: {file}')
    with Image.open(file) as image:
        return image.convert('RGBA'), provenance


def side_frame(source, frame):
    image, info = source
    if not 1 <= frame <= info['frameCount']:
        raise ValueError(f'Original ActionCard value frame {frame} is unavailable')
    row, column = divmod(frame - 1, info['columns'])
    x, y = WIDTH * column, HEIGHT * row
    return image.crop((x, y, x + WIDTH, y + HEIGHT))


def event_movie(assets, swfdump, filename):
    relative = f'public/image/card_event/{filename}'
    if Path(filename).name != filename or not filename.endswith('.swf'):
        raise ValueError(f'Unexpected EventCardValue filename: {filename!r}')
    original = check_output(['git', '-C', assets, 'show', f'{REVISION}:{relative}'])
    digest = sha256(original).hexdigest()
    pin = (relative, digest)
    movie = DisplayList(checked_source(assets, pin), swfdump)
    return movie, list(timeline(movie.movie)), {'source': relative, 'sourceSha256': digest}


def extract(assets, swfdump, output):
    events, actions = records('EventCards.csv'), records('ActionCards.csv')
    index = json.loads((BATTLE_ART / 'index.json').read_text())
    if index['assetRevision'] != REVISION:
        raise ValueError('Action card layers use a different original asset revision')
    base, frame_source = layer(index, index['actionFrames']['front'])
    if base.size != (WIDTH, HEIGHT):
        raise ValueError('Unexpected original action card frame geometry')
    values, movies = {}, {}
    faces, tiles, bindings = [], {}, {}
    for event_id, event in sorted(events.items()):
        action_id = int(event['event_no'])
        action = actions[action_id]
        top = int(action['u_type']), value_frame(action['u_value'])
        bottom = int(action['b_type']), value_frame(action['b_value'])
        filename = action['image']
        if filename:
            if filename not in movies:
                movies[filename] = event_movie(assets, swfdump, filename)
            movie, frames, source = movies[filename]
            # Some events ask the loaded MovieClip for a value frame on a one-frame SWF.
            frame = 1 if len(frames) == 1 else top[1]
            if not 1 <= frame <= len(frames):
                raise ValueError(f'Original EventCardValue frame {frame} is unavailable: {filename}')
            key = (filename, frame)
        else:
            key = (top, bottom)
        if key not in tiles:
            face = base.copy()
            if filename:
                overlay = render(movie, frames[frame - 1], CARD_VIEW, skip=MARKS)
                if not overlay.getbbox():
                    raise ValueError(f'Empty original EventCardValue: {filename} frame {frame}')
                face.alpha_composite(overlay)
                original = {**source, 'sourceFrame': frame}
            else:
                for (kind, frame), rotate in ((top, False), (bottom, True)):
                    if not kind:
                        continue
                    if kind not in values:
                        info = index['actionValues'][str(kind)]
                        image, provenance = layer(index, info)
                        values[kind] = (image, info, provenance)
                    image, info, _ = values[kind]
                    glyph = side_frame((image, info), frame)
                    face.alpha_composite(glyph.transpose(Image.Transpose.ROTATE_180) if rotate else glyph)
                original = {'upper': list(top), 'lower': list(bottom)}
            tiles[key] = len(faces)
            faces.append((face, original))
        bindings[event_id] = {'sourceActionId': action_id, 'tile': tiles[key]}
        if filename:
            bindings[event_id]['actionUpperFrame'] = top[1]

    rows = (len(faces) + COLUMNS - 1) // COLUMNS
    atlas = Image.new('RGBA', (COLUMNS * WIDTH, rows * HEIGHT))
    for tile, (image, _) in enumerate(faces):
        row, column = divmod(tile, COLUMNS)
        atlas.paste(image, (column * WIDTH, row * HEIGHT))
    image = png_bytes(atlas)
    manifest = {
        'assetRevision': REVISION, 'assetRepository': index['assetRepository'], 'assetLicense': index['assetLicense'],
        'sourceTables': {name: sha256((MASTERS / name).read_bytes()).hexdigest()
                         for name in ('EventCards.csv', 'ActionCards.csv')},
        'atlas': {'file': 'event-actions.png', 'sha256': sha256(image).hexdigest(),
                  'width': WIDTH, 'height': HEIGHT, 'columns': COLUMNS, 'rows': rows, 'tileCount': len(faces)},
        'frontFrame': frame_source, 'actionValues': {kind: source for kind, (_, _, source) in sorted(values.items())},
        'tiles': [original for _, original in faces], 'events': bindings,
    }
    output.mkdir(parents=True, exist_ok=True)
    (output / 'event-actions.png').write_bytes(image)
    (output / 'event-actions.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path, help=f'checkout containing asset revision {REVISION}')
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', type=Path, required=True)
    args = parser.parse_args()
    extract(args.assets, args.swfdump, args.output)
