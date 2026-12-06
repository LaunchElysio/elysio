CREATE TABLE `montra_attempts` (
	`project` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`ref` text NOT NULL,
	`creator` text NOT NULL,
	`factory` text NOT NULL,
	`predicted` text NOT NULL,
	`hash` text,
	`state` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`revision` integer NOT NULL,
	`profile` text NOT NULL,
	`updated` integer NOT NULL
);
