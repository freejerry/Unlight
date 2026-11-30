#!/usr/bin/env python3
"""Render the authored TCN registration tutorial's branching quest chapter."""

import argparse
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
from struct import unpack_from
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from PIL import Image

from extract_onboarding_tutorial_art import (FFDEC_SHA256, FRAME_RATE, STAGE, export_swf, load,
                                            publish_animation, publish_layer)
from source_stage_art import tags


SOURCE = 'public/image/tutorial/tut_startquest_ch.swf'
SOURCE_SHA256 = '31cfe278cde7e30116ee9ad24db8939a1d4acac2f8e80ddb7011391949ca1dab'
LABELS = {'quest_outline': 1, 'quest': 58, 'quest_search': 73, 'quest_quest': 179}
# The original MainTimeline's stop() calls and their authored branch labels.
STOPS = (26, 43, 57, 72, 96, 109, 131, 153, 167, 178, 201, 222, 243, 264, 287, 311, 334, 357, 368)
ROOT_HIT = [0, 0, 760, 680]
NEXT_HIT = [759.8, 568, 80.4, 80.4]
ENTERED_NEXT_HIT = [671.8, 568, 80.4, 80.4]
# The 24-frame pointer inside each 30-frame highlight keeps playing while the
# root holds. Both phases (and the optional 12-frame clip) repeat after 120 frames.
HOLD_STOPS = (109, 131, 153, 167, 222, 243, 264, 287, 311, 334, 357)
HOLD_PERIOD = 120
CUE_ID, CUE_FRAMES = 45, 39
NEXT_ID, NEXT_DEPTH, NEXT_PULSE_ID = 22, 47, 17
MENU_ID, MENU_PULSE_ID = 69, 67
PULSE_RECORDS = {NEXT_ID: bytes.fromhex('01 11 00 02 00 00 04'),
                 MENU_ID: bytes.fromhex('01 43 00 02 00 0c a2 80 04')}


def root_records(source):
    records, frame_ends, labels = [], [], {}
    for kind, data in tags(source):
        if kind == 26:
            flags, depth = unpack_from('<BH', data)
            child = unpack_from('<H', data, 3)[0] if flags & 2 else None
            if depth == NEXT_DEPTH or child in (CUE_ID, MENU_ID):
                continue
        if kind == 34:
            pulse = PULSE_RECORDS.get(unpack_from('<H', data)[0])
            if pulse:
                if data[3:5] != b'\x00\x00' or data.count(pulse) != 1:
                    raise ValueError('Unexpected pulse placement in the original quest tutorial button')
                data = data.replace(pulse, b'', 1)
        if kind == 43:
            labels[data.split(b'\0', 1)[0].decode('ascii')] = len(frame_ends) + 1
        records.append((kind, data))
        if kind == 1:
            frame_ends.append(len(records))
    if labels != LABELS or len(frame_ends) != STOPS[-1]:
        raise ValueError('Unexpected original quest tutorial timeline')
    return records, frame_ends


def render_frames(movie, java, scratch, first, last):
    frames = []
    # Bound raw frame storage even for multi-clip holds. The source remains
    # staged while each scratch PNG group is discarded as soon as it is loaded.
    for begin in range(first, last + 1, 12):
        end = min(begin + 11, last)
        with TemporaryDirectory(dir=scratch) as directory:
            output = Path(directory)
            run([*java, '-select', f'{begin}-{end}', '-format', 'frame:png', '-export', 'frame',
                 output, movie], check=True, stdout=DEVNULL)
            frames.extend(load(output / f'{frame}.png') for frame in range(begin, end + 1))
    if any(frame.size != STAGE for frame in frames):
        raise ValueError('Unexpected original quest tutorial stage dimensions')
    return frames


def render_hold(source, java, scratch, records, frame_end, stop):
    held = scratch / 'held.swf'
    extra_frames = [(1, b'')] * (HOLD_PERIOD - 1)
    following = stop + len(extra_frames)
    held.write_bytes(export_swf(source, (0, STAGE[0], 0, STAGE[1]),
                                [*records[:frame_end], *extra_frames], following))
    return render_frames(held, java, scratch, stop, following)


def get_sprite(scratch, sprite_id, count):
    (directory,) = scratch.glob(f'DefineSprite_{sprite_id}*')
    return [load(directory / f'{frame}.png') for frame in range(1, count + 1)]


