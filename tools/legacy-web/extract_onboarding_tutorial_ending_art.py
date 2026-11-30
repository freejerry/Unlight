#!/usr/bin/env python3
"""Render the original Traditional Chinese registration tutorial ending."""
from argparse import ArgumentParser
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
from struct import unpack_from
from subprocess import run
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops

from extract_lobby_deck_combine_art import export_swf
from extract_onboarding_tutorial_art import (
    FRAME_RATE, FFDEC_SHA256, STAGE, load, publish_animation, publish_layer,
)
from source_stage_art import tags

SOURCE = 'public/image/tutorial/tut_startfinish_ch.swf'
SOURCE_SHA256 = '0dc8b2ae1cc115deb5dd31719b0f71809d447536b6cd84573bd71ced0e553605'
STOPS = (20, 37, 54)
GAME_ID = 23
GAME_DEPTH = 33
PULSE_ID = 16
PULSE_RECORD = bytes.fromhex('01 10 00 02 00 00 04')
BASE_RECORD = bytes.fromhex('01 0c 00 01 00 00 04')
TITLE_RECORD = bytes.fromhex('0f 12 00 04 00 15 92 2a 80 04')
LABEL_RECORD = bytes.fromhex('01 14 00 05 00 15 73 6c 00 04')
CUE_ID = 44
CUE_DEPTH = 39
CUE_FRAMES = 39
CUE_DRAW = (704, 592)
GAME_INITIAL = [774.8, 570.8, 80.4, 80.4]
GAME_ONSCREEN = [663.8, 567.8, 80.4, 80.4]


def make_root(source, target, *, up_variant=None):
    records = []
    placement_frames = {GAME_DEPTH: [], CUE_DEPTH: []}
    frame = 1
    for kind, data in tags(source):
        depth = unpack_from('<H', data, 1 if kind == 26 else 2 if kind == 70 else 0)[0] if kind in (26, 28, 70) else None
        if depth in placement_frames:
            if kind != 28:
                placement_frames[depth].append(frame)
        elif kind == 34 and unpack_from('<H', data)[0] == GAME_ID:
            if data[3:5] != b'\x00\x00' or data.count(PULSE_RECORD) != 1:
                raise ValueError('Unexpected placement in original Game button')
            data = data.replace(PULSE_RECORD, b'', 1)
            if up_variant == 'base':
                if data.count(TITLE_RECORD) != 1 or data.count(LABEL_RECORD) != 1:
                    raise ValueError('Unexpected original Game foreground')
                data = data.replace(TITLE_RECORD, b'\x0e' + TITLE_RECORD[1:], 1).replace(LABEL_RECORD, b'', 1)
            elif up_variant == 'foreground':
                if data.count(BASE_RECORD) != 1:
                    raise ValueError('Unexpected original Game base')
                data = data.replace(BASE_RECORD, b'', 1)
            records.append((kind, data))
        else:
            records.append((kind, data))
        frame += kind == 1
    if frame != 55 or placement_frames != {GAME_DEPTH: [1, 49, 50, 51, 52, 53], CUE_DEPTH: [20, 37]}:
        raise ValueError('Unexpected original ending timeline')
    target.write_bytes(export_swf(source, (0, STAGE[0], 0, STAGE[1]), records, frame - 1))


