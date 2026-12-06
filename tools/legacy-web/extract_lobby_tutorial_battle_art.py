#!/usr/bin/env python3
"""Render the original Traditional Chinese Lobby Battle Flow lesson."""
import argparse
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
from shutil import copyfile
from struct import pack, unpack_from
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops

from extract_lobby_tutorial_entrance_art import MOVIE_STAGE, VIEWPORT, controls, get_sprite
from extract_lobby_tutorial_event_art import ENTRANCE_ART, original_opacity
from extract_lobby_tutorial_quest_art import quest_motion
from extract_onboarding_tutorial_art import (
    FFDEC_SHA256, FRAME_RATE, STAGE, export_swf, load, publish_animation, publish_layer,
)
from extract_onboarding_tutorial_battle_art import ACTIONS as REGISTRATION_ACTIONS
from extract_onboarding_tutorial_battle_art import LANES as REGISTRATION_LANES
from extract_onboarding_tutorial_battle_art import compact_still
from extract_onboarding_tutorial_battle_hold_art import (
    DETACHED_TAGS, animated_region, compose_preview, cropped_frames, depth_of, difference,
    phase_sheet, placement, raster_plane, render, rendered_phase, save_asset, sprite_cache_key, timeline,
)
from lobby_tutorial_battle_source import (
    EXIT_RECORDS, FRAME_COUNT, HOLD_PERIODS, MENU_PULSE_RECORD, normalize_battle_source,
)
from source_stage_art import tags

SOURCE = 'public/image/tutorial/tut_battle_ch.swf'
SOURCE_SHA256 = 'c4246f5966c418ec1ae674c5b475af445cf08544d0b87ed660d8c3eca36a735b'
LABELS = {'btl': 1, 'root': 73, 'drwact': 82, 'drw_evt': 285, 'mov': 289,
          'atk': 879, 'wait_atk': 1112, 'def': 1482}
LANES = {'intro': (1, (27, 35, 42, 48, 54, 60, 66, 72, 81))} | {
    name: (first - 24, tuple(stop - 24 for stop in stops))
    for name, (first, stops) in zip(('draw', 'movement', 'attack', 'defense'), REGISTRATION_LANES[1:], strict=True)
}
TERMINALS = frozenset(stops[-1] for first, stops in LANES.values() if first > 1)
ACTION_SYMBOLS = (223, 232, 239, 241, 253, 325, 338, 253, 513, 515, 253)
ACTIONS = {stop - 24: (symbol, depth, hit, label) for (stop, (_, depth, hit, label)), symbol
           in zip(REGISTRATION_ACTIONS.items(), ACTION_SYMBOLS, strict=True)}
CUE_ID, MENU_ID, MENU_PULSE, RETURN_ID, EXIT_ID, CONTINUE_ID = 32, 60, 58, 71, 14, 25
RETURN_DEPTH, EXIT_DEPTH, CONTINUE_DEPTH = 151, 156, 162
# Hit Shape 24 cuts out the lower-right Return region.
NOTCHED_CONTINUE_CLIP = 'path("M 0 0 H 760 V 631.5 H 695.5 V 680 H 0 Z")'
# Ruffle also hits the solid five-sided background Shape 65 of Return 71.
SMALL_RETURN_CLIP = 'path("M 16 0 H 72 V 50 H 16 L 0 25 Z")'
MENU_STOP = 81
ATTACK_CONFIRM_START, ATTACK_CONFIRM_STOP = 1108, 1111
MOVE_CONFIRM_START, MOVE_CONFIRM_STOP = 690, 693
CONFIRM_PREVIEWS = {
    MOVE_CONFIRM_STOP: ('move', MOVE_CONFIRM_START, MOVE_CONFIRM_START),
    ATTACK_CONFIRM_STOP: ('attack', ATTACK_CONFIRM_START, LABELS['atk']),
    1759: ('defense', 1758, 1758),
}
DEFENSE_PREVIEW_RECORDS = {
    1622: tuple(bytes.fromhex(row) for row in (
        '01db0001001325928004', '02e40001001325928004', '0ce60001001325928004',
    )),
    1641: tuple(bytes.fromhex(row) for row in (
        '0f7c000100cb0000c0000b45ed6c04', '0edb0002001325928004',
        '06de00030017d3616804', '08dd00030017d3616804',
    )),
}
MENU = {
    'draw': ('抽牌', [136.05, 160, 161.95, 18.95], 26, LABELS['drwact']),
    'movement': ('移動', [464.05, 160, 161.95, 18.95], 29, LABELS['mov']),
    'defense': ('防禦', [136, 517.05, 161.95, 18.95], 32, LABELS['def']),
    'attack': ('攻擊', [464, 517.05, 161.95, 18.95], 35, LABELS['atk']),
}
RETURN_HIT = [709.5, 634.5, 36.99976, 42.99994]
EXIT_HIT = [775.8, 535.8, 80.4, 80.4]
# Ruffle picks the visible #222 sprite as well as #231 for this specific
# AVM2 button. The inverted bitmap-filled shape is a second rectangle;
# the empty span between the two source shapes stays inert.
MOVE_FLIP_HIT_PATH = ('path("M 0 0 H 21.95 V 21.95 H 0 Z '
                      'M 1.95 41.95 H 19.9 V 59.9 H 1.95 Z")')
