#!/usr/bin/env python3
"""Render the pinned Traditional Chinese Lobby Quest tutorial and its branches."""
import argparse
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
from struct import pack, unpack_from
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from PIL import Image

from extract_lobby_tutorial_change_bonus_art import hold_layers, hold_regions, motion_asset
from extract_lobby_tutorial_entrance_art import MOVIE_STAGE, VIEWPORT, controls, get_sprite
from extract_lobby_tutorial_event_art import ENTRANCE_ART, original_opacity
from extract_onboarding_tutorial_art import (
    FFDEC_SHA256, FRAME_RATE, STAGE, export_swf, load, publish_animation, publish_layer,
)
from extract_onboarding_tutorial_battle_art import compact_still
from extract_onboarding_tutorial_battle_hold_art import (
    DETACHED_TAGS, depth_of, difference, phase_sheet, placement, render, timeline,
)
from extract_onboarding_tutorial_ending_art import verify_animation
from source_stage_art import tags

SOURCE = 'public/image/tutorial/tut_quest_ch.swf'
SOURCE_SHA256 = 'afef9eeb38d4236c94a047d71322a50e7e5d30a5e4310ca40c49ec8801d436f8'
LABELS = {'quest_outline': 1, 'quest': 58, 'quest_search': 73, 'quest_quest': 179}
STOPS = (26, 43, 57, 72, 96, 109, 131, 153, 167, 178, 201, 222, 243, 264, 287, 311, 334, 357, 368)
EXIT_ID, EXIT_DEPTH = 17, 36
CUE_ID, CUE_DEPTH = 36, 30
CONTINUE_ID, CONTINUE_DEPTH = 29, 42
MENU_ID, MENU_PULSE = 60, 58
MENU_PULSE_RECORD = bytes.fromhex('01 3a 00 02 00 0c a2 80 04')
MENU = {
    'search': dict(label='探索詳細說明', depth=30, hit=[560.05, 40, 161.95, 18.95], target=LABELS['quest_search']),
    'quest': dict(label='攻略詳細說明', depth=33, hit=[568.05, 472, 161.95, 18.95], target=LABELS['quest_quest']),
}
# The nominal 30-frame wrappers retain their original 24-frame child #69.
HOLD_PERIODS = {70: 24, 74: 24, 78: 12, 85: 24, 101: 24, 107: 24, 110: 24, 113: 24, 116: 24}
HOLD_STOPS = (109, 131, 153, 167, 222, 243, 264, 287, 311, 334, 357)
PERSISTENT_STOP, PERSISTENT_END, PERSISTENT_DEPTH = 153, 167, 14


def root_records(all_tags):
    records, ends, labels, active = [], [], {}, {}
    for kind, data in all_tags:
        depth = depth_of(kind, data)
        if depth in (EXIT_DEPTH, CONTINUE_DEPTH):
            continue
        if kind in (26, 70):
            previous = active.get(depth, {})
            row = placement(kind, data, previous, len(ends) + 1)
            active[depth] = row
            if row['symbol'] in (CUE_ID, MENU_ID):
                continue
            if previous.get('symbol') in (CUE_ID, MENU_ID) and not data[0] & 2:
                raise ValueError('Unexpected inherited Quest control')
        if kind == 28 and active.pop(depth, {}).get('symbol') in (CUE_ID, MENU_ID):
            continue
        if kind == 43:
            labels[data.rstrip(b'\0').decode('ascii')] = len(ends) + 1
        records.append((kind, data))
        if kind == 1:
            ends.append(len(records))
    if labels != LABELS or len(ends) != STOPS[-1]:
        raise ValueError('Unexpected original Lobby Quest timeline')
    return records, ends


def exit_track(display):
    track = []
    previous = None
    for frame, rows in display.items():
        row = rows[EXIT_DEPTH]
        if row['symbol'] != EXIT_ID or row['matrix'][:2] != ((65536, 65536), (0, 0)):
            raise ValueError(f'Unexpected original Quest Exit at frame {frame}')
        x, y = row['matrix'][2]
        state = (x, y, original_opacity(row))
        if state != previous:
            track.append(dict(frame=frame, hit=[round(x / 20 - 40.2, 2), round(y / 20 - 40.2, 2),
                                                80.4, 80.4], opacity=state[2] / 256))
        previous = state
    if [row['frame'] for row in track] != [1, 65, 66, 67, 68, 69, 73]:
        raise ValueError('Unexpected original Lobby Quest Exit track')
    return track


def exit_and_cue(source, records, java, scratch, output, files):
    folder = scratch / 'controls'
    folder.mkdir()
    local = {}
    button, cue = controls(source, records, java, folder, partial(publish_layer, folder, local),
                           partial(publish_animation, folder, local), frame_count=STOPS[-1])
    shared = json.loads((ENTRANCE_ART / 'topic-7.json').read_text())['files']
    names = {}
    for name, digest in local.items():
        art = (folder / name).read_bytes()
        existing = ENTRANCE_ART / name
        if digest == shared.get(name) and art == existing.read_bytes():
            filename = name
        else:
            filename = name.replace('entrance-', 'quest-', 1)
        destination = output / filename
        if filename != name or not destination.exists():
            destination.write_bytes(art)
        elif destination.read_bytes() != art:
            raise ValueError(f'Existing shared tutorial art differs: {filename}')
        files[filename] = digest
        names[name] = filename
    for layer in (button['up'], button['over'], button['down'], *button['pulse'].values(), cue['strip']):
        layer['file'] = names.get(layer['file'], layer['file'])
    return button, cue


