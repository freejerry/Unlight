#!/usr/bin/env python3
"""Extract the original Traditional Chinese Duel Lobby tutorial and its three branches."""
import argparse
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
from struct import pack, unpack_from
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from PIL import Image

from extract_lobby_tutorial_change_bonus_art import exit_hit, hold_layers, hold_regions, motion_asset
from extract_lobby_tutorial_battle_art import carried_cell, carry_records, root_images
from extract_lobby_tutorial_entrance_art import MOVIE_STAGE, VIEWPORT, controls
from extract_lobby_tutorial_event_art import original_opacity
from extract_onboarding_tutorial_art import (FFDEC_SHA256, FRAME_RATE, STAGE, export_swf, load,
                                            publish_animation, publish_layer)
from extract_onboarding_tutorial_battle_art import compact_still
from extract_onboarding_tutorial_battle_hold_art import (DETACHED_TAGS, IDENTITY, authored_sprite_tag, depth_of,
                                                        difference, phase_sheet, placement, render, rendered_phase,
                                                        snapshot, timeline)
from extract_quest_hit_art import swf_tag
from source_stage_art import tags

SOURCE = 'public/image/tutorial/tut_duel_ch.swf'
SOURCE_SHA256 = '962253da3194bfe9e4071c65e1304b4e899ad47962a24a176b36935c19930d13'
LABELS = {'duel': 1, 'root': 141, 'ch': 150, 'room': 219, 'quick': 339}
STOPS = (32, 52, 77, 102, 127, 149, 169, 192, 206, 218, 233, 241, 274, 284, 304,
         317, 329, 338, 353, 365, 390, 403, 419)
RETURNS = (218, 338, 419)
MENU_STOP, MENU_ENABLED = 149, 147
# DefineButton2 #13 shares its shape and child timeline across all three choices.
MENU = (
    ('channel', '頻道詳細說明', 32, 124, LABELS['ch']),
    ('room', '對戰室詳細說明', 35, 236, LABELS['room']),
    ('quick', '快速比賽詳細說明', 38, 348, LABELS['quick']),
)
MENU_MATRIX = ((65516, 65363), (0, 0), (11360, 2480))
MENU_BOX = (568, 730, 124, 143)
MENU_PULSE = bytes.fromhex('01 0b 00 02 00 0c a2 80 04')
MENU_BASE = bytes.fromhex('01 07 00 01 00 04 80 04')
MENU_RECORDS = tuple(bytes.fromhex(record) for record in (
    '0e 07 00 01 00 00 e8 b3 2c cb 34 00 4d 13 44 d0 00', '0e 0c 00 02 00 00 04',
))
EXIT_ID, EXIT_DEPTH, CUE_ID, CONTINUE_DEPTH = 24, 41, 43, 47
EXIT_RECORDS = tuple(bytes.fromhex(record) for record in (
    '01 12 00 02 00 00 04', '01 0e 00 01 00 00 04',
    '0f 14 00 04 00 15 92 2a 80 04', '01 16 00 05 00 15 73 6c 00 04',
))
# The seven 30-frame wrappers retain their local outline instance across their
# unchanged root pose. The outline independently loops at its 24 authored ticks.
HOLD_PERIODS = dict.fromkeys((52, 55, 67, 83, 89, 94, 97), 24) | {77: 12}


def root_records(authored):
    records, ends, labels, display = [], [], {}, {}
    menu_depths = {chapter[2] for chapter in MENU}
    for kind, data in authored:
        depth = depth_of(kind, data)
        if depth in (EXIT_DEPTH, CONTINUE_DEPTH):
            continue
        if kind in (26, 70, 28):
            row = display.get(depth, {})
            if kind == 28:
                display.pop(depth, None)
            else:
                row = placement(kind, data, row, len(ends) + 1)
                display[depth] = row
            if depth in menu_depths and row.get('symbol') == 13:
                continue
        if kind == 43:
            labels[data.rstrip(b'\0').decode('ascii')] = len(ends) + 1
        records.append((kind, data))
        if kind == 1:
            ends.append(len(records))
    if labels != LABELS or len(ends) != STOPS[-1]:
        raise ValueError('Unexpected original Duel tutorial timeline')
    return records, ends


