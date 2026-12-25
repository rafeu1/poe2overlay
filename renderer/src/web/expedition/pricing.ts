import type { CurrencyValue, usePoeninja } from "@/web/background/Prices";
import type { RewardRow } from "./rewards";

export interface PricedRow extends RewardRow {
  /** price of a single item */
  unit?: CurrencyValue;
  /** price of a whole stack, missing if quantity is unknown */
  total?: CurrencyValue;
  itemsPerHour?: number;
  isLowVolume: boolean;
  /** in percents */
  weekChange?: number;
  isBest: boolean;
}

type Prices = Pick<
  ReturnType<typeof usePoeninja>,
  "findPriceByQuery" | "autoCurrency"
>;

// in divines and items
const LOW_VOLUME_VALUE = 1;
const LOW_VOLUME_ITEMS = 5;

export function priceRows(rows: RewardRow[], prices: Prices): PricedRow[] {
  let bestValue = 0;
  let best: PricedRow | undefined;

  const priced = rows.map((row): PricedRow => {
    const result: PricedRow = { ...row, isLowVolume: false, isBest: false };
    if (row.refName == null) return result;

    // Rewards that are skill gems or a random unique have no price
    const found = prices.findPriceByQuery({ ns: "ITEM", name: row.refName });
    if (!found) return result;

    result.unit = prices.autoCurrency(found.primaryValue);
    result.weekChange = found.sparkline?.totalChange;
    if ("volumePrimaryValue" in found) {
      result.itemsPerHour = found.volumePrimaryValue / found.primaryValue;
      result.isLowVolume =
        found.volumePrimaryValue < LOW_VOLUME_VALUE &&
        result.itemsPerHour < LOW_VOLUME_ITEMS;
    }
    if (row.quantity != null) {
      const value = found.primaryValue * row.quantity;
      result.total = prices.autoCurrency(value);
      if (value > bestValue) {
        bestValue = value;
        best = result;
      }
    }
    return result;
  });

  if (best && priced.length > 1) best.isBest = true;
  return priced;
}