def menu_art(source, records, java, scratch, output, files):
    publish = partial(publish_layer, output, files)
    detached = []
    for kind, data in records:
        if kind == 34 and unpack_from('<H', data)[0] == MENU_ID:
            if data[3:5] != b'\0\0' or data.count(MENU_PULSE_RECORD) != 1:
                raise ValueError('Unexpected original Quest option layers')
            data = data.replace(MENU_PULSE_RECORD, b'', 1)
        detached.append((kind, data))
    movie = scratch / 'menu.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, detached, STOPS[-1]))
    buttons, sprites = scratch / 'buttons', scratch / 'sprites'
    run([*java, '-selectid', str(MENU_ID), '-format', 'button:png', '-export', 'button', buttons, movie],
        check=True, stdout=DEVNULL)
    run([*java, '-selectid', str(MENU_PULSE), '-select', f'{MENU_PULSE}:1-35',
         '-format', 'sprite:png', '-export', 'sprite', sprites, source], check=True, stdout=DEVNULL)
    folder = buttons / f'DefineButton2_{MENU_ID}'
    up, over, down = (load(folder / filename) for filename in ('1_up.png', '2_over.png', '3_down.png'))
    if any(image.size != (162, 19) for image in (up, over, down)):
        raise ValueError('Unexpected original Quest menu button bounds')
    over_layer = publish('quest-menu-over.png', over)
    pulse = get_sprite(sprites, MENU_PULSE, 35)
    foreground = dict(x=.95, y=1)
    art = dict(up=publish('quest-menu-up.png', up), over=over_layer,
               down=over_layer if down.tobytes() == over.tobytes() else publish('quest-menu-down.png', down),
               pulse=dict(still=publish('quest-menu-pulse.png', pulse[16]) | foreground,
                          atlas=phase_sheet(output, files, 'quest-menu-pulse-atlas.webp', pulse) | foreground))
    return {name: art | {key: values[key] for key in ('depth', 'hit', 'label')} | dict(handCursor=True)
            for name, values in MENU.items()}


def page_control(rows, previous, stop):
    cursor = rows[CONTINUE_DEPTH]
    cue = rows[CUE_DEPTH]
    if cursor['symbol'] != CONTINUE_ID or cue['symbol'] != CUE_ID:
        raise ValueError(f'Missing original Quest continue controls at frame {stop}')
    (sx, sy), skew, (x, y) = cue['matrix']
    if skew != (0, 0):
        raise ValueError(f'Unexpected Quest cue skew at frame {stop}')
    prior_button = previous.get(CONTINUE_DEPTH)
    prior_cue = previous.get(CUE_DEPTH, {}).get('symbol')
    if prior_button != cursor or cursor['placed'] != stop - 1 or prior_cue == CUE_ID:
        raise ValueError(f'Unexpected original Quest hover-only frame before {stop}')
    control = dict(type='continue', depth=CONTINUE_DEPTH, hit=[0, 0, *MOVIE_STAGE])
    if stop in (178, 368):
        control.update(targetFrame=LABELS['quest'], label='返回任務頁')
    control['handCursor'] = True
    early = stop - 1
    choices = [dict(button='early-continue', fromFrame=early, toFrame=early)]
    return dict(control=control, cuePosition=[x / 20, y / 20, 32 * sx / 65536, 44 * sy / 65536],
                cueDepth=CUE_DEPTH, choices=choices)


def verify_menu_track(display):
    for name, button in MENU.items():
        for frame, rows in display.items():
            row = rows.get(button['depth'], {})
            on_menu = row.get('symbol') == MENU_ID
            if on_menu != (65 <= frame <= 72):
                raise ValueError(f'Unexpected Quest {name} placement at frame {frame}')
            if on_menu and row['matrix'][2] != (round((button['hit'][0] - .05) * 20), round(button['hit'][1] * 20)):
                raise ValueError(f'Unexpected Quest {name} geometry at frame {frame}')


def verify_persistent_clip(output, layer, frames):
    # The stopped actor remains in the display list after the click, and the
    # original backdrop below this small moving outline stays unchanged.
    x, y, width, height = (layer[key] for key in ('x', 'y', 'width', 'height'))
    phase, cols, period = (layer['sheet'][key] for key in ('phase', 'columns', 'frames'))
    with Image.open(output / layer['file']) as atlas:
        for elapsed, frame in enumerate(frames, start=1):
            index = (phase + elapsed) % period
            left, top = index % cols * width, index // cols * height
            cell = atlas.crop((left, top, left + width, top + height)).convert('RGBA')
            if difference(cell, frame.crop((x, y, x + width, y + height))):
                raise ValueError(f'Original Quest sprite moved or changed after frame {PERSISTENT_STOP + elapsed}')


