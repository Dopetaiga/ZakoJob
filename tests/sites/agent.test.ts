import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createBoardInstance, type BoardInstance } from './helpers.ts';
import type { Job } from '../../src/domain/index.ts';

const TOKEN = 'agent-token-with-s-and-backslash\\value';
let enabled: BoardInstance;
let disabled: BoardInstance;

async function agentFetch(
  instance: BoardInstance,
  path: string,
  init: RequestInit = {},
  token: string | null = TOKEN,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token !== null) headers.set('Authorization', `Bearer ${token}`);
  return fetch(`${instance.baseUrl}${path}`, { ...init, headers });
}

async function postCommand(instance: BoardInstance, body: unknown): Promise<Response> {
  return agentFetch(instance, '/api/agent/commands', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://untrusted.example',
    },
    body: JSON.stringify(body),
  });
}

async function submit(command: unknown, status = 200) {
  const response = await postCommand(enabled, command);
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  return result;
}

async function ownerCommand(command: unknown) {
  const response = await fetch(enabled.baseUrl + '/api/board/commands', {
    method: 'POST',
    headers: { 'oai-authenticated-user-id': enabled.ownerId, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  const result = await response.json();
  assert.equal(result.status, 'confirmed');
  return result;
}

async function readJob(id: string) {
  const response = await agentFetch(enabled, '/api/agent/jobs/' + encodeURIComponent(id));
  assert.equal(response.status, 200);
  return (await response.json()).job as Job;
}

test.before(async () => {
  enabled = await createBoardInstance({
    name: 'agent-api',
    ownerId: 'user-agent-api',
    agentToken: TOKEN,
  });
  disabled = await createBoardInstance({
    name: 'agent-disabled',
    ownerId: 'user-agent-disabled',
  });
});

test.after(async () => {
  await Promise.allSettled([enabled?.close(), disabled?.close()]);
});

test('Agent API 未配置时关闭；缺失与错误 Bearer Token 均拒绝', async () => {
  const disabledResponse = await agentFetch(disabled, '/api/agent/jobs', {}, TOKEN);
  assert.equal(disabledResponse.status, 503);
  assert.equal((await disabledResponse.json() as { code: string }).code, 'AGENT_API_NOT_CONFIGURED');

  const missing = await agentFetch(enabled, '/api/agent/jobs', {}, null);
  assert.equal(missing.status, 401);
  assert.equal((await missing.json() as { code: string }).code, 'AGENT_UNAUTHORIZED');

  const wrong = await agentFetch(enabled, '/api/agent/jobs', {}, 'wrong-token');
  assert.equal(wrong.status, 401);
  assert.equal((await wrong.json() as { code: string }).code, 'AGENT_UNAUTHORIZED');

  for (const authorization of ['Basic x', 'Bearer', 'Bearer token extra']) {
    const malformed = await agentFetch(enabled, '/api/agent/jobs', {
      headers: { Authorization: authorization },
    }, null);
    assert.equal(malformed.status, 401, `${authorization} 应按缺失/格式错误凭据拒绝`);
  }
});

test('Agent 无 Cookie 与站点身份头即可读取完整岗位及单条版本', async () => {
  const create = await postCommand(enabled, {
    kind: 'create-job',
    jobId: 'agent-job-read',
    input: { company: '青禾科技', position: '平台工程师' },
  });
  assert.equal(create.status, 200);
  assert.equal((await create.json() as { status: string }).status, 'confirmed');

  const ended = await ownerCommand({
    kind: 'record-outcome',
    jobId: 'agent-job-read',
    expectedVersion: 1,
    status: 'closedByEmployer',
  });
  assert.equal(ended.status, 'confirmed');

  const list = await agentFetch(enabled, '/api/agent/jobs');
  assert.equal(list.status, 200);
  const jobs = (await list.json() as { jobs: Array<{ id: string; version: number; outcome: unknown }> }).jobs;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.id, 'agent-job-read');
  assert.equal(jobs[0]?.version, 2);
  assert.ok(jobs[0]?.outcome);

  const single = await agentFetch(enabled, '/api/agent/jobs/agent-job-read');
  assert.equal(single.status, 200);
  assert.equal((await single.json() as { job: { version: number } }).job.version, 2);

  const removedAlias = await agentFetch(enabled, '/api/agent/board');
  assert.equal(removedAlias.status, 404);
});

test('Agent health 与最小路由面不暴露偏好和备份', async () => {
  const health = await agentFetch(enabled, '/api/agent/health');
  assert.equal(health.status, 204);
  const head = await agentFetch(enabled, '/api/agent/health', { method: 'HEAD' });
  assert.equal(head.status, 204);
  const unsupported = await agentFetch(enabled, '/api/agent/jobs/job-42', { method: 'POST' });
  assert.equal(unsupported.status, 405);

  for (const path of ['/api/agent/preferences', '/api/agent/backup', '/api/agent/backup/import']) {
    const response = await agentFetch(enabled, path, {
      method: path.endsWith('/import') ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: path.endsWith('/import') ? '{}' : undefined,
    });
    assert.equal(response.status, 404, `${path} 不应挂载 Agent 权限`);
  }
});

test('批次、未授权命令、自报确认和嵌套越权均整次拒绝，网页保留手动操作', async () => {
  const jobId = 'agent-job-write';
  const create = { kind: 'create-job', jobId, input: { company: '邮件公司', position: '后端工程师' } };
  for (const body of [[create], { commands: [create] }, [create, { kind: 'set-star' }]]) {
    const response = await postCommand(enabled, body);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).failure.reason, 'batchForbidden');
    assert.equal(await readJob(jobId), null);
  }
  const created = await submit(create);
  const args = { jobId, expectedVersion: 1 };
  const star = { ...args, kind: 'set-star', starred: true };
  for (const body of [
    star, { ...args, kind: 'record-outcome', status: 'closedByEmployer' },
    { ...args, kind: 'clear-outcome' }, { ...args, kind: 'remove-latest-step', expectedLastNodeId: 'n' },
    { ...args, kind: 'update-profile', patch: { location: '上海' }, confirmed: true },
    { ...args, kind: 'update_job', patch: { location: '上海', starred: true } },
    { ...args, kind: 'record_progress', nodeId: 'n', step: { kind: 'interview', status: 'done' } },
    { ...args, kind: 'log-step', nodeId: 'n', step: { kind: 'assessment', completed: true } },
    { ...args, kind: 'update-step', nodeId: 'n', payload: { targetKind: 'interview', patch: { status: 'pending' } } },
    { ...args, kind: 'update-step', nodeId: 'n', payload: { targetKind: 'assessment', patch: { completed: true } } },
    { ...create, jobId: 'bad', input: { ...create.input, flow: [] } },
  ]) {
    assert.equal((await submit(body, 403)).failure.reason, 'forbidden');
  }
  assert.deepEqual(await readJob(jobId), created.job);
  assert.equal((await ownerCommand(star)).job.starred, true);
});

