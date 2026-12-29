import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Miniflare } from 'miniflare';
import { encodeBackup } from '../../src/data/backup.ts';
import { defaultBoardPreferences } from '../../src/data/contract.ts';
import { projectDeadline, type Job } from '../../src/domain/index.ts';
import { encodePrefill, parsePrefillHash } from '../../src/ui/prefill.ts';
import { buildTestWorker } from './helpers.ts';

const owner = 'timezone-test-owner';
const token = 'synthetic-timezone-token';
const paths = ['/api/agent/mcp', '/mcp'];
const la = 'America/Los_Angeles';
const shanghai = 'Asia/Shanghai';
const gap = { precision: 'datetime', date: '2027-03-14', time: '02:30', timeZone: la } as const;
const fold = { precision: 'datetime', date: '2027-11-07', time: '01:30', timeZone: la } as const;
const guide = readFileSync(new URL('../../docs/agent-mail-sync.md', import.meta.url), 'utf8').replaceAll('\r', '');
const examples = [...guide.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]));

async function startSite(t: test.TestContext) {
  const mf = new Miniflare({
    scriptPath: await buildTestWorker(), modules: true, cf: false, host: '127.0.0.1', port: 0,
    compatibilityDate: '2026-05-15', d1Databases: ['DB'],
    bindings: { OWNER_USER_ID: owner, AGENT_API_TOKEN: token, SITES_MCP_ENABLED: 'true' },
  });
  t.after(() => mf.dispose());
  const base = (await mf.ready).origin;

  async function request(path: string, body?: unknown, status = 200) {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (path === '/mcp' || path.startsWith('/api/board/')) headers.set('oai-authenticated-user-id', owner);
    else headers.set('Authorization', 'Bearer ' + token);
    const response = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }

  async function rejectEverywhere(command: { kind: string; [key: string]: unknown }) {
    const rejected = await request('/api/agent/commands', command, 400);
    assert.equal(rejected.status, 'rejected');
    assert.equal(rejected.failure.reason, 'invalidInput');
    const { kind: name, ...args } = command;
    for (const path of paths) {
      const { result } = await request(path, {
        jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
      });
      assert.equal(result.isError, true);
      assert.deepEqual(result.structuredContent, rejected);
    }
    return rejected.failure.message;
  }
  return { request, rejectEverywhere };
}

