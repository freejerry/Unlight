#!/usr/bin/env python3
"""Export the original Traditional Chinese registration battle tutorial."""

import argparse
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
import re
from struct import pack, unpack_from
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from PIL import Image

from extract_item_inventory_art import Bits
from extract_onboarding_tutorial_art import (FFDEC_SHA256, FRAME_RATE, STAGE, export_swf, load,
                                            publish_animation, publish_layer)
from extract_onboarding_tutorial_battle_hold_art import apply_authored_local_stops
from extract_onboarding_tutorial_quest_art import get_sprite
from source_stage_art import tags

SOURCE = 'public/image/tutorial/tut_startbtl_ch.swf'
SOURCE_SHA256 = 'bb36a377e9b17c6553a208ed720e7c2df8ad189e694bd1f0572adea0c6e71549'
FRAME_COUNT = 1903
LABELS = {'btl': 1, 'root': 97, 'drwact': 106, 'drw_evt': 309, 'mov': 313,
          'atk': 903, 'wait_atk': 1136, 'def': 1506}
# Authored MainTimeline labels and stop() handlers. Each branch's terminal
# returns to frame 97, bypassing the next lane's unreferenced lead-in.
LANES = (
    (1, (24, 29, 34, 59, 66, 72, 78, 84, 90, 96, 105)),
    (106, (192, 214, 239, 255, 272, 289, 308)),
    (313, (354, 378, 400, 420, 445, 475, 500, 511, 538, 564, 592, 622,
           637, 655, 665, 700, 717, 768, 789, 809, 844, 861, 879, 898)),
    (903, (920, 944, 967, 987, 1050, 1073, 1103, 1135, 1189, 1226,
           1277, 1304, 1328, 1392, 1458, 1482, 1503)),
    (1506, (1527, 1620, 1646, 1665, 1682, 1702, 1759, 1783, 1865, 1889, 1903)),
)
TERMINALS = frozenset(stops[-1] for _, stops in LANES[1:])
MENU_FRAME = 105
ROOT_HIT = [0, 0, 760, 680]
CUE_ID, CUE_FRAMES = 37, 39
NEXT_ID, NEXT_DEPTH, NEXT_PULSE = 24, 156, 19
MENU_ID, MENU_PULSE, RETURN_ID = 72, 70, 83
CONFIRM_ID = 261
CONFIRM_RECORDS = {
    'up': bytes.fromhex('01 00 01 01 00 00 04'),
    'over': bytes.fromhex('02 02 01 01 00 00 04'),
    'down': bytes.fromhex('0c 04 01 01 00 00 04'),
}
MENU_LAYOUT = {
    'draw': ('抽牌', [136.05, 160, 161.95, 18.95], 39, 106),
    'movement': ('移動', [464.05, 160, 161.95, 18.95], 42, 313),
    'defense': ('防禦', [136, 517.05, 161.95, 18.95], 45, 1506),
    'attack': ('攻擊', [464, 517.05, 161.95, 18.95], 48, 903),
}
# The same instance name is used for several physically different buttons.
ACTIONS = {
    538: (231, 114, [171.9991, 461.9932, 55.9517, 92.0566], '選擇移動卡'),
    564: (240, 114, [369.05, 385.05, 21.95, 21.95], '切換移動方向'),
    592: (247, 114, [412, 261, 48, 54], '選擇移動'),
    622: (249, 114, [171.9996, 461.9932, 55.9509, 92.0566], '選擇移動卡'),
    717: (261, 27, [532, 569, 53.95, 53.95], '確定'),
    944: (333, 115, [172, 462, 55.95, 91.95], '選擇攻擊卡'),
    1103: (346, 115, [172, 462, 55.95, 91.95], '選擇攻擊卡'),
    1135: (261, 27, [532, 569, 53.95, 53.95], '確定'),
    1646: (521, 114, [189.05, 501.05, 21.95, 21.95], '切換卡牌方向'),
    1665: (523, 114, [172, 462.05, 55.95, 91.9], '選擇防禦卡'),
    1783: (261, 27, [532, 569, 53.95, 53.95], '確定'),
}
# Card buttons use the union of their card, center icon and an icon protruding
# six pixels above the card. The other hit-state shapes are rectangles.
CARD_BUTTONS = frozenset((231, 249, 333, 346, 523))
CARD_HIT_PATH = ('M 19 0 L 36.95 0 L 36.95 6 L 55.95 6 L 55.95 91.95 '
                 'L 0 91.95 L 0 6 L 19 6 Z')
