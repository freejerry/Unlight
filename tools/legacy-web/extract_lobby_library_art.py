#!/usr/bin/env python3
"""Export the fixed-stage TCN Library display lists and resident button skins."""

import argparse
from csv import DictReader
from hashlib import sha256
import json
from pathlib import Path
import re

from PIL import Image

from extract_character_card_art import DESCRIPTION_FONT_SHA, FONT_SHA, PROJECT, REVISION, font_subset
from extract_quest_detail_art import Movie, TWIPS, authored_primitives, bounds, png_bytes, rasterize, swf_affine, timeline


SOURCES = {
    'library_cost_ch': '3e7c18d554f8032f16592f3f12a79e129b358b5b902a695a45d268f68255dd7e',
    'library_select': 'c371201990fe8b2f37f441fb014173203f324d93fb42e9706c328dc422ea36fa',
    'getcard': 'a718617f4f030a296f9f5e62e9b6ea57213cc69519bcf6aacaf6d5b5a598084e',
    'btn_deco': '63d1d6ed7b6dbff3bae941d849170bec966fd020afb6c811b5a9de2c92f71403',
    'btn_deco_result': 'e43800ec27204b5d9184cb31006b2321262c960fbd308b37365eaf7d95b3ae53',
    'story_title': 'aad178c287f81c98949213ceb3a9c76ced2dc333136d69c9598752fb26556278',
}
VIEW_FRAMES = {'story': 2, 'character': 3, 'monster': 4, 'reborn': 5}
TABS = {'quest': 'tab_queststory', 'story': 'tab_charastory', 'character': 'tab_characard', 'monster': 'tab_monstercard'}
ROW_TEXT_SOURCES = [
    Path('app/client/src/view/scene/library/CharaCardListScene.as'),
    Path('app/client/src/view/scene/library/MonsterCardListScene.as'),
]
STORY_TEXT_SOURCE = Path('app/server/data/csv/tcn/CharaCardStories.csv')


def source_text(path):
    return (PROJECT / path).read_text(encoding='utf-8-sig')


def font_text_source(path, selector):
    return {'source': path.as_posix(), 'sourceSha256': sha256((PROJECT / path).read_bytes()).hexdigest(), **selector}


def extract_fonts(bold, device, output, files):
    labels = []
    for path in ROW_TEXT_SOURCES:
        names = re.findall(r'CONFIG::LOCALE_TCN\s+private static const \w+\s*:\s*String\s*=\s*"([^"]*)"',
                           source_text(path))
        if not names:
            raise ValueError(f'No authored TCN Library labels in {path}')
        labels.extend(names)
    with (PROJECT / STORY_TEXT_SOURCE).open(encoding='utf-8-sig', newline='') as source:
        stories = [row['title'] for row in DictReader(source)]

    fonts = {}
    for key, source, name, digest, corpus, text_sources in (
        ('rows', bold, 'wt004.ttf', FONT_SHA, ['----------', *labels],
         [font_text_source(path, {'locale': 'CONFIG::LOCALE_TCN'}) for path in ROW_TEXT_SOURCES]),
        ('story', device, 'cwming.ttf', DESCRIPTION_FONT_SHA, ['圖書館', *stories],
         [font_text_source(STORY_TEXT_SOURCE, {'fields': ['title']})]),
    ):
        file = f'library-{key}.woff'
        glyphs = {ord(char) for text in corpus for char in text if char.isprintable()}
        data, provenance = font_subset(source, file, name, digest, glyphs, text_sources)
        provenance['licenseFile'] = '../card-art/FONT-LICENSE.txt'
        (output / file).write_bytes(data)
        files[file] = provenance
        fonts[key] = file
    return fonts


def button_records(movie, placed, state):
    return [{key: value for key, value in record.attrib.items() if key != 'states'}
            for record in movie.symbol(placed) if state in record.get('states', '').split(',')]


def transformed_points(points, matrix):
    a, b, c, d, x, y = swf_affine(matrix)
    return [(a * px + c * py + x, b * px + d * py + y) for px, py in points]


def button_hit(movie, placed):
    corners = []
    for record in button_records(movie, placed, 'hitTest'):
        left, top, right, bottom = bounds(movie.symbol(record))
        box = [(x, y) for x in (left, right) for y in (top, bottom)]
        corners.extend(transformed_points(transformed_points(box, record['matrix']), placed['matrix']))
    xx, yy = zip(*corners, strict=True)
    x, y = min(xx), min(yy)
    return [x / TWIPS, y / TWIPS, (max(xx) - x) / TWIPS, (max(yy) - y) / TWIPS]


