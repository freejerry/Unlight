#!/usr/bin/env python3
"""Keep the Battle chapter's attack/defence status loop running through the root cuts.

The status border (depth 46, symbols 308/375/516, 25 frames) lies under
overlay-mode artwork, so the hold export bakes it into a cropped plane loop
that restarts at every stop. Flash keeps the child playing while the player
waits, so after a wait the following motion and stops show it at a later
phase. Every stop's loop is the same atlas rotated by the elapsed frames, so
this lists one persistent track per run of stops. The track paints the loop
over its own backdrop: the stop's layers below the status, which the motion
must match in that box (with the status at its uncarried phase drawn back in)
on every frame the track covers. A frame where other artwork crosses the box
ends the track there, as the actor carries do.

With the source movie (--assets, --ffdec), a motion frame where artwork placed
after the stop crosses the box is rendered again with only that artwork shown.
When the loop cell under that rendering matches the published frame, the track
goes on and lists the rendering as an overlay cell drawn over the carried loop.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from struct import pack
from tempfile import TemporaryDirectory

from PIL import Image

from extract_lobby_tutorial_battle_art import HIDDEN_COLOR, carried_cell, count_visible_difference, root_images
from extract_onboarding_tutorial_art import FFDEC_SHA256, export_swf, publish_layer
from extract_onboarding_tutorial_battle_art import FRAME_COUNT, SOURCE, SOURCE_SHA256, root_records
from extract_onboarding_tutorial_battle_carries import VIEWPORT
from extract_onboarding_tutorial_battle_hold_art import apply_authored_local_stops, render, timeline

MANIFEST = 'chapter-3.json'
PREFIX = 'chapter-3-layer-status-'
TOLERANCE = 80
STATUS_DEPTH = 46  # the border's depth in the root timeline
OVERLAY_COLUMNS = 8


class Intruders:
    """Renders, for each motion frame, only the root artwork placed or moved since the stop before it."""

    def __init__(self, source, ffdec, scratch, manifest):
        self.java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx224m', '-XX:ActiveProcessorCount=2',
                     '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
        self.scratch = scratch
        records = list(apply_authored_local_stops(root_records(source)[0]))
        display = timeline(records, set(range(1, FRAME_COUNT + 1)))
        # Actors the player draws as their own layers are not in the published motion.
        carried = [(track['fromFrame'], track['throughFrame'], track['depth'])
                   for track in manifest.get('persistentHolds', ()) if not track.get('punch')]
        self.shown = {}
        for segment in manifest['segments']:
            if not segment.get('motion'):
                continue
            before = display.get(segment['startFrame'] - 1, {})
            for frame in range(segment['startFrame'], segment['stopFrame'] + 1):
                self.shown[frame] = {
                    depth for depth, row in display[frame].items()
                    if not any(first < frame <= last and depth == held for first, last, held in carried)
                    and (depth not in before or
                         [before[depth].get(key) for key in ('symbol', 'placed', 'matrix')] !=
                         [row.get(key) for key in ('symbol', 'placed', 'matrix')])}

        def hidden_records():
            frame = 1
            for kind, data in records:
                if kind == 1:
                    for depth in display.get(frame, {}):
                        if depth not in self.shown.get(frame, ()):
                            yield 26, pack('<BH', 0x09, depth) + HIDDEN_COLOR
                    frame += 1
                yield kind, data

        self.movie = scratch / 'status-intruders.swf'
        self.movie.write_bytes(export_swf(source, VIEWPORT, list(hidden_records()), FRAME_COUNT))
        self.frames = {}

    def box(self, segment, frame, box, above):
        """The artwork above depth `above` placed since the stop inside the box, and its top depth, or None."""
        depths = {depth for depth in self.shown.get(frame, ()) if depth > above}
        if not depths:
            return None
        if frame not in self.frames:
            start, stop = segment['startFrame'], segment['stopFrame']
            self.frames.update(zip(range(start, stop + 1), render(self.movie, self.java, self.scratch, start, stop)))
        crop = self.frames[frame].crop(box)
        return (crop, max(depths)) if crop.getchannel('A').getbbox() else None


def cells(atlas, layer):
    return [carried_cell(atlas, layer | {'sheet': layer['sheet'] | {'phase': 0}}, k) for k in range(layer['sheet']['frames'])]


def same(a, b):
    return count_visible_difference(a, b) == 0


def stop_clear(output, stop, status, box, moving=frozenset()):
    """True when the stop's other layers and its page cue leave the status box empty."""
    if cue := stop.get('cuePosition'):
        x, y, width, height = cue
        if x < box[2] and box[0] < x + width and y < box[3] and box[1] < y + height:
            return False
    canvas = Image.new('RGBA', (780, 680))
    for layer in stop['holdLayers']:
        if layer is status or (layer['file'] in moving and layer['depth'] > status['depth']):
            continue
        with Image.open(output / layer['file']) as file:
            image = file.convert('RGBA')
        if layer.get('sheet'):
            image = carried_cell(image, layer, 0)
        canvas.alpha_composite(image, (layer['x'], layer['y']))
    return canvas.crop(box).getchannel('A').getextrema()[1] == 0


