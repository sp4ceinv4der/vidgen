CREATE TABLE `yt_channel` (
	`slot` integer PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`verified` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `yt_packages` (
	`video` text NOT NULL,
	`observed` integer NOT NULL,
	`title` text NOT NULL,
	`thumbnail` text,
	PRIMARY KEY(`video`, `observed`),
	FOREIGN KEY (`video`) REFERENCES `yt_videos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `yt_reports` (
	`video` text NOT NULL,
	`kind` text NOT NULL,
	`start` text NOT NULL,
	`end` text NOT NULL,
	`fetched` integer NOT NULL,
	`revision` text,
	`rows` text NOT NULL,
	PRIMARY KEY(`video`, `kind`, `start`)
);
--> statement-breakpoint
CREATE TABLE `yt_videos` (
	`id` text PRIMARY KEY NOT NULL,
	`published` text NOT NULL,
	`seconds` real NOT NULL,
	`render` text,
	FOREIGN KEY (`render`) REFERENCES `renders`(`id`) ON UPDATE no action ON DELETE set null
);
