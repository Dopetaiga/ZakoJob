import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createBoardInstance, createClient } from './helpers.ts';
import { handleBoardRequest } from '../../worker/routes.ts';
import type { InvitationPolicy } from '../../src/data/contract.ts';

const token = 'synthetic-default';
const bearer = { Authorization: 'Bearer ' + token };
const ownerId = 'invitation-owner';
const owner = { 'oai-authenticated-user-id': ownerId };
const policyPath = '/api/board/invitation-policy';
const confirmationPath = '/api/board/invitation-confirmations';
const commandPath = '/api/agent/commands';
const statusPath = '/api/agent/invitation-status';
const target = { jobId: 'demo', nodeId: 'demo-first' };
const firstTime = { precision: 'date', date: '2027-01-03' } as const;
const secondTime = { precision: 'date', date: '2027-01-05' } as const;
const first = {
  kind: 'record_progress', newJobId: target.jobId, createIfMissing: true, company: '虚构实验室', position: '研发',
  nodeId: target.nodeId, step: { kind: 'interview', scheduledAt: firstTime },
};
const change = { kind: 'reschedule_step', ...target, expectedVersion: 1, previous: firstTime, when: secondTime };
const fields = { entryUrl: 'https://meet.example.test/room?key=fictional-secret', platform: '演示平台' };
const message = { subject: '虚构来信', sender: 'demo@example.test', sentAt: '2027-01-01T09:00:00+08:00',
  complete: true, text: '虚构正文\n入会地址 ' + fields.entryUrl };
const saved = { fields: 'saved', message: 'saved' };
const unknown = { status: 'confirmed', fields: 'unknown', message: 'unknown' };
const transports = ['http', '/api/agent/mcp', '/mcp'] as const;
type Transport = typeof transports[number];
type HeadersMap = Record<string, string>;

function verifyPrivacy(body: unknown, credential?: string) {
  const text = JSON.stringify(body);
  assert.doesNotMatch(text, /fictional-secret|meet\.example|虚构来信|演示平台|虚构正文|demo@example|scopeHash|credentialHash|bindingId|fingerprint|eventId/);
  if (credential) assert.equal(text.includes(credential), false);
}

async function start(t: test.TestContext, name: string) {
  const site = await createBoardInstance({ name, ownerId, agentToken: token, nativeMcpEnabled: true });
  t.after(site.close);
  const store = await createClient(site, ownerId);
  const db = await site.mf.getD1Database('DB') as unknown as D1Database;
  async function request(path: string, headers: HeadersMap, body?: unknown, method = body ? 'POST' : 'GET') {
    const response = await fetch(site.baseUrl + path, {
      method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response;
  }
  async function bind(expectedVersion = 0) {
    const result = await store.saveInvitationPolicy!({ action: 'bind', expectedVersion });
    assert.equal(result.status, 'confirmed');
    assert.ok(result.credential);
    assert.deepEqual(result.policy, { version: expectedVersion + 1, available: true, bound: true,
      mode: 'suggest', allowFields: false, allowMessage: false });
    return result.credential;
  }
  async function update(expectedVersion: number, mode: InvitationPolicy['mode'], allowFields = true, allowMessage = true) {
    const result = await store.saveInvitationPolicy!({ action: 'update', expectedVersion, mode, allowFields, allowMessage });
    assert.equal(result.status, 'confirmed');
    assert.equal(result.credential, undefined);
    return result.policy.version;
  }
  async function call(transport: Transport, command: Record<string, unknown>, credential?: string, extra: HeadersMap = {}) {
    const { kind, ...args } = command;
    const auth: HeadersMap = transport === '/mcp' ? owner : bearer;
    const headers = { ...auth, ...(credential && { 'X-ZakoJob-Connection': credential }), ...extra };
    const http = transport === 'http';
    const status = kind === 'get_invitation_status';
    const response = await request(http ? (status ? statusPath : commandPath) : transport, headers,
      http ? (status ? args : command) : { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: kind, arguments: args } });
    const data = await response.json();
    verifyPrivacy(data, credential);
    if (http) {
      assert.equal(response.ok, ['confirmed', 'alreadyRecorded'].includes(data.status));
      return data;
    }
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(data.result.content[0].text), data.result.structuredContent);
    assert.equal(data.result.isError, !['confirmed', 'alreadyRecorded'].includes(data.result.structuredContent.status));
    return data.result.structuredContent;
  }
  async function approve(command: unknown, policyVersion: number) {
    const response = await request(confirmationPath, { ...owner, Origin: site.baseUrl }, { policyVersion, command });
    assert.equal(response.status, 200);
    const { confirmation, expiresAt } = await response.json();
    assert.match(confirmation, /^[0-9a-f]{64}$/);
    assert.ok(expiresAt > Date.now() && expiresAt <= Date.now() + 5 * 60_000);
    return { 'X-ZakoJob-Confirmation': confirmation };
  }
  return { site, store, db, request, bind, update, call, approve };
}