def chains(segments):
    """Runs of stops joined by a motion whose loops are rotations of one atlas."""
    runs, current = [], []
    for segment in segments:
        status = next((layer for layer in segment.get('holdLayers', ()) if layer['file'].startswith(PREFIX)), None)
        joined = current and segment['startFrame'] == current[-1][0]['stopFrame'] + 1 and status
        if not joined:
            if len(current) > 1:
                runs.append(current)
            current = []
        if status:
            current.append((segment, status))
    if len(current) > 1:
        runs.append(current)
    return runs


def publish_overlay(output, files, track):
    """One atlas of the track's overlay cells, and the cell (or None) for each frame where it changes."""
    cells, keys, entries = [], [], []
    depth = track['depth']
    for frame, drawn in track.pop('overlayFrames'):
        if drawn is None:
            index = None
        else:
            image, top = drawn
            # Drawn right over the loop, and over carried actors placed below the artwork.
            depth = max(depth, top)
            key = image.tobytes()
            if key not in keys:
                keys.append(key)
                cells.append(image)
            index = keys.index(key)
        if not entries or entries[-1][1] != index:
            entries.append([frame, index])
    if not cells:
        return
    width, height = cells[0].size
    columns = min(OVERLAY_COLUMNS, len(cells))
    atlas = Image.new('RGBA', (columns * width, -(-len(cells) // columns) * height))
    for index, cell in enumerate(cells):
        atlas.paste(cell, (index % columns * width, index // columns * height))
    name = f"{PREFIX}{track['fromFrame']}-over.webp"
    publish_layer(output, files, name, atlas, lossless=True, quality=75, method=3)
    track['overlay'] = dict(file=name, width=width, height=height, columns=columns, depth=depth, frames=entries)


def carry(output, report, intruders=None):
    manifest_path = output / MANIFEST
    manifest = json.loads(manifest_path.read_text())
    # Punch tracks only mask the motion, so a later run (after the guide stopped crossing the box) replaces them.
    holds = [track for track in manifest.get('persistentHolds', ()) if not track.get('punch')]
    # Moving loops carried on their own clock are drawn as separate layers above the box, not into the motion.
    moving = {file for track in holds if track.get('path') for file in track['holdFiles']}
    files, segments = manifest['files'], manifest['segments']
    tracks, verified, ends = [], [], []
    runs = []
    for run in chains(segments):
        # A different status symbol (another loop) starts a new run.
        group, loop, base = [], None, None
        for segment, status in run:
            with Image.open(output / status['file']) as file:
                other = cells(file.convert('RGBA'), status)
            if group:
                shift = (segment['stopFrame'] - group[0][0]['stopFrame']) % len(loop)
                fits = (status['x'], status['y'], status['width'], status['height'], status['sheet']['frames']) == \
                    (base['x'], base['y'], base['width'], base['height'], base['sheet']['frames']) \
                    and all(same(other[k], loop[(k + shift) % len(loop)]) for k in range(len(loop)))
                if not fits:
                    runs.append(group)
                    group = []
            if not group:
                loop, base = other, status
            group.append((segment, status))
        runs.append(group)
    for run in (run for run in runs if len(run) > 1):
        first_segment, base = run[0]
        first = first_segment['stopFrame']
        with Image.open(output / base['file']) as file:
            loop = cells(file.convert('RGBA'), base)
        period = len(loop)
        box = (base['x'], base['y'], base['x'] + base['width'], base['y'] + base['height'])
        track = None

        def close(through):
            nonlocal track
            if track and through > track['fromFrame']:
                tracks.append(track | dict(throughFrame=through))
            track = None

        for index, (segment, status) in enumerate(run):
            stop = segment['stopFrame']
            clear = stop_clear(output, segment, status, box, moving)
            if not clear:
                close(stop - 1)
                ends.append(dict(frame=stop, reason='other stop artwork or the cue reaches the status box'))
                continue
            if track is None:
                track = dict(fromFrame=stop, depth=status['depth'], holdFiles=[], transparent=False,
                             punch=[base['x'], base['y'], base['width'], base['height']],
                             layer=base | dict(sheet=base['sheet'] | dict(phase=(stop - first) % period)),
                             overlayFrames=[])
            track['holdFiles'].append(status['file'])
            track['depth'] = max(track['depth'], status['depth'])
            track['layer']['depth'] = track['depth']
            if index + 1 == len(run):
                close(stop)
                continue
            following = run[index + 1][0]
            start, end = following['startFrame'], following['stopFrame']
            frames = list(root_images(output / following['motion']['file']))
            if len(frames) != end - start + 1:
                raise ValueError(f'Unexpected motion length {start}–{end}')
            peak = 0
            for frame, image in zip(range(start, end + 1), frames):
                # Outside the loop the box shows what lies behind the movie, as the punched hole will.
                cell = loop[(frame - first) % period]
                pixels = count_visible_difference(image.crop(box), cell)
                over = None
                if pixels > TOLERANCE and intruders and track:
                    # Anything above the status border may have moved in; the check below decides.
                    over = intruders.box(following, frame, box, STATUS_DEPTH)
                    if over is not None:
                        drawn = cell.copy()
                        drawn.alpha_composite(over[0])
                        pixels = count_visible_difference(image.crop(box), drawn)
                        if pixels > TOLERANCE:
                            over = None
                if track:
                    track['overlayFrames'].append((frame, over))
                if pixels > TOLERANCE:
                    ends.append(dict(frame=frame, previousStop=stop, pixelsAbove3=pixels))
                    close(frame - 1)
                    break
                peak = max(peak, pixels)
            verified.append(dict(start=start, stop=end, maxPixelsAbove3=peak, carried=track is not None))

    for track in tracks:
        # A stop shows its own layers, so each motion's cells end with it.
        track['overlayFrames'] = [(frame, image) for frame, image in track['overlayFrames']
                                  if frame <= track['throughFrame']]
        publish_overlay(output, files, track)
    manifest['persistentHolds'] = [*holds, *tracks]
    next_manifest = manifest_path.with_suffix('.tmp')
    next_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    next_manifest.replace(manifest_path)
    report.write_text(json.dumps(dict(tracks=[{k: v for k, v in t.items() if k not in ('holdFiles', 'overlay')}
                                              | ({'overlayFrames': t['overlay']['frames']} if 'overlay' in t else {})
                                              for t in tracks],
                                      cuts=verified, ends=ends), ensure_ascii=False, indent=2) + '\n')
    for track in tracks:
        print(f"Status carried {track['fromFrame']}–{track['throughFrame']}")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='Folder holding chapter-3.json and its images')
    parser.add_argument('--report', type=Path, required=True, help='Where to write the per-cut pixel check')
    parser.add_argument('--assets', type=Path, help='Asset root holding the source movie, to render overlays')
    parser.add_argument('--ffdec', type=Path, help='FFDec jar used for the chapter')
    args = parser.parse_args()
    if not args.assets:
        carry(args.output, args.report)
    else:
        source = args.assets / SOURCE
        if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256:
            raise ValueError('Unexpected source battle tutorial movie')
        if sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
            raise ValueError('Unexpected FFDec build')
        manifest = json.loads((args.output / MANIFEST).read_text())
        with TemporaryDirectory(prefix='unlight-tutorial-status-') as directory:
            carry(args.output, args.report, Intruders(source, args.ffdec, Path(directory), manifest))
