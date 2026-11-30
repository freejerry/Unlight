#!/usr/bin/env python3
"""Export the fixed Traditional Chinese Flash lobby tutorial menu."""
import argparse
from functools import partial
from hashlib import sha256
import json
from pathlib import Path
import re
from struct import unpack_from
from subprocess import DEVNULL, run
from tempfile import TemporaryDirectory

from PIL import ImageChops

from extract_character_card_art import DESCRIPTION_FONT_SHA, FONT_SHA, REVISION, font_subset
from extract_onboarding_tutorial_art import FFDEC_SHA256, FRAME_RATE, STAGE, export_swf, load, publish_layer
from extract_onboarding_tutorial_battle_hold_art import placement
from extract_quest_detail_art import nested_tags
from extract_quest_hit_art import swf_tag
from source_stage_art import tags

ROOT = Path(__file__).resolve().parents[2]
SOURCE = 'data/image/tutorial/tut_list_ch.swf'
SOURCE_SHA256 = 'adcf323f9650d2032b218d9a6f642b3cc2578520c34e3e0a2ec6ef801c788df0'
BG_AS = 'app/client/src/view/image/tutorial/BG.as'
VIEW_AS = 'app/client/src/view/TutorialView.as'
TCN_CSS = 'app/client/data/css/UL.css.cn'
MOVIE_STAGE = (760, 680)
LIST_CLIP, SUB_CLIP, BUTTON_ID = 27, 19, 26
BRADLEY_SHA = 'fd3f93f469227f2c796f60cf9984baa351f5ed13e1e7d86dedae0241efa83520'
BRADLEY_URL = '/source-login/fonts/bradley-gratis.ttf'


def inspect_source(source):
    """Keep the original static layers and read the fourteen named controls."""
    records = []
    placements = {}
    menu = None
    for kind, data in tags(source):
        if kind == 43 and data != b'list\0':
            raise ValueError('Unexpected first tutorial menu frame')
        if kind == 39:
            symbol, count = unpack_from('<HH', data)
            if symbol == LIST_CLIP:
                if count != 1:
                    raise ValueError('Unexpected animated tutorial topic positions')
                for place_kind, place_data in nested_tags(data):
                    name = re.search(rb'btn_list(\d+)\0$', place_data) if place_kind == 26 else None
                    if name:
                        row = placement(place_kind, place_data, {}, 1)
                        if row['symbol'] != BUTTON_ID:
                            raise ValueError('Unexpected tutorial topic art symbol')
                        placements[int(name[1])+1] = row['matrix']
            elif symbol == SUB_CLIP:
                # BG.registEvent and BG.updateLabel hide these source controls.
                static = [(child_kind, child_data) for child_kind, child_data in nested_tags(data)
                          if not (child_kind == 26 and re.search(rb'btn_(?:list_sub\d+|back)\0$', child_data))]
                if len(static) != 4:
                    raise ValueError('Unexpected static layers in the tutorial submenu')
                data = data[:4] + b''.join(swf_tag(k, v) for k, v in static) + swf_tag(0)
        elif kind == 26 and data[0] & 0x22 == 0x22 and unpack_from('<H', data, 3)[0] == LIST_CLIP:
            menu = placement(kind, data, {}, 1)['matrix']
        records.append((kind, data))
        if kind == 1:
            break
    if menu is None or set(placements) != set(range(1, 15)):
        raise ValueError('Original tutorial menu controls are incomplete')
    return records, menu, placements


def authored_wording():
    bg = (ROOT / BG_AS).read_text(encoding='utf-8-sig')
    constants = dict(re.findall(
        r'CONFIG::LOCALE_TCN\s+private static const (_TRANS_\w+)\s*:\s*String\s*=\s*"([^"]*)"', bg))
    menu = re.search(r'^\s*private var _menuTexts:Array\s*=\s*\[(.*?)\];', bg, flags=re.M | re.S)
    labels = [constants[name] for name in re.findall(r'_TRANS_\w+', menu[1])]
    if len(labels) != 14 or labels[7] != '虛擬人物':
        raise ValueError('Unexpected original tutorial wording')
    view = (ROOT / VIEW_AS).read_text(encoding='utf-8-sig')
    title = re.search(r'CONFIG::LOCALE_TCN\s+private static const _TRANS_TITLE\s*:\s*String\s*=\s*"([^"]*)"', view)
    return labels, title[1]


def state_layer(layer, parent):
    width = layer['width']
    scale, _, _ = parent
    return layer | dict(x=-scale[0] / (20 * 65536), width=width * scale[0] / 65536)


def button_hit(parent, button):
    (sx, sy), skew, (tx, ty) = parent
    scale, child_skew, (cx, cy) = button
    if skew != (0, 0) or child_skew != (0, 0) or scale != (65536, 65536):
        raise ValueError('Unexpected transform in the original tutorial menu')
    # Hit states comprise #23 [640,2560] and #25 [0,639] on either side.
    # Left #25 is translated +1 twip, right #25 is mirrored about 3199 twips.
    return [(tx + (cx + 1) * sx / 65536) / 20, (ty + cy * sy / 65536) / 20,
            3198 * sx / (20 * 65536), 640 * sy / (20 * 65536)]


def publish_font(source, output, files, filename, source_name, expected, text, text_source):
    data, info = font_subset(source, filename, source_name, expected, set(map(ord, text)), text_source)
    if info['missingGlyphs']:
        raise ValueError(f"Original menu font missing glyphs: {info['missingGlyphs']}")
    (output / filename).write_bytes(data)
    files[filename] = info['sha256']
    return info | dict(licenseFile=f"../card-art/{info['licenseFile']}")


