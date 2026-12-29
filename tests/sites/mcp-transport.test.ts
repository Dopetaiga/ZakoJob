import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../../worker/index.ts';
import { handleMcpRequest } from '../../worker/mcp.ts';

const version = '2026-07-28';
const meta = {
  'io.modelcontextprotocol/protocolVersion': version,
  'io.modelcontextprotocol/clientCapabilities': {},
};
const rpc = { jsonrpc: '2.0', id: 0 };
const call = { ...rpc, method: 'tools/call', params: { name: 'get_job', arguments: { jobId: 'demo' } } };
const modernCall = { ...call, params: { ...call.params, _meta: meta } };
const modernHeaders = { 'MCP-Protocol-Version': version, 'Mcp-Method': 'tools/call', 'Mcp-Name': 'get_job' };

function send(body: unknown, headers: Record<string, string> = {}, method = 'POST',
  run: Parameters<typeof handleMcpRequest>[1] = async () => { throw new Error('不应调用服务'); }) {
  return handleMcpRequest(new Request('https://board.example/mcp', {
    method,
    headers: { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json, text/event-stream', ...headers },
    body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  }), run);
}

test('生产入口在读取请求体和数据库前拒绝未授权及跨源调用，不回退到静态资源', async () => {
  const owner = { 'oai-authenticated-user-id': 'owner' };
  const bearer = { Authorization: 'Bearer test-token' };
  const cross = { Origin: 'https://other.example' };
  let reads = 0;
  for (const [path, enabled, credentials, status] of [
    ['/mcp', 'false', owner, 503],
    ['/mcp', 'true', bearer, 401],
    ['/mcp', 'true', { ...owner, ...cross }, 403],
    ['/api/agent/mcp', 'true', owner, 401],
    ['/api/agent/mcp', 'true', { ...bearer, ...cross }, 403],
  ] as const) {
    const request = new Request('https://board.example' + path, {
      method: 'POST', headers: { ...credentials, 'Content-Type': 'application/json' }, body: JSON.stringify(call),
    });
    const response = await worker.fetch(request, {
      OWNER_USER_ID: 'owner', AGENT_API_TOKEN: 'test-token', SITES_MCP_ENABLED: enabled,
      get DB(): D1Database { reads++; throw new Error('不应读取 D1'); },
      ASSETS: { fetch: async () => { throw new Error('不应访问静态资源'); } },
    });
    assert.equal(response.status, status);
    assert.equal(request.bodyUsed, false);
  }
  assert.equal(reads, 0);
});

test('无状态发现和旧版握手均可列出八项工具，无须厂商名或会话标识', async () => {
  const discovery = await send({ ...rpc, method: 'server/discover', params: { _meta: meta } },
    { 'MCP-Protocol-Version': version, 'Mcp-Method': 'server/discover' });
  assert.equal(discovery.status, 200);
  const { result, id } = await discovery.json();
  assert.equal(id, 0);
  assert.equal(result.resultType, 'complete');
  assert.deepEqual(result.supportedVersions, [version]);
  assert.deepEqual(result.capabilities, { tools: {} });
  assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, 'ZakoJob');

  for (const protocolVersion of ['2025-03-26', '2025-06-18', '2025-11-25', 'unknown']) {
    const response = await send({ ...rpc, method: 'initialize',
      params: { protocolVersion, capabilities: {}, clientInfo: { name: 'demo', version: '1' } } });
    assert.equal(response.headers.has('Mcp-Session-Id'), false);
    const initialized = await response.json();
    assert.equal(initialized.result.protocolVersion, protocolVersion === 'unknown' ? '2025-11-25' : protocolVersion);
    assert.deepEqual(initialized.result.capabilities, result.capabilities);
  }
  const ack = await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(ack.status, 202);
  assert.equal(await ack.text(), '');
  assert.deepEqual((await (await send({ ...rpc, method: 'ping' })).json()).result, {});

  const list = await send({ ...rpc, method: 'tools/list' }, { 'MCP-Protocol-Version': '2025-11-25' });
  const { tools } = (await list.json()).result;
  assert.deepEqual(tools.map((tool: { name: string }) => tool.name),
    ['search_jobs', 'get_job', 'get_schedule', 'create_job', 'update_job', 'record_progress', 'reschedule_step',
      'get_invitation_status']);
  for (const [index, tool] of tools.entries()) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.annotations.readOnlyHint, index < 3 || index === 7);
    assert.equal('invitation' in tool.inputSchema.properties, index === 5 || index === 6);
  }
  assert.deepEqual(tools[5].inputSchema.required, ['nodeId', 'step']);
  assert.deepEqual(tools[6].inputSchema.required, ['jobId', 'expectedVersion', 'nodeId', 'previous', 'when']);
});

