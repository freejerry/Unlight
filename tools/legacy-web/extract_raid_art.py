#!/usr/bin/env python3
"""Extract the fixed TCN Raid scene artwork, controls and map regions."""

import argparse
from hashlib import sha256
import json
from pathlib import Path

from PIL import Image, ImageFilter

from extract_character_card_art import REVISION
from extract_lobby_library_art import button_hit, button_records
from extract_quest_detail_art import Movie, NS, authored_primitives, png_bytes, rasterize, timeline, translation


RAID = 'data/image/raid'
PINS = {
    'base': (f'{RAID}/raid_base_ch.swf', 'ec498a6ccec8e2c0f88a68b461601ddad03abc9e86d63da270ec9b8311756d48'),
    'map': (f'{RAID}/raid_map_ch.swf', '50f71f185217519bdfa2349b637a1d368f8de1a9d1dd64eccf8fb07705f2e47a'),
    'list': (f'{RAID}/raid_list_panel.swf', '148b6b798cccd4134dedba43e2c2fcdda26438245d3da802e3c321e5a822a6de'),
}
LIST_BUTTONS = {'listBack': 'btn_back', 'listNext': 'btn_next', 'sortTime': 'btn_sort_time', 'sortName': 'btn_sort_name',
                'sortRare': 'btn_sort_rare'}
LIST_STATE_NAMES = {'listBack': 'list-back', 'listNext': 'list-next', 'sortTime': 'sort-time', 'sortName': 'sort-name',
                    'sortRare': 'sort-rare'}
BASE_BUTTONS = {'code': 'btn_code', 'deckBack': 'btn_deck_back', 'deckNext': 'btn_deck_next',
                'chatOpen': 'btn_chat_open', 'chatClose': 'btn_chat_close'}
STATE_NAMES = {'deckBack': 'deck-back', 'deckNext': 'deck-next', 'chatOpen': 'chat-open', 'chatClose': 'chat-close'}
# RaidMap.MAP_NAMES: the order is the map index a Profound row carries.
MAP_NAMES = ('map_a', 'map_b', 'map_c0', 'map_c1', 'map_c2', 'map_c3', 'map_c4', 'map_d', 'map_e', 'map_f', 'map_g', 'map_h')
BASE_LAYERS = {1: 2, 2: 5, 4: 7, 6: 5, 10: 9, 19: 29, 20: 31}
# PlaceObject3 at depth 6 carries BlurFilter(12, 12, quality 1) under the sliding chat mask.
CHAT_BLUR = 12
RAID_BG = 'app/client/src/view/image/raid/RaidBG.as'
RAID_DECK = 'app/client/src/view/scene/raid/RaidDeck.as'
RAID_LIST = 'app/client/src/view/scene/raid/RaidList.as'
PROJECT = Path(__file__).resolve().parents[2]


def premultiplied_box_blur(image, size):
    """A one-pass Flash BlurFilter over a transparent margin, as the player composites it."""
    margin = size
    padded = Image.new('RGBA', (image.width + 2 * margin, image.height + 2 * margin))
    padded.alpha_composite(image, (margin, margin))
    blurred = padded.convert('RGBa').filter(ImageFilter.BoxBlur((size - 1) / 2)).convert('RGBA')
    return blurred, margin


def pixels(node):
    return tuple(value / 20 for value in translation(node.get('matrix')))


