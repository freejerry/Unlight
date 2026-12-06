#!/usr/bin/env python3
"""Extend Battle's opening marker clock through its overlapping root art."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from struct import pack
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops

from extract_lobby_tutorial_battle_art import HIDDEN_COLOR, root_images
from extract_onboarding_tutorial_art import FFDEC_SHA256, export_swf
from extract_onboarding_tutorial_battle_art import SOURCE, SOURCE_SHA256, root_records
from extract_onboarding_tutorial_battle_hold_art import (
    VIEWPORT, apply_authored_local_stops, authored_sprite_tag, difference, phase_sheet, render, timeline,
)


FIRST, LAST, DEPTH, SYMBOL = 61, 89, 20, 14


def reference_frames(source, ffdec, scratch):
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx224m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    records = list(apply_authored_local_stops(root_records(source)[0]))
    display = timeline(records, set(range(1, LAST + 2)))
    expected = (SYMBOL, 1)
    for frame in range(24, LAST + 1):
        row = display[frame][DEPTH]
        if (row['symbol'], row['placed']) != expected:
            raise ValueError(f'Unexpected marker placement at frame {frame}')
    if DEPTH in display[LAST + 1]:
        raise ValueError('Original marker no longer leaves at frame 90')

    def variant(shift=False, hide=False):
        frame = 1
        for kind, data in records:
            if kind == 1 and shift and frame == 2:
                # Restart the same actor exactly one frame late. Later root matrices and fades still move it.
                row = display[frame][DEPTH]
                _, actor = authored_sprite_tag(SYMBOL, row['matrix'], row['color'])
                yield 28, pack('<H', DEPTH)
                yield 26, actor[:1] + pack('<H', DEPTH) + actor[3:]
            if kind == 1 and hide and DEPTH in display[frame]:
                yield 26, pack('<BH', 0x09, DEPTH) + HIDDEN_COLOR
            yield kind, data
            if kind == 1:
                frame += 1
                if frame > LAST:
                    break

    def raster(name, **kwargs):
        movie = scratch / f'{name}.swf'
        movie.write_bytes(export_swf(source, VIEWPORT, list(variant(**kwargs)), LAST))
        return render(movie, java, scratch, FIRST, LAST)

    return dict(zip(range(FIRST, LAST + 1), zip(
        raster('marker-authored'), raster('marker-one-frame-late', shift=True), raster('marker-hidden', hide=True),
        strict=True), strict=True))


def crop_for(phases, without):
    # In this region the source background is opaque. Replace the union of both marker appearances with an
    # exact source composite, so it stays below the overlapping captions, arrows and highlights in every phase.
    base = without.convert('RGBa')
    boxes = [bounds for phase in phases if
             (bounds := ImageChops.difference(phase.convert('RGBa'), base).getbbox(alpha_only=False))]
    if not boxes:
        raise ValueError('Original marker was not visible in either phase')
    box = tuple(bound(box[edge] for box in boxes) for edge, bound in enumerate((min, min, max, max)))
    crops = [phase.crop(box) for phase in phases]
    if any(cell.width > 61 or cell.height > 70 or cell.getchannel('A').getextrema() != (255, 255) for cell in crops):
        raise ValueError(f'Original marker frame no longer supports a small opaque overlay: {box}')
    return box, crops


def advance_track(source, ffdec, output, scratch, report):
    manifest_path = output / 'chapter-3.json'
    manifest = json.loads(manifest_path.read_text())
    if (manifest['sourceSha256'], manifest['rendererSha256']) != (SOURCE_SHA256, FFDEC_SHA256):
        raise ValueError('Expected the chapter-3 manifest from the pinned artwork')
    track = next(row for row in manifest['persistentHolds'] if (row['fromFrame'], row['depth']) == (24, DEPTH))
    if (track['throughFrame'], track['frames'], track['phase']) != (FIRST - 1, 2, 1):
        raise ValueError('Run this after the opening Battle flight carry, which ends the marker at frame 60')

    references = reference_frames(source, ffdec, scratch)
    checks, atlases = {}, {}

    def register(layer):
        file = layer['file']
        if file not in atlases:
            atlases[file] = len(track['atlases'])
            track['atlases'].append(dict(file=file, width=layer['width'], height=layer['height'],
                                         columns=layer['sheet']['columns']))
        return atlases[file]

    for segment in manifest['segments']:
        start, stop = segment['startFrame'], segment['stopFrame']
        if stop < FIRST or start > LAST:
            continue
        root_file = segment['motion']['file']
        baseline = list(root_images(output / root_file))
        for frame, root in zip(range(start, stop + 1), baseline, strict=True):
            if frame not in references:
                continue
            authored, shifted, without = references[frame]
            phase = (track['phase'] + frame - track['fromFrame']) % 2
            phases = [shifted, authored] if phase else [authored, shifted]
            box, crops = crop_for(phases, without)
            for expected, cropped in zip(phases, crops, strict=True):
                combined = root.copy()
                combined.alpha_composite(cropped, box[:2])
                if difference(combined, expected):
                    raise ValueError(f'Frame {frame} marker crop did not reproduce original motion')
            if frame == stop:
                # The stopped view already layers the caption above this atlas. Keep its original depth.
                layers = segment['holdLayers']
                layer = next(row for row in layers if row['depth'] == DEPTH)
                if layer['sheet']['phase'] != phase or layer['sheet']['frames'] != 2:
                    raise ValueError(f'Frame {frame} held marker changed phase')
                errors = []
                for index, expected in enumerate(phases):
                    stage = Image.new('RGBA', root.size)
                    for row in layers:
                        with Image.open(output / row['file']) as opened:
                            cell = opened.convert('RGBA')
                        if row is layer:
                            left = index * row['width']
                            cell = cell.crop((left, 0, left + row['width'], row['height']))
                        stage.alpha_composite(cell, (row['x'], row['y']))
                    errors.append(difference(stage, expected))
                if max(errors) > 1:
                    raise ValueError(f'Frame {frame} held marker layers differ from the source')
                checks[frame] = dict(crop=box, motionMaxDifference=[0, 0], heldMaxDifference=errors)
                track['path'].append([frame, register(layer), layer['x'], layer['y']])
                if layer['file'] not in track['holdFiles']:
                    track['holdFiles'].append(layer['file'])
            else:
                # Only the small composite patches are new. The full pre-rendered motion stays byte-identical.
                name = f'chapter-3-marker-overlap-{frame}.webp'
                layer = phase_sheet(output, manifest['files'], name, crops)
                track['path'].append([frame, register(layer), *box[:2]])
                checks[frame] = dict(crop=box, motionMaxDifference=[0, 0])
    if set(checks) != set(references):
        raise ValueError('Marker coverage did not account for all 29 original frames')
    track['throughFrame'] = LAST
    track['holdFiles'].sort()
    pending = manifest_path.with_suffix('.tmp')
    pending.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    pending.replace(manifest_path)
    report.write_text(json.dumps(dict(source=SOURCE, sourceSha256=SOURCE_SHA256, markerSymbol=SYMBOL,
                                      placementFrame=1, trackFrom=track['fromFrame'], trackThrough=LAST,
                                      frames=checks), indent=2) + '\n', encoding='utf-8')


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
    with TemporaryDirectory(prefix='unlight-tutorial-marker-') as directory:
        advance_track(source, args.ffdec, args.output, Path(directory), args.report)
