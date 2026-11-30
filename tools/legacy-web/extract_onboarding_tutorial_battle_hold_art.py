#!/usr/bin/env python3
"""Split authored registration battle holds into composited source-depth planes."""
import argparse
from hashlib import sha256
import json
from math import ceil, floor
from pathlib import Path
from struct import pack, unpack_from
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops

from extract_item_inventory_art import Bits
from extract_onboarding_tutorial_art import FFDEC_SHA256, STAGE, export_swf, load
from extract_quest_detail_art import nested_tags
from extract_quest_hit_art import bits, swf_tag
from source_stage_art import tags

SOURCE = 'public/image/tutorial/tut_startbtl_ch.swf'
SOURCE_SHA256 = 'bb36a377e9b17c6553a208ed720e7c2df8ad189e694bd1f0572adea0c6e71549'
# The independently ticking child determines the period for single-pose wrappers.
PERIOD = {14: 2, 137: 36, 144: 37, 159: 85, 225: 12, 234: 12, 243: 12,
          279: 24, 308: 25, 337: 24, 341: 24, 375: 25, 391: 24, 516: 25}
DETACHED_TAGS = (1, 26, 28, 43, 70, 76, 86)
# These SymbolClass timelines call stop() at the given local frames. JPEXS
# renders a display list without executing the ActionScript frame callbacks.
SCRIPTED_STOPS = {114: (21, 1903), 176: (1, 1), 198: (21, 1903), 205: (21, 1903),
                  420: (12, 85), 428: (15, 85), 440: (11, 85), 447: (5, 85)}
VIEWPORT = (0, STAGE[0], 0, STAGE[1])
IDENTITY = ((65536, 65536), (0, 0), (0, 0))


def depth_of(kind, data):
    if kind in (26, 28, 70):
        return unpack_from('<H', data, {26: 1, 28: 0, 70: 2}[kind])[0]
    return None


def placement(kind, data, state, frame):
    flags = data[0]
    ext = data[1] if kind == 70 else 0
    start = 2 if kind == 70 else 1
    pos = start + 2
    row = dict(state if flags & 1 else {})
    if ext & 8 or ext & 16 and flags & 2:
        pos = data.index(0, pos) + 1
    if flags & 2:
        row.update(symbol=unpack_from('<H', data, pos)[0], placed=frame)
        pos += 2
    if flags & 4:
        stream = Bits(data[pos:])
        row['matrix'] = stream.matrix()
        pos += stream.byte_offset()
    if flags & 8:
        stream = Bits(data[pos:])
        add, multiply, width = stream.read(1), stream.read(1), stream.read(4)
        for _ in range(4 * (add + multiply)):
            stream.read(width, True)
        row['color'] = data[pos:pos + stream.byte_offset()] if add or multiply else b''
        pos += stream.byte_offset()
    if flags & 16:
        pos += 2
    if flags & 32:
        pos = data.index(0, pos) + 1
    if flags & 64:
        row['clipDepth'] = unpack_from('<H', data, pos)[0]
    if flags & 128 or ext:
        row['complex'] = True
    row.setdefault('matrix', IDENTITY)
    row.setdefault('color', b'')
    return row


def timeline(records, selections):
    display = {}
    result = {}
    frame = 1
    for kind, data in records:
        depth = depth_of(kind, data)
        if kind in (26, 70):
            display[depth] = placement(kind, data, display.get(depth, {}), frame)
        elif kind == 28:
            display.pop(depth, None)
        elif kind == 1:
            if frame in selections:
                result[frame] = display.copy()
            frame += 1
    return result


def encode_matrix(components):
    scale, skew, translation = components
    fields = []
    for values, default in ((scale, IDENTITY[0]), (skew, IDENTITY[1])):
        fields.append((int(values != default), 1))
        if values != default:
            width = max(abs(n).bit_length() for n in values) + 1
            fields.extend(((width, 5), *((n, width) for n in values)))
    width = max(abs(n).bit_length() for n in translation) + 1 if any(translation) else 0
    fields.extend(((width, 5), *((n, width) for n in translation if width)))
    return bits(fields)