def extract(assets, output, swfdump):
    output.mkdir(parents=True, exist_ok=True)
    movies = {name: Movie(assets, name, swfdump, pin=pin, dump_options=()) for name, pin in PINS.items()}
    files = {}

    def save(file, image, name, geometry, **evidence):
        source, digest = PINS[name]
        content = png_bytes(image)
        (output / file).write_bytes(content)
        files[file] = dict(source=source, sourceSha256=digest, sha256=sha256(content).hexdigest(), **evidence)
        return dict(file=file, **dict(zip(('x', 'y', 'width', 'height'), geometry, strict=True)))

    def capture(file, name, nodes, **evidence):
        pieces, shapes = authored_primitives(movies[name], nodes, preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces)
        return save(file, image, name, (x, y, image.width, image.height), sourceShapes=shapes,
                    sourceBitmaps=sorted({part.bitmap_id for part in pieces if part.bitmap_id is not None}), **evidence)

    def states(key, name, node):
        movie = movies[name]
        result = dict(hit=button_hit(movie, node))
        records = {}
        for state in ('up', 'over', 'down'):
            rows = button_records(movie, node, state)
            if not rows:
                raise ValueError(f'Original Raid {key} button has no {state} appearance')
            if state != 'up' and (previous := next((part for part, value in records.items() if value == rows), None)):
                result[state] = result[previous]
                files[result[state]['file']]['sourceStates'].append(state)
            else:
                result[state] = capture(f'{key}-{state}.png', name, [node | dict(buttonState=state)],
                                        sourceFrame=1, sourceInstance=node['name'], sourceButton=movie.original_id(node),
                                        sourceStates=[state])
            records[state] = rows
        return result

    base = movies['base']
    frames = list(timeline(base.root))
    if len(frames) != 20 or [label for label, _ in frames if label] != ['open', 'close']:
        raise ValueError('Unexpected original Raid base timeline')
    _, nodes = frames[0]
    unnamed = {int(node['depth']): node for node in nodes if 'name' not in node}
    if {depth: base.original_id(node) for depth, node in unnamed.items()} != BASE_LAYERS:
        raise ValueError('Unexpected original Raid base layers')
    layers = dict(
        floor=capture('floor.png', 'base', [unnamed[1], unnamed[2], unnamed[10]], sourceFrame=1, sourceDepths=[1, 2, 10]),
        deckIcon=capture('deck-icon.png', 'base', [unnamed[19]], sourceFrame=1, sourceDepths=[19]),
        chatPlate=capture('chat-plate.png', 'base', [unnamed[20]], sourceFrame=1, sourceDepths=[20]),
    )
    capa = base.instance('capa')
    if base.original_id(capa) != 12:
        raise ValueError('Unexpected original Raid Profound count plate')
    layers['count'] = capture('count.png', 'base', [capa], sourceFrame=1, sourceInstance='capa', sourceSprite=12)

    # The chat window blurs the left floor (depth 6) through a mask (depth 4, clipDepth 8) that slides with the plate.
    mask = base.symbols[base.symbol(unnamed[4]).find(f'{NS}PlaceObject2').get('idref')]
    mask_width, mask_height = (int(value) / 20 for value in mask.get('bounds').split('x'))
    pieces, shapes = authored_primitives(base, [unnamed[2]], preserve_stroke_alpha=True)
    plain, left, top = rasterize(pieces)
    blurred, margin = premultiplied_box_blur(plain, CHAT_BLUR)
    layers['chatBlur'] = save('chat-blur.png', blurred, 'base', (left - margin, top - margin, *blurred.size),
                              sourceFrame=1, sourceDepths=[6], sourceShapes=shapes, sourceFilter=dict(blur=[CHAT_BLUR, CHAT_BLUR], quality=1))

    buttons = {key: states(STATE_NAMES.get(key, key), 'base', base.instance(name)) for key, name in BASE_BUTTONS.items()}
    expected_hits = {'code': [432, 524, 127.95, 23.95], 'deckBack': [8, 632, 15.95, 23.95], 'deckNext': [40, 632, 15.95, 23.95],
                     'chatOpen': [0, 480.05, 23.95, 63.95], 'chatClose': [-56, 480.05, 23.95, 63.95]}
    if {key: value['hit'] for key, value in buttons.items()} != expected_hits:
        raise ValueError('Unexpected original Raid base buttons')

    def slide(first, last):
        rows = []
        for _, placed in frames[first - 1:last]:
            by_depth = {int(node['depth']): node for node in placed}
            by_name = {node['name']: node for node in placed if 'name' in node}
            plate_x = pixels(by_depth[20])[0]
            if pixels(by_depth[4])[0] != plate_x:
                raise ValueError('Original Raid chat mask left its plate')
            rows.append(dict(plateX=plate_x, deckX=pixels(by_name['btn_deck_back'])[0] - 8, open='btn_chat_open' in by_name,
                             closeX=pixels(by_name['btn_chat_close'])[0] if 'btn_chat_close' in by_name else None))
        return rows

    chat = dict(frameRate=int(float(base.root.get('framerate'))),
                mask=[0, 0, mask_width, mask_height], open=slide(2, 10), close=slide(11, 20))
    if chat['open'][5]['plateX'] != 0 or chat['close'][-1]['plateX'] != -368 or chat['mask'] != [0, 0, 390, 153]:
        raise ValueError('Unexpected original Raid chat slide')

    world = movies['map']
    _, placed = next(timeline(world.root))
    plate, = (node for node in placed if 'name' not in node)
    layers['map'] = capture('map.png', 'map', [plate], sourceFrame=1, sourceDepths=[int(plate['depth'])])
    regions = []
    for name in MAP_NAMES:
        node = world.instance(name)
        shape = world.symbols[world.symbol(node).find(f'{NS}PlaceObject2').get('idref')]
        (left, top), (right, bottom) = (tuple(int(value) for value in corner.strip('()').split(','))
                                        for corner in shape.get('bounds').replace('),(', ');(').split(';'))
        x, y = pixels(node)
        # RaidMap reads the clip's x, y (its registration point) and its width and height.
        regions.append(dict(name=name, x=x, y=y, width=(right - left) / 20, height=(bottom - top) / 20,
                            left=x + left / 20, top=y + top / 20))

    panel = movies['list']
    _, placed = next(timeline(panel.root))
    plates = [node for node in placed if 'name' not in node]
    if [(int(node['depth']), panel.original_id(node)) for node in plates] != [(2, 1), (7, 7)]:
        raise ValueError('Unexpected original Raid list plate')
    layers['list'] = capture('list.png', 'list', plates, sourceFrame=1, sourceDepths=[2, 7])
    for key, name in LIST_BUTTONS.items():
        buttons[key] = states(LIST_STATE_NAMES[key], 'list', panel.instance(name))
    # btn_next is btn_back's button mirrored downwards (s1,-1) about y 120; its hit square is symmetric about the art.
    if (panel.instance('btn_next')['matrix'] != 's1.0,-1.0 t13200,2400' or buttons['listBack']['hit'] != [657, 37, 22, 22]
            or buttons['listNext']['hit'] != [657, 101, 22, 22] or buttons['listNext']['up']['y'] != 104):
        raise ValueError('Unexpected original Raid list page buttons')

    provenance = [dict(source=path, sourceSha256=sha256((PROJECT / path).read_bytes()).hexdigest())
                  for path in (RAID_BG, RAID_DECK, RAID_LIST)]
    index = dict(assetRevision=REVISION, stage=[760, 680], layers=layers, buttons=buttons, chat=chat,
                 map=dict(regions=regions),
                 list=dict(rows=5, rowY=40, rowHeight=16, labelHeight=20,
                           columns=dict(name=[23, 160], time=[196, 50], point=[261, 50], hp=[331, 130], rare=[479, 20],
                                        ap=[509, 20], finder=[549, 100]), hpYOffset=-2, gauge=[316, 53]),
                 count=dict(label=[430, 485, 50, 40], fontSize=40, letterSpacing=2, glow=dict(color='#000000', blur=1.5, strength=16)),
                 deck=dict(origin=[125, 475], name=[65, 635], halfOrigin=[425, 545], halfName=[435, 635], halfScale=.5,
                           slideMs=200, ease='ease-out-sine', disabledMultiplier=.3),
                 sources=provenance, files=files)
    manifest = output / 'index.json'
    temporary = output / '.index.tmp'
    temporary.write_text(json.dumps(index, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.replace(manifest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', required=True, type=Path)
    args = parser.parse_args()
    extract(args.assets, args.output, args.swfdump)
