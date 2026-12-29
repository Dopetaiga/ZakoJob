import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoardInstance, createJobCommand, type BoardInstance } from './helpers.ts';
import { runAgentTool } from '../../worker/agent-service.ts';
import { getJob, listJobs, submitJobCommand } from '../../worker/board.ts';
import { handleBoardRequest } from '../../worker/routes.ts';
import type { JobCommand } from '../../src/data/contract.ts';

let site: BoardInstance;
let db: D1Database;

test.before(async () => {
  site = await createBoardInstance({ name: 'agent-atomic', ownerId: 'owner' });
  await fetch(site.baseUrl + '/api/board/health', { headers: { 'oai-authenticated-user-id': site.ownerId } });
  db = await site.mf.getD1Database('DB') as unknown as D1Database;
});

test.after(async () => { await site?.close(); });

// 记录一次操作中实际写入的行数。写入型触发器本身也会增加 D1 changes。
async function recordOnce(args: unknown, expectedAction: 'INSERT' | 'UPDATE') {
  const changes: Array<[string, number | undefined]> = [];
  const observed: D1Database = {
    ...db,
    prepare(sql) {
      const statement = db.prepare(sql);
      if (sql.startsWith('SELECT')) return statement;
      return {
        ...statement,
        bind(...values) {
          const bound = statement.bind(...values);
          return {
            ...bound,
            async run<T>() {
              const result = await bound.run<T>();
              changes.push([sql.split(' ')[0], result.meta.changes]);
              return result;
            },
          };
        },
      };
    },
  };
  const result = await runAgentTool(observed, 'record_progress', args);
  assert.equal(result.status, 200);
  assert.deepEqual(changes, [[expectedAction, 1]]);
}

async function manual(command: JobCommand) {
  const result = await submitJobCommand(db, command);
  assert.equal(result.status, 'confirmed');
  return result.job;
}

/** 确定性安排两次真实 D1 操作的顺序。读出快照后、返回给服务之前，站主先提交。 */
function afterRead(action: () => Promise<unknown>): D1Database {
  return {
    ...db,
    prepare(sql) {
      const statement = db.prepare(sql);
      if (!sql.startsWith('SELECT id, version, data FROM jobs ORDER BY rowid')) return statement;
      return {
        ...statement,
        async all<T>() {
          const result = await statement.all<T>();
          await action();
          return result;
        },
      };
    },
  };
}

test('首次登记校验失败不建档，成功只 INSERT 一次，链接匹配后补资料并追加只 UPDATE 一次', async () => {
  const jobId = 'from-mail';
  const postingUrl = 'https://jobs.example.test/open/42';
  const first = {
    postingUrl, newJobId: jobId, createIfMissing: true, nodeId: 'event-1',
    step: { kind: 'interview', round: '二面', scheduledAt: { precision: 'date', date: '2027-01-06' } },
  };
  for (const scheduledAt of [
    { precision: 'date', date: '2027-02-29' },
    { precision: 'date', date: '2027-01-01', timeZone: 'Asia/Shanghai' },
    { precision: 'datetime', date: '2027-01-06', time: '10:00' },
    { precision: 'datetime', date: '2027-01-06', time: '10:00', timeZone: 'Bad/Zone' },
  ]) {
    const result = await runAgentTool(db, 'record_progress', { ...first, step: { ...first.step, scheduledAt } });
    assert.equal(result.status, 400);
    assert.equal(await getJob(db, jobId), null);
  }
  await recordOnce(first, 'INSERT');
  const initial = await getJob(db, jobId);
  assert.equal(initial?.version, 1);
  assert.deepEqual(initial.flow, [{ ...first.step, status: 'pending', id: first.nodeId }]);
  await manual({ kind: 'set-star', jobId, expectedVersion: 1, starred: true });
  const next = {
    company: '示例企业', position: '研发', postingUrl, expectedVersion: 2, nodeId: 'event-2',
    step: { kind: 'interview', scheduledAt: { precision: 'date', date: '2027-01-08' } },
  };
  assert.equal((await runAgentTool(db, 'record_progress', { ...next, step: { kind: 'interview', round: '  ' } })).status, 400);
  assert.deepEqual((await getJob(db, jobId))?.profile, { postingUrl });
  await recordOnce(next, 'UPDATE');
  const saved = await getJob(db, jobId);
  assert.deepEqual(saved, {
    ...initial, profile: { postingUrl, company: next.company, position: next.position },
    starred: true, version: 3,
    flow: [
      { ...initial.flow[0], status: 'done', passedBy: { nodeId: next.nodeId, previousStatus: 'pending' } },
      { ...next.step, id: next.nodeId, round: '三面', status: 'pending' },
    ],
  });
});

