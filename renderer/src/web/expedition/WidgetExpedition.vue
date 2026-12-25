<template>
  <div class="pointer-events-none absolute inset-0 text-gray-100">
    <div
      v-if="message"
      class="widget-default-style absolute left-1/2 top-16 -translate-x-1/2 px-4 py-2 text-base"
    >
      {{ message }}
    </div>
    <ritual-prices
      v-if="ritual"
      :items="ritual.items"
      :grid="ritual.grid"
      :pointer="pointer"
    />
    <div
      v-for="(row, idx) in rows"
      :key="idx"
      class="widget-default-style absolute flex -translate-y-1/2 items-center gap-x-2 whitespace-nowrap border px-2 leading-none"
      :class="row.isBest ? 'border-green-500' : 'border-transparent'"
      :style="{
        left: `${labelsX * 100}%`,
        top: `${centerY(row) * 100}%`,
        height: `${labelHeight * 100}%`,
        zIndex: idx === hoveredIdx ? 1 : 0,
      }"
    >
      <i v-if="row.isBest" class="fas fa-star text-green-500"></i>
      <template v-if="row.unit">
        <span :class="{ 'text-green-400': row.isBest }"
          ><span v-if="row.isLowVolume" class="text-gray-500">~&nbsp;</span
          >{{ format(row.total ?? row.unit) }}</span
        >
        <img
          class="h-6 w-6"
          :src="CURRENCY_ICON[(row.total ?? row.unit).currency]"
        />
        <span v-if="!row.total" class="text-orange-400"
          >{{ t(":each") }} · ? ×</span
        >
      </template>
      <span v-else class="text-gray-500">{{
        row.refName ? t(":no_price") : "?"
      }}</span>
      <div
        v-if="idx === hoveredIdx"
        class="widget-default-style absolute left-full top-1/2 ml-2 flex -translate-y-1/2 flex-col gap-y-1.5 p-3"
      >
        <span
          >{{ row.quantity ?? "?" }}×
          {{ nameOf(row) ?? t(":unknown_name") }}</span
        >
        <span v-if="row.unit && row.quantity !== 1" class="text-gray-400"
          >{{ format(row.unit) }} {{ row.unit.currency }} {{ t(":each") }}</span
        >
        <span v-if="row.weekChange != null" class="text-gray-400">{{
          t(":week_change", [signed(row.weekChange)])
        }}</span>
        <span v-if="row.itemsPerHour != null" class="text-gray-400">{{
          t(":per_hour", [displayRounding(row.itemsPerHour, false, true)])
        }}</span>
        <span v-if="row.isLowVolume" class="text-orange-400">{{
          t(":low_volume")
        }}</span>
        <span v-if="row.quantity == null" class="text-orange-400">{{
          t(":unknown_quantity")
        }}</span>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import type { WidgetSpec } from "../overlay/interfaces";
import type { ExpeditionWidget } from "../overlay/widgets";

export default {
  widget: {
    type: "expedition",
    instances: "single",
    initInstance: (): ExpeditionWidget => {
      return {
        wmId: 0,
        wmType: "expedition",
        wmTitle: "",
        wmWants: "hide",
        wmZorder: null,
        wmFlags: ["hide-on-focus", "hide-on-blur", "menu::skip"],
        hotkey: "Alt + E",
      };
    },
  } satisfies WidgetSpec,
};
</script>

<script setup lang="ts">
import { computed, inject, shallowRef, watch } from "vue";
import { useI18nNs } from "@/web/i18n";
import { AppConfig } from "@/web/Config";
import { Host } from "@/web/background/IPC";
import {
  CurrencyValue,
  displayRounding,
  usePoeninja,
} from "@/web/background/Prices";
import type { WidgetManager } from "../overlay/interfaces";
import type { RitualScan } from "@ipc/types";
import RitualPrices from "../ritual/RitualPrices.vue";
import { loadRewardNames } from "./load-rewards";
import { isInside } from "../ritual/pricing";
import { PricedRow, priceRows } from "./pricing";
import {
  createRewardMatcher,
  findRewardRows,
  mergePasses,
  OcrLine,
  RewardName,
  RewardRow,
} from "./rewards";

const CURRENCY_ICON = {
  div: "/images/divine.png",
  exalted: "/images/exa.png",
  chaos: "/images/chaos.png",
};
const MESSAGE_MS = 3000;
/** Border of the panel, relative to the height of the window */
const PANEL_BORDER = 0.035;

const props = defineProps<{ config: ExpeditionWidget }>();

const wm = inject<WidgetManager>("wm")!;
const { t } = useI18nNs("expedition");
const {
  findPriceByQuery,
  autoCurrency,
  queuePricesFetch,
  initialLoading,
  xchgRate,
} = usePoeninja();