test('站主按场次补录、更正与删除，列表和普通接口不含私有字段，所有读取禁止缓存', async t => {
  const { store, request, call } = await start(t, 'inv-owner');
  assert.equal((await call('http', first)).status, 'confirmed');
  assert.deepEqual(await store.getInvitationPolicy!(), { ok: true, value: {
    available: true, bound: false, version: 0, allowFields: false, allowMessage: false, mode: 'suggest',
  } });
  const save = { kind: 'save-invitation', ...target, expectedVersion: 1,
    invitation: { eventId: 'manual', fields, message } } as const;
  for (const [path, body] of [
    [policyPath, undefined], ['/api/board/invitations', undefined], ['/api/board/invitations/detail', target],
    ['/api/board/invitations', save], [confirmationPath, { command: first, policyVersion: 1 }],
  ] as const) {
    const denied: HeadersMap[] = [{}, bearer, { 'oai-authenticated-user-id': 'other' }, { ...bearer, ...owner }];
    for (const auth of denied) {
      const response = await request(path, auth, body);
      assert.ok([401, 403].includes(response.status));
      verifyPrivacy(await response.json());
    }
  }
  assert.equal((await request('/api/board/invitations', { ...owner, Origin: 'https://other.example' }, save)).status, 403);
  assert.equal((await store.submitInvitation!(save)).status, 'confirmed');
  assert.deepEqual(await store.listInvitationStates!(), { ok: true, value: [{ ...target, entryStatus: 'active' }] });
  assert.deepEqual(await store.getInvitation!('other', target.nodeId), { ok: true, value: null });
  const detail = await store.getInvitation!(target.jobId, target.nodeId);
  assert.ok(detail.ok && detail.value);
  assert.equal(detail.value.messages[0].text, message.text);
  assert.deepEqual(detail.value.fields, fields);
  for (const path of ['/api/board/backup', '/api/board/jobs', '/api/board/preferences', '/api/board/invitations']) {
    verifyPrivacy(await (await request(path, owner)).json());
  }
  for (const path of ['/api/agent/jobs', '/api/agent/jobs/demo', '/api/agent/schedule']) {
    verifyPrivacy(await (await request(path, bearer)).json());
  }
  const correction = { ...save, expectedVersion: 2, invitation: { eventId: 'correct', fields: { platform: '新平台' } } };
  assert.equal((await store.submitInvitation!(correction)).status, 'confirmed');
  assert.equal((await store.submitInvitation!({ kind: 'delete-message', ...target, eventId: 'manual', expectedVersion: 3 })).status, 'confirmed');
  const corrected = await store.getInvitation!('demo', target.nodeId);
  assert.ok(corrected.ok && corrected.value);
  assert.equal(corrected.value.fields.platform, '新平台');
  assert.equal(corrected.value.messages.length, 0);
  assert.equal((await store.submitInvitation!({ kind: 'clear-invitation', ...target, expectedVersion: 4 })).status, 'confirmed');
  assert.deepEqual(await store.listInvitationStates!(), { ok: true, value: [] });
  const job = await store.getJob('demo');
  assert.ok(job.ok && job.value?.version === 5 && job.value.flow.length === 1);
});

