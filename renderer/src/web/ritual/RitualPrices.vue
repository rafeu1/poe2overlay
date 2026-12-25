<template>
  <div class="absolute inset-0">
    <!-- hidden while the game shows a tooltip over them -->
    <template v-if="!hovered">
      <div
        v-for="(item, idx) in priced"
        :key="idx"
        class="absolute flex items-end border-2"
        :class="item.isBest ? 'border-green-500' : 'border-transparent'"
        :style="position(item.rect)"
      >
        <div
          class="flex w-full items-center justify-center gap-x-0.5 overflow-hidden whitespace-nowrap bg-black/80 text-sm leading-tight"
          :class="colorOf(item)"
        >
          <template v-if="item.price">
            <span
              >{{ format(item.price.min)
              }}<span v-if="item.isUncertain" class="text-orange-400"
                >?</span
              ></span
            >
            <img class="h-4 w-4" :src="CURRENCY_ICON[item.price.currency]" />
          </template>
          <span v-else>{{ item.names.length ? "–" : "?" }}</span>
        </div>
      </div>
    </template>
    <div
      v-if="details"
      class="absolute flex items-center justify-center gap-x-2 whitespace-nowrap bg-black/90 px-3"
      :style="detailsPosition"
    >
      <span v-if="!hovered" class="text-green-500"
        ><i class="fas fa-star"></i> {{ t(":best_pick") }}</span
      >
      <span v-if="!details.names.length" class="text-gray-400">{{
        t(":unknown_item")
      }}</span>
      <template v-else>
        <span class="truncate"
          ><span v-if="details.quantity && details.quantity > 1"
            >{{ details.quantity }}× </span
          >{{ details.names.map(nameOf).join(" / ") }}
          <span v-if="details.similar.length" class="text-orange-400">{{
            t(":or_similar", [details.similar.map(nameOf).join(" / ")])
          }}</span></span
        >
        <template v-if="details.price">
          <span class="font-bold">{{ formatRange(details.price) }}</span>
          <img class="h-6 w-6" :src="CURRENCY_ICON[details.price.currency]" />
        </template>
        <span v-else class="text-gray-500">{{ t(":no_price") }}</span>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { RitualItemName, RitualScan } from "@ipc/types";
import { ITEM_BY_REF } from "@/assets/data";
import { useI18nNs } from "@/web/i18n";
import {
  CurrencyValue,
  displayRounding,
  usePoeninja,
} from "@/web/background/Prices";
import { isInside, PricedItem, priceItems } from "./pricing";

const CURRENCY_ICON = {
  div: "/images/divine.png",
  exalted: "/images/exa.png",
  chaos: "/images/chaos.png",
};

const props = defineProps<{
  items: RitualScan["items"];
  grid: RitualScan["grid"];
  pointer: { x: number; y: number };
}>();

const { t } = useI18nNs("expedition");
const { findPriceByQuery, autoCurrency, xchgRate } = usePoeninja();

const priced = computed(() => {
  // prices are not reactive, but the exchange rate is updated with them
  // eslint-disable-next-line @typescript-eslint/no-unused-expressions
  xchgRate.value;
  return priceItems(props.items, {
    findPriceByQuery,
    autoCurrency,
    findBases: (refName) =>
      (ITEM_BY_REF("UNIQUE", refName) ?? []).map((item) => item.unique!.base),
  });
});

const hovered = computed(() =>
  priced.value.find(({ rect }) =>
    isInside(rect, props.pointer.x, props.pointer.y),
  ),
);

const details = computed(
  () => hovered.value ?? priced.value.find((item) => item.isBest),
);

/** Empty space between the items and the button */
const detailsPosition = computed(() => {
  const { x, y, width, height } = props.grid;
  return position({
    x,
    y: y + height * 1.022,
    width,
    height: height * 0.085,
  });
});

function position(rect: RitualScan["grid"]) {
  return {
    left: `${rect.x * 100}%`,
    top: `${rect.y * 100}%`,
    width: `${rect.width * 100}%`,
    height: `${rect.height * 100}%`,
  };
}

function colorOf(item: PricedItem) {
  if (item.isBest) return "text-green-400";
  return item.price ? "text-gray-100" : "text-gray-500";
}

function nameOf({ ns, refName }: RitualItemName) {
  return ITEM_BY_REF(ns, refName)?.[0]?.name ?? refName;
}

function format(value: number) {
  return displayRounding(value, true);
}

function formatRange({ min, max }: CurrencyValue) {
  return min === max ? format(min) : `${format(min)} – ${format(max)}`;
}
</script>