def quiet_cue(records):
    for kind, data in records:
        if kind == 39 and unpack_from('<H', data)[0] == CUE_ID:
            _, length = unpack_from('<HH', data)
            if length != 39:
                raise ValueError('Unexpected original Duel cue length')
            data = data[:4] + swf_tag(1) * length + swf_tag(0)
        yield kind, data


def crop_movie(source, java, scratch, records, frames):
    movie = scratch / 'menu-control.swf'
    movie.write_bytes(export_swf(source, MENU_BOX, records, frames))
    images = []
    for start in range(1, frames + 1, 12):
        end = min(frames, start + 11)
        with TemporaryDirectory(dir=scratch) as folder:
            run([*java, '-select', f'{start}-{end}', '-format', 'frame:png', '-export', 'frame', folder, movie],
                check=True, stdout=DEVNULL)
            images.extend(load(Path(folder) / f'{frame}.png') for frame in range(start, end + 1))
    movie.unlink()
    if any(image.size != (162, 19) for image in images):
        raise ValueError('Unexpected Duel menu artwork size')
    return images


def menu_variant(definitions, mode):
    for kind, data in definitions:
        if kind == 34 and unpack_from('<H', data)[0] == 13:
            if any(data.count(record) != 1 for record in (MENU_BASE, MENU_PULSE, *MENU_RECORDS)):
                raise ValueError('Unexpected original Duel button data')
            if mode == 'base':
                data = data.replace(MENU_PULSE, b'', 1)
            elif mode == 'over':
                data = data.replace(MENU_BASE, b'', 1).replace(MENU_PULSE, b'', 1)
                for record in MENU_RECORDS:
                    data = data.replace(record, bytes((record[0] | 1,)) + record[1:], 1)
        yield kind, data


def menu_controls(source, java, scratch, definitions, authored_display, output, files):
    states = {}
    for mode in ('base', 'over', 'plain'):
        records = [*menu_variant(definitions, mode), authored_sprite_tag(13, MENU_MATRIX, b''), (1, b'')]
        image, = crop_movie(source, java, scratch, records, 1)
        states[mode] = image
    # Retain #11 one level below its root transform, including its authored
    # one-pixel offset. A standalone DefineButton export only returns Up tick 1.
    wrapper = pack('<HH', 0xfffe, 1)
    wrapper += swf_tag(*authored_sprite_tag(11, (*IDENTITY[:2], (20, 20)), b''))
    wrapper += swf_tag(1) + swf_tag(0)
    records = [*definitions, (39, wrapper), authored_sprite_tag(0xfffe, MENU_MATRIX, b''), *([(1, b'')] * 36)]
    pulse = crop_movie(source, java, scratch, records, 36)
    if difference(Image.alpha_composite(states['base'], pulse[0]), states['plain']) > 1:
        raise ValueError('Duel button layers do not reproduce the original Up state')
    if difference(pulse[0], pulse[-1]) or not any(difference(pulse[0], image) for image in pulse[1:-1]):
        raise ValueError('Unexpected source Duel menu button pulse')
    still = publish_layer(output, files, 'duel-menu-pulse.png', pulse[0])
    atlas = phase_sheet(output, files, 'duel-menu-pulse.webp', pulse[:-1]) | dict(x=0, y=0)
    up = publish_layer(output, files, 'duel-menu-up.png', states['base'])
    over = publish_layer(output, files, 'duel-menu-over.png', states['over'])
    buttons, choices = {}, []
    for name, label, depth, y, target in MENU:
        for frame in range(LABELS['root'], MENU_STOP + 1):
            item = authored_display[frame][depth]
            if (item['symbol'], item['placed'], item['matrix']) != (
                    13, LABELS['root'], (*MENU_MATRIX[:2], (11360, y * 20))):
                raise ValueError(f'Unexpected original Duel choice {name}, frame {frame}')
        sx, sy = MENU_MATRIX[0]
        buttons[name] = dict(label=label, hit=[568, y, 161.95 * sx / 65536, 18.95 * sy / 65536],
                             depth=depth, up=up, over=over, down=over, pulse=dict(still=still, atlas=atlas))
        choices.append(dict(button=name, fromFrame=LABELS['root'], pointerBeforeEnabled=True,
                            enabledFromFrame=MENU_ENABLED, toFrame=MENU_STOP, targetFrame=target))
    return buttons, choices


