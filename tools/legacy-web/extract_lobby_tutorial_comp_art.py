#!/usr/bin/env python3
"""Render the original Traditional Chinese Weapon Synthesis lobby tutorial."""
import argparse
from functools import partial
from hashlib import sha256
import json
from math import ceil, floor, lcm
from pathlib import Path
from struct import pack, unpack_from
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory
from zlib import compress, decompress

from PIL import Image

from extract_item_inventory_art import Bits
from extract_lobby_tutorial_change_bonus_art import combined_regions, hold_layers, hold_regions
from extract_lobby_tutorial_entrance_art import MOVIE_STAGE, VIEWPORT, controls, get_sprite
from extract_lobby_tutorial_event_art import ENTRANCE_ART, original_opacity
from extract_lobby_tutorial_quest_art import quest_motion, verify_persistent_clip
from extract_onboarding_tutorial_art import (
    FFDEC_SHA256, FRAME_RATE, STAGE, export_swf, load, publish_animation, publish_layer,
)
from extract_onboarding_tutorial_battle_art import compact_still
from extract_onboarding_tutorial_battle_hold_art import (
    DETACHED_TAGS, animated_region, authored_sprite_tag, compose_preview, depth_of, difference, encode_matrix, phase_sheet,
    placement, raster_plane, render, snapshot, timeline,
)
from source_stage_art import tags

SOURCE = 'public/image/tutorial/tut_comp_ch.swf'
SOURCE_SHA256 = '791e32ea29259da307c90a740bbfdd7acc4972068746a258492dfa17a3e996d0'
LABELS = {'gousei_outline': 1, 'root': 109, 'gousei_synthesis': 117, 'gousei_crest': 462}
STOPS = (35, 56, 94, 116, 149, 171, 227, 255, 271, 299, 324, 376, 404, 429, 445, 461,
         484, 508, 524, 548, 603, 636, 652, 668)
EXIT_ID, EXIT_DEPTH, CUE_ID, CONTINUE_ID, CONTINUE_DEPTH = 17, 37, 36, 29, 43
MENU_ID, MENU_PULSE_ID = 79, 77
BINDER_FRAME, BINDER_DEPTH = 105, 14
MENU_FRAME, MENU_ENABLED, MENU_STOP = 107, 114, 116
MENU_PULSE_RECORD = bytes.fromhex('01 4d 00 02 00 0c a2 80 04')
MENU = {
    'synthesis': ('卡片的複製詳細說明', 17, [568.05, 107, 161.95, 18.95], LABELS['gousei_synthesis']),
    'crest': ('專用強化武器詳細說明', 14, [568.05, 203, 161.95, 18.95], LABELS['gousei_crest']),
}
EXIT_RECORDS = tuple(bytes.fromhex(record) for record in (
    '01 0a 00 02 00 00 04', '01 06 00 01 00 00 04',
    '0f 0c 00 04 00 15 92 2a 80 04', '01 0e 00 05 00 15 73 6d 40 04',
))
HOLD_PERIODS = {50: 12, 55: 12, 65: 24, 91: 40, 94: 24, 107: 12, 128: 24, 135: 40, 161: 24}
PERSISTENT = ((429, 461, 14), (636, 668, 21))
SYNTH_HIT = [672, 552, 80 * 65577 / 65536, 63 * 65588 / 65536]
ACTIONS = {
    56: (41, 12, [589.55, 279.55, 151, 59], '升級'),
    227: (105, 14, SYNTH_HIT, '進行合成'),
    376: (105, 15, SYNTH_HIT, '進行合成'),
    603: (105, 15, SYNTH_HIT, '進行合成'),
}
# Flash samples the top-left texel in each 2×2 block for these two
# fixed integer-position half-scale Binder placements.
EVEN_TEXEL_CARDS = {(18, 83, 172), (19, 116, 325)}
ACTION_STATES = {
    41: (bytes.fromhex('01 26 00 01 00 00 04'), bytes.fromhex('0e 28 00 02 00 00 04')),
    105: (bytes.fromhex('01 66 00 01 00 00 04'), bytes.fromhex('0e 68 00 01 00 00 04')),
}