PULSE_RECORDS = {
    NEXT_ID: bytes.fromhex('01 13 00 02 00 00 04'),
    MENU_ID: bytes.fromhex('01 46 00 02 00 0c a2 80 04'),
}
NEXT_BASE = bytes.fromhex('01 0f 00 01 00 00 04')
NEXT_TITLE = bytes.fromhex('0f 15 00 04 00 15 92 2a 80 04')
NEXT_LABEL = bytes.fromhex('01 16 00 05 00 15 73 6c 00 04')
NEXT_START_HIT = [775.8, 535.8, 80.4, 80.4]
NEXT_MENU_HIT = [663.8, 567.8, 80.4, 80.4]
NEXT_BRANCH_HIT = [767.8, 687.8, 80.4, 80.4]
RETURN_HIT = [709.5, 634.5, 36.9998, 42.9999]
RETURN_DEPTH = 151
CONTINUE_DEPTH = 162


def root_records(source):
    """Return the authored display list and frame boundaries below live controls."""
    records, frame_ends, labels = [], [], {}
    detached = set()
    for kind, data in tags(source):
        frame = len(frame_ends) + 1
        if kind in (26, 70):
            flags = data[0]
            offset = 3 if kind == 26 else 4
            depth = unpack_from('<H', data, offset - 2)[0]
            if kind == 70 and (data[1] & 8 or data[1] & 16 and flags & 2):
                offset = data.index(0, offset) + 1
            child = unpack_from('<H', data, offset)[0] if flags & 2 else None
            if child in (NEXT_ID, MENU_ID, RETURN_ID) or (child == CUE_ID and frame != 1251):
                detached.add(depth)
                continue
            if depth in detached:
                if child is None:
                    continue
                detached.remove(depth)
        elif kind == 28:
            depth = unpack_from('<H', data)[0]
            if depth in detached:
                detached.remove(depth)
                continue
        elif kind == 34:
            pulse = PULSE_RECORDS.get(unpack_from('<H', data)[0])
            if pulse:
                if data[3:5] != b'\x00\x00' or data.count(pulse) != 1:
                    raise ValueError('Unexpected original tutorial button pulse')
                data = data.replace(pulse, b'', 1)
        elif kind == 43:
            labels[data.split(b'\0', 1)[0].decode('ascii')] = frame
        records.append((kind, data))
        if kind == 1:
            frame_ends.append(len(records))
    if labels != LABELS or len(frame_ends) != FRAME_COUNT:
        raise ValueError('Unexpected original battle tutorial timeline')
    return records, frame_ends


def without_stop_button(records, frame_ends, stop):
    end = frame_ends[stop - 1]
    return [*records[:end - 1], (28, pack('<H', ACTIONS[stop][1])), records[end - 1]]


def source_cues(source):
    placements = {}
    frame = 1
    for kind, data in tags(source):
        if kind == 26 and data[0] & 6 == 6:
            depth, child = unpack_from('<HH', data, 1)
            if child == CUE_ID and frame != 1251:
                scale, skew, (x, y) = Bits(data[5:]).matrix()
                if skew != (0, 0):
                    raise ValueError(f'Unexpected page cue skew at source frame {frame}')
                placements[frame] = ([x / 20, y / 20, 32 * scale[0] / 65536, 44 * scale[1] / 65536], depth)
        frame += kind == 1
    stops = {stop for _, lane in LANES for stop in lane} - ACTIONS.keys() - {MENU_FRAME}
    if placements.keys() != stops:
        raise ValueError('Original page cue placements differ from the authored pauses')
    return placements