def verify_animation(path, frames):
    """Check lossless authored timestamps, allowing identical adjacent frames to coalesce."""
    with Image.open(path) as movie:
        elapsed = 0
        previous_source = -1
        for frame in range(movie.n_frames):
            movie.seek(frame)
            actual = movie.convert('RGBA')
            duration = movie.info['duration']
            target = elapsed + duration
            while previous_source + 1 < len(frames) and round((previous_source + 1) * 1000 / FRAME_RATE) < target:
                previous_source += 1
                expected = frames[previous_source]
                # Transparent RGB need not survive WebP encoding.
                if ImageChops.difference(actual, expected).getbbox(alpha_only=False):
                    if actual.getchannel('A').tobytes() != expected.getchannel('A').tobytes():
                        raise ValueError(f'Incorrect alpha in {path.name}, source frame {previous_source + 1}')
                    delta = ImageChops.difference(actual.convert('RGB'), expected.convert('RGB'))
                    delta.paste((0, 0, 0), mask=expected.getchannel('A').point(lambda x: 255 if x == 0 else 0))
                    if delta.getbbox():
                        raise ValueError(f'Incorrect color in {path.name}, source frame {previous_source + 1}')
            elapsed = target
        if previous_source + 1 != len(frames) or elapsed != round(len(frames) * 1000 / FRAME_RATE):
            raise ValueError(f'Incorrect duration for {path.name}')
        return movie.n_frames


