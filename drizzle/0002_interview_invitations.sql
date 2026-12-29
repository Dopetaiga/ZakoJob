CREATE TABLE `invitation_confirmations` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`binding_id` text NOT NULL,
	`policy_version` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invitation_events` (
	`event_id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`node_id` text NOT NULL,
	`receipt` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `invitation_events_target` ON `invitation_events` (`job_id`,`node_id`);--> statement-breakpoint
CREATE TABLE `invitation_messages` (
	`event_id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`node_id` text NOT NULL,
	`message` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `invitation_messages_target` ON `invitation_messages` (`job_id`,`node_id`);--> statement-breakpoint
CREATE TABLE `invitation_policy` (
	`id` integer PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`scope_hash` text NOT NULL,
	`binding_id` text,
	`credential_hash` text,
	`allow_fields` integer NOT NULL,
	`allow_message` integer NOT NULL,
	`mode` text NOT NULL,
	CONSTRAINT "single_policy" CHECK("invitation_policy"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `invitation_write_checks` (
	`affected` integer NOT NULL,
	CONSTRAINT "invitation_write_conflict" CHECK("invitation_write_checks"."affected" = 1)
);
--> statement-breakpoint
CREATE TABLE `invitation_write_pause` (
	`id` integer PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invitations` (
	`job_id` text NOT NULL,
	`node_id` text NOT NULL,
	`entry_status` text NOT NULL,
	`fields` text NOT NULL,
	`sources` text NOT NULL,
	PRIMARY KEY(`job_id`, `node_id`),
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `withdrawn_nodes` (
	`node_id` text PRIMARY KEY NOT NULL
);
