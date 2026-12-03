#!/usr/bin/env python3
"""Export DeckEditView's original Traditional Chinese background and control skins."""

import argparse
from csv import DictReader
from hashlib import sha256
import json
from pathlib import Path
import re

from extract_character_card_art import FONT_SHA, font_subset
from extract_quest_detail_art import (Movie, Primitive, TWIPS, authored_primitives, bitmap_rectangle,
                                      png_bytes, rasterize, shape_paths, timeline, translation)


SOURCE = (
    'data/image/edit/edit_deck_base_cost_ch.swf',
    'b719c47cc403f375183d50593fa7e8b137faa165a72bfbbb91e8ac3229dca28c',
)
DECK_CASE = (
    'data/image/edit/deckcase.swf',
    'c83956fccb6585eeaf38aa4a5b8d0fe087b54b043ae9e03bea1dc2c9dc827586',
)
WEAPON_208 = (
    'public/image/card_weapon/item_g_a001.swf',
    '033a6e30c86c278e00024532b271530e3f9ed95802ae596c286b30a47e00b1a6',
)
BUTTONS = {
    'previous': 'back', 'next': 'next', 'delete': 'deckdelete',
    # BG.as swaps the instance names in its binder navigation getters.
    'binder-prev': 'binder_prev', 'binder-next': 'binder_next',
    'character': 'btn_bookchara', 'monster': 'btn_bookmon', 'weapon': 'btn_bookequip',
    'event': 'btn_bookevent', 'other': 'btn_bookother',
    # DataArea shows it for a character card whose story exists (DeckEditView sets it on the character area).
    'story': 'story',
    # Shown with the copy ticket count for a character under rarity 6 while the avatar holds a copy ticket.
    'dupe': 'btn_dupe',
}


