CREATE TABLE `launch_catalog` (
	`route` text NOT NULL,
	`token` text NOT NULL,
	`name` text NOT NULL,
	`symbol` text NOT NULL,
	`hash` text,
	`pair` text,
	`logo` text NOT NULL,
	`description` text NOT NULL,
	`created_at` integer,
	`observed_at` integer NOT NULL,
	PRIMARY KEY(`route`, `token`)
);
--> statement-breakpoint
CREATE INDEX `launch_catalog_time` ON `launch_catalog` (`route`,`created_at`,`token`);