test('手工改资料或结束先提交，Agent 的补资料及进展同时失效', async () => {
  for (const action of ['update-profile', 'record-outcome']) {
    const jobId = 'race-' + action;
    const postingUrl = 'https://example.test/' + jobId;
    await manual(createJobCommand(jobId, { postingUrl }));
    const command: JobCommand = action === 'record-outcome'
      ? { kind: 'record-outcome', jobId, expectedVersion: 1, status: 'closedByEmployer' }
      : { kind: 'update-profile', jobId, expectedVersion: 1, patch: { position: '手填职位' } };
    const submitted = { jobId, postingUrl, expectedVersion: 1, company: '公司', position: '来信职位',
      nodeId: 'event-' + jobId, step: { kind: 'assessment' } };
    const result = await runAgentTool(afterRead(() => manual(command)), 'record_progress', submitted);
    assert.equal(result.status, 409);
    assert.equal((result.body as { failure: { reason: string } }).failure.reason, 'versionConflict');
    const job = await getJob(db, jobId);
    assert.equal(job?.version, 2);
    assert.deepEqual(job.flow, []);
    assert.equal(job.profile.company, undefined);
    if (action === 'record-outcome') {
      assert.deepEqual(job.outcome, { status: 'closedByEmployer' });
      assert.equal(job.profile.position, undefined);
      const retry = await runAgentTool(db, 'record_progress', { ...submitted, expectedVersion: 2 });
      assert.equal((retry.body as { reason: string }).reason, 'ended');
    } else {
      assert.equal(job.profile.position, '手填职位');
    }
  }
});

test('手动新建或补齐第二个同名候选，快照失效，条件建档与沿用旧目标均不执行', async () => {
  const input = { company: '并发示例', position: '测试' };
  const args = { ...input, nodeId: 'race-first', step: { kind: 'applied' }, createIfMissing: true, newJobId: 'conditional' };
  const create = await runAgentTool(afterRead(() => manual(createJobCommand('manual', input))), 'record_progress', args);
  assert.equal(create.status, 409);
  assert.equal(await getJob(db, 'conditional'), null);
  await manual(createJobCommand('other', { postingUrl: 'https://example.test/other' }));
  const edit = afterRead(() => manual({ kind: 'update-profile', jobId: 'other', expectedVersion: 1, patch: input }));
  const append = await runAgentTool(edit, 'record_progress', { ...args, expectedVersion: 1 });
  assert.equal(append.status, 409);
  const retry = await runAgentTool(db, 'record_progress', args);
  assert.equal((retry.body as { reason: string }).reason, 'ambiguous');
  assert.deepEqual((await listJobs(db)).filter(job => job.profile.company === input.company)
    .map(job => [job.id, job.version, job.flow.length]), [['manual', 1, 0], ['other', 2, 0]]);
});

test('D1 读取失败不视为没有候选，写入中止不留空岗位', async () => {
  const args = { company: '失败示例', position: '测试', createIfMissing: true, newJobId: 'aborted',
    nodeId: 'aborted-node', step: { kind: 'applied' } };
  await assert.rejects(runAgentTool(afterRead(async () => { throw new Error('read failed'); }), 'record_progress', args), /read failed/);
  await db.prepare("CREATE TRIGGER abort_first BEFORE INSERT ON jobs WHEN NEW.id = 'aborted' BEGIN SELECT RAISE(ABORT, 'test_abort'); END").run();
  await assert.rejects(runAgentTool(db, 'record_progress', args), /test_abort/);
  assert.equal(await getJob(db, args.newJobId), null);
});

test('身份缺失和错误凭据在访问数据库前拒绝，不回显数据', async () => {
  const inaccessible = { prepare() { assert.fail('不得访问 D1'); } } as unknown as D1Database;
  for (const [ownerUserId, token, expected] of [['', 'test-token', 503], ['owner', 'invalid', 401]] as const) {
    for (const path of ['jobs', 'jobs/id', 'schedule', 'commands']) {
      const request = new Request('https://example.test/api/agent/' + path, {
        method: path === 'commands' ? 'POST' : 'GET',
        headers: { 'oai-authenticated-user-id': 'owner', Authorization: 'Bearer ' + token },
      });
      const result = await handleBoardRequest(request, inaccessible, { ownerUserId, agentApiToken: 'test-token' });
      assert.ok(result.handled);
      assert.equal(result.response.status, expected);
      assert.deepEqual(Object.keys(await result.response.json()).sort(), ['code', 'error']);
    }
  }
});
