#!/usr/bin/env python3
"""Render the original Traditional Chinese four-branch Deck lobby tutorial."""
import argparse
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
from struct import pack, unpack_from
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from extract_item_inventory_art import Bits
from extract_lobby_tutorial_change_bonus_art import hold_layers, hold_regions
from extract_lobby_tutorial_comp_art import preserve_opaque_base
from extract_lobby_tutorial_entrance_art import MOVIE_STAGE, VIEWPORT, controls, get_sprite
from extract_lobby_tutorial_event_art import ENTRANCE_ART, original_opacity
from extract_lobby_tutorial_quest_art import quest_motion, verify_persistent_clip
from extract_onboarding_tutorial_art import (
    FFDEC_SHA256, FRAME_RATE, STAGE, export_swf, load, publish_animation, publish_layer,
)
from extract_onboarding_tutorial_battle_art import compact_still
from extract_onboarding_tutorial_battle_hold_art import (
    DETACHED_TAGS, animated_region, depth_of, encode_matrix, phase_sheet, placement, raster_plane, render, timeline,
)
from lobby_tutorial_deck_source import normalize_direct_bitmap_opacity, normalize_scripted_sprites
from source_stage_art import tags

SOURCE = 'public/image/tutorial/tut_deck_ch.swf'
SOURCE_SHA256 = '6274ecd3e6c95ca75ec941c370e0115d5fc575c5654bf43b04d9c803d1d58019'
LABELS = {'deck_outline': 1, 'root': 202, 'deck_binder': 212, 'deck_deck': 487, 'deck_card': 815,
          'deck_ｌｖ': 916}
STOPS = (31, 50, 75, 98, 113, 134, 156, 192, 211, 229, 253, 274, 312, 336, 468, 486, 511, 531,
         604, 624, 640, 665, 681, 695, 708, 728, 750, 767, 782, 799, 814, 832, 853, 872, 898, 915,
         934, 949, 965, 982, 1007, 1025, 1044, 1073, 1090, 1107, 1124, 1156, 1172, 1187)
RETURNS = (486, 814, 915, 1187)
MENU_STOP, MENU_ENABLED = 211, 209
EXIT_ID, EXIT_DEPTH, CUE_ID, CONTINUE_ID, CONTINUE_DEPTH = 17, 49, 40, 33, 55
MENU_ID, MENU_PULSE_ID = 89, 87
MENU_PULSE_RECORD = bytes.fromhex('01 57 00 02 00 0c a2 80 04')
MENU = {
    'binder': ('收藏夾，看更詳細的說明', 37, 107, LABELS['deck_binder']),
    'card': ('卡片的詳細，看更詳細的說明', 40, 203, LABELS['deck_card']),
    'deck': ('牌組，看更詳細的說明', 43, 315, LABELS['deck_deck']),
    'level': ('提升等級，看更詳細的說明', 46, 427, LABELS['deck_ｌｖ']),
}
EXIT_RECORDS = tuple(bytes.fromhex(record) for record in (
    '01 0a 00 02 00 00 04', '01 06 00 01 00 00 04',
    '0f 0c 00 04 00 15 92 2a 80 04', '01 0e 00 05 00 15 73 6d 00 04',
))
HOLD_PERIODS = dict.fromkeys((46, 52, 60, 66), 40) | dict.fromkeys(
    (106, 111, 114, 121, 149, 155, 169, 172, 177, 182, 189, 210, 222, 240, 243, 247), 24
) | {187: 12}
PERSISTENT = ((98, 113, 17, 2), (229, 253, 15, 2), (336, 486, 20, 3), (624, 708, 20, 6))


