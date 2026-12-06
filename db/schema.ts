import {
  sqliteTable,
  text,
  integer,
  primaryKey,
  index,
} from "drizzle-orm/sqlite-core";

import { sql } from "drizzle-orm";

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  owner: text("owner").notNull(),
  revision: integer("revision").notNull(),
  profile: text("profile").notNull(),
  updated: integer("updated").notNull(),
});
export const attempts = sqliteTable(
  "montra_attempts",
  {
    project: text("project").primaryKey(),
    owner: text("owner").notNull(),
    quote: text("quote"),
    revision: integer("revision"),
    ref: text("ref").notNull(),
    creator: text("creator").notNull(),
    factory: text("factory").notNull(),
    predicted: text("predicted").notNull(),
    hash: text("hash"),
    state: text("state").notNull(),
  },
  (t) => [index("montra_market_address").on(sql`lower(${t.predicted})`)],
);

export const routeLaunches = sqliteTable(
  "route_launches",
  {
    project: text("project").notNull(),
    route: text("route").notNull(),
    ref: text("ref").notNull(),
    revision: integer("revision").notNull(),
    quote: text("quote").notNull(),
    state: text("state").notNull(),
    hash: text("hash"),
    token: text("token"),
    evidence: text("evidence"),
    updated: integer("updated").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.project, t.route] }),
    index("route_market_address").on(t.route, sql`lower(${t.token})`),
  ],
);
export const terminalLabels = sqliteTable(
  "terminal_labels",
  {
    project: text("project").notNull(),
    route: text("route").notNull(),
    token: text("token").notNull(),
    checked: integer("checked").notNull(),
    state: text("state").notNull(),
    label: text("label"),
    platformId: text("platform_id"),
  },
  (t) => [primaryKey({ columns: [t.project, t.route] })],
);

export const launchCatalog = sqliteTable(
  "launch_catalog",
  {
    route: text("route").notNull(),
    token: text("token").notNull(),
    name: text("name").notNull(),
    symbol: text("symbol").notNull(),
    hash: text("hash"),
    pair: text("pair"),
    logo: text("logo").notNull(),
    description: text("description").notNull(),
    socials: text("socials").notNull().default("{}"),
    profileRef: text("profile_ref"),
    profileCheckedAt: integer("profile_checked_at").notNull().default(0),
    createdAt: integer("created_at"),
    observedAt: integer("observed_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.route, t.token] }),
    index("launch_catalog_time").on(t.route, t.createdAt, t.token),
  ],
);
