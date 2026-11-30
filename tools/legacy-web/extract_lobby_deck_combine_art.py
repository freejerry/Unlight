#!/usr/bin/env python3
"""Export the original TCN weapon synthesis panel, controls, and card faces."""

import argparse
from csv import DictReader
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from struct import pack, unpack_from
from subprocess import check_output
from tempfile import TemporaryDirectory
from zlib import crc32

from PIL import Image, ImageChops

from extract_battle_card_art import FFDEC_SHA256
from extract_character_card_art import DESCRIPTION_FONT_SHA, FONT_SHA, PROJECT, REVISION, font_subset
from extract_lobby_library_art import button_hit, button_records
from extract_quest_detail_art import (TWIPS, Movie, authored_primitives, nested_tags, png_bytes, rasterize,
                                     timeline, translation)
from extract_quest_hit_art import bits, swf_tag
from source_stage_art import tags


PINS = {
    'background': ('data/image/compo/compo_bg_ch.swf', 'a007f00ddd491d9e1562374e989a2cb6676d2ac80f7eb9606428829ffa6b9ecf'),
    'materials': ('data/image/compo/compo_detail_ch.swf', '7ad09466bf6e4875c4049687e5ed2265ae2344d9552279295f6569ab243903b8'),
    'result': ('data/image/compo/compo_result_ch.swf', '0cf961293db979bb37f26d72c0ffd13a4bc48dd968d8529990ba4df95eeb8c7b'),
    'marks': ('data/image/compo/compo_result_mark.swf', 'd280383c9784e3c2886a88798ada12ac1c42359fd7aae588f1e107b1b743da5e'),
    'combined': ('data/image/weapon_cardframe.swf', '1b5953c92d6e9e323a204b09ce5f96e0092935434a5d1e6a4522cd1468eea649'),
    'weaponPassive': ('data/image/icon_p_skill.swf', 'e864bcf19d715a59d25856c9fdd6b4b4cf3210c806fd3aa0505b7d88e1ef04be'),
    'levelUp': ('data/image/compo/compo_lvup.swf', 'f9ac1709e852afaa9812c16eba67ec7c76222be64c0471778e9419ed53c01d05'),
}

WEAPONS = {
    5000: ('item_b_m000.swf', 'f8f7676e9dae88ef72376b45dcb65bb3d0c8dc293fcf47cc7b5f69725291a060'),
    5025: ('item_b_n001.swf', '91d1cfa54abb63cca2157fae4a208b3b93058c76fc26a5ecab2950a9fea3dfb0'),
    7000: ('item_b_l000.swf', '985d62dc95832b9ff47b9f3d4ec0520e347bd66f08878664c48edab9b7f9bc87'),
    7001: ('item_b_l001.swf', 'f4052f5c715a3da70481b89e4613008e43fdb5ef1a50f1142a2eec4545d01238'),
    7002: ('item_b_l002.swf', 'c3cad8798c36fd7851a44318b2b4ef420181f2d987a360c178ca4e2abb587f6f'),
    7003: ('item_b_l003.swf', '52125d2eed2513febe8777677a7e18abf9a60c6229fc21fdb8a5a7f3b9bcf548'),
    7004: ('item_b_l100.swf', '88fd5c8fad7ed24c8bcc044189429301fe5749f6457662d37e01814e98630197'),
    7005: ('item_b_l101.swf', '45c58f75b4d62c9bc1fa09ace438d37f3040abf246abb1aa5ee701ec29156d81'),
    9000: ('item_b_y031.swf', '2f305437d7f8f3ca83408cb982b3617200b018a6eff555d16e1aa09843b3df70'),
    9001: ('item_b_y041.swf', 'c1cc6f8dc7d5107d2649c475b82c0644e01d8048cbdf075deb68ad06c07eb957'),
    9002: ('item_b_y051.swf', '243585a35bd6e4bbeff6ac064467c2d37c4a8918e024f1c41ea27b52becef5cb'),
    9003: ('item_b_y021.swf', 'fdc7d22202b600c84398c71c6bcd59d3287698c0eb5a1df0c323fc1408169ccc'),
    9004: ('item_b_y011.swf', 'f828dcbbeb2a5e3e869c2a9e95a5e84a8573f9bdabffda6b018455784fba6cc8'),
    9005: ('item_b_y001.swf', '3aec9a9b67cf5d65e13b19428878444449ddb4da1d788d4a20f66892c12582b9'),
}