test('补空缺保留原值，整次拒绝清空，覆盖差异交站主核对', async () => {
  const jobId = 'profile';
  const input = { company: '示例', position: '产品', salary: '20k' };
  await submit({ kind: 'create_job', jobId, input });
  const args = { kind: 'update_job', jobId, expectedVersion: 1 };
  for (const position of ['', '   ', null]) {
    assert.equal((await submit({ ...args, patch: { location: '上海', position } }, 400)).status, 'rejected');
  }
  const review = await submit({ ...args, patch: { salary: '50k', location: '上海' } }, 409);
  assert.equal(review.status, 'needsConfirmation');
  assert.equal(review.reason, 'profileConflict');
  assert.deepEqual(review.differences, [{ field: 'salary', current: '20k', proposed: '50k' }]);
  assert.deepEqual((await readJob(jobId)).profile, input);
  const patch = { location: '上海' };
  const filled = await submit({ ...args, kind: 'update-profile', patch });
  assert.deepEqual(filled.job.profile, { ...input, ...patch });
  assert.equal(filled.job.version, 2);
  assert.equal((await submit({ ...args, patch }, 409)).failure.reason, 'versionConflict');
  assert.equal((await submit({ ...args, expectedVersion: 2, patch })).status, 'alreadyRecorded');
  assert.equal((await readJob(jobId)).version, 2);
});

