#!/usr/bin/env python3
"""Make Japanese or English copies of the tutorial film frames by patching only what the localized movie changes.

The tutorial extractors (extract_lobby_tutorial_*_art.py, extract_onboarding_tutorial_*_art.py) pin symbol ids and
layer layouts of the Traditional Chinese `tut_*_ch.swf` builds, and the `_jp` / `_en` builds number their symbols
differently, so the extractors cannot run on them. The films share one timeline across languages (same frame
count and labels, except tut_deck, whose TCN build adds 9 frames before its `root` label), so this script:

1. renders every frame of the TCN movie and of its localized build with the same FFDec flags the extractors use;
2. for each motion strip (animated WebP) and stop still of a tutorial manifest, decodes the committed frames, and
   replaces the pixels where the two renders differ (the tutorial text, captions and labels), but only where the
   committed frame still matches the TCN render (layers the extractor detached, such as buttons, stay out);
3. writes the patched files to source-login/i18n/<lang>/<art folder>/ and adds their URLs to <lang>-art.json.

English falls back to the Japanese build where the mirror has no `_en` movie (the user's rule).

    python3 -B tools/legacy-web/i18n/localize_tutorial_frames.py ASSETS --lang ja --ffdec FFDEC.jar \\
        --renders /tmp/tutorial-renders --art source-login/lobby-tutorial-art
"""
import argparse
import json
import subprocess
import zlib
from bisect import bisect_right
from pathlib import Path
from struct import unpack_from

import numpy as np
from scipy import ndimage
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "source-login" / "i18n"
FRAME_RATE = 24
THRESHOLD = 24        # per-channel difference that counts as a localized change
VEIL_MIN, VEIL_MAX = 0.08, 0.85   # opacity range of a veil a patch may be shown through
VEIL_ERROR = 10       # mean residual of the veil fit, in levels
VEIL_CORRELATION = 0.95  # least correlation between the render and the committed pixels of a veiled patch
SAME_BUTTON = 0.85    # least share of agreeing pixels between a TCN button state and its localized match
PARTIAL_MARGIN = 6    # pixels kept unpatched around a detached layer inside a mostly drawn patch
FAINT = 20            # alpha below which a layer of its own is a faint wash that the localized caption may cover
KEEP = 6              # committed pixels further than this from the TCN render were not drawn from it


def labels(path):
    data = path.read_bytes()
    body = zlib.decompress(data[8:]) if data[:3] == b"CWS" else data[8:]
    cursor = ((5 + 4 * (body[0] >> 3)) + 7) // 8 + 4
    frame, found = 1, {}
    while cursor < len(body):
        header, = unpack_from("<H", body, cursor)
        length, start = header & 0x3F, cursor + 2
        if length == 0x3F:
            length, = unpack_from("<I", body, start)
            start += 4
        code = header >> 6
        if code == 1:
            frame += 1
        elif code == 43:
            found[body[start:start + length].split(b"\0")[0].decode("utf-8")] = frame
        cursor = start + length
    return found


class Bits:
    def __init__(self, data, offset):
        self.data, self.bit = data, offset * 8

    def read(self, count, signed=False):
        value = 0
        for _ in range(count):
            value = value << 1 | (self.data[self.bit >> 3] >> (7 - (self.bit & 7))) & 1
            self.bit += 1
        if signed and count and value & 1 << (count - 1):
            value -= 1 << count
        return value

    def align(self):
        self.bit = (self.bit + 7) & ~7
        return self.bit >> 3


def skip_matrix(bits):
    if bits.read(1):
        bits.read(bits.read(5) * 2)
    if bits.read(1):
        bits.read(bits.read(5) * 2)
    bits.read(bits.read(5) * 2)
    return bits.align()


def skip_cxform_alpha(bits):
    has_add, has_mult = bits.read(1), bits.read(1)
    size = bits.read(4)
    bits.read(size * 4 * (has_add + has_mult))
    return bits.align()


def movie_tags(path):
    data = path.read_bytes()
    body = zlib.decompress(data[8:]) if data[:3] == b"CWS" else data[8:]
    cursor = ((5 + 4 * (body[0] >> 3)) + 7) // 8 + 4
    while cursor < len(body):
        header, = unpack_from("<H", body, cursor)
        length, start = header & 0x3F, cursor + 2
        if length == 0x3F:
            length, = unpack_from("<I", body, start)
            start += 4
        yield header >> 6, body[start:start + length]
        cursor = start + length


