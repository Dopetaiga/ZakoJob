import assert from 'node:assert/strict';
import test from 'node:test';
import { Miniflare } from 'miniflare';
import { buildTestWorker, createBoardInstance, fetchAs } from './helpers.ts';

const ownerId = 'test-board-owner';
const token = 'synthetic-agent-token';
const owner = { 'oai-authenticated-user-id': ownerId };
const bearer = { Authorization: 'Bearer ' + token };
const nativePath = '/mcp';
const generalPath = '/api/agent/mcp';
const discover = { jsonrpc: '2.0', id: 'discovery', method: 'server/discover' };
const read = { ...discover, method: 'tools/call', params: { name: 'search_jobs', arguments: {} } };

async function startNative(t: test.TestContext, bindings: Record<string, string> = {}) {
  const mf = new Miniflare({
    scriptPath: await buildTestWorker(), modules: true, cf: false, host: '127.0.0.1', port: 0,
    compatibilityDate: '2026-05-15', d1Databases: ['DB'],
    bindings: { OWNER_USER_ID: ownerId, SITES_MCP_ENABLED: 'true', ...bindings },
  });
  t.after(() => mf.dispose());
  return (await mf.ready).origin;
}

function post(base: string, path: string, body: unknown, headers: Record<string, string>) {
  return fetch(base + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
  });
}

test('两入口分别验权，配置、身份及来源错误时均无岗位数据，网页身份不能替代 Bearer', async t => {
  const off = await createBoardInstance({ name: 'mcp-off', ownerId, agentToken: token });
  t.after(off.close);
  const enabled = await startNative(t);
  const unbound = await startNative(t, { OWNER_USER_ID: '', AGENT_API_TOKEN: token });
  for (const [base, path, headers, status, code] of [
    [off.baseUrl, nativePath, { ...owner, ...bearer }, 503, 'SITES_MCP_DISABLED'],
    [off.baseUrl, generalPath, owner, 401, 'AGENT_UNAUTHORIZED'],
    [off.baseUrl, generalPath, { ...owner, Authorization: 'Bearer wrong' }, 401, 'AGENT_UNAUTHORIZED'],
    [enabled, generalPath, { ...owner, ...bearer }, 503, 'AGENT_API_NOT_CONFIGURED'],
    [enabled, nativePath, bearer, 401, 'NO_IDENTITY'],
    [enabled, nativePath, { 'oai-authenticated-user-id': 'other' }, 403, 'NOT_OWNER'],
    [unbound, nativePath, owner, 503, 'OWNER_NOT_CONFIGURED'],
    [unbound, generalPath, bearer, 503, 'OWNER_NOT_CONFIGURED'],
  ] as const) {
    for (const rpc of [discover, read]) {
      const response = await post(base, path, rpc, headers);
      assert.equal(response.status, status);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = await response.json();
      assert.equal(body.code, code);
      assert.equal(body.result, undefined);
    }
  }

  for (const [base, path, headers] of [
    [enabled, nativePath, owner], [off.baseUrl, generalPath, bearer],
  ] as const) {
    const crossOrigin = await post(base, path, read, { ...headers, Origin: 'https://outside.example' });
    assert.equal(crossOrigin.status, 403);
    assert.equal(await crossOrigin.text(), '');
    const response = await post(base, path, discover, { ...headers, Origin: base });
    assert.deepEqual((await response.json()).result.supportedVersions, ['2026-07-28']);
    const list = await post(base, path, { ...discover, method: 'tools/list' }, headers);
    assert.equal((await list.json()).result.tools.length, 7);
    for (const name of ['record-outcome', 'remove-latest-step', 'set-star', 'backup', 'preferences']) {
      const denied = await post(base, path, { ...read, params: { name, arguments: {} } }, headers);
      assert.equal((await denied.json()).error.code, -32602);
    }
  }
});

type Args = Record<string, unknown>;

