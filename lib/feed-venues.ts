import type { CatalogResult, CatalogToken } from "./catalog-types";
export { launchpads as feedVenues } from "./studio";
import type { LaunchpadId } from "./studio";
export type FeedVenue = LaunchpadId;
export type FeedToken = Omit<CatalogToken, "route"> & { route: FeedVenue };
export type FeedResult = Omit<CatalogResult, "tokens"> & {
  tokens: FeedToken[];
};
export const venueLogo = (route: FeedVenue) =>
  route === "elysio" ? "/brand/ripple.svg" : "/launchpads/" + route + ".png";
export const catalogEndpoint = (route: FeedVenue) =>
  route === "elysio" ? "/api/elysio/markets" : "/api/launch-catalog";
