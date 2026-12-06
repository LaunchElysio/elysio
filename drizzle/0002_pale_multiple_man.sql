CREATE TABLE `route_launches` (
	`project` text NOT NULL,
	`route` text NOT NULL,
	`ref` text NOT NULL,
	`revision` integer NOT NULL,
	`quote` text NOT NULL,
	`state` text NOT NULL,
	`hash` text,
	`token` text,
	`evidence` text,
	`updated` integer NOT NULL,
	PRIMARY KEY(`project`, `route`)
);
--> statement-breakpoint
CREATE TABLE `terminal_labels` (
	`project` text NOT NULL,
	`route` text NOT NULL,
	`token` text NOT NULL,
	`checked` integer NOT NULL,
	`state` text NOT NULL,
	`label` text,
	`platform_id` text,
	PRIMARY KEY(`project`, `route`)
);
