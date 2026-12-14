#!/usr/bin/env python3
"""Make Japanese or English copies of the tutorial layers the page draws over or instead of the film frames.

localize_tutorial_frames.py patches the full-stage motion strips, stop stills and buttons. The tutorial pages also
draw layers the extractors cut out of the movie: the hold images shown while a stop waits (`hold`,
`holdLayers`, often loop sheets), the persistent carries of the first battle lesson (`persistentHolds` layers,
landing-card `entries`, status-box `overlay` and `rows` atlases) and the title tutorial's `ambience` layers. Their
tutorial text stayed Traditional Chinese.

For every such layer this script cuts each cell (a sheet cell or an animation frame) and, for each root frame of
the window in which the layer can be on stage, crops the TCN and localized full-frame renders at the layer's
position. It keeps the frame whose patch copies the most pixels, with the same rule as the film patcher: localized
pixels go only where the two renders differ and the cell still shows the TCN render, and a changed patch the cell
partly lacks is skipped as a whole. Moving sprites (`path` atlases: the flying guide and marker) are left alone.

    python3 -B tools/legacy-web/i18n/localize_tutorial_holds.py ASSETS --lang ja --ffdec FFDEC.jar \\
        --renders /tmp/tutorial-renders --art source-login/onboarding-tutorial-art
"""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy import ndimage
from PIL import Image

from localize_tutorial_frames import (FAINT, KEEP, THRESHOLD, OUT, Renders, frame_map, localized_movie, localized_renders, patch, render, save_mapping,
                                     save_still)


LOOKBACK = 24         # frames before a segment that a hold layer can still carry art from
SAME_FRAME = 0.002    # how far below its best match a frame may be and still patch a single image
FOCUS_PIXELS = 30     # least localized-change pixels a covered cell must show as the TCN render
CLAIM = 30            # pixels (a square, covering a caption's next line) around a single image's patch that later (earlier-frame) patches may not touch
MATCH = 0.6           # a cell must show at least this share of a TCN frame before that frame patches it


