/**
 * D1 迁移语句（与 drizzle/ 下生成的 SQL 保持一致）。
 *
 * 生产部署由 Sites 托管按 drizzle/meta/_journal.json 应用 drizzle/*.sql；
 * 隔离测试 worker 在启动时用本模块自行应用同样的迁移，不需要 wrangler。
 * drizzle-kit 不支持触发器，0001 守卫触发器为手工维护的迁移文件。
 */

export interface BoardMigration {
  tag: string;
  statements: string[];
}

export const BOARD_MIGRATIONS: BoardMigration[] = [
  {
    tag: '0000_init',
    statements: [
      'CREATE TABLE `completed_imports` (\n\t`id` text PRIMARY KEY NOT NULL\n);',
      'CREATE TABLE `jobs` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`version` text NOT NULL,\n\t`data` text NOT NULL\n);',
      'CREATE TABLE `preferences` (\n\t`scope` text PRIMARY KEY NOT NULL,\n\t`data` text NOT NULL\n);',
    ],
  },
  {
    tag: '0001_board_guard',
    statements: [
      [
        'CREATE TRIGGER `completed_imports_require_empty_board`',
        'BEFORE INSERT ON `completed_imports`',
        'WHEN (SELECT COUNT(*) FROM `jobs`) > 0',
        'BEGIN',
        "\tSELECT RAISE(ABORT, 'board_not_empty');",
        'END;',
      ].join('\n'),
    ],
  },
  {
    tag: '0002_interview_invitations',
    statements: [
      'CREATE TABLE `invitation_confirmations` (\n\t`token_hash` text PRIMARY KEY NOT NULL,\n\t`binding_id` text NOT NULL,\n\t`policy_version` integer NOT NULL,\n\t`fingerprint` text NOT NULL,\n\t`expires_at` integer NOT NULL\n);',
      'CREATE TABLE `invitation_events` (\n\t`event_id` text PRIMARY KEY NOT NULL,\n\t`job_id` text NOT NULL,\n\t`node_id` text NOT NULL,\n\t`receipt` text NOT NULL\n);',
      'CREATE INDEX `invitation_events_target` ON `invitation_events` (`job_id`,`node_id`);',
      'CREATE TABLE `invitation_messages` (\n\t`event_id` text PRIMARY KEY NOT NULL,\n\t`job_id` text NOT NULL,\n\t`node_id` text NOT NULL,\n\t`message` text NOT NULL\n);',
      'CREATE INDEX `invitation_messages_target` ON `invitation_messages` (`job_id`,`node_id`);',
      'CREATE TABLE `invitation_policy` (\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`version` integer NOT NULL,\n\t`scope_hash` text NOT NULL,\n\t`binding_id` text,\n\t`credential_hash` text,\n\t`allow_fields` integer NOT NULL,\n\t`allow_message` integer NOT NULL,\n\t`mode` text NOT NULL,\n\tCONSTRAINT "single_policy" CHECK("invitation_policy"."id" = 1)\n);',
      'CREATE TABLE `invitation_write_checks` (\n\t`affected` integer NOT NULL,\n\tCONSTRAINT "invitation_write_conflict" CHECK("invitation_write_checks"."affected" = 1)\n);',
      'CREATE TABLE `invitation_write_pause` (\n\t`id` integer PRIMARY KEY NOT NULL\n);',
      'CREATE TABLE `invitations` (\n\t`job_id` text NOT NULL,\n\t`node_id` text NOT NULL,\n\t`entry_status` text NOT NULL,\n\t`fields` text NOT NULL,\n\t`sources` text NOT NULL,\n\tPRIMARY KEY(`job_id`, `node_id`),\n\tFOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action\n);',
      'CREATE TABLE `withdrawn_nodes` (\n\t`node_id` text PRIMARY KEY NOT NULL\n);',
    ],
  },
];

/** 隔离库没有托管迁移日志。按顺序补齐每个对象，不以某一张旧表代表全部版本。 */
export async function applyBoardMigrations(db: D1Database): Promise<void> {
  for (const migration of BOARD_MIGRATIONS) {
    await db.batch(migration.statements.map(statement =>
      db.prepare(statement.replace(/^CREATE (TABLE|TRIGGER|INDEX) /, 'CREATE $1 IF NOT EXISTS ')),
    ));
  }
}