def outer_track(display, button):
    points = ((1, (848, 64), 256), (138, (848, 64), 256), (139, (712, 608), 51),
              (140, (712, 608), 154), (141, (712, 608), 256), (149, (712, 608), 256),
              (150, (828, 574), 256), (419, (828, 574), 256))
    for frame, center, opacity in points:
        row = display[frame][EXIT_DEPTH]
        if (row['symbol'], row['matrix'][2], original_opacity(row)) != (
                EXIT_ID, tuple(value * 20 for value in center), opacity):
            raise ValueError(f'Unexpected original Duel Exit position at frame {frame}')
    return button | dict(depth=EXIT_DEPTH, hit=exit_hit(points[0][1])), [
        dict(frame=frame, hit=exit_hit(center), opacity=alpha / 256)
        for frame, center, alpha in points if frame in (139, 140, 141, 150)
    ]


def page_control(rows, stop):
    click = rows[CONTINUE_DEPTH]
    (depth, cue), = [(depth, row) for depth, row in rows.items() if row['symbol'] == CUE_ID]
    (sx, sy), skew, (x, y) = cue['matrix']
    _, click_skew, (left, top) = click['matrix']
    if click['symbol'] != 36 or skew != (0, 0) or click_skew != (0, 0):
        raise ValueError(f'Unexpected original Duel pager at frame {stop}')
    control = dict(type='continue', depth=CONTINUE_DEPTH, hit=[left / 20, top / 20, *MOVIE_STAGE])
    if stop in RETURNS:
        control.update(targetFrame=LABELS['root'], label='返回對戰大廳教學選單')
    result = dict(control=control, cuePosition=[x / 20, y / 20, 32 * sx / 65536, 44 * sy / 65536], cueDepth=depth)
    if (phase := stop - cue['placed']):
        result['cuePhase'] = phase
    return result


def add_page_previews(display, segments, buttons):
    # Keep the original right edge's last two twip samples inside the Web hit rectangle.
    hit = [0, 0, MOVIE_STAGE[0] + 0.1, MOVIE_STAGE[1]]
    for segment in segments:
        start = segment['startFrame']
        if start < LABELS['ch']:
            continue
        if start < LABELS['room']:
            branch = 'channel'
        elif start < LABELS['quick']:
            branch = 'room'
        else:
            branch = 'quick'
        button = f'{branch}-page-preview'
        buttons.setdefault(button, dict(hoverOnly=True, depth=CONTINUE_DEPTH, hit=hit))
        stop = segment['stopFrame']
        first = stop - 1
        preview = display[first].get(CONTINUE_DEPTH)
        if not preview or preview['placed'] != first or preview != display[stop].get(CONTINUE_DEPTH):
            raise ValueError(f'Unexpected original Duel pager preview at frame {first}')
        control = segment['control']
        control['hit'] = [*control['hit'][:2], *hit[2:]]
        control['handCursor'] = True
        choice = dict(button=button, fromFrame=first, toFrame=first)
        if control['hit'] != hit:
            # Keep translated fractional edges from snapping outside the authored rectangle.
            clip = f'path("M 0 0 H {hit[2]} V {hit[3]} H 0 Z")'
            control['clipPath'] = clip
            choice.update(hit=control['hit'], clipPath=clip)
        segment.setdefault('choices', []).append(choice)


