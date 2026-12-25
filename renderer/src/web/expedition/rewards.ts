import { distance } from "fastest-levenshtein";

export interface OcrLine {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RewardName {
  refName: string;
  /** as displayed by the game client */
  name: string;
}

export interface RewardRow {
  line: OcrLine;
  /** `null` when the number was not readable */
  quantity: number | null;
  /** `null` when row is a reward, but its name was not recognized */
  refName: string | null;
}

// Letters that the recognizer returns instead of digits, e.g. "lox" = "10x"
const DIGIT_LOOKALIKE: Record<string, string> = {
  "l": "1",
  "I": "1",
  "i": "1",
  "|": "1",
  "o": "0",
  "O": "0",
};
const QUANTITY =
  /^(?:\S{1,2}\s+)??[^\p{L}\p{N}|]*([\dlIi|oO]{0,3})\s?[xX×][^\p{L}\p{N}]*\s(.+)$/u;
const GEM_REWARD =
  /^\s*(?:[\dlIi|oO]{1,3}\s?[xX]\s+)?\p{L}[^:]{2,24}:\s*(.+)$/u;

const MAX_ERROR_RATE = 0.15;
/** Rows of the panel are aligned to the right */
const ALIGN_TOLERANCE = 0.012;

export function createRewardMatcher(rewards: RewardName[]) {
  const candidates = rewards.map(({ refName, name }) => ({
    refName,
    name: normalize(name),
    level: levelOf(name),
  }));

  return function matchName(text: string): string | null {
    const name = normalize(text);
    const level = levelOf(text);

    let best = { refName: "", distance: Infinity };
    let secondDistance = Infinity;
    for (const candidate of candidates) {
      // price of "Level 19" and "Level 20" is very different, never guess
      if (candidate.level !== level) continue;

      const d = distance(name, candidate.name);
      if (d < best.distance) {
        if (candidate.refName !== best.refName) secondDistance = best.distance;
        best = { refName: candidate.refName, distance: d };
      } else if (d < secondDistance && candidate.refName !== best.refName) {
        secondDistance = d;
      }
    }

    if (best.distance === 0) return best.refName;
    if (best.distance > Math.max(1, Math.floor(name.length * MAX_ERROR_RATE)))
      return null;
    // two similar names, wrong price is worse than no price
    if (secondDistance - best.distance < 2) return null;
    return best.refName;
  };
}

export function findRewardRows(
  lines: OcrLine[],
  matchName: (text: string) => string | null,
): RewardRow[] {
  const rows: RewardRow[] = [];
  for (const line of lines) {
    const row = parseLine(line, matchName);
    if (row) rows.push(row);
  }
  return largestAlignedGroup(rows).sort((a, b) => a.line.y - b.line.y);
}

function parseLine(
  line: OcrLine,
  matchName: (text: string) => string | null,
): RewardRow | null {
  const gem = GEM_REWARD.exec(line.text);
  if (gem) {
    const refName = matchName(gem[1]);
    // chat messages also have a colon
    return refName ? { line, quantity: 1, refName } : null;
  }

  const stack = QUANTITY.exec(line.text);
  if (stack) {
    const quantity = Number(
      stack[1].replace(/\D/g, (char) => DIGIT_LOOKALIKE[char]),
    );
    return {
      line,
      quantity: quantity || null,
      refName: matchName(stack[2]),
    };
  }

  // Unique items have no quantity. For the rest it means that recognizer
  // has lost it, and assuming "1x" would show a wrong price.
  const refName = matchName(line.text);
  if (!refName) return null;
  return { line, quantity: isUniqueReward(refName) ? 1 : null, refName };
}

export function isUniqueReward(refName: string): boolean {
  return /\bunique\b/i.test(refName);
}

/**
 * Same image recognized at different scales makes different mistakes.
 * A value is taken if either pass has it, and dropped when they disagree.
 */
export function mergePasses(passes: RewardRow[][]): RewardRow[] {
  const merged: RewardRow[] = [];
  for (const row of passes.flat()) {
    const same = merged.find(
      ({ line }) =>
        Math.abs(centerOf(line) - centerOf(row.line)) < line.height / 2,
    );
    if (!same) {
      merged.push({ ...row });
      continue;
    }
    if (same.refName == null) {
      same.refName = row.refName;
    } else if (row.refName != null && row.refName !== same.refName) {
      same.refName = null;
    }
    if (same.quantity == null) {
      same.quantity = row.quantity;
    } else if (row.quantity != null && row.quantity !== same.quantity) {
      same.quantity = null;
    }
  }
  return merged.sort((a, b) => a.line.y - b.line.y);
}

function centerOf(line: OcrLine) {
  return line.y + line.height / 2;
}

// Whole game window is recognized, so there can be item labels
// on the ground that look just like a reward.
function largestAlignedGroup(rows: RewardRow[]): RewardRow[] {
  const rightEdge = ({ line }: RewardRow) => line.x + line.width;

  let largest: RewardRow[] = [];
  let largestScore = 0;
  for (const anchor of rows) {
    const group = rows.filter(
      (row) => Math.abs(rightEdge(row) - rightEdge(anchor)) <= ALIGN_TOLERANCE,
    );
    const score = group.filter((row) => row.refName != null).length;
    if (score > largestScore) {
      largest = group;
      largestScore = score;
    }
  }
  return largest;
}

// Both sides are folded, so typical misreads cost nothing: "Gloonn" = "Gloom"
function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/[1l]/g, "i")
    .replace(/0/g, "o")
    .replace(/m|tn|rn/g, "nn");
}

/** "Uncut Skill Gem (Level 19)" */
function levelOf(text: string): string {
  return /\([^()\d]*(\d+)\W*$/.exec(text)?.[1] ?? "";
}
