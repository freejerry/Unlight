#!/usr/bin/env python3
"""Extract the original Traditional Chinese Lobby Entrance tutorial film."""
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
from extract_onboarding_tutorial_battle_art import compact_still
from extract_onboarding_tutorial_battle_hold_art import (animated_region, depth_of, difference, phase_sheet,
                                                        render, timeline)
from extract_onboarding_tutorial_ending_art import verify_animation
from extract_onboarding_tutorial_quest_art import get_sprite
from source_stage_art import tags

SOURCE = 'public/image/tutorial/tut_entrance_ch.swf'
SOURCE_SHA256 = '335f6df36b7a44f7e776ae2f2aef5708f814bbc2d0c8ab5730d6519955bd27da'
MOVIE_STAGE = (760, 680)
VIEWPORT = (0, STAGE[0], 0, STAGE[1])
STOPS = (25, 48, 63, 78, 91, 113, 132, 155, 172, 186)
HOLD_SYMBOLS = {48: 41, 63: 41, 78: 41, 113: 66, 155: 83}
HOLD_DEPTH, HOLD_FRAMES = 13, 40
CUE_ID, CUE_DEPTH, CUE_FRAMES = 36, 33, 39
EXIT_ID, EXIT_DEPTH, EXIT_PULSE_ID, EXIT_PULSE_FRAMES = 17, 37, 10, 40
CONTINUE_ID, CONTINUE_DEPTH = 29, 43
CONTINUE_HIT = [0, 0, *MOVIE_STAGE]
EXIT_START = [773.8, 570.8, 80.4, 80.4]
EXIT_END = [663.8, 567.8, 80.4, 80.4]
# Boolean union of the authored HIT shapes #15 and #12, positioned within the root button.
EXIT_CLIP_PATH = (
    'path(evenodd, "M 40.199219 0 C 39.265885 0 38.366667 0.43411458 37.5 1.3007812 L 1.25 '
    '37.449219 C 0.45 38.315885 0.033333333 39.232552 0 40.199219 C 0 41.132552 0.41666667 '
    '42.016276 1.25 42.849609 L 29.199219 70.837891 L 29.199219 76.150391 L 34.503906 76.150391 L '
    '37.449219 79.099609 C 38.315885 79.966276 39.232552 80.400391 40.199219 80.400391 C 41.165885 '
    '80.400391 42.082552 79.983724 42.949219 79.150391 L 45.941406 76.150391 L 51.150391 76.150391 '
    'L 51.150391 70.925781 L 79.099609 42.900391 C 79.966276 42.033724 80.400391 41.132552 '
    '80.400391 40.199219 C 80.400391 39.199219 79.966276 38.267057 79.099609 37.400391 L 42.949219 '
    '1.25 C 42.115885 0.41666667 41.199219 0 40.199219 0 z M 40.212891 1.2128906 C 40.837891 '
    '1.2045573 41.466276 1.4996094 42.099609 2.0996094 L 78.199219 38.300781 C 79.465885 39.567448 '
    '79.483333 40.817448 78.25 42.050781 L 51.150391 69.224609 L 51.150391 67.25 L 77.050781 '
    '41.349609 C 77.817448 40.582943 77.817448 39.817448 77.050781 39.050781 L 41.349609 3.25 L '
    '39.050781 3.3496094 L 3.3007812 39.099609 C 2.6007812 39.799609 2.6007812 40.499219 3.3007812 '
    '41.199219 L 29.199219 67.134766 L 29.199219 69.0625 L 2.0996094 42 C 0.89960938 40.8 '
    '0.89960938 39.567448 2.0996094 38.300781 L 38.349609 2.1503906 C 38.966276 1.533724 39.587891 '
    '1.221224 40.212891 1.2128906 z M 36.298828 76.150391 L 38.203125 76.150391 L 39.050781 77 L '
    '41.300781 77.099609 L 42.25 76.150391 L 44.244141 76.150391 L 42.099609 78.300781 C 40.832943 '
    '79.467448 39.567448 79.417057 38.300781 78.150391 L 36.298828 76.150391 z")'
)
EXIT_PULSE_RECORD = bytes.fromhex('01 0a 00 02 00 00 04')
EXIT_BASE_RECORD = bytes.fromhex('01 06 00 01 00 00 04')
EXIT_FOREGROUND_RECORDS = (bytes.fromhex('0f 0c 00 04 00 15 92 2a 80 04'),
                           bytes.fromhex('01 0e 00 05 00 15 73 6c 00 04'))


