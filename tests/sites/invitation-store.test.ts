import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoardInstance, createJobCommand, fetchAs, type BoardInstance } from './helpers.ts';
import { dispatchJobCommand } from '../../src/data/commands.ts';
import type { InvitationCommand, JobCommand } from '../../src/data/contract.ts';
import type { Job } from '../../src/domain/index.ts';
import {
  exportSnapshot, getJob, listJobs, saveAgentJob, submitInvitation, submitJobCommand,
} from '../../worker/board.ts';
import {
  createInvitationConfirmation, getInvitation, isInvitationConfirmationValid, isInvitationWritePaused,
  isNodeWithdrawn, listInvitationStates, readInvitationEvent, readInvitationPolicy, writeInvitationPolicy,
  type AgentWriteOptions, type StoredInvitationPolicy,
} from '../../worker/invitation-store.ts';
import { applyBoardMigrations } from '../../worker/db-migrations.ts';

let site: BoardInstance;
let db: D1Database;
const profile = { company: '星海示例', position: '测试工程师' };
const fields = { entryUrl: 'https://rooms.example.test/join/blue?code=fictional-private' };
const mail = {
  subject: '面试时间通知', sender: 'hr@example.test', sentAt: '2031-01-02T09:00:00+08:00',
  complete: true, text: '虚构原信\n\n请准时参加面试。\n招聘组',
};
const day = (n: number) => ({ precision: 'date' as const, date: `2031-01-${n}` });
const invitation = (eventId: string) => ({ eventId, fields, message: mail });
const policy: StoredInvitationPolicy = {
  bindingId: 'binding', scopeHash: 'site', credentialHash: 'credential', version: 1,
  mode: 'direct', allowFields: true, allowMessage: true,
};

test.before(async () => {
  site = await createBoardInstance({ name: 'invitation-store', ownerId: 'owner' });
  await fetchAs(site.baseUrl, site.ownerId)('/api/board/health');
  db = await site.mf.getD1Database('DB') as unknown as D1Database;
});
test.after(async () => { await site?.close(); });

async function save(command: JobCommand) {
  const result = await submitJobCommand(db, command);
  assert.equal(result.status, 'confirmed');
  return result.job;
}

function register(jobId: string, version: number, nodeId: string, eventId?: string) {
  return {
    kind: 'log-step', jobId, nodeId, expectedVersion: version,
    step: { kind: 'interview', round: '技术面', scheduledAt: day(10 + version) },
    ...(eventId && { invitation: invitation(eventId) }),
  } as const;
}

async function firstInterview(jobId: string, withInvitation = false) {
  await save(createJobCommand(jobId, profile));
  return save(register(jobId, 1, jobId + '-first', withInvitation ? jobId + '-mail' : undefined));
}

function dispatch(job: Job, command: JobCommand) {
  const result = dispatchJobCommand(job, command);
  assert.ok(result.ok);
  return result.job;
}

/** 让第二个写入精确落在读取私有记录之后、D1 开始条件写入之前。 */
function beforeCommit(action: () => Promise<unknown>): D1Database {
  let writing = false;
  return {
    prepare(sql) {
      if (sql.startsWith('INSERT INTO invitation_write_checks')) writing = true;
      return db.prepare(sql);
    },
    async batch<T>(statements: D1PreparedStatement[]) {
      if (writing) await action();
      return db.batch<T>(statements);
    },
    exec: sql => db.exec(sql),
  };
}

