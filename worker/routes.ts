/**
 * API 路由与站点所有者身份守卫。
 *
 * 浏览器数据路径核对 Sites 平台注入的可信身份头
 * `oai-authenticated-user-id`；Agent 数据路径使用独立的 Bearer Token，
 * 不接受请求方自报的用户 ID，也不受浏览器 Origin 限制。
 */

import { PreferenceValidationError, type BoardFaults } from './board.ts';
import {
  exportSnapshot,
  getJob,
  getPreferences,
  importBackup,
  listJobs,
  savePreferencesPatch,
  submitInvitation,
  submitJobCommand,
} from './board.ts';
import { runAgentCommand, runAgentTool } from './agent-service.ts';
import { AgentInputError, requireFields } from './agent-input.ts';
import { readConnection } from './invitation-credentials.ts';
import { changePolicy, issueConfirmation, ownerPolicy } from './invitation-policy.ts';
import { getInvitation, listInvitationStates } from './invitation-store.ts';
import type { BackupFile, InvitationCommand } from '../src/data/contract.ts';

const OWNER_HEADER = 'oai-authenticated-user-id';
const AGENT_PATH_PREFIX = '/api/agent/';
const AGENT_TOKEN_MAX_BYTES = 4096;

export interface BoardRequestOptions {
  /** 本实例所有者；未配置时拒绝全部数据路径。 */
  ownerUserId: string | undefined;
  /** 外部 Agent 直写接口的独立凭据；未配置时 Agent API 保持关闭。 */
  agentApiToken?: string;
  nativeMcpEnabled?: boolean;
  /** 测试专用故障注入；生产入口从不提供。 */
  faults?: BoardFaults;
}

const RESPONSE_HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' } as const;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: RESPONSE_HEADERS });
}

export function guardOwner(request: Request, ownerUserId: string | undefined): Response | null {
  if (!ownerUserId?.trim()) {
    return json({ error: '实例未配置所有者，数据接口已停用。', code: 'OWNER_NOT_CONFIGURED' }, 503);
  }
  const identity = request.headers.get(OWNER_HEADER);
  if (!identity) {
    return json({ error: '缺少站点可信身份。', code: 'NO_IDENTITY' }, 401);
  }
  if (identity !== ownerUserId) {
    return json({ error: '当前身份不是本实例所有者。', code: 'NOT_OWNER' }, 403);
  }
  return null;
}

/**
 * 在固定上限内逐字节比对 Agent Token，避免通过短路比较泄露匹配长度。
 * 超过上限的请求仍完整跑完固定循环后才返回失败。
 */
function constantTimeTokenEquals(left: string, right: string): boolean {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  let difference = leftBytes.length ^ rightBytes.length;
  if (leftBytes.length > AGENT_TOKEN_MAX_BYTES || rightBytes.length > AGENT_TOKEN_MAX_BYTES) {
    difference |= 1;
  }
  for (let index = 0; index < AGENT_TOKEN_MAX_BYTES; index += 1) {
    difference |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }
  return difference === 0;
}

/** Agent 路径只认独立 Bearer Token，不读取浏览器登录身份。 */
export function guardAgent(
  request: Request,
  ownerUserId: string | undefined,
  agentApiToken: string | undefined,
): Response | null {
  if (!ownerUserId?.trim()) {
    return json({ error: '实例未配置所有者，数据接口已停用。', code: 'OWNER_NOT_CONFIGURED' }, 503);
  }
  if (!agentApiToken?.trim()) {
    return json({ error: '实例未配置 Agent API Token。', code: 'AGENT_API_NOT_CONFIGURED' }, 503);
  }

  const authorization = request.headers.get('Authorization')?.trim() ?? '';
  const match = /^Bearer (\S+)$/.exec(authorization);
  if (!match || !constantTimeTokenEquals(match[1]!, agentApiToken.trim())) {
    return json({ error: 'Agent API 凭据无效。', code: 'AGENT_UNAUTHORIZED' }, 401);
  }
  return null;
}

async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new BodyError('提交内容不是有效的 JSON。');
  }
}

class BodyError extends Error {}

function readFilters(url: URL): Record<string, unknown> {
  const filters: Record<string, unknown> = Object.create(null);
  for (const [key, value] of url.searchParams) {
    if (key in filters) throw new BodyError('查询条件不能重复。');
    filters[key] = ['includeEnded', 'activeOnly'].includes(key) && ['true', 'false'].includes(value)
      ? value === 'true' : value;
  }
  return filters;
}

