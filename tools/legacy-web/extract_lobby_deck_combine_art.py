#!/usr/bin/env python3
"""Export the original TCN weapon synthesis panel, controls, and card faces."""

import argparse
from csv import DictReader
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from struct import pack, unpack_from
from subprocess import check_output
from tempfile import TemporaryDirectory
from zlib import crc32

from PIL import Image, ImageChops

from extract_battle_card_art import FFDEC_SHA256
from extract_character_card_art import DESCRIPTION_FONT_SHA, FONT_SHA, PROJECT, REVISION, font_subset
from extract_lobby_library_art import button_hit, button_records
from extract_quest_detail_art import (TWIPS, Movie, authored_primitives, nested_tags, png_bytes, rasterize,
                                     timeline, translation)
from extract_quest_hit_art import bits, swf_tag
from source_stage_art import tags


PINS = {
    'background': ('data/image/compo/compo_bg_ch.swf', 'a007f00ddd491d9e1562374e989a2cb6676d2ac80f7eb9606428829ffa6b9ecf'),
    'materials': ('data/image/compo/compo_detail_ch.swf', '7ad09466bf6e4875c4049687e5ed2265ae2344d9552279295f6569ab243903b8'),
    'result': ('data/image/compo/compo_result_ch.swf', '0cf961293db979bb37f26d72c0ffd13a4bc48dd968d8529990ba4df95eeb8c7b'),
    'marks': ('data/image/compo/compo_result_mark.swf', 'd280383c9784e3c2886a88798ada12ac1c42359fd7aae588f1e107b1b743da5e'),
    'combined': ('data/image/weapon_cardframe.swf', '1b5953c92d6e9e323a204b09ce5f96e0092935434a5d1e6a4522cd1468eea649'),
    'weaponPassive': ('data/image/icon_p_skill.swf', 'e864bcf19d715a59d25856c9fdd6b4b4cf3210c806fd3aa0505b7d88e1ef04be'),
    'levelUp': ('data/image/compo/compo_lvup.swf', 'f9ac1709e852afaa9812c16eba67ec7c76222be64c0471778e9419ed53c01d05'),
}

WEAPONS = {
    5000: ('item_b_m000.swf', 'f8f7676e9dae88ef72376b45dcb65bb3d0c8dc293fcf47cc7b5f69725291a060'),
    5025: ('item_b_n001.swf', '91d1cfa54abb63cca2157fae4a208b3b93058c76fc26a5ecab2950a9fea3dfb0'),
    9003: ('item_b_y021.swf', 'fdc7d22202b600c84398c71c6bcd59d3287698c0eb5a1df0c323fc1408169ccc'),
    9004: ('item_b_y011.swf', 'f828dcbbeb2a5e3e869c2a9e95a5e84a8573f9bdabffda6b018455784fba6cc8'),
    9005: ('item_b_y001.swf', '3aec9a9b67cf5d65e13b19428878444449ddb4da1d788d4a20f66892c12582b9'),
    10000: ('item_b_z001.swf', '02d8c93c6e033ff4e73a50b5710aee27aeb6dd92723ccd8ba713fd22de391aeb'),
}

MATERIAL_AREA_Y = 430
CARD_SIZE = (168, 240)
ICON_ORIGIN = (83, 100)  # WeaponCardClip._IMAGE_X/Y.
INNATE_ORIGIN = (4, 152)  # WeaponCardClip._ICON_X_LIST[0] and _ICON_Y.
LEVEL_UP_STOP = 50  # MainTimeline AS3 frame script.
LEVEL_UP_SPARKLE_STOPS = {12: 13, 21: 15}  # Linked sparkle child and parent AS3 frame scripts.
LEVEL_UP_X = -100  # CombineResultExp._LV_IMG_X.
FRAME_RATE = 24


def export_swf(source, viewport, records, frame_count):
    rect = [edge * TWIPS for edge in viewport]
    edge_bits = max(abs(edge) for edge in rect).bit_length() + 1
    body = bits([(edge_bits, 5), *((edge, edge_bits) for edge in rect)]) + pack('<HH', FRAME_RATE * 256, frame_count)
    body += b''.join(swf_tag(kind, data) for kind, data in records) + swf_tag(0)
    return b'FWS' + source.read_bytes()[3:4] + pack('<I', len(body) + 8) + body


