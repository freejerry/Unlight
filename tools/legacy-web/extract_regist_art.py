#!/usr/bin/env python3
"""Render the Traditional Chinese RegistView artwork (PreStory, RegistBG, RegistFrame, NameInput, AvatarStyleEditor,
CardSelector) from the pinned asset mirror.

python3 -B tools/legacy-web/extract_regist_art.py /tmp/unlight-legacy-build/assets source-login/regist-art \
    --ffdec /tmp/ffdec/ffdec.jar

The TCN build embeds the `_ch` movies under their unsuffixed names (tools/legacy-build/prepare-assets.py);
make_bg.swf and make_2avatar_item.swf have no localised copy. Every piece is rendered by FFDec on the full
760×680 movie stage from a copy of its movie that keeps one root placement, so each crop keeps its stage position.
Button states are rendered by turning that state's records into the up state; a sprite at a fixed frame by
replaying its display list into one frame.
"""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from struct import pack, unpack_from
from subprocess import run
from tempfile import TemporaryDirectory

from PIL import Image

from extract_battle_card_art import FFDEC_SHA256
from extract_lobby_deck_combine_art import export_swf
from extract_quest_detail_art import nested_tags
from extract_quest_hit_art import swf_tag
from source_stage_art import tags

STAGE = (760, 680)
FRAME_RATE = 24
SOURCES = {
    'prestory': ('data/image/regist/prestory_ch.swf', 'b543be147b194c5e572c9c58e2494bfe3e23f4cc591b8d2f9c55168c5c2504b2'),
    'bg': ('data/image/regist/make_bg.swf', '82fc4b98f75214e32544ce170f1af182c44ccae24e5abd40716f3551f5493ca8'),
    'frame': ('data/image/regist/make_frame_ch.swf', '514aff26d2ac15d2d9ee2cf605616081b62eb9b3ae5259f5f2c08f79ffe522c5'),
    'name': ('data/image/regist/make_1name_ch.swf', '09f25ebfe092f2dd9a99492ebe850af5834226edcfbaeb96127d903fe7422ccc'),
    'avatar': ('data/image/regist/make_2avatar_ch.swf', None),
    'parts': ('data/image/regist/make_2avatar_item.swf', None),
    'card': ('data/image/regist/make_3card_ch.swf', None),
    'chara': ('data/image/regist/make_3chara_ch.swf', '6877ac1e5205c64bafc6eafe7f58d42399bec3c9fe55603b65caee6412d5aee0'),
}
PRESTORY_FRAMES = 496
STATE_BITS = {'up': 1, 'over': 2, 'down': 4, 'hit': 8}


