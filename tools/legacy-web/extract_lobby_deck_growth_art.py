#!/usr/bin/env python3
"""Export the original TCN Deck RequirementsView controls and presentation."""

import argparse
from dataclasses import replace
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from struct import pack, unpack_from
from subprocess import check_output
from tempfile import TemporaryDirectory
from zlib import crc32

from PIL import Image

from extract_battle_card_art import FFDEC_SHA256
from extract_character_card_art import REVISION
from extract_lobby_deck_art import SOURCE as DECK_SOURCE
from extract_lobby_library_art import button_hit, button_records
from extract_quest_detail_art import Movie, authored_primitives, placed_primitives, png_bytes, rasterize, timeline


PINS = {
    'background': ('compo_bg_ch', 'a007f00ddd491d9e1562374e989a2cb6676d2ac80f7eb9606428829ffa6b9ecf'),
    'detail': ('compo_detail_ch', '7ad09466bf6e4875c4049687e5ed2265ae2344d9552279295f6569ab243903b8'),
    'numbers': ('compo_num', '7ed0e709855139962b6f0b1ce94ded92abf6e98c439cf4b35699a70389c63ca1'),
    'result': ('compo_lvupbase_ch', '5d46e27bf713cdb3809cd2bb6d8f19d4b97c9219560b3bb45c294cfbf01fdf2a'),
    'target': ('compo_cardbase', 'b0f9ca0deb189148ffa33f81f01a0955103d3d2db7016c751eab42e2e1370b7f'),
    'focus': ('compo_cardbase_on', 'ce00e44c631a2ef04de28a5494cd994f67cc7bde14bb41c79156d885f9a119ab'),
    'chain': ('compo_chain', 'c464cb8e603f8b4f16640cc2b9d09dd286054f167eb8a5f19613221bf9025a65'),
}


def deck_arrow_gradient(pieces):
    """Embed the source linear gradient as endpoints to avoid rasterizer clipping."""
    shadow, arrow = pieces
    matrix = re.search(
        r'x1="-16384" y1="0" x2="16384" y2="0" gradientTransform="matrix\(([^)]+)\)"',
        arrow.markup,
    )
    if matrix is None:
        raise ValueError('Unexpected original Deck Growth arrow gradient')
    a, b, c, d, x, y = map(float, matrix[1].split())
    # Project the local gradient axis through the inverse SWF transform.
    half = 16384 * (a * d - b * c) / (d * d + c * c)
    dx, dy = d * half, -c * half
    endpoints = f'x1="{x - dx}" y1="{y - dy}" x2="{x + dx}" y2="{y + dy}"'
    markup = arrow.markup[:matrix.start()] + endpoints + arrow.markup[matrix.end():]
    return [shadow, replace(arrow, markup=markup)]


def apng_loop(frames, fps):
    stream = BytesIO()
    frames[0].save(stream, format='PNG', save_all=True, append_images=frames[1:],
                   loop=0, duration=1000 / fps, disposal=0, blend=0, optimize=True)
    original = stream.getvalue()
    result = bytearray(original[:8])
    cursor = 8
    frame_count = 0
    while cursor < len(original):
        size, = unpack_from('>I', original, cursor)
        next_chunk = cursor + size + 12
        kind = original[cursor + 4:cursor + 8]
        if kind == b'fcTL':
            # Pillow uses millisecond precision. APNG supports an exact 1/fps interval.
            control = original[cursor + 8:cursor + 8 + size]
            control = control[:20] + pack('>HH', 1, fps) + control[24:]
            result.extend(pack('>I', size) + kind + control + pack('>I', crc32(kind + control)))
            frame_count += 1
        else:
            result.extend(original[cursor:next_chunk])
        cursor = next_chunk
    if frame_count != len(frames):
        raise ValueError('The APNG encoder altered the original focus loop length')
    with Image.open(BytesIO(result)) as animation:
        if animation.n_frames != len(frames) or animation.info.get('loop') != 0:
            raise ValueError('Invalid original focus loop')
        for index, frame in enumerate(frames):
            animation.seek(index)
            if animation.tobytes() != frame.tobytes():
                raise ValueError(f'APNG changed original focus frame {index + 1}')
    return bytes(result)


