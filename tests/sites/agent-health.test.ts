import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { Miniflare } from 'miniflare';
import { build } from 'vite';
import { testRoot, tmpDir } from './helpers.ts';

test('生产 Worker 的 Agent 健康检查只认当前应用凭据，配置变更后不缓存旧结果', async t => {
  // 使用正式入口，无测试专用路由、迁移或 D1。所有请求仅发往本机。
  await build({
    root: testRoot, mode: 'sites', envFile: false, publicDir: false, logLevel: 'warn',
    build: {
      ssr: path.join(testRoot, 'worker/index.ts'), outDir: tmpDir, emptyOutDir: false,
      rollupOptions: { output: { entryFileNames: 'worker.mjs' } },
    },
  });
  const options = {
    scriptPath: path.join(tmpDir, 'worker.mjs'), modules: true, cf: false as const,
    host: '127.0.0.1', port: 0, compatibilityDate: '2026-05-15',
  };
  const owner = { OWNER_USER_ID: 'fixture-owner' };
  const original = { Authorization: 'Bearer fixture-original' };
  const rotated = { Authorization: 'Bearer fixture-rotated' };
  const service = { 'OAI-Sites-Authorization': original.Authorization };
  const mf = new Miniflare({ ...options, bindings: { AGENT_API_TOKEN: 'fixture-original' } });
  t.after(() => mf.dispose());

  async function check(headers: Record<string, string>, status: number, code?: string) {
    for (const method of ['GET', 'HEAD']) {
      const response = await fetch(new URL('/api/agent/health', await mf.ready), { method, headers });
      const body = await response.text();
      assert.equal(response.status, status);
      assert.equal(response.headers.get('X-ZakoJob-Endpoint'), 'agent-health-v1');
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      assert.doesNotMatch(JSON.stringify([...response.headers]) + body, /fixture-/);
      if (method === 'HEAD' || status === 204) assert.equal(body, '');
      else assert.equal(JSON.parse(body).code, code);
    }
  }

  await check(original, 503, 'OWNER_NOT_CONFIGURED');
  await mf.setOptions({ ...options, bindings: owner });
  await check(original, 503, 'AGENT_API_NOT_CONFIGURED');
  await mf.setOptions({ ...options, bindings: { ...owner, AGENT_API_TOKEN: 'fixture-original' } });
  await check({}, 401, 'AGENT_UNAUTHORIZED');
  await check(service, 401, 'AGENT_UNAUTHORIZED');
  await check({ 'oai-authenticated-user-id': owner.OWNER_USER_ID }, 401, 'AGENT_UNAUTHORIZED');
  await check({ ...service, ...rotated }, 401, 'AGENT_UNAUTHORIZED');
  await check(original, 204);
  await mf.setOptions({ ...options, bindings: { ...owner, AGENT_API_TOKEN: 'fixture-rotated' } });
  await check(original, 401, 'AGENT_UNAUTHORIZED');
  await check(rotated, 204);
  await check({ ...service, ...rotated }, 204);
  await mf.setOptions({ ...options, bindings: owner });
  await check(rotated, 503, 'AGENT_API_NOT_CONFIGURED');

  const board = await fetch(new URL('/api/board/health', await mf.ready), { headers: service });
  assert.equal(board.status, 401);
  assert.equal((await board.json()).code, 'NO_IDENTITY');
  assert.equal(board.headers.has('X-ZakoJob-Endpoint'), false);
  const jobs = await fetch(new URL('/api/agent/jobs', await mf.ready), { headers: rotated });
  assert.equal(jobs.status, 503);
  assert.equal(jobs.headers.has('X-ZakoJob-Endpoint'), false);
});