def paint_overlays(start, stop):
    choices = []
    if stop == MENU_FRAME:
        return [dict(button=name, targetFrame=target, fromFrame=98, enabledFromFrame=105)
                for name, (_, _, _, target) in MENU_LAYOUT.items()]
    # The small branch return is visible while playing and during action gates.
    # The whole-stage continue at a higher authored depth covers it at ordinary stops.
    lifecycle = [(106, 141, 1, [793.5, 634.6, *RETURN_HIT[2:]])]
    lifecycle.extend((frame, frame, alpha / 256, RETURN_HIT) for frame, alpha in
                     ((142, 64), (143, 112), (144, 160), (145, 208)))
    for first, last, terminal in ((146, 306, 308), (313, 896, 898), (903, 1501, 1503), (1506, 1901, 1903)):
        lifecycle.append((first, last, 1, RETURN_HIT))
        lifecycle.append((last + 1, terminal, 1, [793.5, 634.5, *RETURN_HIT[2:]]))
    for first, last, opacity, hit in lifecycle:
        if start <= last and first <= stop:
            choices.append(dict(button='return', targetFrame=LABELS['root'],
                                fromFrame=max(first, start), toFrame=min(last, stop), opacity=opacity, hit=hit))
    if stop in ACTIONS:
        choices.append(dict(button=f'action-{stop}', fromFrame=stop, targetFrame=stop + 1, stoppedOnly=True))
    return choices


def set_manifest_pause(segment, cues):
    stop = segment['stopFrame']
    choices = paint_overlays(segment['startFrame'], stop)
    if choices:
        segment['choices'] = choices
    if stop == MENU_FRAME or stop in ACTIONS:
        return
    segment['control'] = dict(type='continue', hit=ROOT_HIT, depth=CONTINUE_DEPTH)
    if stop in TERMINALS:
        segment['control'].update(targetFrame=LABELS['root'], label='返回戰鬥教學')
    segment['cuePosition'], segment['cueDepth'] = cues[stop]


def compact_still(output, files, file, image):
    path = output / file
    image.save(path, lossless=True, quality=75, method=4)
    files[file] = sha256(path.read_bytes()).hexdigest()
    return dict(file=file, x=0, y=0, width=image.width, height=image.height)


def render_frames(movie, java, scratch, first, last):
    for begin in range(first, last + 1, 20):
        end = min(begin + 19, last)
        with TemporaryDirectory(dir=scratch) as directory:
            output = Path(directory)
            run([*java, '-select', f'{begin}-{end}', '-format', 'frame:png', '-export', 'frame',
                 output, movie], check=True, stdout=DEVNULL)
            for frame in range(begin, end + 1):
                image = load(output / f'{frame}.png')
                if image.size != STAGE:
                    raise ValueError(f'Unexpected stage size at source frame {frame}')
                yield image


def draw_states(button_directory, publish, symbol, name, *, base=None, offset=(0, 0)):
    directory = button_directory / f'DefineButton2_{symbol}'
    output = {}
    previous = None
    for state, filename in (('up', '1_up.png'), ('over', '2_over.png'), ('down', '3_down.png')):
        image = base if state == 'up' and base is not None else load(directory / filename)
        if previous is None or image.tobytes() != previous.tobytes() or image.size != previous.size:
            descriptor = publish(f'chapter-3-{name}-{state}.png', image) | dict(x=offset[0], y=offset[1])
        output[state] = descriptor
        previous = image
    return output


