import assert from 'node:assert/strict';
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