def icon_export_viewport(source):
    # Export the original root frame with the WeaponCardClip registration instead
    # of its preview viewport. This retains all authored transforms around (0,0).
    x, y = ICON_ORIGIN
    width, height = CARD_SIZE
    records = list(tags(source))
    if sum(kind == 1 for kind, _ in records) != 1:
        raise ValueError(f'Expected a single original weapon icon frame in {source.name}')
    return export_swf(source, (-x, width - x, -y, height - y), records, 1)


def render_frames(source, directory, ffdec, selection):
    check_output(['java', '-Djava.awt.headless=true', f'-Duser.home={directory}', '-Xms8m', '-Xmx96m',
                  '-XX:ActiveProcessorCount=2', '-jar', ffdec, '-ignorebackground', '-select', selection,
                  '-onerror', 'abort', '-format', 'frame:png', '-export', 'frame', directory, source])


def render_frame(source, directory, ffdec):
    render_frames(source, directory, ffdec, '1')
    with Image.open(directory / '1.png') as image:
        frame = image.convert('RGBA')
    if frame.size != CARD_SIZE or not frame.getbbox():
        raise ValueError(f'Unexpected original weapon raster for {source.name}')
    return frame


def hold_sparkle(data):
    sprite, frame_count = unpack_from('<HH', data)
    stop = LEVEL_UP_SPARKLE_STOPS.get(sprite)
    if stop is None:
        return data
    if not stop <= frame_count <= LEVEL_UP_STOP:
        raise ValueError(f'Unexpected original Level Up sparkle duration for sprite {sprite}')

    # The static exporter does not execute stop() actions. Duplicate the stopped
    # display-list hold in this scratch SWF before rendering the root frames.
    body = bytearray(pack('<HH', sprite, LEVEL_UP_STOP))
    remaining = stop
    for kind, payload in nested_tags(data):
        body.extend(swf_tag(kind, payload))
        if kind == 1:
            remaining -= 1
            if remaining == 0:
                break
    if remaining:
        raise ValueError(f'Level Up sparkle stopped outside the authored sprite {sprite}')
    body.extend(swf_tag(1) * (LEVEL_UP_STOP - stop))
    return bytes(body) + swf_tag(0)


def render_level_up(source, ffdec):
    records = [(kind, hold_sparkle(data) if kind == 39 else data) for kind, data in tags(source)]
    frame_indices = [index for index, (kind, _) in enumerate(records) if kind == 1]
    if len(frame_indices) != 80:
        raise ValueError('Unexpected original Level Up root timeline')
    records = records[:frame_indices[LEVEL_UP_STOP - 1] + 1]
    # The left source marker is outside the 760px stage after the authored x offset.
    width, height = 760, 680
    viewport = (-LEVEL_UP_X, width, 0, height)
    with TemporaryDirectory() as scratch:
        directory = Path(scratch)
        render_source = directory / source.name
        render_source.write_bytes(export_swf(source, viewport, records, LEVEL_UP_STOP))
        render_frames(render_source, directory, ffdec, f'1-{LEVEL_UP_STOP}')
        paths = [directory / f'{number}.png' for number in range(1, LEVEL_UP_STOP + 1)]
        boxes = []
        for path in paths:
            with Image.open(path) as raw:
                if raw.mode != 'RGBA' or raw.size != (width + LEVEL_UP_X, height):
                    raise ValueError(f'Unexpected original Level Up raster dimensions for frame {path.name}')
                if box := raw.getbbox():
                    boxes.append(box)
        crop = (min(box[0] for box in boxes), min(box[1] for box in boxes),
                max(box[2] for box in boxes), max(box[3] for box in boxes))
        frames = []
        for path in paths:
            with Image.open(path) as raw:
                frames.append(raw.crop(crop))
    return frames, crop[:2]