def indexed_bitmap_shapes(records):
    bitmaps = {unpack_from('<H', data)[0]: data for kind, data in records if kind == 20 and data[2] == 3}
    shapes = {}
    for kind, data in records:
        if kind != 2:
            continue
        reader = Bits(data[2:])
        reader.rect()
        fill = 2 + reader.byte_offset()
        if data[fill:fill + 2] != b'\x01\x43':
            continue
        reference = fill + 2
        bitmap = bitmaps.get(unpack_from('<H', data, reference)[0])
        transform = Bits(data[reference + 2:])
        transform.matrix()
        if bitmap is not None and data[reference + 2 + transform.byte_offset()] == 0:
            shapes[unpack_from('<H', data)[0]] = data, reference, bitmap
    return shapes


def bitmap_opacity(row, shapes):
    if not row['color'] or row['symbol'] not in shapes:
        return None
    transform = Bits(row['color'])
    add, multiply, width = transform.read(1), transform.read(1), transform.read(4)
    if add or not multiply or [transform.read(width, True) for _ in range(3)] != [256] * 3:
        return None
    opacity = transform.read(width, True)
    return opacity if 0 <= opacity < 256 else None


def opacity_art(shape, reference, bitmap, opacity, even_texels, bitmap_id, shape_id):
    # Preserve the shape, bitmap stride and placement. The temporary
    # Lossless2 palette carries authored opacity in premultiplied RGBA.
    count = bitmap[7] + 1
    pixels = decompress(bitmap[8:])
    alpha = round(opacity * 255 / 256)
    channels, indices = pixels[:count * 3], pixels[count * 3:]
    palette = b''.join(bytes((round(r * alpha / 255), round(g * alpha / 255),
                              round(b * alpha / 255), alpha))
                       for r, g, b in zip(channels[::3], channels[1::3], channels[2::3]))
    if even_texels:
        width, height = unpack_from('<HH', bitmap, 3)
        if width % 2 or height % 2:
            raise ValueError('Unexpected bounds of half-scale Binder texture')
        stride = (width + 3) & ~3
        aligned = bytearray(indices)
        for row in range(height):
            offset = (row & ~1) * stride
            sampled = indices[offset:offset + width:2]
            # FFDec rounds the half-scale lookup differently from Flash.
            # Either address in the block should read Flash's chosen texel.
            start, end = row * stride, row * stride + width
            aligned[start:end:2] = sampled
            aligned[start + 1:end:2] = sampled
        indices = aligned
    image = pack('<H', bitmap_id) + bitmap[2:8] + compress(palette + indices)
    surface = pack('<H', shape_id) + shape[2:reference] + pack('<H', bitmap_id) + shape[reference + 2:]
    return (36, image), (2, surface)


