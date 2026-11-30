"""Source timeline normalization for the original Deck tutorial film."""
from struct import pack, unpack_from
from zlib import compress, decompress

from extract_item_inventory_art import Bits
from extract_lobby_tutorial_comp_art import bitmap_opacity
from extract_onboarding_tutorial_battle_hold_art import depth_of, encode_matrix, placement
from extract_quest_detail_art import nested_tags
from extract_quest_hit_art import swf_tag


ROOT_FRAMES = 1187
# Symbol ID: (original frame count, scripted stop frame).
SCRIPTED_STOPS = {118: (10, 10), 218: (5, 1)}


def normalize_scripted_sprites(records):
    """Keep the sorting slide and upgrade arrow at their authored AVM2 stops."""
    records = list(records)
    if sum(kind == 1 for kind, _ in records) != ROOT_FRAMES:
        raise ValueError('Unexpected original Deck tutorial frame count')

    normalized, checked = [], set()
    for kind, data in records:
        if kind == 39:
            symbol, frame_count = unpack_from('<HH', data)
            if symbol in SCRIPTED_STOPS:
                local = list(nested_tags(data))
                original, stop = SCRIPTED_STOPS[symbol]
                if (symbol in checked or frame_count != original or
                        sum(tag == 1 for tag, _ in local) != original):
                    raise ValueError(f'Unexpected original Deck tutorial sprite {symbol}')

                # The frame exporter does not run AVM2 stop(). Keep the
                # display list at the stop through the last root frame.
                frame = 0
                encoded = bytearray(pack('<HH', symbol, ROOT_FRAMES))
                for tag, payload in local:
                    encoded.extend(swf_tag(tag, payload))
                    frame += tag == 1
                    if frame == stop:
                        break
                encoded.extend(swf_tag(1) * (ROOT_FRAMES - stop))
                encoded.extend(swf_tag(0))
                data = bytes(encoded)
                checked.add(symbol)
        normalized.append((kind, data))

    if checked != SCRIPTED_STOPS.keys():
        raise ValueError('Missing original Deck tutorial sprites with scripted stops')
    return normalized


def direct_bitmap_shapes(records):
    bitmaps = {unpack_from('<H', data)[0]: data for kind, data in records
               if kind == 20 and data[2] == 5}
    shapes = {}
    for kind, data in records:
        if kind != 2:
            continue
        bounds = Bits(data[2:])
        bounds.rect()
        fill = 2 + bounds.byte_offset()
        if data[fill:fill + 2] != b'\x01\x43':
            continue
        reference = fill + 2
        bitmap = bitmaps.get(unpack_from('<H', data, reference)[0])
        transform = Bits(data[reference + 2:])
        transform.matrix()
        if bitmap is not None and data[reference + 2 + transform.byte_offset()] == 0:
            shapes[unpack_from('<H', data)[0]] = data, reference, bitmap
    return shapes


def premultiplied_bitmap(bitmap, bitmap_id, opacity):
    width, height = unpack_from('<HH', bitmap, 3)
    rgb = decompress(bitmap[7:])
    if len(rgb) != 4 * width * height:
        raise ValueError('Unexpected original Deck tutorial bitmap dimensions')
    alpha = round(opacity * 255 / 256)
    premultiplied = bytes(round(value * alpha / 255) for value in range(256))
    argb = bytearray(rgb.translate(premultiplied))
    argb[::4] = bytes([alpha]) * (width * height)
    return pack('<H', bitmap_id) + bitmap[2:7] + compress(argb)


def normalize_direct_bitmap_opacity(records):
    """Keep pure alpha on clipped non-indexed Lossless fills in FFDec exports."""
    records = list(records)
    shapes = direct_bitmap_shapes(records)
    normalized, display, variants, replaced = [], {}, {}, set()
    frame = 1
    for kind, data in records:
        depth = depth_of(kind, data)
        if kind in (26, 70):
            row = placement(kind, data, display.get(depth, {}), frame)
            display[depth] = row
            opacity = bitmap_opacity(row, shapes)
            if opacity is not None or depth in replaced:
                if kind != 26 or data[0] & ~0x0f:
                    raise ValueError(f'Unexpected Deck bitmap placement at frame {frame}, depth {depth}')
                symbol, color = row['symbol'], row['color'] or b'\x04'
                if opacity is not None:
                    key = symbol, opacity
                    if key not in variants:
                        bitmap_id = 0xf000 + 2 * len(variants)
                        shape, reference, bitmap = shapes[symbol]
                        normalized.append((36, premultiplied_bitmap(bitmap, bitmap_id, opacity)))
                        new_shape = (pack('<H', bitmap_id + 1) + shape[2:reference]
                                     + pack('<H', bitmap_id) + shape[reference + 2:])
                        normalized.append((2, new_shape))
                        variants[key] = bitmap_id + 1
                    symbol, color = variants[key], b'\x04'
                    replaced.add(depth)
                else:
                    replaced.discard(depth)
                data = (pack('<BHH', 0x0e | (data[0] & 1), depth, symbol)
                        + encode_matrix(row['matrix']) + color)
        elif kind == 28:
            display.pop(depth, None)
            replaced.discard(depth)
        normalized.append((kind, data))
        frame += kind == 1
    return normalized
