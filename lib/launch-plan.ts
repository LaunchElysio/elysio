import { draftSchema, launchpads, type Draft } from "./studio";
import { digestPlan } from "./plan-signature";

export function planContents(draft: Draft) {
  const p = draftSchema.parse(draft);
  return {
    name: p.name,
    symbol: p.ticker,
    description: p.description,
    website: p.website,
    artwork: p.logo,
    publicLogoUrl: p.publicLogoUrl,
    destinations: p.selected.map((id) => ({
      launchpad: id,
      chainId: launchpads.find((pad) => pad.id === id)!.chainId,
      settings: p.settings[id],
    })),
  };
}
export const launchPlanDigest = (draft: Draft) =>
  digestPlan(planContents(draft));
