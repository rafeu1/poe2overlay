import { dot, normalize, toGray } from "./pixels";

/** Size of a single inventory cell, in pixels */
export const CELL = 16;
/** Color of a cell with an item, icons are drawn over it (RGB) */
export const CELL_BACKGROUND = [3, 3, 32];

export interface IconName {
  ns: "ITEM" | "UNIQUE";
  refName: string;
}

export interface IconHeader {
  /** size in cells */
  w: number;
  h: number;
  /** items that look the same */
  names: IconName[];
}

interface Icon extends IconHeader {
  rgb: Uint8Array;
  /** normalized, one for each mask */
  gray: Float32Array[];
}

export interface IconGroup {
  w: number;
  h: number;
  masks: Mask[];
  icons: Icon[];
}

interface Mask {
  gray: Uint8Array;
  color: Uint8Array;
}

export interface IconMatch {
  names: IconName[];
  score: number;
}

const COLOR_CANDIDATES = 12;
/** Border of a deferred item */
const FRAME = 2;

/** Format: length of the JSON, JSON with `IconHeader[]`, RGB of every icon. */
export function encodeIconBank(
  icons: Array<IconHeader & { rgb: Uint8Array }>,
): Buffer {
  const header = Buffer.from(
    JSON.stringify(icons.map(({ w, h, names }) => ({ w, h, names }))),
  );
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length);
  return Buffer.concat([length, header, ...icons.map((icon) => icon.rgb)]);
}

export function decodeIconBank(file: Buffer): IconGroup[] {
  const headerEnd = 4 + file.readUInt32LE(0);
  const headers: IconHeader[] = JSON.parse(file.toString("utf8", 4, headerEnd));

  const groups = new Map<string, IconGroup>();
  let pos = headerEnd;
  for (const header of headers) {
    const { w, h } = header;
    const key = `${w}x${h}`;
    let group = groups.get(key);
    if (!group) {
      group = { w, h, masks: createMasks(w, h), icons: [] };
      groups.set(key, group);
    }
    const size = w * h * CELL * CELL * 3;
    const rgb = Uint8Array.from(file.subarray(pos, pos + size));
    pos += size;
    const gray = toGray(rgb);
    group.icons.push({
      ...header,
      rgb,
      gray: group.masks.map((mask) => normalize(gray, mask.gray)),
    });
  }
  if (pos !== file.length) throw new Error("Icon bank is damaged");
  return Array.from(groups.values());
}

export function matchIcon(group: IconGroup, rgb: Float32Array): IconMatch[] {
  let best: IconMatch[] = [];
  let bestScore = -1;
  for (let i = 0; i < group.masks.length; ++i) {
    const matches = matchWithMask(group, i, rgb);
    // similar items make a coincidence more likely, the gap accounts for it
    const score = matches[0].score * 2 - (matches[1]?.score ?? 0);
    if (score > bestScore) {
      best = matches;
      bestScore = score;
    }
  }
  return best;
}

function matchWithMask(
  group: IconGroup,
  maskIdx: number,
  rgb: Float32Array,
): IconMatch[] {
  const mask = group.masks[maskIdx];
  const gray = normalize(toGray(rgb), mask.gray);
  const matches = group.icons
    .map((icon) => ({ icon, score: dot(icon.gray[maskIdx], gray) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, COLOR_CANDIDATES);

  if (isColorful(rgb, mask.gray)) {
    const color = normalize(rgb, mask.color);
    const chroma = normalize(toChroma(rgb), mask.color);
    for (const match of matches) {
      const iconRgb = Float32Array.from(match.icon.rgb);
      // some omens have the same shape and differ only in a color of sparks
      match.score =
        match.score * 0.4 +
        dot(normalize(iconRgb, mask.color), color) * 0.4 +
        dot(normalize(toChroma(iconRgb), mask.color), chroma) * 0.2;
    }
    matches.sort((a, b) => b.score - a.score);
  }
  return matches.map(({ icon, score }) => ({ names: icon.names, score }));
}

function toChroma(rgb: Float32Array): Float32Array {
  const gray = toGray(rgb);
  return rgb.map((value, i) => value - gray[Math.floor(i / 3)]);
}

/** Items that player can't afford are drawn without a color */
function isColorful(rgb: Float32Array, mask: Uint8Array) {
  let colored = 0;
  let count = 0;
  for (let i = 0; i < mask.length; ++i) {
    if (!mask[i]) continue;
    count += 1;
    if (Math.abs(rgb[i * 3] - rgb[i * 3 + 1]) > 14) colored += 1;
  }
  return colored / count > 0.05;
}

function createMasks(w: number, h: number): Mask[] {
  const masks = [createMask(w, h)];
  if (w === 2 && (h === 2 || h === 3)) masks.push(hideSockets(masks[0], h));
  return masks.map((gray) => ({ gray, color: tripled(gray) }));
}

/** Four sockets hide the most of an item */
function hideSockets(mask: Uint8Array, h: number): Uint8Array {
  const width = 2 * CELL;
  const top = h === 2 ? 0.5 : 1;
  return mask.map((isUsed, i) => {
    const x = ((i % width) + 0.5) / CELL;
    const y = (Math.floor(i / width) + 0.5) / CELL;
    const isSocket = [0.5, 1.5].some((cx) =>
      [top, top + 1].some((cy) => Math.hypot(x - cx, y - cy) < 0.42),
    );
    return isSocket ? 0 : isUsed;
  });
}

/** Hides the frame, stack size, and the mark of a deferred item */
function createMask(w: number, h: number): Uint8Array {
  const width = w * CELL;
  const height = h * CELL;
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      const isFrame = Math.min(x, y, width - 1 - x, height - 1 - y) < FRAME;
      const isStackSize = x < 4 && y < 7;
      const isDeferMark = x >= width - 6 && y >= height - 6;
      mask[y * width + x] = isFrame || isStackSize || isDeferMark ? 0 : 1;
    }
  }
  return mask;
}

function tripled(mask: Uint8Array): Uint8Array {
  return Uint8Array.from(
    { length: mask.length * 3 },
    (_, i) => mask[Math.floor(i / 3)],
  );
}
