CREATE TABLE `media` (
	`hash` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`relative_path` text NOT NULL,
	`origin` text NOT NULL,
	`licence` text NOT NULL,
	`credit` text NOT NULL,
	`source_url` text,
	`description` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`duration_seconds` real,
	`generation_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`generation_id`) REFERENCES `generations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_relative_path_unique` ON `media` (`relative_path`);--> statement-breakpoint
ALTER TABLE `generations` ADD `review_status` text;--> statement-breakpoint
ALTER TABLE `generations` ADD `review_note` text;