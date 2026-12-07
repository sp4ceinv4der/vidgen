CREATE TABLE `fact_checks` (
	`key` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`issues` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `planned_scenes` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_id` text NOT NULL,
	`position` integer NOT NULL,
	`key` text NOT NULL,
	`data` text NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `scene_plans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `planned_scenes_key_idx` ON `planned_scenes` (`plan_id`,`key`);--> statement-breakpoint
CREATE TABLE `scene_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`version_id` text NOT NULL,
	`job_id` text NOT NULL,
	`voice` text NOT NULL,
	`chapters_planned` integer DEFAULT 0 NOT NULL,
	`retry_approved_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`version_id`) REFERENCES `script_versions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scene_plans_project_idx` ON `scene_plans` (`project_id`);