test('原命令丢回包后重新读取，二面与一面晋级只存一次，确认撤回同时恢复原状态', async () => {
  const jobId = 'lost';
  const before = await firstInterview(jobId);
  const command = register(jobId, before.version, 'second', 'lost-mail');
  const post = fetchAs(site.baseUrl, site.ownerId);
  await assert.rejects(async () => {
    const response = await post('/api/board/commands', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-zk-test-fault-drop-response': '1' },
      body: JSON.stringify(command),
    });
    await response.json();
  });
  const reread = await getJob(db, jobId);
  assert.equal(reread?.version, 3);
  assert.deepEqual(reread.flow[0], {
    ...before.flow[0], status: 'done', passedBy: { nodeId: 'second', previousStatus: 'pending' },
  });
  assert.deepEqual(await save(command), reread);
  assert.equal((await getInvitation(db, jobId, 'second'))?.messages.length, 1);
  assert.equal(await getInvitation(db, jobId, 'lost-first'), null);
  assert.deepEqual(await listInvitationStates(db), [{ jobId, nodeId: 'second', entryStatus: 'active' }]);
  const ordinary = JSON.stringify([await listJobs(db), await exportSnapshot(db), await listInvitationStates(db)]);
  for (const value of ['lost-mail', fields.entryUrl, '虚构原信', mail.sender]) assert.ok(!ordinary.includes(value));
  const remove = { kind: 'remove-latest-step', jobId, expectedVersion: 3, expectedLastNodeId: 'second' } as const;
  assert.equal((await submitJobCommand(db, remove)).status, 'rejected');
  assert.deepEqual(await getJob(db, jobId), reread);
  const confirmed = { ...remove, confirmInvitationDeletion: true };
  await db.prepare(`CREATE TRIGGER fail_cleanup BEFORE DELETE ON invitation_messages
    WHEN OLD.job_id = 'lost' BEGIN SELECT RAISE(ABORT, 'failed_cleanup'); END`).run();
  await assert.rejects(save(confirmed), /failed_cleanup/);
  assert.deepEqual(await getJob(db, jobId), reread);
  assert.ok(await getInvitation(db, jobId, 'second'));
  assert.equal(await isNodeWithdrawn(db, 'second'), false);
  assert.equal((await readInvitationEvent(db, 'lost-mail'))?.message, 'saved');
  await db.prepare('DROP TRIGGER fail_cleanup').run();
  assert.deepEqual(await save(confirmed), { ...before, version: 4 });
  assert.equal(await getInvitation(db, jobId, 'second'), null);
  assert.equal(await isNodeWithdrawn(db, 'second'), true);
  assert.deepEqual(await readInvitationEvent(db, 'lost-mail'), {
    eventId: 'lost-mail', jobId, nodeId: 'second', fields: 'deleted', message: 'deleted',
  });
  for (const key of [undefined, 'lost-mail', 'different-key']) {
    assert.equal((await submitJobCommand(db, register(jobId, 4, 'second', key))).status, 'rejected');
  }
  const restored = await getJob(db, jobId);
  assert.equal(restored?.version, 4);
  assert.equal(await saveAgentJob(db, dispatch(restored, register(jobId, 4, 'second')), restored), false);
});

test('按消息键追加、排序、只删一封、整场清除，同一事件不能重放或跨场使用', async () => {
  const jobId = 'letters';
  await firstInterview(jobId, true);
  const target = { jobId, nodeId: 'letters-first' };
  const append: InvitationCommand = {
    kind: 'save-invitation', ...target, expectedVersion: 2,
    invitation: { eventId: 'tie', message: { ...mail, sentAt: '2031-01-02T01:00:00Z', text: '同刻第二封' } },
  };
  const first = await submitInvitation(db, append);
  assert.equal(first.status, 'confirmed');
  assert.equal(first.job.version, 3);
  assert.deepEqual(await submitInvitation(db, append), first);
  assert.equal((await submitInvitation(db, {
    ...append, expectedVersion: 3, invitation: { eventId: 'tie', message: mail },
  })).status, 'rejected');
  await firstInterview('another');
  assert.equal((await submitInvitation(db, { ...append, jobId: 'another', nodeId: 'another-first' })).status, 'rejected');
  const newest = await submitInvitation(db, {
    ...append, expectedVersion: 3,
    invitation: { eventId: 'newest', message: { ...mail, sentAt: '2031-01-01T23:00:00-05:00' } },
  });
  assert.equal(newest.status, 'confirmed');
  const read = () => getInvitation(db, jobId, target.nodeId);
  assert.deepEqual((await read())?.messages.map(m => m.eventId), ['newest', 'letters-mail', 'tie']);
  const deleted = await submitInvitation(db, {
    kind: 'delete-message', ...target, eventId: 'letters-mail', expectedVersion: 4,
  });
  assert.equal(deleted.status, 'confirmed');
  assert.deepEqual((await read())?.messages.map(m => m.eventId), ['newest', 'tie']);
  assert.deepEqual((await read())?.fields, fields);
  assert.deepEqual(await readInvitationEvent(db, 'letters-mail'), {
    ...target, eventId: 'letters-mail', fields: 'saved', message: 'deleted',
  });
  assert.equal((await submitInvitation(db, {
    ...append, expectedVersion: 5, invitation: invitation('letters-mail'),
  })).status, 'rejected');
  const clearCommand = { ...target, kind: 'clear-invitation', expectedVersion: 5 } as const;
  await db.prepare(`CREATE TRIGGER skip_one_letter BEFORE DELETE ON invitation_messages
    WHEN OLD.event_id = 'tie' BEGIN SELECT RAISE(IGNORE); END`).run();
  assert.equal((await submitInvitation(db, clearCommand)).status, 'rejected');
  await db.prepare('DROP TRIGGER skip_one_letter').run();
  assert.equal((await getJob(db, jobId))?.version, 5);
  assert.equal((await readInvitationEvent(db, 'newest'))?.message, 'saved');
  assert.deepEqual((await read())?.messages.map(m => m.eventId), ['newest', 'tie']);
  const clear = await submitInvitation(db, clearCommand);
  assert.equal(clear.status, 'confirmed');
  assert.equal(clear.job.version, 6);
  assert.equal(clear.job.flow.length, 1);
  assert.equal(await read(), null);
  for (const key of ['letters-mail', 'tie', 'newest']) {
    const marker = await readInvitationEvent(db, key);
    assert.equal(marker?.message, 'deleted');
    assert.ok(!marker.fingerprint && !marker.messageFingerprint);
  }
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM invitation_messages WHERE job_id = 'letters'").first('n'), 0);
  assert.equal((await submitInvitation(db, append)).status, 'rejected');
});

