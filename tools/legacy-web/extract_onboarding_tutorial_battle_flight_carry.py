#!/usr/bin/env python3
"""Carry the Battle chapter's flying guide (and other moving loops) through the root cuts.

The guide (symbol 137, a 36-frame wing loop) and the 2-frame marker (symbol 14)
keep one placement across several lesson stops while the root timeline moves
them around, so the fixed-actor carry left them alone: every stop's loop
restarted from the phase the baked motion expects. Flash keeps the child
playing while the player waits. For each such placement this renders the loop
once per facing (its matrices only translate and mirror it), hides the actor
from the re-rendered root motion, and lists a persistent track with the cell
position for every frame, all on the clock started at the first stop. Every
re-rendered frame is compared with the published motion (which already leaves
out the actors carried before) with the moved cells drawn back in at their
sub-pixel positions; where the root draws over the guide the track ends there.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops

from extract_lobby_tutorial_battle_art import carried_cell, root_images
from extract_onboarding_tutorial_art import FFDEC_SHA256, STAGE, export_swf, publish_animation
from extract_onboarding_tutorial_battle_art import FRAME_COUNT, SOURCE, SOURCE_SHA256, root_records
from extract_onboarding_tutorial_battle_carries import VIEWPORT, carry_records
from extract_onboarding_tutorial_battle_hold_art import (
    DETACHED_TAGS, PERIOD, apply_authored_local_stops, render, sprite_layers, timeline,
)

MANIFEST = 'chapter-3.json'
SYMBOLS = (14, 137)
# The loop is drawn once at this whole-pixel origin, then moved by the fraction the root asks for.
ORIGIN = 200
# Placing a rendered cell at a sub-pixel offset resamples all of it (Flash draws it from the vectors at that
# offset), which moves most of its pixels by a few levels and edges by up to about 100. A wrong wing phase or
# artwork drawn over the guide changes pixels by far more, so only differences above half the range count.
LARGE = 128
TOLERANCE = 40


def differences(actual, expected):
    # Compare premultiplied: the published motion keeps stray color under fully transparent pixels.
    red, green, blue, alpha = ImageChops.difference(actual.convert('RGBa'), expected.convert('RGBa')).split()
    histogram = ImageChops.lighter(ImageChops.lighter(red, green), ImageChops.lighter(blue, alpha)).histogram()
    return sum(histogram[4:]), sum(histogram[LARGE + 1:])


def moving_spans(segments, display):
    """Placements of a looping symbol that cross a stop and change their matrix."""
    stops = [segment['stopFrame'] for segment in segments]
    spans = {}
    for stop in stops:
        for depth, row in display[stop].items():
            if row['symbol'] not in SYMBOLS:
                continue
            following = display.get(stop + 1, {}).get(depth)
            if not following or (following['symbol'], following['placed']) != (row['symbol'], row['placed']):
                continue
            spans.setdefault((depth, row['placed']), (row['symbol'], []))[1].append(stop)
    result = []
    for (depth, placed), (symbol, held) in sorted(spans.items(), key=lambda item: item[1][1][0]):
        end = held[0]
        while (row := display.get(end + 1, {}).get(depth)) and (row['symbol'], row['placed']) == (symbol, placed):
            end += 1
        matrices = {display[frame][depth]['matrix'] for frame in range(held[0], end + 1)}
        if len(matrices) > 1:
            result.append(dict(depth=depth, symbol=symbol, placed=placed, stops=held, end=end))
    return result


def facing(matrix):
    (sx, sy), (r0, r1), (tx, ty) = matrix
    # A few keys scale by up to 55/65536 (under 0.1 %, a twentieth of a pixel across the guide): a plain mirror.
    if (r0, r1) != (0, 0) or abs(sy - 65536) > 64 or abs(abs(sx) - 65536) > 64:
        raise ValueError(f'Unsupported moving matrix {matrix}')
    return (65536 if sx > 0 else -65536), tx / 20, ty / 20


def place_cell(cell, x, y):
    """The cell drawn on a stage-sized canvas at a sub-pixel position, interpolated in premultiplied color."""
    moved = cell.convert('RGBa').transform(STAGE, Image.Transform.AFFINE, (1, 0, -x, 0, 1, -y),
                                           resample=Image.Resampling.BILINEAR)
    return moved.convert('RGBA')


def carry(source, ffdec, output, scratch, report):
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx224m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    manifest_path = output / MANIFEST
    manifest = json.loads(manifest_path.read_text())
    if (manifest['sourceSha256'], manifest['rendererSha256']) != (SOURCE_SHA256, FFDEC_SHA256):
        raise ValueError('The chapter was exported from a different source or renderer')
    holds = manifest['persistentHolds']
    if any(track.get('path') for track in holds):
        raise ValueError('The moving loops are already carried; export the chapter again first')
    segments = manifest['segments']
    stops = {segment['stopFrame']: segment for segment in segments}
    following_stop = {before['stopFrame']: after['stopFrame'] for before, after in zip(segments, segments[1:])}
    records = list(apply_authored_local_stops(root_records(source)[0]))
    display = timeline(records, set(range(1, FRAME_COUNT + 1)))
    definitions = [(kind, data) for kind, data in records if kind not in DETACHED_TAGS]
    cache = {}

    def hold_layer(stop, depth):
        return next(layer for layer in stops[stop]['holdLayers'] if layer['depth'] == depth and layer.get('sheet'))

    spans = moving_spans(segments, display)

    def instance(depth, frame):
        row = display[frame].get(depth)
        return row and (depth, row['placed'], row['symbol'])

    # The fixed-actor carry already runs the guide wherever it hovers over several stops. One moving track per
    # placement takes those over, so a single clock runs from its first stop to its last frame.
    owned = {(span['depth'], span['placed'], span['symbol']) for span in spans}
    absorbed = [track for track in holds if 'punch' not in track and 'entries' not in track
                and instance(track['depth'], track['fromFrame']) in owned]
    holds = [track for track in holds if track not in absorbed]
    existing = [track for track in holds if 'punch' not in track]
    carried = [(track, None, display[track['fromFrame']][track['depth']]) for track in existing]
    new = []
    for span in spans:
        depth, symbol, first = span['depth'], span['symbol'], span['stops'][0]
        period = PERIOD[symbol]
        layers = [hold_layer(stop, depth) for stop in span['stops']]
        phase = layers[0]['sheet']['phase']
        if any(layer['sheet']['frames'] != period
               or layer['sheet']['phase'] != (phase + stop - first) % period for stop, layer in zip(span['stops'], layers)):
            raise ValueError(f'Unexpected loop phase at depth {depth}')
        row = display[first][depth]
        atlases, path = [], []
        for frame in range(first, span['end'] + 1):
            sx, x, y = facing(display[frame][depth]['matrix'])
            key = next((index for index, atlas in enumerate(atlases) if atlas['scale'] == sx), None)
            if key is None:
                at = ((sx, 65536), (0, 0), (ORIGIN * 20, ORIGIN * 20))
                asset = sprite_layers(source, java, scratch, definitions, row | dict(matrix=at), cache, output,
                                      manifest['files'])
                if asset['sheet']['frames'] != period:
                    raise ValueError(f'Unexpected loop length for symbol {symbol}')
                atlases.append(dict(scale=sx, file=asset['file'], width=asset['width'], height=asset['height'],
                                    columns=asset['sheet']['columns'], x=asset['x'] - ORIGIN, y=asset['y'] - ORIGIN))
                key = len(atlases) - 1
            atlas = atlases[key]
            entry = [frame, key, round(atlas['x'] + x, 2), round(atlas['y'] + y, 2)]
            if not path or path[-1][1:] != entry[1:]:
                path.append(entry)
        spec = dict(fromFrame=first, throughFrame=span['end'], depth=depth, transparent=True, frames=period,
                    phase=phase, holdFiles=sorted({layer['file'] for layer in layers}),
                    atlases=[{k: v for k, v in atlas.items() if k != 'scale'} for atlas in atlases], path=path)
        new.append((spec, row))
    if not new:
        raise ValueError('No moving loop left to carry')

    images = {}

    def atlas_image(file):
        if file not in images:
            with Image.open(output / file) as image:
                images[file] = image.convert('RGBA')
        return images[file]

    def drawn(spec, frame):
        entry = next(entry for entry in reversed(spec['path']) if entry[0] <= frame)
        atlas = spec['atlases'][entry[1]]
        index = (spec['phase'] + frame - spec['fromFrame']) % spec['frames']
        width, height = atlas['width'], atlas['height']
        x, y = index % atlas['columns'] * width, index // atlas['columns'] * height
        return place_cell(atlas_image(atlas['file']).crop((x, y, x + width, y + height)), entry[2], entry[3])

    movie = scratch / 'flight-battle.swf'

    def write_movie():
        tracks = [(spec, layer, row) for spec, layer, row in carried] + [(spec, None, row) for spec, row in new]
        movie.write_bytes(export_swf(source, VIEWPORT, list(carry_records(records, tracks, display)), FRAME_COUNT))

    write_movie()
    files = manifest['files']
    verified, conflicts, replaced = [], [], []
    for segment in segments:
        start, stop = segment['startFrame'], segment['stopFrame']
        if not segment.get('motion'):
            continue
        while True:
            active = [spec for spec, _ in new if spec['fromFrame'] < stop and start <= spec['throughFrame']]
            if not active:
                break
            root = render(movie, java, scratch, start, stop)
            original = list(root_images(output / segment['motion']['file']))
            if len(original) != len(root):
                raise ValueError(f'Unexpected motion length {start}–{stop}')
            peak, peak_small, blocked = 0, 0, False
            for frame, before, after in zip(range(start, stop + 1), original, root, strict=True):
                visible = [spec for spec in active if spec['fromFrame'] < frame <= spec['throughFrame']]
                if not visible:
                    root[frame - start] = before
                    continue
                combined = after.copy()
                for spec in sorted(visible, key=lambda item: item['depth']):
                    combined.alpha_composite(drawn(spec, frame))
                # The published motion leaves out the guide where the fixed-actor carry ran it; put that copy back.
                for track in absorbed:
                    if track['fromFrame'] < frame <= track['throughFrame']:
                        layer = hold_layer(track['fromFrame'], track['depth'])
                        before = before.copy()
                        before.alpha_composite(carried_cell(atlas_image(layer['file']), layer, frame - track['fromFrame']),
                                               (layer['x'], layer['y']))
                small, pixels = differences(combined, before)
                peak, peak_small = max(peak, pixels), max(peak_small, small)
                if pixels <= TOLERANCE:
                    continue
                for spec in visible:
                    conflicts.append(dict(frame=frame, depth=spec['depth'], previousEnd=spec['throughFrame'],
                                          pixelsAbove128=pixels))
                    spec['throughFrame'] = frame - 1
                    spec['path'] = [entry for entry in spec['path'] if entry[0] < frame]
                new[:] = [(spec, row) for spec, row in new if spec['throughFrame'] >= following_stop.get(spec['fromFrame'], 0)]
                write_movie()
                blocked = True
                break
            if not blocked:
                replaced.append(segment['motion']['file'])
                segment['motion'] = publish_animation(output, files, f'chapter-3-flight-{start}-{stop}.webp', root,
                                                      loop=1)
                verified.append(dict(start=start, stop=stop, maxPixelsAbove128=peak, maxPixelsAbove3=peak_small))
                print(f'Carried {start}–{stop}: up to {peak} pixels differ by more than 128 ({peak_small} by more than 3)',
                      flush=True)
                break
    for name in replaced:
        if all(segment.get('motion', {}).get('file') != name for segment in segments):
            files.pop(name, None)
            (output / name).unlink()
    for spec, _ in new:
        # Each stop the track crosses shows the carried loop instead of its own restarted one.
        spec['holdFiles'] = sorted({hold_layer(stop, spec['depth'])['file'] for stop in stops
                                    if spec['fromFrame'] <= stop <= spec['throughFrame']})
    manifest['persistentHolds'] = [*holds, *(spec for spec, _ in new)]
    next_manifest = manifest_path.with_suffix('.tmp')
    next_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    next_manifest.replace(manifest_path)
    report.write_text(json.dumps(dict(tracks=[{k: v for k, v in spec.items() if k != 'path'} for spec, _ in new],
                                      absorbed=[{k: track[k] for k in ('fromFrame', 'throughFrame', 'depth')}
                                                for track in absorbed],
                                      cuts=verified, conflicts=conflicts), ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path, help='Folder holding chapter-3.json and its images')
    parser.add_argument('--ffdec', type=Path, required=True)
    parser.add_argument('--report', type=Path, required=True)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256:
        raise ValueError('Unexpected source battle tutorial movie')
    if sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Unexpected FFDec build')
    with TemporaryDirectory(prefix='unlight-tutorial-flight-') as directory:
        carry(source, args.ffdec, args.output, Path(directory), args.report)