class Movie:
    """Root timeline (depth -> character per frame), buttons and their up-state characters, sprite frame counts."""

    def __init__(self, path):
        self.path, self.frames, self.buttons, self.sprites = path, [], {}, {}
        display = {}
        for code, payload in movie_tags(path):
            if code == 1:
                self.frames.append(dict(display))
            elif code == 26:
                flags, depth = payload[0], unpack_from("<H", payload, 1)[0]
                if flags & 0x02:
                    display[depth], = unpack_from("<H", payload, 3)
            elif code == 70:
                flags, more, depth = payload[0], payload[1], unpack_from("<H", payload, 2)[0]
                cursor = 4
                if more & 0x08 or (more & 0x10 and flags & 0x02):
                    cursor = payload.index(b"\0", cursor) + 1
                if flags & 0x02:
                    display[depth], = unpack_from("<H", payload, cursor)
            elif code == 28:
                display.pop(unpack_from("<H", payload, 0)[0], None)
            elif code == 34:
                identifier, = unpack_from("<H", payload, 0)
                cursor, records = 5, []
                while payload[cursor]:
                    flags = payload[cursor]
                    character, _depth = unpack_from("<HH", payload, cursor + 1)
                    bits = Bits(payload, cursor + 5)
                    skip_matrix(bits)
                    cursor = skip_cxform_alpha(bits)
                    if flags & 0x10:
                        raise ValueError("button filters are not handled")
                    if flags & 0x20:
                        cursor += 1
                    records.append((flags, character))
                self.buttons[identifier] = records
            elif code == 39:
                identifier, count = unpack_from("<HH", payload, 0)
                self.sprites[identifier] = count

    def at(self, frame, depth):
        if 1 <= frame <= len(self.frames):
            return self.frames[frame - 1].get(depth)
        return None


def frame_map(source, localized):
    """Map a TCN frame to the localized frame through the nearest preceding shared label."""
    ours, theirs = labels(source), labels(localized)
    anchors = sorted((frame, theirs[name] - frame) for name, frame in ours.items() if name in theirs)
    starts = [frame for frame, _ in anchors]

    def convert(frame):
        index = bisect_right(starts, frame) - 1
        return frame + (anchors[index][1] if index >= 0 else 0)
    return convert


def missing_sections(source, localized):
    """TCN frames whose section (the nearest preceding label) the localized build does not have."""
    ours, theirs = labels(source), labels(localized)
    starts = sorted((frame, name) for name, frame in ours.items())

    def missing(frame):
        index = bisect_right([start for start, _ in starts], frame) - 1
        return index >= 0 and starts[index][1] not in theirs
    return missing


class Fallback:
    """Localized renders indexed by TCN frame: the English build where it has the section, else the Japanese one
    (the English tutorials lack later sections such as the quick match part of the duel tutorial)."""

    def __init__(self, primary, primary_map, backup, backup_map, missing):
        self.primary, self.primary_map, self.backup, self.backup_map = primary, primary_map, backup, backup_map
        self.missing = missing

    def __getitem__(self, frame):
        if self.backup is not None and self.missing(frame):
            return self.backup[self.backup_map(frame)]
        return self.primary[self.primary_map(frame)]


def localized_renders(ffdec, assets, source, localized, lang, folder):
    """(renders, convert) for the localized build, with the Japanese fallback for English sections it lacks."""
    theirs, convert = Renders(render(ffdec, localized, folder / localized.stem)), frame_map(source, localized)
    japanese = localized_movie(assets, source, "ja") if lang == "en" else None
    missing = missing_sections(source, localized)
    if japanese is None or not any(missing(frame) for frame in labels(source).values()):
        return theirs, convert
    backup = Renders(render(ffdec, japanese, folder / japanese.stem))
    return Fallback(theirs, convert, backup, frame_map(source, japanese), missing), (lambda frame: frame)


