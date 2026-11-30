#!/usr/bin/env python3
"""Render the pinned TCN registration tutorial up to the next chapter."""

import argparse
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
from struct import unpack_from
from subprocess import run
from tempfile import TemporaryDirectory

from PIL import Image

from extract_battle_card_art import FFDEC_SHA256
from extract_lobby_deck_combine_art import export_swf
from source_stage_art import tags


SOURCE = 'public/image/tutorial/tut_start_ch.swf'
SOURCE_SHA256 = 'da9f9abc9faf16210b6cc43a19fff7369fddefc334a572d21eb09f12ac1d9447'
FRAME_RATE = 24
STAGE = (780, 680)
# The original MainTimeline stops at these frames. Its external next listener
# leaves the registration intro before the separate finish label at frame 317.
STOPS = (29, 43, 69, 85, 106, 128, 148, 161, 185, 208, 223, 235, 251, 267, 280, 302, 316)
CUE_DEPTH = 61
CUE_ID = 48
CUE_FRAMES = 39
NEXT_DEPTH = 49
NEXT_ID = 20
NEXT_PULSE_ID = 13
# DefineButton2 state flags, character, depth, identity matrix and colour transform.
NEXT_PULSE_RECORD = bytes.fromhex('01 0d 00 02 00 00 04')
# The root clip lets these additive sprites continue independently at its stops.
# Strip their placements from the root render and retain the original timeline
# coordinates and move/removal boundaries for the live layer.
AMBIENT_PLACEMENTS = {(165, 70, 16), (189, 26, 16), (283, 70, 15), (303, 70, 15)}
AMBIENT_SPRITES = {66: (144, 200), 81: (512, 248), 100: (104, 104)}
AMBIENT_FRAMES = 40


def export(source, scratch, ffdec):
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx192m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    frames = 0
    records = []
    for kind, data in tags(source):
        # Render the root art beneath the interactively layered controls.
        depth = unpack_from('<H', data, 1 if kind == 26 else 2)[0] if kind in (26, 70) else None
        separate = kind == 26 and depth in (CUE_DEPTH, NEXT_DEPTH)
        if not separate and (frames + 1, kind, depth) not in AMBIENT_PLACEMENTS:
            if kind == 34 and unpack_from('<H', data)[0] == NEXT_ID:
                if data[3:5] != b'\x00\x00' or data.count(NEXT_PULSE_RECORD) != 1:
                    raise ValueError('Unexpected pulse placement in the original next button')
                data = data.replace(NEXT_PULSE_RECORD, b'', 1)
            records.append((kind, data))
        frames += kind == 1
        if frames == STOPS[-1]:
            break
    if frames != STOPS[-1]:
        raise ValueError('The original registration timeline is incomplete')
    movie = scratch / 'tutorial.swf'
    movie.write_bytes(export_swf(source, (0, STAGE[0], 0, STAGE[1]), records, frames))
    run([*java, '-format', 'frame:png', '-export', 'frame', scratch / 'full-frames', movie], check=True)
    sprites = {CUE_ID: CUE_FRAMES, NEXT_PULSE_ID: 40, **{sprite: AMBIENT_FRAMES for sprite in AMBIENT_SPRITES}}
    sprite_ids = ','.join(str(sprite) for sprite in sprites)
    sprite_frames = ','.join(f'{sprite}:1-{count}' for sprite, count in sprites.items())
    run([*java, '-selectid', sprite_ids, '-select', sprite_frames, '-format', 'sprite:png',
         '-export', 'sprite', scratch / 'sprite', source], check=True)
    run([*java, '-selectid', str(NEXT_ID), '-format', 'button:png', '-export', 'button',
         scratch / 'button', movie], check=True)


def load(path):
    with Image.open(path) as original:
        return original.convert('RGBA')


def publish_layer(output, files, file, image, **args):
    path = output / file
    image.save(path, compress_level=9, **args)
    files[file] = sha256(path.read_bytes()).hexdigest()
    return dict(file=file, x=0, y=0, width=image.width, height=image.height)


