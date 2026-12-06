import { z } from "zod";
import {
  bankrSchema,
  bankrIssue,
  bankrPayload,
  bankrFields,
  bankrSource,
} from "./bankr-settings";
import {
  ponsSchema,
  ponsIssue,
  ponsPayload,
  ponsFields,
  ponsSource,
} from "./pons-settings";
import {
  flapSchema,
  flapIssue,
  flapPayload,
  flapFields,
  flapSource,
} from "./flap-settings";
import {
  montraSchema,
  montraIssue,
  montraPayload,
  montraSource,
  type MontraOption,
} from "./montra-settings";
import type { Draft, LaunchpadId } from "./studio";
import { elysioSettings, nativePayload } from "./elysio/settings";

export const settingsSchema = z.object({
  elysio: elysioSettings.prefault({}),
  montra: montraSchema.prefault({}),
  pons: ponsSchema.prefault({}),
  bankr: bankrSchema.prefault({}),
  flap: flapSchema.prefault({}),
});
export type LaunchSettings = z.infer<typeof settingsSchema>;
export type InputField = {
  key: string;
  label: string;
  kind: "number" | "text" | "select";
  options?: readonly { value: string; label: string }[];
  hint?: string;
  when?: { key: string; value: string };
};
export const fieldGroups: Record<
  Exclude<LaunchpadId, "montra">,
  readonly InputField[]
> = {
  elysio: [
    { key: "buyFee", label: "Buy fee (%)", kind: "number" },
    {
      key: "sellFee",
      label: "Sell fee (%)",
      kind: "number",
      hint: "80% of trading fees accrue to the buyback treasury and 20% to the deployer.",
    },
    {
      key: "logoUrl",
      label: "Public logo URL",
      kind: "text",
      hint: "Use an HTTPS URL for the on-chain token logo.",
    },
    { key: "social", label: "Social URL", kind: "text" },
  ],
  pons: ponsFields,
  bankr: bankrFields,
  flap: flapFields,
};
export const sources = {
  elysio: "/docs#elysio-market",
  montra: montraSource,
  pons: ponsSource,
  bankr: bankrSource,
  flap: flapSource,
};
export function routeIssue(id: LaunchpadId, p: Draft, option?: MontraOption) {
  const s = p.settings;
  switch (id) {
    case "elysio":
      try {
        nativePayload(p);
        return "";
      } catch (e) {
        return e instanceof Error ? e.message : "Invalid Elysio settings.";
      }
    case "montra":
      return montraIssue(s.montra, option);
    case "pons":
      return ponsIssue(s.pons, p);
    case "bankr":
      return bankrIssue(s.bankr, p);
    case "flap":
      return flapIssue(s.flap);
  }
}
export function routePayload(id: LaunchpadId, p: Draft) {
  const s = p.settings;
  switch (id) {
    case "elysio":
      return nativePayload(p);
    case "montra":
      return montraPayload(s.montra, p);
    case "pons":
      return ponsPayload(s.pons, p);
    case "bankr":
      return bankrPayload(s.bankr, p);
    case "flap":
      return flapPayload(s.flap, p);
  }
}
