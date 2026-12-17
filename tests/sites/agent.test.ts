import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoardInstance, type BoardInstance } from './helpers.ts';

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

  const ended = await postCommand(enabled, {
    kind: 'record-outcome',
    jobId: 'agent-job-read',
    expectedVersion: 1,
    status: 'closedByEmployer',
  });
  assert.equal((await ended.json() as { status: string }).status, 'confirmed');

  const list = await agentFetch(enabled, '/api/agent/board');
  assert.equal(list.status, 200);
  const jobs = (await list.json() as { jobs: Array<{ id: string; version: number; outcome: unknown }> }).jobs;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.id, 'agent-job-read');
  assert.equal(jobs[0]?.version, 2);
  assert.ok(jobs[0]?.outcome);

  const single = await agentFetch(enabled, '/api/agent/jobs/agent-job-read');
  assert.equal(single.status, 200);
  assert.equal((await single.json() as { job: { version: number } }).job.version, 2);

  const jobsAlias = await agentFetch(enabled, '/api/agent/jobs');
  assert.equal(jobsAlias.status, 200);
  assert.equal((await jobsAlias.json() as { jobs: unknown[] }).jobs.length, 1);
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

test('Agent 单条与批量命令复用岗位命令校验、版本冲突与稳定节点 ID', async () => {
  const createdResponse = await postCommand(enabled, {
    kind: 'create-job',
    jobId: 'agent-job-write',
    input: { company: '邮件公司', position: '后端工程师' },
  });
  assert.equal(createdResponse.status, 200);
  const created = await createdResponse.json() as { status: string };
  assert.equal(created.status, 'confirmed');

  const batchResponse = await postCommand(enabled, {
    commands: [
      {
        kind: 'log-step',
        jobId: 'agent-job-write',
        expectedVersion: 1,
        nodeId: 'node-message-id-123',
        step: {
          kind: 'interview',
          round: '二面',
          scheduledAt: { precision: 'date', date: '2026-12-11' },
        },
      },
      {
        kind: 'set-star',
        jobId: 'agent-job-write',
        expectedVersion: 2,
        starred: true,
      },
    ],
  });
  assert.equal(batchResponse.status, 200);
  const batch = await batchResponse.json() as { status: string; outcomes: Array<{ status: string }> };
  assert.equal(batch.status, 'batch');
  assert.deepEqual(batch.outcomes.map((outcome) => outcome.status), ['confirmed', 'confirmed']);

  const resent = await postCommand(enabled, {
    kind: 'log-step',
    jobId: 'agent-job-write',
    expectedVersion: 2,
    nodeId: 'node-message-id-123',
    step: { kind: 'interview', round: '二面' },
  });
  const resentOutcome = await resent.json() as { status: string; failure?: { reason: string } };
  assert.equal(resentOutcome.status, 'rejected');
  assert.equal(resentOutcome.failure?.reason, 'versionConflict');

  const duplicateAtCurrentVersion = await postCommand(enabled, {
    kind: 'log-step',
    jobId: 'agent-job-write',
    expectedVersion: 3,
    nodeId: 'node-message-id-123',
    step: { kind: 'interview', round: '二面' },
  });
  const duplicateOutcome = await duplicateAtCurrentVersion.json() as { status: string; failure?: { reason: string } };
  assert.equal(duplicateOutcome.status, 'rejected');
  assert.equal(duplicateOutcome.failure?.reason, 'invalidInput');

  const final = await agentFetch(enabled, '/api/agent/jobs/agent-job-write');
  const job = (await final.json() as { job: { version: number; starred: boolean; flow: Array<{ id: string; scheduledAt?: { precision: string } }> } }).job;
  assert.equal(job.version, 3);
  assert.equal(job.starred, true);
  assert.equal(job.flow.length, 1);
  assert.equal(job.flow[0]?.id, 'node-message-id-123');
  assert.equal(job.flow[0]?.scheduledAt?.precision, 'date');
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
