import { launchpads, routes, type LaunchpadId } from "./studio";
import { activeBankr, historical, type TokenIdentity } from "./token-pages";
export type MarketEntry = Pick<TokenIdentity, "name" | "symbol" | "token"> & {
  route: LaunchpadId;
  example: boolean;
};
export const routeNames = Object.fromEntries(
  launchpads.map((r) => [r.id, r.name]),
) as Record<LaunchpadId, string>;
export const historicalMarkets: MarketEntry[] = [
  activeBankr,
  ...routes.map((r) => historical(r.id)),
].map(({ name, symbol, token, route }) => ({
  name,
  symbol,
  token,
  route,
  example: true,
}));
export function buildLibrary(
  issued: Omit<MarketEntry, "example">[],
): MarketEntry[] {
  const known = new Set(issued.map((t) => t.route + t.token.toLowerCase()));
  return [
    ...issued.map(({ name, symbol, route, token }) => ({
      name,
      symbol,
      route,
      token,
      example: false,
    })),
    ...historicalMarkets.filter(
      (t) => !known.has(t.route + t.token.toLowerCase()),
    ),
  ];
}