test('浏览器 Board API 仍要求原有站主身份与同源写入保护', async () => {
  const anonymous = await fetch(`${enabled.baseUrl}/api/board/jobs`);
  assert.equal(anonymous.status, 401);

  const wrongOrigin = await fetch(`${enabled.baseUrl}/api/board/commands`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'oai-authenticated-user-id': enabled.ownerId,
      Origin: 'https://untrusted.example',
    },
    body: JSON.stringify({
      kind: 'create-job',
      jobId: 'board-origin-blocked',
      input: { company: '不应创建', position: '岗位' },
    }),
  });
  assert.equal(wrongOrigin.status, 403);

  const validAgentWithoutOwnerHeader = await postCommand(enabled, {
    kind: 'create-job',
    jobId: 'agent-origin-allowed',
    input: { company: 'Agent', position: '写入' },
  });
  assert.equal(validAgentWithoutOwnerHeader.status, 200);
  assert.equal((await validAgentWithoutOwnerHeader.json() as { status: string }).status, 'confirmed');
});

const wednesday = { precision: 'datetime', date: '2027-01-06', time: '14:00', timeZone: 'America/Los_Angeles' };
const friday = { ...wednesday, date: '2027-01-08', time: '15:00' };

test('重复触发、回包丢失和原件转发只保留原进展，证据不足不合并，同名新场次独立追加', async () => {
  const jobId = 'lost';
  const nodeId = 'mail-node-lost';
  const step = { kind: 'interview', round: '技术面', scheduledAt: wednesday };
  const first = { kind: 'record_progress', company: '示例一', position: '运维', newJobId: jobId,
    createIfMissing: true, nodeId, step };
  await assert.rejects(async () => {
    const response = await agentFetch(enabled, '/api/agent/commands', {
      method: 'POST', body: JSON.stringify(first), headers: { 'x-zk-test-fault-drop-response': '1' },
    });
    await response.json();
  });
  const initial = await readJob(jobId);
  assert.equal(initial.version, 1);
  assert.deepEqual(initial.flow, [{ ...step, id: nodeId, status: 'pending' }]);
  const existing = { kind: 'log-step', jobId, expectedVersion: 1, nodeId, step };
  for (const request of [first, existing, { ...existing, nodeId: 'forward' }]) {
    const retry = await submit(request);
    assert.equal(retry.status, 'alreadyRecorded');
    assert.equal(retry.nodeId, nodeId);
    assert.deepEqual(retry.job, initial);
  }
  for (const other of [
    { kind: 'interview', round: '技术面' },
    { kind: 'interview', scheduledAt: wednesday },
    { ...step, scheduledAt: { precision: 'date', date: wednesday.date } },
  ]) {
    const review = await submit({ ...existing, nodeId: 'unclear', step: other }, 409);
    assert.equal(review.reason, 'possibleDuplicate');
    assert.deepEqual(review.nodeIds, [nodeId]);
  }
  const forwarded = { ...existing, nodeId: 'forwarded-in-another-zone',
    step: { ...step, scheduledAt: { ...wednesday, date: '2027-01-07', time: '06:00', timeZone: 'Asia/Shanghai' } } };
  assert.equal((await submit(forwarded, 409)).reason, 'possibleDuplicate');
  for (const changed of [{ kind: 'oc' }, { ...step, round: '其他面' }, { ...step, scheduledAt: friday }]) {
    assert.equal((await submit({ ...existing, step: changed }, 409)).reason, 'eventConflict');
  }
  assert.equal((await submit({ ...existing, jobId: 'profile' }, 409)).reason, 'eventConflict');
  assert.deepEqual(await readJob(jobId), initial);
  const next = { ...existing, step: { ...step, scheduledAt: friday }, nodeId: 'another-session' };
  const added = await submit(next);
  assert.equal(added.job.version, 2);
  assert.deepEqual(added.job.flow, [
    { ...initial.flow[0], status: 'done', passedBy: { nodeId: next.nodeId, previousStatus: 'pending' } },
    { ...next.step, id: next.nodeId, status: 'pending' },
  ]);
  const retry = await submit(next);
  assert.equal(retry.status, 'alreadyRecorded');
  assert.equal(retry.nodeId, next.nodeId);
  assert.deepEqual(await readJob(jobId), added.job);
});

