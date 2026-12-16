CREATE TABLE `mcp_calls` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` integer NOT NULL,
	`tool` text NOT NULL,
	`status` text NOT NULL,
	`ms` integer NOT NULL,
	`bytes` integer NOT NULL,
	`args` text NOT NULL,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `mcp_calls_at_idx` ON `mcp_calls` (`at`);