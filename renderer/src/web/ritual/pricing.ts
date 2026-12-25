import type { RitualItemName, RitualScanItem } from "@ipc/types";
import type { CurrencyValue, usePoeninja } from "@/web/background/Prices";

export interface PricedItem extends RitualScanItem {
  /** price of the whole stack, from cheapest to the most expensive guess */
  price?: CurrencyValue;
  /** in divines, the lowest one */
  value: number;
  isUncertain: boolean;
  isBest: boolean;
}

interface Dependencies extends Pick<
  ReturnType<typeof usePoeninja>,
  "findPriceByQuery" | "autoCurrency"
> {
  /** base types of a unique item */
  findBases: (refName: string) => string[];
}

// Upgraded by a player, items in rewards never have such base
const UPGRADED_BASE = "Runemastered ";

export function priceItems(
  items: RitualScanItem[],
  deps: Dependencies,
): PricedItem[] {
  const priced = items.map((item): PricedItem => {
    const prices = [...item.names, ...item.similar].map((name) =>
      findPrices(name, deps),
    );
    const known = prices.flat();
    const isStack = item.names[0]?.ns === "ITEM";
    const result: PricedItem = {
      ...item,
      value: 0,
      isUncertain:
        item.similar.length > 0 ||
        // only some of the possible items have a price
        (known.length > 0 && prices.some((found) => !found.length)) ||
        (isStack && item.quantity == null),
      isBest: false,
    };
    if (!known.length) return result;

    const quantity = item.quantity ?? 1;
    const min = Math.min(...known) * quantity;
    const max = Math.max(...known) * quantity;
    result.value = min;
    if (min !== max) {
      result.price = deps.autoCurrency([min, max]);
      result.isUncertain = true;
    } else {
      result.price = deps.autoCurrency(min);
    }
    return result;
  });

  const best = Math.max(0, ...priced.map((item) => item.value));
  if (best > 0 && priced.length > 1) {
    for (const item of priced) item.isBest = item.value === best;
  }
  return priced;
}

function findPrices(
  { ns, refName }: RitualItemName,
  { findPriceByQuery, findBases }: Dependencies,
): number[] {
  if (ns === "ITEM") {
    const found = findPriceByQuery({ ns, name: refName });
    return found ? [found.primaryValue] : [];
  }
  const bases = new Set(
    findBases(refName).filter((base) => !base.startsWith(UPGRADED_BASE)),
  );
  return Array.from(bases).flatMap((variant) => {
    const found = findPriceByQuery({ ns, name: refName, variant });
    return found ? [found.primaryValue] : [];
  });
}

export function isInside(
  rect: RitualScanItem["rect"],
  x: number,
  y: number,
): boolean {
  return (
    x >= rect.x &&
    x < rect.x + rect.width &&
    y >= rect.y &&
    y < rect.y + rect.height
  );
}
