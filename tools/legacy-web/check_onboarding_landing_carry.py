#!/usr/bin/env python3
"""Check that the Battle chapter's landing card loops keep their clock across a wait at stop 1304.

Usage: check_onboarding_landing_carry.py PORT WAIT_SECONDS. Drives the attack lane to stop 1304, waits, continues to
1328 and prints the loop cell matched for each of the three cards there (depths 108, 112, 116). Each match must be
exact, and the three cells move together with the wait.
"""
import io
import json
import sys
import time

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

ART = '/home/user/unlight/source-login/onboarding-tutorial-art/'
manifest = json.load(open(ART + 'chapter-3.json'))
stops = {segment['stopFrame']: segment for segment in manifest['segments']}
visible = {}


def cells(layer):
    atlas = Image.open(ART + layer['file']).convert('RGBA')
    w, h, columns = layer['width'], layer['height'], layer['sheet']['columns']
    return [atlas.crop((k % columns * w, k // columns * h, k % columns * w + w, k // columns * h + h))
            for k in range(layer['sheet']['frames'])]


def occlusion(layer):
    """Where any higher layer of the 1328 hold can cover this card, over all of its cells."""
    mask = Image.new('L', (layer['width'], layer['height']))
    for other in stops[1328]['holdLayers']:
        if other['depth'] <= layer['depth']:
            continue
        frames = cells(other) if other.get('sheet') else [Image.open(ART + other['file']).convert('RGBA')]
        for cell in frames:
            alpha = Image.new('L', (780, 680))
            alpha.paste(cell.getchannel('A'), (other['x'], other['y']))
            box = (layer['x'], layer['y'], layer['x'] + layer['width'], layer['y'] + layer['height'])
            mask = ImageChops.lighter(mask, alpha.crop(box))
    return mask.point(lambda a: 0 if a else 255)


def match(stage, layer, loop):
    shot = stage.crop((layer['x'], layer['y'], layer['x'] + layer['width'], layer['y'] + layer['height']))
    scores = []
    for index, cell in enumerate(loop):
        # Compare where the card is opaque; the background around it is the stop's own art.
        mask = ImageChops.multiply(cell.getchannel('A').point(lambda a: 255 if a == 255 else 0), visible[id(layer)])
        delta = ImageChops.difference(shot, cell.convert('RGB')).convert('L')
        delta = ImageChops.multiply(delta.point(lambda v: 255 if v > 6 else 0), mask)
        scores.append((sum(delta.histogram()[1:]), index))
    # The loop repeats some poses, so several cells can match exactly.
    return {index for count, index in scores if count == 0}


def main():
    port, wait = int(sys.argv[1]), float(sys.argv[2])
    layers = [next(layer for layer in stops[1328]['holdLayers'] if layer['depth'] == depth and layer.get('sheet'))
              for depth in (108, 112, 116)]
    loops = [cells(layer) for layer in layers]
    visible.update({id(layer): occlusion(layer) for layer in layers})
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
            assert time.time() - started < 240 and not page.evaluate('window.unavailable'), (frame, state)
            if frame == '1304' and state == 'waiting':
                break
            if state == 'checkpoint' and frame == '105':
                press('#onboarding-tutorial-attack')
            elif state == 'checkpoint' and page.locator(f'#onboarding-tutorial-action-{frame}').count():
                press(f'#onboarding-tutorial-action-{frame}')
            elif state == 'waiting':
                press('#onboarding-tutorial-continue')
            page.wait_for_timeout(250)
        page.wait_for_timeout(int(wait * 1000))
        press('#onboarding-tutorial-continue')
        page.wait_for_function("() => { const v = document.querySelector('#onboarding-tutorial');"
                               " return v.dataset.frame === '1328' && v.dataset.state !== 'playing'; }", timeout=30000)
        page.wait_for_timeout(150)
        stage = Image.open(io.BytesIO(page.screenshot(clip={'x': 0, 'y': 0, 'width': 780, 'height': 680}))).convert('RGB')
        result = [match(stage, layer, loop) for layer, loop in zip(layers, loops)]
        browser.close()
    # The three cards were placed one frame apart, so one clock shows them at k, k+1 and k+2.
    period = len(loops[0])
    common = sorted(k for k in range(period) if all((k + offset) % period in matches
                                                     for offset, matches in enumerate(result)))
    assert common, result
    print(wait, 'clock cells', common, 'matches', [sorted(matches) for matches in result])


if __name__ == '__main__':
    main()