test('升级、兼容回退和再升级期间，旧命令与无扩展 Agent 改期停用旧入口，改名或明确沿用保留', async () => {
  const jobId = 'pause';
  await firstInterview(jobId, true);
  const nodeId = 'pause-first';
  const edit = (expectedVersion: number, n: number) => ({
    kind: 'update-step', jobId, nodeId, expectedVersion,
    payload: { targetKind: 'interview', patch: { scheduledAt: day(n) } },
  } as const);
  const status = async () => (await getInvitation(db, jobId, nodeId))?.entryStatus;
  await save({ ...edit(2, 12), keepEntry: true });
  await save({ ...edit(3, 12), payload: { targetKind: 'interview', patch: { round: '业务面' } } });
  assert.equal(await status(), 'active');
  await db.prepare('INSERT INTO invitation_write_pause (id) VALUES (1)').run();
  assert.ok(await isInvitationWritePaused(db));
  assert.equal(await writeInvitationPolicy(db, 0, policy), false);
  assert.equal((await submitInvitation(db, { kind: 'save-invitation', jobId, nodeId, expectedVersion: 4,
    invitation: invitation('denied') })).status, 'rejected');
  assert.equal(await readInvitationEvent(db, 'denied'), null);
  await save(edit(4, 13));
  assert.equal(await status(), 'review');
  await db.prepare('DELETE FROM invitation_write_pause WHERE id = 1').run();
  await applyBoardMigrations(db);
  assert.equal(await status(), 'review');
  const reset = await submitInvitation(db, { kind: 'save-invitation', jobId, nodeId, expectedVersion: 5,
    invitation: { eventId: 'reactivate', fields } });
  assert.equal(reset.status, 'confirmed');
  assert.equal(await status(), 'active');
  await db.prepare('INSERT INTO invitation_write_pause (id) VALUES (1)').run();
  const moved = dispatch(reset.job, edit(6, 14));
  assert.ok(await saveAgentJob(db, moved, reset.job));
  assert.equal(await status(), 'review');
  const remove = { kind: 'remove-latest-step', jobId, expectedVersion: 7, expectedLastNodeId: nodeId } as const;
  assert.equal((await submitJobCommand(db, remove)).status, 'rejected');
  await save({ ...remove, confirmInvitationDeletion: true });
  await db.prepare('DELETE FROM invitation_write_pause WHERE id = 1').run();
  await applyBoardMigrations(db);
  assert.equal(await status(), undefined);
  assert.equal(await isNodeWithdrawn(db, nodeId), true);
});