REGISTRATION_ART = ENTRANCE_ART.parent / 'onboarding-tutorial-art'
STATUS_SYMBOLS = frozenset((300, 367, 508))
CONFIRM_ID = 253
CONFIRM_RECORDS = {state: bytes.fromhex(record) for state, record in (
    ('up', '01 f8 00 01 00 00 04'), ('over', '02 fa 00 01 00 00 04'), ('down', '0c fc 00 01 00 00 04'),
)}
HIDDEN_COLOR = bytes.fromhex('69 00 40 10 00 00')


def separated(row):
    symbol = row.get('symbol')
    return symbol in (EXIT_ID, MENU_ID, RETURN_ID, CONTINUE_ID) or (symbol == CUE_ID and row['placed'] != 1227)


def root_records(authored):
    records, ends, labels, display = [], [], {}, {}
    for kind, data in normalize_battle_source(authored):
        depth = depth_of(kind, data)
        frame = len(ends) + 1
        if kind in (26, 70):
            old = display.get(depth, {})
            row = placement(kind, data, old, frame)
            display[depth] = row
            if separated(row):
                if old and not separated(old):
                    records.append((28, pack('<H', depth)))
                continue
        elif kind == 28 and separated(display.pop(depth, {})):
            continue
        elif kind == 43:
            labels[data.rstrip(b'\0').decode('ascii')] = frame
        records.append((kind, data))
        if kind == 1:
            ends.append(len(records))
    if labels != LABELS or len(ends) != FRAME_COUNT:
        raise ValueError('Unexpected original Battle Flow timeline')
    return records, ends


def hit_at(row, origin, size):
    scale, skew, position = row['matrix']
    if skew != (0, 0):
        raise ValueError('Unexpected tutorial control skew')
    return [*(round(p / 20 + o * s / 65536, 6) for p, o, s in zip(position, origin, scale, strict=True)),
            *(round(w * s / 65536, 6) for w, s in zip(size, scale, strict=True))]


def changes(items):
    last = None
    for frame, value in items:
        if value != last:
            yield frame, value
            last = value


def control_tracks(display):
    outer = [dict(frame=frame, hit=hit, opacity=opacity) for frame, (hit, opacity) in changes(
        (frame, (hit_at(rows[EXIT_DEPTH], (-40.2, -40.2), (80.4, 80.4)),
                 original_opacity(rows[EXIT_DEPTH]) / 256)) for frame, rows in display.items())]
    if [row['frame'] for row in outer] != [1, 77, 78, 79, 80, 81, 82] or outer[0]['hit'] != EXIT_HIT:
        raise ValueError('Unexpected original Battle Flow Exit track')
    returns = {}
    for lane, (start, stops) in LANES.items():
        if lane == 'intro':
            continue
        rows = ((frame, display[frame][RETURN_DEPTH]) for frame in range(start, stops[-1] + 1))
        keys = list(changes((frame, (hit_at(row, (13.5, 4.5), (36.99976, 42.99994)),
                                     original_opacity(row) / 256)) for frame, row in rows))
        returns[lane] = [(first, following - 1, hit, opacity)
                         for (first, (hit, opacity)), following in zip(
                             keys, [*(frame for frame, _ in keys[1:]), stops[-1] + 1], strict=True)]
    return outer[1:], returns


def page_choices(lane, start, stop, returns):
    if stop == MENU_STOP:
        return [dict(button=name, targetFrame=target, fromFrame=74, pointerBeforeEnabled=True,
                     enabledFromFrame=MENU_STOP)
                for name, (_, _, _, target) in MENU.items()]
    choices = [dict(button='return', targetFrame=LABELS['root'], fromFrame=max(start, first),
                    toFrame=min(stop, last), opacity=opacity, hit=hit, aboveContinue=True)
               for first, last, hit, opacity in returns.get(lane, ()) if start <= last and first <= stop]
    if stop in ACTIONS:
        choices.append(dict(button=f'action-{stop}', targetFrame=stop + 1, fromFrame=stop, stoppedOnly=True))
    return choices


def describe_pause(segment, lane, display, returns):
    start, stop = segment['startFrame'], segment['stopFrame']
    choices = page_choices(lane, start, stop, returns)
    if choices:
        segment['choices'] = choices
    if stop in ACTIONS:
        symbol, depth, _, _ = ACTIONS[stop]
        if display[depth]['symbol'] != symbol:
            raise ValueError(f'Missing original Battle Flow action at frame {stop}')
        return
    if stop == MENU_STOP:
        return
    if display[CONTINUE_DEPTH]['symbol'] != CONTINUE_ID:
        raise ValueError(f'Missing original Battle Flow continuation at frame {stop}')
    control = dict(type='continue', hit=[0, 0, *MOVIE_STAGE], depth=CONTINUE_DEPTH)
    if stop in TERMINALS:
        control.update(targetFrame=LABELS['root'], label='返回戰鬥教學選單')
    ((depth, cue),) = [(z, row) for z, row in display.items() if row['symbol'] == CUE_ID]
    segment.update(control=control, cueDepth=depth, cuePosition=hit_at(cue, (0, 0), (32, 44)))


def use_small_return_outline(choices):
    for choice in choices:
        if choice['button'] == 'return':
            x, y, _, _ = choice['hit']
            choice.pop('aboveContinue')
            choice.update(handCursor=True, hitArea=[x - 21.5, y - 4.5, 72, 50], clipPath=SMALL_RETURN_CLIP)


