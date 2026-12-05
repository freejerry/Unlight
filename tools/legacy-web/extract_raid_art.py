#!/usr/bin/env python3
"""Extract the fixed TCN Raid scene artwork, controls and map regions."""

import argparse
from hashlib import sha256
import json
import re
from pathlib import Path

from PIL import Image, ImageFilter

from extract_character_card_art import REVISION
from extract_lobby_library_art import button_hit, button_records
from extract_quest_detail_art import Movie, NS, authored_primitives, png_bytes, rasterize, timeline, translation


RAID = 'data/image/raid'
PINS = {
    'base': (f'{RAID}/raid_base_ch.swf', 'ec498a6ccec8e2c0f88a68b461601ddad03abc9e86d63da270ec9b8311756d48'),
    'map': (f'{RAID}/raid_map_ch.swf', '50f71f185217519bdfa2349b637a1d368f8de1a9d1dd64eccf8fb07705f2e47a'),
    'list': (f'{RAID}/raid_list_panel.swf', '148b6b798cccd4134dedba43e2c2fcdda26438245d3da802e3c321e5a822a6de'),
    'row': (f'{RAID}/raid_list.swf', '7818817fb98783b6d71e180ad2215950ea1dad7c7b475d72c8ef23fc693d8142'),
    'mini': (f'{RAID}/raid_info_mini.swf', 'bd475c2c1021f21449129e77dfa3a95196580803b920a991cf1c6b4878fc7b4a'),
    'info': (f'{RAID}/raid_info_ch.swf', '201e9cd02275a3dd6894cfd7a669d8996abeeb424d13ea739caf96a4ab219a37'),
    'win': (f'{RAID}/raid_win_ch.swf', 'a0ed21f3dc88d46194c3dbedfd0e6b23bce2852a2034caed48767cfb773a56bd'),
    'turn': (f'{RAID}/raid_turn_ch.swf', 'c79bf573731f44b334eb85b7c96ff88fc368c025bd710ab1e334f349a4638d73'),
    'rankArrow': ('data/image/ranking/rankarrow.swf', '64150ff8de8684e9005b6c749b06e710a7dcd2ef2f27e7cf63a73bc4dc31ff51'),
    'vortexNormal': (f'{RAID}/vortex_normal.swf', '0a0ceb8c4c7b2eec723e70d4e873e216cf050d9cac65df20a27c2b486ee6fe7b'),
    'vortexAnother': (f'{RAID}/vortex_another.swf', '975c8e31e0c766f44b1b71315de2f59b6ba729427b09d62bf6f4dec6d82e096a'),
    'vortexEvent': (f'{RAID}/vortex_event.swf', 'fee000faf323537a6080dda7ed91b59d7278853ecbc76f60f6c9b34861cd78aa'),
}
# ProfoundImage.PRF_IMG_TYPE_*: the finder's own vortex, another avatar's, an MMO event's.
VORTEX_TYPES = ('normal', 'another', 'event')
# ProfoundPositionsManager.MapPosObj: the cell block each map region offers its vortices.
MAP_CELL_WIDTHS = (180, 80, 150, 130, 150, 130, 150, 100, 80, 80, 110, 100)
MAP_CELL_HEIGHTS = (90, 30, 100, 50, 80, 50, 80, 80, 0, 0, 110, 100)
LIST_BUTTONS = {'listBack': 'btn_back', 'listNext': 'btn_next', 'sortTime': 'btn_sort_time', 'sortName': 'btn_sort_name',
                'sortRare': 'btn_sort_rare'}
LIST_STATE_NAMES = {'listBack': 'list-back', 'listNext': 'list-next', 'sortTime': 'sort-time', 'sortName': 'sort-name',
                    'sortRare': 'sort-rare'}
INFO_BUTTONS = {'infoStart': 'btn_b_start', 'infoGive': 'btn_b_give', 'infoUrl': 'btn_url', 'rankBack': 'btn_back',
                'rankNext': 'btn_next'}
INFO_STATE_NAMES = {'infoStart': 'info-start', 'infoGive': 'info-give', 'infoUrl': 'info-url', 'rankBack': 'rank-back',
                    'rankNext': 'rank-next'}
