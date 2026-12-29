/** 以与 IndexedDB 相同的虚构命令，在隔离 D1 上额外检查 HTTP 读回无法观察的孤立数据。 */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { dispatchJobCommand } from '../../src/data/commands.ts';
import { invitationFingerprint } from '../../src/data/invitations.ts';
import { getJob, listJobs, saveAgentJob, submitJobCommand } from '../../worker/board.ts';
import { writeInvitationPolicy } from '../../worker/invitation-store.ts';
import { startD1Worker } from './d1-harness.ts';
import { secondInterview, startWithFirstInterview } from './invitation-scenarios.ts';

async function startBoard(context: TestContext) {
  const worker = await startD1Worker();
  context.after(() => worker.close());
  const store = await worker.createOwnerStore();
  const first = await startWithFirstInterview(store);
  const db = await worker.database();
  return { first, db, store };
}

async function privateRows(db: D1Database) {
  const tables = ['invitations', 'invitation_messages', 'invitation_events', 'withdrawn_nodes', 'invitation_write_checks'];
  const rows = await db.batch(tables.map(table => db.prepare('SELECT * FROM ' + table)));
  return rows.map(result => result.results);
}

test('同一份二面命令在 D1 条件更新零行、原文插入失败、撤回清理中止时均完整回滚', async context => {
  const { first, db } = await startBoard(context);
  const empty = await privateRows(db);
  assert.deepEqual(empty, [[], [], [], [], []]);
  await db.prepare('CREATE TRIGGER skip_job BEFORE UPDATE ON jobs BEGIN SELECT RAISE(IGNORE); END').run();
  assert.deepEqual(await submitJobCommand(db, secondInterview),
    { status: 'rejected', failure: { reason: 'versionConflict' } });
  assert.deepEqual(await getJob(db, first.id), first);
  assert.deepEqual(await privateRows(db), empty);
  await db.prepare('DROP TRIGGER skip_job').run();

  await db.prepare(`CREATE TRIGGER fail_letter BEFORE INSERT ON invitation_messages
    BEGIN SELECT RAISE(ABORT, 'fictional_insert_failure'); END`).run();
  await assert.rejects(submitJobCommand(db, secondInterview), /fictional_insert_failure/);
  assert.deepEqual(await getJob(db, first.id), first);
  assert.deepEqual(await privateRows(db), empty);
  await db.prepare('DROP TRIGGER fail_letter').run();

  const saved = await submitJobCommand(db, secondInterview);
  assert.equal(saved.status, 'confirmed');
  assert.equal(saved.job.version, 3);
  const before = await privateRows(db);
  assert.deepEqual(before.map(rows => rows.length), [1, 1, 1, 0, 0]);
  const undo = {
    kind: 'remove-latest-step', expectedVersion: 3, jobId: first.id,
    expectedLastNodeId: secondInterview.nodeId, confirmInvitationDeletion: true,
  } as const;
  await db.prepare(`CREATE TRIGGER fail_cleanup BEFORE DELETE ON invitation_messages
    BEGIN SELECT RAISE(ABORT, 'fictional_delete_failure'); END`).run();
  await assert.rejects(submitJobCommand(db, undo), /fictional_delete_failure/);
  assert.deepEqual(await getJob(db, first.id), saved.job);
  assert.deepEqual(await privateRows(db), before);
  await db.prepare('DROP TRIGGER fail_cleanup').run();
  assert.deepEqual(await submitJobCommand(db, undo), { status: 'confirmed', job: { ...first, version: 4 } });
  assert.deepEqual((await privateRows(db)).map(rows => rows.length), [0, 0, 1, 1, 0]);
});

test('D1 读取候选后同名岗位出现，新邀请、晋级、去重回执和版本均不落库', async context => {
  const { first, db, store } = await startBoard(context);
  const policy = {
    bindingId: 'test-binding', scopeHash: 'test-scope', credentialHash: 'fixture-only', version: 1,
    mode: 'direct', allowFields: true, allowMessage: true,
  } as const;
  assert.ok(await writeInvitationPolicy(db, 0, policy));
  const snapshot = await listJobs(db);
  const proposed = dispatchJobCommand(first, secondInterview);
  assert.ok(proposed.ok);
  const other = await store.submitJobCommand({ kind: 'create-job', jobId: 'competing-job', input: first.profile });
  assert.equal(other.status, 'confirmed');
  const options = {
    bindingId: policy.bindingId, policyVersion: policy.version, command: secondInterview,
    fingerprint: invitationFingerprint(secondInterview),
  };
  assert.equal(await saveAgentJob(db, proposed.job, first, snapshot, options), false);
  assert.deepEqual(await listJobs(db), [first, other.job]);
  assert.deepEqual(await privateRows(db), [[], [], [], [], []]);

  // 独立验证有效命令在同一存储入口可提交，避免把载荷本身无效误作候选保护。
  const corrected = await store.submitJobCommand({
    kind: 'update-profile', jobId: other.job.id, expectedVersion: 1, patch: { position: '另一职位' },
  });
  assert.equal(corrected.status, 'confirmed');
  assert.equal(await saveAgentJob(db, proposed.job, first, await listJobs(db), options), true);
  assert.deepEqual(await getJob(db, first.id), proposed.job);
  assert.deepEqual((await privateRows(db)).map(rows => rows.length), [1, 1, 1, 0, 0]);
});