async function setPolicy(overrides: Partial<StoredInvitationPolicy>) {
  const current = await readInvitationPolicy(db);
  const expectedVersion = current?.version ?? 0;
  assert.ok(await writeInvitationPolicy(db, expectedVersion, { ...policy, ...overrides, version: expectedVersion + 1 }));
  return expectedVersion + 1;
}

function agentOptions(command: JobCommand, policyVersion: number): AgentWriteOptions {
  return { command, bindingId: 'binding', policyVersion, fingerprint: 'whole-operation' };
}

test('首次建档若后段插入失败、命中零行或候选变化，岗位和私有数据均不落库', async () => {
  const jobId = 'create-atomic';
  const command = register(jobId, 1, 'new-step', 'first-event');
  const options = agentOptions(command, await setPolicy({}));
  const empty: Job = { id: jobId, version: 1, flow: [], profile, outcome: null, starred: false };
  const created = { ...dispatch(empty, command), version: 1 };
  const snapshot = await listJobs(db);
  const commit = (connection: D1Database) => saveAgentJob(connection, created, null, snapshot, options);
  async function assertEmpty() {
    assert.equal(await getJob(db, jobId), null);
    assert.equal(await getInvitation(db, jobId, 'new-step'), null);
    assert.equal(await readInvitationEvent(db, 'first-event'), null);
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM invitation_messages WHERE job_id = 'create-atomic'").first('n'), 0);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM invitation_write_checks').first('n'), 0);
  }
  await db.prepare(`CREATE TRIGGER fail_message BEFORE INSERT ON invitation_messages
    BEGIN SELECT RAISE(ABORT, 'message_failed'); END`).run();
  await assert.rejects(commit(db), /message_failed/);
  await db.prepare('DROP TRIGGER fail_message').run();
  await assertEmpty();
  for (const table of ['jobs', 'invitations', 'invitation_events', 'invitation_messages']) {
    await db.prepare(`CREATE TRIGGER skip_insert BEFORE INSERT ON ${table} BEGIN SELECT RAISE(IGNORE); END`).run();
    assert.equal(await commit(db), false);
    await db.prepare('DROP TRIGGER skip_insert').run();
    await assertEmpty();
  }
  const raced = beforeCommit(() => save(createJobCommand('candidate', profile)));
  assert.equal(await commit(raced), false);
  await assertEmpty();
  assert.ok(await getJob(db, 'candidate'));
  assert.ok(await saveAgentJob(db, created, null, await listJobs(db), options));
  assert.equal((await getJob(db, jobId))?.version, 1);
  const receipt = await readInvitationEvent(db, 'first-event');
  assert.equal(receipt?.fingerprint, options.fingerprint);
  assert.equal(receipt?.bindingId, options.bindingId);
  assert.equal(receipt?.policyVersion, options.policyVersion);
  assert.equal((await getInvitation(db, jobId, 'new-step'))?.messages[0].text, mail.text);
});

