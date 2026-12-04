#!/usr/bin/env python3
"""Carry the Battle chapter's landing card loops from stop 1304 through 1328.

Three card loops (symbol 337, 24 frames, depths 108/112/116) are placed just
before stop 1304 and shrink to their final size over the next one to three
frames, then hold still until stop 1328. Their placement changes, so the
fixed-actor carry skipped them, yet Flash keeps them playing while the player
waits at 1304. This re-renders the 1305-1328 motion with them hidden next to
the actors already carried there, and lists one track per card: the 1304 hold
art, the loop rendered at each landing frame's matrix, then the 1328 hold art
once the card has settled. Every frame is compared with the published motion
(which already leaves out the actors carried before) with the landing cells
drawn back in.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image

from extract_lobby_tutorial_battle_art import carried_cell, count_visible_difference, root_images
from extract_onboarding_tutorial_art import FFDEC_SHA256, STAGE, export_swf, publish_animation
from extract_onboarding_tutorial_battle_art import FRAME_COUNT, SOURCE, SOURCE_SHA256, root_records
from extract_onboarding_tutorial_battle_carries import VIEWPORT, carry_records
from extract_onboarding_tutorial_battle_hold_art import (
    DETACHED_TAGS, apply_authored_local_stops, render, sprite_layers, timeline,
)

MANIFEST = 'chapter-3.json'
FROM, THROUGH = 1304, 1328
DEPTHS = (108, 112, 116)
TOLERANCE = 80


def entry_cell(atlases, entry, sheet, index):
    cell = carried_cell(atlases[entry['file']], dict(sheet=sheet | dict(phase=0, columns=entry['columns']), width=entry['width'],
                                                    height=entry['height']), index)
    return cell, (entry['x'], entry['y'])


def carry(source, ffdec, output, scratch, report):
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx224m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    manifest_path = output / MANIFEST
    manifest = json.loads(manifest_path.read_text())
    if (manifest['sourceSha256'], manifest['rendererSha256']) != (SOURCE_SHA256, FFDEC_SHA256):
        raise ValueError('The chapter was exported from a different source or renderer')
    holds = manifest['persistentHolds']
    if any(track.get('entries') for track in holds):
        raise ValueError('The landing cards are already carried; export the chapter again first')
    stops = {segment['stopFrame']: segment for segment in manifest['segments']}
    segment = stops[THROUGH]
    if segment['startFrame'] != FROM + 1:
        raise ValueError('Unexpected segment layout')
    records = list(apply_authored_local_stops(root_records(source)[0]))
    display = timeline(records, set(range(1, FRAME_COUNT + 1)))
    definitions = [(kind, data) for kind, data in records if kind not in DETACHED_TAGS]
    cache = {}

    def hold_layer(stop, depth):
        return next(layer for layer in stops[stop]['holdLayers'] if layer['depth'] == depth and layer.get('sheet'))

    # Tracks already carried through this motion keep their hidden state.
    existing = [track for track in holds if 'punch' not in track and track['fromFrame'] < THROUGH
                and FROM < track['throughFrame']]
    tracks = [(track, hold_layer(track['fromFrame'], track['depth']), display[track['fromFrame']][track['depth']])
              for track in existing]
    new = []
    for depth in DEPTHS:
        start_row = display[FROM][depth]
        if any((display[f][depth]['symbol'], display[f][depth]['placed']) != (start_row['symbol'], start_row['placed'])
               for f in range(FROM, THROUGH + 1)):
            raise ValueError(f'Depth {depth} is replaced before {THROUGH}')
        first, last = hold_layer(FROM, depth), hold_layer(THROUGH, depth)
        period = first['sheet']['frames']
        if last['file'] == first['file'] or last['sheet']['frames'] != period \
                or last['sheet']['phase'] != (first['sheet']['phase'] + THROUGH - FROM) % period:
            raise ValueError(f'Unexpected landing hold art at depth {depth}')
        settled = display[THROUGH][depth]['matrix']
        entries = []
        for frame in range(FROM, THROUGH + 1):
            matrix = display[frame][depth]['matrix']
            if matrix == settled:
                entries.append(dict(file=last['file'], x=last['x'], y=last['y'], width=last['width'],
                                    height=last['height'], columns=last['sheet']['columns'], throughFrame=THROUGH))
                break
            if frame == FROM:
                entry = dict(file=first['file'], x=first['x'], y=first['y'], width=first['width'], height=first['height'],
                             columns=first['sheet']['columns'])
            else:
                # Each landing size gets its own rendering of the loop, as the hold export makes for a stop.
                asset = sprite_layers(source, java, scratch, definitions, display[frame][depth], cache, output,
                                      manifest['files'])
                entry = {key: asset[key] for key in ('file', 'x', 'y', 'width', 'height')} | dict(
                    columns=asset['sheet']['columns'])
                if asset['sheet']['frames'] != period:
                    raise ValueError(f'Unexpected landing loop length at {frame}')
            entries.append(entry | dict(throughFrame=frame))
        if any(display[f][depth]['matrix'] != settled for f in range(FROM + len(entries) - 1, THROUGH + 1)):
            raise ValueError(f'Depth {depth} moves again after landing')
        # Every rendering numbers its cells from the placement, so all of them share the clock started at FROM.
        spec = dict(fromFrame=FROM, throughFrame=THROUGH, depth=depth, holdFiles=[first['file'], last['file']],
                    transparent=True, frames=period, phase=first['sheet']['phase'], entries=entries)
        new.append(spec)
        tracks.append((spec, first, start_row))

    movie = scratch / 'settled-battle.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, list(carry_records(records, tracks, display)), FRAME_COUNT))
    root = render(movie, java, scratch, segment['startFrame'], THROUGH)
    original = list(root_images(output / segment['motion']['file']))
    if len(original) != len(root):
        raise ValueError('Unexpected motion length')
    atlases = {}
    for spec, layer, _ in tracks:
        for file in {layer['file'], *(entry['file'] for entry in spec.get('entries', ()))}:
            if file not in atlases:
                with Image.open(output / file) as image:
                    atlases[file] = image.convert('RGBA')
    peak, per_frame = 0, []
    for frame, before, after in zip(range(segment['startFrame'], THROUGH + 1), original, root, strict=True):
        combined = after.copy()
        # The published motion already leaves out the earlier tracks, so only the landing cards are drawn back.
        for spec, layer, _ in sorted(tracks, key=lambda item: item[0]['depth']):
            if 'entries' not in spec or not spec['fromFrame'] < frame <= spec['throughFrame']:
                continue
            entry = next(entry for entry in spec['entries'] if frame <= entry['throughFrame'])
            index = (layer['sheet']['phase'] + frame - spec['fromFrame']) % layer['sheet']['frames']
            cell, position = entry_cell(atlases, entry, layer['sheet'], index)
            combined.alpha_composite(cell, position)
        pixels = count_visible_difference(combined, before)
        per_frame.append(pixels)
        peak = max(peak, pixels)
        if pixels > TOLERANCE:
            raise ValueError(f'Frame {frame}: {pixels} pixels differ by more than 3 levels')
    files = manifest['files']
    previous = segment['motion']['file']
    files.pop(previous, None)
    (output / previous).unlink()
    segment['motion'] = publish_animation(output, files, f"chapter-3-carry-{segment['startFrame']}-{THROUGH}.webp", root,
                                          loop=1)
    manifest['persistentHolds'] = [*holds, *new]
    next_manifest = manifest_path.with_suffix('.tmp')
    next_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    next_manifest.replace(manifest_path)
    report.write_text(json.dumps(dict(tracks=new, start=segment['startFrame'], stop=THROUGH, maxPixelsAbove3=peak,
                                      pixelsAbove3=per_frame), ensure_ascii=False, indent=2) + '\n')
    print(f'Carried landing cards {FROM}–{THROUGH}: up to {peak} pixels differ by more than 3', flush=True)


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
    with TemporaryDirectory(prefix='unlight-tutorial-settle-') as directory:
        carry(source, args.ffdec, args.output, Path(directory), args.report)