def persistent_holds(segments, files):
    # These two source placements retain their child instance and screen
    # coordinates over the intervening root motion and each successive stop.
    tracks = []
    for first, last, depth, count in ((304, 338, 20, 4), (390, 403, 16, 2)):
        layers = [layer for segment in segments if first <= segment['stopFrame'] <= last
                  for layer in segment['holdLayers'] if layer['depth'] == depth and 'sheet' in layer]
        placement = {(files[layer['file']], layer['x'], layer['y'], layer['width'], layer['height'])
                     for layer in layers}
        if len(layers) != count or len(placement) != 1:
            raise ValueError(f'Unexpected original continuing Duel animation {first}–{last}')
        tracks.append(dict(fromFrame=first, throughFrame=last, holdFiles=[layer['file'] for layer in layers]))
    return tracks



def carry_channel_marker(source, java, scratch, output, files, segments, records, display):
    first, last, depth, symbol, period = 169, 192, 16, 67, 24
    stops = {segment['stopFrame']: segment for segment in segments}
    first_stop, last_stop = stops[first], stops[last]
    initial = display[first][depth]
    if initial['symbol'] != symbol or initial['placed'] != 158 or depth in display[last + 1]:
        raise ValueError('Unexpected original Duel Channel marker lifetime')

    # Cut out this one placement while retaining the original viewport and all other actors.
    hidden = dict(fromFrame=first - 1, throughFrame=last, depth=depth)
    bare = list(carry_records(records, [(hidden, None, initial)], display))
    movie = scratch / 'duel-channel-bare.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, bare, STOPS[-1]))
    motion = render(movie, java, scratch, first + 1, last - 1)
    frame_ends = [index + 1 for index, (kind, _) in enumerate(bare) if kind == 1]
    stills = {frame: snapshot(source, java, scratch, list(quiet_cue(bare[:frame_ends[frame - 1]])), frame)
              for frame in (first, last)}
    motion.append(stills[last])

    # Use one atlas per authored scale and subpixel origin, sharing the phase across them.
    definitions = [(kind, data) for kind, data in records if kind not in DETACHED_TAGS and kind != 0]
    origin = 100
    atlases, poses, path = [], {}, []
    phase = (first - initial['placed']) % period
    reference = [load(output / first_stop['still']['file']), *root_images(output / last_stop['motion']['file'])]
    for frame, background, original in zip(range(first, last + 1), [stills[first], *motion], reference, strict=True):
        row = display[frame][depth]
        if (row['symbol'], row['placed'], row['color']) != (symbol, initial['placed'], initial['color']):
            raise ValueError(f'Unexpected original Duel Channel marker at frame {frame}')
        scale, skew, (tx, ty) = row['matrix']
        fractional = (scale, skew, (origin * 20 + tx % 20, origin * 20 + ty % 20))
        if fractional not in poses:
            index = len(atlases)
            (left, top), cells = rendered_phase(
                source, java, scratch, definitions, row | dict(matrix=fractional), period)
            atlas = phase_sheet(output, files, f'duel-channel-marker-{index}.webp', cells)
            atlases.append(dict(file=atlas['file'], width=atlas['width'], height=atlas['height'],
                                columns=atlas['sheet']['columns']))
            poses[fractional] = index, left - origin, top - origin, cells
        index, left, top, cells = poses[fractional]
        x, y = left + tx // 20, top + ty // 20
        entry = [frame, index, x, y]
        if not path or path[-1][1:] != entry[1:]:
            path.append(entry)
        combined = background.copy()
        combined.alpha_composite(cells[(phase + frame - first) % period], (x, y))
        if difference(combined, original):
            raise ValueError(f'Duel Channel marker does not reconstruct original frame {frame}')

    for stop in (first_stop, last_stop):
        backdrop, old_marker = stop['holdLayers']
        if old_marker['depth'] != depth or old_marker['sheet']['frames'] != period:
            raise ValueError(f"Unexpected Duel Channel hold layers at frame {stop['stopFrame']}")
        bare_still = compact_still(output, files, backdrop['file'], stills[stop['stopFrame']])
        stop['holdLayers'] = [bare_still | dict(depth=backdrop['depth'])]
        (output / old_marker['file']).unlink()
        del files[old_marker['file']]

    last_stop['motion'], _ = motion_asset(output, files, last_stop['motion']['file'], motion)
    return dict(fromFrame=first, throughFrame=last, depth=depth, transparent=True, frames=period,
                phase=phase, holdFiles=[], atlases=atlases, path=path)