CREST_MATERIALS = (6001, 6003)
CREST_CASES = Path('app/server/data/csv/tcn/CombineCases.csv')
CREST_CASES_SHA = 'a1ec7668fdcd968ab1ae5dd24648a6b3ec15577aa4abbd35ddbb691cb288a426'
CREST_WEAPONS = {
    6001: ('item_b_k001.swf', 'e10f42f8bd7cfc3fd030f32c0bbaa843b549d79a31c11620847175fbb5925251'),
    6003: ('item_b_k003.swf', '9dabd15c6eb222cd70a248ecd833c58ffb035e7ce941a730c5b2c717a46078fe'),
    10000: ('item_b_z001.swf', '02d8c93c6e033ff4e73a50b5710aee27aeb6dd92723ccd8ba713fd22de391aeb'),
    10001: ('item_b_z002.swf', 'a98b49deaeddf33ce366928b4f11bb0be6ad31d652d43f4c34ecd22010db90d5'),
    10002: ('item_b_z003.swf', '8f2e0a3cfd6e5ceb9fef3a44b9cb331194afb276e9b77504c749a987d4500622'),
    10003: ('item_b_z004.swf', 'aa9b2be2adaf8ce5de3382d2b30de9033baabbc643c5e94ce2bb6b7ffc63e5cf'),
    10004: ('item_b_z005.swf', 'e59987c5f58e89d878f456f6b587d9bafa8b01efdd59f74b58260b8d5ccf4c0b'),
    10005: ('item_b_z006.swf', '46aeb8e0d6bdd9d67235dd0ec4acbca50f0ab0a39b5500fb81bebdf5f3816eec'),
    10006: ('item_b_z007.swf', '23a7fb612eae9739f13711113134e3d53359ea1339046a417242730abc786332'),
    10007: ('item_b_z008.swf', '0e18899808e604114acaec1c3b833b2e82c5e0e728727219a0f03b6f234824d2'),
    10008: ('item_b_z009.swf', 'a56d99a01ac53361afc602f59aa8966c49b2567878eddd37ed36b31e61feb3bb'),
    10009: ('item_b_z010.swf', '87e0bf6b3412adb0512d3a12e59a6ec16b74f02875b28bce1bb32a49eeb8059a'),
    10012: ('item_b_z013.swf', '587ba78d0f40e3be92ea35550cee81bba0d3b8d6c1d5aec458607fffddef168c'),
    10013: ('item_b_z014.swf', '9df10fe3d5ce63ec593f36130a33648270028a08c055d1b34f5ae6db44c4abca'),
    10016: ('item_b_z017.swf', 'caaa8e99477bae654e2ce01718c61d1156152370d85a89ba85802238b7d83b5b'),
    10017: ('item_b_z018.swf', '2bad781952beee72300df3be7ccae5fca0a62142ac718df7748d4483aacfea5b'),
    10018: ('item_b_z019.swf', '38ff93a14649b5e669a38a4e6d4888bd968a2f4179cc3ae781b5a25c7b1cee67'),
    10020: ('item_b_z021.swf', 'af02ca7dbf826541d86906452b8ba9e92fdab815605e1f9e690da340b04779d5'),
    10021: ('item_b_z022.swf', '7af416fe94996436b1e500b85f46d4aaa2d60c36986ae235cd2cbef38c19ea79'),
    10023: ('item_b_z024.swf', '54791ffe93aac8a2d9fc969e857eb0fab46e7de6df3381b6a62db3b495a6c252'),
    10024: ('item_b_z025.swf', 'e21d6e7e09de2da83fc4950df444cf209de616000f6e350a0d02d1ad1b57c6e6'),
    10025: ('item_b_z026.swf', '30d991a78449e2e96f04fa30d361a6dc42e6a811a8cc28589be6d6407967d5fc'),
    10028: ('item_b_z029.swf', 'e4438741141111d0cefd0b372323a52b9ff7b12e0e9597c3534030038f23be4d'),
    10029: ('item_b_z030.swf', 'e24b198574fee67ec1640e34d38ab069efef06207984ccd79792fef8d94c49b6'),
    10030: ('item_b_z031.swf', 'a8de381793762772312a9c69b690df8fbad7919d6160ad26fd28ae400ddae47b'),
    10031: ('item_b_z032.swf', '56e6da04e14edc77355ea0b7ef6e2978edc028fe3db6f71f52a1506ea7c3b005'),
    10032: ('item_b_z033.swf', 'e7d2e632754dd8d30367568f49531e39f58331939e8946635edca8d7708449d8'),
    10034: ('item_b_z035.swf', '8844311be9a4c82620531e1bc0c354cf15f2aef3e5ca47b2fd6af111feb1cb12'),
    10035: ('item_b_z036.swf', '534ebac6e2122823d93a98ce4bb88d3c799fefa155969740e94d9826e66b2a13'),
    10036: ('item_b_z037.swf', '8e3a5ec40f59ff8c2e1ef752e9880224f49091b06745892b3aae11d12c9829da'),
    10038: ('item_b_z039.swf', '2c98a43271674c690508e55334ec1fe0d6899b978e0ab52d22c0478e75c15a84'),
    10039: ('item_b_z040.swf', '7f603a537b8e2851aa2a40c56838eab5b97e92a42615767e1b05f42b74e99bc5'),
    10041: ('item_b_z042.swf', '7a4650006ab5b8fac6cbd9667cb83734e4600ddbd533ee77fa3db434d0b40994'),
    10042: ('item_b_z043.swf', '4db18638620b191ab137edc86aa1592a70db982ad304a65c04b61e1ae8b1fcfa'),
    10043: ('item_b_z044.swf', 'fc7a9f095a2f7af513f538d180c7e53744869ff97c08adff5b9897628b53600f'),
    10045: ('item_b_z046.swf', '35cec82daba2bd8a7a546aab9894ceb5a00ee863ad2a22f6d8efa80d5dd657de'),
    10047: ('item_b_z048.swf', '890425920bca3bc3cf34ebc928c44d3fbef9fc4462cf5751e1534647884cf499'),
    10049: ('item_b_z050.swf', 'fa839af297471082b24dfa7a42eecc70c90094a89e0cf3cbb1d5008c7def486b'),
    10050: ('item_b_z051.swf', 'c0b794852d057b5903f01c4e33c80722053fab85bf511e5a678528199d5ff5eb'),
    10051: ('item_b_z052.swf', 'e4cc2792abf227f7a7c2db545f207598a39a3151adb0f58723f3ad4e471f150d'),
    10052: ('item_b_z053.swf', '9fd9ab36478cc1f91e09d2e879e14c107195d3b9f857bb720a25c7eeb665015f'),
    10053: ('item_b_z054.swf', 'ac3630b0d0a6034473a1bddc6342717115106d29f5dd102e6eb0d21c473ed0a9'),
    10054: ('item_b_z055.swf', '1f1126010545c39e08e78f0e31385a8b214c9150bad98d30e9f9451d88456214'),
    10055: ('item_b_z056.swf', 'fe3e5b5a903078215658931b6ce694303ec66d41ffec4a4554fa9bc9e55f8f92'),
    10056: ('item_b_z057.swf', '671bb12a3e49420259340d58e5691575d8eb4eacc28f525828345bffdffa4f7f'),
    10058: ('item_b_z059.swf', 'a30c130e8c3883921b3a306fb3865b66fe343dd9c565a01d2fc60df9c45ce162'),
    10059: ('item_b_z060.swf', 'ca47555fee36a288e166819a35eaf3709751fd447de37b574dd708ce0dede256'),
    10060: ('item_b_z061.swf', '0e48428485d271bbe768bb93a91ea153c1e16782ed0176fc4092cdaa5b76d8ec'),
    10061: ('item_b_z062.swf', '1a19174f266a4341070243466013b57c338883d0bed58b65e2c9bcdf59805bcf'),
    10062: ('item_b_z063.swf', '38e796656b84462c081cded16b7da11af8d64c9d6aaa0e42c467b4db22f2bcf0'),
    10064: ('item_b_z065.swf', 'b2a3e552ec2cac5ce842d6f35183df59958260c8e39290b33b04ed0a732a4393'),
    10066: ('item_b_z067.swf', 'd1178c366a8a174b7b35414c745c1030d6d360060058b343b4af9add6dfa602d'),
    10067: ('item_b_z068.swf', 'b44826d03c6c5532acf256b3ab0feca38ba7b8567d1ed2130efd037d595640bb'),
    10068: ('item_b_z069.swf', '8b4d40ad9dca9f0d070bb35dd2eaa9f09e16ea9978885d7fd38f035a0d676726'),
    10070: ('item_b_z071.swf', '2f83da659b4ec87259146afd2b80153f8dae37d8e9b443cd7bc18f2f2722da21'),
    10071: ('item_b_z072.swf', '8912929796e83a3c4bf38dcd37618038e6541e1ae786434d6336835f5239125b'),
    10072: ('item_b_z073.swf', '939b248151517945972774bf4cea7440a16e87558345c882d12068727b352609'),
    10074: ('item_b_z075.swf', '274ff9ff198068d180532c26fd2038fccddee6b379c6b87f64d2521aad694709'),
    10075: ('item_b_z076.swf', 'b6050ba4b03215ddd78e3b44f21831d17379d48cbaef0891cbf43244b4d58aa2'),
}
WEAPONS.update(CREST_WEAPONS)