def extract(assets, swfdump, output):
    movie = Movie(assets, 'edit_deck_base_cost_ch', swfdump, pin=SOURCE)
    # Flex's -encode mode rejects the byte-identical over/down bitmap definitions.
    case = Movie(assets, 'deckcase', swfdump, pin=DECK_CASE, dump_options=())
    output.mkdir(parents=True, exist_ok=True)
    provenance = {}

    def render(name, nodes, *, extra=(), **source):
        pieces, shapes = authored_primitives(movie, nodes, preserve_stroke_alpha=True)
        image, x, y = rasterize([*extra, *pieces])
        return publish(name, image, x, y, **source, shapes=shapes)

    def publish(name, image, x, y, **source):
        file = f'{name}.png'
        data = png_bytes(image)
        (output / file).write_bytes(data)
        provenance[file] = {**source, 'sha256': sha256(data).hexdigest()}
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

    # Keep the three bitmap layers separate until applying the slot case's inherited alpha.
    _, case_layers = next(timeline(case.root))

    def positioned_bitmap(node):
        shape = case.symbol(node)
        (fill, path), = shape_paths(shape)
        bitmap_id = fill.attrib['idref']
        image = case.bitmap(bitmap_id)
        if fill.attrib['type'] != '65' or fill.attrib['matrix'] != 's20.0,20.0 t0,0' or bitmap_rectangle(path) != (
            0, 0, image.width * TWIPS, image.height * TWIPS,
        ):
            raise ValueError('Unexpected bitmap placement in the original deck case')
        x, y = translation(node['matrix'])
        return image, x // TWIPS, y // TWIPS, case.binary_ids[bitmap_id], case.original_id(node)

    def half_alpha(image):
        result = image.copy()
        result.putalpha(image.getchannel('A').point(lambda value: (value + 1) // 2))
        return result

    paper, paper_x, paper_y, paper_bitmap, paper_shape = positioned_bitmap(next(node for node in case_layers if node['depth'] == '1'))
    # DeckCase.as adds listeners to these SimpleButtons on every displayed case.
    # The regular art already includes up; paint only the state that replaces it.
    case_tabs = {}
    for depth, (name, instance) in enumerate([('character', 'tab_chara'), ('weapon', 'tab_equip'), ('event', 'tab_event')], 2):
        node = case.instance(instance)

        def state_bitmap(state):
            button, = case.state(node, state)
            return positioned_bitmap(button)

        over, x, y, bitmap, shape = state_bitmap('over')
        down, down_x, down_y, down_bitmap, down_shape = state_bitmap('down')
        if (x, y, over.size, over.tobytes()) != (down_x, down_y, down.size, down.tobytes()):
            raise ValueError(f'Original over and down case artwork differs for {instance}')
        case_tabs[name] = publish(f'case-{name}-over', over, x, y, source=DECK_CASE[0], sourceSha256=DECK_CASE[1],
                                  instance=instance, states=['over', 'down'], bitmaps=[bitmap, down_bitmap],
                                  shapes=[shape, down_shape])
        tab_base, base_x, base_y, base_bitmap, base_shape = positioned_bitmap(
            next(layer for layer in case_layers if layer['depth'] == str(depth)),
        )
        up, up_x, up_y, up_bitmap, up_shape = state_bitmap('up')
        if (base_x, base_y, tab_base.size) != (x, y, over.size) or (up_x, up_y, up.size) != (x, y, over.size):
            raise ValueError(f'Original tab layers no longer align for {instance}')
        offset_x, offset_y = x - paper_x, y - paper_y
        underlay = half_alpha(paper.crop((offset_x, offset_y, offset_x + over.width, offset_y + over.height)))
        underlay.alpha_composite(half_alpha(tab_base))
        slot_tabs = {}
        for state, button, button_bitmap, button_shape in [('up', up, up_bitmap, up_shape), ('over', over, bitmap, shape)]:
            image = underlay.copy()
            image.alpha_composite(half_alpha(button))
            slot_tabs[state] = publish(f'slot-case-{name}-{state}', image, x, y,
                                       source=DECK_CASE[0], sourceSha256=DECK_CASE[1], instance=instance, state=state,
                                       alpha=0.5, bitmaps=[paper_bitmap, base_bitmap, button_bitmap],
                                       shapes=[paper_shape, base_shape, button_shape])
        case_tabs[name]['slot'] = slot_tabs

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
        'volumes': volumes, 'buttons': buttons, 'caseTabs': case_tabs, 'files': provenance,
    }
    (output / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')


def extract_slot_font(source, output):
    project = Path(__file__).resolve().parents[2]
    glyphs = set()
    text_sources = []
    for master, card_ids in [('WeaponCards', {1, 2, 208}), ('EventCards', {1, 9, 17})]:
        path = Path(f'app/server/data/csv/ja/{master}.csv')
        with (project / path).open(encoding='utf-8-sig', newline='') as source_rows:
            rows = {int(row['id']): row for row in DictReader(source_rows)}
        for card_id in card_ids:
            row = rows[card_id]
            for field in ['name', 'caption']:
                glyphs.update(ord(char) for char in row[f'{field}_tcn'] or row[field] if char.isprintable())
        text_sources.append({'source': path.as_posix(), 'sourceSha256': sha256((project / path).read_bytes()).hexdigest(),
                             'cardIds': sorted(card_ids), 'fields': ['name_tcn', 'caption_tcn']})
    name = 'slot-mincho.woff'
    data, provenance = font_subset(source, name, 'wt004.ttf', FONT_SHA, glyphs, text_sources)
    if provenance['missingGlyphs']:
        raise ValueError(f'Original Deck font lacks {provenance["missingGlyphs"]}')
    provenance['licenseFile'] = '../card-art/FONT-LICENSE.txt'
    (output / name).write_bytes(data)
    return name, provenance


def extract_slot_cards(assets, swfdump, output, mincho_font):
    output.mkdir(parents=True, exist_ok=True)
    files = {}

    def draw(file, source, nodes, frame, **metadata):
        pieces, shapes = authored_primitives(source, nodes, preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces)
        data = png_bytes(image)
        (output / file).write_bytes(data)
        files[file] = {
            'source': source.path.as_posix(), 'sourceSha256': source.digest, 'sourceFrame': frame,
            'shapes': shapes, 'sha256': sha256(data).hexdigest(), **metadata,
        }
        return {'file': file, 'x': x, 'y': y, 'width': image.width, 'height': image.height}

    stage = Movie(assets, 'edit_deck_base_cost_ch', swfdump, pin=SOURCE)
    parameter = stage.instance('parameter')
    weapon_frame, nodes = stage.frame(parameter, 'equip')
    event_frame, event_nodes = stage.frame(parameter, 'event')
    if nodes != event_nodes:
        raise ValueError('Deck equipment and event parameter frames no longer share the same display list')
    panel = draw('slot-parameters.png', stage, nodes, weapon_frame, sourceInstance='parameter', sourceLabel='equip',
                 alternateSourceFrame=event_frame, alternateSourceLabel='event')
    details = {'weapon': panel, 'event': panel}

    weapon = Movie(assets, Path(WEAPON_208[0]).stem, swfdump, pin=WEAPON_208)
    _, layers = next(timeline(weapon.root))
    silhouette = draw('slot-weapon-208.png', weapon, layers, 1, sourceWeaponId=208)
    font, provenance = extract_slot_font(mincho_font, output)
    files[font] = provenance
    index = {'details': details, 'weapons': {Path(WEAPON_208[0]).name: silhouette}, 'files': files}
    (output / 'slot-cards.json').write_text(json.dumps(index, ensure_ascii=False, indent=2) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', required=True, type=Path)
    parser.add_argument('--slot-cards-only', action='store_true', help='export weapon/event art and parameter frames')
    parser.add_argument('--mincho-font', type=Path, help='original wt004.ttf for the weapon/event card text')
    args = parser.parse_args()
    if args.slot_cards_only:
        if not args.mincho_font:
            parser.error('--slot-cards-only requires --mincho-font')
        extract_slot_cards(args.assets, args.swfdump, args.output, args.mincho_font)
    else:
        extract(args.assets, args.swfdump, args.output)


if __name__ == '__main__':
    main()
