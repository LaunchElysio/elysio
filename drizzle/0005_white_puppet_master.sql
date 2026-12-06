ALTER TABLE `launch_catalog` ADD `socials` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `launch_catalog` ADD `profile_ref` text;--> statement-breakpoint
ALTER TABLE `launch_catalog` ADD `profile_checked_at` integer DEFAULT 0 NOT NULL;