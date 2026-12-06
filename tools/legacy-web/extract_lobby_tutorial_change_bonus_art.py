#!/usr/bin/env python3
"""Extract the original Traditional Chinese Change and High–Low lobby tutorials."""
import argparse
from functools import partial
from hashlib import sha256
import json
from math import ceil, floor, lcm
from pathlib import Path
from struct import pack, unpack_from
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from extract_lobby_tutorial_entrance_art import MOVIE_STAGE, VIEWPORT, controls
from extract_lobby_tutorial_event_art import ENTRANCE_ART, original_opacity
from extract_lobby_tutorial_shop_item_art import overlap
from extract_onboarding_tutorial_art import (FFDEC_SHA256, FRAME_RATE, STAGE, export_swf, load,
                                            publish_animation, publish_layer)
from extract_onboarding_tutorial_battle_art import compact_still
from extract_onboarding_tutorial_battle_hold_art import (DETACHED_TAGS, animated_region, compose_preview,
                                                        depth_of, difference, phase_sheet, placement,
                                                        render, rendered_phase, snapshot, sprite_cache_key, timeline)
from extract_onboarding_tutorial_ending_art import verify_animation
from extract_quest_detail_art import nested_tags
from extract_quest_hit_art import swf_tag
from lobby_tutorial_bonus_source import BONUS_HOLD_PERIODS, normalize_bonus_timeline
from source_stage_art import tags

# Change #52's two-frame child survives its 37-frame parent wrap. The four
# demonstration buttons each display a 20-frame child in their Up state.
CHANGE_HOLD_PERIODS = {
    52: 74, 125: 20, 126: 20, 127: 20, 128: 20, 150: 24, 154: 24, 161: 12,
    179: 24, 182: 24, 189: 12, 224: 25, 252: 24,
}

FILMS = {
    'change': dict(topic=3, digest='84796bf27a9eb902c7414191ecb24a0472720e4c87c19b335adcab62d6491e79',
                   labels={'change': 1, 'atk': 377},
                   stops=(17, 24, 34, 43, 51, 99, 122, 141, 174, 204, 227, 243, 287, 311, 332,
                          404, 421, 444, 459, 469),
                   exit_id=14, exit_depth=149, pulse_id=8, continue_depth=155,
                   exit_before=(824, 608), exit_after=(704, 104), enter_frame=462, fade=(256,),
                   periods=CHANGE_HOLD_PERIODS),
    'bonus': dict(topic=4, digest='87f83bf522a3d03b5bd6ec035838961760b28d2a3eb8b5378368e1d22e42959e',
                  labels={'bonus': 1},
                  stops=(16, 34, 54, 73, 88, 115, 132, 145, 155, 174, 186, 199, 246, 261, 278,
                         293, 327, 344, 361, 390, 452, 463, 522, 539),
                  exit_id=16, exit_depth=66, pulse_id=10, continue_depth=72,
                  continue_hit=[0, 0, 760.1, 680],
                  exit_before=(810.3, 49.35), exit_after=(704, 48), enter_frame=535,
                  fade=(51, 119, 188, 256), periods=BONUS_HOLD_PERIODS),
}
CUE_ID, CONTINUE_ID = 32, 25
CHANGE_GATE = (332, 195, 143, [396, 392, 151.95, 23.95])
CHANGE_CLOSE = (174, 123, [591.45, 111.5, 25, 25])
CHANGE_LEFT_OK = (166, 119, [212, 392, 151.95, 23.95])
BONUS_OK = (170, 12, [583.05, 599.05, 159.95, 31.95])
BONUS_OK_FIRST = 513
# Reproduce the pointer boundary measured in the fixed original stage, independently of the artwork.
BONUS_OK_HIT = [583, 599, 161, 33]
BONUS_OK_CLIP = 'path("M 0.125 0.075 H 160.075 V 31.975 H 0.125 Z")'
CHANGE_EXIT_RECORDS = tuple(bytes.fromhex(hex_record) for hex_record in (
    '01 08 00 02 00 00 04', '01 04 00 01 00 00 04',
    '0f 0a 00 04 00 15 92 2a 80 04', '01 0c 00 05 00 15 73 6c 00 04',
))


