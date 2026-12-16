CREATE TABLE `yt_channel_counters` (
	`channel` text PRIMARY KEY NOT NULL,
	`subscribers` integer,
	`hidden_subscribers` integer NOT NULL,
	`views` integer,
	`videos` integer,
	`uploads` text,
	`fetched` integer NOT NULL,
	`changed` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `yt_counter_samples` (
	`video` text NOT NULL,
	`fetched` integer NOT NULL,
	`views` integer,
	`likes` integer,
	`comments` integer,
	PRIMARY KEY(`video`, `fetched`)
);
--> statement-breakpoint
CREATE TABLE `yt_counters` (
	`video` text PRIMARY KEY NOT NULL,
	`views` integer,
	`likes` integer,
	`comments` integer,
	`fetched` integer NOT NULL,
	`changed` integer NOT NULL,
	`missing_since` integer
);