for (const transport of transports) test(transport + ' 只接受专属授权，逐项核实来信与改期回执，删除和撤回后不复生', async t => {
  const { store, call, bind, update } = await start(t, 'inv-' + transport.replaceAll('/', '-'));
  const credential = await bind();
  const submit = (command: Record<string, unknown>, headers?: HeadersMap) => call(transport, command, credential, headers);
  const query = { kind: 'get_invitation_status' };
  assert.equal((await submit(first)).status, 'rejected');
  assert.equal((await call(transport, first)).status, 'rejected');
  const policyVersion = await update(1, 'direct');
  const invitation = { policyVersion, eventId: 'private-original', fields, message };
  const command = { ...first, invitation };
  const event = { ...query, eventId: invitation.eventId };
  assert.deepEqual(await submit(query), { status: 'confirmed', bound: true, mode: 'direct',
    allowFields: true, allowMessage: true, policyVersion });
  assert.deepEqual(await submit(event), unknown);
  for (const bad of [undefined, 'other-connection']) {
    assert.equal((await call(transport, command, bad)).status, 'rejected');
    assert.deepEqual(await call(transport, event, bad), unknown);
  }
  for (const bad of [
    { ...command, confirmed: true }, { ...command, commands: [command] },
    { ...command, step: { kind: 'offer' } }, { ...command, invitation: { ...invitation, bindingId: 'self' } },
    { ...command, invitation: { ...invitation, eventId: first.nodeId } },
    { ...command, invitation: { ...invitation, eventId: first.newJobId } },
    { ...first, postingUrl: 'https://opaque.example.test/s/1',
      invitation: { ...invitation, fields: { entryUrl: 'https://opaque.example.test/s/1' }, message: undefined } },
    { ...command, invitation: { ...invitation, message: { ...message, complete: false } } },
    { ...command, step: { kind: 'interview', passedBy: { nodeId: 'self' } } },
    { ...query, eventId: [invitation.eventId] },
  ]) assert.equal((await submit(bad)).status, 'rejected');
  assert.deepEqual(await store.listJobs(), { ok: true, value: [] });
  const created = await submit(command);
  assert.equal(created.status, 'confirmed');
  assert.deepEqual(created.receipt, saved);
  assert.deepEqual(await submit(event), { status: 'confirmed', ...saved });
  assert.equal((await submit(command)).status, 'alreadyRecorded');
  const anotherId = { ...invitation, eventId: 'another' };
  for (const other of [{ ...command, invitation: anotherId }, { ...command, nodeId: 'new', invitation: anotherId, expectedVersion: 1 },
    { ...command, invitation: { ...invitation, fields: { ...fields, platform: '新入口' } } },
    { ...change, when: firstTime, invitation: anotherId }]) {
    assert.equal((await submit(other)).status, 'needsConfirmation');
  }

  const move = { ...change, invitation: { ...invitation, eventId: 'move', message: { ...message, subject: '改期' } } };
  await assert.rejects(() => submit(move, { 'x-zk-test-fault-drop-response': '1' }));
  const movedEvent = { ...query, eventId: 'move' };
  assert.deepEqual(await submit(movedEvent), { status: 'confirmed', ...saved });
  const replay = await submit(move);
  assert.equal(replay.status, 'alreadyRecorded');
  assert.equal(replay.job.version, 2);
  assert.equal(replay.job.flow.length, 1);
  assert.deepEqual(replay.job.flow[0].scheduledAt, secondTime);
  assert.equal((await submit({ ...move, previous: null })).status, 'needsConfirmation');
  const detail = await store.getInvitation!('demo', target.nodeId);
  assert.ok(detail.ok && detail.value?.messages.length === 2);
  assert.equal((await store.submitInvitation!({ kind: 'delete-message', ...target, expectedVersion: 2, eventId: 'move' })).status, 'confirmed');
  assert.deepEqual(await submit(movedEvent), { status: 'confirmed', fields: 'saved', message: 'deleted' });
  assert.equal((await submit(move)).status, 'needsConfirmation');
  assert.equal((await store.submitInvitation!({ kind: 'clear-invitation', ...target, expectedVersion: 3 })).status, 'confirmed');
  assert.deepEqual(await submit(event), { status: 'confirmed', fields: 'deleted', message: 'deleted' });
  assert.equal((await submit(command)).status, 'needsConfirmation');
  assert.equal((await store.submitJobCommand({ kind: 'remove-latest-step', jobId: target.jobId, expectedVersion: 4,
    expectedLastNodeId: target.nodeId })).status, 'confirmed');
  for (const attempt of [command, first, { ...first, expectedVersion: 5, jobId: target.jobId }]) {
    assert.equal((await submit(attempt)).status, 'needsConfirmation');
  }
  const job = await store.getJob('demo');
  assert.ok(job.ok && job.value?.version === 5 && job.value.flow.length === 0);
  assert.equal((await store.saveInvitationPolicy!({ action: 'unbind', expectedVersion: 2 })).status, 'confirmed');
  const replacement = await bind(3);
  assert.notEqual(credential, replacement);
  assert.deepEqual(await call(transport, event, replacement), unknown);
  assert.deepEqual(await submit(event), unknown);
});

