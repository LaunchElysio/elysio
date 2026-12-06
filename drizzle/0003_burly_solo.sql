CREATE INDEX `montra_market_address` ON `montra_attempts` (lower("predicted"));--> statement-breakpoint
CREATE INDEX `route_market_address` ON `route_launches` (`route`,lower("token"));