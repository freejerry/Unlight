#!/usr/bin/env python3
"""Play original feat cut-in movies with the reference player (swf-render/, the renderer bake_swf_art.mjs bakes
the client's feat movies with) and compare them with the FFDec frames.

The baked frames in source-login/quest-feat-art were rendered from the same movies by another renderer, so each
baked feat is a reference: every frame the player paints must match it. --all also plays every cutin*.swf of the
asset tree to its last frame and fails on any error or undecoded bitmap.
"""
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SOURCE_LOGIN = ROOT / "source-login"
ART = SOURCE_LOGIN / "quest-feat-art"

PLAY = """async ({ name, frames, mirror }) => {
  const { loadSwfClip, createSwfClipInstance } = await import('/tools/legacy-web/swf-render/swf-clip-player.js');
  const loaded = await loadSwfClip('/clip/' + name);
  const clip = createSwfClipInstance(loaded);
  const canvas = Object.assign(document.createElement('canvas'), { width: 760, height: 680 });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const reference = Object.assign(document.createElement('canvas'), { width: 760, height: 680 });
  const drawn = reference.getContext('2d', { willReadFrequently: true });
  const missing = [...loaded.movie.dictionary].filter(([id, item]) => item.type === 'bitmap' && !loaded.images.has(id)).length;
  let worst = 0, worstFrame = 0, slowest = 0;
  for (let frame = 1; frame <= clip.frameCount; frame += 1) {
    if (frame > 1) clip.step();
    const started = performance.now();
    clip.draw(context, 1);
    slowest = Math.max(slowest, performance.now() - started);
    if (!frames) continue;
    drawn.clearRect(0, 0, 760, 680);
    const baked = frames[frame - 1];
    if (baked) {
      const image = new Image();
      image.src = '/source-login/quest-feat-art/' + baked.file;
      await image.decode();
      drawn.drawImage(image, baked.x, baked.y);
    }
    // Both are laid over the same flat colour, as the battle scene lies under a cut-in.
    for (const surface of [context, drawn]) {
      surface.globalCompositeOperation = 'destination-over';
      surface.fillStyle = '#5a6e5a';
      surface.fillRect(0, 0, 760, 680);
      surface.globalCompositeOperation = 'source-over';
    }
    const ours = context.getImageData(0, 0, 760, 680).data;
    const theirs = drawn.getImageData(0, 0, 760, 680).data;
    let apart = 0;
    for (let offset = 0; offset < ours.length; offset += 4) {
      if (Math.abs(ours[offset] - theirs[offset]) > 32 || Math.abs(ours[offset + 1] - theirs[offset + 1]) > 32
        || Math.abs(ours[offset + 2] - theirs[offset + 2]) > 32) apart += 1;
    }
    const share = apart / (760 * 680);
    if (share > worst) { worst = share; worstFrame = frame; }
  }
  return { frameCount: clip.frameCount, frameRate: clip.frameRate, lastFrame: clip.frame, missing, worst, worstFrame, slowest };
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, required=True, help="Original asset tree (the folder holding image/)")
    parser.add_argument("--all", action="store_true", help="Also play every cutin*.swf to its last frame")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium", help="Chromium executable")
    parser.add_argument("--tolerance", type=float, default=0.015, help="Share of pixels a frame may differ by")
    args = parser.parse_args()
    images = args.assets / "image"
    index = json.loads((ART / "index.json").read_text(encoding="utf-8"))
    references = {}
    for clip in index["feats"].values():
        first = next(frame for frame in clip["frames"] if frame)
        source = Path(index["provenance"][first["file"]]["source"]).name
        references.setdefault(source, clip)

    def serve(route):
        path = route.request.url.split("//", 1)[1].split("/", 1)[1]
        if path == "":
            return route.fulfill(content_type="text/html", body="<!doctype html><title>feat clips</title>")
        folder, _, name = path.partition("/")
        target = (images / name) if folder == "clip" else (ROOT / path)
        base = images if folder == "clip" else ROOT
        if not target.resolve().is_relative_to(base) or not target.is_file():
            return route.fulfill(status=404, body="")
        media = {".js": "text/javascript", ".png": "image/png", ".swf": "application/x-shockwave-flash"}.get(target.suffix)
        return route.fulfill(content_type=media or "application/octet-stream", body=target.read_bytes())

    failures = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium)
        page = browser.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("http://clip.test/**", serve)
        page.goto("http://clip.test/")
        for source, clip in sorted(references.items()):
            result = page.evaluate(PLAY, {"name": source, "frames": clip["frames"]})
            line = (f"{source}: {result['frameCount']} frames at {result['frameRate']} fps, worst frame {result['worstFrame']} "
                    f"differs in {result['worst'] * 100:.2f}% of pixels, slowest frame {result['slowest']:.0f} ms")
            print(line)
            if (result["frameCount"] != len(clip["frames"]) or result["frameRate"] != clip["framesPerSecond"]
                    or result["lastFrame"] != result["frameCount"] or result["missing"] or result["worst"] > args.tolerance):
                failures.append(line)
        if args.all:
            names = sorted(path.name for path in images.glob("cutin*.swf"))
            slow = []
            for name in names:
                try:
                    result = page.evaluate(PLAY, {"name": name, "frames": None})
                except Exception as error:  # noqa: BLE001 - every movie is reported, not only the first failure
                    failures.append(f"{name}: {str(error)[:200]}")
                    continue
                if result["missing"] or result["lastFrame"] != result["frameCount"]:
                    failures.append(f"{name}: {result}")
                if result["slowest"] > 1000 / 24 * 2:
                    slow.append((round(result["slowest"]), name))
            print(f"played {len(names)} movies; {len(slow)} have a frame slower than two frame periods: {sorted(slow)[-5:]}")
        failures.extend(errors)
        browser.close()
    if failures:
        raise SystemExit("\n".join(["Feat clip check failed:", *failures]))
    print("feat clips match the baked frames")


if __name__ == "__main__":
    main()
