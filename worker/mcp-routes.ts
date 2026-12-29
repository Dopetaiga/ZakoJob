import { guardAgent, guardOwner } from './routes.ts';
import { runAgentTool } from './agent-service.ts';
import { handleMcpRequest } from './mcp.ts';
import { readConnection } from './invitation-credentials.ts';

export type SiteEnv = WorkerEnv & { SITES_MCP_ENABLED?: string };

/** 两条路径分别授权。站主身份只用于核对本站调用者，不授予网页命令权限。 */
export function routeMcpRequest(request: Request, env: SiteEnv) {
  const path = new URL(request.url).pathname;
  if (path !== '/mcp' && path !== '/api/agent/mcp') return null;
  if (path === '/mcp' && env.SITES_MCP_ENABLED !== 'true') {
    return Response.json({ code: 'SITES_MCP_DISABLED' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const denied = path === '/mcp'
    ? guardOwner(request, env.OWNER_USER_ID?.trim() ? env.OWNER_USER_ID : undefined)
    : guardAgent(request, env.OWNER_USER_ID, env.AGENT_API_TOKEN);
  return denied ?? handleMcpRequest(request, (name, args) =>
    runAgentTool(env.DB, name, args, readConnection(request, env.OWNER_USER_ID!, env.AGENT_API_TOKEN)));
}