def normalize_change_timeline(records):
    # The fade parks at local frame 21. The other scripted clip stops at
    # its first frame, and this root never starts its timeline.
    stops = {92: (21, 1024), 107: (1, 1)}
    checked = set()
    for kind, data in records:
        symbol = unpack_from('<H', data)[0] if kind == 39 else None
        if symbol in stops:
            stop, count = stops[symbol]
            frame = 0
            local = []
            for code, raw in nested_tags(data):
                local.append(swf_tag(code, raw))
                frame += code == 1
                if frame == stop:
                    break
            if frame != stop:
                raise ValueError(f'Missing local stop in Change sprite {symbol}')
            data = pack('<HH', symbol, count) + b''.join(local) + swf_tag(1) * (count - stop) + swf_tag(0)
            checked.add(symbol)
        yield kind, data
    if checked != stops.keys():
        raise ValueError('Missing original Change scripted sprite definitions')


def source_records(all_tags, film, name):
    records, frame_ends, labels, active = [], [], {}, {}
    for kind, data in all_tags:
        depth = depth_of(kind, data)
        if depth in (film['exit_depth'], film['continue_depth']):
            continue
        if kind in (26, 70):
            previous = active.get(depth, {})
            row = placement(kind, data, previous, len(frame_ends) + 1)
            active[depth] = row
            if row['symbol'] == CUE_ID:
                continue
            if previous.get('symbol') == CUE_ID and not data[0] & 2:
                raise ValueError('Unexpected inherited source cue')
        if kind == 28 and active.pop(depth, {}).get('symbol') == CUE_ID:
            continue
        if kind == 43:
            labels[data.rstrip(b'\0').decode('ascii')] = len(frame_ends) + 1
        records.append((kind, data))
        if kind == 1:
            frame_ends.append(len(records))
    if labels != film['labels'] or len(frame_ends) != film['stops'][-1]:
        raise ValueError(f'Unexpected original {name} timeline')
    normalize = normalize_change_timeline if name == 'change' else normalize_bonus_timeline
    return list(normalize(records)), frame_ends


def shared_controls(source, records, java, scratch, output, name, film):
    directory = scratch / 'controls'
    directory.mkdir()
    files = {}
    pieces = dict(pieces=CHANGE_EXIT_RECORDS) if name == 'change' else {}
    button, cue = controls(source, records, java, directory, partial(publish_layer, directory, files),
                           partial(publish_animation, directory, files), exit_id=film['exit_id'],
                           cue_id=CUE_ID, pulse_id=film['pulse_id'], frame_count=film['stops'][-1], **pieces)
    shared = {}
    for topic in (7, 5):
        shared.update(json.loads((ENTRANCE_ART / f'topic-{topic}.json').read_text())['files'])
    unchanged = {digest: file for file, digest in shared.items() if 'exit-' in file or 'continue-cue' in file}
    renamed = {}
    published = {}
    for file, digest in files.items():
        authored = (directory / file).read_bytes()
        material = unchanged.get(digest)
        if material is not None and (ENTRANCE_ART / material).read_bytes() != authored:
            raise ValueError(f'Unexpected tutorial control digest: {material}')
        target = material or file.replace('entrance-', f'{name}-', 1)
        location = output / target
        if material is not None and location.exists() and location.read_bytes() != authored:
            raise ValueError(f'Existing shared tutorial control differs: {target}')
        if material is None or not location.exists():
            location.write_bytes(authored)
        renamed[file] = target
        published[target] = digest
    for layer in (button['up'], button['over'], button['down'], *button['pulse'].values(), cue['strip']):
        if layer['file'] in renamed:
            layer['file'] = renamed[layer['file']]
    return button, cue, published


def exit_hit(center):
    return [round(center[0] - 40.2, 3), round(center[1] - 40.2, 3), 80.4, 80.4]


