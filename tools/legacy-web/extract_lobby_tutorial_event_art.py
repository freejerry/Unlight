#!/usr/bin/env python3
"""Export both authored routes of the Traditional Chinese Lobby event tutorial."""
import argparse
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from extract_item_inventory_art import Bits
from extract_lobby_tutorial_entrance_art import (EXIT_END, EXIT_START, MOVIE_STAGE, VIEWPORT,
                                                 controls, hold_layers)
from extract_onboarding_tutorial_art import (FFDEC_SHA256, FRAME_RATE, STAGE, export_swf,
                                            publish_animation, publish_layer)
from extract_onboarding_tutorial_battle_art import compact_still
from extract_onboarding_tutorial_battle_hold_art import depth_of, render, timeline
from extract_onboarding_tutorial_ending_art import verify_animation
from source_stage_art import tags

SOURCE = 'public/image/tutorial/tut_event_ch.swf'
SOURCE_SHA256 = '0ff6e985e65912c40851f0899451276730a6985edf30dd0efc54a783fee80298'
ROUTES = ((5, 'bonus', 1, (25, 46, 61)), (6, 'event', 62, (86, 108, 127)))
LABELS = {label: start for _, label, start, _ in ROUTES}
FRAME_COUNT = 127
CONTINUE_ID, CONTINUE_DEPTH = 30, 32
CUE_ID, CUE_DEPTH = 37, 22
EXIT_ID, EXIT_DEPTH = 16, 26
HOLD_DEPTH = 17
HOLD_SYMBOLS = {46: 42, 108: 56}
FADE_LEVELS = (51, 102, 154, 205, 256)
ENTRANCE_ART = Path(__file__).resolve().parents[2] / 'source-login/lobby-tutorial-art'
REUSED_FILES = ('entrance-exit-up.png', 'entrance-exit-pulse.png', 'entrance-exit-pulse.webp',
                'entrance-continue-cue.png')


def source_records(source):
    records, frame_ends, labels = [], [], {}
    for kind, data in tags(source):
        if depth_of(kind, data) in (CUE_DEPTH, EXIT_DEPTH, CONTINUE_DEPTH):
            continue
        if kind == 43:
            labels[data.rstrip(b'\0').decode('ascii')] = len(frame_ends) + 1
        records.append((kind, data))
        if kind == 1:
            frame_ends.append(len(records))
    if labels != LABELS or len(frame_ends) != FRAME_COUNT:
        raise ValueError('Unexpected original lobby Event timeline')
    return records, frame_ends


def original_opacity(row):
    if not row['color']:
        return 256
    stream = Bits(row['color'])
    add, multiply, width = stream.read(1), stream.read(1), stream.read(4)
    if add or not multiply:
        raise ValueError('Unexpected source Exit color transform')
    red, green, blue, alpha = (stream.read(width, True) for _ in range(4))
    if (red, green, blue) != (256, 256, 256):
        raise ValueError('Unexpected source Exit tint')
    return alpha


def outer_track(display, start, end):
    early = (16280, 12220)
    entered = (14080, 12160)
    for frame in (start, end - 5):
        position = display[frame][EXIT_DEPTH]
        if position['symbol'] != EXIT_ID or position['matrix'][2] != early or original_opacity(position) != 256:
            raise ValueError(f'Unexpected early Event Exit at frame {frame}')
    positions = []
    for frame, alpha in zip(range(end - 4, end + 1), FADE_LEVELS, strict=True):
        position = display[frame][EXIT_DEPTH]
        if position['symbol'] != EXIT_ID or position['matrix'][2] != entered or original_opacity(position) != alpha:
            raise ValueError(f'Unexpected Event Exit fade at frame {frame}')
        positions.append(dict(frame=frame, hit=EXIT_END, opacity=alpha / 256))
    return positions


def event_controls(source, records, java, scratch, output):
    original_art = ENTRANCE_ART / 'topic-7.json'
    entrance = json.loads(original_art.read_text())
    temp = scratch / 'controls'
    temp.mkdir()
    files = {}
    button, cue = controls(source, records, java, temp, partial(publish_layer, temp, files),
                           partial(publish_animation, temp, files), exit_id=EXIT_ID, cue_id=CUE_ID,
                           frame_count=FRAME_COUNT)
    published = {}
    for name in REUSED_FILES:
        authored = (temp / name).read_bytes()
        shared = (ENTRANCE_ART / name).read_bytes()
        if authored != shared or files[name] != entrance['files'][name]:
            raise ValueError(f'Event and Entrance control art differs: {name}')
        # The normal repo destination already has these shared files. A fresh
        # extraction directory can still be verified as a self-contained copy.
        destination = output / name
        if destination.exists() and destination.read_bytes() != shared:
            raise ValueError(f'Existing shared tutorial art differs: {name}')
        if not destination.exists():
            destination.write_bytes(shared)
        published[name] = files[name]

    renamed = {}
    for state in ('over', 'down'):
        layer = button[state]
        name = layer['file']
        if name not in renamed:
            filename = f'event-exit-{state}.png'
            authored = (temp / name).read_bytes()
            if authored == (ENTRANCE_ART / 'entrance-exit-over.png').read_bytes():
                raise ValueError(f'Expected distinct Event Exit {state} state')
            (output / filename).write_bytes(authored)
            published[filename] = files[name]
            renamed[name] = filename
        button[state] = layer | dict(file=renamed[name])
    return button | dict(depth=EXIT_DEPTH, hit=EXIT_START), cue, published