MATERIAL_AREA_Y = 430
CARD_SIZE = (168, 240)
ICON_ORIGIN = (83, 100)  # WeaponCardClip._IMAGE_X/Y.
INNATE_ORIGIN = (4, 152)  # WeaponCardClip._ICON_X_LIST[0] and _ICON_Y.
PASSIVE_CARD_ORIGINS = (INNATE_ORIGIN, (52, 152), (100, 152))
LEVEL_UP_STOP = 50  # MainTimeline AS3 frame script.
LEVEL_UP_SPARKLE_STOPS = {12: 13, 21: 15}  # Linked sparkle child and parent AS3 frame scripts.
LEVEL_UP_X = -100  # CombineResultExp._LV_IMG_X.
FRAME_RATE = 24


def crest_recipe():
    source = PROJECT / CREST_CASES
    digest = sha256(source.read_bytes()).hexdigest()
    if digest != CREST_CASES_SHA:
        raise ValueError('Original TCN crest recipes changed')
    with source.open(encoding='utf-8-sig', newline='') as stream:
        cases = [row for row in DictReader(stream) if row['limited'] == '600']

    def outputs(crest, condition, priority):
        return sorted({int(row['combined_w_id']) for row in cases if row['weapon_card_id'] == str(crest)
                       and row['requirement'] == condition and row['priority'] == str(priority)})

    mars, haumea = CREST_MATERIALS
    single = {crest: outputs(crest, '{:base=>[9000..11000]}', 0) for crest in CREST_MATERIALS}
    dual = outputs(mars, '{:add=>[[6003]]}', 5)
    if dual != outputs(haumea, '{:add=>[[6001]]}', 5):
        raise ValueError('Original TCN dual crest recipes must have symmetric outputs')
    if set(CREST_WEAPONS) != set(CREST_MATERIALS).union(*single.values(), dual):
        raise ValueError('Crest asset coverage differs from the authored TCN output pools')
    return {'materialIds': list(CREST_MATERIALS), 'singleOutputIds': single, 'dualOutputIds': dual,
            'source': CREST_CASES.as_posix(), 'sourceSha256': digest}