def normalize_deck_slot_sampler(authored):
    # Flash reads the even source texels for three copies of this JPEG in
    # the same integer-position, half-scale Deck slot. Bias only the
    # duplicate fill's lookup; the original texture, geometry and alpha
    # remain the same. Both copies after frame 709 must sample identically.
    target = {(492, 14): 256, (625, 16): 128, (709, 14): 256}
    (shape,) = [data for kind, data in authored if kind == 2 and unpack_from('<H', data)[0] == 25]
    rect = Bits(shape[2:])
    rect.rect()
    fill = 2 + rect.byte_offset()
    if shape[fill:fill + 4] != bytes((1, 0x43, 24, 0)):
        raise ValueError('Unexpected original Deck slot bitmap fill')
    matrix = Bits(shape[fill + 4:])
    scale, skew, (x, y) = matrix.matrix()
    if skew != (0, 0):
        raise ValueError('Unexpected original Deck slot bitmap transform')
    alias = pack('<H', 0xe025) + shape[2:fill + 4] + encode_matrix((scale, skew, (x + 5, y + 5)))
    alias += shape[fill + 4 + matrix.byte_offset():]

    frame, checked = 1, set()
    for kind, data in authored:
        identity = frame, depth_of(kind, data)
        if kind == 26 and identity in target:
            item = placement(kind, data, {}, frame)
            if (item['symbol'], item['matrix'], original_opacity(item)) != (
                    25, ((32768, 32768), (0, 0), (2860, 9240)), target[identity]):
                raise ValueError(f'Unexpected original Deck slot placement at frame {frame}')
            if not checked:
                yield 2, alias
            data = data[:3] + pack('<H', 0xe025) + data[5:]
            checked.add(identity)
        yield kind, data
        frame += kind == 1
    if checked != target.keys():
        raise ValueError('Missing original Deck slot placements')


def separate(row):
    return row.get('symbol') == CUE_ID or (
        row.get('symbol') == MENU_ID and row['placed'] >= LABELS['root']
    )


def root_records(authored):
    records, ends, labels, display = [], [], {}, {}
    timed = normalize_scripted_sprites(authored)
    normalized = normalize_direct_bitmap_opacity(normalize_deck_slot_sampler(timed))
    for kind, data in normalized:
        depth = depth_of(kind, data)
        if depth in (EXIT_DEPTH, CONTINUE_DEPTH):
            continue
        if kind in (26, 70):
            old = display.get(depth, {})
            row = placement(kind, data, old, len(ends) + 1)
            display[depth] = row
            if separate(row):
                if old and not separate(old):
                    records.append((28, pack('<H', depth)))
                continue
        if kind == 28 and separate(display.pop(depth, {})):
            continue
        if kind == 43:
            labels[data.rstrip(b'\0').decode('utf-8')] = len(ends) + 1
        records.append((kind, data))
        if kind == 1:
            ends.append(len(records))
    if labels != LABELS or len(ends) != STOPS[-1]:
        raise ValueError('Unexpected original Deck tutorial timeline')
    return records, ends


def original_outer(display, button):
    dormant = [784.1, 577.1, 80.4, 80.4]
    active = [663.8, 567.8, 80.4, 80.4]
    for frame, rows in display.items():
        original = rows[EXIT_DEPTH]
        center = (14080, 12160) if LABELS['root'] <= frame <= MENU_STOP else (16486, 12346)
        if (original['symbol'], original['matrix'][2], original_opacity(original)) != (EXIT_ID, center, 256):
            raise ValueError(f'Unexpected original Deck Exit at frame {frame}')
    return button | dict(hit=dormant, depth=EXIT_DEPTH), [
        dict(frame=LABELS['root'], hit=active), dict(frame=LABELS['deck_binder'], hit=dormant)]


def menu_controls(source, definitions, java, scratch, folder, files, display):
    stripped = []
    for kind, data in definitions:
        if kind == 34 and unpack_from('<H', data)[0] == MENU_ID:
            if data[3:5] != b'\0\0' or data.count(MENU_PULSE_RECORD) != 1:
                raise ValueError('Unexpected original Deck menu button layers')
            data = data.replace(MENU_PULSE_RECORD, b'', 1)
        stripped.append((kind, data))
    movie = scratch / 'menu.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, [*stripped, (1, b'')], 1))
    buttons, sprites = scratch / 'menu-payoff', scratch / 'menu-pulse'
    run([*java, '-selectid', str(MENU_ID), '-format', 'button:png', '-export', 'button', buttons, movie],
        check=True, stdout=DEVNULL)
    run([*java, '-selectid', str(MENU_PULSE_ID), '-select', f'{MENU_PULSE_ID}:1-35',
         '-format', 'sprite:png', '-export', 'sprite', sprites, source], check=True, stdout=DEVNULL)
    button = buttons / f'DefineButton2_{MENU_ID}'
    up, over, down = (load(button / filename) for filename in ('1_up.png', '2_over.png', '3_down.png'))
    if any(image.size != (162, 19) for image in (up, over, down)):
        raise ValueError('Unexpected original Deck menu button bounds')
    publish = partial(publish_layer, folder, files)
    over_art = publish('deck-menu-over.png', over)
    pulse = get_sprite(sprites, MENU_PULSE_ID, 35)
    offset = dict(x=.95, y=1)
    art = dict(up=publish('deck-menu-up.png', up), over=over_art,
               down=over_art if down.tobytes() == over.tobytes() else publish('deck-menu-down.png', down),
               pulse=dict(still=publish('deck-menu-pulse.png', pulse[16]) | offset,
                          atlas=phase_sheet(folder, files, 'deck-menu-pulse-atlas.webp', pulse) | offset))
    result = {}
    for name, (label, depth, y, _) in MENU.items():
        for frame in range(LABELS['root'], MENU_STOP + 1):
            row = display[frame][depth]
            if (row['symbol'], row['placed'], row['matrix']) != (
                    MENU_ID, LABELS['root'], ((65536, 65536), (0, 0), (11360, y * 20))):
                raise ValueError(f'Unexpected original Deck menu option {name} at frame {frame}')
        result[name] = art | dict(label=label, hit=[568.05, y, 161.95, 18.95], depth=depth)
    return result


