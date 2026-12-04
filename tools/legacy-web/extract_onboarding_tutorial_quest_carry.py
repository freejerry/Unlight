#!/usr/bin/env python3
"""Keep the Quest chapter's blinking page cursor on its own clock from stop 153 to 167.

Between those stops only the 3×10 cursor at (492,29) moves: the root timeline
stops at 153 while the cursor keeps cycling, so after a wait Flash resumes it
from wherever it was. The cells come from the exported hold at 153 and are
checked against the 154–167 motion and the hold at 167, backdrop included,
before the track is added to chapter-2.json.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path

from PIL import Image

from extract_onboarding_tutorial_art import FRAME_RATE, publish_layer

BOX = (492, 29, 3, 10)
PERIOD = 24
FROM_FRAME, THROUGH_FRAME = 153, 167
ATLAS = 'chapter-2-carry-cursor.webp'


def ticks(path):
    """One RGB image per 24 fps tick of an exported animation."""
    elapsed, previous, result = 0, 0, []
    with Image.open(path) as animation:
        for index in range(animation.n_frames):
            animation.seek(index)
            image = animation.convert('RGB')
            elapsed += animation.info['duration']
            boundary = round(elapsed * FRAME_RATE / 1000)
            result.extend([image] * (boundary - previous))
            previous = boundary
    return result


def crop(image):
    x, y, width, height = BOX
    return image.crop((x, y, x + width, y + height))


def carry(output):
    manifest_path = output / 'chapter-2.json'
    manifest = json.loads(manifest_path.read_text())
    if manifest.get('persistentHolds'):
        raise ValueError('The Quest chapter already carries its cursor')
    by_stop = {segment['stopFrame']: segment for segment in manifest['segments']}
    held = ticks(output / by_stop[FROM_FRAME]['hold']['file'])
    motion = ticks(output / by_stop[THROUGH_FRAME]['motion']['file'])
    later = ticks(output / by_stop[THROUGH_FRAME]['hold']['file'])
    if len(motion) != THROUGH_FRAME - FROM_FRAME:
        raise ValueError('Unexpected Quest motion length')
    cells = [crop(image) for image in held[:PERIOD]]
    expected = lambda elapsed: cells[elapsed % PERIOD].tobytes()
    checks = [*((elapsed, image) for elapsed, image in enumerate(held)),
              *((elapsed, image) for elapsed, image in enumerate(motion, 1)),
              *((elapsed, image) for elapsed, image in enumerate(later, THROUGH_FRAME - FROM_FRAME))]
    for elapsed, image in checks:
        if crop(image).tobytes() != expected(elapsed):
            raise ValueError(f'The cursor does not follow one {PERIOD}-frame loop at elapsed frame {elapsed}')
    atlas = Image.new('RGBA', (BOX[2] * PERIOD, BOX[3]))
    for index, cell in enumerate(cells):
        atlas.paste(cell, (index * BOX[2], 0))
    descriptor = publish_layer(output, manifest['files'], ATLAS, atlas, lossless=True, quality=100, method=6)
    x, y, width, height = BOX
    layer = dict(file=descriptor['file'], x=x, y=y, width=width, height=height,
                 sheet=dict(columns=PERIOD, frames=PERIOD, phase=0))
    manifest['persistentHolds'] = [dict(fromFrame=FROM_FRAME, throughFrame=THROUGH_FRAME,
                                        holdFiles=[layer['file']], layer=layer)]
    temporary = manifest_path.with_suffix('.tmp')
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(manifest_path)
    print(f'Checked {len(checks)} ticks; carried the cursor from {FROM_FRAME} through {THROUGH_FRAME}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='Folder holding chapter-2.json and its images')
    carry(parser.parse_args().output)
