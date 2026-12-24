// Retina copies of selected 1x originals (card frames, back / MAP / record / friend / item buttons, the Lobby's
// tutorial and option entries), exactly 3x the original size: IllustrationJaNai V1 DAT2 (4x, Lanczos to 3x). On the
// six labelled buttons only the icon is upscaled; the pixel-font labels (record, FRIENDLIST, ITEM, BACK) are the
// original pixels enlarged 3x without smoothing, and TUTORIAL / OPTION keep the original lettering smoothly enlarged.
// They live under /fluid2/hd/ at the original's path below /source-login/ and are drawn at the original's size.
export const HD_SCALE = 3;
const HD = new Set([
  'battle-card-art/action-back-large-locked.png',
  'battle-card-art/action-back-large.png',
  'battle-card-art/action-back-locked.png',
  'battle-card-art/action-back.png',
  'battle-card-art/action-front.png',
  'card-art/frame-2.png',
  'card-art/frame-7.png',
  'card-art/frame-8.png',
  'card-art/frame-9.png',
  'card-art/overlay-episode-1.png',
  'card-art/overlay-episode-2.png',
  'card-art/overlay-episode-3.png',
  'card-art/overlay-episode-4.png',
  'card-art/overlay-episode-5.png',
  'card-art/overlay-normal-1.png',
  'card-art/overlay-normal-10.png',
  'card-art/overlay-normal-11.png',
  'card-art/overlay-normal-12.png',
  'card-art/overlay-normal-13.png',
  'card-art/overlay-normal-14.png',
  'card-art/overlay-normal-15.png',
  'card-art/overlay-normal-16.png',
  'card-art/overlay-normal-17.png',
  'card-art/overlay-normal-18.png',
  'card-art/overlay-normal-19.png',
  'card-art/overlay-normal-2.png',
  'card-art/overlay-normal-20.png',
  'card-art/overlay-normal-21.png',
  'card-art/overlay-normal-22.png',
  'card-art/overlay-normal-23.png',
  'card-art/overlay-normal-3.png',
  'card-art/overlay-normal-4.png',
  'card-art/overlay-normal-5.png',
  'card-art/overlay-normal-6.png',
  'card-art/overlay-normal-7.png',
  'card-art/overlay-normal-8.png',
  'card-art/overlay-normal-9.png',
  'card-art/overlay-reborn-1.png',
  'card-art/overlay-reborn-2.png',
  'card-art/overlay-reborn-3.png',
  'card-art/overlay-reborn-4.png',
  'card-art/overlay-reborn-5.png',
  'card-art/overlay-reborn-6.png',
  'card-art/overlay-reborn-7.png',
  'card-art/slots-episode.png',
  'card-art/slots-normal.png',
  'card-art/slots-reborn.png',
  'card-art/star-1.png',
  'card-art/star-2.png',
  'card-art/star-3.png',
  'card-art/star-4.png',
  'card-art/star-5.png',
  'card-art/star-6.png',
  'card-art/star-7.png',
  'lobby-art/hover/btn_d-over.png',
  'lobby-art/hover/btn_d-up.png',
  'lobby-art/hover/btn_h-over.png',
  'lobby-art/hover/btn_h-up.png',
  'lobby-art/hover/friend-over.png',
  'lobby-art/hover/friend-up.png',
  'lobby-art/hover/item-over.png',
  'lobby-art/hover/item-up.png',
  'lobby-art/hover/record-over.png',
  'lobby-art/hover/record-up.png',
  'lobby-darkroom-art/event-frame-3.png',
  'lobby-darkroom-art/event-frame-4.png',
  'lobby-darkroom-art/event-frame-7.png',
  'lobby-deck-combine-art/combined-frame-max2.png',
  'lobby-deck-combine-art/combined-frame-max3.png',
  'lobby-deck-combine-art/combined-frame-max4.png',
  'lobby-deck-combine-art/combined-frame-max5.png',
  'lobby-shop-art/card-frame-0.png',
  'lobby-shop-art/card-frame-1.png',
  'lobby-shop-art/card-frame-2.png',
  'lobby-shop-art/card-frame-3.png',
  'lobby-shop-art/card-frame-4.png',
  'lobby-shop-art/card-frame-5.png',
  'lobby-shop-art/card-frame-6.png',
  'lobby-shop-art/card-frame-7.png',
  'option-art/back-over.png',
  'option-art/back.png',
  'quest-art/quest-select-map-over.png',
  'quest-art/quest-select-map-up.png',
  'quest-result-art/treasure-card-back.png',
]);

/** The retina copy's URL for an original art URL (absolute, /source-login/…, or /fluid2/… proxied), else null. */
export function hdArtUrl(url) {
  const { origin, pathname } = new URL(url, location.href);
  if (origin !== location.origin) return null;
  const match = /^\/(?:source-login|fluid2)\/(.+)$/.exec(pathname);
  return match && HD.has(match[1]) ? `/fluid2/hd/${match[1]}` : null;
}

/** The URL to load for an original art URL: its retina copy when there is one. */
export function artUrl(url) {
  return hdArtUrl(url) ?? String(url);
}

/** Load an original layer, from its retina copy when there is one; the element keeps its logical size in hdScale. */
export function artImage(url) {
  const image = new Image();
  const hd = hdArtUrl(url);
  image.dataset.hdScale = hd ? String(HD_SCALE) : '1';
  image.src = hd ?? String(url);
  return image;
}

/** An image's size in stage pixels: retina copies count at the original's size. */
export function artSize(image) {
  const scale = Number(image?.dataset?.hdScale) || 1;
  return [(image.naturalWidth ?? image.width) / scale, (image.naturalHeight ?? image.height) / scale];
}

/** drawImage at the original's size, whatever resolution the image was loaded at. */
export function drawArt(context, image, x, y) {
  const [width, height] = artSize(image);
  context.drawImage(image, x, y, width, height);
}