def preserve_indexed_opacity(authored):
    # FFDec drops pure alpha ColorTransforms on these clipped indexed
    # bitmap fills. Bake the authored multiplier into temporary definitions
    # and replay exactly the original depth, matrix and frame placements.
    shapes = indexed_bitmap_shapes(authored)
    display, variants, replaced = {}, {}, set()
    frame = 1
    for kind, data in authored:
        depth = depth_of(kind, data)
        if kind in (26, 70):
            row = placement(kind, data, display.get(depth, {}), frame)
            display[depth] = row
            opacity = bitmap_opacity(row, shapes)
            if opacity is not None or depth in replaced:
                if kind != 26 or data[0] & ~0x0f:
                    raise ValueError(f'Unexpected indexed bitmap placement at frame {frame}, depth {depth}')
                symbol = row['symbol']
                color = row['color'] or b'\x04'
                if opacity is not None:
                    even_texels = (depth, symbol, row['placed']) in EVEN_TEXEL_CARDS
                    if even_texels and row['matrix'] != ((32768, 32768), (0, 0), (4000, 1100)):
                        raise ValueError(f'Unexpected original half-scale Binder transform at frame {frame}')
                    key = symbol, opacity, even_texels
                    if key not in variants:
                        bitmap_id = 0xf000 + 2 * len(variants)
                        shape_id = bitmap_id + 1
                        yield from opacity_art(*shapes[symbol], opacity, even_texels, bitmap_id, shape_id)
                        variants[key] = shape_id
                    symbol, color = variants[key], b'\x04'
                    replaced.add(depth)
                else:
                    replaced.discard(depth)
                data = pack('<BHH', 0x0e | (data[0] & 1), depth, symbol) + encode_matrix(row['matrix']) + color
        elif kind == 28:
            display.pop(depth, None)
            replaced.discard(depth)
        yield kind, data
        frame += kind == 1


def detached(row):
    return row.get('symbol') == CUE_ID or (
        row.get('symbol') == MENU_ID and row['placed'] >= BINDER_FRAME
    )


def root_records(authored):
    records, ends, labels, display = [], [], {}, {}
    for kind, data in preserve_indexed_opacity(authored):
        depth = depth_of(kind, data)
        if depth in (EXIT_DEPTH, CONTINUE_DEPTH):
            continue
        if kind in (26, 70):
            before = display.get(depth, {})
            row = placement(kind, data, before, len(ends) + 1)
            display[depth] = row
            if detached(row):
                if before and not detached(before):
                    records.append((28, pack('<H', depth)))
                continue
        if kind == 28 and detached(display.pop(depth, {})):
            continue
        if kind == 43:
            labels[data.rstrip(b'\0').decode('ascii')] = len(ends) + 1
        records.append((kind, data))
        if kind == 1:
            ends.append(len(records))
    if labels != LABELS or len(ends) != STOPS[-1]:
        raise ValueError('Unexpected original Weapon Synthesis timeline')
    return records, ends


def exact_controls(source, records, java, scratch, output, files):
    path = scratch / 'controls'
    path.mkdir()
    local = {}
    button, cue = controls(source, records, java, path, partial(publish_layer, path, local),
                           partial(publish_animation, path, local), frame_count=STOPS[-1], pieces=EXIT_RECORDS)
    shared = json.loads((ENTRANCE_ART / 'topic-7.json').read_text())['files']
    names = {}
    for name, digest in local.items():
        data = (path / name).read_bytes()
        if shared.get(name) == digest and (ENTRANCE_ART / name).read_bytes() == data:
            target = name
        else:
            target = name.replace('entrance-', 'comp-', 1)
        destination = output / target
        if target != name or not destination.exists():
            destination.write_bytes(data)
        elif destination.read_bytes() != data:
            raise ValueError(f'Existing shared tutorial art differs: {target}')
        files[target] = digest
        names[name] = target
    for layer in (button['up'], button['over'], button['down'], *button['pulse'].values(), cue['strip']):
        layer['file'] = names.get(layer['file'], layer['file'])
    return button, cue


def original_outer(display, button):
    dormant = [784.1, 577.1, 80.4, 80.4]
    active = [671.8, 567.8, 80.4, 80.4]
    for frame, rows in display.items():
        original = rows[EXIT_DEPTH]
        center = (14240, 12160) if 108 <= frame <= 116 else (16486, 12346)
        if (original['symbol'], original['matrix'][2], original_opacity(original)) != (EXIT_ID, center, 256):
            raise ValueError(f'Unexpected original Weapon Synthesis Exit at frame {frame}')
    return button | dict(hit=dormant, depth=EXIT_DEPTH), [dict(frame=108, hit=active), dict(frame=117, hit=dormant)]


