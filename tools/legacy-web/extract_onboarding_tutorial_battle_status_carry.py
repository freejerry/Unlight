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
        self.source, self.records, self.display, self.carried = source, records, display, carried
        self.phased = {}

    def phase_row(self, segment, frame, box, first, period, below=None):
        """The box at this frame with the border at each loop cell k (0 = the cell shown at stop `first`).

        The border's sprite is placed again `shift` frames after its own placement, which restarts its loop
        that many frames later; the rest of the root plays as published (carried actors hidden). For a stop,
        `below` leaves out the depths the stop draws as its own layers over the track."""
        row = self.display[frame].get(STATUS_DEPTH)
        if not row:
            return None
        placed = row['placed']
        if frame - placed < 2 * period:
            return None
        cells = []
        for k in range(period):
            # Loop cell k shows (first - placed + k) frames into the border's loop.
            shift = (frame - first - k) % period
            if (shift, below, frame) not in self.phased:
                start, stop = (frame, frame) if below else (segment['startFrame'], segment['stopFrame'])
                movie = self.scratch / f'status-shift-{shift}-{below}.swf'
                if not movie.exists():
                    movie.write_bytes(export_swf(self.source, VIEWPORT,
                                                 list(self.shifted_records(placed, shift, below)), FRAME_COUNT))
                self.phased.update(((shift, below, at), image.crop(box)) for at, image in
                                   zip(range(start, stop + 1), render(movie, self.java, self.scratch, start, stop)))
            cells.append(self.phased[(shift, below, frame)])
        return cells

    def shifted_records(self, placed, shift, below=None):
        frame, placement = 1, None
        for kind, data in self.records:
            if kind == 1:
                for depth in self.display.get(frame, {}):
                    if (below and depth >= below) or \
                            any(first < frame <= last and depth == held for first, last, held in self.carried):
                        yield 26, pack('<BH', 0x09, depth) + HIDDEN_COLOR
                if shift and frame == placed + shift:
                    yield 28, pack('<H', STATUS_DEPTH)
                    yield 26, placement
                frame += 1
            elif frame == placed and kind == 26 and data[0] & 0x02 and data[1:3] == pack('<H', STATUS_DEPTH):
                placement = data
            yield kind, data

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


def cue_reaches(stop, box):
    if cue := stop.get('cuePosition'):
        x, y, width, height = cue
        return x < box[2] and box[0] < x + width and y < box[3] and box[1] < y + height
    return False


def stop_canvas(output, stop, below, moving=frozenset(), above=None, skip=None):
    """The stop's layers under depth `below` and from depth `above` (loops at their first cell), as it shows them."""
    canvas = Image.new('RGBA', (780, 680))
    for layer in stop['holdLayers']:
        if (below is not None and layer['depth'] >= below) or (above is not None and layer['depth'] < above) \
                or layer['file'] in moving or layer['file'] == skip:
            continue
        with Image.open(output / layer['file']) as file:
            image = file.convert('RGBA')
        if layer.get('sheet'):
            image = carried_cell(image, layer, 0)
        canvas.alpha_composite(image, (layer['x'], layer['y']))
    return canvas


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


def publish_rows(output, files, track):
    """One atlas row of loop cells per distinct box rendering, and the row (or None) for each frame."""
    rows, keys, entries = [], [], []
    for frame, row in track.pop('rowFrames'):
        if row is None:
            index = None
        else:
            key = b''.join(cell.tobytes() for cell in row)
            if key not in keys:
                keys.append(key)
                rows.append(row)
            index = keys.index(key)
        if not entries or entries[-1][1] != index:
            entries.append([frame, index])
    if not rows:
        return
    width, height = rows[0][0].size
    atlas = Image.new('RGBA', (len(rows[0]) * width, len(rows) * height))
    for y, row in enumerate(rows):
        for x, cell in enumerate(row):
            atlas.paste(cell, (x * width, y * height))
    name = f"{PREFIX}{track['fromFrame']}-rows.webp"
    publish_layer(output, files, name, atlas, lossless=True, quality=75, method=3)
    track['rows'] = dict(file=name, width=width, height=height, columns=len(rows[0]), frames=entries)


