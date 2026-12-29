import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { createBoardInstance, createJobCommand } from './helpers.ts';
import { applyBoardMigrations, BOARD_MIGRATIONS } from '../../worker/db-migrations.ts';
import {
  getJob, getPreferences, listJobs, saveAgentJob, savePreferencesPatch, submitJobCommand,
} from '../../worker/board.ts';
import {
  createInvitationConfirmation, getInvitation, isInvitationConfirmationValid, isInvitationWritePaused,
  listInvitationStates, readInvitationPolicy, writeInvitationPolicy, type StoredInvitationPolicy,
} from '../../worker/invitation-store.ts';

async function emptyDatabase(context: TestContext, name: string) {
  const site = await createBoardInstance({ name, ownerId: 'test-owner' });
  context.after(() => site.close());
  // 不向 worker 发请求，避免 test-entry 提前迁移。
  return await site.mf.getD1Database('DB') as unknown as D1Database;
}

const policy: StoredInvitationPolicy = {
  bindingId: 'binding', scopeHash: 'site-hash', credentialHash: 'credential-hash',
  version: 1, mode: 'confirm', allowFields: true, allowMessage: false,
};

test('隔离库逐条执行托管迁移日志里的同一批 SQL', () => {
  const read = (file: string) => readFileSync(new URL('../../drizzle/' + file, import.meta.url), 'utf8');
  const journal = JSON.parse(read('meta/_journal.json')) as { entries: { tag: string }[] };
  assert.deepEqual(journal.entries.map(e => e.tag), BOARD_MIGRATIONS.map(m => m.tag));
  for (const { tag, statements } of BOARD_MIGRATIONS) {
    const sql = read(tag + '.sql').replaceAll('\r', '').replace(/^-- .*(?:\n|$)|^--\n/gm, '');
    assert.deepEqual(sql.split('--> statement-breakpoint').map(s => s.trim()), statements);
  }
});

for (const base of ['empty', '0001']) {
  test(`${base} 库连续升级保留岗位、偏好、邀请、策略以及已有的空板守卫`, async context => {
    const db = await emptyDatabase(context, base);
    if (base === '0001') {
      for (const migration of BOARD_MIGRATIONS.slice(0, 2)) {
        await db.batch(migration.statements.map(sql => db.prepare(sql)));
      }
      await db.prepare("INSERT INTO completed_imports (id) VALUES ('old-import')").run();
      await db.prepare("INSERT INTO jobs (id, version, data) VALUES ('job', '7', ?)")
        .bind(JSON.stringify({
          id: 'job', profile: { company: '虚构公司', position: '测试' }, starred: true, outcome: null,
          flow: [{ id: 'step', kind: 'interview', round: '一面', status: 'pending',
            scheduledAt: { precision: 'date', date: '2028-01-01' } }],
        })).run();
      await savePreferencesPatch(db, { mobile: { overridden: false } });
    }
    const original = base === '0001' ? await listJobs(db) : [];
    const preferences = base === '0001' ? await getPreferences(db) : null;
    await applyBoardMigrations(db);
    assert.deepEqual(await listJobs(db), original);
    assert.deepEqual(await listInvitationStates(db), []);
    assert.equal(await readInvitationPolicy(db), null);
    assert.equal(await isInvitationWritePaused(db), false);
    if (base === 'empty') {
      await submitJobCommand(db, createJobCommand('job', { company: '虚构公司', position: '测试' }));
      await submitJobCommand(db, { jobId: 'job', kind: 'log-step', expectedVersion: 1,
        nodeId: 'step', step: { kind: 'interview', round: '一面' } });
    }
    assert.equal(await writeInvitationPolicy(db, 0, policy), true);
    await db.prepare("INSERT INTO invitations VALUES ('job', 'step', 'none', ?, '{}')")
      .bind(JSON.stringify({ location: '虚构楼' })).run();
    const before = await listJobs(db);
    await applyBoardMigrations(db);
    assert.deepEqual(await listJobs(db), before);
    assert.deepEqual(await readInvitationPolicy(db), policy);
    assert.deepEqual(await listInvitationStates(db), [{ jobId: 'job', nodeId: 'step', entryStatus: 'none' }]);
    assert.equal((await getInvitation(db, 'job', 'step'))?.fields.location, '虚构楼');
    if (preferences) {
      assert.deepEqual(await getPreferences(db), preferences);
      assert.equal(await db.prepare('SELECT id FROM completed_imports').first('id'), 'old-import');
    }
    await assert.rejects(db.prepare("INSERT INTO completed_imports (id) VALUES ('new')").run(), /board_not_empty/);
  });
}

test('逐次确认和普通命令同批提交，拒绝错误、过期、已消费和旧授权，策略冲突不清除有效确认', async context => {
  const db = await emptyDatabase(context, 'confirm');
  await applyBoardMigrations(db);
  const created = await submitJobCommand(db, createJobCommand('job', { company: '虚构公司', position: '测试' }));
  assert.equal(created.status, 'confirmed');
  const original = created.job;
  const next = { ...original, starred: true, version: 2 };
  assert.ok(await writeInvitationPolicy(db, 0, policy));
  const approval = { bindingId: 'binding', policyVersion: 1, tokenHash: 'token', fingerprint: 'content' };
  const expiresAt = Date.now() + 60_000;
  const options = { bindingId: 'binding', policyVersion: 1, confirmation: approval };
  assert.equal(await createInvitationConfirmation(db, { ...approval, expiresAt: Date.now() - 1 }), false);
  assert.equal(await createInvitationConfirmation(db, { ...approval, expiresAt, bindingId: 'another' }), false);
  assert.ok(await createInvitationConfirmation(db, { ...approval, expiresAt }));
  assert.equal(await createInvitationConfirmation(db, { ...approval, expiresAt }), false);
  assert.equal(await writeInvitationPolicy(db, 0, policy), false);
  assert.ok(await isInvitationConfirmationValid(db, approval));
  assert.equal(await saveAgentJob(db, next, original), false);
  for (const patch of [{ tokenHash: 'other' }, { fingerprint: 'other' }]) {
    assert.equal(await saveAgentJob(db, next, original, undefined,
      { ...options, confirmation: { ...approval, ...patch } }), false);
  }
  assert.deepEqual(await getJob(db, original.id), original);
  assert.ok(await isInvitationConfirmationValid(db, approval));
  assert.ok(await saveAgentJob(db, next, original, undefined, options));
  assert.equal(await isInvitationConfirmationValid(db, approval), false);
  const updated = { ...next, version: 3, starred: false };
  assert.equal(await saveAgentJob(db, updated, next, undefined, options), false);
  assert.deepEqual(await getJob(db, original.id), next);
  const unused = { ...approval, tokenHash: 'unused' };
  assert.ok(await createInvitationConfirmation(db, { ...unused, expiresAt }));
  assert.ok(await writeInvitationPolicy(db, 1, { ...policy, version: 2, mode: 'suggest' }));
  assert.equal(await isInvitationConfirmationValid(db, unused), false);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM invitation_confirmations').first('n'), 0);
  assert.equal(await saveAgentJob(db, updated, next), false);
  assert.ok(await writeInvitationPolicy(db, 2, { ...policy, version: 3, mode: 'direct' }));
  assert.equal(await saveAgentJob(db, updated, next, undefined, { bindingId: 'binding', policyVersion: 1 }), false);
  assert.ok(await saveAgentJob(db, updated, next));
});
