#!/usr/bin/env python3
"""Check that the Battle chapter's flying guide keeps its wing clock across a wait.

Usage: check_onboarding_flight_carry.py PORT WAIT_SECONDS [STOP]. Drives the lesson to STOP (default 192, the
first stop of the first guide track), waits, continues to the next stop and prints the guide's loop cell there,
the best match among the track atlas cells drawn at the track's position. With a carried clock the cell moves by
about WAIT × 24 frames; without it, it would not depend on the wait.
"""
import io
import json
import sys
import time

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

ART = '/home/user/unlight/source-login/onboarding-tutorial-art/'
manifest = json.load(open(ART + 'chapter-3.json'))
segments = manifest['segments']


def track_at(stop):
    return next(track for track in manifest['persistentHolds']
                if track.get('path') and track['fromFrame'] <= stop < track['throughFrame'])


def placed_cells(track, frame):
    """Every loop cell as it would be drawn at this frame, on a stage-sized canvas."""
    _, index, x, y = [entry for entry in track['path'] if entry[0] <= frame][-1]
    atlas_layer = track['atlases'][index]
    atlas = Image.open(ART + atlas_layer['file']).convert('RGBa')
    w, h, columns = atlas_layer['width'], atlas_layer['height'], atlas_layer['columns']
    cells = []
    for k in range(track['frames']):
        cell = atlas.crop((k % columns * w, k // columns * h, k % columns * w + w, k // columns * h + h))
        cells.append(cell.transform((780, 680), Image.Transform.AFFINE, (1, 0, -x, 0, 1, -y),
                                    resample=Image.Resampling.BILINEAR).convert('RGBA'))
    return cells


def best(stage, cells):
    scores = []
    for index, cell in enumerate(cells):
        box = cell.getbbox()
        opaque = cell.getchannel('A').point(lambda a: 255 if a == 255 else 0).crop(box)
        delta = ImageChops.difference(stage.crop(box), cell.convert('RGB').crop(box)).convert('L')
        delta = ImageChops.multiply(delta.point(lambda v: 255 if v > 24 else 0), opaque)
        scores.append((sum(delta.histogram()[1:]), index))
    return sorted(scores)[:3]


def main():
    port, wait = int(sys.argv[1]), float(sys.argv[2])
    stop = int(sys.argv[3]) if len(sys.argv) > 3 else 192
    target = next(segment['stopFrame'] for segment in segments if segment['startFrame'] == stop + 1)
    track = track_at(stop)
    cells = placed_cells(track, target)
    with sync_playwright() as tools:
        browser = tools.chromium.launch(executable_path='/usr/bin/chromium')
        page = browser.new_page(viewport={'width': 780, 'height': 680})
        page.goto(f'http://127.0.0.1:{port}/')
        page.evaluate("""async () => {
          document.head.innerHTML += '<link rel=stylesheet href=/source-login/onboarding.css>';
          document.body.innerHTML = '<div id=host style="position:fixed;left:0;top:0;width:780px;height:680px;background:#000"></div>';
          const { mountOnboardingTutorial } = await import('/source-login/onboarding-tutorial.js');
          mountOnboardingTutorial(document.getElementById('host'), { chapter: 2, signal: new AbortController().signal,
            onUnavailable: reason => { window.unavailable = reason; } });
        }""")
        view = page.locator('#onboarding-tutorial')

        def press(selector):
            page.evaluate(f"document.querySelector('{selector}').click()")

        started = time.time()
        while True:
            frame, state = view.get_attribute('data-frame'), view.get_attribute('data-state')
            assert time.time() - started < 300 and not page.evaluate('window.unavailable'), (frame, state)
            if frame == str(stop) and state in ('waiting', 'checkpoint'):
                break
            if state == 'checkpoint' and frame == '105':
                # The menu at 105 opens one lesson lane; pick the lane holding STOP.
                lane = 'draw' if stop < 313 else 'movement' if stop < 903 else 'attack' if stop < 1527 else 'defense'
                press(f'#onboarding-tutorial-{lane}')
            elif state == 'checkpoint' and page.locator(f'#onboarding-tutorial-action-{frame}').count():
                press(f'#onboarding-tutorial-action-{frame}')
            elif state == 'waiting':
                press('#onboarding-tutorial-continue')
            page.wait_for_timeout(250)
        page.wait_for_timeout(int(wait * 1000))
        if page.locator(f'#onboarding-tutorial-action-{stop}').count():
            press(f'#onboarding-tutorial-action-{stop}')
        else:
            press('#onboarding-tutorial-continue')
        page.wait_for_function(f"() => {{ const v = document.querySelector('#onboarding-tutorial');"
                               f" return v.dataset.frame === '{target}' && v.dataset.state !== 'playing'; }}",
                               timeout=30000)
        page.wait_for_timeout(100)
        stage = Image.open(io.BytesIO(page.screenshot(clip={'x': 0, 'y': 0, 'width': 780, 'height': 680}))).convert('RGB')
        browser.close()
    print(wait, stop, '→', target, 'best cells (pixels off, cell)', best(stage, cells))


if __name__ == '__main__':
    main()