def render(ffdec, movie, folder):
    if (folder / ".done").exists():
        return folder
    folder.mkdir(parents=True, exist_ok=True)
    subprocess.run(["java", "-Djava.awt.headless=true", "-Xmx1g", "-jar", str(ffdec), "-ignorebackground",
                    "-format", "frame:png", "-export", "frame", str(folder), str(movie)],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    (folder / ".done").write_text("")
    return folder


class Renders:
    def __init__(self, folder):
        self.folder, self.cache = folder, {}

    def __getitem__(self, frame):
        if frame not in self.cache:
            path = self.folder / f"{frame}.png"
            if not path.exists():
                return None
            if len(self.cache) > 64:
                self.cache.clear()
            self.cache[frame] = np.asarray(Image.open(path).convert("RGBA"), dtype=np.int16)
        return self.cache[frame]


def decode(path, count):
    """Committed animated WebP -> one RGBA array per source frame (coalesced frames repeat)."""
    frames = []
    with Image.open(path) as movie:
        elapsed, emitted = 0, 0
        for index in range(getattr(movie, "n_frames", 1)):
            movie.seek(index)
            actual = np.asarray(movie.convert("RGBA"), dtype=np.int16)
            elapsed += movie.info.get("duration", 0) or 0
            target = elapsed if index < movie.n_frames - 1 else float("inf")
            while emitted < count and round(emitted * 1000 / FRAME_RATE) < target:
                frames.append(actual)
                emitted += 1
        loop = movie.info.get("loop", 0)
    if len(frames) != count:
        raise ValueError(f"{path.name}: decoded {len(frames)} frames, expected {count}")
    return frames, loop


def patch(committed, chinese, localized, blocked, own=False):
    """Copy the localized pixels where the two renders differ and the committed frame shows the TCN render.

    A changed patch that the committed frame partly lacks (a layer the extractor detached, such as a button the page
    draws itself) is skipped as a whole, so no half-copied text is left beside the detached layer.
    """
    if chinese is None or localized is None:
        return committed, False
    width = min(committed.shape[1], chinese.shape[1], localized.shape[1])
    height = min(committed.shape[0], chinese.shape[0], localized.shape[0])
    base = committed[:height, :width]
    ch, loc = chinese[:height, :width], localized[:height, :width]
    changed = np.abs(ch - loc).max(axis=2) > THRESHOLD
    changed &= ~blocked[:height, :width]
    if own:
        # A layer cut out of the movie: only its own visible pixels count; the rest of the stage is other layers.
        changed &= base[..., 3] > 0
    if not changed.any():
        return committed, False
    grown = ndimage.binary_dilation(changed, iterations=2)
    grown &= ~blocked[:height, :width]
    drawn = np.abs(base - ch).max(axis=2) <= KEEP
    if own:
        # A barely visible wash of the layer (a faint box behind a caption) takes the localized caption as it is.
        drawn |= (base[..., 3] > 0) & (base[..., 3] < FAINT)
    regions, count = ndimage.label(ndimage.binary_dilation(grown, iterations=4))
    if not count:
        return committed, False
    totals = ndimage.sum(changed, regions, index=np.arange(1, count + 1))
    missing = ndimage.sum(changed & ~drawn, regions, index=np.arange(1, count + 1))
    keep = np.concatenate([[False], missing <= totals * 0.05])
    mask = grown & drawn & keep[regions]
    # A mostly drawn patch that touches a detached layer (a button under a text panel) keeps its part away from it.
    partial = np.concatenate([[False], (missing > totals * 0.05) & (missing <= totals * 0.5)])
    if partial.any():
        near = ndimage.binary_dilation(changed & ~drawn, iterations=PARTIAL_MARGIN)
        mask |= grown & drawn & partial[regions] & ~near
    result = committed.copy()
    touched = bool(mask.any())
    result[:height, :width][mask] = loc[mask]
    # A patch the committed frame shows through a translucent veil (a panel dimmed by a layer the page draws, or
    # dimmed only in the still): committed = a * render + (1 - a) * backdrop for one opacity a, so the localized
    # pixels go in as committed + a * (localized - render).
    veiled = np.flatnonzero(missing > totals * 0.5) + 1
    for label in veiled:
        region = (regions == label) & grown
        render_rgb = ch[region][:, :3].astype(float).ravel()
        shown_rgb = base[region][:, :3].astype(float).ravel()
        if own:
            # A translucent layer of its own (a panel faded by its alpha): render = a * layer + (1 - a) * backdrop,
            # and the backdrop is the same in both renders, so the layer takes (localized - render) / a.
            seen = region & (base[..., 3] > 0)
            alpha = base[seen][:, 3].astype(float) / 255
            if seen.any() and np.median(alpha) < 0.98 and (alpha >= 0.15).all():
                blended = base[seen].astype(float)
                blended[:, :3] += (loc[seen][:, :3] - ch[seen][:, :3]) / alpha[:, None]
                result[:height, :width][seen] = np.clip(np.rint(blended), 0, 255).astype(result.dtype)
                touched = True
                continue
        if not own and np.abs(loc[region][:, :3] - base[region][:, :3]).mean() <= VEIL_ERROR:
            # (Not for a layer of its own: the renders there hold the layers above it too.)
            # The localized build already shows this patch veiled at this frame (its fade runs at another pace).
            result[:height, :width][region] = loc[region]
            touched = True
            continue
        if render_rgb.std() < 1:
            continue
        slope, intercept = np.polyfit(render_rgb, shown_rgb, 1)
        error = np.abs(slope * render_rgb + intercept - shown_rgb).mean()
        if not (VEIL_MIN <= slope <= VEIL_MAX and error <= VEIL_ERROR):
            continue
        if np.corrcoef(render_rgb, shown_rgb)[0, 1] < VEIL_CORRELATION:
            # Other art that happens to sit under the patch (a backdrop below a dimmed panel), not a veiled copy.
            continue
        blended = base[region].astype(float)
        blended[:, :3] += slope * (loc[region][:, :3] - ch[region][:, :3])
        result[:height, :width][region] = np.clip(np.rint(blended), 0, 255).astype(result.dtype)
        touched = True
    return (result, True) if touched else (committed, False)


def blocked_areas(manifest, shape=(680, 780)):
    """Hit areas of the buttons and cues the page draws over the film; their art is localized separately."""
    blocked = np.zeros(shape, dtype=bool)
    stage = shape[0] * shape[1]

    def block(x, y, w, h):
        if w * h > stage / 4:
            return
        x0, y0 = max(0, int(x) - 3), max(0, int(y) - 3)
        blocked[y0:int(y + h) + 4, x0:int(x + w) + 4] = True

    def walk(node, key=None):
        if isinstance(node, dict):
            hit = node.get("hit")
            if isinstance(hit, list) and len(hit) == 4 and key != "control":
                block(*hit)
            if key == "cue" and {"x", "y", "width", "height"} <= node.keys():
                block(node["x"], node["y"], node["width"], node["height"])
            for name, value in node.items():
                if name not in ("segments", "files"):
                    walk(value, name)
        elif isinstance(node, list):
            for value in node:
                walk(value, key)
    walk(manifest)
    for segment in manifest.get("segments", []):
        position = segment.get("cuePosition")
        if isinstance(position, list) and len(position) == 4:
            block(*position)
    return blocked


def exported(ffdec, movie, kind, identifier, folder, frames=None):
    """FFDec button states or sprite frames of one character, cached under folder."""
    destination = folder / f"{movie.stem}-{kind}-{identifier}"
    if not (destination / ".done").exists():
        destination.mkdir(parents=True, exist_ok=True)
        selection = ["-selectid", str(identifier)]
        if frames:
            selection += ["-select", f"{identifier}:1-{frames}"]
        subprocess.run(["java", "-Djava.awt.headless=true", "-jar", str(ffdec), "-ignorebackground", *selection,
                        "-format", f"{kind}:png", "-export", kind, str(destination), str(movie)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        (destination / ".done").write_text("")
    images = sorted(destination.rglob("*.png"), key=lambda path: (path.parent.name, len(path.name), path.name))
    return [np.asarray(Image.open(path).convert("RGBA"), dtype=np.int16) for path in images]


def button_entries(node):
    if isinstance(node, dict):
        if any(isinstance(node.get(state), dict) and node[state].get("file")
                                                      for state in ("up", "over", "down")):
            yield node
        for name, value in node.items():
            if name not in ("segments", "files"):
                yield from button_entries(value)
    elif isinstance(node, list):
        for value in node:
            yield from button_entries(value)


def pairs_for(ffdec, ours, theirs, convert, depth, folder):
    """Matching (TCN, localized) images of the button placed at depth: its states and its animated up-state sprites."""
    for frame in range(1, len(ours.frames) + 1):
        mine = ours.at(frame, depth)
        if mine in ours.buttons:
            other = theirs.at(convert(frame), depth)
            if other in theirs.buttons:
                break
    else:
        return []
    found = list(zip(exported(ffdec, ours.path, "button", mine, folder),
                     exported(ffdec, theirs.path, "button", other, folder)))
    sprites = [(a, b) for (_, a), (_, b) in zip(ours.buttons[mine], theirs.buttons[other])
               if ours.sprites.get(a, 1) > 1 and theirs.sprites.get(b, 1) > 1]
    for a, b in sprites:
        found += list(zip(exported(ffdec, ours.path, "sprite", a, folder, ours.sprites[a]),
                          exported(ffdec, theirs.path, "sprite", b, folder, theirs.sprites[b])))
    return found


def all_buttons(ffdec, movie, folder):
    """Every button of a movie: id -> its exported state images (up, over, down), cached under folder."""
    destination = folder / f"{movie.stem}-buttons"
    if not (destination / ".done").exists():
        destination.mkdir(parents=True, exist_ok=True)
        subprocess.run(["java", "-Djava.awt.headless=true", "-jar", str(ffdec), "-ignorebackground",
                        "-format", "button:png", "-export", "button", str(destination), str(movie)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        (destination / ".done").write_text("")
    buttons = {}
    for state_dir in destination.iterdir():
        if not state_dir.is_dir() or "_" not in state_dir.name:
            continue
        images = sorted((path for path in state_dir.glob("*.png") if "hittest" not in path.name),
                        key=lambda path: path.name)
        buttons[state_dir.name.rsplit("_", 1)[1]] = [np.asarray(Image.open(path).convert("RGBA"), dtype=np.int16)
                                                      for path in images]
    return buttons


def closeness(a, b):
    """Share of visible pixels that two same-sized images agree on (0 when the sizes differ)."""
    if a.shape != b.shape:
        return 0.0
    visible = (a[..., 3] > 0) | (b[..., 3] > 0)
    total = int(visible.sum())
    return int((visible & (np.abs(a - b).max(axis=2) <= KEEP)).sum()) / total if total else 0.0


def unplaced_pairs(ffdec, ours, theirs, folder, images):
    """(TCN, localized) state images of the button the committed images were cut from, for a button the manifest
    places without a depth (it sits inside a sprite): the TCN button whose states match the committed images, and
    the localized button whose states are closest to it."""
    mine_all, theirs_all = all_buttons(ffdec, ours.path, folder), all_buttons(ffdec, theirs.path, folder)

    def score(states, targets):
        return max((closeness(state, target) for state in states for target in targets), default=0.0)
    ranked = sorted(mine_all.items(), key=lambda item: score(item[1], images), reverse=True)
    if not ranked or score(ranked[0][1], images) < 0.8 \
            or (len(ranked) > 1 and score(ranked[1][1], images) > 0.5):
        return []
    mine = ranked[0][1]
    other = max(theirs_all.values(), key=lambda states: sum(closeness(a, b) for a, b in zip(mine, states)),
                default=None)
    if other is None:
        return []
    pairs = list(zip(mine, other))
    # Only a localized button that differs from the TCN one by its caption, not a different button. A longer
    # caption may differ more, which is still the same button when it is the only one of that size in both builds.
    same_size = [states for states in theirs_all.values() if [s.shape for s in states] == [s.shape for s in mine]]
    alone = len(same_size) == 1 and sum(1 for states in mine_all.values()
                                        if [s.shape for s in states] == [s.shape for s in mine]) == 1
    if min((closeness(a, b) for a, b in pairs), default=0.0) < (0.6 if alone else SAME_BUTTON):
        return []
    return pairs


def best_patch(image, pairs):
    best, best_count = image, 0
    free = np.zeros(image.shape[:2], dtype=bool)
    for chinese, localized in pairs:
        if chinese.shape != image.shape or localized.shape != image.shape:
            continue
        result, changed = patch(image, chinese, localized, free)
        if changed:
            count = int((result != image).any(axis=2).sum())
            if count > best_count:
                best, best_count = result, count
    return best, best_count > 0


def caption_over_glow(image, chinese, localized):
    """A pulse frame draws the button's caption and icon on a transparent glow, without the button's dark fill: where
    the two up states differ, take the TCN caption out and lay in the localized caption, lifted off its black fill."""
    if chinese.shape != image.shape or localized.shape != image.shape:
        return image, False
    differ = np.abs(chinese - localized)[..., :3].max(axis=2) > THRESHOLD
    lit = differ & (chinese[..., :3].max(axis=2) > THRESHOLD) & (image[..., 3] > 0)
    if not lit.any():
        return image, False
    # The glow is stored straight (white at partial alpha); the button states are drawn on their black fill.
    shown = image[..., :3].astype(np.int32) * image[..., 3:] / 255.0
    agree = np.abs(shown - chinese[..., :3]).max(axis=2) <= THRESHOLD
    if (agree & lit).sum() < 0.8 * lit.sum():
        return image, False
    area = np.asarray(Image.fromarray((differ * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3))) > 0
    result = image.copy()
    result[area] = 0
    glow = Image.fromarray(result.astype(np.uint8), "RGBA")
    light = localized[..., :3].max(axis=2)
    caption = np.zeros_like(localized)
    caption[..., 3] = np.where(area, light, 0)
    scale = np.maximum(light, 1)[..., None] / 255.0
    caption[..., :3] = np.clip(localized[..., :3] / scale, 0, 255)
    glow.alpha_composite(Image.fromarray(caption.astype(np.uint8), "RGBA"))
    return np.asarray(glow, dtype=np.int16), True


def localize_buttons(manifest, ours, theirs, convert, ffdec, folder, art, target_dir, done):
    """Patch the text of the buttons the page draws over the film (states, pulse stills and pulse motions)."""
    written = []
    for entry in button_entries(manifest):
        files = [entry[state]["file"] for state in ("up", "over", "down") if isinstance(entry.get(state), dict)]
        pulse = entry.get("pulse") or {}
        for part in ("still", "motion"):
            if isinstance(pulse.get(part), dict) and pulse[part].get("file"):
                files.append(pulse[part]["file"])
        glow_files = {pulse[part]["file"] for part in ("still", "motion") if isinstance(pulse.get(part), dict)}
        files = [file for file in dict.fromkeys(files) if file not in done and (art / file).is_file()]
        if not files:
            continue
        pairs = pairs_for(ffdec, ours, theirs, convert, entry["depth"], folder) \
            if isinstance(entry.get("depth"), int) else []
        if not pairs:
            # Placed inside a sprite, or at another depth in the localized build: match the button by its art.
            committed = [np.asarray(Image.open(art / file).convert("RGBA"), dtype=np.int16) for file in files
                         if file.endswith(".png")]
            pairs = unplaced_pairs(ffdec, ours, theirs, folder, committed)
        for file in files:
            done.add(file)
            path = art / file
            with Image.open(path) as source:
                count = getattr(source, "n_frames", 1)
                frames, durations = [], []
                for index in range(count):
                    source.seek(index)
                    frames.append(np.asarray(source.convert("RGBA"), dtype=np.int16))
                    durations.append(source.info.get("duration", 0))
                loop = source.info.get("loop", 0)
            touched = False
            for index, frame in enumerate(frames):
                frames[index], changed = best_patch(frame, pairs)
                if not changed and pairs and file in glow_files:
                    frames[index], changed = caption_over_glow(frame, *pairs[0])
                touched |= changed
            if not touched:
                continue
            target_dir.mkdir(parents=True, exist_ok=True)
            images = [Image.fromarray(frame.astype(np.uint8), "RGBA") for frame in frames]
            if count > 1:
                images[0].save(target_dir / file, save_all=True, append_images=images[1:], duration=durations,
                               lossless=True, quality=75, method=3, minimize_size=True, loop=loop)
            elif file.endswith(".png"):
                images[0].save(target_dir / file, optimize=True)
            else:
                images[0].save(target_dir / file, lossless=True, quality=75, method=3)
            written.append(file)
    return written


def localize_cue(manifest, ours, theirs, ffdec, folder, art, target_dir, done):
    """Patch the continue cue strip (the round icon with its 下一步 caption): one cell per frame of the cue sprite,
    the only sprite of its frame count in each build."""
    cue = manifest.get("cue") or {}
    strip = cue.get("strip") or {}
    file, height = strip.get("file"), cue.get("height")
    if not file or not height or file in done or not (art / file).is_file():
        return []
    done.add(file)
    image = np.asarray(Image.open(art / file).convert("RGBA"), dtype=np.int16)
    count = image.shape[0] // int(height)
    mine = [key for key, frames in ours.sprites.items() if frames == count]
    other = [key for key, frames in theirs.sprites.items() if frames == count]
    if len(mine) != 1 or len(other) != 1:
        return []
    pairs = list(zip(exported(ffdec, ours.path, "sprite", mine[0], folder, count),
                     exported(ffdec, theirs.path, "sprite", other[0], folder, count)))
    free = np.zeros((int(height), image.shape[1]), dtype=bool)
    result, touched = image.copy(), False
    for index in range(count):
        cell = image[index * height:(index + 1) * height]
        patched, changed = patch(cell, *pairs[index], free) if index < len(pairs) else (cell, False)
        if not changed:
            patched, changed = best_patch(cell, pairs)
        if changed:
            result[index * height:(index + 1) * height] = patched
            touched = True
    if not touched:
        return []
    target_dir.mkdir(parents=True, exist_ok=True)
    Image.fromarray(result.astype(np.uint8), "RGBA").save(target_dir / file, optimize=True)
    return [file]


def save_still(path, frame):
    Image.fromarray(frame.astype(np.uint8), "RGBA").save(path, lossless=True, quality=75, method=3)


def save_motion(path, frames, loop):
    ticks = [round(frame * 1000 / FRAME_RATE) for frame in range(len(frames) + 1)]
    duration = [end - start for start, end in zip(ticks, ticks[1:])]
    images = [Image.fromarray(frame.astype(np.uint8), "RGBA") for frame in frames]
    images[0].save(path, save_all=True, append_images=images[1:], duration=duration, lossless=True, quality=75,
                   method=3, minimize_size=True, loop=loop)


def save_mapping(manifest_path, lang, updates):
    """Add URL mappings to <lang>-art.json under a lock, re-reading it so parallel runs keep each other's rows."""
    import fcntl
    with open(Path("/tmp") / f"{manifest_path.name}.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        current = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"lang": lang, "files": {}}
        current["files"].update(updates)
        manifest_path.write_text(json.dumps({"lang": lang, "files": dict(sorted(current["files"].items()))},
                                            indent=0) + "\n")


def localized_movie(assets, source, lang):
    stem = source.name.removesuffix("_ch.swf")
    for suffix in (["jp"] if lang == "ja" else ["en", "jp"]):
        candidate = source.parent / f"{stem}_{suffix}.swf"
        if candidate.is_file():
            return candidate
    return None


def ambient_rect(manifest, number):
    """The additive ambience layer (the title tutorial's pulsing highlight) on stage at a root frame, if any."""
    active = None
    for step in manifest.get("ambience", []):
        if step["frame"] <= number:
            active = step.get("layer")
    return active


def unveil(chinese, localized, committed, layer):
    """Remove the additive ambience the renders carry but the committed frame lacks, from both renders alike."""
    if layer is None or chinese is None or localized is None:
        return chinese, localized
    x, y = round(layer["x"]), round(layer["y"])
    w, h = int(layer["width"]), int(layer["height"])
    chinese, localized = chinese.copy(), localized.copy()
    added = np.clip(chinese[y:y + h, x:x + w, :3] - committed[y:y + h, x:x + w, :3], 0, None)
    chinese[y:y + h, x:x + w, :3] -= added
    localized[y:y + h, x:x + w, :3] = np.clip(localized[y:y + h, x:x + w, :3] - added, 0, 255)
    return chinese, localized


def files_of(manifest):
    """(file, first frame, last frame) for every full-stage motion strip and stop still in a tutorial manifest."""
    for segment in manifest.get("segments", []):
        start, stop = segment.get("startFrame"), segment.get("stopFrame")
        if start is None or stop is None:
            continue
        motion, still = segment.get("motion"), segment.get("still")
        if isinstance(motion, dict) and motion.get("file"):
            yield motion["file"], start, stop
        if isinstance(still, dict) and still.get("file"):
            yield still["file"], stop, stop


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("assets", type=Path, help="the original Unlight-Images mirror")
    parser.add_argument("--lang", choices=("ja", "en"), required=True)
    parser.add_argument("--ffdec", type=Path, required=True)
    parser.add_argument("--renders", type=Path, required=True, help="cache folder for full-frame renders")
    parser.add_argument("--art", type=Path, required=True, help="committed tutorial art folder")
    parser.add_argument("--block", action="store_true",
                        help="never patch inside button and cue areas (the per-patch check already keeps detached art out)")
    parser.add_argument("--only", nargs="*", help="manifest names to process (default: every manifest with segments)")
    parser.add_argument("--buttons-only", action="store_true", help="patch only the buttons (no full-frame renders)")
    args = parser.parse_args()
    art = args.art.resolve()
    # Kept apart from build_art_manifest.py, which rebuilds the folder named like the art folder.
    target_dir = OUT / args.lang / f"{art.name}-films"
    manifest_path = OUT / f"{args.lang}-art.json"
    # Only the rows this run writes: save_mapping merges them into the live file, so rows another run removed
    # meanwhile do not come back.
    mapped = {}
    buttons_done = set()
    for path in sorted(art.glob("*.json")):
        if args.only and path.name not in args.only:
            continue
        manifest = json.loads(path.read_text(encoding="utf-8"))
        if not manifest.get("segments") or not str(manifest.get("source", "")).endswith("_ch.swf"):
            continue
        source = args.assets / manifest["source"]
        localized = localized_movie(args.assets, source, args.lang)
        if localized is None:
            print(f"{path.name}: no {args.lang} build of {source.name}")
            continue
        convert = frame_map(source, localized)
        written = 0
        if not args.buttons_only:
            chinese = Renders(render(args.ffdec, source, args.renders / source.stem))
            theirs, film_convert = localized_renders(args.ffdec, args.assets, source, localized, args.lang, args.renders)
            blocked = blocked_areas(manifest) if args.block else np.zeros((680, 780), dtype=bool)
        for file, first, last in ([] if args.buttons_only else files_of(manifest)):
            committed_path = art / file
            if not committed_path.is_file():
                continue
            count = last - first + 1
            if file.endswith(".webp") and count > 1:
                frames, loop = decode(committed_path, count)
            else:
                frames, loop = [np.asarray(Image.open(committed_path).convert("RGBA"), dtype=np.int16)], None
            touched = False
            for index, frame in enumerate(frames):
                number = first + index if count > 1 else last
                ch, loc = unveil(chinese[number], theirs[film_convert(number)], frame, ambient_rect(manifest, number))
                frames[index], changed = patch(frame, ch, loc, blocked)
                touched |= changed
            if not touched:
                continue
            target_dir.mkdir(parents=True, exist_ok=True)
            destination = target_dir / file
            if loop is None:
                if file.endswith(".png"):
                    Image.fromarray(frames[0].astype(np.uint8), "RGBA").save(destination, optimize=True)
                else:
                    save_still(destination, frames[0])
            else:
                save_motion(destination, frames, loop)
            mapped[f"/source-login/{art.name}/{file}"] = f"/source-login/i18n/{args.lang}/{art.name}-films/{file}"
            written += 1
        buttons = localize_buttons(manifest, Movie(source), Movie(localized), convert, args.ffdec,
                                   args.renders / "parts", art, target_dir, buttons_done)
        japanese = localized_movie(args.assets, source, "ja") if args.lang == "en" else None
        if japanese is not None:
            # A button the English build lacks (it dropped the 看更詳細的說明 menus of some chapters) falls back to
            # the Japanese one, as missing English art does everywhere else.
            retry = {file for file in buttons_done if file not in buttons}
            buttons += localize_buttons(manifest, Movie(source), Movie(japanese), frame_map(source, japanese),
                                        args.ffdec, args.renders / "parts", art, target_dir,
                                        set(buttons_done) - retry)
        buttons += localize_cue(manifest, Movie(source), Movie(localized), args.ffdec, args.renders / "parts", art,
                                target_dir, buttons_done)
        for file in buttons:
            mapped[f"/source-login/{art.name}/{file}"] = f"/source-login/i18n/{args.lang}/{art.name}-films/{file}"
        print(f"{path.name}: {written} film files, {len(buttons)} button files ({localized.name})", flush=True)
        save_mapping(manifest_path, args.lang, mapped)


if __name__ == "__main__":
    main()
