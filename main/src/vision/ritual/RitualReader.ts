import type { ImageData } from "../utils";
import {
  CELL,
  type IconGroup,
  type IconMatch,
  type IconName,
  matchIcon,
} from "./icon-bank";
import {
  dot,
  normalize,
  type Pixels,
  type Rect,
  resample,
  toGray,
} from "./pixels";
import { DIGITS, WINDOW } from "./ui-templates";

const COLUMNS = 12;
const ROWS = 10;
/** Position of the grid when window of the game is 1920x1080 */
const GRID = { x: 307.5, y: 266.5, width: 632, height: 527.5 };

const DEFER_BUTTON = { x: 832, y: 192, width: 60, height: 60 };

const MIN_WINDOW_SCORE = 0.6;
const MIN_ICON_SCORE = 0.75;
/** Sockets hide a part of the item, but still nothing else is similar to it */
const MIN_HIDDEN_ICON_SCORE = 0.45;
const MIN_HIDDEN_ICON_GAP = 0.15;
/** Closer results are too similar to be sure */
const MIN_SCORE_GAP = 0.02;
/** A large item is never a coincidence, unlike a single cell of it */
const CELL_BONUS = 0.03;
const MIN_FIRST_DIGIT_SCORE = 0.7;
const MIN_DIGIT_SCORE = 0.66;

export interface RitualItem {
  /** position and size are fractions (0-1) of the captured image */
  rect: Rect;
  /** more than one if items look the same, empty if not recognized */
  names: IconName[];
  /** not empty if another item looks almost the same */
  similar: IconName[];
  /** `null` if item can't be stacked, or number was not readable */
  quantity: number | null;
}

export interface RitualWindow {
  grid: Rect;
  deferButton: Rect;
  items: RitualItem[];
}

interface Location {
  x: number;
  y: number;
  /** 1 when interface has the same size as in 1080p */
  scale: number;
  score: number;
}

interface Template {
  width: number;
  height: number;
  mask: Uint8Array;
  pixels: Float32Array;
}

export function readRitualWindow(
  image: ImageData,
  icons: IconGroup[],
): RitualWindow | null {
  const screen: Pixels = { ...image, channels: 4 };
  const location = findWindow(screen);
  if (!location) return null;

  const toScreen = (rect: Rect): Rect => ({
    x: location.x + (rect.x - WINDOW.x) * location.scale,
    y: location.y + (rect.y - WINDOW.y) * location.scale,
    width: rect.width * location.scale,
    height: rect.height * location.scale,
  });
  const grid = toScreen(GRID);
  // the game has BGRA, and icons are RGB
  const cells = resample(screen, grid, COLUMNS * CELL, ROWS * CELL, 3);
  for (let i = 0; i < cells.length; i += 3) {
    [cells[i], cells[i + 2]] = [cells[i + 2], cells[i]];
  }

  const toFraction = (rect: Rect): Rect => ({
    x: rect.x / image.width,
    y: rect.y / image.height,
    width: rect.width / image.width,
    height: rect.height / image.height,
  });
  const cellWidth = grid.width / COLUMNS;
  const cellHeight = grid.height / ROWS;

  return {
    grid: toFraction(grid),
    deferButton: toFraction(toScreen(DEFER_BUTTON)),
    items: findItems(cells, icons).map(({ x, y, w, h, matches }) => {
      const rect = {
        x: grid.x + x * cellWidth,
        y: grid.y + y * cellHeight,
        width: w * cellWidth,
        height: h * cellHeight,
      };
      const [best, second] = matches;
      return {
        rect: toFraction(rect),
        names: best?.names ?? [],
        similar:
          second && best.score - second.score < MIN_SCORE_GAP
            ? second.names
            : [],
        quantity:
          w * h === 1 ? readStackSize(screen, rect, location.scale) : null,
      };
    }),
  };
}