def control_art(source, records, definitions, java, scratch, output, files, display):
    folder = scratch / 'original-controls'
    folder.mkdir()
    local = {}
    next_button, cue = controls(source, records, java, folder, partial(publish_layer, folder, local),
                                partial(publish_animation, folder, local), cue_id=CUE_ID,
                                frame_count=STOPS[-1], pieces=EXIT_RECORDS)
    next_button, outer = original_outer(display, next_button)
    buttons = menu_controls(source, definitions, java, scratch, folder, local, display)
    shared = {}
    for topic in (7, 9, 14):
        published = json.loads((ENTRANCE_ART / f'topic-{topic}.json').read_text())['files']
        shared.update((digest, name) for name, digest in published.items()
                      if any(fragment in name for fragment in ('exit-', 'cue', 'menu-')))
    names = {}
    for name, digest in local.items():
        original = (folder / name).read_bytes()
        filename = shared.get(digest, name.replace('entrance-', 'deck-', 1))
        if digest in shared and (ENTRANCE_ART / filename).read_bytes() != original:
            raise ValueError(f'Unexpected original Deck control digest: {filename}')
        destination = output / filename
        if not destination.exists() or digest not in shared:
            destination.write_bytes(original)
        elif destination.read_bytes() != original:
            raise ValueError(f'Existing shared tutorial control differs: {filename}')
        files[filename] = digest
        names[name] = filename

    def remap(value):
        if 'file' in value:
            value['file'] = names.get(value['file'], value['file'])
        for child in value.values():
            if isinstance(child, dict):
                remap(child)

    for definition in (next_button, cue, *buttons.values()):
        remap(definition)
    return next_button, cue, buttons, outer


def page_control(display, stop):
    if display[CONTINUE_DEPTH]['symbol'] != CONTINUE_ID:
        raise ValueError(f'Missing original Deck page control at frame {stop}')
    control = dict(type='continue', depth=CONTINUE_DEPTH, hit=[0, 0, *MOVIE_STAGE])
    if stop in RETURNS:
        control.update(targetFrame=LABELS['root'], label='返回牌組編輯教學選單')
    cues = [(depth, row) for depth, row in display.items() if row['symbol'] == CUE_ID]
    if stop == 192 and not cues:
        return dict(control=control, cue=False)
    (depth, cue), = cues
    (sx, sy), skew, (x, y) = cue['matrix']
    if skew != (0, 0):
        raise ValueError(f'Unexpected original Deck cue skew at frame {stop}')
    return dict(control=control, cuePosition=[x / 20, y / 20, 32 * sx / 65536, 44 * sy / 65536],
                cueDepth=depth)


def motion_regions(source, moving, definitions, held, stop, java, scratch, cache):
    simple = {depth: row for depth, row in moving.items() if not row.get('complex')}
    regions = hold_regions(source, 'deck-tutorial', simple, HOLD_PERIODS, definitions, java, scratch, cache)
    for depth, row in moving.items():
        if not row.get('complex'):
            continue
        period = HOLD_PERIODS[row['symbol']]
        # The source's Additive operator needs the original PlaceObject3.
        probe = raster_plane(source, java, scratch, held, stop, (depth - 1, depth + 1), period)
        _, point, cells = animated_region(probe)
        if point is None:
            raise ValueError(f'Missing original Deck highlight at frame {stop}')
        x, y = point
        regions.append((depth, row, (x, y, x + cells[0].width, y + cells[0].height), period))
    return regions


