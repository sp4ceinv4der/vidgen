CREATE TABLE `animation_instances` (
	`id` text PRIMARY KEY NOT NULL,
	`content_hash` text NOT NULL,
	`template_id` text NOT NULL,
	`template_version` integer NOT NULL,
	`template_fingerprint` text NOT NULL,
	`spec` text NOT NULL,
	`description` text NOT NULL,
	`tags` text NOT NULL,
	`render_status` text NOT NULL,
	`review_status` text NOT NULL,
	`review_note` text,
	`error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `animation_instances_content_hash_unique` ON `animation_instances` (`content_hash`);--> statement-breakpoint
CREATE INDEX `animation_instances_template_idx` ON `animation_instances` (`template_id`);--> statement-breakpoint
CREATE TABLE `animation_usages` (
	`instance_id` text NOT NULL,
	`project_id` text NOT NULL,
	`scene_key` text NOT NULL,
	`first_used_at` integer NOT NULL,
	`last_used_at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `project_id`, `scene_key`),
	FOREIGN KEY (`instance_id`) REFERENCES `animation_instances`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`instance_id` text,
	`file_hash` text,
	`generation_id` text,
	`kind` text NOT NULL,
	`relative_path` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`scene_key` text,
	`cache_key` text,
	`metadata` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`instance_id`) REFERENCES `animation_instances`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`generation_id`) REFERENCES `generations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_assets`("id", "project_id", "generation_id", "kind", "relative_path", "mime_type", "size_bytes", "scene_key", "cache_key", "metadata", "created_at") SELECT "id", "project_id", "generation_id", "kind", "relative_path", "mime_type", "size_bytes", "scene_key", "cache_key", "metadata", "created_at" FROM `assets`;--> statement-breakpoint
DROP TABLE `assets`;--> statement-breakpoint
ALTER TABLE `__new_assets` RENAME TO `assets`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `assets_instance_id_unique` ON `assets` (`instance_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `assets_generation_id_unique` ON `assets` (`generation_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `assets_relative_path_unique` ON `assets` (`relative_path`);--> statement-breakpoint
CREATE INDEX `assets_project_idx` ON `assets` (`project_id`);