export function findWindow(screen: Pixels): Location | null {
  const base = screen.height / 1080;

  // Position depends on the open panels, and size on the settings
  const COARSE = 0.125;
  const coarse = shrink(screen, COARSE / base);
  let best: Location = { x: 0, y: 0, scale: base, score: -1 };
  for (const zoom of [
    1, 0.95, 1.05, 0.9, 1.1, 0.85, 1.15, 0.8, 1.2, 1.3, 1.4,
  ]) {
    const template = scaledWindow(COARSE * zoom);
    const found = search(coarse, template, {
      x: 0,
      y: 0,
      width: coarse.width - template.width,
      height: Math.min(coarse.height - template.height, coarse.height / 2),
    });
    if (found.score > best.score) {
      best = {
        x: (found.x * base) / COARSE,
        y: (found.y * base) / COARSE,
        scale: base * zoom,
        score: found.score,
      };
    }
  }
  if (best.score < MIN_WINDOW_SCORE * 0.7) return null;

  // Refine, first position then size
  for (const { detail, radius, zooms } of [
    { detail: 0.25, radius: 3, zooms: [0.975, 1, 1.025] },
    { detail: 0.5, radius: 3, zooms: [0.99, 1, 1.01] },
    { detail: 0.5, radius: 2, zooms: [0.995, 0.9975, 1, 1.0025, 1.005] },
  ]) {
    const image = shrink(screen, detail / base);
    let refined: Location = { ...best, score: -1 };
    for (const zoom of zooms) {
      const scale = best.scale * zoom;
      const template = scaledWindow((detail * scale) / base);
      const centerX =
        best.x + ((WINDOW.width / WINDOW.scale) * (best.scale - scale)) / 2;
      const x = Math.round((centerX * detail) / base);
      const y = Math.round((best.y * detail) / base);
      const found = search(image, template, {
        x: x - radius,
        y: y - radius,
        width: radius * 2,
        height: radius * 2,
      });
      if (found.score > refined.score) {
        refined = {
          x: (found.x * base) / detail,
          y: (found.y * base) / detail,
          scale,
          score: found.score,
        };
      }
    }
    best = refined;
  }
  return best.score >= MIN_WINDOW_SCORE ? best : null;
}

function shrink(screen: Pixels, scale: number) {
  const width = Math.round(screen.width * scale);
  const height = Math.round(screen.height * scale);
  const bgr = resample(
    screen,
    { x: 0, y: 0, width: screen.width, height: screen.height },
    width,
    height,
    3,
  );
  const pixels = new Float32Array(width * height);
  for (let i = 0; i < pixels.length; ++i) {
    pixels[i] =
      0.114 * bgr[i * 3] + 0.587 * bgr[i * 3 + 1] + 0.299 * bgr[i * 3 + 2];
  }
  return { width, height, pixels };
}

/** Best position of a template, with a precision of a fraction of a pixel */
function search(
  image: { width: number; height: number; pixels: Float32Array },
  template: Template,
  area: Rect,
) {
  const scoreAt = (x: number, y: number) => {
    if (
      x < 0 ||
      y < 0 ||
      x + template.width > image.width ||
      y + template.height > image.height
    )
      return -1;
    let sum = 0;
    let squares = 0;
    let product = 0;
    let count = 0;
    let i = 0;
    for (let row = 0; row < template.height; ++row) {
      let pos = (y + row) * image.width + x;
      for (let column = 0; column < template.width; ++column, ++i, ++pos) {
        if (!template.mask[i]) continue;
        const value = image.pixels[pos];
        sum += value;
        squares += value * value;
        product += value * template.pixels[i];
        count += 1;
      }
    }
    const variance = squares - (sum * sum) / count;
    return variance > 1 ? product / Math.sqrt(variance) : -1;
  };

  let best = { x: 0, y: 0, score: -1 };
  for (let y = area.y; y <= area.y + area.height; ++y) {
    for (let x = area.x; x <= area.x + area.width; ++x) {
      const score = scoreAt(x, y);
      if (score > best.score) best = { x, y, score };
    }
  }
  const { x, y, score } = best;
  return {
    x: x + peakOffset(scoreAt(x - 1, y), score, scoreAt(x + 1, y)),
    y: y + peakOffset(scoreAt(x, y - 1), score, scoreAt(x, y + 1)),
    score,
  };
}

function peakOffset(before: number, peak: number, after: number) {
  const curve = before - 2 * peak + after;
  if (before < 0 || after < 0 || curve >= 0) return 0;
  return (before - after) / (2 * curve);
}

