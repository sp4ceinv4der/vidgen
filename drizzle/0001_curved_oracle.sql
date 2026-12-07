CREATE TABLE `renders` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`cache_key` text NOT NULL,
	`relative_path` text NOT NULL,
	`duration_seconds` real NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`fps` integer NOT NULL,
	`config` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `renders_relative_path_unique` ON `renders` (`relative_path`);--> statement-breakpoint
CREATE INDEX `renders_project_idx` ON `renders` (`project_id`);--> statement-breakpoint
CREATE TABLE `scenes` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`key` text NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	`visual_type` text NOT NULL,
	`narration` text NOT NULL,
	`spec` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scenes_project_key_idx` ON `scenes` (`project_id`,`key`);--> statement-breakpoint
ALTER TABLE `assets` ADD `scene_key` text;--> statement-breakpoint
ALTER TABLE `assets` ADD `cache_key` text;--> statement-breakpoint
ALTER TABLE `assets` ADD `metadata` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `slug` text;--> statement-breakpoint
CREATE UNIQUE INDEX `projects_slug_idx` ON `projects` (`slug`);