def original_exit(display, film, button):
    depth = film['exit_depth']
    enter = film['enter_frame']
    positions = [(1, film['exit_before'], 256), (enter - 1, film['exit_before'], 256)]
    positions += [(enter + tick, film['exit_after'], alpha) for tick, alpha in enumerate(film['fade'])]
    positions.append((film['stops'][-1], film['exit_after'], 256))
    for frame, center, alpha in positions:
        row = display[frame][depth]
        if (row['symbol'] != film['exit_id'] or row['matrix'][2] != tuple(round(v * 20) for v in center)
                or original_opacity(row) != alpha):
            raise ValueError(f'Unexpected original Exit position at frame {frame}')
    track = [dict(frame=frame, hit=exit_hit(center), opacity=alpha / 256) for frame, center, alpha in positions[2:-1]]
    return button | dict(hit=exit_hit(film['exit_before']), depth=depth), track


def source_cue(rows):
    return next(((depth, row) for depth, row in rows.items() if row['symbol'] == CUE_ID), None)


def page_control(rows, stop, film):
    cursor = rows.get(film['continue_depth'])
    cue = source_cue(rows)
    if not cursor or cursor['symbol'] != CONTINUE_ID or cue is None:
        raise ValueError(f'Missing original continue at frame {stop}')
    depth, row = cue
    (sx, sy), skew, (x, y) = row['matrix']
    if skew != (0, 0):
        raise ValueError(f'Unexpected original cue skew at frame {stop}')
    hit = film.get('continue_hit', [0, 0, *MOVIE_STAGE])
    return dict(control=dict(type='continue', depth=film['continue_depth'], hit=hit),
                cuePosition=[x / 20, y / 20, 32 * sx / 65536, 44 * sy / 65536], cueDepth=depth)


def button_states(movie, java, scratch, publish, symbol, name, size):
    destination = scratch / 'actions'
    run([*java, '-selectid', str(symbol), '-format', 'button:png', '-export', 'button',
         destination, movie], check=True, stdout=DEVNULL)
    folder = destination / f'DefineButton2_{symbol}'
    result = {}
    for index, state in enumerate(('up', 'over', 'down'), 1):
        image = load(folder / f'{index}_{state}.png')
        if image.size != size:
            raise ValueError(f'Unexpected original action bounds: {symbol} {state} {image.size}')
        result[state] = publish(f'change-{name}-{state}.png', image)
    return result


def close_button_states(source, records, java, scratch, publish):
    # The Close button is placed on a half pixel. Preserve the original
    # stage raster at that placement instead of shifting a local button PNG.
    shape_records = tuple(bytes.fromhex(encoded) for encoded in (
        '01 a9 00 02 00 12 b4 5a 00 04', '02 ab 00 02 00 12 b4 5a 00 04',
        '0c ad 00 02 00 12 b4 5a 00 04',
    ))
    symbol, _, hit = CHANGE_CLOSE
    box = (591, 111, 617, 137)
    states = {}
    for index, state in enumerate(('up', 'over', 'down')):
        variant = []
        for kind, data in records:
            if kind == 34 and unpack_from('<H', data)[0] == symbol and index:
                if any(data.count(record) != 1 for record in shape_records):
                    raise ValueError('Unexpected original Change Close button states')
                selected = shape_records[index]
                data = data.replace(shape_records[0], b'', 1).replace(
                    selected, bytes((selected[0] | 1,)) + selected[1:], 1)
            variant.append((kind, data))
        art = snapshot(source, java, scratch, variant, CHANGE_GATE[0]).crop(box)
        states[state] = publish(f'change-decorative-close-{state}.png', art) | dict(
            x=round(box[0] - hit[0], 2), y=round(box[1] - hit[1], 2))
    return states


def button_definition(rows, authored, *, label=None, offset=(0, 0)):
    symbol, depth, hit = authored
    position = tuple(round((coordinate + shift) * 20) for coordinate, shift in zip(hit[:2], offset, strict=True))
    row = rows.get(depth, {})
    if row.get('symbol') != symbol or row['matrix'][2] != position:
        raise ValueError(f'Unexpected authored button placement: {symbol}')
    definition = dict(hit=hit, depth=depth)
    return definition | (dict(label=label) if label else dict(hoverOnly=True))