def export_swf(source, viewport, records, frame_count):
    rect = [edge * TWIPS for edge in viewport]
    edge_bits = max(abs(edge) for edge in rect).bit_length() + 1
    body = bits([(edge_bits, 5), *((edge, edge_bits) for edge in rect)]) + pack('<HH', FRAME_RATE * 256, frame_count)
    body += b''.join(swf_tag(kind, data) for kind, data in records) + swf_tag(0)
    return b'FWS' + source.read_bytes()[3:4] + pack('<I', len(body) + 8) + body


def icon_export_viewport(source):
    # Export the original root frame with the WeaponCardClip registration instead
    # of its preview viewport. This retains all authored transforms around (0,0).
    x, y = ICON_ORIGIN
    width, height = CARD_SIZE
    records = list(tags(source))
    if sum(kind == 1 for kind, _ in records) != 1:
        raise ValueError(f'Expected a single original weapon icon frame in {source.name}')
    return export_swf(source, (-x, width - x, -y, height - y), records, 1)


def combined_frame_viewport(source, sprite_id, base_max):
    records = list(tags(source))
    index = next(index for index, (kind, data) in enumerate(records)
                 if kind == 39 and unpack_from('<H', data)[0] == sprite_id)
    _, sprite = records[index]
    # CardFrame calls gotoAndStop(baseMax) on the nested movie. Replay its
    # display-list operations into one frame for the static exporter.
    body = bytearray(pack('<HH', sprite_id, 1))
    remaining = base_max
    for kind, data in nested_tags(sprite):
        if kind == 1:
            remaining -= 1
            if not remaining:
                break
        elif kind in (26, 28):
            body.extend(swf_tag(kind, data))
        else:
            raise ValueError(f'Unexpected operation in original weapon cap sprite {sprite_id}')
    if remaining:
        raise ValueError(f'Original weapon cap sprite {sprite_id} lacks frame {base_max}')
    records[index] = (39, bytes(body) + swf_tag(1) + swf_tag(0))
    width, height = CARD_SIZE
    return export_swf(source, (0, width, 0, height), records, 1)


def render_frames(source, directory, ffdec, selection):
    check_output(['java', '-Djava.awt.headless=true', f'-Duser.home={directory}', '-Xms8m', '-Xmx96m',
                  '-XX:ActiveProcessorCount=2', '-jar', ffdec, '-ignorebackground', '-select', selection,
                  '-onerror', 'abort', '-format', 'frame:png', '-export', 'frame', directory, source])


def render_frame(source, directory, ffdec):
    render_frames(source, directory, ffdec, '1')
    with Image.open(directory / '1.png') as image:
        frame = image.convert('RGBA')
    if frame.size != CARD_SIZE or not frame.getbbox():
        raise ValueError(f'Unexpected original weapon raster for {source.name}')
    return frame


def hold_sparkle(data):
    sprite, frame_count = unpack_from('<HH', data)
    stop = LEVEL_UP_SPARKLE_STOPS.get(sprite)
    if stop is None:
        return data
    if not stop <= frame_count <= LEVEL_UP_STOP:
        raise ValueError(f'Unexpected original Level Up sparkle duration for sprite {sprite}')

    # The static exporter does not execute stop() actions. Duplicate the stopped
    # display-list hold in this scratch SWF before rendering the root frames.
    body = bytearray(pack('<HH', sprite, LEVEL_UP_STOP))
    remaining = stop
    for kind, payload in nested_tags(data):
        body.extend(swf_tag(kind, payload))
        if kind == 1:
            remaining -= 1
            if remaining == 0:
                break
    if remaining:
        raise ValueError(f'Level Up sparkle stopped outside the authored sprite {sprite}')
    body.extend(swf_tag(1) * (LEVEL_UP_STOP - stop))
    return bytes(body) + swf_tag(0)