def menu_controls(source, definitions, java, scratch, output, files, display):
    stripped = []
    for kind, data in definitions:
        if kind == 34 and unpack_from('<H', data)[0] == MENU_ID:
            if data[3:5] != b'\0\0' or data.count(MENU_PULSE_RECORD) != 1:
                raise ValueError('Unexpected original Weapon Synthesis option layers')
            data = data.replace(MENU_PULSE_RECORD, b'', 1)
        stripped.append((kind, data))
    movie = scratch / 'menu.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, [*stripped, (1, b'')], 1))
    buttons, sprites = scratch / 'buttons', scratch / 'sprites'
    run([*java, '-selectid', str(MENU_ID), '-format', 'button:png', '-export', 'button', buttons, movie],
        check=True, stdout=DEVNULL)
    run([*java, '-selectid', str(MENU_PULSE_ID), '-select', f'{MENU_PULSE_ID}:1-35',
         '-format', 'sprite:png', '-export', 'sprite', sprites, source], check=True, stdout=DEVNULL)
    folder = buttons / f'DefineButton2_{MENU_ID}'
    up, over, down = (load(folder / filename) for filename in ('1_up.png', '2_over.png', '3_down.png'))
    if any(image.size != (162, 19) for image in (up, over, down)):
        raise ValueError('Unexpected original Weapon Synthesis menu button bounds')
    publish = partial(publish_layer, output, files)
    over_layer = publish('comp-menu-over.png', over)
    pulse = get_sprite(sprites, MENU_PULSE_ID, 35)
    offset = dict(x=.95, y=1)
    art = dict(up=publish('comp-menu-up.png', up), over=over_layer,
               down=over_layer if down.tobytes() == over.tobytes() else publish('comp-menu-down.png', down),
               pulse=dict(still=publish('comp-menu-pulse.png', pulse[0]) | offset,
                          atlas=phase_sheet(output, files, 'comp-menu-pulse-atlas.webp', pulse) | offset))
    result = {}
    for name, (label, depth, hit, _) in MENU.items():
        for frame in range(MENU_FRAME, MENU_STOP + 1):
            row = display[frame][depth]
            if (row['symbol'], row['placed'], row['matrix'][2]) != (MENU_ID, MENU_FRAME,
                    (round((hit[0] - .05) * 20), round(hit[1] * 20))):
                raise ValueError(f'Unexpected original Weapon Synthesis option {name} at frame {frame}')
        result[name] = art | dict(label=label, depth=depth, hit=hit)
    # go_binder is a separate occurrence of the same SimpleButton, with no click handler.
    for frame in range(BINDER_FRAME, MENU_FRAME):
        row = display[frame][BINDER_DEPTH]
        if (row['symbol'], row['placed'], row['matrix'][2]) != (MENU_ID, BINDER_FRAME, (11360, 2140)):
            raise ValueError(f'Unexpected original Weapon Synthesis binder control at frame {frame}')
    result['binder'] = art | dict(hoverOnly=True, depth=BINDER_DEPTH, hit=result['synthesis']['hit'])
    return result


def page_control(rows, stop):
    (depth, cue), = [(depth, row) for depth, row in rows.items() if row['symbol'] == CUE_ID]
    (sx, sy), skew, (x, y) = cue['matrix']
    if rows[CONTINUE_DEPTH]['symbol'] != CONTINUE_ID or skew != (0, 0):
        raise ValueError(f'Missing Weapon Synthesis pager at frame {stop}')
    control = dict(type='continue', depth=CONTINUE_DEPTH, hit=[0, 0, *MOVIE_STAGE])
    if stop in (461, 668):
        control.update(targetFrame=LABELS['root'], label='返回武器合成教學選單')
    return dict(control=control, cuePosition=[x / 20, y / 20, 32 * sx / 65536, 44 * sy / 65536], cueDepth=depth)