def extract(source, ffdec, mincho, device, output, scratch):
    output.mkdir(parents=True, exist_ok=True)
    files = {}
    publish = partial(publish_layer, output, files)
    records, parent, placements = inspect_source(source)
    labels, local_title = authored_wording()
    java = ['java', '-Djava.awt.headless=true', '-Xms16m', '-Xmx160m', '-XX:ActiveProcessorCount=2',
            '-jar', ffdec, '-ignorebackground', '-onerror', 'abort']
    button_dir = scratch / 'buttons'
    run([*java, '-selectid', str(BUTTON_ID), '-format', 'button:png', '-export', 'button',
         button_dir, source], check=True, stdout=DEVNULL)
    button_states = button_dir / f'DefineButton2_{BUTTON_ID}'
    up, over, down = [load(button_states / file) for file in ('1_up.png', '2_over.png', '3_down.png')]
    if up.size != (160, 32) or over.size != up.size or over.tobytes() != down.tobytes():
        raise ValueError('Unexpected original tutorial button raster states')
    states = dict(up=state_layer(publish('button-up.png', up), parent),
                  over=state_layer(publish('button-over.png', over), parent))
    states['down'] = states['over']

    viewport = (0, MOVIE_STAGE[0], 0, MOVIE_STAGE[1])
    root = scratch / 'background.swf'
    root_reference = scratch / 'menu-reference.swf'
    root_reference.write_bytes(export_swf(source, viewport, records, 1))
    background_records = [(kind, data) for kind, data in records if not (
        kind == 26 and data[0] & 0x22 == 0x22 and unpack_from('<H', data, 3)[0] == LIST_CLIP)]
    root.write_bytes(export_swf(source, viewport, background_records, 1))
    for folder, movie in (('reference', root_reference), ('background', root)):
        run([*java, '-select', '1', '-format', 'frame:png', '-export', 'frame', scratch / folder, movie],
            check=True, stdout=DEVNULL)
    reference = load(scratch / 'reference' / '1.png')
    background = load(scratch / 'background' / '1.png')
    if background.size != MOVIE_STAGE or reference.size != MOVIE_STAGE:
        raise ValueError('Unexpected original tutorial menu size')
    changed = ImageChops.difference(reference.convert('RGB'), background.convert('RGB'))
    buttons = {}
    for number, wording in enumerate(labels, 1):
        index = number - 1
        hit = button_hit(parent, placements[number])
        x, y, width, height = hit
        changed.paste((0, 0, 0), (int(x), int(y), round(x+width), round(y+height)))
        buttons[str(number)] = states | dict(hit=hit, label=dict(text=wording, x=211+(index%2)*175,
                                  y=182+(index//2)*48, width=125, height=25, opacity=.5 if number==8 else 1))
    if changed.getbbox():
        raise ValueError('Static scene pixels outside the tutorial buttons changed')
    main_scene = publish('background.png', background)
    menu_font = publish_font(mincho, output, files, 'tutorial-labels.woff', 'wt004.ttf', FONT_SHA,
                             ''.join(labels), [BG_AS, TCN_CSS])
    title_font = publish_font(device, output, files, 'tutorial-title-tcn.woff', 'cwming.ttf', DESCRIPTION_FONT_SHA,
                              local_title, [VIEW_AS])
    if sha256((ROOT / BRADLEY_URL.lstrip('/')).read_bytes()).hexdigest() != BRADLEY_SHA:
        raise ValueError('Historical Bradley title font mismatch')
    header = dict(
        en=dict(text='Tutorial', x=15, y=5, width=100, height=40, fontSize=24, color='#ffffff',
                glow='#000000', font=dict(url=BRADLEY_URL, sha256=BRADLEY_SHA)),
        tcn=dict(text=local_title, x=100, y=12, width=100, height=40, fontSize=10, color='#000000',
                 glow='#ffffff', font=title_font),
    )
    manifest = dict(assetRepository='https://github.com/ni-light/Unlight-Images', assetRevision=REVISION,
                    assetLicense='CC-BY-ND-4.0', source=SOURCE,
                    sourceSha256=SOURCE_SHA256, rendererSha256=FFDEC_SHA256, sourceFrame=1,
                    sourceLabel='list', stage=STAGE, movieStage=MOVIE_STAGE, frameRate=FRAME_RATE,
                    films={'2': 'topic-2.json', '3': 'topic-3.json', '4': 'topic-4.json', '5': 'topic-5.json',
                           '6': 'topic-6.json', '7': 'topic-7.json',
                           '9': 'topic-9.json', '10': 'topic-10.json', '11': 'topic-11.json',
                           '12': 'topic-12.json', '13': 'topic-13.json', '14': 'topic-14.json'},
                    layers=dict(background=main_scene), buttons=buttons,
                    font=menu_font, header=header, files=files)
    (output / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffdec', type=Path, required=True)
    parser.add_argument('--mincho-font', type=Path, required=True)
    parser.add_argument('--device-font', type=Path, required=True)
    args = parser.parse_args()
    source = args.assets / SOURCE
    if sha256(source.read_bytes()).hexdigest() != SOURCE_SHA256 or sha256(args.ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Original tutorial menu or renderer hash mismatch')
    with TemporaryDirectory(prefix='unlight-lobby-tutorial-menu-') as directory:
        extract(source, args.ffdec, args.mincho_font, args.device_font, args.output, Path(directory))