def extract(source, renderer, output, scratch):
    output.mkdir(parents=True, exist_ok=True)
    files = {}
    publish = partial(publish_layer, output, files)
    animate = partial(publish_animation, output, files)
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx160m', '-XX:ActiveProcessorCount=2',
            '-jar', str(renderer), '-ignorebackground', '-onerror', 'abort']
    root = scratch / 'chapter4-root.swf'
    make_root(source, root)
    segments = []
    raw_peak = root.stat().st_size
    verified_frames = {}
    start = 1
    for stop in STOPS:
        with TemporaryDirectory(prefix=f'frame-{start}-', dir=scratch) as directory:
            raw = Path(directory)
            run([*java, '-select', f'{start}-{stop}', '-format', 'frame:png', '-export', 'frame', raw, root], check=True)
            authored = [load(raw / f'{frame}.png') for frame in range(start, stop + 1)]
            if any(frame.size != STAGE for frame in authored):
                raise ValueError('Incorrect stage dimensions')
            raw_peak = max(raw_peak, root.stat().st_size + sum(path.stat().st_size for path in raw.iterdir()))
            still = publish(f'chapter-4-stop-{stop}.png', authored[-1])
            motion = animate(f'chapter-4-play-{start}-{stop}.webp', authored, loop=1)
            verified_frames[motion['file']] = verify_animation(output / motion['file'], authored)
            segment = dict(startFrame=start, stopFrame=stop, still=still, motion=motion)
            if stop in (20, 37):
                segment['control'] = dict(type='continue', hit=[0, 0, 760, 680])
            segments.append(segment)
        start = stop + 1
    with TemporaryDirectory(prefix='controls-', dir=scratch) as directory:
        definitions = Path(directory)
        run([*java, '-selectid', f'{PULSE_ID},{CUE_ID}', '-select', f'{PULSE_ID}:1-40,{CUE_ID}:1-39',
             '-format', 'sprite:png', '-export', 'sprite', definitions / 'sprite', source], check=True)
        run([*java, '-selectid', str(GAME_ID), '-format', 'button:png', '-export', 'button',
             definitions / 'button', root], check=True)
        up_layers = {}
        for layer in ('base', 'foreground'):
            variant = definitions / f'{layer}.swf'
            make_root(source, variant, up_variant=layer)
            run([*java, '-selectid', str(GAME_ID), '-format', 'button:png', '-export', 'button',
                 definitions / layer, variant], check=True)
            up_layers[layer] = load(definitions / layer / f'DefineButton2_{GAME_ID}' / '1_up.png')
        raw_peak = max(raw_peak, root.stat().st_size + sum(path.stat().st_size for path in definitions.rglob('*') if path.is_file()))
        game = definitions / 'button' / f'DefineButton2_{GAME_ID}'
        states = [up_layers['base'], load(game / '2_over.png'), load(game / '3_down.png')]
        if any(image.size != (81, 81) for image in [*states, up_layers['foreground']]):
            raise ValueError(f'Unexpected Game button bounds {[img.size for img in [*states, up_layers["foreground"]]]}')
        original_static_up = load(game / '1_up.png')
        composed_up = Image.alpha_composite(up_layers['base'], up_layers['foreground'])
        delta = ImageChops.difference(original_static_up, composed_up)
        alpha_extrema = delta.getchannel('A').getextrema()
        masked_delta = delta.convert('RGB')
        masked_delta.paste((0, 0, 0), mask=original_static_up.getchannel('A').point(lambda x: 255 if x == 0 else 0))
        static_composite_error = max(maxima for _,maxima in (*masked_delta.getextrema(), alpha_extrema))
        if static_composite_error > 3:
            raise ValueError(f'Unexpected Game up layers alignment error {static_composite_error}')
        game_button = dict(label='啟動遊戲', shape='diamond', hit=GAME_INITIAL)
        for name, state in zip(('up','over','down'), states, strict=True):
            game_button[name] = (game_button['over'] if name == 'down' and state.tobytes() == states[1].tobytes()
                                 else publish(f'chapter-4-game-{name}.png', state))
        (pulse_dir,) = (definitions / 'sprite').glob(f'DefineSprite_{PULSE_ID}*')
        pulse = [load(pulse_dir / f'{frame}.png') for frame in range(1, 41)]
        if any(frame.size != (81, 81) for frame in pulse):
            raise ValueError('Unexpected Game pulse bounds')
        # The source pulse at depth 2 is behind art at depths 4 and 5. The UI puts
        # the live pulse layer above 'up', so only the base stays under this image.
        pulse_with_foreground = [Image.alpha_composite(frame, up_layers['foreground']) for frame in pulse]
        pulse_motion = animate('chapter-4-game-pulse.webp', pulse_with_foreground, loop=0)
        verified_frames[pulse_motion['file']] = verify_animation(output / pulse_motion['file'], pulse_with_foreground)
        game_button['pulse'] = dict(still=publish('chapter-4-game-pulse.png', pulse_with_foreground[19]), motion=pulse_motion)
        (cue_dir,) = (definitions / 'sprite').glob(f'DefineSprite_{CUE_ID}*')
        strip = Image.new('RGBA', (32, 44 * CUE_FRAMES))
        for frame in range(1, CUE_FRAMES + 1):
            cue = load(cue_dir / f'{frame}.png')
            if cue.size != (32, 44):
                raise ValueError(f'Unexpected page cue bounds at frame {frame}: {cue.size}')
            strip.paste(cue, (0, 44 * (frame - 1)))
        cue = dict(x=CUE_DRAW[0], y=CUE_DRAW[1], width=32, height=44,
                   strip=publish('chapter-4-continue-cue.png', strip))
    outer_positions = [dict(frame=f, hit=GAME_ONSCREEN, opacity=a / 256)
                       for f, a in ((49, 51), (50, 102), (51, 154), (52, 205), (53, 256))]
    manifest = dict(source=SOURCE, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256,
                    stage=STAGE, movieStage=(760, 680), frameRate=FRAME_RATE, frameCount=54,
                    segments=segments, nextButton=game_button, outerPositions=outer_positions, cue=cue, files=files)
    (output / 'chapter-4.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    report = dict(peakRawBytes=raw_peak, outputBytes=sum(file.stat().st_size for file in output.iterdir()),
                  verifiedEncodedFrames=verified_frames, sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256,
                  earlyGame=dict(frames=[1, 48], rawHit=GAME_INITIAL, clippedBoundingBox=[774.8, 570.8, 5.2, 80.4],
                                 actualFlashClicked=[779, 611], gameAfterEntryAtFrame=49),
                  pulseSource=dict(id=PULSE_ID, frames=40, buttonDepth=2, foregroundDepths=[4, 5], staticCompositeMaxError=static_composite_error), cueSource=dict(id=CUE_ID, frames=39, loopFromFrame=5))
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    movie = args.assets / SOURCE
    if sha256(movie.read_bytes()).hexdigest() != SOURCE_SHA256 or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original source or renderer hash mismatch')
    with TemporaryDirectory(prefix='unlight-tutorial-ending-') as tmp:
        extract(movie, args.ffdec, args.output, Path(tmp))