def authored_sprite_tag(symbol, matrix, color):
    flags = 6 | bool(color) * 8
    return 26, pack('<BHH', flags, 1, symbol) + encode_matrix(matrix) + color


def apply_authored_local_stops(records):
    for kind, data in records:
        symbol = unpack_from('<H', data)[0] if kind == 39 else None
        if symbol in SCRIPTED_STOPS:
            stop, pinned = SCRIPTED_STOPS[symbol]
            rows = []
            frame = 0
            for subkind, encoded in nested_tags(data):
                rows.append(swf_tag(subkind, encoded))
                frame += subkind == 1
                if frame == stop:
                    break
            if frame != stop:
                raise ValueError(f"Missing local stop in original sprite {symbol}")
            data = pack('<HH', symbol, pinned) + b''.join(rows) + swf_tag(1) * (pinned - stop) + swf_tag(0)
        yield kind, data


def render(movie, java, directory, first, last):
    images = []
    for begin in range(first, last + 1, 12):
        end = min(last, begin + 11)
        with TemporaryDirectory(dir=directory) as path:
            output = Path(path)
            run([*java, '-select', f'{begin}-{end}', '-format', 'frame:png', '-export', 'frame', output, movie],
                check=True, stdout=DEVNULL)
            images.extend(load(output / f'{f}.png') for f in range(begin, end + 1))
    if any(image.size != STAGE for image in images):
        raise ValueError('Unexpected hold stage size')
    return images


def difference(left, right):
    delta = ImageChops.difference(left, right)
    color = delta.convert('RGB')
    transparent = ImageChops.lighter(left.getchannel('A'), right.getchannel('A')).point(lambda a: 255 if not a else 0)
    color.paste((0, 0, 0), mask=transparent)
    return max(maximum for _, maximum in (*color.getextrema(), delta.getchannel('A').getextrema()))


def cropped_frames(images):
    boxes = [box for im in images if (box := im.getchannel('A').getbbox())]
    if not boxes:
        return None, []
    x0 = min(box[0] for box in boxes)
    y0 = min(box[1] for box in boxes)
    x1 = max(box[2] for box in boxes)
    y1 = max(box[3] for box in boxes)
    return (x0, y0), [im.crop((x0, y0, x1, y1)) for im in images]


def save_asset(output, files, name, image):
    path = output / name
    image.save(path, lossless=True, quality=75, method=4)
    digest = sha256(path.read_bytes()).hexdigest()
    files[name] = digest
    return name


def rendered_phase(source, java, scratch, base, row, period):
    chunk = scratch / 'child.swf'
    records = [*base, authored_sprite_tag(row['symbol'], row['matrix'], row['color']), *([(1, b'')] * period)]
    chunk.write_bytes(export_swf(source, VIEWPORT, records, period))
    position, frames = cropped_frames(render(chunk, java, scratch, 1, period))
    if position is None:
        raise ValueError(f"Source hold sprite is blank: {row['symbol']}")
    return position, frames


def sprite_cache_key(row):
    return row['symbol'], row['matrix'], row['color']