def action_variant(records, symbol):
    before, over = ACTION_STATES[symbol]
    for kind, data in records:
        if kind == 34 and unpack_from('<H', data)[0] == symbol:
            if data.count(before) != 1 or data.count(over) != 1:
                raise ValueError(f'Unexpected original Weapon Synthesis action #{symbol}')
            data = data.replace(before, b'', 1).replace(over, bytes((over[0] | 1,)) + over[1:], 1)
        yield kind, data


def action_box(hit):
    x, y, width, height = hit
    return floor(x), floor(y), ceil(x + width), ceil(y + height)


def action_art(source, java, scratch, definitions, held, display, stop, baked, output, files):
    symbol, depth, hit, label = ACTIONS[stop]
    row = display[depth]
    if row['symbol'] != symbol or row['matrix'][2] != tuple(round(value * 20) for value in hit[:2]):
        raise ValueError(f'Unexpected Weapon Synthesis action placement at frame {stop}')
    x0, y0, x1, y1 = box = action_box(hit)
    offset = dict(x=x0 - hit[0], y=y0 - hit[1])
    patch = lambda name, image: publish_layer(output, files, f'comp-action-{stop}-{name}.png', image) | offset
    tag = authored_sprite_tag(symbol, row['matrix'], row['color'])
    art = {}
    for state, records in (('up', definitions), ('over', list(action_variant(definitions, symbol)))):
        isolated = [*records, tag, (1, b'')]
        image = snapshot(source, java, scratch, isolated, 1).crop(box)
        art[state] = patch(state, image)
    hover = snapshot(source, java, scratch, list(action_variant(held, symbol)), stop)
    flat = dict(up=patch('flat-up', baked.crop(box)), over=patch('flat-over', hover.crop(box)))
    return art | dict(label=label, hit=hit, depth=depth, down=art['over'], flattened=flat | dict(down=flat['over']))


def motion_regions(source, moving, definitions, held, stop, java, scratch, cache):
    simple = {depth: row for depth, row in moving.items() if row['symbol'] != 91}
    regions = hold_regions(source, 'comp', simple, HOLD_PERIODS, definitions, java, scratch, cache)
    for depth, row in moving.items():
        if row['symbol'] != 91:
            continue
        period = HOLD_PERIODS[91]
        images = raster_plane(source, java, scratch, held, stop, (depth - 1, depth + 1), period)
        _, point, crop = animated_region(images)
        if point is None:
            raise ValueError(f'Expected original Weapon Synthesis Additive layer at frame {stop}')
        x, y = point
        regions.append((depth, row, (x, y, x + crop[0].width, y + crop[0].height), period))
    return regions


def preserve_opaque_base(layers, still, output, files):
    for layer in layers[1:]:
        width, height = layer['width'], layer['height']
        sheet = layer['sheet']
        with Image.open(output / layer['file']) as image:
            cols = sheet['columns']
            for index in range(sheet['frames']):
                x, y = index % cols * width, index // cols * height
                if image.crop((x, y, x + width, y + height)).convert('RGBA').getchannel('A').getextrema() != (255, 255):
                    return layers
    base = layers[0]['file']
    del files[base]
    (output / base).unlink()
    return [still | dict(depth=0), *layers[1:]]


def matches_split(actual, expected, box):
    # The source renderer rounds translucent edge colors when splitting one
    # stage draw into two native alpha plates. Restrict the one-level bound
    # to this source action rectangle.
    if difference(actual.crop(box), expected.crop(box)) > 1:
        return False
    actual.paste((0, 0, 0, 0), box)
    expected = expected.copy()
    expected.paste((0, 0, 0, 0), box)
    return difference(actual, expected) == 0


