#!/usr/bin/env python3
"""Export the original TCN Library Story reader's frame, controls and fonts."""

import argparse
from csv import DictReader
from hashlib import sha256
import json
from pathlib import Path
import re

from extract_character_card_art import DESCRIPTION_FONT_SHA, FONT_SHA, PROJECT, REVISION, font_subset
from extract_lobby_library_art import button_hit, font_text_source
from extract_quest_detail_art import Movie, TWIPS, authored_primitives, png_bytes, rasterize, timeline


STORY_PATH = 'data/image/story/story.swf'
STORY_SHA = 'f68c97faddacbbdb165ce556b5d41a704f334b91c97f82df9f3513ae13db6212'
TEXT_SOURCE = Path('app/server/data/csv/tcn/CharaCardStories.csv')


def extract_fonts(bold, regular, output, files):
    with (PROJECT / TEXT_SOURCE).open(encoding='utf-8-sig', newline='') as source:
        stories = list(DictReader(source))

    fonts = {}
    for name, source, source_name, digest, column in (
        ('title', bold, 'wt004.ttf', FONT_SHA, 'title'),
        ('body', regular, 'cwming.ttf', DESCRIPTION_FONT_SHA, 'content'),
    ):
        characters = (character for story in stories for character in re.sub(r'<br>', '', story[column]))
        glyphs = {ord(character) for character in characters if character.isprintable()} | {0x20, 0x3000}
        filename = f'story-{name}.woff'
        data, provenance = font_subset(source, filename, source_name, digest, glyphs,
                                       [font_text_source(TEXT_SOURCE, {'fields': [column], 'rows': len(stories)})])
        if provenance['missingGlyphs']:
            raise ValueError(f'Story {name} font lacks {provenance["missingGlyphs"]}')
        provenance['licenseFile'] = '../card-art/FONT-LICENSE.txt'
        (output / filename).write_bytes(data)
        files[filename] = provenance
        fonts[name] = filename
    return fonts


def extract(assets, output, swfdump, bold, regular):
    output.mkdir(parents=True, exist_ok=True)
    movie = Movie(assets, 'story', swfdump, pin=(STORY_PATH, STORY_SHA), dump_options=())
    (_, placements), = timeline(movie.root)
    depths = {int(layer['depth']): layer for layer in placements}
    instances = {layer['name']: layer for layer in placements if 'name' in layer}
    files = {}

    def render(key, placed, *, crop=None, **selectors):
        primitives, shapes = authored_primitives(movie, [placed], preserve_stroke_alpha=True)
        image, x, y = rasterize(primitives, crop=crop)
        filename = f'{key}.png'
        data = png_bytes(image)
        (output / filename).write_bytes(data)
        files[filename] = {
            'source': STORY_PATH, 'sourceSha256': STORY_SHA, 'sourceFrame': 1,
            'sourceDepth': int(placed['depth']), 'sourceSymbol': movie.original_id(placed),
            'sourceShapes': shapes, 'sourceBitmaps': sorted({p.bitmap_id for p in primitives if p.bitmap_id is not None}),
            **selectors, 'sha256': sha256(data).hexdigest(),
        }
        return {'file': filename, 'x': x, 'y': y, 'width': image.width, 'height': image.height}

    layers = {'frame': render('frame', depths[3]), 'logo': render('logo', depths[4])}
    # StoryFrameImage draws the sprite in its own coordinates into a 26×29 bitmap.
    # Its root transform is ignored by BitmapData.draw and the AS translation is applied instead.
    marker = instances['readmark'] | {'matrix': 't280,300'}
    layer = render('read-mark', marker, crop=(0, 0, 26 * TWIPS, 29 * TWIPS),
                   sourceInstance='readmark', bitmapDrawOffset=[14, 15])
    layers['readMark'] = layer | {'x': 15, 'y': -23, 'coordinateSpace': 'readEnd'}

    buttons = {}
    for name in ('exit', 'back', 'next'):
        placed = instances[name]
        buttons[name] = {state: render(f'{name}-{state}', placed | {'buttonState': state},
                                       sourceInstance=name, sourceState=state)
                         for state in ('up', 'over', 'down')}
        buttons[name]['hit'] = button_hit(movie, placed)

    fonts = extract_fonts(bold, regular, output, files)
    manifest = {
        'assetRepository': 'https://github.com/ni-light/Unlight-Images', 'assetRevision': REVISION,
        'assetLicense': 'CC-BY-ND-4.0', 'stage': [760, 680],
        'layers': layers, 'buttons': buttons, 'fonts': fonts, 'files': files,
    }
    (output / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', type=Path, required=True)
    parser.add_argument('--mincho-font', type=Path, required=True)
    parser.add_argument('--device-font', type=Path, required=True)
    args = parser.parse_args()
    extract(args.assets, args.output, args.swfdump, args.mincho_font, args.device_font)


if __name__ == '__main__':
    main()
