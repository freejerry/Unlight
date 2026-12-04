#!/usr/bin/env python3
"""Carry the Battle chapter's fixed looping actors through the root cuts.

The original MainTimeline stops at every lesson step, but its child clips keep
playing while the player waits. A motion baked from frame N to the next stop
therefore only matches Flash when the wait was a whole number of child loops.
For each looping actor whose authored placement does not change across two or
more stops, this hides the actor from the re-rendered root motion and lists it
as a persistent hold that the player keeps running on its own clock. Each cut
is checked against the original motion with the carried cells drawn back in;
where the root draws over a carried actor the track ends before that frame.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image

from extract_lobby_tutorial_battle_art import (
    HIDDEN_COLOR, carried_cell, changes, count_visible_difference, root_images,
)
from extract_onboarding_tutorial_art import FFDEC_SHA256, STAGE, export_swf, publish_animation
from extract_onboarding_tutorial_battle_art import FRAME_COUNT, LANES, SOURCE, SOURCE_SHA256, root_records
from extract_onboarding_tutorial_battle_hold_art import apply_authored_local_stops, render, timeline
from struct import pack

VIEWPORT = (0, STAGE[0], 0, STAGE[1])
MANIFEST = 'chapter-3.json'
# Allowed pixels differing by more than 3 levels once the carried cells are drawn back in.
TOLERANCE = 80


def stationary_tracks(segments, display):
    stops = {row['stopFrame']: row for row in segments}
    tracks = []
    for first, authored_stops in LANES:
        for depth in sorted({z for frame in authored_stops for z in display[frame]}):
            placements = [(frame, display[frame].get(depth)) for frame in range(first, authored_stops[-1] + 1)]
            starts = list(changes(placements))
            ends = [*(frame - 1 for frame, _ in starts[1:]), authored_stops[-1]]
            for (start, placed), end in zip(starts, ends, strict=True):
                if not placed:
                    continue
                stable_stops = [frame for frame in authored_stops if start <= frame <= end]
                if len(stable_stops) < 2:
                    continue
                prefix = f"chapter-3-layer-{placed['symbol']}-"
                layers = [next((layer for layer in stops[frame].get('holdLayers', ())
                                if layer.get('sheet') and layer.get('depth') == depth
                                and layer['file'].startswith(prefix)), None) for frame in stable_stops]
                if not all(layers):
                    continue
                if len({layer['file'] for layer in layers}) != 1:
                    raise ValueError(f'Fixed placement changes its phase art: {stable_stops[0]} depth {depth}')
                # The phase stored at each later stop has to follow from the first one.
                first_layer = layers[0]
                period = first_layer['sheet']['frames']
                for frame, layer in zip(stable_stops, layers):
                    if layer['sheet']['phase'] != (first_layer['sheet']['phase'] + frame - stable_stops[0]) % period:
                        raise ValueError(f'Unexpected phase at stop {frame} depth {depth}')
                spec = dict(fromFrame=stable_stops[0], throughFrame=end, depth=depth,
                            holdFiles=[first_layer['file']], transparent=True)
                tracks.append((spec, first_layer, placed))
    return sorted(tracks, key=lambda track: (track[0]['fromFrame'], track[0]['depth']))


def carry_records(records, tracks, display):
    transitions = {}
    for spec, _, row in tracks:
        depth = spec['depth']
        transitions.setdefault(spec['fromFrame'] + 1, {})[depth] = HIDDEN_COLOR
        resume = spec['throughFrame'] + 1
        next_row = display.get(resume, {}).get(depth, {})
        if (next_row.get('symbol'), next_row.get('placed')) == (row['symbol'], row['placed']):
            transitions.setdefault(resume, {})[depth] = next_row.get('color') or b'\x04'
    frame = 1
    for kind, data in records:
        if kind == 1:
            for depth, color in transitions.get(frame, {}).items():
                yield 26, pack('<BH', 0x09, depth) + color
            frame += 1
        yield kind, data


def carry(source, ffdec, output, scratch, report):
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx224m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    manifest_path = output / MANIFEST
    manifest = json.loads(manifest_path.read_text())
    if (manifest['sourceSha256'], manifest['rendererSha256']) != (SOURCE_SHA256, FFDEC_SHA256):
        raise ValueError('The chapter was exported from a different source or renderer')
    if manifest.get('persistentHolds'):
        raise ValueError('The chapter already carries its actors; export it again first')
    files = manifest['files']
    segments = manifest['segments']
    records, _ = root_records(source)
    records = list(apply_authored_local_stops(records))
    display = timeline(records, set(range(1, FRAME_COUNT + 1)))
    tracks = stationary_tracks(segments, display)
    following_stop = {before['stopFrame']: after['stopFrame'] for before, after in zip(segments, segments[1:])}
    movie = scratch / 'carried-battle.swf'

    def write_movie():
        movie.write_bytes(export_swf(source, VIEWPORT, list(carry_records(records, tracks, display)), FRAME_COUNT))

    write_movie()
    atlases, verified, conflicts, replaced = {}, [], [], []
    for segment in segments:
        start, stop = segment['startFrame'], segment['stopFrame']
        while True:
            active = [(spec, layer) for spec, layer, _ in tracks
                      if spec['fromFrame'] < stop and start <= spec['throughFrame']]
            if not active:
                break
            root = render(movie, java, scratch, start, stop)
            for _, layer in active:
                if layer['file'] not in atlases:
                    with Image.open(output / layer['file']) as image:
                        atlases[layer['file']] = image.convert('RGBA')
            original = list(root_images(output / segment['motion']['file']))
            if len(original) != len(root):
                raise ValueError(f'Unexpected motion length {start}–{stop}')
            peak, blocked = 0, False
            for frame, before, after in zip(range(start, stop + 1), original, root, strict=True):
                visible = [(spec, layer) for spec, layer in active if spec['fromFrame'] < frame <= spec['throughFrame']]
                if not visible:
                    root[frame - start] = before
                    continue
                combined = after.copy()
                for spec, layer in sorted(visible, key=lambda item: item[0]['depth']):
                    cell = carried_cell(atlases[layer['file']], layer, frame - spec['fromFrame'])
                    combined.alpha_composite(cell, (layer['x'], layer['y']))
                pixels = count_visible_difference(combined, before)
                peak = max(peak, pixels)
                if pixels <= TOLERANCE:
                    continue
                for spec, _ in visible:
                    conflicts.append(dict(frame=frame, depth=spec['depth'], previousEnd=spec['throughFrame'],
                                          pixelsAbove3=pixels))
                    spec['throughFrame'] = frame - 1
                tracks = [row for row in tracks if row[0]['throughFrame'] >= following_stop[row[0]['fromFrame']]]
                write_movie()
                blocked = True
                break
            if not blocked:
                replaced.append(segment['motion']['file'])
                segment['motion'] = publish_animation(output, files, f'chapter-3-carry-{start}-{stop}.webp', root,
                                                      loop=1)
                verified.append(dict(start=start, stop=stop, maxPixelsAbove3=peak))
                print(f'Carried {start}–{stop}: up to {peak} pixels differ by more than 3', flush=True)
                break
    for name in replaced:
        if all(segment['motion']['file'] != name for segment in segments):
            files.pop(name, None)
            (output / name).unlink()
    manifest['persistentHolds'] = [spec for spec, _, _ in tracks]
    next_manifest = manifest_path.with_suffix('.tmp')
    next_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    next_manifest.replace(manifest_path)
    report.write_text(json.dumps(dict(tracks=manifest['persistentHolds'], cuts=verified, conflicts=conflicts),
                                 ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path, help='Folder holding chapter-3.json and its images')
    parser.add_argument('--ffdec', type=Path, required=True)
    parser.add_argument('--report', type=Path, required=True, help='Where to write the per-cut pixel check')
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256:
        raise ValueError('Unexpected source battle tutorial movie')
    if sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Unexpected FFDec build')
    with TemporaryDirectory(prefix='unlight-tutorial-carry-') as directory:
        carry(source, args.ffdec, args.output, Path(directory), args.report)
