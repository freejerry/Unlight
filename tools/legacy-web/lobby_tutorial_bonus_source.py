"""Source timeline properties of the original High–Low tutorial film."""
from struct import pack, unpack_from


# The 30-frame outlines keep their animated child #73 in place for all 30
# frames. Its morphs loop every 24 frames, independently of the wrapper.
BONUS_HOLD_PERIODS = {
    74: 24, 80: 24, 82: 24, 85: 24, 89: 12, 96: 12, 109: 24, 153: 24, 172: 24,
}
SCRIPTED_STOPS = {120: 5, 133: 5, 166: 16}


def normalize_bonus_timeline(records):
    """Keep the original dice and draw-result sprites at their scripted stops."""
    records = list(records)
    root_frame_count = sum(kind == 1 for kind, _ in records)
    end = pack('<H', 0)
    show_frame = pack('<H', 1 << 6)
    normalized = []
    checked = set()
    for kind, data in records:
        if kind == 39:
            symbol, frames = unpack_from('<HH', data)
            if symbol in SCRIPTED_STOPS:
                if frames != SCRIPTED_STOPS[symbol] or not data.endswith(end) or root_frame_count < frames:
                    raise ValueError(f'Unexpected original stop in Bonus sprite {symbol}')
                # FFDec frame export does not execute the AVM2 stop. Hold its
                # final authored display list beyond the entire root export.
                data = (pack('<HH', symbol, root_frame_count) + data[4:-2]
                        + show_frame * (root_frame_count - frames) + end)
                checked.add(symbol)
        normalized.append((kind, data))
    if checked != SCRIPTED_STOPS.keys():
        raise ValueError('Missing original Bonus sprites with scripted stops')
    return normalized