def page_control(display, stop):
    authored = display[stop]
    cue = authored[CUE_DEPTH]
    if authored[CONTINUE_DEPTH]['symbol'] != CONTINUE_ID or cue['symbol'] != CUE_ID:
        raise ValueError(f'Missing original Event continue at frame {stop}')
    scale, skew, origin = cue['matrix']
    if skew != (0, 0) or origin != (14080, 11840) or scale != (65536, 65611):
        raise ValueError(f'Unexpected original Event cue placement at frame {stop}')
    return dict(control=dict(type='continue', depth=CONTINUE_DEPTH, hit=[0, 0, *MOVIE_STAGE], handCursor=True),
                cuePosition=[704, 592, 32, 44 * 65611 / 65536], cueDepth=CUE_DEPTH,
                choices=[dict(button='continue-preview', fromFrame=stop - 1, toFrame=stop - 1)])


def extract(source, ffdec, output, scratch):
    output.mkdir(parents=True, exist_ok=True)
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx160m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    records, frame_ends = source_records(source)
    display = timeline(list(tags(source)), range(1, FRAME_COUNT + 1))
    continue_frames = {frame: row['placed'] for frame, layers in display.items()
                       if (row := layers.get(CONTINUE_DEPTH)) and row['symbol'] == CONTINUE_ID}
    if continue_frames != {frame: stop - 1 for _, _, _, stops in ROUTES for stop in stops[:-1]
                           for frame in (stop - 1, stop)}:
        raise ValueError('Unexpected transparent continue placements in the Event routes')
    buttons = {'continue-preview': dict(hoverOnly=True, depth=CONTINUE_DEPTH, hit=[0, 0, *MOVIE_STAGE])}
    movie = scratch / 'event.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, records, FRAME_COUNT))
    next_button, cue, shared_files = event_controls(source, records, java, scratch, output)
    manifests = []
    for topic, label, start, stops in ROUTES:
        files = shared_files.copy()
        animate = partial(publish_animation, output, files)
        segments = []
        atlas_cache = {}
        positions = outer_track(display, start, stops[-1])
        for stop in stops:
            frames = render(movie, java, scratch, start, stop)
            still = frames[-1]
            motion = animate(f'event-play-{start}-{stop}.webp', frames, loop=1)
            count = verify_animation(output / motion['file'], frames)
            del frames
            segment = dict(startFrame=start, stopFrame=stop, motion=motion,
                           still=compact_still(output, files, f'event-stop-{stop}.webp', still))
            if stop != stops[-1]:
                segment.update(page_control(display, stop))
            elif CUE_DEPTH in display[stop] or CONTINUE_DEPTH in display[stop]:
                raise ValueError(f'Unexpected continue after Event terminal frame {stop}')
            if stop in HOLD_SYMBOLS:
                position = display[stop][HOLD_DEPTH]
                if position['symbol'] != HOLD_SYMBOLS[stop]:
                    raise ValueError(f'Unexpected Event hold at source frame {stop}')
                segment['holdLayers'] = hold_layers(source, records, frame_ends[stop - 1], stop, position,
                                                   still, java, scratch, output, files, atlas_cache,
                                                   prefix='event', depth=HOLD_DEPTH)
            segments.append(segment)
            print(f'Event {label} frames {start}–{stop}, {count} encoded', flush=True)
            start = stop + 1
        manifests.append((topic, dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256,
                                      stage=STAGE, movieStage=MOVIE_STAGE, frameRate=FRAME_RATE,
                                      frameCount=FRAME_COUNT, labels=LABELS, startLabel=label,
                                      nextButton=next_button, outerPositions=positions, cue=cue,
                                      buttons=buttons, segments=segments, files=files)))
    for topic, manifest in manifests:
        temporary = output / f'.topic-{topic}.tmp'
        temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
        temporary.replace(output / f'topic-{topic}.json')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256 or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original Event source or renderer hash mismatch')
    with TemporaryDirectory(prefix='unlight-lobby-event-art-') as directory:
        extract(source, args.ffdec, args.output, Path(directory))