def add_continue_previews(segments, display):
    move_segments = LANES['movement'][1]
    move_stops = [stop for stop in move_segments if stop not in ACTIONS]
    move_gates = {stop for stop in move_segments if stop in ACTIONS}
    defense_segments = LANES['defense'][1]
    defense_stops = [stop for stop in defense_segments if stop not in ACTIONS]
    defense_gates = {stop for stop in defense_segments if stop in ACTIONS}
    attack_segments = [stop for stop in LANES['attack'][1] if stop <= ATTACK_CONFIRM_STOP]
    attack_stops = [stop for stop in attack_segments if stop not in ACTIONS]
    attack_gates = {stop for stop in attack_segments if stop in ACTIONS}
    branches = (
        ('intro', LANES['intro'][1][:-1], MENU_STOP, 'continue-preview'),
        ('draw', LANES['draw'][1], LANES['draw'][1][-1], 'draw-continue-preview'),
        ('movement', move_stops, move_segments[-1], 'draw-continue-preview'),
        ('attack', attack_stops, ATTACK_CONFIRM_STOP, 'draw-continue-preview'),
        ('defense', defense_stops, defense_segments[-1], 'draw-continue-preview'),
    )
    for lane, stops, end, button in branches:
        start = LANES[lane][0]
        placements = {
            frame: row['placed']
            for frame in range(start, end + 1)
            if (row := display[frame].get(CONTINUE_DEPTH)) and row['symbol'] == CONTINUE_ID
        }
        if placements != {frame: stop - 1 for stop in stops for frame in (stop - 1, stop)}:
            raise ValueError(f'Unexpected original Battle Flow {lane} continue placements')
        for segment in segments:
            stop = segment['stopFrame']
            if stop not in stops:
                continue
            segment['control']['handCursor'] = True
            if lane != 'intro':
                segment['control']['clipPath'] = NOTCHED_CONTINUE_CLIP
                use_small_return_outline(segment['choices'])
            segment.setdefault('choices', []).append(dict(button=button, fromFrame=stop - 1, toFrame=stop - 1))

    # Each gate keeps its authored button geometry.
    gates = move_gates | defense_gates | attack_gates
    for segment in segments:
        stop = segment['stopFrame']
        if stop in gates:
            use_small_return_outline(segment['choices'])
            action = next(choice for choice in segment['choices'] if choice['button'] == f'action-{stop}')
            action['handCursor'] = True
            if stop in CONFIRM_PREVIEWS:
                lane, first, _ = CONFIRM_PREVIEWS[stop]
                segment['choices'].extend(
                    dict(button=f'{lane}-confirm-preview-{frame}', fromFrame=frame, toFrame=frame)
                    for frame in range(first, stop))
            if stop in DEFENSE_PREVIEW_RECORDS:
                segment['choices'].append(dict(button=f'defense-preview-{stop - 1}',
                                               fromFrame=stop - 1, toFrame=stop - 1))

        if LANES['attack'][0] <= segment['startFrame'] < ATTACK_CONFIRM_STOP:
            segment['choices'].append(dict(button='attack-idle-confirm', fromFrame=segment['startFrame'],
                                           toFrame=min(stop, ATTACK_CONFIRM_START - 1)))


def shared_copy(output, files, layer, original, name, digests):
    filename = layer['file']
    source = original / filename
    digest = sha256(source.read_bytes()).hexdigest()
    if digest != digests[filename]:
        raise ValueError(f'Unexpected original shared tutorial art: {filename}')
    if not (output / name).exists() or sha256((output / name).read_bytes()).hexdigest() != digest:
        copyfile(source, output / name)
    files[name] = digest
    return layer | dict(file=name)


def original_menu(source, definitions, java, scratch, output, files):
    revised = []
    for kind, data in definitions:
        if kind == 34 and unpack_from('<H', data)[0] == MENU_ID:
            if data[3:5] != b'\0\0' or data.count(MENU_PULSE_RECORD) != 1:
                raise ValueError('Unexpected original Battle Flow menu pulse')
            data = data.replace(MENU_PULSE_RECORD, b'', 1)
        revised.append((kind, data))
    movie = scratch / 'menu.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, [*revised, (1, b'')], 1))
    art = scratch / 'menu-art'
    pulses = scratch / 'menu-pulse'
    run([*java, '-selectid', str(MENU_ID), '-format', 'button:png', '-export', 'button', art, movie],
        check=True, stdout=DEVNULL)
    run([*java, '-selectid', str(MENU_PULSE), '-select', f'{MENU_PULSE}:1-35', '-format', 'sprite:png',
         '-export', 'sprite', pulses, source], check=True, stdout=DEVNULL)
    art /= f'DefineButton2_{MENU_ID}'
    up, over, down = (load(art / f'{index}_{state}.png') for index, state in enumerate(('up', 'over', 'down'), 1))
    if any(image.size != (162, 19) for image in (up, over, down)):
        raise ValueError('Unexpected original Battle Flow menu button bounds')
    publish = partial(publish_layer, output, files)
    pulse = get_sprite(pulses, MENU_PULSE, 35)
    offset = dict(x=.95, y=1)
    over_art = publish('battle-menu-over.png', over)
    return dict(up=publish('battle-menu-up.png', up), over=over_art,
                down=over_art if down.tobytes() == over.tobytes() else publish('battle-menu-down.png', down),
                pulse=dict(still=publish('battle-menu-pulse.png', pulse[16]) | offset,
                           atlas=phase_sheet(output, files, 'battle-menu-pulse-atlas.webp', pulse) | offset))