def render_level_up(source, ffdec):
    records = [(kind, hold_sparkle(data) if kind == 39 else data) for kind, data in tags(source)]
    frame_indices = [index for index, (kind, _) in enumerate(records) if kind == 1]
    if len(frame_indices) != 80:
        raise ValueError('Unexpected original Level Up root timeline')
    records = records[:frame_indices[LEVEL_UP_STOP - 1] + 1]
    # The left source marker is outside the 760px stage after the authored x offset.
    width, height = 760, 680
    viewport = (-LEVEL_UP_X, width, 0, height)
    with TemporaryDirectory() as scratch:
        directory = Path(scratch)
        render_source = directory / source.name
        render_source.write_bytes(export_swf(source, viewport, records, LEVEL_UP_STOP))
        render_frames(render_source, directory, ffdec, f'1-{LEVEL_UP_STOP}')
        paths = [directory / f'{number}.png' for number in range(1, LEVEL_UP_STOP + 1)]
        boxes = []
        for path in paths:
            with Image.open(path) as raw:
                if raw.mode != 'RGBA' or raw.size != (width + LEVEL_UP_X, height):
                    raise ValueError(f'Unexpected original Level Up raster dimensions for frame {path.name}')
                if box := raw.getbbox():
                    boxes.append(box)
        crop = (min(box[0] for box in boxes), min(box[1] for box in boxes),
                max(box[2] for box in boxes), max(box[3] for box in boxes))
        frames = []
        for path in paths:
            with Image.open(path) as raw:
                frames.append(raw.crop(crop))
    return frames, crop[:2]


def one_shot_apng(frames):
    artwork, holds = [], []
    for frame in frames:
        if artwork and not ImageChops.difference(artwork[-1], frame).getbbox(alpha_only=False):
            holds[-1] += 1
        else:
            artwork.append(frame)
            holds.append(1)
    buffer = BytesIO()
    artwork[0].save(buffer, format='PNG', save_all=True, append_images=artwork[1:], loop=1,
                    duration=[hold * 1000 / FRAME_RATE for hold in holds], disposal=0, blend=0, optimize=True)
    data = buffer.getvalue()
    result = bytearray(data[:8])
    cursor = 8
    frame = 0
    while cursor < len(data):
        size, = unpack_from('>I', data, cursor)
        end = cursor + size + 12
        chunk = data[cursor + 4:cursor + 8]
        if chunk == b'fcTL':
            control = data[cursor + 8:end - 4]
            control = control[:20] + pack('>HH', holds[frame], FRAME_RATE) + control[24:]
            result.extend(pack('>I', size) + chunk + control + pack('>I', crc32(chunk + control)))
            frame += 1
        else:
            result.extend(data[cursor:end])
        cursor = end
    with Image.open(BytesIO(result)) as animation:
        if frame != len(artwork) or animation.n_frames != len(artwork) or animation.info.get('loop') != 1:
            raise ValueError('Unexpected original Level Up encoded animation length')
        for index, original in enumerate(artwork):
            animation.seek(index)
            if animation.tobytes() != original.tobytes():
                raise ValueError(f'APNG changed the original Level Up frame {index + 1}')
    return bytes(result)


def shared_layer(directory, layer, *, dy=0):
    return {**layer, 'file': f'/source-login/{directory}/{layer["file"]}', 'y': layer['y'] + dy}


def added_passive_catalog():
    tables = [('app/client/lib/Const.as', 'CMB_PASSIVE_SET:Array'),
              ('app/server/src/model/chara_card_slot_inventory.rb', 'COMB_PASSIVE_SET')]
    entries, provenance = [], []
    for path, name in tables:
        data = (PROJECT / path).read_bytes()
        array = re.search(fr'{re.escape(name)}\s*=\s*\[(.*?)^\s*\]', data.decode('utf-8'), re.M | re.S)
        if not array:
            raise ValueError(f'Missing original added passive table {name}')
        triples = re.findall(r'\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]', array[1])
        entries.append([tuple(map(int, triple)) for triple in triples])
        provenance.append({'source': path, 'sourceSha256': sha256(data).hexdigest(), 'table': name})
    if not entries[0] or entries[0] != entries[1]:
        raise ValueError('Original Flash and Ruby added passive tables disagree')
    return [skill for skill, _, _ in entries[0]], provenance


