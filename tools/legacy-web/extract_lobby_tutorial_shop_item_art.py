#!/usr/bin/env python3
"""Extract the original Traditional Chinese Shop and Item lobby tutorials."""
import argparse
from functools import partial
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path
from struct import unpack_from
from tempfile import TemporaryDirectory

from extract_lobby_tutorial_entrance_art import MOVIE_STAGE, VIEWPORT, controls
from extract_lobby_tutorial_event_art import ENTRANCE_ART
from extract_onboarding_tutorial_art import (FFDEC_SHA256, FRAME_RATE, STAGE, export_swf,
                                            publish_animation, publish_layer)
from extract_onboarding_tutorial_battle_art import compact_still
from extract_onboarding_tutorial_battle_hold_art import (DETACHED_TAGS, animated_region, compose_preview,
                                                        depth_of, difference, phase_sheet, render,
                                                        rendered_phase, timeline)
from extract_onboarding_tutorial_ending_art import verify_animation
from source_stage_art import tags

FILMS = {
    'shop': dict(topic=13, digest='19e112706a30d6c47ba921f6f23a665ff558e377c5db6a02cb726c5eb9017539',
                 labels={'outline': 1, 'buy': 99}, stops=(35, 60, 79, 98, 114, 142, 161, 179, 191),
                 exit_depth=24, cue_depth=20, continue_depth=30, early_center=(808, 624), enter=188,
                 holds={60: {12: 44}, 79: {12: 47}, 114: {12: 52}, 142: {12: 54},
                        161: {12: 57}, 179: {12: 60}}),
    'item': dict(topic=12, digest='527378de40ed73a7031b5dbd6a9df39a8b654d376f57747585d5e8fff7a3629f',
                 labels={'outline': 1, 'item': 101}, stops=(32, 51, 70, 89, 100, 116, 140, 155, 196, 210),
                 exit_depth=28, cue_depth=24, continue_depth=34, early_center=(816, 624), enter=204,
                 holds={51: {12: 45}, 70: {12: 48}, 89: {12: 51}, 196: {12: 59, 16: 62}}),
}
EXIT_ID, CUE_ID, CONTINUE_ID = 17, 36, 29
MOVING_FRAMES = 24
EXIT_END = [663.8, 319.8, 80.4, 80.4]


def source_records(source, film):
    all_tags = list(tags(source))
    records, frame_ends, labels = [], [], {}
    control_depths = (film['exit_depth'], film['cue_depth'], film['continue_depth'])
    for kind, data in all_tags:
        if depth_of(kind, data) in control_depths:
            continue
        if kind == 43:
            labels[data.rstrip(b'\0').decode('ascii')] = len(frame_ends) + 1
        records.append((kind, data))
        if kind == 1:
            frame_ends.append(len(records))
    if labels != film['labels'] or len(frame_ends) != film['stops'][-1]:
        raise ValueError('Unexpected original Shop or Item timeline')
    return all_tags, records, frame_ends


def shared_controls(source, records, frame_count, java, scratch, output):
    scratch = scratch / 'controls'
    scratch.mkdir()
    files = {}
    publish = partial(publish_layer, scratch, files)
    animate = partial(publish_animation, scratch, files)
    button, cue = controls(source, records, java, scratch, publish, animate, frame_count=frame_count)
    shared = json.loads((ENTRANCE_ART / 'topic-7.json').read_text())['files']
    for name, digest in files.items():
        authored = (scratch / name).read_bytes()
        if shared.get(name) != digest or (ENTRANCE_ART / name).read_bytes() != authored:
            raise ValueError(f'Expected exact shared Entrance control art: {name}')
        destination = output / name
        if destination.exists() and destination.read_bytes() != authored:
            raise ValueError(f'Existing shared tutorial control differs: {name}')
        if not destination.exists():
            destination.write_bytes(authored)
    return button, cue, files


def original_exit(display, film, button):
    first_x, first_y = film['early_center']
    frames = ((1, first_x, first_y), (film['enter'] - 1, first_x, first_y),
              (film['enter'], 704, 360), (film['stops'][-1], 704, 360))
    for frame, x, y in frames:
        row = display[frame][film['exit_depth']]
        if row['symbol'] != EXIT_ID or row['matrix'][2] != (x * 20, y * 20) or row['color']:
            raise ValueError(f'Unexpected source Exit move at frame {frame}')
    return button | dict(hit=[first_x - 40.2, first_y - 40.2, 80.4, 80.4], depth=film['exit_depth'])


def page_control(display, stop, film):
    continuation = display[stop][film['continue_depth']]
    cue = display[stop][film['cue_depth']]
    if continuation['symbol'] != CONTINUE_ID or cue['symbol'] != CUE_ID:
        raise ValueError(f'Missing original continue at frame {stop}')
    (sx, sy), skew, (x, y) = cue['matrix']
    if skew != (0, 0):
        raise ValueError(f'Unexpected original cue skew at frame {stop}')
    return dict(control=dict(type='continue', depth=film['continue_depth'], hit=[0, 0, *MOVIE_STAGE]),
                cuePosition=[x / 20, y / 20, 32 * sx / 65536, 44 * sy / 65536], cueDepth=film['cue_depth'])


def overlap(a, b):
    return max(a[0], b[0]) < min(a[2], b[2]) and max(a[1], b[1]) < min(a[3], b[3])