export type BoardRouteResult =
  | { handled: true; response: Response }
  | { handled: false; staticAsset: true };

/**
 * 处理一个请求：先身份守卫，再路由；非 API 路径交还调用方处理静态资产。
 */
export async function handleBoardRequest(
  request: Request,
  db: D1Database,
  options: BoardRequestOptions,
): Promise<BoardRouteResult> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) {
    return { handled: false, staticAsset: true };
  }
  if (request.method === 'GET' && url.pathname === '/api/session') {
    const userId = request.headers.get(OWNER_HEADER);
    return {
      handled: true,
      response: userId ? json({ userId }) : json({ error: '请先登录站点。', code: 'NO_IDENTITY' }, 401),
    };
  }

  const agentRoute = url.pathname.startsWith(AGENT_PATH_PREFIX);
  const denied = agentRoute
    ? guardAgent(request, options.ownerUserId, options.agentApiToken)
    : guardOwner(request, options.ownerUserId);
  if (url.pathname === '/api/agent/health' && (request.method === 'GET' || request.method === 'HEAD')) {
    // 固定标识仅说明请求已到达应用，鉴权结果仍由状态码和原有错误码表达。
    const response = denied ?? new Response(null, { status: 204 });
    response.headers.set('X-ZakoJob-Endpoint', 'agent-health-v1');
    response.headers.set('Cache-Control', 'no-store');
    return { handled: true, response };
  }
  if (denied) {
    return { handled: true, response: denied };
  }
  if (!agentRoute && (request.headers.has('X-ZakoJob-Connection') || request.headers.has('X-ZakoJob-Confirmation') ||
      /^Bearer\s/i.test(request.headers.get('Authorization') ?? ''))) {
    return { handled: true, response: json({ error: '请从站主页面操作。', code: 'OWNER_ONLY' }, 403) };
  }
  const origin = request.headers.get('Origin');
  if (!agentRoute && !['GET', 'HEAD'].includes(request.method) && origin && origin !== url.origin) {
    return { handled: true, response: json({ error: '请从当前站点保存。' }, 403) };
  }

  try {
    const response = await routeApi(request, url, db, options);
    return { handled: true, response };
  } catch (error) {
    if (error instanceof AgentInputError) {
      return { handled: true, response: json({ error: error.message, code: 'INVALID_BODY' }, error.status) };
    }
    if (error instanceof BodyError) {
      return { handled: true, response: json({ error: error.message, code: 'INVALID_BODY' }, 400) };
    }
    if (agentRoute && request.method === 'POST') {
      return {
        handled: true,
        response: json({ error: '操作结果未确认，请先重读岗位核对。', code: 'INTERNAL_ERROR' }, 500),
      };
    }
    return {
      handled: true,
      response: json({ error: '暂时无法完成操作，请稍后重试。', code: 'INTERNAL_ERROR' }, 500),
    };
  }
}