def source_records(source):
    """Detach the separately interactive Flash layers above the film."""
    records, frame_ends, labels = [], [], {}
    for kind, data in tags(source):
        if depth_of(kind, data) in (CUE_DEPTH, EXIT_DEPTH, CONTINUE_DEPTH):
            continue
        if kind == 43:
            labels[data.rstrip(b'\0').decode('ascii')] = len(frame_ends) + 1
        records.append((kind, data))
        if kind == 1:
            frame_ends.append(len(records))
    if labels != {'ent': 1} or len(frame_ends) != STOPS[-1]:
        raise ValueError('Unexpected original Entrance tutorial timeline')
    return records, frame_ends


def exit_button_records(records, variant, exit_id, pieces):
    pulse, base, title, label = pieces
    for kind, data in records:
        if kind == 34 and unpack_from('<H', data)[0] == exit_id:
            if data[3:5] != b'\0\0' or any(data.count(piece) != 1 for piece in pieces):
                raise ValueError('Unexpected original Entrance exit layers')
            data = data.replace(pulse, b'', 1)
            if variant == 'base':
                data = data.replace(title, b'\x0e' + title[1:], 1).replace(label, b'', 1)
            elif variant == 'foreground':
                data = data.replace(base, b'', 1)
        yield kind, data


def controls(source, records, java, scratch, publish, animate, *,
             exit_id=EXIT_ID, cue_id=CUE_ID, pulse_id=EXIT_PULSE_ID, frame_count=STOPS[-1],
             pieces=(EXIT_PULSE_RECORD, EXIT_BASE_RECORD, *EXIT_FOREGROUND_RECORDS)):
    sprites = scratch / 'sprites'
    run([*java, '-selectid', f'{cue_id},{pulse_id}', '-select',
         f'{cue_id}:1-{CUE_FRAMES},{pulse_id}:1-{EXIT_PULSE_FRAMES}', '-format', 'sprite:png',
         '-export', 'sprite', sprites, source], check=True, stdout=DEVNULL)
    states = {}
    for variant in ('plain', 'base', 'foreground'):
        movie = scratch / f'exit-{variant}.swf'
        movie.write_bytes(export_swf(source, VIEWPORT, list(exit_button_records(records, variant, exit_id, pieces)),
                                     frame_count))
        destination = scratch / variant
        run([*java, '-selectid', str(exit_id), '-format', 'button:png', '-export', 'button',
             destination, movie], check=True, stdout=DEVNULL)
        folder = destination / f'DefineButton2_{exit_id}'
        states[variant] = load(folder / '1_up.png')
        if variant == 'plain':
            states['over'] = load(folder / '2_over.png')
            states['down'] = load(folder / '3_down.png')
        movie.unlink()
    if any(image.size != (81, 81) for image in states.values()):
        raise ValueError('Unexpected original tutorial exit bounds')
    combined = Image.alpha_composite(states['base'], states['foreground'])
    if difference(combined, states['plain']) > 3:
        raise ValueError('Original tutorial exit foreground does not match its stationary artwork')
    exit_button = dict(label='返回', shape='diamond', hit=EXIT_START, depth=EXIT_DEPTH,
                       clipPath=EXIT_CLIP_PATH,
                       up=publish('entrance-exit-up.png', states['base']),
                       over=publish('entrance-exit-over.png', states['over']))
    exit_button['down'] = (exit_button['over'] if states['down'].tobytes() == states['over'].tobytes()
                           else publish('entrance-exit-down.png', states['down']))
    pulse = [Image.alpha_composite(image, states['foreground'])
             for image in get_sprite(sprites, pulse_id, EXIT_PULSE_FRAMES)]
    exit_button['pulse'] = dict(still=publish('entrance-exit-pulse.png', pulse[19]),
                                motion=animate('entrance-exit-pulse.webp', pulse, loop=0))
    strip = Image.new('RGBA', (32, 44 * CUE_FRAMES))
    for index, image in enumerate(get_sprite(sprites, cue_id, CUE_FRAMES)):
        if image.size != (32, 44):
            raise ValueError('Unexpected original tutorial page cue size')
        strip.paste(image, (0, 44 * index))
    cue = dict(x=704, y=592, width=32, height=44, strip=publish('entrance-continue-cue.png', strip))
    return exit_button, cue