def add_continue_hover(display, segments, buttons):
    for segment in segments:
        control = segment.get('control')
        if not control or control['type'] != 'continue':
            continue
        frame = segment['stopFrame'] - 1
        # The transparent clic exists here before the stop adds its CLICK listener and page cue.
        if source_cue(display[frame]):
            raise ValueError(f'Unexpected original cue before stop at frame {frame}')
        authored = (CONTINUE_ID, control['depth'], control['hit'])
        buttons['early-continue'] = button_definition(display[frame], authored)
        control['handCursor'] = True
        segment.setdefault('choices', []).append(dict(button='early-continue', fromFrame=frame, toFrame=frame))


def stopped_choice(name, frame, definition, target=None):
    choice = dict(button=name, fromFrame=frame, stoppedOnly=True, depth=definition['depth'])
    if target is not None:
        choice['targetFrame'] = target
    return choice


def hold_regions(source, name, rows, periods, definitions, java, scratch, cache):
    regions = []
    for depth, row in rows.items():
        period = periods[row['symbol']]
        key = sprite_cache_key(row)
        if key not in cache:
            if row.get('complex'):
                raise ValueError(f'Unexpected {name} hold paint mode at depth {depth}')
            (x, y), frames = rendered_phase(source, java, scratch, definitions, row, period)
            _, location, moving = animated_region(frames)
            if location is None:
                raise ValueError(f"Expected {name} animation in sprite {row['symbol']}")
            x, y = x + location[0], y + location[1]
            cache[key] = (x, y, x + moving[0].width, y + moving[0].height)
        regions.append((depth, row, cache[key], period))
    return regions


def combined_regions(regions, stop):
    # Overlapping actors must use their joint period so their SWF compositing
    # order remains exact. Leave disjoint regions at their own source period.
    groups = []
    for depth, row, region, period in regions:
        phase = (stop - row['placed']) % period
        symbols = [row['symbol']]
        while (intersecting := next((group for group in groups if overlap(group[2], region)), None)) is not None:
            other_depth, other_symbols, other_region, other_period, _ = intersecting
            groups.remove(intersecting)
            region = (min(region[0], other_region[0]), min(region[1], other_region[1]),
                      max(region[2], other_region[2]), max(region[3], other_region[3]))
            depth, period, phase = max(depth, other_depth), lcm(period, other_period), 0
            symbols.extend(other_symbols)
        groups.append((depth, symbols, region, period, phase))
    return groups


def gate_foreground(source, stop, regions, definitions, records, java, scratch, output, files):
    _, _, gate_depth, hit = CHANGE_GATE
    x, y, width, height = hit
    gate_box = floor(x), floor(y), ceil(x + width), ceil(y + height)
    foreground = [(z, row, region, period) for z, row, region, period in regions
                  if z > gate_depth and overlap(region, gate_box)]
    if len(foreground) != 1:
        raise ValueError(f'Unexpected Change action foreground: {foreground}')
    depth, row, region, period = foreground[0]
    cut = (max(region[0], gate_box[0]), max(region[1], gate_box[1]),
           min(region[2], gate_box[2]), min(region[3], gate_box[3]))
    (left, top), source_frames = rendered_phase(source, java, scratch, definitions, row, period)
    local = (cut[0] - left, cut[1] - top, cut[2] - left, cut[3] - top)
    atlas = phase_sheet(output, files, f'change-hold-gate-foreground-{stop}.webp',
                        [frame.crop(local) for frame in source_frames])
    phase = (stop - row['placed']) % period
    patch = atlas | dict(x=cut[0], y=cut[1], depth=depth, sheet=atlas['sheet'] | dict(phase=phase))
    bare = [*records[:-1], (28, pack('<H', depth)), records[-1]]
    return cut, patch, snapshot(source, java, scratch, bare, stop).crop(cut)


