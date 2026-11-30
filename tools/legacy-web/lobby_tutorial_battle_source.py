"""Source timeline normalization for the original Lobby Battle Flow lesson."""
from struct import pack, unpack_from
from types import MappingProxyType

from extract_quest_detail_art import nested_tags
from extract_quest_hit_art import swf_tag
from lobby_tutorial_deck_source import normalize_direct_bitmap_opacity


FRAME_COUNT = 1879
EXIT_RECORDS = tuple(bytes.fromhex(record) for record in (
    '01 08 00 02 00 00 04', '01 04 00 01 00 00 04',
    '0f 0a 00 04 00 15 92 2a 80 04', '01 0c 00 05 00 15 73 69 80 04',
))
MENU_PULSE_RECORD = bytes.fromhex('01 3a 00 02 00 0c a2 80 04')

# The static wrappers use the periods of their inner clips (#216 or #270).
HOLD_PERIODS = MappingProxyType({
    129: 36, 136: 37, 151: 85, 217: 12, 226: 12, 235: 12, 271: 24,
    300: 25, 328: 24, 333: 24, 367: 25, 383: 24, 508: 25,
})
# Symbol ID: (original frame count, scripted stop frame).
SCRIPTED_STOPS = {
    102: (21, 21), 168: (30, 1), 190: (21, 21), 197: (21, 21),
    412: (12, 12), 420: (15, 15), 432: (14, 11), 439: (5, 5),
}


def normalize_battle_source(records):
    """Preserve scripted child poses and affected bitmap alpha in FFDec exports."""
    records = list(records)
    if sum(kind == 1 for kind, _ in records) != FRAME_COUNT:
        raise ValueError('Unexpected original Battle Flow frame count')

    sprites, checked = [], set()
    for kind, data in records:
        if kind == 39:
            symbol, frame_count = unpack_from('<HH', data)
            if symbol in SCRIPTED_STOPS:
                authored = list(nested_tags(data))
                expected, stop = SCRIPTED_STOPS[symbol]
                if (symbol in checked or frame_count != expected or
                        sum(tag == 1 for tag, _ in authored) != expected):
                    raise ValueError(f'Unexpected original Battle Flow sprite {symbol}')

                # Keep the local timeline prefix, including nested placements.
                # FFDec ignores the AVM2 stop, so hold that last display list.
                frame = 0
                encoded = bytearray(pack('<HH', symbol, FRAME_COUNT if stop > 1 else 1))
                for tag, payload in authored:
                    encoded.extend(swf_tag(tag, payload))
                    frame += tag == 1
                    if frame == stop:
                        break
                if stop > 1:
                    encoded.extend(swf_tag(1) * (FRAME_COUNT - stop))
                encoded.extend(swf_tag(0))
                data = bytes(encoded)
                checked.add(symbol)
        sprites.append((kind, data))

    if checked != SCRIPTED_STOPS.keys():
        raise ValueError('Missing original Battle Flow sprites with scripted stops')
    return normalize_direct_bitmap_opacity(sprites)