def control_art(source, definitions, java, scratch, output, files):
    isolated = scratch / 'exit-art'
    isolated.mkdir()
    rendered = {}
    next_button, cue = controls(source, [*definitions, (1, b'')], java, isolated,
                                partial(publish_layer, isolated, rendered), partial(publish_animation, isolated, rendered),
                                exit_id=EXIT_ID, cue_id=CUE_ID, pulse_id=8, frame_count=1, pieces=EXIT_RECORDS)
    entrance = json.loads((ENTRANCE_ART / 'topic-7.json').read_text())['files']

    def publish_exit(value):
        if 'file' in value:
            name = value['file']
            if entrance.get(name) == rendered[name] and (ENTRANCE_ART / name).is_file():
                return shared_copy(output, files, value, ENTRANCE_ART, name, entrance)
            return shared_copy(output, files, value, isolated, name.replace('entrance-', 'battle-'), rendered)
        return {name: publish_exit(child) if isinstance(child, dict) else child for name, child in value.items()}

    next_button, cue = map(publish_exit, (next_button, cue))
    next_button.update(hit=EXIT_HIT, depth=EXIT_DEPTH)
    menu = original_menu(source, definitions, java, scratch, output, files)
    quest = json.loads((ENTRANCE_ART / 'topic-9.json').read_text())['files']
    if files[menu['up']['file']] == quest['quest-menu-up.png']:
        generated = menu['up']['file']
        (output / generated).unlink()
        del files[generated]
        menu['up'] = shared_copy(output, files, menu['up'] | dict(file='quest-menu-up.png'),
                                 ENTRANCE_ART, 'quest-menu-up.png', quest)
    buttons = {name: menu | dict(label=label, hit=hit, depth=depth)
               for name, (label, hit, depth, _) in MENU.items()}
    original = json.loads((REGISTRATION_ART / 'chapter-3.json').read_text())
    for name in ('return', *(f'action-{stop}' for stop in ACTIONS)):
        lookup = name if name == 'return' else f'action-{int(name.removeprefix("action-")) + 24}'
        row = {key: value for key, value in original['buttons'][lookup].items() if key != 'flattened'}
        for state in ('up', 'over', 'down'):
            layer = row[state]
            filename = layer['file'].replace('chapter-3-', 'battle-')
            row[state] = shared_copy(output, files, layer, REGISTRATION_ART, filename, original['files'])
        if name == 'return':
            row['hit'] = RETURN_HIT
        elif name == 'action-540':
            row['hit'] = [*row['hit'][:3], 59.9]
            row['clipPath'] = MOVE_FLIP_HIT_PATH
        buttons[name] = row
    buttons['continue-preview'] = dict(hoverOnly=True, depth=CONTINUE_DEPTH, hit=[0, 0, *MOVIE_STAGE])
    buttons['draw-continue-preview'] = buttons['continue-preview'] | dict(clipPath=NOTCHED_CONTINUE_CLIP)
    return next_button, buttons, cue


def without_action(records, stop):
    if stop not in ACTIONS:
        return records
    return [*records[:-1], (28, pack('<H', ACTIONS[stop][1])), records[-1]]


def retained(placements, cue, stop):
    status = placements.get(46)
    if status and status['symbol'] in STATUS_SYMBOLS:
        del placements[46]
    else:
        status = None
    cuts = set(placements)
    if cue is not None:
        cuts.add(cue)
    if stop > MENU_STOP:
        cuts.add(RETURN_DEPTH)
    return status, sorted(cuts)


def sprite_layer(source, java, scratch, definitions, row, depth, frame, cache, output, files):
    key = sprite_cache_key(row)
    if key not in cache:
        period = HOLD_PERIODS[row['symbol']]
        position, frames = rendered_phase(source, java, scratch, definitions, row, period)
        ident = sha256(repr(key).encode()).hexdigest()[:12]
        name = f"battle-layer-{row['symbol']}-{ident}.webp"
        cache[key] = phase_sheet(output, files, name, frames) | dict(x=position[0], y=position[1])
    layer = cache[key]
    sheet = layer['sheet']
    return layer | dict(depth=depth, sheet=sheet | dict(phase=(frame - row['placed']) % sheet['frames']))


def fixed_layer(image, depth, output, files, cache, origin=(0, 0)):
    position, cropped = cropped_frames([image])
    if position is None:
        return None
    (piece,) = cropped
    digest = sha256(piece.tobytes()).hexdigest()
    key = piece.size, digest
    if key not in cache:
        name = f'battle-static-{digest[:16]}-{piece.width}x{piece.height}.webp'
        cache[key] = save_asset(output, files, name, piece)
    return dict(file=cache[key], x=origin[0] + position[0], y=origin[1] + position[1], width=piece.width,
                height=piece.height, depth=depth)


def action_box(button):
    x, y, _, _ = button['hit']
    layers = [button[key] for key in ('up', 'over', 'down')]
    return (int(x + min(layer['x'] for layer in layers)) - 1,
            int(y + min(layer['y'] for layer in layers)) - 1,
            round(x + max(layer['x'] + layer['width'] for layer in layers)) + 2,
            round(y + max(layer['y'] + layer['height'] for layer in layers)) + 2)


