CREATE TABLE `cast_members` (
	`hash` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`view` text NOT NULL,
	`faces` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`hash`) REFERENCES `media`(`hash`) ON UPDATE no action ON DELETE cascade
);