test('指定 ID 缺失、证据冲突、仅已结束与版本缺失时不建档不追加，恢复后重读才可写', async () => {
  const input = { company: '示例二', position: '开发' };
  const jobId = 'ended';
  const create = { kind: 'create_job', jobId, input };
  await submit(create);
  assert.equal((await submit(create)).status, 'alreadyRecorded');
  assert.equal((await submit({ ...create, input: { ...input, position: '实习' } }, 409)).reason, 'idConflict');
  assert.equal((await submit({ ...create, jobId: 'extra' }, 409)).reason, 'matched');
  const request = { kind: 'record_progress', ...input, nodeId: 'event-ended', step: { kind: 'applied' },
    createIfMissing: true, newJobId: 'extra' };
  assert.equal((await submit(request, 409)).reason, 'versionRequired');
  assert.equal((await submit({ ...request, jobId: 'missing' }, 409)).reason, 'conflict');
  assert.equal((await submit({ ...request, jobId, position: '矛盾' }, 409)).reason, 'conflict');
  const ended = await ownerCommand({ kind: 'record-outcome', jobId, expectedVersion: 1, status: 'declinedByUser' });
  for (const command of [request, { ...create, jobId: 'extra' }, { ...request, jobId, expectedVersion: 2 }]) {
    const review = await submit(command, 409);
    assert.equal(review.status, 'needsConfirmation');
    assert.equal(review.reason, 'ended');
    assert.deepEqual(review.candidates, [ended.job]);
    assert.deepEqual(review.choices, ['create', 'restoreOnBoard', 'ignore']);
  }
  assert.equal(await readJob('extra'), null);
  assert.deepEqual(await readJob(jobId), ended.job);
  const restored = await ownerCommand({ kind: 'clear-outcome', jobId, expectedVersion: 2 });
  assert.equal((await submit({ ...request, expectedVersion: 2 }, 409)).failure.reason, 'versionConflict');
  const logged = await submit({ ...request, expectedVersion: restored.job.version });
  assert.equal(logged.job.id, jobId);
  assert.equal(logged.job.version, 4);
  assert.equal(await readJob('extra'), null);
});

