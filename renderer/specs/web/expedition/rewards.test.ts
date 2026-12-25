import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import {
  createRewardMatcher,
  findRewardRows,
  mergePasses,
  OcrLine,
} from "@/web/expedition/rewards";
import { priceRows } from "@/web/expedition/pricing";

const { rewards } = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../../public/data/remnants.json"),
    "utf8",
  ),
) as { rewards: Array<{ refReward: string }> };
const refNames = [...new Set(rewards.map((r) => r.refReward))];
const matchName = createRewardMatcher(
  refNames.map((refName) => ({ refName, name: refName })),
);

function lines(...texts: string[]): OcrLine[] {
  return texts.map((text, i) => ({
    text,
    x: 0.3 - text.length * 0.005,
    y: 0.2 + i * 0.05,
    width: text.length * 0.005,
    height: 0.02,
  }));
}
const read = (...texts: string[]) =>
  findRewardRows(lines(...texts), matchName).map((r) => [
    r.quantity,
    r.refName,
  ]);

describe("expedition rewards", () => {
  it("matches every known reward with itself", () => {
    for (const name of refNames) expect(matchName(name)).toBe(name);
  });

  // all texts below are real output of Windows OCR
  it.each([
    ["IX Sovereign Alloy", 1, "Sovereign Alloy"],
    ["lx Prisnnatic Alloy", 1, "Prismatic Alloy"],
    ["lox Divine Orb", 10, "Divine Orb"],
    ["3x Greater Orb of Augtnentation", 3, "Greater Orb of Augmentation"],
    ["6x Blackslnith's Whetstone", 6, "Blacksmith's Whetstone"],
    ["IX Katla's Gloonn", 1, "Katla's Gloom"],
    ["o IX Lady Hestra's Rune of Winter", 1, "Lady Hestra's Rune of Winter"],
    ["IX/ Adaptive Alloy", 1, "Adaptive Alloy"],
    ["lx Uncut spirit Gem (Level 19)", 1, "Uncut Spirit Gem (Level 19)"],
    ["Skill: Rain of Blades", 1, "Rain of Blades"],
    ["Unique Amulet", 1, "Unique Amulet"],
  ])("reads %s", (text, quantity, refName) => {
    expect(read(text)).toEqual([[quantity, refName]]);
  });

  it("does not assume a quantity that was not recognized", () => {
    expect(read("Greater Orb of Transmutation", "'x Regal Orb")).toEqual([
      [null, "Greater Orb of Transmutation"],
      [null, "Regal Orb"],
    ]);
  });

  it("does not guess level of a gem", () => {
    expect(read("1x Divine Orb", "1x Uncut Skill Gem (Level 18)")).toEqual([
      [1, "Divine Orb"],
      [1, null],
    ]);
  });

  it("ignores unrelated text", () => {
    expect(read("Runeshape Combinations", "Player: hello", "12 / 50")).toEqual(
      [],
    );
  });

  it("ignores item labels outside of the panel", () => {
    const panel = lines("2x Divine Orb", "1x Chaos Orb");
    const ground = { ...lines("3x Chaos Orb")[0], x: 0.6, y: 0.9 };
    expect(findRewardRows([...panel, ground], matchName)).toHaveLength(2);
  });

  it("merges passes", () => {
    const pass = (...texts: string[]) =>
      findRewardRows(lines(...texts), matchName);
    const merged = mergePasses([
      pass("Greater Orb of Augmentation", "3x Chaos Orb", "1x Divine Orb"),
      pass("3x Greater Orb of Augmentation", "8x Chaos Orb", "1x Divine Orb"),
    ]);
    expect(merged.map((r) => [r.quantity, r.refName])).toEqual([
      [3, "Greater Orb of Augmentation"],
      [null, "Chaos Orb"],
      [1, "Divine Orb"],
    ]);
  });
});

describe("expedition pricing", () => {
  const db: Record<string, { value: number; volume: number }> = {
    "Divine Orb": { value: 1, volume: 5000 },
    "Chaos Orb": { value: 0.02, volume: 900 },
    "Mystic Alloy": { value: 0.1, volume: 0.2 },
  };
  const prices = {
    findPriceByQuery: ({ name }: { name: string }) =>
      db[name] && {
        primaryValue: db[name].value,
        volumePrimaryValue: db[name].volume,
        sparkline: { totalChange: 5, data: [] },
      },
    autoCurrency: (value: number) => ({
      min: value,
      max: value,
      currency: "div",
    }),
  } as unknown as Parameters<typeof priceRows>[1];
  const price = (...texts: string[]) =>
    priceRows(findRewardRows(lines(...texts), matchName), prices);

  it("compares value of a whole stack", () => {
    const rows = price("10x Chaos Orb", "1x Mystic Alloy", "Skill: Skyfall");
    expect(rows.map((r) => r.total?.min)).toEqual([0.2, 0.1, undefined]);
    expect(rows.map((r) => r.isBest)).toEqual([true, false, false]);
    expect(rows.map((r) => r.isLowVolume)).toEqual([false, true, false]);
  });

  it("has no total without a quantity", () => {
    const [row, best] = price("Divine Orb", "1x Chaos Orb");
    expect(row.unit?.min).toBe(1);
    expect(row.total).toBeUndefined();
    expect(row.isBest).toBe(false);
    expect(best.isBest).toBe(true);
  });
});
