#!/usr/bin/env python3
"""Export DeckEditView's original Traditional Chinese background and control skins."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re

from extract_quest_detail_art import Movie, Primitive, TWIPS, authored_primitives, png_bytes, rasterize, timeline


SOURCE = (
    'data/image/edit/edit_deck_base_cost_ch.swf',
    'b719c47cc403f375183d50593fa7e8b137faa165a72bfbbb91e8ac3229dca28c',
)
BUTTONS = {
    'previous': 'back', 'next': 'next', 'delete': 'deckdelete',
    # BG.as swaps the instance names in its binder navigation getters.
    'binder-prev': 'binder_prev', 'binder-next': 'binder_next',
    'character': 'btn_bookchara', 'monster': 'btn_bookmon', 'weapon': 'btn_bookequip',
    'event': 'btn_bookevent', 'other': 'btn_bookother',
}


def extract(assets, swfdump, output):
    movie = Movie(assets, 'edit_deck_base_cost_ch', swfdump, pin=SOURCE)
    output.mkdir(parents=True, exist_ok=True)
    provenance = {}

    def render(name, nodes, *, extra=(), **source):
        pieces, shapes = authored_primitives(movie, nodes, preserve_stroke_alpha=True)
        image, x, y = rasterize([*extra, *pieces])
        file = f'{name}.png'
        data = png_bytes(image)
        (output / file).write_bytes(data)
        provenance[file] = {
            **source, 'shapes': shapes, 'sha256': sha256(data).hexdigest(),
        }
        return {'file': file, 'x': x, 'y': y, 'width': image.width, 'height': image.height}

    _, layers = next(timeline(movie.root))
    background, = [node for node in layers if node['depth'] == '1']
    deck_divider, = [node for node in layers if node['depth'] == '22']
    buttons = {}
    for name, instance in BUTTONS.items():
        node = movie.instance(instance)
        up = render(f'{name}-up', [node], instance=instance, state='up')
        over = render(f'{name}-over', [node | {'buttonState': 'over'}], instance=instance, state='over')
        if provenance[up['file']]['sha256'] == provenance[over['file']]['sha256']:
            (output / over['file']).unlink()
            provenance.pop(over['file'])
            over = up
        buttons[name] = {'up': up, 'over': over}

    volumes = []
    volume = movie.instance('deck_vol')
    for index, (_, frame) in enumerate(timeline(movie.symbol(volume)), 1):
        slider, *steps = frame
        shape = movie.symbol(slider)
        if index == 10 and movie.original_id(slider) == 5:
            nodes = [movie.offset(step, volume) for step in frame]
            volumes.append(render(f'count-{index}', nodes, instance='deck_vol', frame=index))
            continue
        start, end = (tuple(map(int, re.findall(r'-?\d+', shape.attrib[name])))
                      for name in ('startBounds', 'endBounds'))
        # ID 3 is a horizontal filled rectangle that extends between its two authored edges.
        if movie.original_id(slider) != 3 or start[:2] != end[:2] or start[3] != end[3]:
            raise ValueError('The authored deck counter morph changed')
        ratio = int(slider.get('ratio', 0)) / 65535
        left, top, right, bottom = [a + (b-a)*ratio for a, b in zip(start, end, strict=True)]
        x, y = 8 * TWIPS, 600 * TWIPS
        rect = Primitive((left+x, top+y, right+x, bottom+y),
                         f'<rect x="{left+x}" y="{top+y}" width="{right-left}" height="{bottom-top}" fill="#000"/>')
        nodes = [movie.offset(step, volume) for step in steps]
        volumes.append(render(f'count-{index}', nodes, extra=[rect], instance='deck_vol', frame=index, morph=3))

    manifest = {
        'source': SOURCE[0], 'sourceSha256': SOURCE[1], 'stage': [760, 680],
        'background': render('background', [background], depth=1),
        'arrowsDivider': render('arrows-divider', [deck_divider], depth=22),
        'details': render('character-parameters', [movie.instance('parameter')], instance='parameter', frame='chara'),
        'search': render('search', [movie.instance('search')], instance='search'),
        'indexMarker': render('index-marker', [movie.instance('deck_vol_posi')], instance='deck_vol_posi', frame=1),
        'volumes': volumes, 'buttons': buttons, 'files': provenance,
    }
    (output / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', required=True, type=Path)
    args = parser.parse_args()
    extract(args.assets, args.swfdump, args.output)


if __name__ == '__main__':
    main()