def gate_hold(source, java, scratch, records, held, stop, regions, blank, buttons, output, files):
    depth = ACTIONS[stop][1]
    gate_box = action_box(ACTIONS[stop][2])
    x0, y0, x1, y1 = gate_box
    groups = combined_regions(regions, stop)
    period = lcm(*(group[3] for group in groups))
    movie = scratch / 'gate-held.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, [*held, *([(1, b'')] * period)], stop + period))
    frames = render(movie, java, scratch, stop, stop + period)
    if difference(frames[0], blank):
        raise ValueError(f'Unexpected original action hold start {stop}')

    body = blank.copy()
    body.paste((0, 0, 0, 0), gate_box)
    layers = []
    for z, symbols, region, ticks, phase in groups:
        left, top, right, bottom = region
        cells = [image.crop(region) for image in frames[:ticks]]
        intersection = max(left, x0), max(top, y0), min(right, x1), min(bottom, y1)
        if intersection[0] < intersection[2] and intersection[1] < intersection[3]:
            cut = tuple(value - shift for value, shift in zip(intersection, (left, top, left, top)))
            for image in cells:
                image.paste((0, 0, 0, 0), cut)
        body.paste((0, 0, 0, 0), region)
        if not any(cell.getchannel('A').getbbox() for cell in cells):
            continue
        rotated = cells[-phase:] + cells[:-phase] if phase else cells
        names = '-'.join(map(str, symbols))
        atlas = phase_sheet(output, files, f'comp-hold-{names}-{stop}-{z}.webp', rotated)
        layers.append(atlas | dict(x=left, y=top, depth=z, sheet=atlas['sheet'] | dict(phase=phase)))

    underlay, = raster_plane(source, java, scratch, held, stop, (-1, depth))
    front = raster_plane(source, java, scratch, held, stop, (depth, 65536), period)
    below = publish_layer(output, files, f'comp-hold-action-back-{stop}.png', underlay.crop(gate_box))
    above = phase_sheet(output, files, f'comp-hold-action-front-{stop}.webp', [frame.crop(gate_box) for frame in front])
    base = compact_still(output, files, f'comp-hold-base-{stop}.webp', body)
    layers = [base | dict(depth=0), below | dict(x=x0, y=y0, depth=depth-1), *layers,
              above | dict(x=x0, y=y0, depth=depth+1)]
    layers.sort(key=lambda layer: layer['depth'])
    for tick, frame in enumerate(frames):
        if not matches_split(compose_preview(output, layers, tick), frame, gate_box):
            raise ValueError(f'Original action hold {stop} differs at tick {tick}')
    # Verify the live layers with the authored Up and Over placements at entry.
    for state, variant in (('up', records), ('over', list(action_variant(records, ACTIONS[stop][0])))):
        placement = buttons[state] | dict(x=x0, y=y0, depth=depth)
        with_action = sorted([*layers, placement], key=lambda layer: layer['depth'])
        reference = snapshot(source, java, scratch, variant, stop)
        if not matches_split(compose_preview(output, with_action), reference, gate_box):
            raise ValueError(f'Original action {stop} {state} layer does not recompose')
    return layers


