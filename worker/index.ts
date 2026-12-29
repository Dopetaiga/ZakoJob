/**
 * 私有 Site 的生产 Worker 入口。
 *
 * MCP 与 HTTP API 分别核验入口身份，Agent 只调用受限服务。
 * 其余路径交给 Sites 静态资产绑定（ASSETS）返回站点文件。
 * 生产部署不携带迁移与故障模拟逻辑：结构由托管迁移建立，
 * 本入口不提供任何测试接口。
 */

import { handleBoardRequest } from './routes.ts';
import { routeMcpRequest, type SiteEnv } from './mcp-routes.ts';

const worker = {
  async fetch(request: Request, env: SiteEnv): Promise<Response> {
    const mcp = routeMcpRequest(request, env);
    if (mcp) return mcp;
    const result = await handleBoardRequest(request, env.DB, {
      ownerUserId: env.OWNER_USER_ID,
      agentApiToken: env.AGENT_API_TOKEN,
      nativeMcpEnabled: env.SITES_MCP_ENABLED === 'true',
    });
    if (result.handled) {
      return result.response;
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('未找到资源。', { status: 404 });
  },
};

export default worker;