def hold_layers(source, records, frame_end, stop, position, still, java, scratch, output, files, atlas_cache, *,
                prefix='entrance', depth=HOLD_DEPTH):
    # These source clips use ADD as PlaceObject3, so sample the small region
    # after normal SWF blending. This retains all source depths and their color.
    movie = scratch / f'{prefix}-held.swf'
    held = [*records[:frame_end], *([(1, b'')] * HOLD_FRAMES)]
    movie.write_bytes(export_swf(source, VIEWPORT, held, stop + HOLD_FRAMES))
    frames = render(movie, java, scratch, stop, stop + HOLD_FRAMES)
    movie.unlink()
    if difference(frames[0], still) or difference(frames[-1], frames[0]):
        raise ValueError(f'Unexpected original hold phase at frame {stop}')
    fixed, location, changing = animated_region(frames[:-1])
    if location is None:
        raise ValueError(f'Expected independently animated source at frame {stop}')
    phase = (stop - position['placed']) % HOLD_FRAMES
    cycle = changing[-phase:] + changing[:-phase] if phase else changing
    digest = sha256()
    for image in cycle:
        digest.update(image.tobytes())
    key = (cycle[0].size, digest.hexdigest())
    if key not in atlas_cache:
        atlas_cache[key] = phase_sheet(output, files, f"{prefix}-hold-{position['symbol']}-{stop}.webp", cycle)
    atlas = atlas_cache[key]
    animated = atlas | dict(x=location[0], y=location[1], depth=depth, sheet=atlas['sheet'] | dict(phase=phase))
    background = compact_still(output, files, f'{prefix}-hold-base-{stop}.webp', fixed) | dict(depth=depth - 1)
    # The two runtime planes recombine to the original stage at the wait tick.
    restored = fixed.copy()
    restored.alpha_composite(changing[0], location)
    if difference(restored, still):
        raise ValueError(f'{prefix} hold layers do not reproduce source frame {stop}')
    return [background, animated]


def extract(source, ffdec, output, scratch):
    output.mkdir(parents=True, exist_ok=True)
    files = {}
    publish = partial(publish_layer, output, files)
    animate = partial(publish_animation, output, files)
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx160m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    records, frame_ends = source_records(source)
    authored = timeline(tags(source), range(1, STOPS[-1] + 1))
    continue_frames = {
        frame: row['placed']
        for frame, layers in authored.items()
        if (row := layers.get(CONTINUE_DEPTH)) and row['symbol'] == CONTINUE_ID
    }
    if continue_frames != {frame: stop - 1 for stop in STOPS[:-1] for frame in (stop - 1, stop)}:
        raise ValueError('Unexpected transparent Entrance continue placements')
    display = timeline(records, HOLD_SYMBOLS)
    movie = scratch / 'entrance.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, records, STOPS[-1]))
    next_button, cue = controls(source, records, java, scratch, publish, animate)
    atlas_cache = {}
    segments = []
    start = 1
    for stop in STOPS:
        frames = render(movie, java, scratch, start, stop)
        still = frames[-1]
        motion = animate(f'entrance-play-{start}-{stop}.webp', frames, loop=1)
        encoded_frames = verify_animation(output / motion['file'], frames)
        del frames
        segment = dict(startFrame=start, stopFrame=stop, motion=motion,
                       still=compact_still(output, files, f'entrance-stop-{stop}.webp', still))
        if stop != STOPS[-1]:
            segment.update(control=dict(type='continue', depth=CONTINUE_DEPTH, hit=CONTINUE_HIT, handCursor=True),
                           cuePosition=[704, 592, 32, 44 * 65611 / 65536], cueDepth=CUE_DEPTH,
                           choices=[dict(button='continue-preview', fromFrame=stop - 1, toFrame=stop - 1)])
        if stop in HOLD_SYMBOLS:
            position = display[stop][HOLD_DEPTH]
            if position['symbol'] != HOLD_SYMBOLS[stop]:
                raise ValueError(f'Unexpected independent Entrance sprite at frame {stop}')
            segment['holdLayers'] = hold_layers(source, records, frame_ends[stop - 1], stop, position, still,
                                               java, scratch, output, files, atlas_cache)
        segments.append(segment)
        print(f'Entrance frames {start}–{stop}, {encoded_frames} encoded', flush=True)
        start = stop + 1
    buttons = {'continue-preview': dict(hoverOnly=True, depth=CONTINUE_DEPTH, hit=CONTINUE_HIT)}
    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256,
                    stage=STAGE, movieStage=MOVIE_STAGE, frameRate=FRAME_RATE, frameCount=STOPS[-1],
                    labels={'ent': 1}, nextButton=next_button, buttons=buttons,
                    outerPositions=[dict(frame=184, hit=EXIT_END)],
                    cue=cue, segments=segments, files=files)
    (output / 'topic-7.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256 or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original Entrance source or renderer hash mismatch')
    with TemporaryDirectory(prefix='unlight-lobby-entrance-art-') as directory:
        extract(source, args.ffdec, args.output, Path(directory))