test('两项授权互相独立，越权时整次拒绝，普通进展仍可提交并停用旧入口', async t => {
  const { store, call, bind, update } = await start(t, 'inv-scope');
  const credential = await bind();
  const submit = (command: Record<string, unknown>) => call('http', command, credential);
  const policyVersion = await update(1, 'direct', true, false);
  const invitation = { policyVersion, eventId: 'new', fields };
  assert.equal((await submit({ ...first, invitation: { ...invitation, message } })).status, 'rejected');
  assert.deepEqual(await store.listJobs(), { ok: true, value: [] });
  const created = await submit({ ...first, invitation });
  assert.deepEqual(created.receipt, { fields: 'saved', message: 'notSubmitted' });
  const original = await store.getInvitation!('demo', target.nodeId);
  assert.ok(original.ok && original.value?.messages.length === 0);
  const nextVersion = await update(policyVersion, 'direct', false, true);
  const letter = { policyVersion: nextVersion, eventId: 'move-only', message };
  for (const disallowed of [{ ...letter, fields }, { ...letter, keepEntry: true }, { ...letter, policyVersion }]) {
    assert.equal((await submit({ ...change, invitation: disallowed })).status, 'rejected');
  }
  assert.deepEqual(await store.getInvitation!('demo', target.nodeId), original);
  const moved = await submit({ ...change, invitation: letter });
  assert.deepEqual(moved.receipt, { fields: 'notSubmitted', message: 'saved' });
  const detail = await store.getInvitation!('demo', target.nodeId);
  assert.ok(detail.ok && detail.value?.messages.length === 1);
  assert.equal(detail.value.entryStatus, 'review');
  await update(nextVersion, 'direct', false, false);
  assert.equal((await submit({ ...change, invitation: letter })).status, 'rejected');
  const again = { ...change, previous: secondTime, when: firstTime, expectedVersion: 2 };
  assert.equal((await call('http', again)).status, 'confirmed');
  assert.equal((await submit({ ...first, invitation })).status, 'rejected');
  assert.deepEqual(await store.getInvitation!('demo', target.nodeId), detail);
});

