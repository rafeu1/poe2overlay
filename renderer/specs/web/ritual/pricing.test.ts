import { describe, expect, it } from "vitest";
import type { RitualScanItem } from "@ipc/types";
import { priceItems } from "@/web/ritual/pricing";

const PRICES: Record<string, number> = {
  "Omen of Light": 2,
  "Chaos Orb": 0.04,
  "Perfect Chaos Orb": 2.5,
  "Birth of Fury/Stone Greaves": 0.003,
  "Birth of Fury/Runemastered Stone Greaves": 0.34,
};

const item = (
  names: string[],
  rest: Partial<RitualScanItem> = {},
): RitualScanItem => ({
  rect: { x: 0, y: 0, width: 0.1, height: 0.1 },
  names: names.map((refName) => ({ ns: "ITEM", refName })),
  similar: [],
  quantity: 1,
  ...rest,
});

const price = (...items: RitualScanItem[]) =>
  priceItems(items, {
    findPriceByQuery: (({ name, variant }: any) => {
      const value = PRICES[variant ? `${name}/${variant}` : name];
      return value ? { primaryValue: value } : null;
    }) as any,
    autoCurrency: (value) => {
      const [min, max] = Array.isArray(value) ? value : [value, value];
      return { min, max, currency: "div" };
    },
    findBases: () => ["Stone Greaves", "Runemastered Stone Greaves"],
  });

describe("ritual prices", () => {
  it("multiplies by stack size and marks the best", () => {
    const [omen, orbs] = price(
      item(["Omen of Light"]),
      item(["Chaos Orb"], { quantity: 10 }),
    );
    expect(omen).toMatchObject({ value: 2, isBest: true, isUncertain: false });
    expect(orbs.price?.min).toBeCloseTo(0.4);
    expect(orbs.isBest).toBe(false);
  });

  it("shows a range when items look the same", () => {
    const [orb] = price(item(["Chaos Orb", "Perfect Chaos Orb"]));
    expect(orb.price).toMatchObject({ min: 0.04, max: 2.5 });
    expect(orb.isUncertain).toBe(true);
  });

  it("ignores price of an upgraded base of a unique", () => {
    const [boots] = price(
      item([], {
        names: [{ ns: "UNIQUE", refName: "Birth of Fury" }],
        quantity: null,
      }),
    );
    expect(boots.price).toMatchObject({ min: 0.003, max: 0.003 });
    expect(boots.isUncertain).toBe(false);
  });

  it("is uncertain when stack size or name is not", () => {
    const [noSize, similar] = price(
      item(["Omen of Light"], { quantity: null }),
      item(["Omen of Light"], {
        similar: [{ ns: "ITEM", refName: "Unknown" }],
      }),
    );
    expect(noSize.isUncertain).toBe(true);
    expect(similar.isUncertain).toBe(true);
  });

  it("has no price for not recognized items", () => {
    const [unknown] = price(item([]));
    expect(unknown).toMatchObject({ value: 0, isBest: false });
    expect(unknown.price).toBeUndefined();
  });
});