test('原子晋级需要有效授权、两项独立权限、岗位版本和一次性确认，后段零行不消费凭据', async () => {
  const jobId = 'authorize';
  const current = await firstInterview(jobId);
  const command = register(jobId, current.version, 'authorize-next', 'authorize-event');
  const next = dispatch(current, command);
  const snapshot = await listJobs(db);
  const commit = (options: AgentWriteOptions, connection = db) =>
    saveAgentJob(connection, next, current, snapshot, options);
  for (const permissions of [{ allowFields: false }, { allowMessage: false }]) {
    const options = agentOptions(command, await setPolicy(permissions));
    assert.equal(await commit(options), false);
  }
  const authorized = agentOptions(command, await setPolicy({}));
  assert.equal(await commit(authorized, beforeCommit(() => setPolicy({ allowMessage: false }))), false);
  assert.deepEqual(await getJob(db, jobId), current);
  assert.equal(await readInvitationEvent(db, 'authorize-event'), null);

  const policyVersion = await setPolicy({ mode: 'confirm' });
  const confirmation = { tokenHash: 'one-use', fingerprint: 'whole-operation', bindingId: 'binding', policyVersion };
  const options = { ...agentOptions(command, policyVersion), confirmation };
  assert.ok(await createInvitationConfirmation(db, { ...confirmation, expiresAt: Date.now() + 120_000 }));
  assert.equal(await commit({ ...options, fingerprint: 'changed-request' }), false);
  assert.ok(await isInvitationConfirmationValid(db, confirmation));
  for (const [action, table] of [['UPDATE', 'jobs'], ['INSERT', 'invitation_messages']]) {
    await db.prepare(`CREATE TRIGGER skip_write BEFORE ${action} ON ${table} BEGIN SELECT RAISE(IGNORE); END`).run();
    assert.equal(await commit(options), false);
    await db.prepare('DROP TRIGGER skip_write').run();
    assert.deepEqual(await getJob(db, jobId), current);
    assert.equal(await getInvitation(db, jobId, command.nodeId), null);
    assert.equal(await readInvitationEvent(db, 'authorize-event'), null);
    assert.ok(await isInvitationConfirmationValid(db, confirmation));
  }
  assert.ok(await commit(options));
  assert.equal(await isInvitationConfirmationValid(db, confirmation), false);
  assert.deepEqual(await getJob(db, jobId), next);
  assert.deepEqual(next.flow[0], { ...current.flow[0], status: 'done',
    passedBy: { nodeId: command.nodeId, previousStatus: 'pending' } });
  assert.equal(await commit(options), false);
  assert.equal((await getInvitation(db, jobId, command.nodeId))?.messages.length, 1);
  assert.equal((await getJob(db, jobId))?.version, 3);
});

test('仅允许保存原文的身份不能沿用入口，普通改期仍可在同一版本保存原信并停用旧入口', async () => {
  const jobId = 'message-only';
  const original = await firstInterview(jobId, true);
  const command: JobCommand = {
    kind: 'update-step', jobId, nodeId: original.flow[0].id, expectedVersion: 2,
    payload: { targetKind: 'interview', patch: { scheduledAt: day(22) } },
    invitation: { eventId: 'message-only-event', message: { ...mail, text: '改期通知，入口待确认。' } },
  };
  const next = dispatch(original, command);
  const version = await setPolicy({ allowFields: false });
  assert.equal(await saveAgentJob(db, next, original, undefined,
    agentOptions({ ...command, keepEntry: true }, version)), false);
  assert.deepEqual(await getJob(db, jobId), original);
  assert.ok(await saveAgentJob(db, next, original, undefined, agentOptions(command, version)));
  const saved = await getInvitation(db, jobId, command.nodeId);
  assert.equal(saved?.entryStatus, 'review');
  assert.equal(saved.messages.length, 2);
  assert.equal((await readInvitationEvent(db, 'message-only-event'))?.fields, 'notSubmitted');
});

test('撤回遇到并发晋级、同一事件键跨岗位竞争，失败一端不留删除标记、晋级或副本', async () => {
  const a = await firstInterview('race-a', true);
  const b = await firstInterview('race-b');
  const append = register(a.id, a.version, 'a-next', 'event-race');
  const remove = {
    kind: 'remove-latest-step', jobId: a.id, expectedVersion: a.version,
    expectedLastNodeId: a.flow[0].id, confirmInvitationDeletion: true,
  } as const;
  const raced = beforeCommit(() => save(append));
  const result = await submitJobCommand(raced, remove);
  assert.deepEqual(result, { status: 'rejected', failure: { reason: 'versionConflict' } });
  assert.equal(await isNodeWithdrawn(db, a.flow[0].id), false);
  assert.ok(await getInvitation(db, a.id, a.flow[0].id));
  assert.deepEqual(await getJob(db, a.id), dispatch(a, append));
  const winner = register(a.id, 3, 'winner', 'shared-key');
  const loser = register(b.id, b.version, 'loser', 'shared-key');
  const other = await submitJobCommand(beforeCommit(() => save(winner)), loser);
  assert.equal(other.status, 'rejected');
  assert.deepEqual(await getJob(db, b.id), b);
  assert.equal(await getInvitation(db, b.id, 'loser'), null);
  assert.equal((await readInvitationEvent(db, 'shared-key'))?.jobId, a.id);
  assert.ok(await getInvitation(db, a.id, 'winner'));
});