def carry_room_indicators(source, java, scratch, output, files, segments, records, ends, display):
    first, last = 241, 242
    stops = {segment['stopFrame']: segment for segment in segments}
    _, marker, guide = stops[first]['holdLayers']
    for layer, symbol in ((marker, 67), (guide, 77)):
        depth = layer['depth']
        row = display[first][depth]
        if row['symbol'] != symbol or row != display[last][depth] or depth in display[last + 1]:
            raise ValueError(f'Unexpected original Duel Room indicator at depth {depth}')

    # The illustrations under the guide change at frame 242. Export its loop on
    # that frame's own backdrop and switch atlases without restarting the clock.
    period = marker['sheet']['frames']
    held = list(quiet_cue(records[:ends[last - 1]]))
    held.extend((1, b'') for _ in range(period - 1))
    movie = scratch / 'duel-room-held.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, held, last + period - 1))
    original = render(movie, java, scratch, last, last + period - 1)
    motion = next(root_images(output / stops[274]['motion']['file']))
    x, y = guide['x'], guide['y']
    guide_box = (x, y, x + guide['width'], y + guide['height'])
    mx, my = marker['x'], marker['y']
    marker_box = (mx, my, mx + marker['width'], my + marker['height'])
    for box in (guide_box, marker_box):
        if difference(original[0].crop(box), motion.crop(box)):
            raise ValueError('The exported Duel Room backdrop differs at frame 242')

    marker_atlas = load(output / marker['file'])
    guide_cells = [frame.crop(guide_box) for frame in original]
    guide_period = guide['sheet']['frames']
    for wait, frame in enumerate(original):
        if (difference(carried_cell(marker_atlas, marker, wait + 1), frame.crop(marker_box))
                or difference(guide_cells[wait], guide_cells[wait % guide_period])
                or guide_cells[wait].getchannel('A').getextrema() != (255, 255)):
            raise ValueError(f'Duel Room indicator phase differs after {wait} frames')
    phase = (guide['sheet']['phase'] + 1) % guide_period
    cells = guide_cells[:guide_period]
    next_guide = phase_sheet(output, files, 'duel-hold-77-242.webp', cells[-phase:] + cells[:-phase])

    def atlas(layer):
        return dict(file=layer['file'], width=layer['width'], height=layer['height'],
                    columns=layer['sheet']['columns'])

    return [
        dict(fromFrame=first, throughFrame=last, holdFiles=[marker['file']]),
        dict(fromFrame=first, throughFrame=last, depth=guide['depth'], frames=guide_period,
             phase=guide['sheet']['phase'], holdFiles=[guide['file']], atlases=[atlas(guide), atlas(next_guide)],
             path=[[first, 0, x, y], [last, 1, x, y]]),
    ]


def carry_room_cue(source, java, scratch, output, files, segments, records, display, cue):
    first, last = 241, 243
    before = next(segment for segment in segments if segment['stopFrame'] == first)
    after = next(segment for segment in segments if segment['startFrame'] == first + 1)
    depth = before['cueDepth']
    row = display[first][depth]
    if (row['symbol'] != CUE_ID or row['placed'] != first or depth in display[last + 1]
            or any(display[frame].get(depth) != row for frame in range(first + 1, last + 1))):
        raise ValueError('Unexpected original Duel Room cue lifetime')

    spec = dict(fromFrame=first, throughFrame=last, depth=depth)
    bare = list(carry_records(records, [(spec, None, row)], display))
    movie = scratch / 'duel-room-cue-bare.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, bare, STOPS[-1]))
    work = render(movie, java, scratch, first + 1, last)
    name = after['motion']['file']
    previous = list(root_images(output / name))
    strip = load(output / cue['strip']['file'])
    x, y, width, height = (int(value) for value in before['cuePosition'])
    for index, background in enumerate(work):
        top = (index + 1) * height
        preview = background.copy()
        preview.alpha_composite(strip.crop((0, top, width, top + height)), (x, y))
        if difference(preview, previous[index]) > 1:
            raise ValueError(f'Duel Room cue does not reconstruct frame {first + index + 1}')
    after['motion'], _ = motion_asset(output, files, name, [*work, *previous[len(work):]])
    before['cueThroughFrame'] = last