BASE_BUTTONS = {'code': 'btn_code', 'deckBack': 'btn_deck_back', 'deckNext': 'btn_deck_next',
                'chatOpen': 'btn_chat_open', 'chatClose': 'btn_chat_close'}
STATE_NAMES = {'deckBack': 'deck-back', 'deckNext': 'deck-next', 'chatOpen': 'chat-open', 'chatClose': 'chat-close'}
# RaidMap.MAP_NAMES: the order is the map index a Profound row carries.
MAP_NAMES = ('map_a', 'map_b', 'map_c0', 'map_c1', 'map_c2', 'map_c3', 'map_c4', 'map_d', 'map_e', 'map_f', 'map_g', 'map_h')
BASE_LAYERS = {1: 2, 2: 5, 4: 7, 6: 5, 10: 9, 19: 29, 20: 31}
# PlaceObject3 at depth 6 carries BlurFilter(12, 12, quality 1) under the sliding chat mask.
CHAT_BLUR = 12
RAID_BG = 'app/client/src/view/image/raid/RaidBG.as'
RAID_DECK = 'app/client/src/view/scene/raid/RaidDeck.as'
RAID_LIST = 'app/client/src/view/scene/raid/RaidList.as'
RAID_POSITIONS = 'app/client/src/view/scene/raid/ProfoundPositionsManager.as'
RAID_MINI = 'app/client/src/view/scene/raid/RaidMiniInfo.as'
RAID_INFO = 'app/client/src/view/scene/raid/RaidInfo.as'
RAID_RANKING = 'app/client/src/view/scene/raid/ProfoundRankingList.as'
RAID_NOTICE = 'app/client/src/view/scene/raid/ProfoundNoticePanel.as'
PROJECT = Path(__file__).resolve().parents[2]


def premultiplied_box_blur(image, size):
    """A one-pass Flash BlurFilter over a transparent margin, as the player composites it."""
    margin = size
    padded = Image.new('RGBA', (image.width + 2 * margin, image.height + 2 * margin))
    padded.alpha_composite(image, (margin, margin))
    blurred = padded.convert('RGBa').filter(ImageFilter.BoxBlur((size - 1) / 2)).convert('RGBA')
    return blurred, margin


def pixels(node):
    return tuple(value / 20 for value in translation(node.get('matrix')))


CHAT_SCROLL = dict(up='up0', upOver='up1', down='dn0', downOver='dn1', thumb='bar0', thumbOver='bar1', track='guide')


def copy_chat_scroll(assets, output, files):
    """Copy the Halo scroll bar skins of the Raid chat areas as they are."""
    result = {}
    for key, name in CHAT_SCROLL.items():
        source = f'data/image/raid/scl_chat_{name}.png'
        content = (assets / source).read_bytes()
        file = f'chat-scroll-{name}.png'
        (output / file).write_bytes(content)
        digest = sha256(content).hexdigest()
        files[file] = dict(source=source, sourceSha256=digest, sha256=digest)
        result[key] = file
    return dict(width=16, thumbGrid=dict(left=2, right=5, top=3, bottom=9), **result)