test('按原值和版本改期，迟到邮件、已面、清空时间及类型错配不改变原记录', async () => {
  const jobId = 'reschedule';
  const nodeId = 'reschedule-node';
  const initial = await submit({ kind: 'record_progress', company: '改期示例', position: '后端',
    createIfMissing: true, newJobId: jobId, nodeId, step: { kind: 'interview', scheduledAt: wednesday } });
  const change = { kind: 'reschedule_step', jobId, nodeId, expectedVersion: 1, previous: wednesday, when: friday };
  for (const override of [{ previous: undefined }, { when: null }, { when: { ...friday, timeZone: undefined } }]) {
    assert.equal((await submit({ ...change, ...override }, 400)).failure.reason, 'invalidInput');
  }
  const wrong = { kind: 'update-step', jobId, nodeId, expectedVersion: 1, previous: wednesday,
    payload: { targetKind: 'assessment', patch: { deadline: friday } } };
  assert.equal((await submit(wrong, 409)).reason, 'nodeMismatch');
  const moved = await submit(change);
  assert.deepEqual(moved.job, { ...initial.job, version: 2, flow: [{ ...initial.job.flow[0], scheduledAt: friday }] });
  assert.equal((await submit(change)).status, 'alreadyRecorded');
  const late = { ...change, when: { ...friday, time: '18:00' } };
  assert.equal((await submit(late, 409)).failure.reason, 'versionConflict');
  assert.equal((await submit({ ...late, expectedVersion: 2 }, 409)).reason, 'previousMismatch');
  assert.deepEqual(await readJob(jobId), moved.job);
  const manual = await ownerCommand({ kind: 'update-step', jobId, nodeId, expectedVersion: 2,
    payload: { targetKind: 'interview', patch: { scheduledAt: late.when } } });
  assert.equal((await submit({ ...change, previous: friday, expectedVersion: 3, when: wednesday }, 409)).reason, 'previousMismatch');
  assert.deepEqual(await readJob(jobId), manual.job);
  const done = await ownerCommand({ kind: 'update-step', jobId, nodeId, expectedVersion: 3,
    payload: { targetKind: 'interview', patch: { status: 'done' } } });
  assert.equal((await submit({ ...change, expectedVersion: 4, previous: late.when }, 409)).reason, 'completed');
  assert.deepEqual(await readJob(jobId), done.job);
});

test('笔试与 Offer 可从待定补期限，历史日程保留精度，完成和结束后不在有效查询中', async () => {
  const jobId = 'deadline';
  const postingUrl = 'https://jobs.example.test/role?id=12';
  const date = { precision: 'date', date: '2027-02-01' };
  await submit({ kind: 'create_job', jobId, input: { postingUrl, company: 'Time Co', position: 'SRE', location: '成都' } });
  const log = { kind: 'record_progress', jobId, expectedVersion: 1, nodeId: 'exam', step: { kind: 'assessment' } };
  await submit(log);
  const legacy = { kind: 'update-step', jobId, nodeId: 'exam', expectedVersion: 2, previous: null,
    payload: { targetKind: 'assessment', patch: { deadline: date } } };
  await submit(legacy);
  await submit({ ...log, nodeId: 'written', step: { kind: 'offer' }, expectedVersion: 3 });
  const move = { kind: 'reschedule_step', jobId, previous: null, when: date, expectedVersion: 4, nodeId: 'written' };
  await submit(move);
  await ownerCommand({ kind: 'update-step', jobId, nodeId: 'exam', expectedVersion: 5,
    payload: { targetKind: 'assessment', patch: { completed: true } } });
  assert.equal((await submit({ ...move, nodeId: 'exam', expectedVersion: 6, previous: date, when: friday }, 409)).reason, 'completed');
  const params = new URLSearchParams({ company: 'time co', position: 'sre', url: postingUrl, query: '成都', includeEnded: 'false' });
  const search = async () => (await (await agentFetch(enabled, '/api/agent/jobs?' + params)).json()).jobs;
  assert.deepEqual(await search(), [await readJob(jobId)]);
  const path = '/api/agent/schedule?fromDate=2027-02-01&toDate=2027-02-01&kind=deadline';
  const schedule = async (extra: string) => (await (await agentFetch(enabled, path + extra)).json()).schedule;
  const active = await schedule('&activeOnly=true');
  assert.equal(active.length, 1);
  assert.equal(active[0].jobId, jobId);
  assert.equal(active[0].nodeId, 'written');
  assert.deepEqual(active[0].when, date);
  await ownerCommand({ kind: 'record-outcome', jobId, expectedVersion: 6, status: 'declinedByUser' });
  assert.deepEqual(await search(), []);
  assert.deepEqual(await schedule('&activeOnly=true'), []);
  const history = await schedule('');
  assert.deepEqual(history.map((entry: { nodeId: string }) => entry.nodeId), ['exam', 'written']);
  assert.equal(history[0].status, '已完成');
  assert.equal(history[1].active, false);
  for (const bad of ['kind=exam', 'fromDate=2027-02-30', 'fromDate=2027-02-02&toDate=2027-02-01', 'activeOnly=1', 'kind=all&kind=deadline']) {
    assert.equal((await agentFetch(enabled, '/api/agent/schedule?' + bad)).status, 400);
  }
});