async function call(base: string, path: string, name: string, args: Args, isError: boolean) {
  const native = path === nativePath;
  const headers = native ? { ...owner, 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': name }
    : { ...bearer, 'MCP-Protocol-Version': '2025-11-25' };
  const _meta = native ? {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {},
  } : undefined;
  const response = await post(base, path, { ...read, id: name, params: { name, arguments: args, _meta } }, headers);
  assert.equal(response.status, 200, name);
  const { id, result } = await response.json();
  assert.equal(id, name);
  assert.equal(result.isError, isError, JSON.stringify(result));
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result.structuredContent;
}

function httpTool(base: string, name: string, args: Args) {
  if (name === 'get_job') return fetch(base + '/api/agent/jobs/' + args.jobId, { headers: bearer });
  if (name === 'search_jobs' || name === 'get_schedule') {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(args)) query.set(key, String(value));
    const path = name === 'search_jobs' ? 'jobs' : 'schedule';
    return fetch(base + '/api/agent/' + path + '?' + query, { headers: bearer });
  }
  return post(base, '/api/agent/commands', { kind: name, ...args }, bearer);
}

test('三份隔离 D1 的 HTTP、通用 MCP、原生 MCP 对照七个工具，网页可交错操作', async t => {
  const http = await createBoardInstance({ name: 'mcp-http', ownerId, agentToken: token });
  t.after(http.close);
  const general = await createBoardInstance({ name: 'mcp-general', ownerId, agentToken: token });
  t.after(general.close);
  const native = await startNative(t);
  const jobId = 'demo-job';
  const input = { company: '示例科技', position: '研发' };
  const nodeId = 'event-1';
  const previous = { precision: 'date', date: '2027-01-04' };
  const when = { precision: 'datetime', date: '2027-01-06', time: '09:30', timeZone: 'America/Los_Angeles' };
  async function compare(name: string, args: Args, status = 'confirmed', expectedHttp = 200) {
    const response = await httpTool(http.baseUrl, name, args);
    const body = await response.json();
    assert.equal(response.status, expectedHttp, JSON.stringify(body));
    assert.equal(body.status, status);
    assert.deepEqual(await call(general.baseUrl, generalPath, name, args, !response.ok), body);
    assert.deepEqual(await call(native, nativePath, name, args, !response.ok), body);
    return body;
  }

  await compare('create_job', { jobId, input });
  await compare('update_job', { jobId, expectedVersion: 1, patch: { salary: '面议' } });
  const progress = { jobId, expectedVersion: 2, nodeId, step: { kind: 'interview', scheduledAt: previous } };
  const recorded = await compare('record_progress', progress);
  assert.equal(recorded.job.flow[0].round, '一面');
  await compare('record_progress', progress, 'alreadyRecorded');
  const stale = await compare('update_job', { jobId, expectedVersion: 2, patch: { location: '上海' } }, 'rejected', 409);
  assert.equal(stale.failure.reason, 'versionConflict');
  const reschedule = { jobId, expectedVersion: 3, nodeId, previous, when };
  await compare('reschedule_step', reschedule);
  await compare('reschedule_step', reschedule, 'alreadyRecorded');
  const { schedule } = await compare('get_schedule', {
    kind: 'interview', activeOnly: true, fromDate: when.date, toDate: when.date,
  });
  assert.equal(schedule.length, 1);
  assert.deepEqual(schedule[0].when, when);
  assert.equal(schedule[0].nodeId, nodeId);
  assert.equal(schedule[0].jobId, jobId);
  const patch = { location: '上海', salary: '修改已有值' };
  const conflict = await compare('update_job', { jobId, expectedVersion: 4, patch }, 'needsConfirmation', 409);
  assert.equal(conflict.reason, 'profileConflict');
  await compare('update_job', { jobId, expectedVersion: 4, patch, confirmed: true }, 'rejected', 403);
  await compare('record_progress', { ...progress, expectedVersion: 4, step: { kind: 'interview', status: 'done' } },
    'rejected', 403);
  await compare('reschedule_step', { ...reschedule, expectedVersion: 4, when: null }, 'rejected', 400);
  for (const base of [http.baseUrl, general.baseUrl, native]) {
    const board = fetchAs(base, ownerId);
    const job = (await (await board('/api/board/jobs/' + jobId)).json()).job;
    assert.equal(job.version, 4);
    assert.equal(job.profile.location, undefined);
    assert.equal(job.flow.length, 1);
    assert.equal(job.flow[0].status, 'pending');
    assert.deepEqual(job.flow[0].scheduledAt, when);
    for (const command of [
      { kind: 'set-star', jobId, expectedVersion: 4, starred: true },
      { kind: 'create-job', jobId: 'second', input },
    ]) {
      const result = await post(base, '/api/board/commands', command, { ...owner, Origin: base });
      assert.equal((await result.json()).status, 'confirmed');
    }
  }
  const candidates = await compare('search_jobs', { ...input, includeEnded: false });
  assert.equal(candidates.jobs.length, 2);
  const ambiguous = await compare('record_progress', { ...input, nodeId: 'event-2', step: { kind: 'oc' } },
    'needsConfirmation', 409);
  assert.equal(ambiguous.candidates.length, 2);
  const { job } = await compare('get_job', { jobId });
  assert.equal(job.version, 5);
  assert.equal(job.starred, true);
  assert.equal(job.flow.length, 1);

  const second = { jobId, nodeId: 'second-interview', expectedVersion: job.version,
    step: { kind: 'interview', scheduledAt: { ...when, date: '2027-01-08' } } };
  await compare('record_progress', { ...second, step: { ...second.step, passedBy: {} } }, 'rejected', 403);
  await compare('record_progress', { ...second, step: { ...second.step, sameRound: 'yes' } }, 'rejected', 400);
  const promoted = await compare('record_progress', second);
  assert.deepEqual(promoted.job.flow[0].passedBy, { nodeId: second.nodeId, previousStatus: 'pending' });
  assert.equal(promoted.job.flow[1].round, '二面');
  assert.equal((await compare('get_schedule', { activeOnly: true })).schedule.length, 1);
  await compare('record_progress', second, 'alreadyRecorded');
  const extra = { jobId, nodeId: 'extra-interview', expectedVersion: promoted.job.version,
    step: { kind: 'interview', round: '二面', sameRound: true, scheduledAt: { ...when, date: '2027-01-09' } } };
  const added = await compare('record_progress', extra);
  assert.deepEqual(added.job.flow.slice(0, 2), promoted.job.flow);
  assert.equal(added.job.flow[2].sameRound, true);
  await compare('record_progress', extra, 'alreadyRecorded');
  await compare('record_progress', { ...extra, step: { ...extra.step, sameRound: false } }, 'needsConfirmation', 409);
  assert.equal((await compare('get_job', { jobId })).job.version, added.job.version);
});

test('MCP 建档登记后回包丢失，按稳定 ID 重读并重试只保留一个节点', async t => {
  const base = await startNative(t);
  const args = {
    company: '示例公司', position: '研发', createIfMissing: true, newJobId: 'first',
    nodeId: 'notification', step: { kind: 'interview' },
  };
  const request = { ...read, params: { name: 'record_progress', arguments: args } };
  await assert.rejects(async () => {
    const dropped = await post(base, nativePath, request, { ...owner, 'x-zk-test-fault-drop-response': '1' });
    await dropped.json();
  });
  const { job } = await call(base, nativePath, 'get_job', { jobId: args.newJobId }, false);
  assert.equal(job.version, 1);
  assert.equal(job.flow.length, 1);
  assert.equal(job.flow[0].id, args.nodeId);
  const replay = await call(base, nativePath, 'record_progress', args, false);
  assert.equal(replay.status, 'alreadyRecorded');
  assert.equal(replay.nodeId, args.nodeId);
  assert.deepEqual(replay.job, job);
  assert.deepEqual((await call(base, nativePath, 'search_jobs', {}, false)).jobs, [job]);
});