def synthesis_fonts(source, output, files, added_skills, added_sources):
    master = Path('app/server/data/csv/ja/WeaponCards.csv')
    csv = PROJECT / master
    card_ids = {1, *WEAPONS}
    artwork = {1: 'item_b_a000.swf', **{key: name for key, (name, _) in WEAPONS.items()}}
    glyphs = set(range(32, 127))
    with csv.open(encoding='utf-8-sig', newline='') as source_rows:
        rows = {int(row['id']): row for row in DictReader(source_rows)}
    for card_id in card_ids:
        row = rows[card_id]
        if row['image'] != artwork[card_id]:
            raise ValueError(f'Original synthesis icon reference changed for weapon {card_id}')
        for field in ('name', 'caption'):
            glyphs.update(ord(char) for char in row[f'{field}_tcn'] or row[field] if char.isprintable())
    text_sources = [{'source': master.as_posix(), 'sourceSha256': sha256(csv.read_bytes()).hexdigest(),
                     'cardIds': sorted(card_ids), 'fields': ['name_tcn', 'caption_tcn', 'passive_id']}]
    restrictions = {int(rows[card_id]['restriction']) for card_id in WEAPONS if rows[card_id]['restriction']}
    charactors = csv.with_name('Charactors.csv')
    with charactors.open(encoding='utf-8-sig', newline='') as source_rows:
        names = {int(row['id']): row['name_tcn'] for row in DictReader(source_rows)}
    for restriction in restrictions:
        glyphs.update(map(ord, names[restriction]))
    text_sources.append({'source': charactors.relative_to(PROJECT).as_posix(),
                         'sourceSha256': sha256(charactors.read_bytes()).hexdigest(),
                         'characterIds': sorted(restrictions), 'fields': ['name_tcn']})
    labels = {
        'CombineSetClip': ('所持數x',),
        'CombineResultExp': ('剩餘:',),
        'CombineResult': (
            '專用武器', 'Parameter Up!!', '變成__TXT__了！', '全合成參數提昇了__PRM__！',
            '合成參數的最大值提昇了__PRM__！',
        ),
    }
    for name, source_labels in labels.items():
        script = PROJECT / f'app/client/src/view/scene/edit/{name}.as'
        data = script.read_bytes()
        for label in source_labels:
            if label.encode() not in data:
                raise ValueError(f'Original synthesis label changed in {script.name}')
            glyphs.update(map(ord, label))
            text_sources.append({'source': script.relative_to(PROJECT).as_posix(),
                                 'sourceSha256': sha256(data).hexdigest(), 'text': label})
    passive_ids = {int(rows[card_id]['passive_id']) for card_id in card_ids if rows[card_id]['passive_id']}
    passive_ids.update(added_skills)
    passive_master = csv.with_name('PassiveSkills.csv')
    caption_glyphs = set()
    with passive_master.open(encoding='utf-8-sig', newline='') as source_rows:
        passives = {int(row['id']): row for row in DictReader(source_rows)}
    for passive_id in passive_ids:
        row = passives[passive_id]
        name = row['name_tcn'] or row['name']
        # Ruby expands the localized placeholders; the result Text replaces the first |.
        caption = row['caption_tcn'] or row['caption']
        caption = caption.replace('__POW__', row['pow']).replace('__NAME__', name.replace('+', ''))
        glyphs.update(map(ord, name))
        caption_glyphs.update(ord(char) for char in caption.replace('|', '\n', 1) if char.isprintable())
    passive_source = {
        'source': passive_master.relative_to(PROJECT).as_posix(),
        'sourceSha256': sha256(passive_master.read_bytes()).hexdigest(),
        'passiveIds': sorted(passive_ids),
    }
    text_sources.append({**passive_source, 'fields': ['name_tcn']})
    text_sources.extend(added_sources)

    def publish(filename, font, source_name, digest, coverage, corpus):
        data, provenance = font_subset(font, filename, source_name, digest, coverage, corpus)
        if provenance['missingGlyphs']:
            raise ValueError(f'Original synthesis font lacks {provenance["missingGlyphs"]}')
        provenance['licenseFile'] = '../card-art/FONT-LICENSE.txt'
        (output / filename).write_bytes(data)
        files[filename] = provenance
        return filename

    return {
        'file': publish('synthesis-mincho.woff', source, 'wt004.ttf', FONT_SHA, glyphs, text_sources),
        'captionFile': publish(
            'synthesis-passive-caption.woff', source.with_name('cwming.ttf'), 'cwming.ttf', DESCRIPTION_FONT_SHA,
            caption_glyphs,
            [{**passive_source, 'fields': ['caption_tcn', 'name_tcn', 'pow']}, *added_sources],
        ),
    }