def held_layers(source, java, scratch, records, definitions, display, stop, expected, cue,
                button, cache, static_files, output, files):
    moving = {depth: row for depth, row in display.items() if row['symbol'] in HOLD_PERIODS}
    if not moving:
        return []
    status, cuts = retained(moving, cue, stop)
    layers = []
    lower = 0
    for upper in [*cuts, 65536]:
        depth_values = [z for z in display if lower < z < upper]
        if depth_values:
            high = max(depth_values)
            active_status = status if lower < 46 < upper else None
            period = HOLD_PERIODS[active_status['symbol']] if active_status else 1
            frames = raster_plane(source, java, scratch, records, stop, (lower, upper), period)
            fixed, point, changing = animated_region(frames)
            if button and lower < button['depth'] < high:
                depth = button['depth']
                box = action_box(button)
                if point and ImageChops.difference(frames[0].crop(box), frames[1].crop(box)).getbbox(alpha_only=False):
                    raise ValueError(f'Original status animation intersects Battle Flow action at {stop}')
                fixed.paste((0, 0, 0, 0), box)
                for bounds, level in (((lower, depth), depth - 1), ((depth, upper), high)):
                    (plane,) = raster_plane(source, java, scratch, records, stop, bounds)
                    if patch := fixed_layer(plane.crop(box), level, output, files, static_files, box[:2]):
                        layers.append(patch)
            if plate := fixed_layer(fixed, high, output, files, static_files):
                layers.append(plate)
            if point is not None:
                phase = (stop - active_status['placed']) % period
                frames = changing[-phase:] + changing[:-phase] if phase else changing
                atlas = phase_sheet(output, files, f'battle-status-{stop}.webp', frames)
                layers.append(atlas | dict(x=point[0], y=point[1], depth=high,
                                           sheet=atlas['sheet'] | dict(phase=phase)))
        if row := moving.get(upper):
            layers.append(sprite_layer(source, java, scratch, definitions, row, upper, stop, cache, output, files))
        lower = upper
    layers.sort(key=lambda layer: layer['depth'])
    combined = compose_preview(output, layers)
    pixels = count_visible_difference(combined, expected)
    if pixels > 30:
        raise ValueError(f'Battle Flow hold does not reproduce original frame {stop}: '
                         f'{pixels} pixels (max {difference(combined, expected)})')
    return layers


def confirm_frames(source, java, scratch, records, first, stop, button):
    x, y, _, _ = button['hit']
    box = (int(x), int(y), int(x) + 56, int(y) + 56)
    states = {}
    for state, selected in CONFIRM_RECORDS.items():
        revised = []
        for kind, data in records:
            if kind == 34 and unpack_from('<H', data)[0] == CONFIRM_ID and state != 'up':
                if data.count(CONFIRM_RECORDS['up']) != 1 or data.count(selected) != 1:
                    raise ValueError('Unexpected original Battle Flow OK state records')
                data = data.replace(CONFIRM_RECORDS['up'], b'', 1)
                data = data.replace(selected, bytes((selected[0] | 1,)) + selected[1:], 1)
            revised.append((kind, data))
        movie = scratch / 'confirm.swf'
        movie.write_bytes(export_swf(source, VIEWPORT, revised, stop))
        states[state] = [full.crop(box) for full in render(movie, java, scratch, first, stop)]
    return states


def confirm_states(source, java, scratch, records, stop, button, output, files):
    states = confirm_frames(source, java, scratch, records, stop, stop, button)
    return {state: publish_layer(output, files, f'battle-action-{stop}-{state}.png', frames[0])
            for state, frames in states.items()}


def button_state_delta(up, target):
    red, green, blue, alpha = ImageChops.difference(up, target).split()
    mask = ImageChops.lighter(ImageChops.lighter(red, green), ImageChops.lighter(blue, alpha))
    overlay = Image.new('RGBA', up.size)
    overlay.paste(target, mask=mask.point(lambda value: 255 if value else 0))
    if Image.alpha_composite(up, overlay).tobytes() != target.tobytes():
        raise ValueError('Original button state cannot be composited over its Up frame')
    return overlay


def confirm_preview_art(source, java, scratch, output, files, records, ends, display, buttons):
    # Each motion already contains the unchanged Up frame.
    empty = publish_layer(output, files, 'battle-move-confirm-empty.png', Image.new('RGBA', (1, 1)))
    for stop, (lane, first, placed_at) in CONFIRM_PREVIEWS.items():
        button = buttons[f'action-{stop}']
        placed = display[stop][button['depth']]
        if (placed['symbol'] != CONFIRM_ID or placed['placed'] != placed_at
                or any(display[frame].get(button['depth']) != placed for frame in range(first, stop))):
            raise ValueError(f'Unexpected original {lane} Confirm preview placement')
        states = confirm_frames(source, java, scratch, records[:ends[stop - 1]], first, stop, button)
        for frame in range(first, stop):
            index = frame - first
            preview = dict(hoverOnly=True, depth=button['depth'], hit=button['hit'], up=empty)
            for state in ('over', 'down'):
                overlay = button_state_delta(states['up'][index], states[state][index])
                preview[state] = publish_layer(output, files, f'battle-{lane}-confirm-{frame}-{state}.png', overlay)
            buttons[f'{lane}-confirm-preview-{frame}'] = preview

    attack_idle_confirm_art(source, java, scratch, output, files, records, ends, display, buttons, empty)


def attack_idle_confirm_art(source, java, scratch, output, files, records, ends, display, buttons, empty):
    # The original #253 has pointer states before it gains a click listener at frame 1111.
    first = LANES['attack'][0]
    confirm = buttons['action-1111']
    depth = confirm['depth']
    placed = display[first][depth]
    if (placed['symbol'] != CONFIRM_ID or placed['placed'] != LANES['attack'][0]
            or any(display[frame].get(depth) != placed for frame in range(first, ATTACK_CONFIRM_STOP))):
        raise ValueError('Unexpected original Attack idle Confirm placement')
    # This delta stays identical until the three-frame Confirm transition.
    states = confirm_frames(source, java, scratch, records[:ends[first - 1]], first, first, confirm)
    preview = dict(hoverOnly=True, depth=depth, hit=confirm['hit'], up=empty)
    for state in ('over', 'down'):
        overlay = button_state_delta(states['up'][0], states[state][0])
        preview[state] = publish_layer(output, files, f'battle-attack-idle-confirm-{state}.png', overlay)
    buttons['attack-idle-confirm'] = preview


