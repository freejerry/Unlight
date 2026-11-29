#!/usr/bin/env python3
"""Extract the pinned Traditional Chinese LotView art and original prize preview catalogue."""

import argparse
from csv import DictReader
from functools import cache
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from struct import unpack_from
from subprocess import run
from tempfile import TemporaryDirectory
from xml.etree import ElementTree

from fontTools import subset
from PIL import Image

from extract_battle_card_art import CARD_VIEW, FFDEC_SHA256, MARKS, render
from extract_character_card_art import DisplayList, FONT_SHA, REVISION, checked_source
from extract_quest_detail_art import Movie, TWIPS, authored_primitives, bounds, kind, png_bytes, rasterize, rasterize_svg, swf_affine, timeline
from source_stage_art import tags


REPO = Path(__file__).resolve().parents[2]
CSV = REPO / 'app/server/data/csv'
BASE = ('data/image/lot/gacha_base_ch.swf', '6e9f182c29f01f73b27eb45353be1c68eb526d5649e11ad42beb7bc80fd62ffe')
PROBABILITY = ('data/image/lot/gacha_prob_ch.swf', '91d703414734532c480377f53427475dd5585972190ff678aab01d29c4f8b03f')
ITEM_FRAME = ('data/image/item_cardframe.swf', 'ccc9f157c5cabcf205d290a96911436882ff9b2942bde277ea53dd21baf1383e')
SOURCE_TEXT = REPO / 'app/client/src/view/LotView.as'
WEAPONS = {
    'item_b_a002.swf': 'd4308abc3c34d85fd0f9840a00ab7d54c2aa3925adb5d3cffc6f0a1ce2fdc3ed',
    'item_b_b002.swf': '3a95bef7cd446349e9dbb20f655631ba90ef076453d9932703dc68b79810f7b6',
    'item_b_c002.swf': '6dbae3101ab91a3259e7b2ab08ed45446b22fb23b6a39f916aebe2803193bd2b',
    'item_b_f001.swf': '615344dcb9b9b0ba2e97ae0ab13c4779f78422ee29f05c0613e65930418f0cb8',
    'item_b_g001.swf': 'aa3f3e4427d5afe944ad8e3feace095533f768e64217c9b776b89a8b15c59d5a',
    'item_b_h001.swf': '476e71fdf2b85f466defddd350abeab43d246a45de1e0c3360571bb302e8a1bc',
    'item_f_l000.swf': 'd0916d90abf2ab89f569255b0b58c0cddbaeef9c30258f528aa4af96eec47621',
    'item_f_m000.swf': 'bf126b72fc93f1f1be5adb3d3c8b5bed2c98b49cb4755f7f9018b1fff6a436ae',
    'item_f_n000.swf': '56981fced6e15e94e9c54ed440df15f73cad2aedb9f3b4bdee6eee50f62084cf',
    'item_f_o000.swf': 'd1150acd0afcd52a18e4d4eed7c1284175284741897ea1b93d5ff36af8f2047a',
    'item_f_p000.swf': 'c8c485c0884dd78a28f9b7dc487b03975c95619e21e5012542c82fa9381fc479',
    'item_f_zl00.swf': 'f1397c97e1633b1291d383c1dc1ded2e364208a2d9524970c84bbbac431d9a63',
    'item_f_zm00.swf': '9af46a938da3de2ba462569b77b5a8fefb29506f1f2ca0d5b48e0a64c6901808',
    'item_f_zn00.swf': '32702baa0e9e0213b34780e2030c3b51632740bc4caeb7ca184765756bcbd3a6',
    'item_f_zo00.swf': '059f81768a55a057c4bc6ec951126802fcb151798af7549e2a4c404df33a5ef4',
    'item_f_zp00.swf': '34d58cb8eb7723f16d1e8a54c5a9669154584b2c574fa4781c91d65c752fdf21',
}
EVENTS = {
    'card_ev_100.swf': 'bdf74d43abfbba00b4d1484a97591c5eac862dbe86bbbc369f97e645bec6e095',
    'card_ev_110.swf': 'e2ad6f0981fcb4eb782432777e4cfe357a2c87aba03e32c74110b650e3d9a66a',
    'card_ev_151.swf': 'b2dd37e81db079327227ad908897fb964bcb51c5c182b726e2a19821611cd270',
    'card_ev_170.swf': 'e237d923a32540f25c607138706cd4b4d332e93b3545439d71ea954aa96c39c1',
}
MASTER = {
    'ja/CharaCards.csv': 'e00131a052e3d10f75fc75d255bc82b6ea6e713a358957e6e4740b94b38d7b2b',
    'ja/AvatarItems.csv': '4621c7cf928cb37c289637cfc632f7dac7c1deb36e1bbdcc60fe88f143d936f9',
    'ja/AvatarParts.csv': '173518d3d7e1dcb75130ef1f1808d282bb5c4252c46d8bca2c7c5c3133eaa084',
    'ja/EventCards.csv': '24aadbc842d4afa79db2a883d1b50419d432e37e499a2b94add431824650a6f4',
    'ja/WeaponCards.csv': 'c51d4f917572442de1b81a692cf5f9503fc7be59af382155fd8be0f4e597876f',
    'ja/ActionCards.csv': '41459f8843718f36cfc46dc756dc2426fd0665331f4cafd3dd021bba756fdf89',
    'tcn/RareCardLots.csv': '50843df18479b456d5a46b1132d46057f33b235dd9eabecf21d6005aeca9c4fd',
}
TIERS = (('bronze', '銅', 1), ('silver', '銀', 3), ('gold', '金', 5))
GENRES = ('#ff0000', '#ffff00', '#00ff00', '#0000ff', '#ffffff')