def one_shot_apng(frames):
    artwork, holds = [], []
    for frame in frames:
        if artwork and not ImageChops.difference(artwork[-1], frame).getbbox(alpha_only=False):
            holds[-1] += 1
        else:
            artwork.append(frame)
            holds.append(1)
    buffer = BytesIO()
    artwork[0].save(buffer, format='PNG', save_all=True, append_images=artwork[1:], loop=1,
                    duration=[hold * 1000 / FRAME_RATE for hold in holds], disposal=0, blend=0, optimize=True)
    data = buffer.getvalue()
    result = bytearray(data[:8])
    cursor = 8
    frame = 0
    while cursor < len(data):
        size, = unpack_from('>I', data, cursor)
        end = cursor + size + 12
        chunk = data[cursor + 4:cursor + 8]
        if chunk == b'fcTL':
            control = data[cursor + 8:end - 4]
            control = control[:20] + pack('>HH', holds[frame], FRAME_RATE) + control[24:]
            result.extend(pack('>I', size) + chunk + control + pack('>I', crc32(chunk + control)))
            frame += 1
        else:
            result.extend(data[cursor:end])
        cursor = end
    with Image.open(BytesIO(result)) as animation:
        if frame != len(artwork) or animation.n_frames != len(artwork) or animation.info.get('loop') != 1:
            raise ValueError('Unexpected original Level Up encoded animation length')
        for index, original in enumerate(artwork):
            animation.seek(index)
            if animation.tobytes() != original.tobytes():
                raise ValueError(f'APNG changed the original Level Up frame {index + 1}')
    return bytes(result)


def shared_layer(directory, layer, *, dy=0):
    return {**layer, 'file': f'/source-login/{directory}/{layer["file"]}', 'y': layer['y'] + dy}


def synthesis_fonts(source, output, files):
    master = Path('app/server/data/csv/ja/WeaponCards.csv')
    csv = PROJECT / master
    card_ids = {1, *WEAPONS}
    artwork = {1: 'item_b_a000.swf', **{key: name for key, (name, _) in WEAPONS.items()}}
    glyphs = set(range(32, 127))
    with csv.open(encoding='utf-8-sig', newline='') as source_rows:
        rows = {int(row['id']): row for row in DictReader(source_rows)}
    for card_id in card_ids:
        row = rows[card_id]
        if row['image'] != artwork[card_id]:
            raise ValueError(f'Original synthesis icon reference changed for weapon {card_id}')
        for field in ('name', 'caption'):
            glyphs.update(ord(char) for char in row[f'{field}_tcn'] or row[field] if char.isprintable())
    text_sources = [{'source': master.as_posix(), 'sourceSha256': sha256(csv.read_bytes()).hexdigest(),
                     'cardIds': sorted(card_ids), 'fields': ['name_tcn', 'caption_tcn', 'passive_id']}]
    restrictions = {int(rows[card_id]['restriction']) for card_id in WEAPONS if rows[card_id]['restriction']}
    charactors = csv.with_name('Charactors.csv')
    with charactors.open(encoding='utf-8-sig', newline='') as source_rows:
        names = {int(row['id']): row['name_tcn'] for row in DictReader(source_rows)}
    for restriction in restrictions:
        glyphs.update(map(ord, names[restriction]))
    text_sources.append({'source': charactors.relative_to(PROJECT).as_posix(),
                         'sourceSha256': sha256(charactors.read_bytes()).hexdigest(),
                         'characterIds': sorted(restrictions), 'fields': ['name_tcn']})
    for name, label in (('CombineSetClip', '所持數x'), ('CombineResultExp', '剩餘:'),
                        ('CombineResult', '專用武器')):
        script = PROJECT / f'app/client/src/view/scene/edit/{name}.as'
        data = script.read_bytes()
        if label.encode() not in data:
            raise ValueError(f'Original synthesis label changed in {script.name}')
        glyphs.update(map(ord, label))
        text_sources.append({'source': script.relative_to(PROJECT).as_posix(),
                             'sourceSha256': sha256(data).hexdigest(), 'text': label})
    passive_ids = {int(rows[card_id]['passive_id']) for card_id in card_ids if rows[card_id]['passive_id']}
    passive_master = csv.with_name('PassiveSkills.csv')
    caption_glyphs = set()
    with passive_master.open(encoding='utf-8-sig', newline='') as source_rows:
        passives = {int(row['id']): row for row in DictReader(source_rows)}
    for passive_id in passive_ids:
        row = passives[passive_id]
        name = row['name_tcn'] or row['name']
        # Ruby expands the localized placeholders; the result Text replaces the first |.
        caption = row['caption_tcn'] or row['caption']
        caption = caption.replace('__POW__', row['pow']).replace('__NAME__', name.replace('+', ''))
        glyphs.update(map(ord, name))
        caption_glyphs.update(ord(char) for char in caption.replace('|', '\n', 1) if char.isprintable())
    passive_source = {
        'source': passive_master.relative_to(PROJECT).as_posix(),
        'sourceSha256': sha256(passive_master.read_bytes()).hexdigest(),
        'passiveIds': sorted(passive_ids),
    }
    text_sources.append({**passive_source, 'fields': ['name_tcn']})

    def publish(filename, font, source_name, digest, coverage, corpus):
        data, provenance = font_subset(font, filename, source_name, digest, coverage, corpus)
        if provenance['missingGlyphs']:
            raise ValueError(f'Original synthesis font lacks {provenance["missingGlyphs"]}')
        provenance['licenseFile'] = '../card-art/FONT-LICENSE.txt'
        (output / filename).write_bytes(data)
        files[filename] = provenance
        return filename

    return {
        'file': publish('synthesis-mincho.woff', source, 'wt004.ttf', FONT_SHA, glyphs, text_sources),
        'captionFile': publish(
            'synthesis-passive-caption.woff', source.with_name('cwming.ttf'), 'cwming.ttf', DESCRIPTION_FONT_SHA,
            caption_glyphs,
            [{**passive_source, 'fields': ['caption_tcn', 'name_tcn', 'pow']}],
        ),
    }