def extract(assets, output, swfdump, bold, device):
    output.mkdir(parents=True, exist_ok=True)
    files = {}
    movies = {name: Movie(assets, name, swfdump, pin=(f'data/image/library/{name}.swf', digest), dump_options=())
              for name, digest in SOURCES.items()}

    def render(name, movie, nodes, *, dimmed=False, **selectors):
        pieces, shapes = authored_primitives(movie, nodes, preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces)
        if dimmed:
            red, green, blue, alpha = image.split()
            channels = [band.point(lambda value: value * .3) for band in (red, green, blue)]
            image = Image.merge('RGBA', (*channels, alpha))
            selectors['sourceColorMultiplier'] = [0.3, 0.3, 0.3, 1]
        file = f'{name}.png'
        data = png_bytes(image)
        (output / file).write_bytes(data)
        files[file] = {'source': movie.path.as_posix(), 'sourceSha256': movie.digest, **selectors,
                       'sourceShapes': shapes, 'sourceBitmaps': sorted({p.bitmap_id for p in pieces if p.bitmap_id is not None}),
                       'sha256': sha256(data).hexdigest()}
        return {'file': file, 'x': x, 'y': y, 'width': image.width, 'height': image.height}

    def button(key, movie, placed, frame=1, base=()):
        source = {'sourceFrame': frame, 'sourceButton': movie.original_id(placed)}
        if 'name' in placed:
            source['sourceInstance'] = placed['name']
        states = {}
        for state in ('up', 'over', 'down'):
            records = button_records(movie, placed, state)
            if not records:
                raise ValueError(f'Missing {state} skin for {key}')
            alias = next((layer for published, layer in states.items()
                          if button_records(movie, placed, published) == records), None)
            if alias is not None:
                files[alias['file']]['sourceStates'].append(state)
                states[state] = alias
            else:
                states[state] = render(f'{key}-{state}', movie, [*base, placed | {'buttonState': state}],
                                       sourceStates=[state], **source)
        return {**states, 'hit': button_hit(movie, placed)}

    chrome = movies['library_cost_ch']
    frames = [nodes for _, nodes in timeline(chrome.root)]
    if len(frames) != 5:
        raise ValueError('The original Library scene should have five frames')
    background, = [node for node in frames[0] if node['depth'] == '1']
    backdrop = render('background', chrome, [background], sourceDepth=1, sourceFrames=list(range(1, 6)))
    views = {key: render(f'view-{key}', chrome, [node for node in frames[frame - 1] if node['depth'] != '1'
                                                and ('name' not in node or node['name'] == 'parameter')],
                         sourceFrame=frame) for key, frame in VIEW_FRAMES.items()}

    default = {node.get('name'): node for node in frames[VIEW_FRAMES['character'] - 1] if 'name' in node}
    buttons = {key: button(f'tab-{key}', chrome, default[name], frame=3) for key, name in TABS.items()}
    # BG.changeTab displays the selected label already printed beneath the button.
    for key in TABS:
        buttons[key]['selected'] = None
    buttons['quest']['disabled'] = render('tab-quest-disabled', chrome, [default[TABS['quest']]], dimmed=True,
                                          sourceFrame=3, sourceInstance=TABS['quest'], sourceStates=['up'])
    buttons.update({key: button(key, chrome, default[name], frame=3) for key, name in (
        ('previous', 'btn_back'), ('next', 'btn_next'), ('readStory', 'btn_story'),
    )})

    selector = movies['library_select']
    for key, suffix in (('unlight', 'u'), ('reborn', 'r')):
        buttons[key] = button(key, selector, selector.instance(f'btn_select_{suffix}'))

    card_mark = movies['getcard']
    mark = card_mark.instance(None)
    marks = {'owned': render('mark-owned', card_mark, [mark], sourceFrame=1, sourceStates=['up', 'over', 'down']),
             'missing': render('mark-missing', card_mark, [mark], dimmed=True, sourceFrame=1, sourceStates=['up']),
             'hit': button_hit(card_mark, mark)}

    favorite = movies['btn_deco']
    favorite_base, favorite_button = next(timeline(favorite.root))[1]
    buttons['favorite'] = {**button('favorite', favorite, favorite_button, base=[favorite_base]),
                           'selected': render('favorite-selected', favorite, [favorite_base], sourceFrame=1, sourceDepth=1)}
    result = movies['btn_deco_result']
    result_base, *result_buttons = next(timeline(result.root))[1]
    buttons['result'] = {node['name'][-1]: button(f"result-{node['name'][-1]}", result, node, base=[result_base])
                         for node in result_buttons}

    stories = movies['story_title']
    story_frames = [nodes for _, nodes in timeline(stories.root)]
    if len(story_frames) != 300 or not all(nodes == story_frames[76] for nodes in story_frames[77:100]):
        raise ValueError('The original story title hold changed')
    plate, = story_frames[299]
    if not all(nodes == [plate] for nodes in story_frames[100:]):
        raise ValueError('The original empty story portrait changed')
    faces = {}
    for frame, (base, face) in enumerate(story_frames[:77], 1):
        if base != plate:
            raise ValueError('The original story title plate changed')
        faces[frame] = render(f'story-face-{frame}', stories, [face], sourceFrame=frame, sourceDepth=3)
    marks['storyTitle'] = {**button('story-title', stories, plate), 'faces': faces,
                           'lastPortraitHeldThrough': 100, 'genericStoryFrame': 300, 'lockedRequest': 1000}

    fonts = extract_fonts(bold, device, output, files)
    manifest = {
        'assetRepository': 'https://github.com/ni-light/Unlight-Images', 'assetRevision': REVISION,
        'assetLicense': 'CC-BY-ND-4.0', 'stage': [760, 680], 'layers': {'background': backdrop, 'views': views},
        'buttons': buttons, 'marks': marks, 'fonts': fonts, 'files': files,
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