def button_with_up_state(data, pieces, flag):
    if data[3:5] != b'\0\0' or data[5:] != b''.join(pieces) + b'\0':
        raise ValueError('Unexpected original defense button states')
    selected = []
    for piece in pieces:
        flags = (piece[0] & ~1) | int(bool(piece[0] & flag))
        if flags:
            selected.append(bytes((flags,)) + piece[1:])
    return data[:5] + b''.join(selected) + b'\0'


def defense_preview_layers(output, files, button, empty, frame, frames):
    preview = dict(hoverOnly=True, depth=button['depth'], hit=button['hit'], up=empty)
    if 'clipPath' in button:
        preview['clipPath'] = button['clipPath']
    x, y, _, _ = button['hit']
    for state in ('over', 'down'):
        if state == 'down' and frames['down'].tobytes() == frames['over'].tobytes():
            preview['down'] = preview['over']
            continue
        overlay = button_state_delta(frames['up'], frames[state])
        left, top, right, bottom = overlay.getbbox()
        layer = publish_layer(output, files, f'battle-defense-preview-{frame}-{state}.png',
                              overlay.crop((left, top, right, bottom)))
        preview[state] = layer | dict(x=round(left - x, 6), y=round(top - y, 6))
    return preview


def defense_preview_art(source, java, scratch, output, files, records, ends, display, buttons):
    empty = buttons[f'move-confirm-preview-{MOVE_CONFIRM_START}']['up']
    for stop, pieces in DEFENSE_PREVIEW_RECORDS.items():
        frame = stop - 1
        symbol, depth, _, _ = ACTIONS[stop]
        placement = display[stop][depth]
        if (placement['symbol'] != symbol or placement['placed'] != frame
                or display[frame].get(depth) != placement):
            raise ValueError(f'Unexpected original defense preview placement at frame {frame}')
        frames = {}
        for state, flag in (('up', 1), ('over', 2), ('down', 4)):
            variant = [(kind, button_with_up_state(data, pieces, flag)
                        if kind == 34 and unpack_from('<H', data)[0] == symbol else data)
                       for kind, data in records[:ends[frame - 1]]]
            movie = scratch / 'defense-preview.swf'
            movie.write_bytes(export_swf(source, VIEWPORT, variant, frame))
            (frames[state],) = render(movie, java, scratch, frame, frame)
        button = buttons[f'action-{stop}']
        buttons[f'defense-preview-{frame}'] = defense_preview_layers(output, files, button, empty, frame, frames)


def iter_segments(lane):
    first, stops = LANES[lane]
    for stop in stops:
        yield first, stop
        first = stop + 1


def segment_art(source, java, scratch, output, files, lane, start, stop, movie, records, ends, display,
                returns, controls_by_name, definitions, cache, static_files):
    authored = records[:ends[stop - 1]]
    frames = render(movie, java, scratch, start, stop)
    motion, count = quest_motion(output, files, f'battle-play-{start}-{stop}.webp', frames)
    still = frames[-1]
    del frames

    button = controls_by_name.get(f'action-{stop}')
    held = without_action(authored, stop)
    if button:
        variant = scratch / 'without-action.swf'
        variant.write_bytes(export_swf(source, VIEWPORT, held, stop))
        (bare,) = render(variant, java, scratch, stop, stop)
        if ACTIONS[stop][0] == CONFIRM_ID:
            button['flattened'] = confirm_states(source, java, scratch, authored, stop, button, output, files)
        else:
            still = bare
    else:
        bare = still

    use_motion_still = count == 1 and (not button or ACTIONS[stop][0] == CONFIRM_ID)
    descriptor = motion if use_motion_still else compact_still(output, files, f'battle-stop-{stop}.webp', still)
    segment = dict(startFrame=start, stopFrame=stop, motion=motion, still=descriptor)
    describe_pause(segment, lane, display[stop], returns)
    hold = held_layers(source, java, scratch, held, definitions, display[stop], stop, bare, segment.get('cueDepth'),
                       button, cache, static_files, output, files)
    if hold:
        segment['holdLayers'] = hold
    print(f'Battle Flow {lane} frames {start}–{stop}, {count} encoded, {len(hold)} planes', flush=True)
    return segment


