import { ITEM_BY_REF } from "@/assets/data";
import type { RewardName } from "./rewards";

interface RemnantsFile {
  rewards: Array<{ refReward: string }>;
}

export async function loadRewardNames(): Promise<RewardName[]> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/remnants.json`);
  const { rewards }: RemnantsFile = await response.json();

  return Array.from(
    new Set(rewards.map((reward) => reward.refReward)),
    (refName) => {
      const item =
        ITEM_BY_REF("ITEM", refName)?.[0] ?? ITEM_BY_REF("GEM", refName)?.[0];
      return { refName, name: item?.name ?? refName };
    },
  );
}