def extract(assets, output, swfdump, mincho_font, ffdec):
    if sha256(ffdec.read_bytes()).hexdigest() != FFDEC_SHA256:
        raise ValueError('Expected ffdec.jar from the JPEXS 26.6.0 release')
    recipe = crest_recipe()
    output.mkdir(parents=True, exist_ok=True)
    files = {}

    def load(pin):
        return Movie(assets, Path(pin[0]).stem, swfdump, pin=pin, dump_options=())

    def publish(name, movie, image, x, y, *, encoded=None, **selectors):
        file = f'{name}.png'
        data = png_bytes(image) if encoded is None else encoded
        (output / file).write_bytes(data)
        files[file] = {'source': movie.path.as_posix(), 'sourceSha256': movie.digest, **selectors,
                       'sha256': sha256(data).hexdigest()}
        return {'file': file, 'x': round(x, 4), 'y': round(y, 4), 'width': image.width, 'height': image.height}

    def draw(name, movie, nodes, **selectors):
        pieces, shapes = authored_primitives(movie, nodes, preserve_stroke_alpha=True)
        image, x, y = rasterize(pieces)
        return publish(name, movie, image, x, y, sourceShapes=shapes,
                       sourceBitmaps=sorted({part.bitmap_id for part in pieces if part.bitmap_id is not None}),
                       **selectors)

    def button(name, movie, node, frame):
        record_sets = {}
        skins = {}
        for state in ('up', 'over', 'down'):
            records = button_records(movie, node, state)
            if not records:
                raise ValueError(f'Missing {state} state for original synthesis control {name}')
            same = next((key for key, layers in record_sets.items() if layers == records), None)
            if same:
                skins[state] = skins[same]
                files[skins[state]['file']]['sourceStates'].append(state)
                continue
            skins[state] = draw(f'{name}-{state}', movie, [node | {'buttonState': state}],
                                 sourceInstance=node['name'], sourceFrame=frame,
                                 sourceButton=movie.original_id(node), sourceStates=[state])
            record_sets[state] = records
        return dict(skins, hit=button_hit(movie, node))

    movies = {name: load(pin) for name, pin in PINS.items()}
    background = movies['background']
    weapon_board = list(timeline(background.root))[1][1]
    backdrop_depths = {'1', '2', '4'}
    backdrop = [node for node in weapon_board if node['depth'] in backdrop_depths]
    layers = {'background': draw('synthesis-background', background, backdrop, sourceFrame=2,
                                  sourceDepths=[1, 2, 4])}
    submit = next(node for node in weapon_board if node.get('name') == 'btn_comp')
    buttons = {'combine': button('combine', background, submit, 2)}

    detail = movies['materials']
    detail_parent = detail.instance('compo_detail')
    detail_frame, detail_nodes = detail.frame(detail_parent, 1)
    placement = {'matrix': f't0,{MATERIAL_AREA_Y * TWIPS}'}
    detail_nodes = [detail.offset(node, placement) for node in detail_nodes]
    layers['materials'] = draw('synthesis-materials', detail, [node for node in detail_nodes if not node.get('name')],
                               sourceInstance='compo_detail', sourceSprite=detail.original_id(detail_parent),
                               sourceFrame=detail_frame, sourceStageOffset=[0, MATERIAL_AREA_Y])
    named = {node['name']: node for node in detail_nodes if node.get('name')}
    buttons['reset'] = button('reset', detail, named['btn_reset'], detail_frame)

    def quantity(name, suffix, artwork=None):
        nodes = [named[f'btn_{letter}_{suffix}'] for letter in 'abcde']
        artwork = nodes[0] if artwork is None else artwork
        symbol = detail.original_id(artwork)
        if any(detail.original_id(node) != symbol for node in nodes):
            raise ValueError(f'Original synthesis quantity control is no longer the same symbol for {name}')
        return nodes

    up_nodes = quantity('increase', '1_u')
    down_nodes = quantity('decrease', '1_d')
    ten_up_nodes = quantity('increaseTen', '10_u', up_nodes[0])
    ten_down_nodes = quantity('decreaseTen', '10_d', down_nodes[0])
    up_art = button('quantity-increase', detail, up_nodes[0], detail_frame)
    down_art = button('quantity-decrease', detail, down_nodes[0], detail_frame)

    def repeat_button(art, origin, nodes):
        origin_x, origin_y = translation(origin['matrix'])
        placements = []
        for node in nodes:
            x, y = translation(node['matrix'])
            layers = {state: dict(skin, x=round(skin['x'] + (x - origin_x) / TWIPS, 4),
                                  y=round(skin['y'] + (y - origin_y) / TWIPS, 4))
                      for state, skin in art.items() if state != 'hit'}
            placements.append(dict(layers, hit=button_hit(detail, node)))
        return placements

    buttons['quantity'] = {
        'increase': repeat_button(up_art, up_nodes[0], up_nodes),
        'decrease': repeat_button(down_art, down_nodes[0], down_nodes),
        'increaseTen': repeat_button(up_art, up_nodes[0], ten_up_nodes),
        'decreaseTen': repeat_button(down_art, down_nodes[0], ten_down_nodes),
    }

    result = movies['result']
    result_nodes = next(timeline(result.root))[1]
    layers['result'] = draw('synthesis-result', result, [node for node in result_nodes if node['depth'] == '1'],
                            sourceFrame=1, sourceDepth=1)
    buttons['resultOk'] = button('result-ok', result, result.instance('btn_ok'), 1)

    def result_slot(name):
        node = result.instance(name)
        frame, contents = result.frame(node, 1)
        return draw(f'result-{name.replace("_", "-")}', result, contents, sourceInstance=name,
                     sourceSprite=result.original_id(node), sourceFrame=frame)

    result_slots = {'normal': [result_slot(f'skill_{letter}') for letter in 'abc'],
                    'unique': result_slot('skill_u')}
    marks = movies['marks']
    mark_frames = list(timeline(marks.root))
    result_marks = {name: draw(f'result-mark-{name}', marks, mark_frames[number - 1][1], sourceFrame=number)
                    for number, name in enumerate(('up', 'down', 'plus'), 1)}

    growth_directory = 'lobby-deck-growth-art'
    growth = json.loads((PROJECT / 'source-login' / growth_directory / 'index.json').read_text())
    layers['numbers'] = shared_layer(growth_directory, growth['layers']['numbers'], dy=MATERIAL_AREA_Y - 304)
    layers['presentation'] = shared_layer(growth_directory, growth['layers']['result'])
    buttons['presentationOk'] = {state: shared_layer(growth_directory, item) if state != 'hit' else item
                                 for state, item in growth['buttons']['ok'].items()}

    combined = movies['combined']
    combined_nodes = next(timeline(combined.root))[1]
    max_node = next(node for node in combined_nodes if node.get('name') == 'max')
    # Use the pinned renderer for the authored LINESTYLE2 paths and stroke caps.
    renderer = {'renderer': 'JPEXS FFDec 26.6.0', 'rendererSha256': FFDEC_SHA256}
    combined_frames = {}
    max_sprite = combined.original_id(max_node)
    for base_max in range(2, 6):
        with TemporaryDirectory() as scratch:
            directory = Path(scratch)
            source = directory / combined.source.name
            source.write_bytes(combined_frame_viewport(combined.source, max_sprite, base_max))
            frame = render_frame(source, directory, ffdec)
        combined_frames[base_max] = publish(f'combined-frame-max{base_max}', combined, frame, 0, 0, sourceFrame=1,
                                            sourceNestedFrames={'max': base_max}, **renderer)

    shop_directory = 'lobby-shop-art'
    shop = json.loads((PROJECT / 'source-login' / shop_directory / 'index.json').read_text())
    icons = {'item_b_a000.swf': shared_layer(shop_directory, shop['weapons']['item_b_a000.swf'])}
    for card_id, (filename, digest) in WEAPONS.items():
        icon = load((f'public/image/card_weapon/{filename}', digest))
        with TemporaryDirectory() as scratch:
            directory = Path(scratch)
            source = directory / filename
            source.write_bytes(icon_export_viewport(icon.source))
            frame = render_frame(source, directory, ffdec)
        left, top, right, bottom = frame.getbbox()
        if left == 0 or top == 0 or right == frame.width or bottom == frame.height:
            raise ValueError(f'Original synthesis icon {filename} extends outside its card viewport')
        piece = frame.crop((left, top, right, bottom))
        icons[filename] = publish(f'weapon-{card_id}', icon, piece, left - ICON_ORIGIN[0], top - ICON_ORIGIN[1],
                                  sourceFrame=1, sourceWeaponId=card_id, sourceCardOrigin=ICON_ORIGIN, **renderer)
    # A master passive makes WeaponCardClip call changePassiveNo(0), whose
    # WeaponCardPassiveSkillIcon timeline selects frame 1 without a use count.
    passive = movies['weaponPassive']
    passive_frames = list(timeline(passive.root))
    _, innate_nodes = passive_frames[0]
    innate = draw('weapon-passive-innate', passive, innate_nodes, sourceFrame=1, sourceCardOrigin=INNATE_ORIGIN)
    added_skills, added_sources = added_passive_catalog()
    if len(passive_frames) < len(added_skills) + 1:
        raise ValueError('Original weapon icon timeline is missing an added passive frame')
    # Flash passes (packed pass + 1) to changePassiveNo, then stops at (number + 1).
    added = {str(index): draw(f'weapon-passive-added-{index}', passive, passive_frames[index + 1][1],
                             sourceFrame=index + 2, sourcePassivePass=index, sourcePassiveSkillId=skill,
                             sourceCardOrigins=PASSIVE_CARD_ORIGINS)
             for index, skill in enumerate(added_skills)}
    card = {'normalFrame': shared_layer(shop_directory, shop['cardFrames']['0']),
            'frames': combined_frames, 'icons': icons, 'passiveIcons': {'innate': innate, 'added': added},
            'width': CARD_SIZE[0], 'height': CARD_SIZE[1]}

    level_up = movies['levelUp']
    frames, (x, y) = render_level_up(level_up.source, ffdec)
    animation = publish('synthesis-level-up', level_up, frames[0], x, y, encoded=one_shot_apng(frames),
                        sourceFrames=[1, LEVEL_UP_STOP], sourceFrameRate=FRAME_RATE,
                        sourceNestedStopFrames=LEVEL_UP_SPARKLE_STOPS, sourceStageOffset=[LEVEL_UP_X, 0], **renderer)
    animation.update(frames=LEVEL_UP_STOP, frameRate=FRAME_RATE)

    manifest = {'assetRevision': REVISION, 'assetRepository': 'https://github.com/ni-light/Unlight-Images',
                'assetLicense': 'CC-BY-ND-4.0', 'stage': [760, 680], 'layers': layers, 'buttons': buttons,
                'card': card, 'resultMarks': result_marks, 'resultSlots': result_slots, 'effects': {'levelUp': animation},
                'font': synthesis_fonts(mincho_font, output, files, added_skills, added_sources),
                'recipes': {'crest': recipe}, 'files': files}
    (output / 'index.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--swfdump', type=Path, required=True)
    parser.add_argument('--mincho-font', type=Path, required=True)
    parser.add_argument('--ffdec', type=Path, required=True)
    args = parser.parse_args()
    extract(args.assets, args.output, args.swfdump, args.mincho_font, args.ffdec)


if __name__ == '__main__':
    main()