def carry(output, report, intruders=None):
    manifest_path = output / MANIFEST
    manifest = json.loads(manifest_path.read_text())
    # Punch tracks only mask the motion, so a later run (after the guide stopped crossing the box) replaces them.
    holds = [track for track in manifest.get('persistentHolds', ()) if not track.get('punch')]
    # Moving loops carried on their own clock are drawn as separate layers above the box, not into the motion.
    moving = {file for track in holds if track.get('path') for file in track['holdFiles']}
    files, segments = manifest['files'], manifest['segments']
    tracks, verified, ends = [], [], []
    runs, refit = [], set()
    for run in chains(segments):
        # A different status symbol (another loop) starts a new run.
        group, loop, base = [], None, None
        for segment, status in run:
            with Image.open(output / status['file']) as file:
                other = cells(file.convert('RGBA'), status)
            if group:
                shift = (segment['stopFrame'] - group[0][0]['stopFrame']) % len(loop)
                same_place = (status['x'], status['y'], status['width'], status['height'], status['sheet']['frames']) == \
                    (base['x'], base['y'], base['width'], base['height'], base['sheet']['frames'])
                fits = same_place and all(same(other[k], loop[(k + shift) % len(loop)]) for k in range(len(loop)))
                if not fits and intruders and same_place:
                    # The baked loop changed with the art around it; the stop is rendered again at every cell.
                    refit.add(segment['stopFrame'])
                elif not fits:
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
            if stop in refit:
                # Refit against the first run's loop; after a new clock started, the stop may fit again.
                with Image.open(output / status['file']) as file:
                    other = cells(file.convert('RGBA'), status)
                shift = (stop - first) % period
                if all(same(other[k], loop[(k + shift) % period]) for k in range(period)):
                    refit.discard(stop)
            clear = stop not in refit and stop_clear(output, segment, status, box, moving)
            row = None
            if not clear and intruders and track and not cue_reaches(segment, box):
                # The stop's layers below the track are drawn into one box per loop cell; the rest stay above.
                # The stop still shows its own layers from the track's depth up, over the row (they come later in
                # the page); compare the box as the player draws it with the stop's layers.
                shown = stop_canvas(output, segment, None, moving).crop(box)
                for below in (track['depth'],):
                    row = intruders.phase_row(segment, stop, box, first, period, below=below)
                    if row is None:
                        break
                    drawn = row[(stop - first) % period].copy()
                    drawn.alpha_composite(stop_canvas(output, segment, None, moving, above=below,
                                                      skip=status['file']).crop(box))
                    if count_visible_difference(shown, drawn) <= TOLERANCE:
                        break
                    row = None
                if row is not None:
                    track['rowFrames'].append((stop, row))
                    track['overlayFrames'].append((stop, None))
            if not clear and row is None and stop in refit:
                # Not joined: this stop's own loop starts a new clock, as without the source movie.
                close(stop - 1)
                ends.append(dict(frame=stop, reason='the loop changed and the stop could not be rendered again'))
                first, base = stop, status
                with Image.open(output / base['file']) as file:
                    loop = cells(file.convert('RGBA'), base)
                clear = stop_clear(output, segment, status, box, moving)
            if not clear and row is None:
                close(stop - 1)
                ends.append(dict(frame=stop, reason='other stop artwork or the cue reaches the status box'))
                continue
            if track is None:
                track = dict(fromFrame=stop, depth=status['depth'], holdFiles=[], transparent=False,
                             punch=[base['x'], base['y'], base['width'], base['height']],
                             layer=base | dict(sheet=base['sheet'] | dict(phase=(stop - first) % period)),
                             overlayFrames=[], rowFrames=[])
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
                row = None
                if pixels > TOLERANCE and intruders and track:
                    # Art baked into the loop cells changed: use the whole box rendered at every loop cell.
                    row = intruders.phase_row(following, frame, box, first, period)
                    if row is not None:
                        pixels = count_visible_difference(image.crop(box), row[(frame - first) % period])
                        if pixels > TOLERANCE:
                            row = None
                        else:
                            over = None
                if track:
                    track['overlayFrames'].append((frame, over))
                    track['rowFrames'].append((frame, row))
                if pixels > TOLERANCE:
                    ends.append(dict(frame=frame, previousStop=stop, pixelsAbove3=pixels))
                    close(frame - 1)
                    break
                peak = max(peak, pixels)
            verified.append(dict(start=start, stop=end, maxPixelsAbove3=peak, carried=track is not None))

    # Overlays and rows of an earlier run are made again below.
    for name in [name for name in files if name.startswith(PREFIX) and name.endswith(('-over.webp', '-rows.webp'))]:
        files.pop(name)
        (output / name).unlink(missing_ok=True)
    for track in tracks:
        # A stop shows its own layers, so each motion's cells end with it.
        track['overlayFrames'] = [(frame, image) for frame, image in track['overlayFrames']
                                  if frame <= track['throughFrame']]
        publish_overlay(output, files, track)
        track['rowFrames'] = [(frame, row) for frame, row in track['rowFrames'] if frame <= track['throughFrame']]
        publish_rows(output, files, track)
    manifest['persistentHolds'] = [*holds, *tracks]
    next_manifest = manifest_path.with_suffix('.tmp')
    next_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    next_manifest.replace(manifest_path)
    report.write_text(json.dumps(dict(tracks=[{k: v for k, v in t.items() if k not in ('holdFiles', 'overlay', 'rows')}
                                              | ({'overlayFrames': t['overlay']['frames']} if 'overlay' in t else {})
                                              | ({'rowFrames': t['rows']['frames']} if 'rows' in t else {})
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