class LotMovie(Movie):
    def __init__(self, assets, pin, swfdump):
        super().__init__(assets, Path(pin[0]).stem, swfdump, pin=pin)
        self.jpeg2 = {}
        xml = (node.attrib['id'] for node in self.root if kind(node) == 'DefineBitsJPEG2')
        payloads = (payload for code, payload in tags(self.source) if code == 21)
        for key, payload in zip(xml, payloads, strict=True):
            self.binary_ids[key] = unpack_from('<H', payload)[0]
            self.jpeg2[key] = payload[2:]

    def bitmap(self, bitmap_id):
        if bitmap_id in self.jpeg2:
            return Image.open(BytesIO(self.jpeg2[bitmap_id])).convert('RGBA')
        return super().bitmap(bitmap_id)


def master_rows(file):
    with checked_source(CSV, (file, MASTER[file])).open(encoding='utf-8-sig', newline='') as source:
        return list(DictReader(source))


def captions():
    source = SOURCE_TEXT.read_text(encoding='utf-8')
    rows = re.findall(r'CONFIG::LOCALE_TCN\s+private static const _TRANS_MSG[1-4]:String\s*=\s*"([^"]+)";', source)
    if len(rows) != 4:
        raise ValueError('Expected all four original Darkroom captions')
    return [line.replace(r'\n', '\n') for line in rows]