def extract(assets, output, swfdump, ffdec):
    if sha256(ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Expected ffdec.jar from the JPEXS 26.6.0 release')
    output.mkdir(parents=True, exist_ok=True)
    movies = {key: Movie(assets, name, swfdump, pin=(f'data/image/compo/{name}.swf', digest), dump_options=())
              for key, (name, digest) in PINS.items()}
    deck = Movie(assets, 'edit_deck_base_cost_ch', swfdump, pin=DECK_SOURCE, dump_options=())
    files = {}

    def publish(name, movie, image, x, y, *, encoded=None, **selectors):
        file = f'{name}.png'
        data = png_bytes(image) if encoded is None else encoded
        (output / file).write_bytes(data)
        files[file] = {'source': movie.path.as_posix(), 'sourceSha256': movie.digest,
                       **selectors, 'sha256': sha256(data).hexdigest()}
        return {'file': file, 'x': round(x, 4), 'y': round(y, 4), 'width': image.width, 'height': image.height}

    def render(name, movie, nodes, *, dx=0, dy=0, **selectors):
        pieces, shapes = authored_primitives(movie, nodes, preserve_stroke_alpha=True)
        if selectors.get('sourceInstance') == 'arrow':
            pieces = deck_arrow_gradient(pieces)
        image, x, y = rasterize(pieces)
        return publish(name, movie, image, x + dx, y + dy, sourceShapes=shapes,
                       sourceBitmaps=sorted({p.bitmap_id for p in pieces if p.bitmap_id is not None}), **selectors)

    def button(name, movie, node):
        files_by_state = {}
        skins = {}
        for state in ('up', 'over', 'down'):
            records = button_records(movie, node, state)
            if not records:
                raise ValueError(f'Missing authored Deck growth button state {state} for {name}')
            previous = next((key for key, layers in files_by_state.items() if layers == records), None)
            if previous:
                skins[state] = skins[previous]
                files[skins[state]['file']]['sourceStates'].append(state)
            else:
                skins[state] = render(f'{name}-{state}', movie, [node | {'buttonState': state}],
                                      sourceInstance=node.get('name'), sourceButton=movie.original_id(node),
                                      sourceFrame=1, sourceStates=[state])
                files_by_state[state] = records
        return dict(skins, hit=button_hit(movie, node))

    board = movies['background']
    _, board_scene = next(timeline(board.root))
    layers = {'background': render('requirements', board, [node for node in board_scene if node['depth'] in ('1', '4')],
                                   sourceFrame=1, sourceDepths=[1, 4])}
    detail = movies['detail']
    _, detail_nodes = detail.frame(detail.instance('compo_detail'), 2)
    layers['detail'] = render('material-detail', detail, detail_nodes, dy=304,
                              sourceInstance='compo_detail', sourceFrame=2)
    numbers = movies['numbers']
    layers['numbers'] = render('material-counts', numbers, next(timeline(numbers.root))[1], dy=304, sourceFrame=1)
    result = movies['result']
    layers['result'] = render('level-up', result, [node for node in next(timeline(result.root))[1] if node['depth'] == '1'],
                              sourceFrame=1, sourceDepth=1)
    buttons = {'entry': button('entry', deck, deck.instance('compo')),
               'target': button('target', movies['target'], movies['target'].instance(None)),
               'ok': button('ok', result, result.instance('btn_ok'))}
    for name, instance in [('upgrade', 'btn_unlock'), ('increase', 'btn_up'), ('decrease', 'btn_dn')]:
        buttons[name] = button(name, board, board.instance(instance))
    arrow = board.instance('arrow')
    arrows = {count: render(f'arrow-{count}', board, board.frame(arrow, count)[1],
                            sourceInstance='arrow', sourceFrame=count) for count in range(1, 6)}

    chain = movies['chain']
    chain_a = chain.instance('chain_a')
    if chain_a['matrix'] != 't3,0':
        raise ValueError('Original Deck chain registration changed')
    chain_scene = next(timeline(chain.root))[1]
    chain_stacks = {}
    for count in range(2, 6):
        names = [f'chain_{suffix}' for suffix in 'abcde'[:count]]
        placed = [node for node in chain_scene if node.get('name') in names]
        if len(placed) != count or any(chain.original_id(node) != chain.original_id(chain_a) for node in placed):
            raise ValueError('Original Deck chain stacks changed')
        chain_stacks[count] = (names, placed)
    # The common Lv1→Lv2 result has one material kind. Its unlock plays only chain_a.
    chain_frames = []
    stacked_open = {4: [], 5: []}
    for number, (label, nodes) in enumerate(timeline(chain.symbol(chain_a)), 1):
        if (number == 1 and label != 'lock') or (number == 2 and label != 'open'):
            raise ValueError('Original Deck chain labels changed')
        placed = [node.copy() for node in nodes]
        # The key sprite is introduced when entering the open label, then plays concurrently.
        for node in placed:
            if chain.original_id(node) == 8:
                node['spriteFrame'] = number - 1
        chain_frames.append(render(f'chain-{number:02d}', chain, placed, dx=.15, sourceInstance='chain_a',
                                   sourceFrame=number) if placed else None)
        if number == 1:
            continue
        pieces, shapes = authored_primitives(chain, placed, preserve_stroke_alpha=True)
        for count, frames in stacked_open.items():
            if not pieces:
                frames.append(None)
                continue
            names, stack = chain_stacks[count]
            # These prefixes of original clips run concurrently. Composite in the authored root depth order.
            composite = [piece for layer in stack for piece in placed_primitives(pieces, layer['matrix'])]
            image, x, y = rasterize(composite)
            frames.append(publish(f'chain-open-{count}-{number:02d}', chain, image, x, y, sourceInstances=names,
                                  sourceDepths=[int(layer['depth']) for layer in stack], sourceFrame=number,
                                  sourceState='open', sourceShapes=shapes,
                                  sourceBitmaps=sorted({p.bitmap_id for p in pieces if p.bitmap_id is not None})))
    locked = {1: chain_frames[0]}
    for count, (names, placed) in chain_stacks.items():
        locked[count] = render(f'chain-locked-{count}', chain, placed,
                               sourceInstances=names, sourceFrame=1, sourceState='lock')
    effects = {'chain': {'locked': locked[1], 'lockedByCount': locked,
                         'open': chain_frames[1:], 'openByCount': stacked_open, 'framesPerSecond': 24}}

    focus = movies['focus']
    focus_frames = []
    with TemporaryDirectory() as scratch:
        check_output(['java', '-Xms8m', '-Xmx96m', '-XX:ActiveProcessorCount=2', '-jar', ffdec,
                      '-selectid', '7', '-format', 'sprite:png', '-export', 'sprite', scratch, focus.source])
        paths = {int(path.stem): path for path in Path(scratch).rglob('*.png')}
        if paths.keys() != set(range(1, 81)):
            raise ValueError('Original focus frame export differs')
        # The embedded frame-80 script synchronously redirects to frame 1.
        for number in range(1, 80):
            with Image.open(paths[number]) as source:
                image = source.convert('RGBA')
            if image.size != (183, 257):
                raise ValueError('Original focus bounds changed')
            focus_frames.append(image)
    # The sprite has union bounds (-4,-4)–(179,253) and root placement x=.05.
    layers['targetFocus'] = publish('target-focus', focus, focus_frames[0], -3.95, -4,
                                    encoded=apng_loop(focus_frames, 24), sourceSprite=7,
                                    sourceFrames=list(range(1, 80)), loopRedirect={'frame': 80, 'target': 1},
                                    framesPerSecond=24, renderer='JPEXS FFDec 26.6.0',
                                    rendererSha256=FFDEC_SHA256)
    manifest = {'assetRevision': REVISION, 'assetRepository': 'https://github.com/ni-light/Unlight-Images',
                'assetLicense': 'CC-BY-ND-4.0', 'stage': [760, 680],
                'layers': layers, 'arrows': arrows, 'buttons': buttons, 'effects': effects, 'files': files}
    (output / 'index.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', type=Path, required=True)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    extract(args.assets, args.output, args.swfdump, args.ffdec)