def publish_animation(output, files, file, frames, *, loop):
    # WebP delays use integer milliseconds. Carry rounding across frames
    # rather than adding a fixed 42 ms on every 24 fps tick.
    ticks = [round(frame * 1000 / FRAME_RATE) for frame in range(len(frames) + 1)]
    duration = [end - start for start, end in zip(ticks, ticks[1:])]
    return publish_layer(output, files, file, frames[0], save_all=True, append_images=frames[1:], duration=duration,
                         lossless=True, quality=75, method=3, minimize_size=True, loop=loop)


def package(scratch, output):
    output.mkdir(parents=True, exist_ok=True)
    files = {}
    publish = partial(publish_layer, output, files)
    animation = partial(publish_animation, output, files)

    next_states = scratch / 'button' / f'DefineButton2_{NEXT_ID}'
    up = publish('next-up.png', load(next_states / '1_up.png'))
    over = publish('next-over.png', load(next_states / '2_over.png'))
    if load(next_states / '2_over.png').tobytes() != load(next_states / '3_down.png').tobytes():
        raise ValueError('The original down state no longer matches the over state')
    next_button = dict(hit=[759.8, 488, 80.4, 80.4], up=up, over=over, down=over)
    (pulse_dir,) = (scratch / 'sprite').glob(f'DefineSprite_{NEXT_PULSE_ID}*')
    pulse = [load(pulse_dir / f'{frame}.png') for frame in range(1, 41)]
    next_button['pulse'] = dict(still=publish('next-pulse.png', pulse[19]),
                                motion=animation('next-pulse.webp', pulse, loop=0))

    (cue_frames,) = (scratch / 'sprite').glob(f'DefineSprite_{CUE_ID}*')
    cue_strip = Image.new('RGBA', (32, 44 * CUE_FRAMES))
    for frame in range(1, CUE_FRAMES + 1):
        cell = load(cue_frames / f'{frame}.png')
        if cell.size != (32, 44):
            raise ValueError(f'Unexpected page indicator bounds on frame {frame}')
        cue_strip.paste(cell, (0, 44 * (frame - 1)))
    cue = dict(x=704, y=592, width=32, height=44, strip=publish('continue-cue.png', cue_strip))

    ambient = {}
    for sprite, size in AMBIENT_SPRITES.items():
        (frames_dir,) = (scratch / 'sprite').glob(f'DefineSprite_{sprite}*')
        frames = [load(frames_dir / f'{frame}.png') for frame in range(1, AMBIENT_FRAMES + 1)]
        if any(frame.size != size for frame in frames):
            raise ValueError(f'Unexpected original glow bounds for sprite {sprite}')
        ambient[sprite] = animation(f'ambient-{sprite}.webp', frames, loop=0)

    ambience = [dict(frame=frame, layer=ambient[sprite] | dict(x=x, y=y) if sprite else None)
                for frame, sprite, x, y in ((165, 66, 220, 160), (189, 66, 396, 160), (209, None, 0, 0),
                                            (283, 81, 8, 229), (303, 100, 268, 128))]

    segments = []
    start = 1
    for stop in STOPS:
        frames = [load(scratch / 'full-frames' / f'{frame}.png') for frame in range(start, stop + 1)]
        if any(frame.size != STAGE for frame in frames):
            raise ValueError(f'Unexpected original stage dimensions near frame {stop}')
        still = publish(f'tutorial-stop-{stop}.png', frames[-1])
        motion = animation(f'tutorial-play-{start}-{stop}.webp', frames, loop=1)
        segment = dict(startFrame=start, stopFrame=stop, still=still, motion=motion)
        if stop == STOPS[-1]:
            segment['outerHit'] = [671.8, 568, 80.4, 80.4]
        else:
            segment['control'] = dict(type='continue', hit=[0, 0, 760, 680])
        segments.append(segment)
        start = stop + 1

    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256,
                    stage=STAGE, movieStage=(760, 680), frameRate=FRAME_RATE,
                    segments=segments, nextButton=next_button, cue=cue, ambience=ambience, files=files)
    (output / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256:
        raise ValueError('Unexpected source tutorial movie')
    if sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Unexpected FFDec build')
    with TemporaryDirectory(prefix='unlight-tutorial-art-') as directory:
        scratch = Path(directory)
        export(source, scratch, args.ffdec)
        package(scratch, args.output)
