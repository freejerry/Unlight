#!/usr/bin/env python3
"""Extract the fixed TCN Match Hall artwork, controls and text fonts."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from fontTools.ttLib import TTFont
from PIL import Image

from extract_character_card_art import DESCRIPTION_FONT_SHA, FONT_REVISION, FONT_SHA, PROJECT, REVISION, checked_source, font_subset
from extract_lobby_deck_art import DECK_CASE
from extract_lobby_library_art import button_hit, button_records
from extract_lobby_tutorial_art import BRADLEY_SHA, BRADLEY_URL
from extract_onboarding_tutorial_art import FFDEC_SHA256
from extract_quest_detail_art import Movie, authored_primitives, png_bytes, rasterize, timeline


MATCH = 'data/image/match'
MATCH_SCROLL_ART = {
    'scl_chat_bar0.png': 'f66ef6cf2cde56a7c1fb27febde40675b512aa65e8bfb4605b492f7a4a9b5f17',
    'scl_chat_bar1.png': 'f087cdfb9c2ff86723d0f4a4f04eca5931c16518f4879ff0996ef732802c1df0',
    'scl_chat_dn0.png': 'b69fc87f7fa0f043580c82d87a8aa94ae06900bb76c61113d1c81ec5f09859d2',
    'scl_chat_dn1.png': 'b059dab480f5e77cac12c9b3d2d19a4bd1b6f171f3c4e3e9a8c48dc6907ac8f3',
    'scl_chat_guide.png': '37a33f1a2f3d3cae907693ddbc2e6a91a1be2059d16609b133a33826ce091807',
    'scl_chat_up0.png': '1bad899da1f50bc1b43b07a219935daef9880d0d608ddc8e1b6fcf9bd01e0f6c',
    'scl_chat_up1.png': '712f52f230dd6fd2b4b3355d8f06545cfd4b13555d922f12248f589568bb7fb8',
}
PINS = {
    'lobby': (f'{MATCH}/b_lobby_base_ch.swf', '2a12d0180051fef8b4d0a7310704f2fb4733eab4c6801f6035ad173031f32a52'),
    'channel': (f'{MATCH}/lobby_channel_ch.swf', 'fadfa75d9824343c1e897ae654f0063dd6b46454a20a3b84f3145f9899a5985e'),
    'card': (f'{MATCH}/btn_channel.swf', '77f83e51bc49173992c156535982c5ed1d056ec244cc6e673b9070cafa33c500'),
    'heart': (f'{MATCH}/hart.swf', '97e9d2e9192fe5abeeb65d17d252bb49e302f22ec22c1bc406a34661dc7ef7e1'),
    'roomRow': (f'{MATCH}/lobby_list_base.swf', 'd86f1b02d0ad3fadf809c528f1334f6207295bdc6a39d724f34cb863e5658e4a'),
    'roomJoin': (f'{MATCH}/roomin_ch.swf', 'aa4cef8a9d298cb3cf4b9235f0e7bd6db7d9c602af8966ff749914acb6a455c6'),
    'roomWatch': (f'{MATCH}/watch_btl_ch.swf', '9639d48f0b460c2b1230df044d3a2f914b2325634c081eea5ad05d0905fef420'),
    'roomFriend': ('data/image/friend/lobby_list_friend.swf', '74329f8ca07edead64bbcbdd3dfd0576d5a77eb63dfd615f69f7e1980149ba96'),
    'roomFrame': (f'{MATCH}/b_lobby_list_detail.swf', 'c7a55601349c2c3c2976fbe9537042209a34b49d6619e5ceca0daa8462262d29'),
    'roomStage': (f'{MATCH}/b_lobby_list_detail_stage00.swf', '4bda3fed27561421f67bafca2546486996c88d23589708071b55bdb8df7e0c2d'),
    'gameOpeningDown': ('data/image/game/opening/op_down.swf', 'bd53b99f51594d8198d31ab5239b19801367161540603242dce6365bfc7d5dd1'),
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
ROOM_CREATE = 'app/client/src/view/image/match/RoomCreatePanel.as'
ROOM_WAIT = 'app/client/src/view/MatchWaitingView.as'
ROOM_WAIT_PANEL = 'app/client/src/view/utils/WaitingPanel.as'
WATCH_CONFIRM = 'app/client/src/view/image/match/WatchConfirmPanel.as'
WATCH_WAIT = 'app/client/src/view/WatchWaitingView.as'
ROOM_DETAIL = 'app/client/src/view/scene/match/DataArea.as'
PANEL_STYLE = 'app/client/data/css/UL.css.cn'
PANEL_SKIN = ('data/image/panel_gene.png', '81038be00fa27a1143ac651a789d0a665d51a7be326f322685c7f6cddb85ee3b')
TEXT_SOURCES = ('app/client/src/view/MatchView.as', 'app/client/src/view/scene/match/ChannelClip.as',
                'app/client/src/view/scene/match/RoomArea.as', 'app/client/src/view/scene/match/ChatArea.as',
                'tools/legacy-server/match-channel-fixture.rb', ROOM_CREATE, ROOM_WAIT, ROOM_WAIT_PANEL,
                ROOM_DETAIL, PANEL_STYLE, WATCH_CONFIRM, WATCH_WAIT)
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


def localized_constants(path):
    source = (PROJECT / path).read_text(encoding='utf-8-sig')
    return dict(re.findall(r'CONFIG::LOCALE_TCN\s+private static const\s+(\w+)\s*:\s*String\s*=\s*"([^"\n]*)";', source))


def occupied_room_art(assets, movies, capture):
    checked_source(assets, PANEL_SKIN)
    panel = dict(url='/source-login/assets/panel_gene.png', source=PANEL_SKIN[0], sha256=PANEL_SKIN[1],
                 guides=dict(left=42, right=78, top=60, bottom=64), styleSource=PANEL_STYLE,
                 styleSha256=sha256((PROJECT / PANEL_STYLE).read_bytes()).hexdigest(), contentOffset=[0, 0])
    original = localized_constants(ROOM_CREATE)
    # The pinned runtime's absolute Panel layout uses the authored child
    # coordinates directly. Flex measures the ComboBoxes from their content.
    create = dict(panel=panel | dict(box=[230, 200, 320, 225]),
                  labels=dict(title=original['_TRANS_MAKEROOM']),
                  fields=dict(name=dict(box=[120, 50, 150, 20], label=original['_TRANS_ROOMNAME'], labelAt=[30, 50],
                                        initialValue=original['_TRANS_GREET'], maxLength=32),
                              stage=dict(box=[120, 88, 120, 22], label=original['_TRANS_DUELSTAGE'], labelAt=[30, 90],
                                         dropdown=dict(rows=5, rowHeight=20, anchorY=21)),
                              rule=dict(box=[120, 128, 66, 22], label=original['_TRANS_DUELRULE'], labelAt=[30, 130],
                                        dropdown=dict(rows=2, rowHeight=20, anchorY=21))),
                  stages=[original[f'_TRANS_MAP{number}'] for number in range(1, 11)],
                  rules=[dict(label='1vs1', ap=2), dict(label='3vs3', ap=5)],
                  buttons=dict(ok=dict(label='ok', box=[60, 180, 80, 20]),
                               cancel=dict(label='cancel', box=[160, 180, 80, 20])),
                  heartLabel=[235, 131, 30, 20])
    heart, = next(timeline(movies['heart'].root))[1]
    source_heart = capture('room-create-heart.png', 'heart', [heart], sourceFrame=1, sourceDepths=[1])
    if (source_heart['width'], source_heart['height']) != (16, 15):
        raise ValueError('Unexpected original Match Hall heart dimensions')
    create['heart'] = source_heart | dict(x=220 + source_heart['x'], y=133 + source_heart['y'])
    waiting = dict(panel=panel | dict(box=[270, 280, 250, 105]), title='Waiting...',
                   text=localized_constants(ROOM_WAIT)['_TRANS_MSG'], textBox=[44, 45, 200, 50],
                   cancel=dict(label='Cancel', box=[90, 68, 60, 23]),
                   animation=dict(delayMs=100, durationMs=500, ease='ease-out-sine'))

    row_movie = movies['roomRow']
    row_frames = list(timeline(row_movie.root))
    row = {}
    for key, file, frame, label, symbol in (
        ('base', 'room-row.png', 1, 'ch_a', 4),
        ('full', 'room-row-full.png', 4, 'ch_full', 16),
    ):
        frame_label, items = row_frames[frame - 1]
        node, = [item for item in items if item['depth'] == '3']
        if frame_label != label or row_movie.original_id(node) != symbol:
            raise ValueError(f'Unexpected original Match Hall {label} room frame')
        row[key] = capture(file, 'roomRow', [node], sourceFrame=frame, sourceDepths=[3],
                           **({'sourceLabel': label} if key == 'full' else {}))
    row['highlight'] = capture('room-row-selected.png', 'roomRow', [row_movie.instance('list_en')],
                               sourceFrame=1, sourceDepths=[1], sourceInstance='list_en')
    row['ruleBadges'] = [capture(f'room-row-{rule}.png', 'roomRow', [row_movie.instance(rule)],
                                 sourceFrame=1, sourceInstance=rule) for rule in ('vs1', 'vs3')]
    friend, = next(timeline(movies['roomFriend'].root))[1]
    row['friendMark'] = capture('room-row-friend.png', 'roomFriend', [friend], sourceFrame=1, sourceDepths=[1])
    row['friendMarkPositions'] = [[2, 22], [175, 22]]
    row['vs'] = dict(label='VS', box=[155, 20, 24, 18])
    preview = {key: capture(f'room-preview-{key}.png', movie, next(timeline(movies[movie].root))[1],
                            sourceFrame=1)
               for key, movie in (('stage', 'roomStage'), ('frame', 'roomFrame'))}
    # WatchConfirmPanel keeps the authored Panel geometry; its Label uses BuySendPanelLabel.
    confirm = localized_constants(WATCH_CONFIRM)
    watch = dict(panel=panel | dict(box=[255, 230, 250, 150]), title=confirm['_TRANS_CONFIRM'], text=confirm['_TRANS_MSG'],
                 textBox=[13, 60, 228, 50], textStyle='BuySendPanelLabel',
                 buttons=dict(yes=dict(label='Yes', box=[40, 100, 60, 23]), no=dict(label='No', box=[150, 100, 60, 23])),
                 waitingText=localized_constants(WATCH_WAIT)['_TRANS_MSG'])
    return dict(roomCreate=create, roomWaiting=waiting, roomRow=row, roomPreview=preview, watchConfirm=watch)


def game_opening_art(movie, capture):
    # GameView uses Opening() with blood_e visible. Quest's Opening(false)
    # has the same pixels until the mirrored depth-5 sprite starts fading in.
    quest_dir = PROJECT / 'source-login/quest-art'
    quest = json.loads((quest_dir / 'sources.json').read_bytes())
    shared_frames = quest['battle']['opening']['down']['frames']
    frames = list(timeline(movie.root))
    if len(frames) != 56 or len(shared_frames) != 55:
        raise ValueError('Unexpected original Game OpeningDown timeline')

    track, unique = [], {}
    # OpeningDown's animation thread stops at totalFrames - 1.
    for number, (_, placements) in enumerate(frames[:-1], 1):
        foe, = [item for item in placements if item.get('name') == 'blood_e']
        if movie.original_id(foe) != 6 or foe['depth'] != '5' or foe['matrix'] != 's-1.0,1.0 t15200,12160':
            raise ValueError('Unexpected original opposing OpeningDown smear')
        signature = repr(placements)
        if signature not in unique:
            if foe['cxform'] == '256r+0 256g+0 256b+0 0a+0':
                shared = shared_frames[number - 1]
                file = shared['file']
                evidence = quest['layers'][file]
                digest = evidence['sha256']
                if (evidence['sourceSha256'] != movie.digest
                        or sha256((quest_dir / file).read_bytes()).hexdigest() != digest):
                    raise ValueError('Changed shared OpeningDown frame')
                frame = shared | dict(file=f'/source-login/quest-art/{file}', sha256=digest)
            else:
                file = f'game-opening-down-{number:02d}.png'
                frame = capture(file, 'gameOpeningDown', placements, crop=(0, 0, 15200, 13600),
                                preserve_stroke_alpha=False, sourceFrame=number, sourceInstance='blood_e',
                                sourceDepths=[int(item['depth']) for item in placements])
                frame['file'] = f'/source-login/match-art/{file}'
            unique[signature] = frame
        track.append(unique[signature])
    return dict(down=dict(frames=track, framesPerSecond=24 * 1.7))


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

    def capture(file, name, nodes, *, crop=None, preserve_stroke_alpha=True, **evidence):
        pieces, shapes = authored_primitives(movies[name], nodes, preserve_stroke_alpha=preserve_stroke_alpha)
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
    join_movie = movies['roomJoin']
    join = join_movie.instance('roomin')
    if join_movie.original_id(join) != 6 or button_hit(join_movie, join) != [388, 280, 112, 28]:
        raise ValueError('Unexpected original Match Hall room join button')
    buttons['roomJoin'] = states('room-join', 'roomJoin', join)
    # RoomJoinButton(WATCH) places the same 'roomout' button over the join button's position.
    watch_movie = movies['roomWatch']
    watch = watch_movie.instance('roomout')
    if watch_movie.original_id(watch) != 5 or button_hit(watch_movie, watch) != [388.05, 280, 127.95, 27.95]:
        raise ValueError('Unexpected original Match Hall room watch button')
    buttons['roomWatch'] = states('room-watch', 'roomWatch', watch)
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

    occupied = occupied_room_art(assets, movies, capture)
    fonts = {}
    provenance = [dict(source=path, sourceSha256=sha256((PROJECT / path).read_bytes()).hexdigest())
                  for path in TEXT_SOURCES]
    room_labels = (''.join(localized_constants(ROOM_CREATE).values()) + occupied['roomWaiting']['text']
                   + occupied['watchConfirm']['title'] + occupied['watchConfirm']['text']
                   + occupied['watchConfirm']['waitingText']
                   + ''.join(localized_constants(ROOM_DETAIL).values())
                   + '房間驗收チャンネルルールに合わないため、作成できませんでした。情報這個牌組不存在不符合遊戲規則AP不足')
    common = set(map(ord, CHANNEL_TEXT + room_labels)) | set(range(32, 127))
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

    # At 12px the original device renderer rounds each horizontal advance to a whole pixel.
    file = 'match-chat-device.woff'
    chat_font_size = 12
    with TTFont(device, lazy=True) as source_font:
        chat_cmap = source_font.getBestCmap()
    with TTFont(device, recalcTimestamp=False, recalcBBoxes=False, lazy=True) as font:
        units_per_em = font['head'].unitsPerEm
        metrics = font['hmtx'].metrics
        for glyph in set(chat_cmap.values()):
            advance, bearing = metrics[glyph]
            twips = advance * chat_font_size * 20 // units_per_em
            pixels = (twips + 10) // 20
            width = (pixels * units_per_em + chat_font_size // 2) // chat_font_size
            metrics[glyph] = width, bearing
        font['hhea'].advanceWidthMax = max(advance for advance, _ in metrics.values())
        font.flavor = 'woff'
        font.save(output / file, reorderTables=False)
    fonts['chat'] = dict(file=file, sha256=sha256((output / file).read_bytes()).hexdigest())
    files[file] = dict(**fonts['chat'], source='res/data/cwming.ttf',
                       repository='https://github.com/UnlightCloud/shell', revision=FONT_REVISION,
                       sourceSha256=DESCRIPTION_FONT_SHA, license='GPL-2.0-or-later',
                       licenseFile='../card-art/FONT-LICENSE.txt', locale='zh-Hant',
                       codepoints=len(chat_cmap), fontSize=chat_font_size, advanceRounding='pixel')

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
                 entrance=dict(durationMs=800 / 1.7, ease='ease-out-sine'),
                 gameOpening=game_opening_art(movies['gameOpeningDown'], capture), **occupied)
    for file, digest in MATCH_SCROLL_ART.items():
        relative = f'{MATCH}/{file}'
        original = checked_source(assets, (relative, digest))
        (output / file).write_bytes(original.read_bytes())
        files[file] = dict(source=relative, sourceSha256=digest, sha256=digest)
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