test('手改冲突不能部分改期，明确沿用有效入口可同时保存新信', async t => {
  const { store, call, bind, update } = await start(t, 'inv-keep');
  const credential = await bind();
  const policyVersion = await update(1, 'direct');
  assert.equal((await call('http', first)).status, 'confirmed');
  assert.equal((await store.submitInvitation!({
    ...target, kind: 'save-invitation', expectedVersion: 1, invitation: { eventId: 'manual', fields },
  })).status, 'confirmed');
  const invitation = { eventId: 'change', policyVersion, message };
  const conflict = { ...change, expectedVersion: 2, invitation: { ...invitation, fields: { platform: '其他平台' } } };
  assert.equal((await call('http', conflict, credential)).reason, 'invitationConflict');
  assert.deepEqual(await call('http', { kind: 'get_invitation_status', eventId: 'change' }, credential), unknown);
  const moved = await call('http', { ...change, expectedVersion: 2, invitation: { ...invitation, keepEntry: true } }, credential);
  assert.equal(moved.job.version, 3);
  const detail = await store.getInvitation!(target.jobId, target.nodeId);
  assert.ok(detail.ok && detail.value?.messages.length === 1);
  assert.equal(detail.value.entryStatus, 'active');
  assert.deepEqual(detail.value.fields, fields);
});

test('跨实例回执查询保持只读，解除绑定与读回交错时不向旧身份返回事件状态', async t => {
  const { db, store, site, call, bind, update } = await start(t, 'inv-status-race');
  const credential = await bind();
  const policyVersion = await update(1, 'direct');
  const invitation = { eventId: 'owned-event', fields, policyVersion };
  assert.equal((await call('http', { ...first, invitation }, credential)).status, 'confirmed');
  const request = (origin: string) => new Request(origin + statusPath, {
    method: 'POST', headers: { ...bearer, 'X-ZakoJob-Connection': credential },
    body: JSON.stringify({ eventId: invitation.eventId }),
  });
  const options = { ownerUserId: ownerId, agentApiToken: token };
  const other = await handleBoardRequest(request('https://other.example.test'), db, options);
  assert.ok(other.handled);
  assert.deepEqual(await other.response.json(), unknown);
  const policy = await store.getInvitationPolicy!();
  assert.ok(policy.ok && policy.value.bound && policy.value.version === policyVersion);
  const observed: D1Database = {
    ...db,
    prepare(sql) {
      const statement = db.prepare(sql);
      if (!sql.includes('FROM invitation_events')) return statement;
      return {
        ...statement,
        bind(...values) {
          const bound = statement.bind(...values);
          return {
            ...bound,
            async first<T>() {
              const event = await bound.first<T>();
              const result = await store.saveInvitationPolicy!({ action: 'unbind', expectedVersion: policyVersion });
              assert.equal(result.status, 'confirmed');
              return event;
            },
          };
        },
      };
    },
  };
  const response = await handleBoardRequest(request(site.baseUrl), observed, options);
  assert.ok(response.handled);
  assert.deepEqual(await response.response.json(), unknown);
  const after = await store.getInvitationPolicy!();
  assert.ok(after.ok && !after.value.bound);
});