class Layer:
    """One committed image: its cells (sheet cells or animation frames), where it sits, and when it can be seen."""

    def __init__(self, art, file, x, y, width, height, columns=None, count=None):
        self.file, self.x, self.y, self.width, self.height = file, round(x), round(y), int(width), int(height)
        self.windows, self.exact = set(), {}
        with Image.open(art / file) as image:
            self.frames = getattr(image, "n_frames", 1)
            if self.frames > 1:
                self.durations, self.loop = [], image.info.get("loop", 0)
                self.cells = []
                for index in range(self.frames):
                    image.seek(index)
                    self.durations.append(image.info.get("duration", 0))
                    self.cells.append(np.asarray(image.convert("RGBA"), dtype=np.int16))
                self.sheet = None
                return
            whole = np.asarray(image.convert("RGBA"), dtype=np.int16)
        if columns is None:
            self.sheet, self.cells = None, [whole]
            return
        rows = whole.shape[0] // self.height
        total = count if count is not None else columns * rows
        self.sheet = (whole, columns)
        self.cells = []
        for index in range(total):
            top, left = (index // columns) * self.height, (index % columns) * self.width
            self.cells.append(whole[top:top + self.height, left:left + self.width].copy())

    def save(self, path):
        if self.frames > 1:
            images = [Image.fromarray(cell.astype(np.uint8), "RGBA") for cell in self.cells]
            images[0].save(path, save_all=True, append_images=images[1:], duration=self.durations, lossless=True,
                           quality=75, method=3, minimize_size=True, loop=self.loop)
            return
        if self.sheet is None:
            whole = self.cells[0]
        else:
            whole, columns = self.sheet
            whole = whole.copy()
            for index, cell in enumerate(self.cells):
                top, left = (index // columns) * self.height, (index % columns) * self.width
                whole[top:top + self.height, left:left + self.width] = cell
        if path.suffix == ".png":
            Image.fromarray(whole.astype(np.uint8), "RGBA").save(path, optimize=True)
        else:
            save_still(path, whole)


def collect(manifest, art):
    """Every hold-type layer of a tutorial manifest, keyed by file and placement."""
    layers = {}
    films = {part["file"] for segment in manifest.get("segments", []) for part in
             (segment.get("motion"), segment.get("still")) if isinstance(part, dict) and part.get("file")}

    def add(file, x, y, width, height, window, columns=None, count=None, exact=None):
        if not file or file in films or not (art / file).is_file():
            return
        key = (file, round(x), round(y))
        if key not in layers:
            layers[key] = Layer(art, file, x, y, width, height, columns, count)
        layer = layers[key]
        layer.windows.update(window)
        for frame, cell in exact or ():
            if cell is not None:
                layer.exact.setdefault(cell, set()).add(frame)

    def sheet_of(node):
        sheet = node.get("sheet")
        return (sheet["columns"], sheet.get("frames")) if isinstance(sheet, dict) else (None, None)

    for index, segment in enumerate(manifest.get("segments", [])):
        start, stop = segment.get("startFrame"), segment.get("stopFrame")
        if start is None or stop is None:
            continue
        window = range(max(1, start - LOOKBACK), stop + 1)
        hold = segment.get("hold")
        if isinstance(hold, dict):
            add(hold.get("file"), hold.get("x", 0), hold.get("y", 0), hold["width"], hold["height"], window)
        for layer in segment.get("holdLayers") or []:
            columns, count = sheet_of(layer)
            add(layer.get("file"), layer["x"], layer["y"], layer["width"], layer["height"], window, columns, count)
    for carry in manifest.get("persistentHolds", []):
        first = carry.get("fromFrame")
        last = carry.get("throughFrame", first)
        if first is None or carry.get("path"):
            continue
        window = range(first, last + 1)
        layer = carry.get("layer")
        if isinstance(layer, dict):
            columns, count = sheet_of(layer)
            add(layer.get("file"), layer["x"], layer["y"], layer["width"], layer["height"], window, columns, count)
            for part in ("overlay", "rows"):
                atlas = carry.get(part)
                if isinstance(atlas, dict):
                    cells = max((cell for _, cell in atlas.get("frames", []) if cell is not None), default=0) + 1
                    add(atlas.get("file"), layer["x"], layer["y"], atlas["width"], atlas["height"], window,
                        atlas.get("columns", 1), cells, atlas.get("frames"))
        for entry in carry.get("entries", []):
            add(entry.get("file"), entry["x"], entry["y"], entry["width"], entry["height"],
                range(first, max(last, entry.get("throughFrame", last)) + 1), entry.get("columns"), carry.get("frames"))
    ambience = manifest.get("ambience", [])
    for index, step in enumerate(ambience):
        layer = step.get("layer")
        if not isinstance(layer, dict):
            continue
        end = ambience[index + 1]["frame"] if index + 1 < len(ambience) else step["frame"] + 48
        add(layer.get("file"), layer["x"], layer["y"], layer["width"], layer["height"], range(step["frame"], end))
    return list(layers.values())


def crop(frame, layer):
    """The layer's area of a full-stage render, padded with transparency where the layer leaves the stage."""
    out = np.zeros((layer.height, layer.width, 4), dtype=np.int16)
    if frame is None:
        return None
    top, left = max(0, layer.y), max(0, layer.x)
    bottom, right = min(frame.shape[0], layer.y + layer.height), min(frame.shape[1], layer.x + layer.width)
    if bottom <= top or right <= left:
        return None
    out[top - layer.y:bottom - layer.y, left - layer.x:right - layer.x] = frame[top:bottom, left:right]
    return out


def match(cell, ch):
    """Share of the cell's visible pixels that show this TCN render."""
    visible = cell[..., 3] >= FAINT
    if not visible.any():
        visible = cell[..., 3] > 0
    total = int(visible.sum())
    if not total:
        return 0.0
    return int((visible & (np.abs(cell - ch).max(axis=2) <= KEEP)).sum()) / total


def swap_caption(cell, ch, loc):
    """A small light caption on a layer that the stage covers elsewhere (a framed box under the hand of cards): in
    each changed patch whose solid caption pixels show the TCN render, lift the TCN caption off the layer and lay in
    the localized one, taken from the localized render over the backdrop both renders share."""
    changed = np.abs(ch - loc)[..., :3].max(axis=2) > THRESHOLD
    regions, count = ndimage.label(ndimage.binary_dilation(changed, iterations=3))
    result, touched = cell.copy(), False
    for label in range(1, count + 1):
        region = regions == label
        solid = region & changed & (cell[..., 3] >= 250)
        if not solid.any():
            continue
        shown = np.abs(cell - ch)[..., :3].max(axis=2) <= KEEP
        if (solid & shown).sum() < 0.8 * solid.sum():
            continue
        # The backdrop shows in the TCN render wherever the layer has no caption pixel; under the caption it is
        # filled from the nearest such pixel.
        hidden = cell[..., 3] >= FAINT
        _, (rows, cols) = ndimage.distance_transform_edt(hidden, return_indices=True)
        backdrop = ch[..., :3][rows, cols].astype(float)
        # Lighter than the backdrop: white at some opacity; darker (an outline): black at some opacity.
        lift = np.clip((loc[..., :3] - backdrop) / np.maximum(255 - backdrop, 1), 0, 1).max(axis=2)
        shade = np.clip((backdrop - loc[..., :3]) / np.maximum(backdrop, 1), 0, 1).max(axis=2)
        cleared = region & (cell[..., 3] >= FAINT)
        base = result.copy()
        base[cleared] = 0
        caption = np.zeros_like(cell)
        caption[..., :3] = np.where((lift >= shade)[..., None], 255, 0)
        strength = np.maximum(lift, shade)
        caption[..., 3] = np.where(region & (strength >= 0.15), np.rint(strength * 255), 0)  # not backdrop noise
        layered = Image.fromarray(base.astype(np.uint8), "RGBA")
        layered.alpha_composite(Image.fromarray(caption.astype(np.uint8), "RGBA"))
        result = np.asarray(layered, dtype=np.int16).copy()
        touched = True
    return (result, True) if touched else (cell, False)


def localize(layers, chinese, theirs, convert):
    """Patch every cell of every layer from the frame it matches best; returns the layers that changed.

    The best frame is the one whose TCN render the cell shows most closely (the latest such frame on a tie, which is
    nearest the stop that shows the hold); a cell that matches no frame well is left alone.
    """
    frames = sorted(set().union(*(layer.windows for layer in layers))) if layers else []
    touched = set()
    # A single image (a hold base or a static layer) can carry art from several frames, such as a caption that
    # stays from the stop before: patch it from every frame of its window, each pixel from the first frame whose
    # patch reaches it.
    singles = [index for index, layer in enumerate(layers) if len(layer.cells) == 1]
    originals = {index: layers[index].cells[0].copy() for index in singles}
    filled = {index: np.zeros(originals[index].shape[:2], dtype=bool) for index in singles}
    scores = {index: {} for index in singles}
    for number in frames:
        ch_frame = chinese[number]
        if ch_frame is None:
            continue
        for index in singles:
            layer = layers[index]
            if number in layer.windows:
                ch = crop(ch_frame, layer)
                if ch is not None:
                    scores[index][number] = match(originals[index], ch)
    # Only the frames the image matches as well as its best one: a frame showing other text (the caption before the
    # stop) would copy that text into the gaps of this one.
    usable = {index: {number for number, score in found.items()
                      if score >= MATCH and score >= max(found.values()) - SAME_FRAME}
              for index, found in scores.items() if found}
    for number in reversed(frames):
        ch_frame, loc_frame = chinese[number], theirs[convert(number)]
        if ch_frame is None or loc_frame is None:
            continue
        for index in singles:
            layer = layers[index]
            if number not in usable.get(index, ()):
                continue
            ch, loc = crop(ch_frame, layer), crop(loc_frame, layer)
            if ch is None or loc is None:
                continue
            original = originals[index]
            result, changed = patch(original, ch, loc, np.zeros(original.shape[:2], dtype=bool), own=True)
            if not changed:
                continue
            written = np.abs(result - original).max(axis=2) > 0
            # A patch (a caption line and what joins it) that reaches into text another frame already wrote is
            # that text's other version: drop it whole rather than fill the gaps with pieces of it.
            regions, count = ndimage.label(ndimage.binary_dilation(written, iterations=6))
            clash = np.unique(regions[written & filled[index]])
            new = written & ~np.isin(regions, clash[clash > 0]) & ~filled[index]
            if new.any():
                layer.cells[0][new] = result[new]
                # Claim the text block around what this frame wrote: an earlier frame with another localized caption
                # in the same place (the English build changes captions at other frames) must not fill its gaps.
                filled[index] |= ndimage.maximum_filter(new, size=2 * CLAIM + 1)
                touched.add(index)
    best = {}
    for number in frames:
        ch_frame = chinese[number]
        if ch_frame is None:
            continue
        for index, layer in enumerate(layers):
            if number not in layer.windows:
                continue
            ch = crop(ch_frame, layer)
            if ch is None:
                continue
            if index in singles:
                continue
            for cell_index, cell in enumerate(layer.cells):
                exact = layer.exact.get(cell_index)
                if exact is not None and number not in exact:
                    continue
                score = match(cell, ch)
                key = (index, cell_index)
                if score >= MATCH and score >= best.get(key, (0, None))[0]:
                    best[key] = (score, number)
    # A cell mostly covered by layers above it (a framed box under the hand of cards) matches no frame as a whole:
    # judge it by the pixels the localized movie changes, which must show the TCN render.
    covered = set()
    missing = {(index, cell_index) for index, layer in enumerate(layers) if index not in singles
               for cell_index in range(len(layer.cells))} - set(best)
    for number in (frames if missing else []):
        ch_frame, loc_frame = chinese[number], theirs[convert(number)]
        if ch_frame is None or loc_frame is None:
            continue
        for index, cell_index in missing:
            layer = layers[index]
            exact = layer.exact.get(cell_index)
            if number not in layer.windows or (exact is not None and number not in exact):
                continue
            ch, loc = crop(ch_frame, layer), crop(loc_frame, layer)
            if ch is None or loc is None:
                continue
            cell = layer.cells[cell_index]
            focus = (np.abs(ch - loc).max(axis=2) > THRESHOLD) & (cell[..., 3] >= FAINT)
            # Changed pixels the cell shows as rendered; patch() itself leaves out the covered parts.
            score = int((focus & (np.abs(cell - ch).max(axis=2) <= KEEP)).sum())
            key = (index, cell_index)
            if score >= FOCUS_PIXELS and score >= best.get(key, (0, None))[0]:
                best[key] = (score, number)
                covered.add(key)
    by_frame = {}
    for key, (_, number) in best.items():
        by_frame.setdefault(number, []).append(key)
    for number in sorted(by_frame):
        ch_frame, loc_frame = chinese[number], theirs[convert(number)]
        if loc_frame is None:
            continue
        for index, cell_index in by_frame[number]:
            layer = layers[index]
            ch, loc = crop(ch_frame, layer), crop(loc_frame, layer)
            blocked = np.zeros((layer.height, layer.width), dtype=bool)
            if (index, cell_index) in covered:
                result, changed = swap_caption(layer.cells[cell_index], ch, loc)
            else:
                result, changed = patch(layer.cells[cell_index], ch, loc, blocked, own=True)
            if changed:
                layer.cells[cell_index] = result
                touched.add(index)
    return [layers[index] for index in sorted(touched)]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("assets", type=Path, help="the original Unlight-Images mirror")
    parser.add_argument("--lang", choices=("ja", "en"), required=True)
    parser.add_argument("--ffdec", type=Path, required=True)
    parser.add_argument("--renders", type=Path, required=True, help="cache folder for full-frame renders")
    parser.add_argument("--art", type=Path, required=True, help="committed tutorial art folder")
    parser.add_argument("--only", nargs="*", help="manifest names to process")
    args = parser.parse_args()
    art = args.art.resolve()
    target_dir = OUT / args.lang / f"{art.name}-films"
    manifest_path = OUT / f"{args.lang}-art.json"
    # Only the rows this run writes: save_mapping merges them into the live file, so rows another run removed
    # meanwhile do not come back.
    mapped = {}
    for path in sorted(art.glob("*.json")):
        if args.only and path.name not in args.only:
            continue
        manifest = json.loads(path.read_text(encoding="utf-8"))
        if not str(manifest.get("source", "")).endswith("_ch.swf"):
            continue
        layers = collect(manifest, art)
        if not layers:
            continue
        source = args.assets / manifest["source"]
        localized = localized_movie(args.assets, source, args.lang)
        if localized is None:
            print(f"{path.name}: no {args.lang} build of {source.name}")
            continue
        chinese = Renders(render(args.ffdec, source, args.renders / source.stem))
        theirs, convert = localized_renders(args.ffdec, args.assets, source, localized, args.lang, args.renders)
        changed = localize(layers, chinese, theirs, convert)
        # A file placed at two positions is patched once per placement; keep the placement that changed most.
        written = {}
        for layer in changed:
            written.setdefault(layer.file, layer)
        target_dir.mkdir(parents=True, exist_ok=True)
        for file, layer in written.items():
            layer.save(target_dir / file)
            mapped[f"/source-login/{art.name}/{file}"] = f"/source-login/i18n/{args.lang}/{art.name}-films/{file}"
        print(f"{path.name}: {len(layers)} layers, {len(written)} patched ({localized.name})", flush=True)
        save_mapping(manifest_path, args.lang, mapped)


if __name__ == "__main__":
    main()