def publish_json(path, data):
    temporary = path.with_name(f'{path.name}.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(path)


def file_descriptors(value):
    if isinstance(value, dict):
        if 'file' in value:
            yield value['file']
        for child in value.values():
            yield from file_descriptors(child)
    elif isinstance(value, list):
        for child in value:
            yield from file_descriptors(child)


def verify_files(output, files):
    for name, digest in files.items():
        if Path(name).name != name or sha256((output / name).read_bytes()).hexdigest() != digest:
            raise ValueError(f'Original Battle Flow asset digest mismatch: {name}')


def stationary_tracks(segments, display):
    # Players can wait any number of ticks at a stop. Transfer the original
    # clocks through the root cuts while the exact authored placement is fixed.
    stops = {row['stopFrame']: row for row in segments}
    tracks = []
    for lane, (first, authored_stops) in LANES.items():
        if not all(stop in stops for stop in authored_stops):
            continue
        for depth in sorted({z for frame in authored_stops for z in display[frame]}):
            placements = [(frame, display[frame].get(depth)) for frame in range(first, authored_stops[-1] + 1)]
            starts = list(changes(placements))
            ends = [*(frame - 1 for frame, _ in starts[1:]), authored_stops[-1]]
            for (start, placed), end in zip(starts, ends, strict=True):
                if not placed or (symbol := placed['symbol']) not in (129, 151, 328):
                    continue
                stable_stops = [frame for frame in authored_stops if start <= frame <= end]
                if len(stable_stops) < 2:
                    continue
                first_stop = stable_stops[0]
                layers = [next(layer for layer in stops[frame]['holdLayers'] if layer['depth'] == depth and
                               layer['file'].startswith(f'battle-layer-{symbol}-')) for frame in stable_stops]
                filenames = {layer['file'] for layer in layers}
                if len(filenames) != 1:
                    raise ValueError(f'Original fixed placement changes its phase art: {first_stop} depth {depth}')
                spec = dict(fromFrame=first_stop, throughFrame=end, depth=depth, holdFiles=sorted(filenames),
                            transparent=True)
                tracks.append((spec, layers[0], placed))
    return sorted(tracks, key=lambda track: (track[0]['fromFrame'], track[0]['depth']))


def carry_records(records, tracks, display):
    transitions = {}
    for spec, _, row in tracks:
        depth = spec['depth']
        transitions.setdefault(spec['fromFrame'] + 1, {})[depth] = HIDDEN_COLOR
        resume = spec['throughFrame'] + 1
        next_row = display.get(resume, {}).get(depth, {})
        # A new symbol or a removal already resets the root placement.
        if (next_row.get('symbol'), next_row.get('placed')) == (row['symbol'], row['placed']):
            transitions.setdefault(resume, {})[depth] = next_row['color'] or b'\x04'
    frame = 1
    for kind, data in records:
        if kind == 1:
            for depth, color in transitions.get(frame, {}).items():
                yield 26, pack('<BH', 0x09, depth) + color
            frame += 1
        yield kind, data


def root_images(file):
    elapsed, previous = 0, 0
    with Image.open(file) as animation:
        for frame in range(animation.n_frames):
            animation.seek(frame)
            image = animation.convert('RGBA')
            elapsed += animation.info['duration']
            boundary = round(elapsed * FRAME_RATE / 1000)
            for _ in range(boundary - previous):
                yield image
            previous = boundary


def carried_cell(atlas, layer, elapsed):
    sheet = layer['sheet']
    index = (sheet['phase'] + elapsed) % sheet['frames']
    width, height = layer['width'], layer['height']
    x, y = index % sheet['columns'] * width, index // sheet['columns'] * height
    return atlas.crop((x, y, x + width, y + height))


def count_visible_difference(actual, expected):
    red, green, blue, alpha = ImageChops.difference(actual, expected).split()
    delta = ImageChops.lighter(ImageChops.lighter(red, green), ImageChops.lighter(blue, alpha))
    return sum(delta.histogram()[4:])


def source_carries(source, java, scratch, output, files, segments, records, display):
    tracks = stationary_tracks(segments, display)
    if not tracks:
        return []
    movie = scratch / 'carried-battle.swf'
    atlas_images, verified, conflicts = {}, [], []
    following_stop = {before['stopFrame']: after['stopFrame'] for before, after in zip(segments, segments[1:])}

    def write_movie():
        movie.write_bytes(export_swf(source, VIEWPORT, list(carry_records(records, tracks, display)), FRAME_COUNT))

    write_movie()
    for segment in segments:
        start, stop = segment['startFrame'], segment['stopFrame']
        while True:
            active = [(spec, layer) for spec, layer, _ in tracks
                      if spec['fromFrame'] < stop and start <= spec['throughFrame']]
            if not active:
                break
            active.sort(key=lambda item: item[0]['depth'])
            root = render(movie, java, scratch, start, stop)
            for _, layer in active:
                name = layer['file']
                if name not in atlas_images:
                    with Image.open(output / name) as image:
                        atlas_images[name] = image.convert('RGBA')
            peak, blocked = 0, False
            for frame, before, after in zip(range(start, stop + 1), root_images(output / segment['motion']['file']),
                                            root, strict=True):
                visible = [(track, layer) for track, layer in active
                           if track['fromFrame'] < frame <= track['throughFrame']]
                if not visible:
                    root[frame - start] = before
                    continue
                combined = after.copy()
                for track, layer in visible:
                    cell = carried_cell(atlas_images[layer['file']], layer, frame - track['fromFrame'])
                    combined.alpha_composite(cell, (layer['x'], layer['y']))
                pixels = count_visible_difference(combined, before)
                peak = max(peak, pixels)
                if pixels <= 80:
                    continue
                # Keep the original depth composition whenever the moving root
                # introduces artwork over a transparent carried actor.
                for track, _ in visible:
                    conflicts.append(dict(frame=frame, depth=track['depth'], previousEnd=track['throughFrame'],
                                          pixelsAbove3=pixels))
                    track['throughFrame'] = frame - 1
                tracks = [row for row in tracks if row[0]['throughFrame'] >= following_stop[row[0]['fromFrame']]]
                write_movie()
                blocked = True
                break
            if not blocked:
                segment['motion'], _ = quest_motion(output, files, f'battle-carry-{start}-{stop}.webp', root)
                verified.append(dict(start=start, stop=stop, maxPixelsAbove3=peak))
                print(f'Battle Flow carries {start}–{stop}: up to {peak} pixels differ by >3', flush=True)
                break
    result = [spec for spec, _, _ in tracks]
    publish_json(output / '.battle-carry-verification.json', dict(tracks=result, cuts=verified, conflicts=conflicts))
    return result


def extract(source, ffdec, output, scratch, lanes, checks):
    output.mkdir(parents=True, exist_ok=True)
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx168m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    authored = list(tags(source))
    records, ends = root_records(authored)
    display = timeline(authored, range(1, FRAME_COUNT + 1))
    outer, returns = control_tracks(display)
    definitions = [(kind, data) for kind, data in records if kind not in DETACHED_TAGS and kind != 0]
    movie = scratch / 'lobby-battle.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, records, FRAME_COUNT))
    files = {}
    next_button, buttons, cue = control_art(source, definitions, java, scratch, output, files)
    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256, stage=STAGE,
                    movieStage=MOVIE_STAGE, frameRate=FRAME_RATE, frameCount=FRAME_COUNT, labels=LABELS,
                    startLabel='btl', buttons=buttons, nextButton=next_button, outerPositions=outer, cue=cue,
                    prefetchChoices=False)
    publish_json(output / '.battle-controls.json', manifest | dict(files=files))

    fragments = {lane: output / f'.battle-extract-{lane}.json' for lane in LANES}
    cache, static_files = {}, {}
    for lane in lanes:
        fragment = fragments[lane]
        lane_segments = []
        version = (SOURCE_SHA256, FFDEC_SHA256)
        if not checks and fragment.exists():
            prior = json.loads(fragment.read_text())
            if (prior['sourceSha256'], prior['rendererSha256']) != version:
                raise ValueError('Cannot resume Battle Flow assets from a different source or renderer')
            verify_files(output, prior['files'])
            lane_segments = prior['segments']
            files.update(prior['files'])
            for name, flattened in prior['flattened'].items():
                buttons[name]['flattened'] = flattened
        complete = {segment['stopFrame'] for segment in lane_segments}
        for start, stop in iter_segments(lane):
            if stop in complete or (checks and stop not in checks):
                continue
            lane_segments.append(segment_art(source, java, scratch, output, files, lane, start, stop, movie, records,
                                              ends, display, returns, buttons, definitions, cache, static_files))
            wanted = set(file_descriptors(lane_segments))
            flattened = {f'action-{end}': buttons[f'action-{end}']['flattened'] for end in
                         (row['stopFrame'] for row in lane_segments) if end in ACTIONS and ACTIONS[end][0] == CONFIRM_ID}
            wanted.update(file_descriptors(flattened))
            progress = dict(sourceSha256=version[0], rendererSha256=version[1], segments=lane_segments,
                            files={name: digest for name, digest in files.items() if name in wanted},
                            flattened=flattened)
            filename = fragment if not checks else output / f'.battle-probe-{lane}.json'
            publish_json(filename, progress)
    if checks or not all(path.exists() for path in fragments.values()):
        return

    segments = []
    for lane, path in fragments.items():
        fragment = json.loads(path.read_text())
        version = (fragment['sourceSha256'], fragment['rendererSha256'])
        if version != (SOURCE_SHA256, FFDEC_SHA256):
            raise ValueError(f'Unexpected original Battle Flow source or renderer in {lane}')
        if [(s['startFrame'], s['stopFrame']) for s in fragment['segments']] != list(iter_segments(lane)):
            raise ValueError(f'Incomplete original Battle Flow export of {lane}')
        segments.extend(fragment['segments'])
        files.update(fragment['files'])
        for name, flattened in fragment['flattened'].items():
            buttons[name]['flattened'] = flattened
    if len(segments) != 68 or sum(row['startFrame'] == LABELS['root'] for row in segments) != 1:
        raise ValueError('Unexpected Battle Flow stops or shared menu re-entry')
    add_continue_previews(segments, display)
    confirm_preview_art(source, java, scratch, output, files, records, ends, display, buttons)
    defense_preview_art(source, java, scratch, output, files, records, ends, display, buttons)
    persistent = source_carries(source, java, scratch, output, files, segments, records, display)
    manifest.update(segments=segments, persistentHolds=persistent)
    referenced = set(file_descriptors(manifest))
    manifest['files'] = {name: digest for name, digest in sorted(files.items()) if name in referenced}
    if set(manifest['files']) != referenced:
        raise ValueError('Missing referenced original Battle Flow art')
    verify_files(output, manifest['files'])
    publish_json(output / 'topic-2.json', manifest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', required=True, type=Path)
    parser.add_argument('--lane', action='append', choices=LANES)
    parser.add_argument('--checkpoints', nargs='+', type=int)
    args = parser.parse_args()
    swf = args.assets / SOURCE
    if sha256(swf.read_bytes()).hexdigest() != SOURCE_SHA256 or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original Battle Flow source or renderer hash mismatch')
    selection = args.lane or tuple(LANES)
    checks = set(args.checkpoints or ())
    if not checks.issubset(stop for lane in selection for _, stop in iter_segments(lane)):
        parser.error('Only authored stop frames in the selected lanes are valid')
    with TemporaryDirectory(prefix='unlight-lobby-battle-tutorial-art-') as directory:
        extract(swf, args.ffdec, args.output, Path(directory), selection, checks)