test('只接受站主同源签发的确认，绑定版本、岗位、场次、业务内容与原文，过期、已用或换绑后失效', async t => {
  const { db, site, request, store, call, bind, update, approve } = await start(t, 'inv-confirm');
  const credential = await bind();
  const policyVersion = await update(1, 'confirm');
  const invitation = { policyVersion, eventId: 'once', fields, message };
  const command = { ...first, invitation };
  const issue = { policyVersion, command };
  for (const auth of [owner, { ...owner, Origin: 'https://other.example' }, { ...bearer, Origin: site.baseUrl }]) {
    assert.ok([401, 403].includes((await request(confirmationPath, auth, issue)).status));
  }
  const sameOrigin = { ...owner, Origin: site.baseUrl };
  for (const bad of [{ ...issue, policyVersion: 1 }, { ...issue, confirmed: true }, { ...issue, command: [command] },
    { ...issue, command: { ...command, expectedVersion: 1 } }]) {
    const response = await request(confirmationPath, sameOrigin, bad);
    assert.ok(!response.ok);
    verifyPrivacy(await response.json());
  }
  const expired = await approve(command, policyVersion);
  await db.prepare('UPDATE invitation_confirmations SET expires_at = 1').run();
  const proof = await approve(command, policyVersion);
  assert.deepEqual(await store.listJobs(), { ok: true, value: [] });
  for (const transport of transports) {
    const submit = (data: Record<string, unknown>, headers?: HeadersMap) => call(transport, data, credential, headers);
    for (const bad of [{}, expired, { 'X-ZakoJob-Confirmation': '0'.repeat(64) }]) {
      assert.equal((await submit(command, bad)).status, 'rejected');
    }
    for (const patch of [{ newJobId: 'another' }, { nodeId: 'another' }, { expectedVersion: 2 },
      { step: { ...first.step, sameRound: true } }, { invitation: { ...invitation, message: { ...message, text: '更换内容' } } },
      { invitation: { ...invitation, fields: { location: '改动' } } }, { confirmed: true }]) {
      assert.equal((await submit({ ...command, ...patch }, proof)).status, 'rejected');
    }
    assert.equal((await call(transport, command, undefined, proof)).status, 'rejected');
    assert.equal((await call(transport, first)).status, 'rejected');
  }
  assert.deepEqual(await store.listJobs(), { ok: true, value: [] });
  const result = await call('/mcp', command, credential, proof);
  assert.equal(result.status, 'confirmed');
  assert.deepEqual(result.receipt, saved);
  assert.equal((await call('http', command, credential, proof)).status, 'rejected');
  const plain = await approve(change, policyVersion);
  assert.equal((await call('/api/agent/mcp', change, credential, plain)).status, 'confirmed');
  assert.equal((await call('/api/agent/mcp', change, credential, plain)).status, 'rejected');
  const next = { ...change, expectedVersion: 2, previous: secondTime, when: firstTime };
  const unused = await approve(next, policyVersion);
  const version = await update(policyVersion, 'confirm', false, false);
  assert.equal((await call('http', next, credential, unused)).status, 'rejected');
  const unusedAgain = await approve(next, version);
  assert.equal((await store.saveInvitationPolicy!({ action: 'unbind', expectedVersion: version })).status, 'confirmed');
  const replacement = await bind(version + 1);
  await update(version + 2, 'confirm');
  assert.equal((await call('http', next, replacement, unusedAgain)).status, 'rejected');
  assert.equal(await db.prepare('SELECT count(*) AS n FROM invitation_confirmations').first('n'), 0);
  const current = await store.getJob('demo');
  assert.ok(current.ok && current.value?.version === 2);
});

