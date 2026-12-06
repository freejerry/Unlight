#!/usr/bin/env python3
"""Extend the original Change tutorial's depth-33 hold through its moving exit."""

import argparse
from hashlib import sha256
import json
from math import ceil, floor
from pathlib import Path
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops

from extract_lobby_tutorial_change_bonus_art import FFDEC_SHA256, FILMS, VIEWPORT, source_records
from extract_onboarding_tutorial_art import export_swf, load
from extract_onboarding_tutorial_battle_hold_art import phase_sheet, render, timeline
from source_stage_art import tags


DEPTH, SYMBOL, PLACED_AT = 33, 52, 25
LAST_FIXED, LAST_MOVING = 52, 57


def patch_bounds(layer, origin, target):
    (old_x, old_y), (new_x, new_y) = origin['matrix'][2], target['matrix'][2]
    dx, dy = (new_x - old_x) / 20, (new_y - old_y) / 20
    left, top = layer['x'] + dx, layer['y'] + dy
    # The translation changes by a fractional pixel; keep the surrounding sample.
    return (floor(left) - 1, floor(top) - 1,
            min(VIEWPORT[1], ceil(left + layer['width']) + 1),
            ceil(top + layer['height']) + 1)


def same_visible(a, b):
    if a.getchannel('A').tobytes() != b.getchannel('A').tobytes():
        return False
    delta = ImageChops.difference(a.convert('RGB'), b.convert('RGB'))
    delta.paste((0, 0, 0), mask=a.getchannel('A').point(lambda x: 255 if x == 0 else 0))
    return delta.getbbox() is None


def export_crops(source, java, scratch, records, ends, frame, box, period):
    left, top, right, bottom = box
    movie = scratch / f'change-52-root-{frame}.swf'
    held = records[:ends[frame - 1]] + [(1, b'')] * (period - 1)
    movie.write_bytes(export_swf(source, (left, right, top, bottom), held, frame + period - 1))
    with TemporaryDirectory(dir=scratch) as folder:
        run([*java, '-select', f'{frame}-{frame + period - 1}', '-format', 'frame:png', '-export',
             'frame', folder, movie], check=True, stdout=DEVNULL)
        crops = [load(Path(folder) / f'{index}.png') for index in range(frame, frame + period)]
    assert all(cell.size == (right - left, bottom - top) for cell in crops)
    phase = (frame - PLACED_AT) % period
    return crops[-phase:] + crops[:-phase]


def extend(source, ffdec, manifest, output, scratch, *, verify):
    film = FILMS['change']
    assert sha256(source.read_bytes()).hexdigest() == film['digest'] == manifest['sourceSha256']
    assert sha256(ffdec.read_bytes()).hexdigest() == FFDEC_SHA256 == manifest['rendererSha256']
    raw = list(tags(source))
    records, ends = source_records(raw, film, 'change')
    display = timeline(raw, set(range(LAST_FIXED, LAST_MOVING + 2)))
    first = display[LAST_FIXED][DEPTH]
    for frame in range(LAST_FIXED, LAST_MOVING + 1):
        row = display[frame][DEPTH]
        assert (row['symbol'], row['placed']) == (SYMBOL, PLACED_AT)
        assert row['matrix'][:2] == first['matrix'][:2] == ((65536, 65536), (0, 0))
    assert display[LAST_MOVING + 1].get(DEPTH) != display[LAST_MOVING][DEPTH]

    track = next(t for t in manifest['persistentHolds'] if t['depth'] == DEPTH and t['fromFrame'] == 34)
    assert track['throughFrame'] == LAST_FIXED and 'path' not in track
    stop = next(s for s in manifest['segments'] if s['stopFrame'] == track['fromFrame'])
    layer = next(l for l in stop['holdLayers'] if l['file'] == track['holdFiles'][0])
    columns, period, phase = (layer['sheet'][name] for name in ('columns', 'frames', 'phase'))
    assert period == 74 and phase == (track['fromFrame'] - PLACED_AT) % period
    path = [[track['fromFrame'], 0, layer['x'], layer['y']]]
    atlases = [{key:layer[key] for key in ('file', 'width', 'height')} | {'columns':columns}]

    java = ['java', '-Djava.awt.headless=true', '-Xms8m', '-Xmx132m', '-XX:ActiveProcessorCount=2',
            '-jar', str(ffdec), '-ignorebackground', '-onerror', 'abort']
    added = {}
    authored = {}
    for frame in range(LAST_FIXED + 1, LAST_MOVING + 1):
        box = patch_bounds(layer, first, display[frame][DEPTH])
        crops = export_crops(source, java, scratch, records, ends, frame, box, period)
        authored[frame] = (box, crops)
        sheet = phase_sheet(output, added, f'change-carry-52-{frame}.webp', crops)
        path.append([frame, len(atlases), box[0], box[1]])
        atlas = {key:sheet[key] for key in ('file', 'width', 'height')} | {'columns':sheet['sheet']['columns']}
        if any(cell.getchannel('A').getextrema()[0] < 255 for cell in crops):
            atlas['punch'] = True
        atlases.append(atlas)
        print(frame, box, atlas, (output / atlas['file']).stat().st_size, flush=True)
    track.update(throughFrame=LAST_MOVING, path=path, atlases=atlases, frames=period, phase=phase)
    manifest['files'].update(added)

    proof = {'crops': list(authored), 'slotsPerAtlas': period, 'directDwellSamples': []}
    if verify:
        for delay in (0, 9, 68):
            at = ends[LAST_FIXED - 2]
            last = LAST_MOVING + 1
            movie = scratch / f'change-check-{delay}.swf'
            prefix = records[:ends[last - 1]]
            movie.write_bytes(export_swf(
                source, VIEWPORT, prefix[:at] + [(1, b'')] * delay + prefix[at:], last + delay,
            ))
            roots = render(movie, java, scratch, LAST_FIXED + 1 + delay, last + delay)
            if delay == 0:
                baseline = roots
            for frame, baked, expected in zip(range(LAST_FIXED + 1, last + 1), baseline, roots, strict=True):
                if frame == last:
                    assert same_visible(baked, expected), (delay, frame)
                    continue
                box, cells = authored[frame]
                index = (frame - PLACED_AT + delay) % period
                part = atlases[frame - LAST_FIXED]
                with Image.open(output / part['file']) as atlas:
                    width, height = part['width'], part['height']
                    x, y = index % part['columns'] * width, index // part['columns'] * height
                    cell = atlas.crop((x, y, x + width, y + height)).convert('RGBA')
                assert same_visible(cells[index], cell) and same_visible(expected.crop(box), cell), (delay, frame)
                patched = baked.copy()
                patched.paste(cell, box[:2])
                assert same_visible(patched, expected), (delay, frame)
            proof['directDwellSamples'].append(dict(
                delay=delay, fullSourceCompositedMatch=list(range(LAST_FIXED + 1, LAST_MOVING + 1)), removedAt=last,
            ))
    return proof


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('ffdec', type=Path)
    parser.add_argument('baseline', type=Path, help='Already-exported topic-3.json')
    parser.add_argument('output', type=Path)
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(args.baseline.read_text())
    with TemporaryDirectory(prefix='change-moving-52-') as temp:
        proof = extend(args.source, args.ffdec, manifest, args.output, Path(temp), verify=args.verify)
    (args.output / args.baseline.name).write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    (args.output / 'change-carry-source-verification.json').write_text(json.dumps(proof, indent=2) + '\n')


if __name__ == '__main__':
    main()