async function routeApi(
  request: Request,
  url: URL,
  db: D1Database,
  options: BoardRequestOptions,
): Promise<Response> {
  const path = url.pathname;
  const method = request.method;
  const connection = readConnection(request, options.ownerUserId!, options.agentApiToken);
  const enabled = !!options.agentApiToken?.trim() || !!options.nativeMcpEnabled;

  if ((method === 'GET' || method === 'HEAD') && path === '/api/board/health') {
    return new Response(null, { status: 204 });
  }

  if (method === 'GET' && (path === '/api/agent/jobs' || path === '/api/agent/schedule')) {
    const name = path === '/api/agent/jobs' ? 'search_jobs' : 'get_schedule';
    const result = await runAgentTool(db, name, readFilters(url));
    return json(result.body, result.status);
  }

  if (path === '/api/agent/commands' && method === 'POST') {
    const result = await runAgentCommand(db, await readJsonBody(request), connection);
    return json(result.body, result.status);
  }

  if (path === '/api/agent/invitation-status' && method === 'POST') {
    const result = await runAgentTool(db, 'get_invitation_status', await readJsonBody(request), connection);
    return json(result.body, result.status);
  }

  if (path.startsWith('/api/board/invitation')) {
    if (method !== 'GET' && request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return json({ error: '请提交 JSON。', code: 'INVALID_BODY' }, 400);
    }
    if (path === '/api/board/invitations') {
      if (method === 'GET') return json({ states: await listInvitationStates(db) });
      if (method === 'POST') return json(await submitInvitation(db, await readJsonBody(request) as InvitationCommand));
    }
    if (path === '/api/board/invitations/detail' && method === 'POST') {
      const target = await readJsonBody(request);
      requireFields(target, ['jobId', 'nodeId']);
      const { jobId, nodeId } = target;
      if (typeof jobId !== 'string' || !jobId.trim() || typeof nodeId !== 'string' || !nodeId.trim()) {
        throw new BodyError('请指定一场面试。');
      }
      return json({ detail: await getInvitation(db, jobId, nodeId) });
    }
    if (path === '/api/board/invitation-policy') {
      if (method === 'GET') return json({ policy: await ownerPolicy(db, connection, enabled) });
      if (method === 'PUT') {
        const outcome = await changePolicy(db, connection, enabled, await readJsonBody(request));
        return json(outcome, outcome.status === 'rejected' ? 409 : 200);
      }
    }
    if (path === '/api/board/invitation-confirmations' && method === 'POST') {
      if (!enabled || request.headers.get('Origin') !== url.origin) {
        return json({ error: '请在当前站点确认。', code: 'OWNER_ONLY' }, 403);
      }
      return json(await issueConfirmation(db, connection, await readJsonBody(request)));
    }
    return json({ error: '请求方法不受支持。', code: 'METHOD_NOT_ALLOWED' }, 405);
  }

  if (path === '/api/board/jobs') {
    if (method === 'GET') {
      return json({ jobs: await listJobs(db) });
    }
  }

  if (path === '/api/board/commands' && method === 'POST') {
    const body = await readJsonBody(request);
    const outcome = await submitJobCommand(db, body as never);
    return json(outcome);
  }

  const agentJobMatch = path.match(/^\/api\/agent\/jobs\/([^/]+)$/);
  if (agentJobMatch && method === 'GET') {
    let jobId: string;
    try {
      jobId = decodeURIComponent(agentJobMatch[1]!);
    } catch {
      return json({ error: '岗位 ID 编码无效。', code: 'INVALID_JOB_ID' }, 400);
    }
    const result = await runAgentTool(db, 'get_job', { jobId });
    return json(result.body, result.status);
  }

  const jobMatch = path.match(/^\/api\/board\/jobs\/([^/]+)$/);
  if (jobMatch && method === 'GET') {
    const job = await getJob(db, decodeURIComponent(jobMatch[1]!));
    return json({ job });
  }

  if (path === '/api/board/preferences') {
    if (method === 'GET') {
      return json({ preferences: await getPreferences(db) });
    }
    if (method === 'PUT') {
      const body = await readJsonBody(request);
      try {
        const preferences = await savePreferencesPatch(db, body as never);
        return json({ status: 'confirmed', preferences });
      } catch (error) {
        if (error instanceof PreferenceValidationError) {
          return json(
            { status: 'rejected', failure: { reason: 'invalidPreferences', message: error.message } },
            400,
          );
        }
        throw error;
      }
    }
  }

  if (path === '/api/board/backup' && method === 'GET') {
    const backup = await exportSnapshot(db);
    return json(backup satisfies BackupFile);
  }

  if (path === '/api/board/backup/import' && method === 'POST') {
    const body = await readJsonBody(request);
    const result = await importBackup(db, body, options.faults);
    if (result.ok) {
      return json({ status: 'confirmed' });
    }
    if (result.reason === 'invalidBackup') {
      return json({ status: 'rejected', reason: 'invalidBackup', message: result.message }, 400);
    }
    if (result.reason === 'targetNotEmpty') {
      return json({ status: 'rejected', reason: 'targetNotEmpty', message: result.message }, 409);
    }
    return json({ error: { kind: 'failed', message: result.message } }, 500);
  }

  const knownPath =
    path === '/api/board/jobs' ||
    path === '/api/board/commands' ||
    path === '/api/board/preferences' ||
    path === '/api/board/backup' ||
    path === '/api/board/backup/import' ||
    path === '/api/agent/health' ||
    path === '/api/agent/jobs' ||
    path === '/api/agent/schedule' ||
    path === '/api/agent/commands' ||
    path === '/api/agent/invitation-status' ||
    /^\/api\/agent\/jobs\/[^/]+$/.test(path);
  if (knownPath) {
    return json({ error: '请求方法不受支持。', code: 'METHOD_NOT_ALLOWED' }, 405);
  }
  return json({ error: '接口不存在。', code: 'NOT_FOUND' }, 404);
}