// may be saved as "show" when app was closed
wm.hide(props.config.wmId);

let rewardNames: Promise<RewardName[]> | undefined;
watch(
  () => AppConfig().language,
  () => {
    rewardNames = undefined;
  },
);

let currentScanId = 0;
let passes: RewardRow[][] = [];
const foundRows = shallowRef<RewardRow[]>([]);
const ritual = shallowRef<RitualScan | null>(null);
const errorMessage = shallowRef<string | null>(null);
const pointer = shallowRef({ x: -1, y: -1 });
let hideTimer: ReturnType<typeof setTimeout> | undefined;

Host.onEvent("MAIN->CLIENT::expedition-scan", async (e) => {
  if (e.scanId < currentScanId) return;
  if (e.scanId > currentScanId) startScan(e.scanId);

  if (e.error) {
    showMessage(t(":failed", [e.error]));
    return;
  }

  let names: RewardName[];
  try {
    rewardNames ??= loadRewardNames();
    names = await rewardNames;
  } catch (error) {
    rewardNames = undefined;
    showMessage(t(":failed", [(error as Error).message]));
    return;
  }
  if (e.scanId !== currentScanId) return; // dismissed while loading

  passes[e.pass] = findRewardRows(e.lines, createRewardMatcher(names));
  const rows = mergePasses(passes.filter(Boolean));
  if (rows.length) {
    foundRows.value = rows;
    wm.show(props.config.wmId);
  } else if (e.isLastPass) {
    showMessage(t(":not_found"));
  }
});

Host.onEvent("MAIN->CLIENT::ritual-scan", (e) => {
  if (e.scanId < currentScanId) return;
  startScan(e.scanId);
  ritual.value = e;
  wm.show(props.config.wmId);
});

Host.onEvent("MAIN->CLIENT::ritual-click", ({ x, y }) => {
  if (!ritual.value) return;
  // it could be bought, the rest of items stay in place
  ritual.value = {
    ...ritual.value,
    items: ritual.value.items.filter(({ rect }) => !isInside(rect, x, y)),
  };
});

Host.onEvent("MAIN->CLIENT::expedition-pointer", (e) => {
  pointer.value = e;
});

Host.onEvent("MAIN->CLIENT::expedition-dismiss", () => {
  currentScanId += 1; // same as in main, ignores a pass that is on its way
  clearTimeout(hideTimer);
  wm.hide(props.config.wmId);
});

function startScan(scanId: number) {
  currentScanId = scanId;
  passes = [];
  foundRows.value = [];
  ritual.value = null;
  errorMessage.value = null;
  pointer.value = { x: -1, y: -1 };
  clearTimeout(hideTimer);
  queuePricesFetch();
}

function showMessage(text: string) {
  errorMessage.value = text;
  wm.show(props.config.wmId);
  hideTimer = setTimeout(() => {
    wm.hide(props.config.wmId);
  }, MESSAGE_MS);
}

const rows = computed<PricedRow[]>(() => {
  // prices are not reactive, but the exchange rate is updated with them
  // eslint-disable-next-line @typescript-eslint/no-unused-expressions
  xchgRate.value;
  return priceRows(foundRows.value, { findPriceByQuery, autoCurrency });
});

const message = computed(() => {
  if (errorMessage.value) return errorMessage.value;
  const isShown = foundRows.value.length || ritual.value;
  if (!isShown || xchgRate.value) return null;
  return initialLoading() ? t(":loading") : t(":prices_unavailable");
});

const rightEdge = computed(() =>
  Math.max(0, ...rows.value.map(({ line }) => line.x + line.width)),
);
const labelsX = computed(() => {
  const { width, height } = wm.size.value;
  return rightEdge.value + (PANEL_BORDER * height) / width;
});

/** Labels must not overlap when rows are close to each other */
const labelHeight = computed(() => {
  const centers = rows.value.map(centerY);
  const gaps = centers.slice(1).map((y, i) => y - centers[i]);
  return Math.min(0.035, ...gaps.map((gap) => gap * 0.9));
});

const hoveredIdx = computed(() => {
  const { x, y } = pointer.value;
  if (x < 0 || x > labelsX.value + 0.08) return -1;
  return rows.value.findIndex(
    (row) => Math.abs(centerY(row) - y) < labelHeight.value / 2,
  );
});

function centerY({ line }: { line: OcrLine }) {
  return line.y + line.height / 2;
}

function nameOf(row: RewardRow) {
  // text on the screen is already in the language of the user
  return row.refName && row.line.text.replace(/^\S{1,4}[xX×]\S?\s+/, "");
}

function format(value: CurrencyValue) {
  return displayRounding(value.min, true);
}

function signed(value: number) {
  return `${value > 0 ? "+" : ""}${Math.round(value)}`;
}
</script>