class Bits:
    def __init__(self, data, offset):
        self.data, self.bit = data, offset * 8

    def ub(self, count):
        value = 0
        for _ in range(count):
            value = value * 2 + ((self.data[self.bit // 8] >> (7 - self.bit % 8)) & 1)
            self.bit += 1
        return value

    def offset(self):
        return (self.bit + 7) // 8


def skip_matrix(data, offset):
    reader = Bits(data, offset)
    for flagged in (True, True, False):
        if not flagged or reader.ub(1):
            count = reader.ub(5)
            reader.ub(count * 2)
    return reader.offset()


def skip_cxform_alpha(data, offset):
    reader = Bits(data, offset)
    add, mult = reader.ub(1), reader.ub(1)
    count = reader.ub(4)
    reader.ub(count * 4 * (add + mult))
    return reader.offset()


FILTER_SIZES = {0: 23, 1: 9, 2: 15, 3: 27, 6: 80}


def skip_filters(data, offset):
    for _ in range(data[offset]):
        kind = data[offset + 1]
        offset += 1
        if kind in FILTER_SIZES:
            offset += FILTER_SIZES[kind]
        elif kind in (4, 7):
            offset += 1 + data[offset] * 5 + 19
        else:
            raise ValueError(f'Unexpected filter {kind} in an original button')
    return offset + 1


def button_with_state(data, state):
    """DefineButton2 whose `state` records become its up records (and nothing else is drawn as up)."""
    data = bytearray(data)
    offset = 5
    wanted = STATE_BITS[state]
    while data[offset]:
        flags = data[offset]
        # A record keeps one state bit: a zero flags byte would end the record list.
        data[offset] = (flags & 0xF0) | (1 if flags & wanted else 4)
        end = skip_cxform_alpha(data, skip_matrix(data, offset + 5))
        if flags & 16:
            end = skip_filters(data, end)
        if flags & 32:
            end += 1
        offset = end
    return bytes(data)


def sprite_at(data, frame):
    """A one-frame copy of DefineSprite `data` showing its display list at `frame`."""
    sprite_id, count = unpack_from('<HH', data)
    if not 1 <= frame <= count:
        raise ValueError(f'Sprite {sprite_id} has no frame {frame}')
    body = bytearray(pack('<HH', sprite_id, 1))
    shown = 0
    for kind, tag in nested_tags(data):
        if kind == 1:
            shown += 1
            if shown == frame:
                break
        elif kind in (4, 5, 26, 28, 70):
            body.extend(swf_tag(kind, tag))
    return bytes(body) + swf_tag(1) + swf_tag(0)


def sprite_label_frame(data, label):
    """The 1-based frame of DefineSprite `data` that carries FrameLabel `label`."""
    shown = 1
    for kind, tag in nested_tags(data):
        if kind == 1:
            shown += 1
        elif kind == 43 and tag.split(b'\0', 1)[0].decode() == label:
            return shown
    raise ValueError(f'Sprite {unpack_from("<H", data)[0]} has no label {label}')


def placement_depth(kind, data):
    if kind == 26:
        return unpack_from('<H', data, 1)[0]
    if kind == 70:
        return unpack_from('<H', data, 2)[0]
    if kind == 28:
        return unpack_from('<H', data)[0]
    return None


def placement_origin(kind, data):
    """The placement matrix translation in pixels, or None when the tag has no matrix."""
    flags = data[0]
    if kind not in (26, 70) or not flags & 4:
        return None
    offset = 3 if kind == 26 else 4
    if kind == 70 and data[1] & 8:
        offset = data.index(0, offset) + 1
    if flags & 2:
        offset += 2
    reader = Bits(data, offset)
    for _ in range(2):
        if reader.ub(1):
            count = reader.ub(5)
            reader.ub(count * 2)
    count = reader.ub(5)

    def signed(value):
        return value - (1 << count) if count and value >= 1 << (count - 1) else value

    x, y = signed(reader.ub(count)), signed(reader.ub(count))
    return [x / 20, y / 20]


def placement_name(kind, data):
    flags = data[0]
    if kind not in (26, 70) or not flags & 32:
        return None
    offset = 3 if kind == 26 else 4
    if kind == 70 and data[1] & 8:  # HasClassName
        offset = data.index(0, offset) + 1
    if flags & 2:
        offset += 2
    if flags & 4:
        offset = skip_matrix(data, offset)
    if flags & 8:
        offset = skip_cxform_alpha(data, offset)
    if flags & 16:
        offset += 2
    return data[offset:data.index(0, offset)].decode()


class Movie:
    def __init__(self, assets, key, ffdec, scratch):
        relative, digest = SOURCES[key]
        self.path = assets / relative
        self.digest = sha256(self.path.read_bytes()).hexdigest()
        if digest and self.digest != digest:
            raise ValueError(f'Unexpected original {relative}')
        self.relative, self.ffdec, self.scratch, self.key = relative, ffdec, scratch, key
        self.records = list(tags(self.path))
        self.renders = 0

    def root_placements(self, frame=1):
        shown, found = 1, {}
        for kind, data in self.records:
            if kind == 1:
                shown += 1
                if shown > frame:
                    break
            depth = placement_depth(kind, data)
            if depth is None:
                continue
            if kind == 28:
                found.pop(depth, None)
            elif data[0] & 2 and not data[0] & 1:
                found[depth] = {'name': placement_name(kind, data), 'origin': placement_origin(kind, data),
                                'id': unpack_from('<H', data, 3 if kind == 26 else 4)[0]}
            elif depth in found and placement_name(kind, data):
                found[depth]['name'] = placement_name(kind, data)
        return found

    def definition(self, sprite_id):
        (data,) = [data for kind, data in self.records if kind == 39 and unpack_from('<H', data)[0] == sprite_id]
        return data

    def depth_named(self, name):
        (depth,) = [depth for depth, placed in self.root_placements().items() if placed['name'] == name]
        return depth

    def render(self, depths=None, *, frames=1, first=1, button_states=None, sprite_frames=None, exclude=(), keep=None):
        """Full-stage RGBA frames `first`..`frames` of the root, keeping only `depths` (all when None).

        With `keep`, the frames are exported there once and read back from there on later runs."""
        if keep and (keep / f'{frames}.png').exists():
            return [self.load(keep / f'{frame}.png') for frame in range(first, frames + 1)]
        button_states, sprite_frames = button_states or {}, sprite_frames or {}
        records, shown = [], 0
        for kind, data in self.records:
            depth = placement_depth(kind, data)
            if depth is not None and ((depths is not None and depth not in depths) or depth in exclude):
                if kind == 1:
                    shown += 1
                continue
            if kind == 34 and unpack_from('<H', data)[0] in button_states:
                data = button_with_state(data, button_states[unpack_from('<H', data)[0]])
            if kind == 39 and unpack_from('<H', data)[0] in sprite_frames:
                data = sprite_at(data, sprite_frames[unpack_from('<H', data)[0]])
            if kind in (69, 82, 76, 86):  # FileAttributes is kept by export_swf's header; scripts are not drawn
                if kind == 69:
                    records.append((kind, data))
                continue
            records.append((kind, data))
            if kind == 1:
                shown += 1
                if shown == frames:
                    break
        self.renders += 1
        movie = self.scratch / f'{self.key}-{self.renders}.swf'
        movie.write_bytes(export_swf(self.path, (0, STAGE[0], 0, STAGE[1]), records, frames))
        target = keep or self.scratch / f'{self.key}-{self.renders}'
        run(['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx768m', '-XX:ActiveProcessorCount=2', '-jar', self.ffdec,
             '-ignorebackground', '-onerror', 'abort', '-select', f'{first}-{frames}', '-format', 'frame:png',
             '-export', 'frame', target, movie], check=True, capture_output=True)
        return [self.load(target / f'{frame}.png') for frame in range(first, frames + 1)]

    def load(self, path):
        with Image.open(path) as image:
            image = image.convert('RGBA')
        if image.size != STAGE:
            raise ValueError(f'Unexpected stage size from {self.relative}')
        return image


class Output:
    def __init__(self, path):
        self.path = path
        self.files = {}
        path.mkdir(parents=True, exist_ok=True)

    def save(self, file, image, **options):
        target = self.path / file
        if file.endswith('.webp'):
            image.save(target, method=4, **options)
        else:
            image.save(target, optimize=True, compress_level=9)
        self.files[file] = sha256(target.read_bytes()).hexdigest()

    def layer(self, file, image, box=None):
        box = box or image.getbbox()
        if box is None:
            raise ValueError(f'{file} renders empty')
        crop = image.crop(box)
        self.save(file, crop)
        return {'file': file, 'x': box[0], 'y': box[1], 'width': box[2] - box[0], 'height': box[3] - box[1]}


def union(*images):
    boxes = [image.getbbox() for image in images if image.getbbox()]
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def button(output, movie, name, prefix):
    depth = movie.depth_named(name)
    button_id = movie.root_placements()[depth]['id']
    rendered = {state: movie.render({depth}, button_states={button_id: state})[0] for state in ('up', 'over', 'down', 'hit')}
    box = union(*rendered.values())
    states = {}
    for state in ('up', 'over', 'down'):
        image = rendered[state]
        same = next((other for other in states if rendered[other].tobytes() == image.tobytes()), None)
        states[state] = states[same] if same else output.layer(f'{prefix}-{state}.png', image, box) if image.getbbox() else None
    hit = rendered['hit'].getbbox()
    return {'states': states, 'hit': [hit[0], hit[1], hit[2] - hit[0], hit[3] - hit[1]],
            'origin': movie.root_placements()[depth]['origin'], 'sourceButton': button_id,
            'sourceInstance': name}


def extract(assets, output_path, ffdec, cache=None):
    output = Output(output_path)
    manifest = {'stage': STAGE, 'frameRate': FRAME_RATE, 'sources': {}}
    with TemporaryDirectory(prefix='unlight-regist-art-') as directory:
        scratch = Path(directory)
        movies = {key: Movie(assets, key, ffdec, scratch) for key in SOURCES}
        for key, movie in movies.items():
            manifest['sources'][key] = {'source': movie.relative, 'sourceSha256': movie.digest}

        # PreStory: FramePlayThread steps the root through all 496 frames. btn_skip and the invisible `clic`
        # buttons are live controls above it.
        prestory = movies['prestory']
        skip = prestory.depth_named('btn_skip')
        clic_depths = {depth for frame in (59, 170, 310) for depth, placed in prestory.root_placements(frame).items()
                       if placed['name'] == 'clic'}
        frames = prestory.render(frames=PRESTORY_FRAMES, exclude={skip, *clic_depths}, keep=cache)
        chunks, size = [], 62
        for start in range(0, PRESTORY_FRAMES, size):
            part = frames[start:start + size]
            ticks = [round((start + index) * 1000 / FRAME_RATE) for index in range(len(part) + 1)]
            file = f'prestory-{start + 1}-{start + len(part)}.webp'
            output.save(file, part[0].convert('RGB'), save_all=True, append_images=[f.convert('RGB') for f in part[1:]],
                        duration=[b - a for a, b in zip(ticks, ticks[1:])], loop=1,
                        # Lossless frames come to 40 MB. A key frame every fourth frame keeps the mean channel error
                        # of every frame under 1/255 at about a tenth of that.
                        quality=92, kmin=3, kmax=4)
            chunks.append({'file': file, 'firstFrame': start + 1, 'lastFrame': start + len(part)})
        output.save('prestory-last.png', frames[-1].convert('RGB'))
        manifest['prestory'] = {
            'frames': PRESTORY_FRAMES, 'chunks': chunks, 'last': 'prestory-last.png',
            'skip': button(output, prestory, 'btn_skip', 'prestory-skip'),
        }

        manifest['bg'] = output.layer('bg.png', movies['bg'].render()[0].convert('RGB').convert('RGBA'), (0, 0, *STAGE))

        frame = movies['frame']
        placed = frame.root_placements()
        named = {placed_['name'] for placed_ in placed.values() if placed_['name']}
        base_depths = {depth for depth, placed_ in placed.items() if not placed_['name']}
        marks = {}
        for name in ('phase_a', 'phase_b', 'phase_c'):
            depth = frame.depth_named(name)
            sprite = placed[depth]['id']
            # RegistFrame.setNamePhase and friends go to the mark sprites' "en" and "dis" labels.
            definition = frame.definition(sprite)
            marks[name] = {label: output.layer(f'frame-{name}-{label}.png', frame.render(
                {depth}, sprite_frames={sprite: sprite_label_frame(definition, label)})[0]) for label in ('en', 'dis')}
        manifest['frame'] = {
            'base': output.layer('frame-base.png', frame.render(base_depths)[0]),
            'marks': marks,
            'prev': button(output, frame, 'prev', 'frame-prev'),
            'next': button(output, frame, 'next', 'frame-next'),
            'ok': button(output, frame, 'ok', 'frame-ok'),
        }
        if named != {'phase_a', 'phase_b', 'phase_c', 'prev', 'next', 'ok'}:
            raise ValueError(f'Unexpected RegistFrame instances {named}')

        manifest['name'] = output.layer('name.png', movies['name'].render()[0])
        manifest['avatar'] = output.layer('avatar.png', movies['avatar'].render()[0])

        parts = movies['parts']
        manifest['parts'] = {
            'categories': [button(output, parts, f'category_{letter}', f'parts-category-{letter}') for letter in 'abcd'],
            'items': [button(output, parts, f'list_{letter}', f'parts-list-{letter}') for letter in 'abcdefghi'],
        }

        card = movies['card']
        placed = card.root_placements()
        manifest['card'] = {
            'base': output.layer('card-base.png', card.render({d for d, p in placed.items() if not p['name']})[0]),
            'buttons': [button(output, card, f'card_{letter}', f'card-{letter}') for letter in 'abcde'],
        }

        chara = movies['chara']
        placed = chara.root_placements()
        portraits = []
        for letter in 'abcde':
            depth = chara.depth_named(f'chara_{letter}')
            # Each clip plays 13 frames to its stop() while hidden, so a shown clip is on frame 13.
            image = chara.render({depth}, sprite_frames={placed[depth]['id']: 13})[0]
            portraits.append(output.layer(f'chara-{letter}.png', image))
        manifest['chara'] = portraits
    manifest['files'] = output.files
    manifest['rendererSha256'] = FFDEC_SHA256
    (output_path / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path, help='Asset mirror containing data/image/regist')
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    parser.add_argument('--prestory-cache', type=Path, help='Keep the 496 rendered PreStory frames here between runs')
    args = parser.parse_args()
    if sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Unexpected FFDec build')
    extract(args.assets, args.output, args.ffdec, args.prestory_cache)


if __name__ == '__main__':
    main()