test('MCP 校验来源、单条 JSON-RPC、方法和工具名，通知和无 ID 写请求均不触发服务', async () => {
  const invalid: [unknown, number, number][] = [
    ['{', 400, -32700], [[call], 400, -32600], [{ ...call, id: null }, 400, -32600],
    [{ ...call, id: undefined, params: { name: 'create_job' } }, 400, -32600],
    [{ ...call, params: { name: 'get_job', arguments: [] } }, 400, -32602],
    [{ ...call, params: { name: 'remove-latest-step' } }, 400, -32602],
    [{ ...call, params: { name: 'constructor' } }, 400, -32602],
    [{ ...call, method: 'board/commands' }, 404, -32601],
  ];
  for (const [body, status, code] of invalid) {
    const response = await send(body);
    assert.equal(response.status, status);
    assert.equal((await response.json()).error.code, code);
  }
  for (const origin of ['', 'null', 'https://other.example']) {
    assert.equal((await send(call, { Origin: origin })).status, 403);
  }
  const get = await send(null, {}, 'GET');
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('Allow'), 'POST');
  assert.equal((await send(call, { 'Content-Type': 'text/plain' })).status, 415);
});

test('新版 Streamable HTTP 拒绝版本、方法、工具名错配及缺失元数据', async () => {
  for (const overrides of [
    { 'Mcp-Method': 'tools/list' }, { 'Mcp-Name': 'search_jobs' }, { 'Mcp-Name': '=?base64?!!?=' },
    { 'MCP-Protocol-Version': '2025-11-25' }, { 'Mcp-Name': '' }, { 'Mcp-Method': '' },
  ]) {
    const response = await send(modernCall, { ...modernHeaders, ...overrides });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, -32020);
  }
  const missing = await send(modernCall);
  assert.equal((await missing.json()).error.code, -32020);
  const noCapabilities = await send({ ...call, params: { ...call.params,
    _meta: { 'io.modelcontextprotocol/protocolVersion': version } } }, modernHeaders);
  assert.equal((await noCapabilities.json()).error.code, -32602);
  const unsupported = await send(call, { 'MCP-Protocol-Version': '2099-01-01' });
  assert.equal(unsupported.status, 400);
  const { error } = await unsupported.json();
  assert.equal(error.code, -32022);
  assert.ok(error.data.supported.includes(version));
});

test('只交给应用服务工具参数，原样保留业务结果，异常不泄露内部细节', async () => {
  for (const status of ['confirmed', 'alreadyRecorded', 'needsConfirmation', 'rejected']) {
    const body = { status, nodeId: 'node', candidates: [{ id: 'demo' }] };
    const response = await send({ ...modernCall, id: 'call-1' },
      { ...modernHeaders, 'Mcp-Name': '=?base64?Z2V0X2pvYg==?=', Origin: 'https://board.example' },
      'POST', async (name, args) => {
        assert.equal(name, 'get_job');
        assert.deepEqual(args, { jobId: 'demo' });
        return { status: status === 'needsConfirmation' ? 409 : 200, body };
      });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const { id, result } = await response.json();
    assert.equal(id, 'call-1');
    assert.equal(result.resultType, 'complete');
    assert.equal(result.isError, ['needsConfirmation', 'rejected'].includes(status));
    assert.deepEqual(result.structuredContent, body);
    assert.deepEqual(JSON.parse(result.content[0].text), body);
  }
  const failed = await send(call, {}, 'POST', async () => { throw new Error('private detail'); });
  assert.equal(failed.status, 500);
  const { error } = await failed.json();
  assert.equal(error.code, -32603);
  assert.doesNotMatch(error.message, /private detail/);
});