def phase_sheet(output, files, name, frames):
    period = len(frames)
    width, height = frames[0].size
    columns = min(period, max(1, 2048 // width))
    rows = (period + columns - 1) // columns
    if rows * height > 8192:
        raise ValueError(f'Hold sheet too tall: {name}')
    atlas = Image.new('RGBA', (columns * width, rows * height))
    for index, frame in enumerate(frames):
        atlas.paste(frame, (index % columns * width, index // columns * height))
    file = save_asset(output, files, name, atlas)
    return dict(file=file, width=width, height=height, sheet=dict(columns=columns, frames=period, phase=0))


def sprite_layers(source, java, scratch, definitions, row, cache, output, files):
    identity = sprite_cache_key(row)
    if identity not in cache:
        period = PERIOD[row['symbol']]
        location, frames = rendered_phase(source, java, scratch, definitions, row, period)
        key_hash = sha256(repr(identity).encode()).hexdigest()[:10]
        name = f"chapter-3-layer-{row['symbol']}-{key_hash}.webp"
        cache[identity] = location, phase_sheet(output, files, name, frames)
    location, asset = cache[identity]
    return asset | dict(x=location[0], y=location[1])


def raster_plane(source, java, scratch, records, frame, bound, period=1):
    selection = [(kind, data) for kind, data in records
                 if (z := depth_of(kind, data)) is None or bound[0] < z < bound[1]]
    movie = scratch / 'plane.swf'
    selection.extend([(1, b'')] * (period - 1))
    end = frame + period - 1
    movie.write_bytes(export_swf(source, VIEWPORT, selection, end))
    return render(movie, java, scratch, frame, end)


def animated_region(frames):
    initial = frames[0]
    boxes = [box for frame in frames[1:]
             if (box := ImageChops.difference(frame, initial).getbbox(alpha_only=False))]
    if not boxes:
        return initial, None, []
    box = (min(b[0] for b in boxes), min(b[1] for b in boxes),
           max(b[2] for b in boxes), max(b[3] for b in boxes))
    fixed = initial.copy()
    fixed.paste((0, 0, 0, 0), box)
    return fixed, box[:2], [frame.crop(box) for frame in frames]


def action_planes(source, java, scratch, records, frame, bound, action):
    _, depth, (x, y, width, height), _ = action
    box = (max(0, floor(x) - 4), max(0, floor(y) - 4),
           min(STAGE[0], ceil(x + width) + 4), min(STAGE[1], ceil(y + height) + 4))
    lower, upper = bound
    back, = raster_plane(source, java, scratch, records, frame, (lower, depth))
    front, = raster_plane(source, java, scratch, records, frame, (depth, upper))
    return box, ((back.crop(box), depth - 1), (front.crop(box), upper - 1))


def snapshot(source, java, scratch, records, frame):
    movie = scratch / 'reference.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, records, frame))
    return render(movie, java, scratch, frame, frame)[0]


def compose_preview(output, layers, elapsed=0):
    canvas = Image.new('RGBA', STAGE)
    for layer in layers:
        with Image.open(output / layer['file']) as file:
            if sheet := layer.get('sheet'):
                n = (sheet['phase'] + elapsed) % sheet['frames']
                x = n % sheet['columns'] * layer['width']
                y = n // sheet['columns'] * layer['height']
                frame = file.crop((x, y, x + layer['width'], y + layer['height'])).convert('RGBA')
            else:
                frame = file.convert('RGBA')
            canvas.alpha_composite(frame, (layer['x'], layer['y']))
    return canvas


def extract(source, ffdec, output, scratch, selection):
    from extract_onboarding_tutorial_battle_art import ACTIONS, CUE_ID, RETURN_DEPTH, paint_overlays
    from extract_onboarding_tutorial_battle_art import root_records, without_stop_button

    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx144m', '-XX:ActiveProcessorCount=2',
            '-jar', str(ffdec), '-ignorebackground', '-onerror', 'abort']
    root, frame_ends = root_records(source)
    root = list(apply_authored_local_stops(root))
    authored = list(tags(source))
    definitions = [(kind, data) for kind, data in root if kind not in DETACHED_TAGS]
    display = timeline(root, selection)
    original = timeline(authored, selection)
    output.mkdir(parents=True, exist_ok=True)
    holds, files, cache, static_files = {}, {}, {}, {}
    for frame in sorted(selection):
        placements = {depth: row for depth, row in display[frame].items() if row['symbol'] in PERIOD}
        if not placements:
            continue
        cue_depths = [z for z, s in original[frame].items() if s['symbol'] == CUE_ID]
        assert len(cue_depths) <= 1
        status = placements.get(46)
        if status and status['symbol'] in (308, 375, 516):
            # The rgba status border is below source overlay-mode artwork at
            # depths 49/51. Preserve the authored backdrop in its cropped loop.
            del placements[46]
        else:
            status = None
        cut_depths = set(placements).union(cue_depths)
        if any(choice['button'] == 'return' for choice in paint_overlays(frame, frame)):
            cut_depths.add(RETURN_DEPTH)
        for depth, row in placements.items():
            if row.get('complex') or any(z < depth <= s.get('clipDepth', -1) for z, s in display[frame].items()):
                raise ValueError(f"Unsupported root clip mask on sprite {row['symbol']} at {frame}")
        records = without_stop_button(root, frame_ends, frame) if frame in ACTIONS else root[:frame_ends[frame - 1]]
        layers = []
        lower = 0
        for upper in [*sorted(cut_depths), 65536]:
            action = ACTIONS.get(frame)
            fixed_depths = [depth for depth, row in display[frame].items()
                            if lower < depth < upper and row['symbol'] != 31
                            and (not action or depth != action[1])]
            if fixed_depths:
                depth = max(fixed_depths)
                period = PERIOD[status['symbol']] if lower < 46 < upper and status else 1
                plane = raster_plane(source, java, scratch, records, frame, (lower, upper), period)
                fixed, animation_at, changing = animated_region(plane)
                if action and min(fixed_depths) < action[1] < depth:
                    # Restrict the split to the button. Splitting this whole
                    # plane would change how the SWF blends unrelated art.
                    box, patches = action_planes(source, java, scratch, records, frame, (lower, upper), action)
                    if animation_at and animation_at[1] + changing[0].height > box[1]:
                        raise ValueError(f'Animated status intersects the action at root frame {frame}')
                    fixed.paste((0, 0, 0, 0), box)
                    for patch, level in patches:
                        name = f'chapter-3-layer-action-{frame}-{level}.webp'
                        layers.append(dict(file=save_asset(output, files, name, patch), x=box[0], y=box[1],
                                           width=patch.width, height=patch.height, depth=level))
                location, still = cropped_frames([fixed])
                if location is not None:
                    fixed = still[0]
                    key = (fixed.size, sha256(fixed.tobytes()).hexdigest())
                    if key not in static_files:
                        static_files[key] = save_asset(output, files, f'chapter-3-layer-static-{key[1][:16]}.webp', fixed)
                    layers.append(dict(file=static_files[key], x=location[0], y=location[1], width=fixed.width,
                                       height=fixed.height, depth=depth))
                if animation_at is not None:
                    name = f'chapter-3-layer-status-{frame}.webp'
                    layers.append(phase_sheet(output, files, name, changing)
                                  | dict(x=animation_at[0], y=animation_at[1], depth=depth))
            if row := placements.get(upper):
                sprite = sprite_layers(source, java, scratch, definitions, row, cache, output, files)
                sheet = sprite['sheet'] | dict(phase=(frame - row['placed']) % sprite['sheet']['frames'])
                layers.append(sprite | dict(depth=upper, sheet=sheet))
            lower = upper
        layered = compose_preview(output, layers)
        original_still = snapshot(source, java, scratch, records, frame)
        error = difference(layered, original_still)
        delta = ImageChops.difference(layered, original_still)
        maximum = ImageChops.lighter(ImageChops.lighter(*delta.split()[:2]), ImageChops.lighter(*delta.split()[2:]))
        substantial = sum(maximum.histogram()[4:])
        if substantial > 30:
            layered.save(scratch / f'layered-{frame}.png')
            original_still.save(scratch / f'original-{frame}.png')
        holds[str(frame)] = dict(layers=layers, cueDepth=cue_depths[0] if cue_depths else None, maxChannelError=error, differingPixelsAbove3=substantial)
        print(frame, len(layers), sorted(placements), error, substantial, 'total MB', round(sum(f.stat().st_size for f in output.glob('*.webp')) / 1_000_000, 3), flush=True)
    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256,
                    stage=STAGE, holds=holds, files=files)
    (output / 'chapter-3-layer-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', required=True, type=Path)
    parser.add_argument('--stops', nargs='*', type=int)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256 or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original source or renderer hash mismatch')
    from extract_onboarding_tutorial_battle_art import LANES
    checkpoints = {frame for _, stops in LANES for frame in stops}
    selection = set(args.stops) if args.stops else checkpoints
    if not selection.issubset(checkpoints):
        raise ValueError('Only authored pause frames are valid')
    with TemporaryDirectory(prefix='unlight-tutorial-battle-holds-') as tmp:
        extract(source, args.ffdec, args.output, Path(tmp), selection)
