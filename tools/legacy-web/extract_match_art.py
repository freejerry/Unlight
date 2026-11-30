#!/usr/bin/env python3
"""Extract the fixed TCN Match Hall artwork, controls and text fonts."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from PIL import Image

from extract_character_card_art import DESCRIPTION_FONT_SHA, FONT_SHA, PROJECT, REVISION, checked_source, font_subset
from extract_lobby_deck_art import DECK_CASE
from extract_lobby_library_art import button_hit, button_records
from extract_lobby_tutorial_art import BRADLEY_SHA, BRADLEY_URL
from extract_onboarding_tutorial_art import FFDEC_SHA256
from extract_quest_detail_art import Movie, authored_primitives, png_bytes, rasterize, timeline


MATCH = 'data/image/match'
PINS = {
    'lobby': (f'{MATCH}/b_lobby_base_ch.swf', '2a12d0180051fef8b4d0a7310704f2fb4733eab4c6801f6035ad173031f32a52'),
    'channel': (f'{MATCH}/lobby_channel_ch.swf', 'fadfa75d9824343c1e897ae654f0063dd6b46454a20a3b84f3145f9899a5985e'),
    'card': (f'{MATCH}/btn_channel.swf', '77f83e51bc49173992c156535982c5ed1d056ec244cc6e673b9070cafa33c500'),
}
BG_BUTTONS = {
    'quick': 'quickmatch', 'create': 'createroom', 'channelBack': 'btn_ch_back',
    'pageBack': 'btn_p_back', 'pageNext': 'btn_p_next', 'deckBack': 'back',
    'deckNext': 'next', 'chatSend': 'button_chat',
}
STATE_NAMES = {'channelBack': 'channel-back', 'pageBack': 'page-back', 'pageNext': 'page-next',
               'deckBack': 'deck-back', 'deckNext': 'deck-next', 'chatSend': 'chat-send'}
MATCH_TITLE = '對戰大廳'
CHANNEL_TEXT = '測試自由頻道隔離頻道驗收對戰大廳伺服器房間選擇離線開放登入建立快速比賽新手規則人數自由加入返回'
TEXT_SOURCES = ('app/client/src/view/MatchView.as', 'app/client/src/view/scene/match/ChannelClip.as',
                'app/client/src/view/scene/match/RoomArea.as', 'app/client/src/view/scene/match/ChatArea.as',
                'tools/legacy-server/match-channel-fixture.rb')
SHARED_DECK_CASE = ('/source-login/quest-art/quest-deck-case.png',
                    'a7131e7529496e2c92b6737bc78959afe5f6f512d9a7659b5ba8990af7aa1ac8')


def capture_capacity(source, ffdec, scratch):
    # This is the only moving-edge morph needed here. Render the five local
    # authored frames, not the root movie or any screenshot.
    java = ['java', '-Djava.awt.headless=true', '-Xms8m', '-Xmx64m', '-XX:ActiveProcessorCount=1',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    root = scratch / 'capacity'
    run([*java, '-selectid', '9', '-select', '9:1-5', '-format', 'sprite:png',
         '-export', 'sprite', root, source], check=True, stdout=DEVNULL)
    directory, = root.glob('DefineSprite_9*')
    frames = []
    for frame in range(1, 6):
        with Image.open(directory / f'{frame}.png') as image:
            frames.append(image.convert('RGBA'))
    if any(image.size != (22, 2) for image in frames):
        raise ValueError('Unexpected original channel capacity viewport')
    return frames


def extract(assets, output, swfdump, ffdec, mincho, device, scratch):
    output.mkdir(parents=True, exist_ok=True)
    movies = {name: Movie(assets, name, swfdump, pin=pin, dump_options=()) for name, pin in PINS.items()}
    files = {}

    def save(file, image, name, geometry, **evidence):
        source, digest = PINS[name]
        content = png_bytes(image)
        (output / file).write_bytes(content)
        files[file] = dict(source=source, sourceSha256=digest, sha256=sha256(content).hexdigest(), **evidence)
        return dict(file=file, **dict(zip(('x', 'y', 'width', 'height'), geometry, strict=True)))

    def capture(file, name, nodes, *, crop=None, **evidence):
        pieces, shapes = authored_primitives(movies[name], nodes, preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces, crop=crop)
        return save(file, image, name, (x, y, image.width, image.height), sourceShapes=shapes,
                    sourceBitmaps=sorted({part.bitmap_id for part in pieces if part.bitmap_id is not None}), **evidence)

    def states(key, name, node):
        movie = movies[name]
        result = dict(hit=button_hit(movie, node))
        records = {}
        for state in ('up', 'over', 'down'):
            rows = button_records(movie, node, state)
            if not rows:
                raise ValueError(f'Original {key} button has no {state} appearance')
            if state != 'up' and (previous := next((part for part, value in records.items() if value == rows), None)):
                result[state] = result[previous]
                files[result[state]['file']]['sourceStates'].append(state)
            else:
                result[state] = capture(f'{key}-{state}.png', name, [node | dict(buttonState=state)],
                                        sourceFrame=1, sourceInstance=node['name'], sourceButton=movie.original_id(node),
                                        sourceStates=[state])
            records[state] = rows
        return result

    lobby = movies['lobby']
    _, nodes = next(timeline(lobby.root))
    backgrounds = {int(node['depth']): node for node in nodes if 'name' not in node}
    if {depth: lobby.original_id(node) for depth, node in backgrounds.items()} != {2: 2, 3: 4, 4: 6}:
        raise ValueError('Unexpected original Match Hall background and dummy button layers')
    plates = dict(lobby=capture('lobby.png', 'lobby', [backgrounds[2]], sourceFrame=1, sourceDepths=[2]),
                  rooms=capture('rooms.png', 'lobby', [backgrounds[3], backgrounds[4]], sourceFrame=1,
                                sourceDepths=[3, 4]))
    selector, = next(timeline(movies['channel'].root))[1]
    plates['channel'] = capture('channel-list.png', 'channel', [selector], sourceFrame=1, sourceSprite=3)
    buttons = {key: states(STATE_NAMES.get(key, key), 'lobby', lobby.instance(name)) for key, name in BG_BUTTONS.items()}
    voltage_plan = (('deckVolume', 'deck_vol', 55), ('deckPosition', 'deck_vol_posi', 58))
    for key, name, symbol in voltage_plan:
        node = lobby.instance(name)
        if lobby.original_id(node) != symbol or len(list(timeline(lobby.symbol(node)))) != 10:
            raise ValueError(f'Unexpected original Match Hall {name} timeline')
        plates[key] = [capture(f'{name.replace("_", "-")}-{frame}.png', 'lobby', [node | dict(spriteFrame=frame)],
                               sourceSprite=symbol, sourceFrame=frame, sourceInstance=name) for frame in range(1, 11)]

    card = movies['card']
    buttons['channel'] = channel = states('channel', 'card', card.instance('channel'))
    with Image.open(output / channel['up']['file']) as painted:
        red, green, blue, alpha = painted.convert('RGBA').split()
        dimmed = Image.merge('RGBA', (*(band.point(lambda value: value * .3) for band in (red, green, blue)), alpha))
    channel['disabled'] = save('channel-disabled.png', dimmed, 'card', (0, 0, *dimmed.size), sourceButton=5,
                               sourceFrame=1, sourceColorMultiplier=[.3, .3, .3, 1])
    capacity = card.instance('capacity')
    if card.original_id(capacity) != 9 or capacity['matrix'] != 't2680,880':
        raise ValueError('Unexpected original channel capacity placement')
    channel['capacity'] = []
    rendered = capture_capacity(assets / PINS['card'][0], ffdec, scratch)
    for frame, image in enumerate(rendered, 1):
        channel['capacity'].append(save(f'capacity-{frame}.png', image, 'card', (134, 44, *image.size),
                                        sourceSprite=9, sourceFrame=frame, sourceInstance='capacity',
                                        rendererSha256=FFDEC_SHA256))

    checked_source(assets, DECK_CASE)
    tray_url, tray_digest = SHARED_DECK_CASE
    tray = PROJECT / tray_url.lstrip('/')
    with Image.open(tray) as image:
        if image.size != (329, 156) or sha256(tray.read_bytes()).hexdigest() != tray_digest:
            raise ValueError('Changed shared authored Match Hall deck case')
    plates['deckCase'] = dict(url=tray_url, x=382, y=543, width=164.5, height=78,
                             source=DECK_CASE[0], sourceSha256=DECK_CASE[1], sha256=tray_digest)

    fonts = {}
    provenance = [dict(source=path, sourceSha256=sha256((PROJECT / path).read_bytes()).hexdigest())
                  for path in TEXT_SOURCES]
    common = set(map(ord, CHANNEL_TEXT)) | set(range(32, 127))
    device_codepoints = common | set(range(0x3000, 0x3100)) | {0xff0c, 0xff0e, 0xff1a, 0xff1b}
    for key, source, fontname, digest, codepoints in (
        ('mincho', mincho, 'wt004.ttf', FONT_SHA, common),
        ('device', device, 'cwming.ttf', DESCRIPTION_FONT_SHA, device_codepoints),
    ):
        file = f'match-{key}.woff'
        content, metadata = font_subset(source, file, fontname, digest, codepoints, provenance)
        metadata['licenseFile'] = '../card-art/FONT-LICENSE.txt'
        (output / file).write_bytes(content)
        files[file] = metadata
        fonts[key] = dict(file=file, sha256=metadata['sha256'])

    if sha256((PROJECT / BRADLEY_URL.lstrip('/')).read_bytes()).hexdigest() != BRADLEY_SHA:
        raise ValueError('Changed shared authored Match Hall title font')
    fonts['bradley'] = dict(url=BRADLEY_URL, sha256=BRADLEY_SHA)
    index = dict(assetRevision=REVISION, stage=[780, 680], artStage=[760, 680], layers=plates, buttons=buttons,
                 fonts=fonts, files=files, channel=dict(columns=2, rows=7, x=15, y=55, stepX=176, stepY=55,
                                                      capacityThresholds=[.4, .7, .9, 1]),
                 labels=dict(title='MatchingLobby', titleTcn=MATCH_TITLE),
                 room=dict(first=[16, 56], stepY=42, pageSize=8, pageLabel=[151, 398, 60, 20]),
                 chat=dict(disabledOverlay=[0, 452, 367, 180], disabledOpacity=.7, input=[7, 613, 329, 16],
                           log=[7, 468, 357, 141], channel=[8, 455, 48, 14]),
                 deck=dict(origin=[432, 543], scale=.5, firstCard=[396, 553], stepX=44.5, cardScale=.25),
                 entrance=dict(durationMs=800 / 1.7, ease='ease-out-sine'))
    manifest = output / 'index.json'
    temporary = output / '.index.tmp'
    temporary.write_text(json.dumps(index, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.replace(manifest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', required=True, type=Path)
    parser.add_argument('--ffdec', required=True, type=Path)
    parser.add_argument('--mincho-font', required=True, type=Path)
    parser.add_argument('--tcn-device-font', required=True, type=Path)
    args = parser.parse_args()
    if sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Unexpected original Match Hall frame renderer')
    with TemporaryDirectory(prefix='unlight-match-art-') as work:
        extract(args.assets, args.output, args.swfdump, args.ffdec, args.mincho_font, args.tcn_device_font, Path(work))