def hold_layers(source, name, stop, regions, records, still, java, scratch, output, files, *,
                definitions=None):
    groups = combined_regions(regions, stop)
    cut, patch, underlay = (gate_foreground(source, stop, regions, definitions, records, java, scratch, output, files)
                            if definitions is not None else (None, None, None))

    # Preserve the source compositing inside each independently animated
    # region while retaining the rest of the stage as a single static image.
    longest = max(period for _, _, _, period, _ in groups)
    movie = scratch / f'{name}-held.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, [*records, *([(1, b'')] * longest)], stop + longest))
    frames = render(movie, java, scratch, stop, stop + longest)
    movie.unlink()
    if difference(frames[0], still):
        raise ValueError(f'Unexpected {name} hold entry at frame {stop}')
    fixed = still.copy()
    animated = []
    for depth, symbols, region, period, phase in groups:
        cells = [frame.crop(region) for frame in frames[:period]]
        # Keep authored alpha above the local OK button at its overlapping edge.
        if cut and depth == patch['depth']:
            local = (cut[0] - region[0], cut[1] - region[1], cut[2] - region[0], cut[3] - region[1])
            for cell in cells:
                cell.paste((0, 0, 0, 0), local)
        ordered = cells[-phase:] + cells[:-phase] if phase else cells
        identifier = '-'.join(map(str, symbols))
        suffix = f'-{depth}' if sum(other[1] == symbols for other in groups) > 1 else ''
        atlas = phase_sheet(output, files, f'{name}-hold-{identifier}-{stop}{suffix}.webp', ordered)
        animated.append(atlas | dict(x=region[0], y=region[1], depth=depth, sheet=atlas['sheet'] | dict(phase=phase)))
        fixed.paste((0, 0, 0, 0), region)
    if cut:
        fixed.paste(underlay, cut[:2])
        animated.append(patch)
    backdrop = compact_still(output, files, f'{name}-hold-base-{stop}.webp', fixed)
    layers = [backdrop | dict(depth=0), *animated]
    for elapsed, frame in enumerate(frames):
        if difference(compose_preview(output, layers, elapsed), frame):
            raise ValueError(f'{name} hold layers do not reproduce source frame {stop}, tick {elapsed}')
    return layers


def motion_asset(output, files, name, frames):
    layer = publish_animation(output, files, name, frames, loop=1)
    path = output / name
    # A coalesced opaque frame can occupy only the 760px movie within its
    # transparent 780px canvas. libwebp omits VP8X alpha for that cropped
    # frame, which makes the uncovered canvas opaque in strict decoders.
    data = bytearray(path.read_bytes())
    if (data[8:16] == b'WEBPVP8X' and data[20] & 0x12 == 0x02
            and data[30:34] == b'ANIM' and data[38:42] == bytes(4)
            and data[44:48] == b'ANMF' and frames[0].getchannel('A').getextrema()[0] < 255):
        frame_size = unpack_from('<I', data, 48)[0]
        if len(data) == 52 + frame_size + (frame_size % 2):
            data[20] |= 0x10
            path.write_bytes(data)
            files[name] = sha256(data).hexdigest()
    return layer, verify_animation(path, frames)


def persistent_bonus_holds(segments, files):
    tracks = []
    for first, last, count in ((34, 73, 3), (132, 145, 2)):
        layers = [layer for segment in segments if first <= segment['stopFrame'] <= last
                  for layer in segment['holdLayers'] if layer['depth'] == 49 and 'sheet' in layer]
        sprites = {(files[layer['file']], layer['x'], layer['y'], layer['width'], layer['height']) for layer in layers}
        if len(layers) != count or len(sprites) != 1:
            raise ValueError(f'Original Bonus sprite changed across frames {first}–{last}')
        tracks.append(dict(fromFrame=first, throughFrame=last, holdFiles=[layer['file'] for layer in layers]))
    return tracks