def render_confirm_states(source, movie, records, java, scratch, publish):
    # The OK plate lies below the foreground frame in these scenes. Capture
    # each resolved state for the flattened still, including reduced motion.
    confirm_stops = [stop for stop, (symbol, _, _, _) in ACTIONS.items() if symbol == CONFIRM_ID]
    buttons = {stop: {} for stop in confirm_stops}
    selection = ','.join(map(str, confirm_stops))
    viewport = (0, STAGE[0], 0, STAGE[1])
    for state, activated in CONFIRM_RECORDS.items():
        variant = movie
        if state != 'up':
            revised = []
            for kind, data in records:
                if kind == 34 and unpack_from('<H', data)[0] == CONFIRM_ID:
                    if data.count(CONFIRM_RECORDS['up']) != 1 or data.count(activated) != 1:
                        raise ValueError('Unexpected original OK state records')
                    data = data.replace(CONFIRM_RECORDS['up'], b'', 1)
                    data = data.replace(activated, bytes((activated[0] | 1,)) + activated[1:], 1)
                revised.append((kind, data))
            variant = scratch / f'confirm-{state}.swf'
            variant.write_bytes(export_swf(source, viewport, revised, FRAME_COUNT))
        with TemporaryDirectory(dir=scratch) as directory:
            shots = Path(directory)
            run([*java, '-select', selection, '-format', 'frame:png', '-export', 'frame', shots, variant],
                check=True, stdout=DEVNULL)
            for stop in confirm_stops:
                image = load(shots / f'{stop}.png')
                patch = image.crop((532, 569, 588, 625))
                buttons[stop][state] = publish(f'chapter-3-action-{stop}-{state}.png', patch)
        if state != 'up':
            variant.unlink()
    return buttons