def extract(assets, output, swfdump, mincho_font, ffdec):
    if sha256(ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Expected ffdec.jar from the JPEXS 26.6.0 release')
    output.mkdir(parents=True, exist_ok=True)
    files = {}

    def load(pin):
        return Movie(assets, Path(pin[0]).stem, swfdump, pin=pin, dump_options=())

    def publish(name, movie, image, x, y, *, encoded=None, **selectors):
        file = f'{name}.png'
        data = png_bytes(image) if encoded is None else encoded
        (output / file).write_bytes(data)
        files[file] = {'source': movie.path.as_posix(), 'sourceSha256': movie.digest, **selectors,
                       'sha256': sha256(data).hexdigest()}
        return {'file': file, 'x': round(x, 4), 'y': round(y, 4), 'width': image.width, 'height': image.height}

    def draw(name, movie, nodes, **selectors):
        pieces, shapes = authored_primitives(movie, nodes, preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces)
        return publish(name, movie, image, x, y, sourceShapes=shapes,
                       sourceBitmaps=sorted({part.bitmap_id for part in pieces if part.bitmap_id is not None}),
                       **selectors)

    def button(name, movie, node, frame):
        record_sets = {}
        skins = {}
        for state in ('up', 'over', 'down'):
            records = button_records(movie, node, state)
            if not records:
                raise ValueError(f'Missing {state} state for original synthesis control {name}')
            same = next((key for key, layers in record_sets.items() if layers == records), None)
            if same:
                skins[state] = skins[same]
                files[skins[state]['file']]['sourceStates'].append(state)
                continue
            skins[state] = draw(f'{name}-{state}', movie, [node | {'buttonState': state}],
                                 sourceInstance=node['name'], sourceFrame=frame,
                                 sourceButton=movie.original_id(node), sourceStates=[state])
            record_sets[state] = records
        return dict(skins, hit=button_hit(movie, node))

    movies = {name: load(pin) for name, pin in PINS.items()}
    background = movies['background']
    weapon_board = list(timeline(background.root))[1][1]
    backdrop_depths = {'1', '2', '4'}
    backdrop = [node for node in weapon_board if node['depth'] in backdrop_depths]
    layers = {'background': draw('synthesis-background', background, backdrop, sourceFrame=2,
                                  sourceDepths=[1, 2, 4])}
    submit = next(node for node in weapon_board if node.get('name') == 'btn_comp')
    buttons = {'combine': button('combine', background, submit, 2)}

    detail = movies['materials']
    detail_parent = detail.instance('compo_detail')
    detail_frame, detail_nodes = detail.frame(detail_parent, 1)
    placement = {'matrix': f't0,{MATERIAL_AREA_Y * TWIPS}'}
    detail_nodes = [detail.offset(node, placement) for node in detail_nodes]
    layers['materials'] = draw('synthesis-materials', detail, [node for node in detail_nodes if not node.get('name')],
                               sourceInstance='compo_detail', sourceSprite=detail.original_id(detail_parent),
                               sourceFrame=detail_frame, sourceStageOffset=[0, MATERIAL_AREA_Y])
    named = {node['name']: node for node in detail_nodes if node.get('name')}
    buttons['reset'] = button('reset', detail, named['btn_reset'], detail_frame)

    def quantity(name, suffix, artwork=None):
        nodes = [named[f'btn_{letter}_{suffix}'] for letter in 'abcde']
        artwork = nodes[0] if artwork is None else artwork
        symbol = detail.original_id(artwork)
        if any(detail.original_id(node) != symbol for node in nodes):
            raise ValueError(f'Original synthesis quantity control is no longer the same symbol for {name}')
        return nodes

    up_nodes = quantity('increase', '1_u')
    down_nodes = quantity('decrease', '1_d')
    ten_up_nodes = quantity('increaseTen', '10_u', up_nodes[0])
    ten_down_nodes = quantity('decreaseTen', '10_d', down_nodes[0])
    up_art = button('quantity-increase', detail, up_nodes[0], detail_frame)
    down_art = button('quantity-decrease', detail, down_nodes[0], detail_frame)

    def repeat_button(art, origin, nodes):
        origin_x, origin_y = translation(origin['matrix'])
        placements = []
        for node in nodes:
            x, y = translation(node['matrix'])
            layers = {state: dict(skin, x=round(skin['x'] + (x - origin_x) / TWIPS, 4),
                                  y=round(skin['y'] + (y - origin_y) / TWIPS, 4))
                      for state, skin in art.items() if state != 'hit'}
            placements.append(dict(layers, hit=button_hit(detail, node)))
        return placements

    buttons['quantity'] = {
        'increase': repeat_button(up_art, up_nodes[0], up_nodes),
        'decrease': repeat_button(down_art, down_nodes[0], down_nodes),
        'increaseTen': repeat_button(up_art, up_nodes[0], ten_up_nodes),
        'decreaseTen': repeat_button(down_art, down_nodes[0], ten_down_nodes),
    }

    result = movies['result']
    result_nodes = next(timeline(result.root))[1]
    layers['result'] = draw('synthesis-result', result, [node for node in result_nodes if node['depth'] == '1'],
                            sourceFrame=1, sourceDepth=1)
    buttons['resultOk'] = button('result-ok', result, result.instance('btn_ok'), 1)

    def result_slot(name):
        node = result.instance(name)
        frame, contents = result.frame(node, 1)
        return draw(f'result-{name.replace("_", "-")}', result, contents, sourceInstance=name,
                     sourceSprite=result.original_id(node), sourceFrame=frame)

    result_slots = {'normal': [result_slot(f'skill_{letter}') for letter in 'abc'],
                    'unique': result_slot('skill_u')}
    marks = movies['marks']
    mark_frames = list(timeline(marks.root))
    result_marks = {name: draw(f'result-mark-{name}', marks, mark_frames[number - 1][1], sourceFrame=number)
                    for number, name in enumerate(('up', 'down', 'plus'), 1)}

    growth_directory = 'lobby-deck-growth-art'
    growth = json.loads((PROJECT / 'source-login' / growth_directory / 'index.json').read_text())
    layers['numbers'] = shared_layer(growth_directory, growth['layers']['numbers'], dy=MATERIAL_AREA_Y - 304)
    layers['presentation'] = shared_layer(growth_directory, growth['layers']['result'])
    buttons['presentationOk'] = {state: shared_layer(growth_directory, item) if state != 'hit' else item
                                 for state, item in growth['buttons']['ok'].items()}

    combined = movies['combined']
    combined_nodes = next(timeline(combined.root))[1]
    combined_max = 2
    max_node = next(node for node in combined_nodes if node.get('name') == 'max')
    if combined.frame(max_node, 1)[1] != combined.frame(max_node, combined_max)[1]:
        raise ValueError('The exported original weapon frame must depict the default base v=2')
    # Use the pinned renderer for the authored LINESTYLE2 paths and stroke caps.
    renderer = {'renderer': 'JPEXS FFDec 26.6.0', 'rendererSha256': FFDEC_SHA256}
    with TemporaryDirectory() as scratch:
        frame = render_frame(combined.source, Path(scratch), ffdec)
    combined_frame = publish('combined-frame-max2', combined, frame, 0, 0, sourceFrame=1,
                             sourceNestedFrames={'max': combined_max}, **renderer)

    shop_directory = 'lobby-shop-art'
    shop = json.loads((PROJECT / 'source-login' / shop_directory / 'index.json').read_text())
    icons = {'item_b_a000.swf': shared_layer(shop_directory, shop['weapons']['item_b_a000.swf'])}
    for card_id, (filename, digest) in WEAPONS.items():
        icon = load((f'public/image/card_weapon/{filename}', digest))
        with TemporaryDirectory() as scratch:
            directory = Path(scratch)
            source = directory / filename
            source.write_bytes(icon_export_viewport(icon.source))
            frame = render_frame(source, directory, ffdec)
        left, top, right, bottom = frame.getbbox()
        if left == 0 or top == 0 or right == frame.width or bottom == frame.height:
            raise ValueError(f'Original synthesis icon {filename} extends outside its card viewport')
        piece = frame.crop((left, top, right, bottom))
        icons[filename] = publish(f'weapon-{card_id}', icon, piece, left - ICON_ORIGIN[0], top - ICON_ORIGIN[1],
                                  sourceFrame=1, sourceWeaponId=card_id, sourceCardOrigin=ICON_ORIGIN, **renderer)
    # A master passive makes WeaponCardClip call changePassiveNo(0), whose
    # WeaponCardPassiveSkillIcon timeline selects frame 1 without a use count.
    passive = movies['weaponPassive']
    _, innate_nodes = next(timeline(passive.root))
    innate = draw('weapon-passive-innate', passive, innate_nodes, sourceFrame=1, sourceCardOrigin=INNATE_ORIGIN)
    card = {'normalFrame': shared_layer(shop_directory, shop['cardFrames']['0']),
            'frames': {combined_max: combined_frame}, 'icons': icons, 'passiveIcons': {'innate': innate},
            'width': CARD_SIZE[0], 'height': CARD_SIZE[1]}

    level_up = movies['levelUp']
    frames, (x, y) = render_level_up(level_up.source, ffdec)
    animation = publish('synthesis-level-up', level_up, frames[0], x, y, encoded=one_shot_apng(frames),
                        sourceFrames=[1, LEVEL_UP_STOP], sourceFrameRate=FRAME_RATE,
                        sourceNestedStopFrames=LEVEL_UP_SPARKLE_STOPS, sourceStageOffset=[LEVEL_UP_X, 0], **renderer)
    animation.update(frames=LEVEL_UP_STOP, frameRate=FRAME_RATE)

    manifest = {'assetRevision': REVISION, 'assetRepository': 'https://github.com/ni-light/Unlight-Images',
                'assetLicense': 'CC-BY-ND-4.0', 'stage': [760, 680], 'layers': layers, 'buttons': buttons,
                'card': card, 'resultMarks': result_marks, 'resultSlots': result_slots, 'effects': {'levelUp': animation},
                'font': synthesis_fonts(mincho_font, output, files), 'files': files}
    (output / 'index.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', type=Path, required=True)
    parser.add_argument('--mincho-font', type=Path, required=True)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    extract(args.assets, args.output, args.swfdump, args.mincho_font, args.ffdec)


if __name__ == '__main__':
    main()