test('授权更新按版本串行，实例、站主或 Bearer 变更撤销绑定及旧凭据', async t => {
  const { site, db, store, call, bind, update } = await start(t, 'inv-rotate');
  const initial = await bind();
  const both = await Promise.all([true, false].map(allowFields => store.saveInvitationPolicy!({
    action: 'update', expectedVersion: 1, allowFields, allowMessage: true, mode: 'direct',
  })));
  assert.deepEqual(both.map(row => row.status).sort(), ['confirmed', 'rejected']);
  assert.equal((await call('http', { kind: 'get_invitation_status' }, initial)).policyVersion, 2);
  let version = 2;
  for (const config of [
    { origin: site.baseUrl, ownerUserId: ownerId, agentApiToken: 'rotated-token' },
    { origin: site.baseUrl, ownerUserId: 'new-owner', agentApiToken: token },
    { origin: 'https://second.example.test', ownerUserId: ownerId, agentApiToken: token },
  ]) {
    const current = await handleBoardRequest(new Request(config.origin + policyPath, {
      headers: { 'oai-authenticated-user-id': config.ownerUserId },
    }), db, config);
    assert.ok(current.handled);
    const { policy } = await current.response.json();
    assert.deepEqual(policy, { available: true, bound: false, mode: 'suggest',
      allowFields: false, allowMessage: false, version: ++version });
    assert.deepEqual(await store.getInvitationPolicy!(), { ok: true, value: policy });
    await bind(version++);
    version = await update(version, 'direct');
    const command = { ...first, invitation: { eventId: 'rotate', policyVersion: version, fields } };
    assert.equal((await call('http', command, initial)).status, 'rejected');
  }
  assert.deepEqual(await store.listJobs(), { ok: true, value: [] });
  await db.prepare('INSERT INTO invitation_write_pause (id) VALUES (1)').run();
  const suspended = await store.getInvitationPolicy!();
  assert.ok(suspended.ok && !suspended.value.available);
});

test('链接、JD、轮次和确认标记不能夹带邀请或凭据', async t => {
  const { call, store } = await start(t, 'inv-privacy');
  for (const transport of transports) {
    for (const command of [
      { ...first, postingUrl: fields.entryUrl },
      { ...first, step: { ...first.step, round: message.text } },
      { kind: 'create_job', jobId: 'test', input: { company: '示例', position: '研发', jobDescription: 'Subject: 虚构来信' } },
      { kind: 'create_job', jobId: 'test', input: { company: '示例', position: '研发', jobDescription: fields.entryUrl } },
      { ...first, credential: 'fictional-secret' }, { ...first, confirmation: 'fictional-secret' },
    ]) assert.equal((await call(transport, command)).status, 'rejected');
  }
  assert.deepEqual(await store.listJobs(), { ok: true, value: [] });
});

test('逐条执行同步剧本的第二块隔离空板示例，核对晋级、加试和重复投递', async t => {
  const { store, request, bind, update } = await start(t, 'inv-doc');
  const credential = await bind();
  await update(1, 'direct');
  const guide = readFileSync(new URL('../../docs/agent-mail-sync.md', import.meta.url), 'utf8').replaceAll('\r', '');
  const blocks = [...guide.matchAll(/```http\n([\s\S]*?)\n```/g)];
  assert.equal(blocks.length, 2);
  const responses = [];
  for (const example of blocks[1][1].split('\n\n')) {
    const [line, json] = example.split('\n');
    const [method, path] = line.split(' ');
    const response = await request(path, { ...bearer, 'X-ZakoJob-Connection': credential },
      json ? JSON.parse(json) : undefined, method);
    assert.equal(response.status, 200);
    const result = await response.json();
    verifyPrivacy(result, credential);
    assert.doesNotMatch(JSON.stringify(result), /虚构邀请|sample-mail-1|hr@example/);
    responses.push(result);
  }
  const [scope, initial, receipt, next, extra, replay, current] = responses;
  assert.equal(scope.policyVersion, 2);
  assert.deepEqual(initial.receipt, saved);
  assert.deepEqual(receipt, { status: 'confirmed', ...saved });
  assert.deepEqual(next.job.flow[0].passedBy, { nodeId: 'next', previousStatus: 'pending' });
  assert.equal(next.job.flow[1].round, '二面');
  assert.deepEqual(extra.job.flow.slice(0, 2), next.job.flow);
  assert.equal(extra.job.flow[2].sameRound, true);
  assert.equal(replay.status, 'alreadyRecorded');
  assert.equal(current.job.version, 3);
  assert.deepEqual(current.job, extra.job);
  assert.deepEqual(current.job.flow.map((node: { status: string }) => node.status), ['done', 'pending', 'pending']);
  const detail = await store.getInvitation!('sample', 'first');
  assert.ok(detail.ok && detail.value?.messages.length === 1);
});
