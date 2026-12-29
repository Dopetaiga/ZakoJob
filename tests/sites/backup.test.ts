/**
 * persist-job-data 3.4：D1 的一致快照导出与原子整包导入。
 *
 * 验证：并发导出只能读到一份完整快照；守卫触发器让非空目标
 * （含已结束岗位）整体拒绝；批次中途故障无部分数据；
 * 校验失败可定位问题且目标原状。
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from '@playwright/test';
import { defaultBoardPreferences, type BackupFile, type JobCommand } from '../../src/data/contract.ts';
import { createSitesJobBoard } from '../../src/sites/client.ts';
import { importBackup } from '../../worker/board.ts';
import {
  getInvitation, listInvitationStates, readInvitationEvent, readInvitationPolicy, writeInvitationPolicy,
} from '../../worker/invitation-store.ts';
import { startDemoServer } from '../browser/vite-demo-server.ts';
import { createBoardInstance, createClient, fetchAs, type BoardInstance } from './helpers.ts';

let instance: BoardInstance;

test.before(async () => {
  instance = await createBoardInstance({ name: 'backup', ownerId: 'user-backup' });
});

test.after(async () => {
  await instance?.close();
});

test('空看板导出：空岗位集合与完整偏好', async () => {
  const client = await createClient(instance, instance.ownerId);

  const exported = await client.exportSnapshot();
  assert.ok(exported.ok);
  assert.deepEqual(exported.backup.applications, []);
  assert.ok(exported.backup.preferences.shared.modules.length > 0);
});

test('有数据后导出：一次一致快照包含全部岗位与偏好', async () => {
  const client = await createClient(instance, instance.ownerId);

  const created = await client.submitJobCommand({
    kind: 'create-job',
    jobId: 'job-snapshot',
    input: { company: '青禾', position: '前端工程师' },
  });
  assert.ok(created.status === 'confirmed');
  const version = created.status === 'confirmed' ? created.job.version : 1;

  await client.submitJobCommand({
    kind: 'log-step',
    jobId: 'job-snapshot',
    expectedVersion: version,
    nodeId: 'node-applied',
    step: { kind: 'applied' },
  });
  await client.savePreferences({
    shared: { modules: [{ id: 'jobs', visible: true }, { id: 'schedule', visible: true }] },
    mobile: { overridden: true, layout: { modules: [{ id: 'schedule', visible: true }, { id: 'jobs', visible: true }] } },
  });

  const exported = await client.exportSnapshot();
  assert.ok(exported.ok);
  assert.equal(exported.backup.applications.length, 1);
  assert.equal(exported.backup.applications[0]?.id, 'job-snapshot');
  assert.equal(exported.backup.applications[0]?.flow[0]?.id, 'node-applied');
  assert.ok(exported.backup.preferences.mobile.overridden === true);
  assert.ok(exported.backup.format === 'zakoujob-backup' && exported.backup.version === 1);
});

test('并发导出只能读到一份完整快照（多次导出互不撕裂）', async () => {
  const client = await createClient(instance, instance.ownerId);

  const snapshots = await Promise.all([
    client.exportSnapshot(),
    client.exportSnapshot(),
    client.exportSnapshot(),
  ]);
  for (const snapshot of snapshots) {
    assert.ok(snapshot.ok);
    assert.equal(snapshot.backup.applications.length, 1);
  }
  const first = snapshots[0];
  assert.ok(first.ok);
  for (const snapshot of snapshots.slice(1)) {
    assert.ok(snapshot.ok);
    assert.deepEqual(snapshot.backup, first.backup);
  }
});

test('非空目标（含已结束岗位）导入被拒绝，原数据保留', async () => {
  const client = await createClient(instance, instance.ownerId);

  // 目标已有岗位：先拒绝整次导入。
  const backup = await client.exportSnapshot();
  assert.ok(backup.ok);
  const rejected = await client.importBackup(backup.backup);
  assert.equal(rejected.status, 'rejected');
  assert.ok(rejected.status === 'rejected' && rejected.reason === 'targetNotEmpty');

  // 已结束岗位也算占用：登记结果后再次拒绝。
  const job = backup.backup.applications[0]!;
  const recorded = await client.submitJobCommand({
    kind: 'record-outcome',
    jobId: job.id,
    expectedVersion: job.version,
    status: 'declinedByUser',
  });
  assert.ok(recorded.status === 'confirmed');

  const rejectedAgain = await client.importBackup(backup.backup);
  assert.equal(rejectedAgain.status, 'rejected');
  assert.ok(rejectedAgain.status === 'rejected' && rejectedAgain.reason === 'targetNotEmpty');

  // 原数据保留。
  const read = await client.getJob(job.id);
  assert.ok(read.ok && read.value);
  assert.ok(read.value.outcome?.status === 'declinedByUser');
});

test('导入校验后另一端先建档，提交时守卫保留并发创建的岗位及原布局', async () => {
  const board = await createBoardInstance({ name: 'import-race', ownerId: 'local-owner' });
  try {
    const client = await createClient(board, board.ownerId);
    const original = await client.exportSnapshot();
    const source = await (await createClient(instance, instance.ownerId)).exportSnapshot();
    assert.ok(original.ok && source.ok && source.backup.applications.length > 0);
    const db = await board.mf.getD1Database('DB') as unknown as D1Database;
    // 在导入请求完成校验、SQL 批次尚未提交的瞬间，让另一个真实请求先提交。
    const beforeCommit: D1Database = {
      prepare: sql => db.prepare(sql),
      exec: sql => db.exec(sql),
      async batch<T>(statements: D1PreparedStatement[]) {
        const created = await client.submitJobCommand({
          kind: 'create-job', jobId: 'concurrent', input: { postingUrl: 'https://example.com/new' },
        });
        assert.equal(created.status, 'confirmed');
        return db.batch<T>(statements);
      },
    };
    const result = await importBackup(beforeCommit, source.backup);
    assert.ok(!result.ok && result.reason === 'targetNotEmpty');
    const after = await client.exportSnapshot();
    assert.ok(after.ok);
    assert.deepEqual(after.backup.applications.map(job => job.id), ['concurrent']);
    assert.deepEqual(after.backup.preferences, original.backup.preferences);
  } finally {
    await board.close();
  }
});

test('恢复期间从独立客户端导出的岗位和布局来自同一个快照', async () => {
  const board = await createBoardInstance({ name: 'export-during-import', ownerId: 'local-owner' });
  try {
    const writer = await createClient(board, board.ownerId);
    const reader = await createClient(board, board.ownerId);
    const before = await reader.exportSnapshot();
    const source = await (await createClient(instance, instance.ownerId)).exportSnapshot();
    assert.ok(before.ok && source.ok);
    const backup = { ...source.backup, preferences: {
      ...source.backup.preferences, shared: { modules: [
        { id: 'schedule', visible: false }, { id: 'jobs', visible: true },
      ] },
    } };
    const [early, restore, ...during] = await Promise.all([
      reader.exportSnapshot(), writer.importBackup(backup),
      ...Array.from({ length: 6 }, () => reader.exportSnapshot()),
    ] as const);
    assert.equal(restore.status, 'confirmed');
    for (const snapshot of [early, ...during]) {
      assert.ok(snapshot.ok);
      assert.deepEqual(snapshot.backup, snapshot.backup.applications.length ? backup : before.backup);
    }
    const after = await reader.exportSnapshot();
    assert.ok(after.ok);
    assert.deepEqual(after.backup, backup);
  } finally {
    await board.close();
  }
});

test('导入批次中途故障：无部分数据，目标保持导入前状态', async () => {
  // 使用独立实例避免污染其他用例数据。
  const isolated = await createBoardInstance({ name: 'backup-fault', ownerId: 'user-fault' });
  try {
    const client = await createClient(isolated, isolated.ownerId);

    // 目标预置偏好（应保持原状）。
    await client.savePreferences({
      shared: { modules: [{ id: 'schedule', visible: true }, { id: 'jobs', visible: true }] },
    });

    const flaky = fetchAs(isolated.baseUrl, isolated.ownerId);
    const response = await flaky(`${isolated.baseUrl}/api/board/backup/import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-zk-test-fault-import-midway': '1',
      },
      body: JSON.stringify({
        format: 'zakoujob-backup',
        version: 1,
        applications: [
          {
            id: 'job-midway',
            profile: { company: '中途', position: '失败' },
            starred: false,
            flow: [],
            outcome: null,
            version: 1,
          },
        ],
        preferences: {
          shared: { modules: [{ id: 'jobs', visible: true }, { id: 'schedule', visible: true }] },
          mobile: { overridden: false },
          desktop: { overridden: false },
        },
      }),
    });
    assert.equal(response.status, 500);

    // 岗位未写入，偏好保持原值。
    const jobs = await client.listJobs();
    assert.ok(jobs.ok && jobs.value.length === 0);
    const preferences = await client.getPreferences();
    assert.ok(preferences.ok);
    assert.deepEqual(preferences.value.shared.modules, [
      { id: 'schedule', visible: true },
      { id: 'jobs', visible: true },
    ]);
  } finally {
    await isolated.close();
  }
});

test('校验失败可定位问题记录，目标仍为空且偏好可读回', async () => {
  const isolated = await createBoardInstance({ name: 'backup-invalid', ownerId: 'user-invalid' });
  try {
    const client = await createClient(isolated, isolated.ownerId);

    await client.savePreferences({
      desktop: { overridden: true, layout: { modules: [{ id: 'jobs', visible: true }, { id: 'schedule', visible: true }] } },
    });

    const outcome = await client.importBackup({
      format: 'zakoujob-backup',
      version: 1,
      applications: [
        {
          id: 'job-good',
          profile: { company: '合法', position: '工程师' },
          starred: false,
          flow: [],
          outcome: null,
          version: 1,
        },
        {
          id: 'job-bad',
          profile: { company: '坏数据', position: '工程师' },
          starred: false,
          flow: [
            { kind: 'interview', id: 'node-dup', round: '一面', status: 'pending' },
            { kind: 'interview', id: 'node-dup', round: '二面', status: 'pending' },
          ],
          outcome: { status: 'declinedByEmployer' },
          version: 1,
        },
      ],
      preferences: {
        shared: { modules: [{ id: 'jobs', visible: true }, { id: 'schedule', visible: true }] },
        mobile: { overridden: false },
        desktop: { overridden: false },
      },
    });
    assert.equal(outcome.status, 'rejected');
    assert.ok(outcome.status === 'rejected' && outcome.reason === 'invalidBackup');
    const issue = outcome.issues.find((entry) => entry.path.includes('applications[1]'));
    assert.ok(issue, '问题应定位到第二条岗位记录');

    const jobs = await client.listJobs();
    assert.ok(jobs.ok && jobs.value.length === 0);
    const preferences = await client.getPreferences();
    assert.ok(preferences.ok && preferences.value.desktop.overridden === true);
  } finally {
    await isolated.close();
  }
});

test('无法识别的备份版本被明确拒绝', async () => {
  const isolated = await createBoardInstance({ name: 'backup-version', ownerId: 'user-version' });
  try {
    const client = await createClient(isolated, isolated.ownerId);
    const outcome = await client.importBackup({
      format: 'zakoujob-backup',
      version: 2,
      applications: [],
      preferences: {
        shared: { modules: [{ id: 'jobs', visible: true }, { id: 'schedule', visible: true }] },
        mobile: { overridden: false },
        desktop: { overridden: false },
      },
    });
    assert.equal(outcome.status, 'rejected');
    assert.ok(outcome.status === 'rejected' && outcome.reason === 'invalidBackup');
    assert.ok(outcome.issues.some((issue) => issue.path === 'version'));

    const jobs = await client.listJobs();
    assert.ok(jobs.ok && jobs.value.length === 0);
  } finally {
    await isolated.close();
  }
});

test('向空看板导入成功，重复导入命中非空检查', async () => {
  const isolated = await createBoardInstance({ name: 'backup-import', ownerId: 'user-import' });
  try {
    const client = await createClient(isolated, isolated.ownerId);
    const outcome = await client.importBackup({
      format: 'zakoujob-backup',
      version: 1,
      applications: [
        {
          id: 'job-restored',
          profile: { postingUrl: 'https://jobs.example.com/restored' },
          starred: true,
          flow: [{ kind: 'interview', id: 'node-restored', round: '二面', status: 'pending' }],
          outcome: null,
          version: 3,
        },
      ],
      preferences: {
        shared: { modules: [{ id: 'jobs', visible: true }, { id: 'schedule', visible: true }] },
        mobile: { overridden: true, layout: { modules: [{ id: 'jobs', visible: true }, { id: 'schedule', visible: false }] } },
        desktop: { overridden: false },
      },
    });
    assert.equal(outcome.status, 'confirmed');

    const read = await client.getJob('job-restored');
    assert.ok(read.ok && read.value);
    assert.equal(read.value.starred, true);
    assert.equal(read.value.flow[0]?.id, 'node-restored');
    const preferences = await client.getPreferences();
    assert.ok(preferences.ok && preferences.value.mobile.overridden === true);

    // 恢复有岗位的备份后重试：命中非空检查。
    const retry = await client.importBackup({
      format: 'zakoujob-backup',
      version: 1,
      applications: [],
      preferences: {
        shared: { modules: [{ id: 'jobs', visible: true }, { id: 'schedule', visible: true }] },
        mobile: { overridden: false },
        desktop: { overridden: false },
      },
    });
    assert.equal(retry.status, 'rejected');
    assert.ok(retry.status === 'rejected' && retry.reason === 'targetNotEmpty');
  } finally {
    await isolated.close();
  }
});

const invitation = {
  eventId: 'private-fixture-event',
  fields: { entryUrl: 'https://meet.invalid/join/private-fixture', preparation: '虚构准备事项' },
  message: { complete: true, subject: '虚构面试邀请', sender: 'hr@example.invalid', text: '虚构通知正文' },
};

test('v1 旧邮件业务 ID 从 IndexedDB 到 D1 再迁回，保留晋级和加试，隔离两端邀请和授权', async t => {
  const board = await createBoardInstance({ name: 'backup-rounds', ownerId: 'owner-rounds' });
  t.after(() => board.close());
  const server = await startDemoServer();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(new URL('tests/cross-store/indexeddb-harness.html', server.baseUrl).href);
  const modulePath = '/src/data/indexeddb/store.ts';
  const jobId = 'mail-job-6e51';
  const firstId = 'mail-node-6e51';
  const secondId = 'mail-node-0f93';
  const commands: JobCommand[] = [
    { kind: 'create-job', jobId, input: { company: '青禾', position: '前端', postingUrl: 'https://jobs.invalid/web' } },
    { kind: 'log-step', jobId, expectedVersion: 1, nodeId: firstId, invitation,
      step: { kind: 'interview', round: '技术面',
        scheduledAt: { precision: 'datetime', date: '2027-01-10', time: '23:30', timeZone: 'America/Los_Angeles' } } },
    { kind: 'log-step', jobId, expectedVersion: 2, nodeId: secondId,
      step: { kind: 'interview', round: '技术面', scheduledAt: { precision: 'date', date: '2027-01-12' } } },
  ];
  const local = await page.evaluate(async ({ modulePath, commands, jobId, firstId }) => {
    const { createIndexedDbJobBoard }: typeof import('../../src/data/indexeddb/store.ts') = await import(modulePath);
    const options = { databaseName: 'fixture-source' };
    const writer = await createIndexedDbJobBoard(options);
    const reader = await createIndexedDbJobBoard(options);
    for (const command of commands.slice(0, 2)) {
      const result = await writer.submitJobCommand(command);
      if (result.status !== 'confirmed') throw new Error('测试岗位未保存');
    }
    const attempts = await Promise.all([writer.submitJobCommand(commands[2]), reader.submitJobCommand(commands[2])]);
    const snapshot = await reader.exportSnapshot();
    return { attempts, snapshot, detail: await reader.getInvitation!(jobId, firstId) };
  }, { modulePath, commands, jobId, firstId });
  assert.deepEqual(local.attempts.map(result => result.status).sort(), ['confirmed', 'rejected']);
  assert.ok(local.detail.ok && local.detail.value);
  assert.equal(local.detail.value.fields.entryUrl, invitation.fields.entryUrl);
  assert.equal(local.detail.value.messages[0].text, invitation.message.text);
  assert.ok(local.snapshot.ok);
  const { backup } = local.snapshot;
  assert.doesNotMatch(JSON.stringify(backup), /private-fixture|虚构|example\.invalid|invitation|messageKey/i);
  const [job] = backup.applications;
  assert.equal(job.id, jobId);
  assert.equal(job.version, 3);
  assert.deepEqual(job.flow, [
    { kind: 'interview', id: firstId, round: '技术面', status: 'done',
      scheduledAt: { precision: 'datetime', date: '2027-01-10', time: '23:30', timeZone: 'America/Los_Angeles' },
      passedBy: { nodeId: secondId, previousStatus: 'pending' } },
    { kind: 'interview', id: secondId, round: '技术面', status: 'pending',
      scheduledAt: { precision: 'date', date: '2027-01-12' } },
  ]);

  const site = await createClient(board, board.ownerId);
  // 隔离 Worker 在首次请求时迁移空库，先从站主入口确认目标为空。
  assert.deepEqual(await site.listJobs(), { ok: true, value: [] });
  const db = await board.mf.getD1Database('DB') as unknown as D1Database;
  const policy = {
    version: 1, bindingId: 'private-fixture-binding', scopeHash: 'private-fixture-scope',
    credentialHash: 'private-fixture-digest', allowFields: true, allowMessage: false, mode: 'confirm',
  } as const;
  assert.ok(await writeInvitationPolicy(db, 0, policy));
  assert.equal((await site.importBackup(backup)).status, 'confirmed');
  assert.deepEqual(await site.getJob(jobId), { ok: true, value: job });
  assert.deepEqual(await readInvitationPolicy(db), policy);
  assert.deepEqual(await listInvitationStates(db), []);
  assert.equal(await readInvitationEvent(db, invitation.eventId), null);
  // 不继承来源实例的去重历史，同一私有事件键可由目标实例独立使用。
  const added = await site.submitJobCommand({
    kind: 'log-step', jobId, expectedVersion: 3, nodeId: 'extra', invitation,
    step: { kind: 'interview', round: '技术面', sameRound: true },
  });
  assert.equal(added.status, 'confirmed');
  const reader = await createClient(board, board.ownerId);
  const exported = await reader.exportSnapshot();
  assert.ok(exported.ok);
  assert.deepEqual(exported.backup, { ...backup, applications: [{ ...job, version: 4, flow: [
    ...job.flow, { kind: 'interview', id: 'extra', round: '技术面', status: 'pending', sameRound: true },
  ] }] });
  const retry = await site.importBackup(backup);
  assert.ok(retry.status === 'rejected' && retry.reason === 'targetNotEmpty');
  assert.deepEqual(await reader.exportSnapshot(), exported);
  const detail = await getInvitation(db, jobId, 'extra');
  assert.equal(detail?.fields.entryUrl, invitation.fields.entryUrl);
  assert.equal(detail?.messages[0].text, invitation.message.text);
  assert.deepEqual(await readInvitationPolicy(db), policy);

  const restored = await page.evaluate(async ({ modulePath, backup, jobId, secondId }) => {
    const { createIndexedDbJobBoard }: typeof import('../../src/data/indexeddb/store.ts') = await import(modulePath);
    const options = { databaseName: 'fixture-restored' };
    const writer = await createIndexedDbJobBoard(options);
    const rejected = await writer.importBackup({ ...backup, invitationPolicy: { enabled: true } });
    const result = await writer.importBackup(backup);
    const reader = await createIndexedDbJobBoard(options);
    const snapshot = await reader.exportSnapshot();
    const states = await reader.listInvitationStates!();
    const detail = await reader.getInvitation!(jobId, 'extra');
    const retry = await writer.importBackup(backup);
    const extra = await writer.submitJobCommand({
      kind: 'remove-latest-step', jobId, expectedVersion: 4, expectedLastNodeId: 'extra',
    });
    const removed = await writer.submitJobCommand({
      kind: 'remove-latest-step', jobId, expectedVersion: 5, expectedLastNodeId: secondId,
    });
    return { rejected, result, snapshot, states, detail, retry, extra, removed, read: await reader.getJob(jobId) };
  }, { modulePath, backup: exported.backup, jobId, secondId });
  assert.ok(restored.rejected.status === 'rejected' && restored.rejected.reason === 'invalidBackup');
  assert.equal(restored.result.status, 'confirmed');
  assert.deepEqual(restored.snapshot, exported);
  assert.deepEqual(restored.states, { ok: true, value: [] });
  assert.deepEqual(restored.detail, { ok: true, value: null });
  assert.ok(restored.retry.status === 'rejected' && restored.retry.reason === 'targetNotEmpty');
  assert.deepEqual(restored.extra, { status: 'confirmed', job: { ...job, version: 5 } });
  assert.equal(restored.removed.status, 'confirmed');
  assert.deepEqual(restored.read, { ok: true, value: { ...job, version: 6, flow: [
    { kind: 'interview', id: firstId, round: '技术面', status: 'pending',
      scheduledAt: { precision: 'datetime', date: '2027-01-10', time: '23:30', timeZone: 'America/Los_Angeles' } },
  ] } });
});

test('直接提交夹带私有字段或错误晋级关系的备份，D1 整包拒绝且不回显内容', async t => {
  const board = await createBoardInstance({ name: 'backup-extensions', ownerId: 'owner-extensions' });
  t.after(() => board.close());
  const client = await createClient(board, board.ownerId);
  const request = fetchAs(board.baseUrl, board.ownerId);
  const initial = await client.exportSnapshot();
  const backup: BackupFile = {
    format: 'zakoujob-backup', version: 1, preferences: defaultBoardPreferences(),
    applications: [{
      id: 'mail-job-4c99', version: 4, profile: { company: '晴云', position: '研发' },
      starred: true, outcome: null,
      flow: [
        { kind: 'interview', id: 'a', round: '一面', status: 'done',
          passedBy: { nodeId: 'b', previousStatus: 'done' } },
        { kind: 'interview', id: 'b', round: '二面', status: 'pending' },
      ],
    }],
  };
  backup.preferences.shared.modules[0].visible = false;
  const [job] = backup.applications;
  const secret = 'https://meeting.invalid/private-fixture';
  for (const broken of [
    { ...backup, invitations: [{ body: secret }] },
    { ...backup, preferences: { ...backup.preferences, policy: secret } },
    { ...backup, applications: [{ ...job, messageKey: secret }] },
    { ...backup, applications: [{ ...job, flow: [job.flow[0], { ...job.flow[1], joinUrl: secret }] }] },
    { ...backup, applications: [{ ...job, flow: [job.flow[0]] }] },
  ]) {
    const response = await request('/api/board/backup/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(broken),
    });
    assert.equal(response.status, 400);
    const body = await response.text();
    assert.equal(JSON.parse(body).reason, 'invalidBackup');
    assert.doesNotMatch(body, /private-fixture/);
    assert.deepEqual(await client.exportSnapshot(), initial);
  }
  assert.equal((await client.importBackup(backup)).status, 'confirmed');
  const db = await board.mf.getD1Database('DB');
  // 即便旧存储意外夹带额外字段，原始 HTTP 响应也只能包含岗位业务字段。
  const updated = await db.prepare(`UPDATE jobs SET data = json_set(data,
    '$.invitation', ?, '$.flow[0].passedBy.messageKey', ?, '$.flow[1].joinUrl', ?) WHERE id = ?`)
    .bind(secret, secret, secret, job.id).run();
  assert.equal(updated.meta.changes, 1);
  const raw = await (await request('/api/board/backup')).text();
  assert.doesNotMatch(raw, /private-fixture/);
  assert.deepEqual(JSON.parse(raw), backup);
});

test('旧备份恢复后登记下一场，D1 写失败整体回滚，丢回包后重读只晋级一次', async t => {
  const board = await createBoardInstance({ name: 'backup-retry', ownerId: 'owner-retry' });
  t.after(() => board.close());
  const site = await createClient(board, board.ownerId);
  const id = 'mail-job-9ecc';
  const original: BackupFile = {
    format: 'zakoujob-backup', version: 1, preferences: defaultBoardPreferences(),
    applications: [{
      id, version: 7, profile: { company: '青禾', position: '测试' }, starred: true, outcome: null,
      flow: [
        { kind: 'interview', id: 'mail-node-9ecc', round: '一面', status: 'done' },
        { kind: 'interview', id: 'second', round: '二面', status: 'done' },
      ],
    }],
  };
  assert.equal((await site.importBackup(original)).status, 'confirmed');
  assert.deepEqual(await site.exportSnapshot(), { ok: true, backup: original });
  const command: JobCommand = {
    kind: 'log-step', jobId: id, expectedVersion: 7, nodeId: 'third', invitation,
    step: { kind: 'interview', round: '三面' },
  };
  const db = await board.mf.getD1Database('DB') as unknown as D1Database;
  await db.prepare(`CREATE TRIGGER abort_interview AFTER INSERT ON invitation_messages
    BEGIN SELECT RAISE(ABORT, 'fixture_abort'); END`).run();
  assert.notEqual((await site.submitJobCommand(command)).status, 'confirmed');
  assert.deepEqual(await site.exportSnapshot(), { ok: true, backup: original });
  assert.deepEqual(await listInvitationStates(db), []);
  assert.equal(await readInvitationEvent(db, invitation.eventId), null);
  await db.prepare('DROP TRIGGER abort_interview').run();

  const request = fetchAs(board.baseUrl, board.ownerId);
  const interrupted = await createSitesJobBoard({
    apiBaseUrl: board.baseUrl,
    fetch(input, init) {
      const headers = new Headers(init?.headers);
      headers.set('x-zk-test-fault-drop-response', '1');
      return request(input, { ...init, headers });
    },
  });
  assert.equal((await interrupted.submitJobCommand(command)).status, 'unconfirmed');
  const reader = await createClient(board, board.ownerId);
  const [job] = original.applications;
  const expected = { ...job, version: 8, flow: [
    job.flow[0], { ...job.flow[1], passedBy: { nodeId: 'third', previousStatus: 'done' } },
    { ...command.step, id: 'third', status: 'pending' },
  ] };
  assert.deepEqual(await reader.getJob(id), { ok: true, value: expected });
  assert.deepEqual(await site.submitJobCommand(command), { status: 'confirmed', job: expected });
  assert.equal((await getInvitation(db, id, 'third'))?.messages.length, 1);
  assert.deepEqual(await reader.exportSnapshot(), { ok: true, backup: { ...original, applications: [expected] } });
  assert.equal((await reader.submitJobCommand({
    kind: 'remove-latest-step', jobId: id, expectedVersion: 8, expectedLastNodeId: 'third',
    confirmInvitationDeletion: true,
  })).status, 'confirmed');
  assert.equal(await getInvitation(db, id, 'third'), null);
  assert.equal((await readInvitationEvent(db, invitation.eventId))?.message, 'deleted');
  assert.equal((await site.submitJobCommand({ ...command, expectedVersion: 9, invitation: undefined })).status, 'rejected');
  assert.deepEqual(await site.getJob(id), { ok: true, value: { ...job, version: 9 } });
});