def render_buttons(source, movie, records, java, scratch, publish, animate):
    button_directory, sprite_directory = scratch / 'buttons', scratch / 'sprites'
    action_symbols = {symbol for symbol, _, _, _ in ACTIONS.values()}
    ids = (NEXT_ID, MENU_ID, RETURN_ID, *sorted(action_symbols))
    run([*java, '-selectid', ','.join(map(str, ids)), '-format', 'button:png', '-export', 'button',
         button_directory, movie], check=True, stdout=DEVNULL)
    run([*java, '-selectid', f'{CUE_ID},{NEXT_PULSE},{MENU_PULSE}', '-select',
         f'{CUE_ID}:1-{CUE_FRAMES},{NEXT_PULSE}:1-40,{MENU_PULSE}:1-40',
         '-format', 'sprite:png', '-export', 'sprite', sprite_directory, source], check=True, stdout=DEVNULL)
    next_layers = {}
    for layer in ('base', 'foreground'):
        variant = scratch / f'next-{layer}.swf'
        revised = []
        for kind, data in records:
            if kind == 34 and unpack_from('<H', data)[0] == NEXT_ID:
                if not all(data.count(record) == 1 for record in (NEXT_TITLE, NEXT_LABEL, NEXT_BASE)):
                    raise ValueError('Unexpected original Next button layering')
                if layer == 'base':
                    data = data.replace(NEXT_TITLE, b'\x0e' + NEXT_TITLE[1:]).replace(NEXT_LABEL, b'')
                else:
                    data = data.replace(NEXT_BASE, b'')
            revised.append((kind, data))
        variant.write_bytes(export_swf(source, (0, STAGE[0], 0, STAGE[1]), revised, FRAME_COUNT))
        directory = scratch / f'next-{layer}'
        run([*java, '-selectid', str(NEXT_ID), '-format', 'button:png', '-export', 'button',
             directory, variant], check=True, stdout=DEVNULL)
        next_layers[layer] = load(directory / f'DefineButton2_{NEXT_ID}' / '1_up.png')
        variant.unlink()
    next_button = draw_states(button_directory, publish, NEXT_ID, 'next', base=next_layers['base'])
    next_pulse = [Image.alpha_composite(frame, next_layers['foreground'])
                  for frame in get_sprite(sprite_directory, NEXT_PULSE, 40)]
    next_button.update(hit=NEXT_START_HIT, label='最後', shape='diamond', depth=NEXT_DEPTH,
                       pulse=dict(still=publish('chapter-3-next-pulse.png', next_pulse[19]),
                                  motion=animate('chapter-3-next-pulse.webp', next_pulse, loop=0)))
    menu = draw_states(button_directory, publish, MENU_ID, 'menu')
    pulse_paths = list((next(sprite_directory.glob(f'DefineSprite_{MENU_PULSE}*'))).glob('*.png'))
    menu_pulse = get_sprite(sprite_directory, MENU_PULSE, len(pulse_paths))
    menu['pulse'] = dict(still=publish('chapter-3-menu-pulse.png', menu_pulse[len(menu_pulse) // 2 - 1])
                         | dict(x=.95, y=1),
                         motion=animate('chapter-3-menu-pulse.webp', menu_pulse, loop=0) | dict(x=.95, y=1))
    buttons = {key: menu | dict(label=label, hit=hit, depth=depth, shape='rect')
               for key, (label, hit, depth, _) in MENU_LAYOUT.items()}
    buttons['return'] = draw_states(button_directory, publish, RETURN_ID, 'return', offset=(-21.5, -4.5)) | dict(
        label='返回戰鬥教學', hit=RETURN_HIT, depth=RETURN_DEPTH, shape='rect')
    state_art = {}
    for symbol in sorted(action_symbols):
        offset = (-27, -27) if symbol == 247 else (0, 0)
        state_art[symbol] = draw_states(button_directory, publish, symbol, f'button-{symbol}', offset=offset)
        if symbol in CARD_BUTTONS:
            state_art[symbol]['clipPath'] = f'path("{CARD_HIT_PATH}")'
    confirm_art = render_confirm_states(source, movie, records, java, scratch, publish)
    buttons.update({f'action-{stop}': state_art[symbol]
                    | dict(label=label, hit=hit, depth=depth, shape='rect')
                    for stop, (symbol, depth, hit, label) in ACTIONS.items()})
    for stop, states in confirm_art.items():
        buttons[f'action-{stop}']['flattened'] = states
    strip = Image.new('RGBA', (32, 44 * CUE_FRAMES))
    for index, image in enumerate(get_sprite(sprite_directory, CUE_ID, CUE_FRAMES)):
        if image.size != (32, 44):
            raise ValueError('Unexpected original battle tutorial cue size')
        strip.paste(image, (0, 44 * index))
    cue = dict(x=704, y=88, width=32, height=44, depth=111, strip=publish('chapter-3-cue.png', strip))
    return next_button, buttons, cue


def merge_holds(path, output, segments, files):
    hold_manifest = json.loads(path.read_text())
    if (hold_manifest['sourceSha256'], hold_manifest['rendererSha256']) != (SOURCE_SHA256, FFDEC_SHA256):
        raise ValueError('Hold layers were exported from a different source or renderer')
    assets = hold_manifest['files']
    for file, digest in assets.items():
        if not re.fullmatch(r'chapter-3-layer-[a-z0-9-]+\.webp', file):
            raise ValueError(f'Unexpected hold asset path: {file}')
        if sha256((output / file).read_bytes()).hexdigest() != digest or files.get(file, digest) != digest:
            raise ValueError(f'Hold asset digest mismatch: {file}')
    by_stop = {segment['stopFrame']: segment for segment in segments}
    for frame, layers in hold_manifest['holds'].items():
        segment = by_stop[int(frame)]
        if layers['cueDepth'] != segment.get('cueDepth'):
            raise ValueError(f'Unexpected cue depth in hold at root frame {frame}')
        if any(layer['file'] not in assets for layer in layers['layers']):
            raise ValueError(f'Unverified hold assets at root frame {frame}')
        segment['holdLayers'] = layers['layers']
    files.update(assets)


def extract(source, ffdec, output, scratch, *, reuse_rendered=False, holds=None):
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx224m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    output.mkdir(parents=True, exist_ok=True)
    manifest_path = output / 'chapter-3.json'
    prior = json.loads(manifest_path.read_text()) if manifest_path.exists() else None
    if prior and (prior['sourceSha256'] != SOURCE_SHA256 or prior['rendererSha256'] != FFDEC_SHA256):
        raise ValueError('Cannot resume from assets with a different source or renderer')
    # The progress index is useful to verify a resumed export before replacing
    # the final manifest. A published manifest always describes every lane.
    progress = output / '.chapter-3-extraction.json'
    checkpoint = json.loads(progress.read_text()) if progress.exists() else (prior if reuse_rendered else None) or {}
    segments = checkpoint.get('segments', [])
    files = checkpoint.get('files', {})
    for file, digest in files.items():
        if sha256((output / file).read_bytes()).hexdigest() != digest:
            raise ValueError(f'Previous export has changed: {file}')
    publish = partial(publish_layer, output, files)
    animate = partial(publish_animation, output, files)
    viewport = (0, STAGE[0], 0, STAGE[1])
    records, frame_ends = root_records(source)
    records = list(apply_authored_local_stops(records))
    cues = source_cues(source)
    movie = scratch / 'battle.swf'
    movie.write_bytes(export_swf(source, viewport, records, FRAME_COUNT))
    next_button, buttons, cue = render_buttons(source, movie, records, java, scratch, publish, animate)
    complete = {segment['stopFrame'] for segment in segments}
    for start, stops in LANES:
        for stop in stops:
            if stop not in complete:
                frames = list(render_frames(movie, java, scratch, start, stop))
                if stop in ACTIONS:
                    waiting = scratch / 'waiting.swf'
                    waiting.write_bytes(export_swf(source, viewport,
                                                   without_stop_button(records, frame_ends, stop), stop))
                    still, = render_frames(waiting, java, scratch, stop, stop)
                    waiting.unlink()
                else:
                    still = frames[-1]
                segment = dict(startFrame=start, stopFrame=stop,
                               still=compact_still(output, files, f'chapter-3-stop-{stop}.webp', still),
                               motion=animate(f'chapter-3-play-{start}-{stop}.webp', frames, loop=1))
                segments.append(segment)
                next_progress = progress.with_suffix('.tmp')
                next_progress.write_text(json.dumps(dict(files=files, segments=segments), ensure_ascii=False))
                next_progress.replace(progress)
                print(f'Exported source frames {start}–{stop}', flush=True)
            start = stop + 1
    for segment in segments:
        set_manifest_pause(segment, cues)
    if holds:
        merge_holds(holds, output, segments, files)
    outer_positions = [dict(frame=1, hit=NEXT_START_HIT),
                       *(dict(frame=frame, hit=NEXT_MENU_HIT, opacity=alpha / 256)
                         for frame, alpha in ((101, 51), (102, 102), (103, 154), (104, 205), (105, 256))),
                       dict(frame=106, hit=NEXT_BRANCH_HIT)]
    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256,
                    stage=STAGE, movieStage=(760, 680), frameRate=FRAME_RATE, frameCount=FRAME_COUNT,
                    labels=LABELS, segments=segments, nextButton=next_button, buttons=buttons,
                    outerPositions=outer_positions, cue=cue, ambience=[], files=files)
    next_manifest = manifest_path.with_suffix('.tmp')
    next_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    next_manifest.replace(manifest_path)
    progress.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    parser.add_argument('--reuse-rendered', action='store_true',
                        help='reuse verified scene images from a complete export when refreshing metadata')
    parser.add_argument('--holds', type=Path, help='merge verified chapter 3 hold layers located beside the scene images')
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256:
        raise ValueError('Unexpected source battle tutorial movie')
    if sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Unexpected FFDec build')
    with TemporaryDirectory(prefix='unlight-tutorial-battle-art-') as directory:
        extract(source, args.ffdec, args.output, Path(directory), reuse_rendered=args.reuse_rendered,
                holds=args.holds)