def persistent_change_holds(segments, files, output):
    """Change's nested loops keep their own clock while the root waits at a stop.

    A track starts at a stop whose held sprite reappears, cell for cell, in every later root frame: in the
    following motion at the phase that frame implies, and at each later stop as the same atlas. It ends before
    the first frame where the root covers, moves or removes the sprite, so the player's copy hides nothing.
    """
    from PIL import Image, ImageChops, ImageSequence

    decoded = {}

    def root_frame(frame):
        segment = next((row for row in segments if row['startFrame'] <= frame <= row['stopFrame']), None)
        if segment is None:
            return None, None
        motion = segment['motion']
        if motion['file'] not in decoded:
            with Image.open(output / motion['file']) as movie:
                decoded[motion['file']] = [image.convert('RGB') for image in ImageSequence.Iterator(movie)]
        images = decoded[motion['file']]
        index = frame - segment['startFrame']
        return (images[index] if index < len(images) else None), motion

    stops = {segment['stopFrame']: segment for segment in segments}
    last_frame = segments[-1]['stopFrame']
    tracks, covered = [], set()
    for segment in segments:
        start = segment['stopFrame']
        for layer in segment.get('holdLayers', ()):
            key = (layer['depth'], start)
            if 'sheet' not in layer or key in covered:
                continue
            width, height = layer['width'], layer['height']
            columns, period, phase = (layer['sheet'][name] for name in ('columns', 'frames', 'phase'))
            with Image.open(output / layer['file']) as image:
                atlas = image.convert('RGB')
            hold_files, through = [layer['file']], start
            for frame in range(start + 1, last_frame + 1):
                image, motion = root_frame(frame)
                if image is None:
                    break
                cell = (phase + frame - start) % period
                x, y = layer['x'] - motion['x'], layer['y'] - motion['y']
                expected = atlas.crop((cell % columns * width, cell // columns * height,
                                       cell % columns * width + width, cell // columns * height + height))
                if ImageChops.difference(image.crop((x, y, x + width, y + height)), expected).getbbox():
                    break
                if frame in stops:
                    same = next((row for row in stops[frame].get('holdLayers', ())
                                 if row['depth'] == layer['depth'] and 'sheet' in row
                                 and files[row['file']] == files[layer['file']]
                                 and all(row[name] == layer[name] for name in ('x', 'y', 'width', 'height'))
                                 and row['sheet'] == layer['sheet'] | dict(phase=(phase + frame - start) % period)),
                                None)
                    if same is None:
                        break
                    hold_files.append(same['file'])
                    covered.add((layer['depth'], frame))
                through = frame
            if through > start:
                tracks.append(dict(fromFrame=start, throughFrame=through, depth=layer['depth'], holdFiles=hold_files))
    return tracks


def extract(source, ffdec, name, film, output, scratch):
    output.mkdir(parents=True, exist_ok=True)
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx160m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    all_tags = list(tags(source))
    records, frame_ends = source_records(all_tags, film, name)
    stops = film['stops']
    enter = film['enter_frame']
    gate_frame, gate_symbol, gate_depth, _ = CHANGE_GATE
    early_frames = {stop - 1 for stop in stops[:-1] if name != 'change' or stop != gate_frame}
    outer_frames = {1, enter - 1, *range(enter, enter + len(film['fade']))}
    bonus_frames = {BONUS_OK_FIRST} if name == 'bonus' else set()
    display = timeline(all_tags, set(stops) | early_frames | outer_frames | bonus_frames)
    definitions = [(kind, data) for kind, data in records if kind not in DETACHED_TAGS]
    movie = scratch / f'{name}.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, records, stops[-1]))
    button, cue, files = shared_controls(source, records, java, scratch, output, name, film)
    button, track = original_exit(display, film, button)
    if name == 'bonus':
        button['handCursor'] = True
    buttons = {}
    if name == 'change':
        publish = partial(publish_layer, output, files)
        rows = display[gate_frame]
        buttons[f'action-{gate_frame}'] = (button_definition(rows, CHANGE_GATE[1:], label='OK')
                                          | button_states(movie, java, scratch, publish, gate_symbol,
                                                          f'action-{gate_frame}', (152, 24)))
        buttons['decorative-left-ok'] = button_definition(rows, CHANGE_LEFT_OK)
        buttons['decorative-close'] = (button_definition(rows, CHANGE_CLOSE, offset=(12.5, 12.5))
                                       | close_button_states(source, records[:frame_ends[gate_frame - 1]],
                                                             java, scratch, publish))
    else:
        buttons['decorative-ok'] = button_definition(display[BONUS_OK_FIRST], BONUS_OK) | dict(
            hit=BONUS_OK_HIT, clipPath=BONUS_OK_CLIP)
        if display[BONUS_OK_FIRST][BONUS_OK[1]] != display[stops[-1]][BONUS_OK[1]]:
            raise ValueError('Unexpected original Bonus OK placement at the ending')
    segments = []
    cache = {}
    start = 1
    for stop in stops:
        frames = render(movie, java, scratch, start, stop)
        still = frames[-1]
        motion, count = motion_asset(output, files, f'{name}-play-{start}-{stop}.webp', frames)
        del frames
        segment = dict(startFrame=start, stopFrame=stop, motion=motion)
        held = records[:frame_ends[stop - 1]]
        rows = display[stop]
        if name == 'change' and stop == gate_frame:
            if rows.get(gate_depth, {}).get('symbol') != gate_symbol or source_cue(rows):
                raise ValueError('Missing original Change local action')
            held[-1:-1] = [(28, pack('<H', depth)) for depth in (gate_depth, CHANGE_CLOSE[1])]
            gate = scratch / 'gate.swf'
            gate.write_bytes(export_swf(source, VIEWPORT, held, stop))
            still, = render(gate, java, scratch, stop, stop)
            gate.unlink()
            segment['choices'] = [
                stopped_choice(button_name, stop, definition, None if definition.get('hoverOnly') else stop + 1)
                for button_name, definition in buttons.items()
            ]
        elif stop != stops[-1]:
            segment.update(page_control(rows, stop, film))
        elif film['continue_depth'] in rows or source_cue(rows):
            raise ValueError(f'Unexpected continue after original terminal frame {stop}')
        if name == 'bonus' and stop >= BONUS_OK_FIRST:
            # The decorative button stays in the movie below the final page control.
            segment.setdefault('choices', []).append(dict(button='decorative-ok',
                                                           fromFrame=max(start, BONUS_OK_FIRST), toFrame=stop))
        segment['still'] = compact_still(output, files, f'{name}-stop-{stop}.webp', still)
        moving = {depth: row for depth, row in sorted(rows.items()) if row['symbol'] in film['periods']}
        if moving:
            regions = hold_regions(source, name, moving, film['periods'], definitions, java, scratch, cache)
            gate_definitions = definitions if name == 'change' and stop == gate_frame else None
            segment['holdLayers'] = hold_layers(source, name, stop, regions, held, still,
                                               java, scratch, output, files, definitions=gate_definitions)
        segments.append(segment)
        print(f'{name} frames {start}–{stop}, {count} encoded', flush=True)
        start = stop + 1
    add_continue_hover(display, segments, buttons)
    topic = film['topic']
    manifest = dict(source=f'public/image/tutorial/tut_{name}_ch.swf', sourceSha256=film['digest'],
                    rendererSha256=FFDEC_SHA256, stage=STAGE, movieStage=MOVIE_STAGE,
                    frameRate=FRAME_RATE, frameCount=stops[-1], labels=film['labels'], startLabel=name,
                    nextButton=button, outerPositions=track, cue=cue, segments=segments, files=files)
    if buttons:
        manifest['buttons'] = buttons
    if name == 'bonus':
        manifest['persistentHolds'] = persistent_bonus_holds(segments, files)
    else:
        manifest['persistentHolds'] = persistent_change_holds(segments, files, output)
    temporary = output / f'.topic-{topic}.tmp'
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(output / f'topic-{topic}.json')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    parser.add_argument('--topic', choices=FILMS, required=True)
    args = parser.parse_args()
    film = FILMS[args.topic]
    source = args.assets / 'public/image/tutorial' / f'tut_{args.topic}_ch.swf'
    if sha256(source.read_bytes()).hexdigest() != film['digest'] or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original tutorial source or renderer hash mismatch')
    with TemporaryDirectory(prefix=f'unlight-lobby-tutorial-{args.topic}-') as directory:
        extract(source, args.ffdec, args.topic, film, args.output, Path(directory))