def extract(assets, output, swfdump, ffdec, font):
    output.mkdir(parents=True, exist_ok=True)
    if sha256(ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Expected JPEXS FFDec 26.6.0')
    manifest = {'assetRevision': REVISION, 'assetLicense': 'CC-BY-ND-4.0', 'provenance': {}}

    def save(file, image, x, y, pin, **details):
        data = png_bytes(image)
        (output / file).write_bytes(data)
        manifest['provenance'][file] = {'source': pin[0], 'sourceSha256': pin[1], 'sha256': sha256(data).hexdigest(), **details}
        return {'file': file, 'x': x, 'y': y, 'width': image.width, 'height': image.height}

    def vector(movie, file, placements, pin):
        pieces, shapes = authored_primitives(movie, placements, preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces)
        return save(file, image, x, y, pin, shapes=shapes)

    @cache
    def display(pin):
        return DisplayList(checked_source(assets, pin), swfdump)

    movie = LotMovie(assets, BASE, swfdump)
    _, root = next(timeline(movie.root))
    manifest['background'] = vector(movie, 'background.png', [row for row in root if not row.get('name', '').startswith('btn_')], BASE)
    movie2 = LotMovie(assets, PROBABILITY, swfdump)
    manifest['probability'] = vector(movie2, 'probability.png', next(timeline(movie2.root))[1], PROBABILITY)
    welcome, *tier_captions = captions()
    manifest['welcome'] = welcome
    manifest['eventFrames'] = {}
    frame_movie = display(ITEM_FRAME)
    for color in (3, 4, 7):
        frame = 8 + color
        raster = render(frame_movie, frame_movie.frame(frame_movie.movie, frame), (0, 0, 168, 240), skip=('rare',))
        manifest['eventFrames'][str(color)] = save(f'event-frame-{color}.png', raster, 0, 0, ITEM_FRAME, frame=frame)

    @cache
    def weapon(name):
        pin = (f'public/image/card_weapon/{name}', WEAPONS[name])
        source = checked_source(assets, pin)
        with TemporaryDirectory() as folder:
            run(['java', '-Xmx96m', '-jar', str(ffdec), '-format', 'frame:svg', '-select', '1', '-export', 'frame',
                 folder, str(source)], check=True, capture_output=True, timeout=15)
            svg = ElementTree.parse(Path(folder) / '1.svg').getroot()
        plane = svg[0]
        background = plane[0]
        if (background.tag.rsplit('}', 1)[-1] != 'rect' or background.get('width') != svg.get('width')
                or background.get('height') != svg.get('height')):
            raise ValueError(f'Expected the SWF stage background of {name}')
        plane.remove(background)
        # WeaponCardImage is embedded at (83,100), independently of the standalone SWF stage.
        svg.attrib.update(width='168', height='240', viewBox='-83 -100 168 240')
        ElementTree.register_namespace('', 'http://www.w3.org/2000/svg')
        raster = rasterize_svg(ElementTree.tostring(svg), 168, 240)
        box = raster.getbbox()
        if not box:
            raise ValueError(f'Empty authored weapon {name}')
        return save(f'weapon-{Path(name).stem}.png', raster.crop(box), *box[:2], pin, frame=1, rendererSha256=FFDEC_SHA256)

    @cache
    def event_icon(name, frame):
        pin = (f'public/image/card_event/{name}', EVENTS[name])
        data = display(pin)
        raster = render(data, data.frame(data.movie, frame), CARD_VIEW, skip=MARKS)
        frame_art = Image.open(REPO / 'source-login/battle-card-art/action-front.png').convert('RGBA')
        frame_art.alpha_composite(raster)
        return save(f'event-{Path(name).stem}-{frame}.png', frame_art, 56, 57, pin, frame=frame)

    source_tables = [{int(row['id']): row for row in master_rows(f'ja/{name}.csv')}
                     for name in ('AvatarItems', 'AvatarParts', 'EventCards', 'WeaponCards', 'CharaCards', 'ActionCards')]
    source_prizes = master_rows('tcn/RareCardLots.csv')
    manifest['tiers'] = []
    text = welcome + ''.join(tier_captions) + '稀有卡片抽獎恭喜您得到了「」您的命運會是···獎品已入庫。無法載入暗房資料。無法確認抽獎結果。'

    for index, ((key, label, cost), caption) in enumerate(zip(TIERS, tier_captions, strict=True)):
        node = movie.instance(f'btn_lot_{chr(ord("a") + index)}')
        records = [row.attrib for row in movie.symbol(node) if kind(row) == 'buttonRecord']
        up = next(row for row in records if row['states'] == 'up' and kind(movie.symbol(row)) != 'DefineSprite')
        over = next(row for row in records if 'over' in row['states'].split(','))
        glow = next(row for row in records if kind(movie.symbol(row)) == 'DefineSprite')
        up = vector(movie, f'{key}-up.png', [movie.offset(up, node)], BASE)
        over_layer = vector(movie, f'{key}-over.png', [movie.offset(over, node)], BASE)
        animation, shapes = authored_primitives(movie, [movie.offset(glow, node)], preserve_stroke_alpha=True)
        glow_image, x, y = rasterize(animation)
        # Sprite10 uses the same white geometry over 34 frames, with alpha .6→.2→.6.
        mask = glow_image.getchannel('A').point(lambda value: min(255, round(value / .6)))
        glow_image.putalpha(mask)
        glow_layer = save(f'{key}-glow.png', glow_image, x, y, BASE, shapes=shapes, normalizedAlpha=True, sourceFrames=34)
        exact = movie.offset(over, node)
        x0, y0, x1, y1 = bounds(movie.symbol(exact))
        _, _, _, _, dx, dy = swf_affine(exact['matrix'])
        hit = [(dx + x0) / TWIPS, (dy + y0) / TWIPS, (x1 - x0) / TWIPS, (y1 - y0) / TWIPS]

        raw = sorted((row for row in source_prizes if int(row['lot_kind']) == index), key=lambda row: int(row['order']))
        bins = [next(i for i, threshold in enumerate((200, 300, 400, 500, 600)) if int(row['order']) < threshold) for row in raw]
        prizes = []
        for item, row in enumerate(raw):
            article_kind, identifier, amount, visible = (int(row[field]) for field in ('article_kind', 'article_id', 'num', 'visible'))
            definition = source_tables[article_kind][identifier]
            name, description = definition['name_tcn'], definition['caption_tcn']
            category = bins[item]
            prize = {'kind': article_kind, 'id': identifier, 'amount': amount, 'visible': visible, 'order': int(row['order']),
                     'genre': category, 'start': item == 0 or bins[item - 1] != category,
                     'end': item == len(raw) - 1 or bins[item + 1] != category, 'name': name, 'caption': description}
            if article_kind == 4:
                prize['character'] = {'id': identifier, 'name': name, **{field: int(definition[field])
                                      for field in ('kind', 'level', 'hp', 'slot', 'ap', 'dp', 'rarity')}}
            if article_kind == 3:
                prize['icon'] = weapon(definition['image'])
            if article_kind == 2:
                data = source_tables[5][int(definition['event_no'])]
                prize['icon'] = event_icon(data['image'], int(data['u_value']))
                color = int(definition['color'])
                if color:
                    prize['color'] = color
                    prize['star'] = {'url': f'/source-login/card-art/star-{color}.png', 'x': 10, 'y': 9, 'width': 12, 'height': 12}
            text += name + description
            prizes.append(prize)
        # LotItemPreview's two pop/unshift steps move the last two entries ahead of the first group.
        manifest['tiers'].append({'key': key, 'label': label, 'cost': cost, 'caption': caption, 'colors': GENRES,
                                  'button': {'up': up, 'over': over_layer, 'glow': glow_layer, 'hit': hit},
                                  'prizes': prizes[-2:] + prizes[:-2]})

    if sha256(font.read_bytes()).hexdigest() != FONT_SHA:
        raise ValueError('Expected historical wt004.ttf')
    options = subset.Options()
    options.name_IDs += [0, 13, 14]
    original_font = subset.load_font(font, options)
    selected = subset.Subsetter(options=options)
    selected.populate(text=''.join(sorted(set(text))))
    selected.subset(original_font)
    original_font.flavor = 'woff'
    original_font.recalcTimestamp = False
    font_file = output / 'darkroom-mincho.woff'
    original_font.save(font_file)
    manifest['provenance'][font_file.name] = {'source': 'res/data/wt004.ttf', 'sourceSha256': FONT_SHA,
                                             'sha256': sha256(font_file.read_bytes()).hexdigest()}
    manifest['sourceTables'] = MASTER
    (output / 'index.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', required=True)
    parser.add_argument('--ffdec', required=True, type=Path)
    parser.add_argument('--mincho-font', required=True, type=Path)
    args = parser.parse_args()
    extract(args.assets, args.output, args.swfdump, args.ffdec, args.mincho_font)


if __name__ == '__main__':
    main()