function decode(base64: string): Pick<Template, "mask" | "pixels"> {
  const bytes = Uint8Array.from(Buffer.from(base64, "base64"));
  return {
    mask: bytes.map((value) => (value ? 1 : 0)),
    pixels: Float32Array.from(bytes),
  };
}

const windowTemplate = decode(WINDOW.pixels);

function scaledWindow(scale: number): Template {
  const factor = scale / WINDOW.scale;
  const width = Math.round(WINDOW.width * factor);
  const height = Math.round(WINDOW.height * factor);
  // both dimensions must be scaled equally, not to the rounded size
  const rect = { x: 0, y: 0, width: width / factor, height: height / factor };
  const { mask, pixels } = windowTemplate;
  const data = new Float32Array(mask.length * 2);
  mask.forEach((isUsed, i) => {
    data[i * 2] = pixels[i];
    data[i * 2 + 1] = isUsed;
  });
  const scaled = resample(
    { width: WINDOW.width, height: WINDOW.height, channels: 2, data },
    rect,
    width,
    height,
    2,
  );
  const outMask = new Uint8Array(width * height);
  const outPixels = new Float32Array(width * height);
  for (let i = 0; i < outMask.length; ++i) {
    const coverage = scaled[i * 2 + 1];
    if (coverage < 0.6) continue;
    outMask[i] = 1;
    outPixels[i] = scaled[i * 2] / coverage;
  }
  return {
    width,
    height,
    mask: outMask,
    pixels: normalize(outPixels, outMask),
  };
}

interface FoundItem {
  x: number;
  y: number;
  w: number;
  h: number;
  matches: IconMatch[];
}

function findItems(cells: Float32Array, icons: IconGroup[]): FoundItem[] {
  const isEmpty = Array.from({ length: COLUMNS * ROWS }, (_, i) =>
    isEmptyCell(crop(cells, i % COLUMNS, Math.floor(i / COLUMNS), 1, 1)),
  );
  const candidates: Array<FoundItem & { priority: number }> = [];
  for (const group of icons) {
    const { w, h } = group;
    for (let y = 0; y + h <= ROWS; ++y) {
      for (let x = 0; x + w <= COLUMNS; ++x) {
        if (cellsOf({ x, y, w, h }).some((idx) => isEmpty[idx])) continue;
        const matches = matchIcon(group, crop(cells, x, y, w, h)).slice(0, 2);
        if (!isReliable(matches)) continue;
        const priority = matches[0].score + w * h * CELL_BONUS;
        candidates.push({ x, y, w, h, matches, priority });
      }
    }
  }
  candidates.sort((a, b) => b.priority - a.priority);

  const taken = new Uint8Array(COLUMNS * ROWS);
  const found: FoundItem[] = [];
  for (const { priority, ...item } of candidates) {
    const area = cellsOf(item);
    if (area.some((idx) => taken[idx])) continue;
    area.forEach((idx) => (taken[idx] = 1));
    found.push(item);
  }
  return [...found, ...findUnknownItems(cells, taken)];
}

function isReliable([best, second]: IconMatch[]) {
  return (
    best.score >= MIN_ICON_SCORE ||
    (best.score >= MIN_HIDDEN_ICON_SCORE &&
      best.score - (second?.score ?? 0) >= MIN_HIDDEN_ICON_GAP)
  );
}

/** Cells that are not empty, but nothing similar is known */
function findUnknownItems(cells: Float32Array, taken: Uint8Array): FoundItem[] {
  const isUnknown = (x: number, y: number) =>
    x < COLUMNS &&
    y < ROWS &&
    !taken[y * COLUMNS + x] &&
    hasItemBackground(crop(cells, x, y, 1, 1));

  const found: FoundItem[] = [];
  for (let y = 0; y < ROWS; ++y) {
    for (let x = 0; x < COLUMNS; ++x) {
      if (!isUnknown(x, y)) continue;
      let w = 1;
      let h = 1;
      // no way to know the size, the largest item is 2x4
      if (isUnknown(x + 1, y)) w = 2;
      while (h < 4 && isUnknown(x, y + h) && isUnknown(x + w - 1, y + h)) h++;
      const item = { x, y, w, h, matches: [] };
      cellsOf(item).forEach((idx) => (taken[idx] = 1));
      found.push(item);
    }
  }
  return found;
}