def extract(assets, output, swfdump):
    output.mkdir(parents=True, exist_ok=True)
    movies = {name: Movie(assets, name, swfdump, pin=pin, dump_options=()) for name, pin in PINS.items()}
    files = {}

    def save(file, image, name, geometry, **evidence):
        source, digest = PINS[name]
        content = png_bytes(image)
        (output / file).write_bytes(content)
        files[file] = dict(source=source, sourceSha256=digest, sha256=sha256(content).hexdigest(), **evidence)
        return dict(file=file, **dict(zip(('x', 'y', 'width', 'height'), geometry, strict=True)))

    def capture(file, name, nodes, **evidence):
        pieces, shapes = authored_primitives(movies[name], nodes, preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces)
        return save(file, image, name, (x, y, image.width, image.height), sourceShapes=shapes,
                    sourceBitmaps=sorted({part.bitmap_id for part in pieces if part.bitmap_id is not None}), **evidence)

    def states(key, name, node):
        movie = movies[name]
        result = dict(hit=button_hit(movie, node))
        records = {}
        for state in ('up', 'over', 'down'):
            rows = button_records(movie, node, state)
            if not rows:
                raise ValueError(f'Original Raid {key} button has no {state} appearance')
            if state != 'up' and (previous := next((part for part, value in records.items() if value == rows), None)):
                result[state] = result[previous]
                files[result[state]['file']]['sourceStates'].append(state)
            else:
                result[state] = capture(f'{key}-{state}.png', name, [node | dict(buttonState=state)],
                                        sourceFrame=1, sourceInstance=node['name'], sourceButton=movie.original_id(node),
                                        sourceStates=[state])
            records[state] = rows
        return result

    base = movies['base']
    frames = list(timeline(base.root))
    if len(frames) != 20 or [label for label, _ in frames if label] != ['open', 'close']:
        raise ValueError('Unexpected original Raid base timeline')
    _, nodes = frames[0]
    unnamed = {int(node['depth']): node for node in nodes if 'name' not in node}
    if {depth: base.original_id(node) for depth, node in unnamed.items()} != BASE_LAYERS:
        raise ValueError('Unexpected original Raid base layers')
    layers = dict(
        floor=capture('floor.png', 'base', [unnamed[1], unnamed[2], unnamed[10]], sourceFrame=1, sourceDepths=[1, 2, 10]),
        deckIcon=capture('deck-icon.png', 'base', [unnamed[19]], sourceFrame=1, sourceDepths=[19]),
        chatPlate=capture('chat-plate.png', 'base', [unnamed[20]], sourceFrame=1, sourceDepths=[20]),
    )
    capa = base.instance('capa')
    if base.original_id(capa) != 12:
        raise ValueError('Unexpected original Raid Profound count plate')
    layers['count'] = capture('count.png', 'base', [capa], sourceFrame=1, sourceInstance='capa', sourceSprite=12)

    # The chat window blurs the left floor (depth 6) through a mask (depth 4, clipDepth 8) that slides with the plate.
    mask = base.symbols[base.symbol(unnamed[4]).find(f'{NS}PlaceObject2').get('idref')]
    mask_width, mask_height = (int(value) / 20 for value in mask.get('bounds').split('x'))
    pieces, shapes = authored_primitives(base, [unnamed[2]], preserve_stroke_alpha=True)
    plain, left, top = rasterize(pieces)
    blurred, margin = premultiplied_box_blur(plain, CHAT_BLUR)
    layers['chatBlur'] = save('chat-blur.png', blurred, 'base', (left - margin, top - margin, *blurred.size),
                              sourceFrame=1, sourceDepths=[6], sourceShapes=shapes, sourceFilter=dict(blur=[CHAT_BLUR, CHAT_BLUR], quality=1))

    buttons = {key: states(STATE_NAMES.get(key, key), 'base', base.instance(name)) for key, name in BASE_BUTTONS.items()}
    expected_hits = {'code': [432, 524, 127.95, 23.95], 'deckBack': [8, 632, 15.95, 23.95], 'deckNext': [40, 632, 15.95, 23.95],
                     'chatOpen': [0, 480.05, 23.95, 63.95], 'chatClose': [-56, 480.05, 23.95, 63.95]}
    if {key: value['hit'] for key, value in buttons.items()} != expected_hits:
        raise ValueError('Unexpected original Raid base buttons')

    def slide(first, last):
        rows = []
        for _, placed in frames[first - 1:last]:
            by_depth = {int(node['depth']): node for node in placed}
            by_name = {node['name']: node for node in placed if 'name' in node}
            plate_x = pixels(by_depth[20])[0]
            if pixels(by_depth[4])[0] != plate_x:
                raise ValueError('Original Raid chat mask left its plate')
            rows.append(dict(plateX=plate_x, deckX=pixels(by_name['btn_deck_back'])[0] - 8, open='btn_chat_open' in by_name,
                             closeX=pixels(by_name['btn_chat_close'])[0] if 'btn_chat_close' in by_name else None))
        return rows

    chat = dict(frameRate=int(float(base.root.get('framerate'))),
                mask=[0, 0, mask_width, mask_height], open=slide(2, 10), close=slide(11, 20))
    if chat['open'][5]['plateX'] != 0 or chat['close'][-1]['plateX'] != -368 or chat['mask'] != [0, 0, 390, 153]:
        raise ValueError('Unexpected original Raid chat slide')

    world = movies['map']
    _, placed = next(timeline(world.root))
    plate, = (node for node in placed if 'name' not in node)
    layers['map'] = capture('map.png', 'map', [plate], sourceFrame=1, sourceDepths=[int(plate['depth'])])

    # The unnamed map SimpleButton has a small hit rectangle above Chat and an added bitmap on over/down.
    map_hit = button_hit(world, plate)
    map_up = button_records(world, plate, 'up')
    map_over = button_records(world, plate, 'over')
    if (world.original_id(plate) != 6 or plate['matrix'] != 't0,640' or map_hit != [8, 448, 28, 28]
            or map_over != button_records(world, plate, 'down') or map_over[:1] != map_up):
        raise ValueError('Unexpected original Raid map button')
    overlay, = map_over[1:]
    if world.original_id(overlay) != 4 or overlay['matrix'] != 't0,1840':
        raise ValueError('Unexpected original Raid map hover overlay')
    buttons['map'] = dict(hit=map_hit, over=capture(
        'map-over.png', 'map', [overlay | dict(matrix='t0,2480')], sourceFrame=1,
        sourceDepths=[int(plate['depth'])], sourceButton=world.original_id(plate), sourceStates=['over', 'down'],
    ))
    regions = []
    for name in MAP_NAMES:
        node = world.instance(name)
        shape = world.symbols[world.symbol(node).find(f'{NS}PlaceObject2').get('idref')]
        (left, top), (right, bottom) = (tuple(int(value) for value in corner.strip('()').split(','))
                                        for corner in shape.get('bounds').replace('),(', ');(').split(';'))
        x, y = pixels(node)
        # RaidMap reads the clip's x, y (its registration point) and its width and height.
        regions.append(dict(name=name, x=x, y=y, width=(right - left) / 20, height=(bottom - top) / 20,
                            left=x + left / 20, top=y + top / 20))

    panel = movies['list']
    _, placed = next(timeline(panel.root))
    plates = [node for node in placed if 'name' not in node]
    if [(int(node['depth']), panel.original_id(node)) for node in plates] != [(2, 1), (7, 7)]:
        raise ValueError('Unexpected original Raid list plate')
    layers['list'] = capture('list.png', 'list', plates, sourceFrame=1, sourceDepths=[2, 7])
    for key, name in LIST_BUTTONS.items():
        buttons[key] = states(LIST_STATE_NAMES[key], 'list', panel.instance(name))
    # btn_next is btn_back's button mirrored downwards (s1,-1) about y 120; its hit square is symmetric about the art.
    if (panel.instance('btn_next')['matrix'] != 's1.0,-1.0 t13200,2400' or buttons['listBack']['hit'] != [657, 37, 22, 22]
            or buttons['listNext']['hit'] != [657, 101, 22, 22] or buttons['listNext']['up']['y'] != 104):
        raise ValueError('Unexpected original Raid list page buttons')

    def vortex(kind):
        name = 'vortex' + kind.capitalize()
        movie = movies[name]
        frames = list(timeline(movie.root))
        live, selected, finished, finished_selected = (nodes for _, nodes in frames)
        button = next(node for node in live if node.get('name') == 'btn_vortex')
        records = {state: button_records(movie, button, state) for state in ('up', 'over', 'down')}
        if (len(frames) != 4 or movie.original_id(button) != 21 or records['up'] != records['over'] or records['up'] != records['down']
                or [record['idref'] for record in records['up']] != ['3', '20'] or button_hit(movie, button) != [-33, -73, 65.95, 78.95]):
            raise ValueError(f'Unexpected original Raid {kind} vortex button')
        back, swirl = records['up']
        cycle = list(timeline(movie.symbols['20']))
        if len(cycle) != 16 or any(cycle[index][1] != cycle[index + 1][1] for index in range(0, 16, 2)):
            raise ValueError(f'Unexpected original Raid {kind} vortex cycle')
        result = dict(hit=button_hit(movie, button),
                      back=capture(f'vortex-{kind}-back.png', name, [back], sourceFrame=1, sourceSprite=3),
                      swirl=[capture(f'vortex-{kind}-swirl-{index + 1}.png', name, [swirl | dict(spriteFrame=2 * index + 1)],
                                     sourceSprite=20, sourceFrame=2 * index + 1) for index in range(8)],
                      swirlFrameMs=2000 / int(movie.root.get('framerate')))
        # Frame 2 (the selected vortex) repaints the backdrop as a flat tint and shifts both layers by (-0.05, 1).
        chosen, = (node for node in selected if 'name' not in node)
        tinted, moved = (movie.offset(child, chosen) for child in next(timeline(movie.symbol(chosen)))[1])
        # swfdump may print the unchanged alpha channel explicitly. Keep the authored RGB tint in the manifest.
        tint_rgb = tinted.get('cxform', '').removesuffix(' 256a+0')
        tint = re.fullmatch(r'0r\+(\d+) 0g\+(\d+) 0b\+(\d+)', tint_rgb)
        if not tint or tinted['idref'] != '3' or moved['idref'] != '20' or chosen['matrix'] != 't-1,20':
            raise ValueError(f'Unexpected original Raid {kind} selected vortex')
        result['selectedBack'] = capture(f'vortex-{kind}-back-selected.png', name,
                                         [tinted | dict(cxform=tint_rgb + ' 256a+0')], sourceFrame=2, sourceSprite=38,
                                         sourceColorAdd=[int(value) for value in tint.groups()])
        first = result['swirl'][0]
        result['selectedSwirlOffset'] = [pixels(moved)[0] - pixels(swirl)[0], pixels(moved)[1] - pixels(swirl)[1]]
        if first['x'] != pixels(swirl)[0]:
            raise ValueError(f'Unexpected original Raid {kind} vortex swirl origin')
        ended = next(node for node in finished if node.get('name') not in ('rare', 'timelimit'))
        still, = (node for node in finished_selected if node.get('name') not in ('rare', 'timelimit'))
        if (movie.original_id(ended) != 41 or movie.original_id(still) != 40
                or [record['idref'] for record in button_records(movie, ended, 'up')] != ['40']):
            raise ValueError(f'Unexpected original Raid {kind} finished vortex')
        finished_tint_rgb = still.get('cxform', '').removesuffix(' 256a+0')
        if not re.fullmatch(r'64r\+\d+ 64g\+\d+ 64b\+\d+', finished_tint_rgb):
            raise ValueError(f'Unexpected original Raid {kind} finished selected vortex')
        result['finished'] = dict(hit=button_hit(movie, ended),
                                  **capture(f'vortex-{kind}-finished.png', name, [ended], sourceFrame=3, sourceButton=41))
        # Frame 4 keeps the finished mark under a quarter-strength tint of the same hue.
        result['finishedSelected'] = capture(f'vortex-{kind}-finished-selected.png', name,
                                             [still | dict(cxform=finished_tint_rgb + ' 256a+0')], sourceFrame=4, sourceShape=40,
                                             sourceColorTransform=finished_tint_rgb)
        rare = movie.instance('rare')
        if len(list(timeline(movie.symbol(rare)))) != 10:
            raise ValueError(f'Unexpected original Raid {kind} rarity icon')
        result['rare'] = [capture(f'vortex-{kind}-rare-{frame}.png', name, [rare | dict(spriteFrame=frame)],
                                  sourceInstance='rare', sourceFrame=frame) for frame in range(1, 11)]
        result['timeLimit'] = capture(f'vortex-{kind}-timelimit.png', name, [movie.instance('timelimit')],
                                      sourceInstance='timelimit', sourceFrame=1)
        return result

    vortices = {kind: vortex(kind) for kind in VORTEX_TYPES}

    row = movies['row']
    _, placed = next(timeline(row.root))
    select = row.instance('list_select')
    state, = (node for node in placed if 'name' not in node)
    labels = [label for label, _ in timeline(row.symbol(state))]
    if [label for label, _ in timeline(row.symbol(select))] != ['dis', 'en'] or labels != ['new', 'act', 'present']:
        raise ValueError('Unexpected original Raid list row')
    # RaidListPanelImage stops the state clip on "act" and shows list_select "en" for a hovered or chosen row.
    list_row = dict(state=capture('list-row.png', 'row', [state | dict(spriteFrame=2)], sourceFrame=2, sourceLabel='act'),
                    select=capture('list-row-select.png', 'row', [select | dict(spriteFrame=2)], sourceFrame=2, sourceLabel='en'))

    mini = movies['mini']
    _, placed = next(timeline(mini.root))
    plates = [node for node in placed if 'name' not in node]
    if [mini.original_id(node) for node in plates] != [2, 8]:
        raise ValueError('Unexpected original Raid mini info plate')
    # RaidMiniInfoImage hides its "monster" clip and never shows it again.
    layers['miniInfo'] = capture('mini-info.png', 'mini', plates, sourceFrame=1)

    info = movies['info']
    _, placed = next(timeline(info.root))
    plates = [node for node in placed if 'name' not in node or node['name'] == 'rank']
    if [(int(node['depth']), info.original_id(node)) for node in plates] != [(3, 1), (4, 4), (6, 6), (7, 8)]:
        raise ValueError('Unexpected original Raid info plate')
    layers['info'] = capture('info.png', 'info', plates, sourceFrame=1, sourceDepths=[3, 4, 6, 7])
    # "timelimit" blinks its bar to white and back over 21 frames; RaidInfoImage shows it in the last quarter of the time.
    limit = info.instance('timelimit')
    blink = []
    for _, nodes in timeline(info.symbol(limit)):
        (bar,) = nodes
        tint_rgb = bar.get('cxform', '256r+0 256g+0 256b+0').removesuffix(' 256a+0')
        match = re.fullmatch(r'(\d+)r\+(\d+) (\d+)g\+(\d+) (\d+)b\+(\d+)', tint_rgb)
        if not match or len({match[1], match[3], match[5]}) != 1 or len({match[2], match[4], match[6]}) != 1:
            raise ValueError('Unexpected original Raid time limit blink')
        blink.append([int(match[1]), int(match[2])])
    # An empty CXFORMWITHALPHA resets the final frame to identity.
    if len(blink) != 21 or blink[0] != [256, 0] or blink[10] != [0, 255] or blink[20] != [256, 0]:
        raise ValueError('Unexpected original Raid time limit timeline')
    time_limit = capture('info-timelimit.png', 'info', [limit | dict(spriteFrame=1)], sourceFrame=1, sourceInstance='timelimit')
    for key, name in INFO_BUTTONS.items():
        buttons[key] = states(INFO_STATE_NAMES[key], 'info', info.instance(name))
    # btn_b_drop is never shown: RaidInfoImage only toggles start, give and url.
    if info.instance('btn_next')['matrix'] != 's1.0,-1.0 t14760,1760':
        raise ValueError('Unexpected original Raid rank page buttons')
    arrow = movies['rankArrow']
    # ArrowImage.setDirection(1) stops rankarrow on frame 1 for every listed rank.
    rank_arrow = capture('rank-arrow.png', 'rankArrow', next(timeline(arrow.root))[1], sourceFrame=1)

    turn = movies['turn']
    _, placed = next(timeline(turn.root))
    plates = [node for node in placed if 'name' not in node]
    if [(int(node['depth']), turn.original_id(node)) for node in plates] != [(1, 2)]:
        raise ValueError('Unexpected original Raid start panel plate')
    layers['startPanel'] = capture('start-panel.png', 'turn', plates, sourceFrame=1)
    for key, name, file in (('startOk', 'btn_ok', 'start-ok'), ('startClose', 'btn_close', 'start-close')):
        buttons[key] = states(file, 'turn', turn.instance(name))

    # ProfoundInfoImage: frame 1 is the win message, 2 the rewards, 3 the result ranking; the three buttons stay.
    win = movies['win']
    win_frames = list(timeline(win.root))
    if len(win_frames) != 3:
        raise ValueError('Unexpected original Raid result timeline')
    notice_frames = []
    for number, (_, nodes) in enumerate(win_frames, 1):
        plates = [node for node in nodes if node.get('name') not in ('btn_ok', 'btn_back', 'btn_next')]
        notice_frames.append(capture(f'notice-{number}.png', 'win', plates, sourceFrame=number,
                                     sourceDepths=[int(node['depth']) for node in plates]))
    for key, name, file in (('noticeOk', 'btn_ok', 'notice-ok'), ('noticeBack', 'btn_back', 'notice-back'),
                            ('noticeNext', 'btn_next', 'notice-next')):
        buttons[key] = states(file, 'win', win.instance(name))

    provenance = [dict(source=path, sourceSha256=sha256((PROJECT / path).read_bytes()).hexdigest())
                  for path in (RAID_BG, RAID_DECK, RAID_LIST, RAID_POSITIONS, RAID_MINI, RAID_INFO, RAID_RANKING, RAID_NOTICE)]
    index = dict(assetRevision=REVISION, stage=[760, 680], layers=layers, buttons=buttons, chat=chat,
                 map=dict(regions=regions, cellWidths=MAP_CELL_WIDTHS, cellHeights=MAP_CELL_HEIGHTS, vortexStep=[40, 30],
                          columns=5, cells=10, randomMapId=9999),
                 vortices=vortices, listRow=list_row,
                 miniInfo=dict(offset=[-60, 15], name=[5, 3, 140, 20], hp=[5, 21, 140, 20], gauge=[6, 39, 117, 3]),
                 list=dict(rows=5, rowY=40, rowHeight=16, labelHeight=20,
                           columns=dict(name=[23, 160], time=[196, 50], point=[261, 50], hp=[331, 130], rare=[479, 20],
                                        ap=[509, 20], finder=[549, 100]), hpYOffset=-2, gauge=[316, 53]),
                 info=dict(y=32, timeLimit=time_limit, blink=blink, frameRate=int(float(info.root.get('framerate'))),
                           name=[70, 8, 210, 20], bossName=[100, 25, 180, 20], bossHp=[95, 43, 180, 20],
                           closeAt=[115, 63, 160, 20], caption=[285, 43, 220, 50], items=[338, 8, 165, 20],
                           hpGauge=[73, 59, 198, 3], timeGauge=[73, 80, 198, 3], alertScale=.25,
                           ranking=dict(rows=5, total=100, rank=[520, 5, 32, 20], arrow=[548, 8], name=[566, 8, 165, 20],
                                        rowHeight=16, arrowArt=rank_arrow, myRank=[325, 23, 60, 22], myPoint=[385, 25, 100, 22])),
                 # StartBattlePanel: the plate at (230, 250), SelectTurnComboBox and the two AP labels.
                 startPanel=dict(origin=[230, 250], turns=18, turnBox=[45, 67, 40, 18], dropdownRows=5, ap=[160, 64, 28, 50],
                                 useAp=[170, 64, 200, 50]),
                 count=dict(label=[430, 485, 50, 40], fontSize=40, letterSpacing=2, glow=dict(color='#000000', blur=1.5, strength=16)),
                 deck=dict(origin=[125, 475], name=[65, 635], halfOrigin=[425, 545], halfName=[435, 635], halfScale=.5,
                           slideMs=200, ease='ease-out-sine', disabledMultiplier=.3),
                 # ProfoundNoticePanel: the raid_win plate at (100, 140), dropped from y -120 in 0.3 s.
                 notice=dict(origin=[100, 140], startY=-120, frames=notice_frames),
                 # UL.css RaidChatScrollBar: the arrows, the track and the thumb with its scale-9 grid (2, 5, 3, 9).
                 chatScroll=copy_chat_scroll(assets, output, files),
                 sources=provenance, files=files)
    manifest = output / 'index.json'
    temporary = output / '.index.tmp'
    temporary.write_text(json.dumps(index, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.replace(manifest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', required=True, type=Path)
    args = parser.parse_args()
    extract(args.assets, args.output, args.swfdump)