test('邮件剧本的 HTTP 示例逐条在隔离空板执行，回读两份申请和原始时区', async t => {
  const site = await createBoardInstance({ name: 'agent-doc', ownerId: 'owner-doc', agentToken: TOKEN });
  t.after(() => site.close());
  const guide = readFileSync(new URL('../../docs/agent-mail-sync.md', import.meta.url), 'utf8').replaceAll('\r', '');
  const examples = guide.match(/```http\n([\s\S]*?)\n```/);
  assert.ok(examples);
  const results = [];
  for (const example of examples[1].split('\n\n')) {
    const [line, body] = example.split('\n');
    const [method, path] = line.split(' ');
    const response = await agentFetch(site, path, { method, body, headers: { 'Content-Type': 'application/json' } });
    if (path.endsWith('/health')) {
      assert.equal(response.status, 204);
      continue;
    }
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.equal(result.status, 'confirmed');
    results.push(result);
  }
  assert.equal(results.length, 8);
  const [created, filled, logged, moved, first, list, detail, schedule] = results;
  assert.deepEqual([created, filled, logged, moved, first].map(row => row.job.version), [1, 2, 3, 4, 1]);
  assert.deepEqual(list.jobs, [moved.job, first.job]);
  assert.deepEqual(detail.job, moved.job);
  assert.deepEqual(detail.job.flow, [
    { id: 'demo-interview', kind: 'interview', round: '一面', status: 'pending', scheduledAt: friday },
  ]);
  assert.deepEqual(schedule.schedule.map(({ jobId, nodeId, when }: { jobId: string; nodeId: string; when: unknown }) =>
    [jobId, nodeId, when]), [
    ['demo-job', 'demo-interview', friday],
    ['demo-new', 'demo-exam', { precision: 'date', date: '2027-01-09' }],
  ]);
});

test('补资料不能借用另一份申请的招聘链接或公司与职位组合', async () => {
  const postingUrl = 'https://example.test/open/other';
  const profile = { company: '示例三', position: '销售' };
  await submit({ kind: 'create_job', jobId: 'source', input: { ...profile, postingUrl } });
  for (const [jobId, input, patch] of [
    ['no-link', { ...profile, position: '市场' }, { postingUrl }],
    ['no-title', { company: profile.company, postingUrl: 'https://example.test/open/current' }, { position: profile.position }],
  ] as const) {
    const before = await ownerCommand({ kind: 'create-job', jobId, input });
    const result = await submit({ kind: 'update_job', jobId, expectedVersion: 1, patch }, 409);
    assert.equal(result.reason, 'conflict');
    assert.deepEqual(await readJob(jobId), before.job);
  }
});

test('同名待面试且原安排相同，无法区分改期对象时返回候选节点', async () => {
  const jobId = 'ambiguous-session';
  await ownerCommand({ kind: 'create-job', jobId, input: { company: '示例四', position: '运营' } });
  const step = { kind: 'interview', round: '技术面', scheduledAt: wednesday };
  await ownerCommand({ kind: 'log-step', jobId, expectedVersion: 1, nodeId: 'one', step });
  const before = await ownerCommand({ kind: 'log-step', jobId, expectedVersion: 2, nodeId: 'two',
    step: { ...step, sameRound: true } });
  const result = await submit({ kind: 'reschedule_step', jobId, expectedVersion: 3,
    nodeId: 'one', previous: wednesday, when: friday }, 409);
  assert.equal(result.reason, 'ambiguousStep');
  assert.deepEqual(result.nodeIds, ['one', 'two']);
  assert.deepEqual(await readJob(jobId), before.job);
});