def hold_layers(source, name, stop, rows, records, definitions, still, java, scratch, output, files):
    # The outer 30-frame sprites contain one independently ticking 24-frame
    # outline. Isolate its changing rectangle at each authored source depth.
    regions = []
    for depth, row in rows.items():
        if row.get('complex'):
            raise ValueError(f'Unexpected {name} hold paint mode at frame {stop}, depth {depth}')
        (x, y), window = rendered_phase(source, java, scratch, definitions, row, MOVING_FRAMES)
        _, location, moving = animated_region(window)
        if location is None:
            raise ValueError(f'Expected {name} animation at frame {stop}, depth {depth}')
        dx, dy = location
        x, y = x + dx, y + dy
        regions.append((depth, row, (x, y, x + moving[0].width, y + moving[0].height)))
    if any(overlap(a[2], b[2]) for a, b in combinations(regions, 2)):
        raise ValueError(f'Overlapping independent {name} hold regions at frame {stop}')

    movie = scratch / f'{name}-held.swf'
    period = MOVING_FRAMES
    movie.write_bytes(export_swf(source, VIEWPORT, [*records, *([(1, b'')] * period)], stop + period))
    frames = render(movie, java, scratch, stop, stop + period)
    movie.unlink()
    if difference(frames[0], still) or difference(frames[-1], still):
        raise ValueError(f'Unexpected {name} hold period at frame {stop}')

    # Preserve original backdrop and foreground compositing around each
    # outline, with separate atlases where the source has two moving layers.
    fixed = still.copy()
    animated = []
    for depth, row, region in regions:
        phase = (stop - row['placed']) % period
        cells = [frame.crop(region) for frame in frames[:-1]]
        ordered = cells[-phase:] + cells[:-phase] if phase else cells
        atlas = phase_sheet(output, files, f"{name}-hold-{row['symbol']}-{stop}.webp", ordered)
        animated.append(atlas | dict(x=region[0], y=region[1], depth=depth, sheet=atlas['sheet'] | dict(phase=phase)))
        fixed.paste((0, 0, 0, 0), region)
    backdrop = compact_still(output, files, f'{name}-hold-base-{stop}.webp', fixed)
    layers = [backdrop | dict(depth=min(rows)-1), *animated]
    for elapsed, frame in enumerate(frames[:-1]):
        if difference(compose_preview(output, layers, elapsed), frame):
            raise ValueError(f'{name} hold layers do not reproduce source frame {stop}, tick {elapsed}')
    return layers


def extract(source, ffdec, name, film, output, scratch):
    output.mkdir(parents=True, exist_ok=True)
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx160m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    all_tags, records, frame_ends = source_records(source, film)
    stops = film['stops']
    display = timeline(all_tags, range(1, stops[-1] + 1))
    buttons = {}
    if name == 'shop':
        continue_frames = {
            frame: row['placed']
            for frame, layers in display.items()
            if (row := layers.get(film['continue_depth'])) and row['symbol'] == CONTINUE_ID
        }
        if continue_frames != {frame: stop - 1 for stop in stops[:-1] for frame in (stop - 1, stop)}:
            raise ValueError('Unexpected transparent Shop continue placements')
        buttons['continue-preview'] = dict(hoverOnly=True, depth=film['continue_depth'], hit=[0, 0, *MOVIE_STAGE])
    definitions = [(kind, data) for kind, data in records if kind not in DETACHED_TAGS]
    movies = {symbol for kind, data in definitions if kind == 39
              for symbol, frame_count in (unpack_from('<HH', data),) if frame_count > 1}
    movie = scratch / f'{name}.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, records, stops[-1]))
    next_button, cue, files = shared_controls(source, records, stops[-1], java, scratch, output)
    next_button = original_exit(display, film, next_button)
    animate = partial(publish_animation, output, files)
    segments = []
    start = 1
    for stop in stops:
        frames = render(movie, java, scratch, start, stop)
        still = frames[-1]
        motion = animate(f'{name}-play-{start}-{stop}.webp', frames, loop=1)
        count = verify_animation(output / motion['file'], frames)
        del frames
        segment = dict(startFrame=start, stopFrame=stop, motion=motion,
                       still=compact_still(output, files, f'{name}-stop-{stop}.webp', still))
        if stop != stops[-1]:
            segment.update(page_control(display, stop, film))
            if buttons:
                segment['control']['handCursor'] = True
                segment['choices'] = [dict(button='continue-preview', fromFrame=stop - 1, toFrame=stop - 1)]
        elif film['cue_depth'] in display[stop] or film['continue_depth'] in display[stop]:
            raise ValueError(f'Unexpected continue after original terminal frame {stop}')
        moving = {z: row for z, row in sorted(display[stop].items())
                  if row['symbol'] in movies and row['symbol'] != CUE_ID}
        if {z: row['symbol'] for z, row in moving.items()} != film['holds'].get(stop, {}):
            raise ValueError(f'Unexpected active {name} sprites at frame {stop}')
        if moving:
            segment['holdLayers'] = hold_layers(source, name, stop, moving, records[:frame_ends[stop-1]],
                                               definitions, still, java, scratch, output, files)
        segments.append(segment)
        print(f'{name} frames {start}–{stop}, {count} encoded', flush=True)
        start = stop + 1
    topic = film['topic']
    manifest = dict(source=f'public/image/tutorial/tut_{name}_ch.swf', sourceSha256=film['digest'],
                    rendererSha256=FFDEC_SHA256, stage=STAGE, movieStage=MOVIE_STAGE,
                    frameRate=FRAME_RATE, frameCount=stops[-1], labels=film['labels'], startLabel='outline',
                    nextButton=next_button, outerPositions=[dict(frame=film['enter'], hit=EXIT_END)],
                    cue=cue, segments=segments, files=files)
    if buttons:
        manifest['buttons'] = buttons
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