def extract(source, ffdec, output, scratch):
    output.mkdir(parents=True, exist_ok=True)
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx160m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    authored = list(tags(source))
    records, ends = root_records(authored)
    display = timeline(authored, range(1, STOPS[-1] + 1))
    definitions = [(kind, data) for kind, data in records if kind not in DETACHED_TAGS and kind != 0]
    files = {}
    button, cue, buttons, outer = control_art(source, records, definitions, java, scratch, output, files, display)
    movie = scratch / 'deck-tutorial.swf'
    movie.write_bytes(export_swf(source, VIEWPORT, records, STOPS[-1]))

    segments, cache = [], {}
    tracks = {first: [] for first, _, _, _ in PERSISTENT}
    start = 1
    for stop in STOPS:
        frames = render(movie, java, scratch, start, stop)
        still = frames[-1]
        motion, count = quest_motion(output, files, f'deck-tutorial-play-{start}-{stop}.webp', frames)
        if stop == MENU_STOP:
            alternate, _ = quest_motion(output, files, f'deck-tutorial-play-{LABELS["root"]}-{stop}.webp',
                                        frames[LABELS['root'] - start:])
        for first, last, _, _ in PERSISTENT:
            if first < stop <= last:
                try:
                    verify_persistent_clip(output, tracks[first][-1], frames)
                except ValueError as error:
                    raise ValueError(f'Continuing Deck actor differs in frames {start}–{stop}') from error
        del frames
        still_art = motion if count == 1 else compact_still(output, files, f'deck-tutorial-stop-{stop}.webp', still)
        segment = dict(startFrame=start, stopFrame=stop, motion=motion, still=still_art)

        if stop == MENU_STOP:
            choices = [dict(button=name, fromFrame=LABELS['root'], enabledFromFrame=MENU_ENABLED,
                            pointerBeforeEnabled=True, targetFrame=spec[3])
                       for name, spec in MENU.items()]
            segment['choices'] = choices
            return_segment = segment | dict(startFrame=LABELS['root'], motion=alternate)
        else:
            segment.update(page_control(display[stop], stop))

        moving = {depth: row for depth, row in sorted(display[stop].items()) if row['symbol'] in HOLD_PERIODS}
        if moving:
            held = records[:ends[stop - 1]]
            regions = motion_regions(source, moving, definitions, held, stop, java, scratch, cache)
            layers = hold_layers(source, 'deck-tutorial', stop, regions, held, still, java, scratch, output, files)
            layers = preserve_opaque_base(layers, still_art, output, files)
            segment['holdLayers'] = layers
            for first, last, depth, _ in PERSISTENT:
                if first <= stop <= last:
                    tracks[first].append(next(layer for layer in layers if layer['depth'] == depth and layer.get('sheet')))
        segments.append(segment)
        print(f'Deck tutorial frames {start}–{stop}, {count} encoded', flush=True)
        start = stop + 1

    persistent = []
    for first, last, _, expected in PERSISTENT:
        layers = tracks[first]
        copies = {(files[layer['file']], layer['x'], layer['y'], layer['width'], layer['height']) for layer in layers}
        if len(layers) != expected or len(copies) != 1:
            raise ValueError(f'Original Deck actor changes across frames {first}–{last}')
        persistent.append(dict(fromFrame=first, throughFrame=last, holdFiles=[layer['file'] for layer in layers]))
    segments.append(return_segment)
    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256, stage=STAGE,
                    movieStage=MOVIE_STAGE, frameRate=FRAME_RATE, frameCount=STOPS[-1], labels=LABELS,
                    startLabel='deck_outline', segments=segments, buttons=buttons, nextButton=button,
                    outerPositions=outer, cue=cue, persistentHolds=persistent, prefetchChoices=True, files=files)
    temporary = output / '.topic-10.tmp'
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(output / 'topic-10.json')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256 or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original Deck tutorial source or renderer hash mismatch')
    with TemporaryDirectory(prefix='unlight-lobby-deck-tutorial-art-') as directory:
        extract(source, args.ffdec, args.output, Path(directory))