def extract(source, ffdec, output, scratch):
    output.mkdir(parents=True, exist_ok=True)
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx160m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    authored = list(tags(source))
    records, ends = root_records(authored)
    display = timeline(authored, range(1, STOPS[-1] + 1))
    definitions = [(kind, data) for kind, data in records if kind not in DETACHED_TAGS and kind != 0]
    files = {}
    button, cue = exact_controls(source, records, java, scratch, output, files)
    button, outer = original_outer(display, button)
    buttons = menu_controls(source, definitions, java, scratch, output, files, display)
    movie = scratch / 'comp.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, records, STOPS[-1]))

    segments, cache = [], {}
    tracks = {first: [] for first, _, _ in PERSISTENT}
    start = 1
    for stop in STOPS:
        frames = render(movie, java, scratch, start, stop)
        baked = frames[-1]
        raw = records[:ends[stop - 1]]
        held = raw
        still = baked
        if stop in ACTIONS:
            depth = ACTIONS[stop][1]
            held = [*raw[:-1], (28, pack('<H', depth)), raw[-1]]
            still = snapshot(source, java, scratch, held, stop)
        motion, count = quest_motion(output, files, f'comp-play-{start}-{stop}.webp', frames)
        if stop == MENU_STOP:
            alternate, _ = quest_motion(output, files, f'comp-play-{LABELS["root"]}-{stop}.webp',
                                        frames[LABELS['root'] - start:])
        for first, last, _ in PERSISTENT:
            if first < stop <= last:
                anchor = tracks[first][-1]
                try:
                    verify_persistent_clip(output, anchor, frames)
                except ValueError as error:
                    raise ValueError(f'Continuing Weapon Synthesis actor differs in frames {start}–{stop}') from error
        del frames
        still_description = motion if still is baked and count == 1 else compact_still(
            output, files, f'comp-stop-{stop}.webp', still)
        segment = dict(startFrame=start, stopFrame=stop, motion=motion, still=still_description)

        if stop == MENU_STOP:
            choices = [dict(button=name, fromFrame=MENU_FRAME, pointerBeforeEnabled=True,
                            enabledFromFrame=MENU_ENABLED, targetFrame=spec[3])
                       for name, spec in MENU.items()]
            binder = dict(button='binder', fromFrame=BINDER_FRAME, toFrame=MENU_FRAME - 1)
            segment['choices'] = [binder, *choices]
            return_segment = segment | dict(startFrame=LABELS['root'], motion=alternate,
                                            choices=[choice | dict(fromFrame=LABELS['root']) for choice in choices])
        elif stop in ACTIONS:
            name = f'action-{stop}'
            buttons[name] = action_art(source, java, scratch, definitions, raw, display[stop], stop,
                                       baked, output, files)
            segment['refocusOnPointer'] = False
            segment['choices'] = [dict(button=name, fromFrame=stop, stoppedOnly=True, targetFrame=stop + 1)]
        else:
            segment.update(page_control(display[stop], stop))

        moving = {depth: row for depth, row in sorted(display[stop].items()) if row['symbol'] in HOLD_PERIODS}
        if moving:
            regions = motion_regions(source, moving, definitions, held, stop, java, scratch, cache)
            if stop in ACTIONS:
                layers = gate_hold(source, java, scratch, raw, held, stop, regions, still,
                                   buttons[f'action-{stop}'], output, files)
            else:
                layers = hold_layers(source, 'comp', stop, regions, held, still, java, scratch, output, files)
                layers = preserve_opaque_base(layers, still_description, output, files)
            segment['holdLayers'] = layers
            for first, last, depth in PERSISTENT:
                if first <= stop <= last:
                    tracks[first].append(next(layer for layer in layers if layer['depth'] == depth and layer.get('sheet')))
        segments.append(segment)
        print(f'Weapon Synthesis frames {start}–{stop}, {count} encoded', flush=True)
        start = stop + 1

    persistent_holds = []
    for first, last, _ in PERSISTENT:
        layers = tracks[first]
        if len(layers) != 3 or len({files[layer['file']] for layer in layers}) != 1:
            raise ValueError(f'Original Weapon Synthesis actor changes across frames {first}–{last}')
        persistent_holds.append(dict(fromFrame=first, throughFrame=last, holdFiles=[layer['file'] for layer in layers]))
    segments.append(return_segment)
    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256, stage=STAGE,
                    movieStage=MOVIE_STAGE, frameRate=FRAME_RATE, frameCount=STOPS[-1], labels=LABELS,
                    startLabel='gousei_outline', segments=segments, buttons=buttons, nextButton=button,
                    outerPositions=outer, cue=cue, persistentHolds=persistent_holds, prefetchChoices=True, files=files)
    temporary = output / '.topic-14.tmp'
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(output / 'topic-14.json')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256 or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original Weapon Synthesis source or renderer hash mismatch')
    with TemporaryDirectory(prefix='unlight-lobby-comp-art-') as directory:
        extract(source, args.ffdec, args.output, Path(directory))