function isEmptyCell(rgb: Float32Array) {
  return !hasItemBackground(rgb) && toGray(rgb).every((value) => value < 45);
}

function hasItemBackground(rgb: Float32Array) {
  let blue = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    if (rgb[i + 2] - rgb[i] > 8) blue += 1;
  }
  return blue > rgb.length / 3 / 2;
}

function cellsOf({ x, y, w, h }: Omit<FoundItem, "matches">): number[] {
  return Array.from(
    { length: w * h },
    (_, i) => (y + Math.floor(i / w)) * COLUMNS + x + (i % w),
  );
}

function crop(
  cells: Float32Array,
  x: number,
  y: number,
  w: number,
  h: number,
): Float32Array {
  const width = w * CELL * 3;
  const out = new Float32Array(width * h * CELL);
  for (let row = 0; row < h * CELL; ++row) {
    const start = ((y * CELL + row) * COLUMNS + x) * CELL * 3;
    out.set(cells.subarray(start, start + width), row * width);
  }
  return out;
}

const digits = DIGITS.map(({ pixels, ...digit }) => {
  const template = decode(pixels);
  return {
    ...digit,
    mask: template.mask,
    pixels: normalize(template.pixels, template.mask),
  };
});

// in pixels of a digit template
const DIGIT_SCALE = 2;
const STACK_AREA = { width: 96, height: 52, margin: 4 };
const FIRST_DIGIT_MAX_X = 16;
const DIGIT_MAX_Y = 12;

export function readStackSize(
  screen: Pixels,
  cell: Rect,
  scale: number,
): number | null {
  const { width, height, margin } = STACK_AREA;
  const perPixel = scale / DIGIT_SCALE;
  const bgr = resample(
    screen,
    {
      x: cell.x - margin * perPixel,
      y: cell.y - margin * perPixel,
      width: width * perPixel,
      height: height * perPixel,
    },
    width,
    height,
    3,
  );
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; ++i) {
    gray[i] =
      0.114 * bgr[i * 3] + 0.587 * bgr[i * 3 + 1] + 0.299 * bgr[i * 3 + 2];
  }

  interface Hit {
    digit: string;
    x: number;
    y: number;
    score: number;
  }
  const bestIn = (
    xOf: (digit: (typeof digits)[number]) => [number, number],
    [minY, maxY]: [number, number],
  ) => {
    let best: Hit = { digit: "", x: 0, y: 0, score: -1 };
    for (const digit of digits) {
      const [minX, maxX] = xOf(digit);
      for (let y = Math.max(minY, -digit.offsetY); y <= maxY; ++y) {
        for (let x = Math.max(minX, -digit.offsetX); x <= maxX; ++x) {
          const left = x + digit.offsetX;
          const top = y + digit.offsetY;
          if (left + digit.width > width || top + digit.height > height)
            continue;
          const window = new Float32Array(digit.mask.length);
          for (let row = 0; row < digit.height; ++row) {
            const start = (top + row) * width + left;
            window.set(
              gray.subarray(start, start + digit.width),
              row * digit.width,
            );
          }
          const score = dot(normalize(window, digit.mask), digit.pixels);
          if (score > best.score) best = { digit: digit.digit, x, y, score };
        }
      }
    }
    return best;
  };

  let last = bestIn(() => [-8, FIRST_DIGIT_MAX_X], [-8, DIGIT_MAX_Y]);
  if (last.score < MIN_FIRST_DIGIT_SCORE) return null;
  let text = last.digit;
  while (text.length < 4) {
    const { digit, x, y } = last;
    const end = x + digits[Number(digit)].advance;
    const next = bestIn(
      // "11" is narrower than the font has it
      (d) => [end - (digit === "1" && d.digit === "1" ? 8 : 3), end + 3],
      [y - 1, y + 1],
    );
    if (next.score < MIN_DIGIT_SCORE) break;
    text += next.digit;
    last = next;
  }
  return Number(text) || null;
}