def extract(source, ffdec, output, scratch):
    output.mkdir(parents=True, exist_ok=True)
    files = {}
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx160m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    authored = list(tags(source))
    raw_display = timeline(authored, range(1, STOPS[-1] + 1))
    records, ends = root_records(authored)
    quiet = list(quiet_cue(records))
    definitions = [(kind, data) for kind, data in records if kind not in DETACHED_TAGS and kind != 0]
    movie = scratch / 'duel.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, records, STOPS[-1]))
    control_files = scratch / 'controls'
    control_files.mkdir()
    button, cue = controls(source, records, java, control_files,
                           lambda name, image: publish_layer(output, files, name.replace('entrance-', 'duel-'), image),
                           lambda name, frames, loop: publish_animation(
                               output, files, name.replace('entrance-', 'duel-'), frames, loop=loop),
                           exit_id=EXIT_ID, cue_id=CUE_ID, pulse_id=18, frame_count=STOPS[-1], pieces=EXIT_RECORDS)
    button, outer = outer_track(raw_display, button)
    buttons, choices = menu_controls(source, java, scratch, definitions, raw_display, output, files)
    segments, locations = [], {}
    start = 1
    for stop in STOPS:
        frames = render(movie, java, scratch, start, stop - 1)
        held = quiet[:ends[stop - 1]]
        still = snapshot(source, java, scratch, held, stop)
        frames.append(still)
        motion, count = motion_asset(output, files, f'duel-play-{start}-{stop}.webp', frames)
        segment = dict(startFrame=start, stopFrame=stop, motion=motion,
                       still=compact_still(output, files, f'duel-stop-{stop}.webp', still))
        if stop == MENU_STOP:
            segment['choices'] = choices
            motion, _ = motion_asset(output, files, f'duel-play-{LABELS["root"]}-{stop}.webp',
                                     frames[LABELS['root'] - start:])
            return_segment = segment | dict(startFrame=LABELS['root'], motion=motion)
        else:
            del frames
            rows = raw_display[stop]
            segment.update(page_control(rows, stop))
            moving = {depth: row for depth, row in sorted(rows.items()) if row['symbol'] in HOLD_PERIODS}
            if moving:
                regions = hold_regions(source, 'duel', moving, HOLD_PERIODS, definitions, java, scratch, locations)
                segment['holdLayers'] = hold_layers(
                    source, 'duel', stop, regions, held, still, java, scratch, output, files)
        segments.append(segment)
        print(f'Duel frames {start}–{stop}, {count} encoded', flush=True)
        start = stop + 1
    segments.append(return_segment)
    marker = carry_channel_marker(source, java, scratch, output, files, segments, records, raw_display)
    room = carry_room_indicators(source, java, scratch, output, files, segments, records, ends, raw_display)
    carry_room_cue(source, java, scratch, output, files, segments, records, raw_display, cue)
    add_page_previews(raw_display, segments, buttons)
    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256,
                    stage=STAGE, movieStage=MOVIE_STAGE, frameRate=FRAME_RATE, frameCount=STOPS[-1],
                    labels=LABELS, startLabel='duel', nextButton=button, outerPositions=outer, cue=cue,
                    buttons=buttons, prefetchChoices=True, segments=segments, files=files,
                    persistentHolds=[marker, *room, *persistent_holds(segments, files)])
    (output / 'topic-11.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256 or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original Duel source or renderer hash mismatch')
    with TemporaryDirectory(prefix='unlight-lobby-tutorial-duel-') as directory:
        extract(source, args.ffdec, args.output, Path(directory))