test('两种 MCP 的工具发现都说明来源时区、相对日期、改期和旧记录核对', async t => {
  const { request } = await startSite(t);
  for (const path of paths) {
    const { result } = await request(path, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const find = (name: string) => result.tools.find((tool: { name: string }) => tool.name === name);
    const record = find('record_progress');
    const reschedule = find('reschedule_step');
    for (const tool of [record, reschedule]) {
      for (const rule of ['不可信', 'Asia/Shanghai', 'UTC', '原件发送时间', '用户明确授权', '暂停直写', '夏令时', '纯日期']) {
        assert.ok(tool.description.includes(rule), rule);
      }
    }
    const { previous, when } = reschedule.inputSchema.properties;
    assert.match(record.description, /省略 step\.timeZone 的人工预填/);
    assert.match(previous.description, /通知.*原安排/);
    assert.match(when.description, /新安排/);
    const steps = record.inputSchema.properties.step.oneOf;
    for (const field of ['scheduledAt', 'deadline', 'replyDeadline']) {
      const schema = steps.find((entry: { properties: object }) => field in entry.properties).properties[field];
      assert.deepEqual(schema.oneOf, when.oneOf);
      assert.deepEqual(schema.oneOf[0].required, ['precision', 'date']);
      assert.ok(schema.oneOf[1].required.includes('timeZone'));
      assert.match(schema.oneOf[1].properties.timeZone.description, /America\/Los_Angeles/);
    }
    assert.match(find('get_schedule').description, /来源.*跨日.*显示时区.*旧记录/);
  }
});

test('虚构原件跨日后再计算明天，执行剧本中的北京时间请求并读回', async t => {
  const { request } = await startSite(t);
  const command = examples.find(example => example.kind === 'record_progress');
  const sentAt = guide.match(/原件发送时间为 `([^`]+)`/)?.[1];
  assert.ok(sentAt);
  const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: shanghai }).format(new Date(sentAt));
  assert.equal(localDay, '2027-02-01');
  const deadline = { precision: 'datetime', date: '2027-02-02', time: '09:30', timeZone: shanghai };
  assert.deepEqual(command.step.deadline, deadline);
  const result = await request('/api/agent/commands', command);
  assert.equal(result.status, 'confirmed');
  const { job } = await request('/api/agent/jobs/' + command.newJobId);
  assert.deepEqual(job.flow[0].deadline, deadline);
  const { schedule } = await request('/api/agent/schedule?fromDate=2027-02-02&toDate=2027-02-02');
  assert.deepEqual(schedule.map((item: { when: unknown }) => item.when), [deadline]);

  // 改期原件明示 UTC 时允许新旧来源区不同，不能自动重贴原标签。
  const when = { precision: 'datetime', date: '2027-02-03', time: '01:30', timeZone: 'UTC' };
  const { result: moved } = await request('/api/agent/mcp', {
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
      name: 'reschedule_step',
      arguments: { jobId: job.id, expectedVersion: job.version, nodeId: command.nodeId, previous: deadline, when },
    },
  });
  assert.equal(moved.isError, false);
  const read = await request('/api/agent/jobs/' + command.newJobId);
  assert.deepEqual(read.job.flow[0].deadline, when);
  assert.equal(read.job.version, job.version + 1);
});

test('剧本预填保留洛杉矶原时间，上海显示跨日，未授权的未知时区不补 UTC', () => {
  const links = examples.filter(example => example.mode);
  assert.ok(links.some(link => link.mode === 'create-job'));
  for (const payload of links) {
    const hash = '#prefill=' + encodePrefill(payload);
    assert.deepEqual(parsePrefillHash(hash), payload);
  }
  const known = links.find(link => link.step?.timeZone).step;
  assert.deepEqual(known, { kind: 'interview', date: '2027-01-08', time: '15:00', timeZone: la });
  const { date, time, timeZone } = known;
  const display = projectDeadline({ precision: 'datetime', date, time, timeZone }, shanghai);
  assert.equal(display?.date, '2027-01-09');
  assert.equal(display?.time, '07:00');
  const unknown = links.find(link => link.step?.time && !link.step.timeZone).step;
  assert.deepEqual(unknown, { kind: 'interview', date: '2027-01-12', time: '10:00' });
});

test('HTTP 和两种 MCP 拒绝夏令时空缺及重复小时，建档、追加和改期均零写入', async t => {
  const { request, rejectEverywhere } = await startSite(t);
  const jobId = 'existing';
  const previous = { precision: 'date', date: gap.date };
  const created = await request('/api/agent/commands', {
    kind: 'record_progress', newJobId: jobId, createIfMissing: true, company: '测试一', position: '开发',
    nodeId: 'existing-node', step: { kind: 'interview', scheduledAt: previous },
  });
  assert.deepEqual(created.job.flow[0].scheduledAt, previous);
  const before = await request('/api/agent/jobs');
  const target = { jobId, expectedVersion: 1 };
  for (const when of [gap, fold]) {
    const message = await rejectEverywhere({
      kind: 'record_progress', createIfMissing: true, newJobId: 'blocked', nodeId: 'first',
      company: '测试二', position: '产品', step: { kind: 'interview', scheduledAt: when },
    });
    assert.match(message, /不存在或对应多个时间点/);
    for (const step of [{ kind: 'assessment', deadline: when }, { kind: 'offer', replyDeadline: when }]) {
      await rejectEverywhere({ kind: 'record_progress', ...target, nodeId: 'next', step });
    }
    await rejectEverywhere({ kind: 'reschedule_step', ...target, nodeId: 'existing-node', previous, when });
    await request('/api/agent/commands', {
      kind: 'update-step', ...target, nodeId: 'existing-node', previous,
      payload: { targetKind: 'interview', patch: { scheduledAt: when } },
    }, 400);
    assert.deepEqual(await request('/api/agent/jobs'), before);
  }
  const missingZone = { precision: 'datetime', date: '2027-01-12', time: '10:00' };
  await rejectEverywhere({ kind: 'reschedule_step', ...target, nodeId: 'existing-node', previous, when: missingZone });
  assert.deepEqual(await request('/api/agent/jobs'), before);
  const valid = { ...gap, time: '03:30' };
  const moved = await request('/api/agent/commands', {
    kind: 'reschedule_step', ...target, nodeId: 'existing-node', previous, when: valid,
  });
  assert.equal(moved.job.version, 2);
  assert.deepEqual(moved.job.flow[0].scheduledAt, valid);
});

test('v1 旧记录原样读回，改期按旧值核对，不对 previous 施加新时间限制', async t => {
  const { request } = await startSite(t);
  const old: Job = {
    id: 'legacy', version: 4, profile: { company: '测试三', position: '设计' }, starred: false, outcome: null,
    flow: [
      { id: 'old-fold', kind: 'interview', round: '二面', status: 'pending', scheduledAt: fold },
      { id: 'old-no-zone', kind: 'assessment', completed: false,
        deadline: { precision: 'datetime', date: '2027-01-12', time: '10:00' } },
    ],
  };
  await request('/api/board/backup/import', encodeBackup([old], defaultBoardPreferences()));
  assert.deepEqual((await request('/api/agent/jobs/legacy')).job, old);
  const when = { ...fold, time: '02:30' };
  const args = { kind: 'reschedule_step', jobId: old.id, expectedVersion: 4, nodeId: 'old-fold', when };
  const mismatched = await request('/api/agent/commands', { ...args, previous: gap }, 409);
  assert.equal(mismatched.reason, 'previousMismatch');
  const fixed = await request('/api/agent/commands', { ...args, previous: fold });
  assert.equal(fixed.job.version, 5);
  assert.deepEqual(fixed.job.flow[0].scheduledAt, when);
  assert.deepEqual(fixed.job.flow[1], old.flow[1]);
});