def webp_chunk(name, data):
    return name + pack('<I', len(data)) + data + bytes(len(data) % 2)


def quest_motion(output, files, filename, frames):
    # libwebp can emit a plain VP8L image for an unchanged sequence. Keep
    # its identical pixels and original duration in a single animated frame.
    first = frames[0]
    pixels = first.tobytes()
    if any(image.tobytes() != pixels for image in frames[1:]):
        return motion_asset(output, files, filename, frames)
    descriptor = publish_layer(output, files, filename, first, lossless=True, quality=75, method=3)
    path = output / filename
    still = path.read_bytes()
    if still[8:16] != b'WEBPVP8L':
        raise ValueError(f'Unexpected compact constant Quest frame: {filename}')
    size = (first.width - 1).to_bytes(3, 'little') + (first.height - 1).to_bytes(3, 'little')
    duration = round(len(frames) * 1000 / FRAME_RATE).to_bytes(3, 'little')
    flags = 0x12 if first.getchannel('A').getextrema()[0] < 255 else 0x02
    payload = (b'WEBP' + webp_chunk(b'VP8X', bytes([flags, 0, 0, 0]) + size)
               + webp_chunk(b'ANIM', pack('<IH', 0, 1))
               + webp_chunk(b'ANMF', bytes(6) + size + duration + b'\x02' + still[12:]))
    encoded = b'RIFF' + pack('<I', len(payload)) + payload
    path.write_bytes(encoded)
    files[filename] = sha256(encoded).hexdigest()
    return descriptor, verify_animation(path, frames)


def extract(source, ffdec, output, scratch):
    output.mkdir(parents=True, exist_ok=True)
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx160m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    all_tags = list(tags(source))
    records, frame_ends = root_records(all_tags)
    display = timeline(all_tags, set(range(1, STOPS[-1] + 1)))
    verify_menu_track(display)
    outer = exit_track(display)
    files = {}
    next_button, cue = exit_and_cue(source, records, java, scratch, output, files)
    next_button.update(hit=outer[0]['hit'], depth=EXIT_DEPTH)
    buttons = menu_art(source, records, java, scratch, output, files)
    buttons['early-continue'] = dict(hit=[0, 0, *MOVIE_STAGE], depth=CONTINUE_DEPTH, hoverOnly=True)
    definitions = [(kind, data) for kind, data in records if kind not in DETACHED_TAGS]
    movie = scratch / 'quest.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, records, STOPS[-1]))

    segments, persistent, cache = [], [], {}
    start = 1
    for stop in STOPS:
        frames = render(movie, java, scratch, start, stop)
        still = frames[-1]
        if stop == PERSISTENT_END:
            verify_persistent_clip(output, persistent[0], frames)
        motion, encoded = quest_motion(output, files, f'quest-play-{start}-{stop}.webp', frames)
        del frames
        segment = dict(startFrame=start, stopFrame=stop, motion=motion,
                       still=compact_still(output, files, f'quest-stop-{stop}.webp', still))
        if stop == 72:
            segment['choices'] = [dict(button=name, fromFrame=65, targetFrame=values['target'])
                                  for name, values in MENU.items()]
        else:
            segment.update(page_control(display[stop], display[stop - 1], stop))
        moving = {z: row for z, row in sorted(display[stop].items()) if row['symbol'] in HOLD_PERIODS}
        if bool(moving) != (stop in HOLD_STOPS):
            raise ValueError(f'Unexpected live sprites at Quest stop {stop}')
        if moving:
            regions = hold_regions(source, 'quest', moving, HOLD_PERIODS, definitions, java, scratch, cache)
            held = records[:frame_ends[stop - 1]]
            layers = hold_layers(source, 'quest', stop, regions, held, still, java, scratch, output, files)
            segment['holdLayers'] = layers
            if stop in (PERSISTENT_STOP, PERSISTENT_END):
                persistent.append(next(layer for layer in layers if layer['depth'] == PERSISTENT_DEPTH
                                       and layer.get('sheet')))
        segments.append(segment)
        print(f'quest frames {start}–{stop}, {encoded} encoded', flush=True)
        start = stop + 1

    if files[persistent[0]['file']] != files[persistent[1]['file']]:
        raise ValueError('Persistent Quest pointer changes artwork across its stop')
    tracks = [dict(fromFrame=PERSISTENT_STOP, throughFrame=PERSISTENT_END,
                   holdFiles=[layer['file'] for layer in persistent])]
    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256, labels=LABELS,
                    stage=STAGE, movieStage=MOVIE_STAGE, frameRate=FRAME_RATE, frameCount=STOPS[-1],
                    startLabel='quest_outline', nextButton=next_button, outerPositions=outer,
                    buttons=buttons, cue=cue, segments=segments, persistentHolds=tracks, files=files)
    temporary = output / '.topic-9.tmp'
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(output / 'topic-9.json')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256 or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original Lobby Quest source or renderer hash mismatch')
    with TemporaryDirectory(prefix='unlight-lobby-quest-art-') as directory:
        extract(source, args.ffdec, args.output, Path(directory))