def button_art(scratch, sprite_root, publish, animation, *, sprite_id, pulse_id, count, name, offset):
    directory = scratch / f'DefineButton2_{sprite_id}'
    up, over, down = (load(directory / file) for file in ('1_up.png', '2_over.png', '3_down.png'))
    if over.tobytes() != down.tobytes():
        raise ValueError('Expected identical over and down artwork in the original quest tutorial')
    up_layer = publish(f'chapter-2-{name}-up.png', up)
    over_layer = publish(f'chapter-2-{name}-over.png', over)
    pulse = get_sprite(sprite_root, pulse_id, count)
    x, y = offset
    pulse_layer = dict(still=publish(f'chapter-2-{name}-pulse.png', pulse[count // 2 - 1]) | dict(x=x, y=y),
                       motion=animation(f'chapter-2-{name}-pulse.webp', pulse, loop=0) | dict(x=x, y=y))
    return dict(up=up_layer, over=over_layer, down=over_layer, pulse=pulse_layer)


def extract(source, ffdec, output, scratch):
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx192m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    output.mkdir(parents=True, exist_ok=True)
    files = {}
    publish = partial(publish_layer, output, files)
    animation = partial(publish_animation, output, files)
    records, frame_ends = root_records(source)
    viewport = (0, STAGE[0], 0, STAGE[1])
    movie = scratch / 'quest.swf'
    movie.write_bytes(export_swf(source, viewport, records, STOPS[-1]))
    sprite_root, buttons_root = scratch / 'sprites', scratch / 'buttons'
    run([*java, '-selectid', f'{CUE_ID},{NEXT_PULSE_ID},{MENU_PULSE_ID}',
         '-select', f'{CUE_ID}:1-{CUE_FRAMES},{NEXT_PULSE_ID}:1-40,{MENU_PULSE_ID}:1-35',
         '-format', 'sprite:png', '-export', 'sprite', sprite_root, source], check=True)
    run([*java, '-selectid', f'{NEXT_ID},{MENU_ID}', '-format', 'button:png', '-export', 'button',
         buttons_root, movie], check=True)
    next_button = button_art(buttons_root, sprite_root, publish, animation, sprite_id=NEXT_ID,
                             pulse_id=NEXT_PULSE_ID, count=40, name='next', offset=(0, 0))
    next_button.update(hit=NEXT_HIT, label='戰鬥的進行方式')
    menu_button = button_art(buttons_root, sprite_root, publish, animation, sprite_id=MENU_ID,
                             pulse_id=MENU_PULSE_ID, count=35, name='menu', offset=(.95, 1))
    buttons = {
        'search': menu_button | dict(hit=[560.05, 40, 161.95, 18.95], label='搜尋任務', shape='rect'),
        'quest': menu_button | dict(hit=[568.05, 472, 161.95, 18.95], label='進行任務', shape='rect'),
    }
    cue_strip = Image.new('RGBA', (32, 44 * CUE_FRAMES))
    for index, cell in enumerate(get_sprite(sprite_root, CUE_ID, CUE_FRAMES)):
        if cell.size != (32, 44):
            raise ValueError('Unexpected original quest tutorial cue geometry')
        cue_strip.paste(cell, (0, 44 * index))
    cue = dict(x=704, y=592, width=32, height=44, strip=publish('chapter-2-cue.png', cue_strip))

    segments = []
    start = 1
    for stop in STOPS:
        frames = render_frames(movie, java, scratch, start, stop)
        still = publish(f'chapter-2-stop-{stop}.png', frames[-1])
        segment = dict(startFrame=start, stopFrame=stop, still=still,
                       motion=animation(f'chapter-2-play-{start}-{stop}.webp', frames, loop=1))
        del frames
        if stop in HOLD_STOPS:
            held_frames = render_hold(source, java, scratch, records, frame_ends[stop - 1], stop)
            segment['hold'] = animation(f'chapter-2-hold-{stop}.webp', held_frames, loop=0)
            del held_frames
        if stop == 72:
            segment['choices'] = [dict(button='search', fromFrame=65, targetFrame=LABELS['quest_search']),
                                  dict(button='quest', fromFrame=65, targetFrame=LABELS['quest_quest'])]
        else:
            segment['control'] = dict(type='continue', hit=ROOT_HIT)
            segment['cuePosition'] = ([704, 592, 32, 44 * (1 + 75 / 65536)] if stop < 58
                                      else [705.55, 432.55, 32, 44])
            if stop in (178, 368):
                segment['control'].update(targetFrame=LABELS['quest'], label='返回任務頁')
        segments.append(segment)
        start = stop + 1
    outer_positions = [dict(frame=1, hit=NEXT_HIT),
                       *(dict(frame=frame, hit=ENTERED_NEXT_HIT, opacity=alpha / 256)
                         for frame, alpha in ((65, 51), (66, 102), (67, 154), (68, 205), (69, 256))),
                       dict(frame=73, hit=[775.8, 567.8, 80.4, 80.4])]
    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256,
                    stage=STAGE, movieStage=(760, 680), frameRate=FRAME_RATE, labels=LABELS,
                    segments=segments, nextButton=next_button, buttons=buttons,
                    outerPositions=outer_positions, cue=cue, ambience=[], files=files)
    (output / 'chapter-2.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256:
        raise ValueError('Unexpected source quest tutorial movie')
    if sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Unexpected FFDec build')
    with TemporaryDirectory(prefix='unlight-tutorial-quest-art-') as directory:
        extract(source, args.ffdec, args.output, Path(directory))
