import { agentTools } from './mcp-tools.ts';

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const serverInfo = { name: 'ZakoJob', version: '0.3' };
const capabilities = { tools: {} };
const headers = { 'Cache-Control': 'no-store' };

type RunTool = (name: string, args: unknown) => Promise<{ status: number; body: unknown }>;
type RpcId = number | string;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rpcError(id: RpcId | null, code: number, message: string, status = 400, data?: unknown) {
  return Response.json({ jsonrpc: '2.0', id, error: { code, message, data } }, { status, headers });
}

function decodeName(value: string | null) {
  if (!value?.startsWith('=?base64?') || !value.endsWith('?=')) return value;
  try {
    const bytes = Uint8Array.from(atob(value.slice(9, -2)), c => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** 新版 HTTP 每次都核对消息体和路由头。旧客户端由 initialize 协商，无服务端会话。 */
function checkProtocol(request: Request, id: RpcId, method: string, params: Record<string, unknown>) {
  const version = request.headers.get('MCP-Protocol-Version');
  const methodHeader = request.headers.get('Mcp-Method');
  const nameHeader = request.headers.get('Mcp-Name');
  const meta = params._meta;
  const bodyVersion = isObject(meta) ? meta['io.modelcontextprotocol/protocolVersion'] : undefined;
  const modern = version === MODERN || bodyVersion !== undefined || methodHeader !== null || nameHeader !== null;
  if ((modern && (!version || !methodHeader)) ||
      (bodyVersion !== undefined && version !== bodyVersion) ||
      (methodHeader !== null && methodHeader !== method) ||
      (modern && method === 'tools/call' && !nameHeader) ||
      (nameHeader !== null && (method !== 'tools/call' || decodeName(nameHeader) !== params.name))) {
    return rpcError(id, -32020, 'Header mismatch');
  }
  if (version !== null && version !== MODERN && !LEGACY.includes(version)) {
    return rpcError(id, -32022, 'Unsupported protocol version', 400, {
      requested: version, supported: [MODERN, ...LEGACY],
    });
  }
  if (modern && (bodyVersion !== MODERN || !isObject(meta) ||
      !isObject(meta['io.modelcontextprotocol/clientCapabilities']))) {
    return rpcError(id, -32602, 'Invalid request metadata');
  }
  return null;
}

async function callTool(id: RpcId, params: Record<string, unknown>, run: RunTool) {
  const { name, arguments: args = {} } = params;
  if (typeof name !== 'string' || !agentTools.some(tool => tool.name === name) || !isObject(args)) {
    return rpcError(id, -32602, 'Unknown tool or invalid arguments');
  }

  try {
    const { status, body } = await run(name, args);
    const isError = status >= 400 || !isObject(body) ||
      (body.status !== 'confirmed' && body.status !== 'alreadyRecorded');
    return {
      content: [{ type: 'text', text: JSON.stringify(body) }],
      structuredContent: body,
      isError,
    };
  } catch {
    // 回包失败时无法推断事务是否已提交。不能泄漏底层异常或建议换 ID 重发。
    return rpcError(id, -32603, '操作结果未确认，请先重读岗位核对。', 500);
  }
}

/** 身份由 Worker 入口验证。这里只接收已授权的单次调用，不转发网页命令。 */
export async function handleMcpRequest(request: Request, run: RunTool): Promise<Response> {
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== new URL(request.url).origin) {
    return new Response(null, { status: 403, headers });
  }
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST' } });
  }
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return new Response(null, { status: 415, headers });
  }
  let message: unknown;
  try {
    message = await request.json();
  } catch {
    return rpcError(null, -32700, 'Parse error');
  }
  if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' ||
      'result' in message || 'error' in message) {
    return rpcError(null, -32600, 'Invalid Request');
  }

  const { id, method, params = {} } = message;
  if (id === undefined && method.startsWith('notifications/')) {
    return new Response(null, { status: 202, headers });
  }
  if (typeof id !== 'string' && (typeof id !== 'number' || !Number.isSafeInteger(id))) {
    return rpcError(null, -32600, 'Invalid Request');
  }
  if (!isObject(params)) return rpcError(id, -32602, 'Invalid params');
  const error = checkProtocol(request, id, method, params);
  if (error) return error;

  const modern = request.headers.get('MCP-Protocol-Version') === MODERN || method === 'server/discover';
  function respond(result: object) {
    const metadata = modern ? { resultType: 'complete', _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo } } : {};
    return Response.json({ jsonrpc: '2.0', id, result: { ...metadata, ...result } }, { headers });
  }

  switch (method) {
    case 'server/discover':
      return respond({ supportedVersions: [MODERN], capabilities });
    case 'initialize': {
      const version = params.protocolVersion;
      if (typeof version !== 'string') return rpcError(id, -32602, 'Invalid protocolVersion');
      return respond({ protocolVersion: LEGACY.includes(version) ? version : LEGACY[0], capabilities, serverInfo });
    }
    case 'ping':
      return respond({});
    case 'tools/list':
      return respond({ tools: agentTools });
    case 'tools/call': {
      const result = await callTool(id, params, run);
      return result instanceof Response ? result : respond(result);
    }
    default:
      return rpcError(id, -32601, 'Method not found', 404);
  }
}
