/** 静态、私有与未知构建上的安装引导，使用隔离的浏览器和本地 Miniflare。 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { chromium, type Browser, type BrowserContext } from '@playwright/test';
import { Miniflare } from 'miniflare';
import { build, createServer, preview, type PreviewServer } from 'vite';
import type { InvitationPolicy, InvitationPolicyCommand } from '../../src/data/contract.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const FICTIONAL_OWNER_ID = 'fictional-owner-guide-check-999';
const FICTIONAL_AGENT_TOKEN = 'fictional-agent-secret-token-should-never-appear';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

// 在单独的浏览器上下文中记录复制内容，避免读取或覆盖用户的剪贴板。
async function stubClipboard(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(text: string) { copied = text; },
        async readText() { return copied; },
      },
    });
  });
}

function assertNoSecrets(text: string): void {
  assert.equal(text.includes(FICTIONAL_OWNER_ID), false, '不得包含站主标识');
  assert.equal(text.includes(FICTIONAL_AGENT_TOKEN), false, '不得包含 Agent Token');
  assert.equal(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/i.test(text), false, '不得包含 Bearer 凭据');
  assert.equal(/[?&](?:token|secret|auth)=/i.test(text), false, '不得包含查询令牌');
  assert.equal(/#prefill=[A-Za-z0-9_-]{8,}/.test(text), false, '不得包含预填载荷');
}

describe('设置、导出隐私提示与独立安装引导页', () => {
  let tempDir: string;
  let staticOutDir: string;
  let sitesClientDir: string;
  let sitesWorkerDir: string;
  let staticServer: PreviewServer;
  let staticBaseUrl = '';
  let mf: Miniflare;
  let sitesProxy: http.Server;
  let sitesBaseUrl = '';
  let browser: Browser;

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(tmpdir(), 'zako-agent-guide-browser-'));
    staticOutDir = path.join(tempDir, 'static-dist');
    sitesClientDir = path.join(tempDir, 'sites-client');
    sitesWorkerDir = path.join(tempDir, 'sites-worker');

    // 1. 静态正式构建 + 隔离随机端口预览
    await build({
      root: ROOT_DIR,
      logLevel: 'silent',
      build: { outDir: staticOutDir, emptyOutDir: true },
    });
    staticServer = await preview({
      root: ROOT_DIR,
      build: { outDir: staticOutDir },
      preview: { host: '127.0.0.1', port: 0, strictPort: false },
    });
    staticBaseUrl = staticServer.resolvedUrls!.local[0]!;

    // 2. 私有 Sites 构建 + Miniflare 隔离 D1 + 随机端口本地反代
    await build({
      root: ROOT_DIR,
      mode: 'sites',
      logLevel: 'silent',
      build: { outDir: sitesClientDir, emptyOutDir: true },
    });
    await build({
      root: ROOT_DIR,
      mode: 'sites',
      publicDir: false,
      logLevel: 'silent',
      build: {
        outDir: sitesWorkerDir,
        emptyOutDir: true,
        ssr: path.join(ROOT_DIR, 'worker/test-entry.ts'),
        rollupOptions: { output: { entryFileNames: 'index.js' } },
      },
    });

    mf = new Miniflare({
      modules: true,
      modulesRoot: sitesWorkerDir,
      scriptPath: path.join(sitesWorkerDir, 'index.js'),
      compatibilityDate: '2025-05-01',
      d1Databases: { DB: 'zako-guide-browser-db' },
      d1Persist: path.join(tempDir, 'd1'),
      bindings: {
        OWNER_USER_ID: FICTIONAL_OWNER_ID,
        AGENT_API_TOKEN: FICTIONAL_AGENT_TOKEN,
      },
    });

    sitesProxy = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url ?? '/', sitesBaseUrl || 'http://127.0.0.1');
        if (reqUrl.pathname.startsWith('/api/')) {
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === 'string') headers.set(k, v);
          }
          headers.set('oai-authenticated-user-id', FICTIONAL_OWNER_ID);
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
          }
          const bodyBuf = Buffer.concat(chunks);
          const workerRes = await mf.dispatchFetch(
            `${sitesBaseUrl.replace(/\/$/, '')}${reqUrl.pathname}${reqUrl.search}`,
            {
              method: req.method,
              headers: Object.fromEntries(headers.entries()),
              body: req.method === 'GET' || req.method === 'HEAD' ? undefined : bodyBuf,
            },
          );
          const outHeaders: Record<string, string> = { 'cache-control': 'no-store' };
          workerRes.headers.forEach((val, key) => {
            outHeaders[key] = val;
          });
          res.writeHead(workerRes.status, outHeaders);
          res.end(Buffer.from(await workerRes.arrayBuffer()));
          return;
        }

        const relPath =
          reqUrl.pathname === '/'
            ? 'index.html'
            : decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '');
        const resolved = path.resolve(sitesClientDir, relPath);
        const stat = await fs.stat(resolved).catch(() => null);
        const filePath = stat?.isFile() ? resolved : path.join(sitesClientDir, 'index.html');
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        res.end(await fs.readFile(filePath));
      } catch (err) {
        res.writeHead(500).end(err instanceof Error ? err.message : 'Proxy error');
      }
    });

    await new Promise<void>((resolve) => {
      sitesProxy.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = sitesProxy.address();
    assert.ok(addr && typeof addr === 'object');
    sitesBaseUrl = `http://127.0.0.1:${addr.port}/`;

    const health = await mf.dispatchFetch(`${sitesBaseUrl}api/board/health`, {
      headers: { 'oai-authenticated-user-id': FICTIONAL_OWNER_ID },
    });
    assert.equal(health.status, 204);

    browser = await chromium.launch({ channel: 'msedge', headless: true });
  });

  after(async () => {
    await browser?.close();
    staticServer?.httpServer?.close();
    await new Promise<void>((resolve) => {
      sitesProxy?.close(() => resolve());
    });
    await mf?.dispose();
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  for (const mode of ['indexeddb', 'sites'] as const) {
    it(`${mode} 首页直达岗位，设置只保留日常操作，安装页按构建生成指令`, async () => {
      const context = await browser.newContext({ viewport: { width: 320, height: 740 } });
      await stubClipboard(context);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));
      const isStatic = mode === 'indexeddb';
      const base = isStatic ? staticBaseUrl : sitesBaseUrl;
      const decoy = `?mode=${isStatic ? 'sites' : 'indexeddb'}&token=should_strip&verified=true#agent`;
      try {
        await page.goto(base + decoy);
        await page.getByRole('heading', { name: '还没有记录岗位' }).waitFor();
        const settings = page.getByRole('button', { name: '设置', exact: true });
        await settings.focus();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog', { name: '设置' });
        const setup = dialog.getByRole('link', { name: '关于与安装引导' });
        const repo = dialog.getByRole('link', { name: '项目仓库' });
        await setup.waitFor();
        assert.equal(await setup.getAttribute('href'), './setup.html');
        assert.equal(await repo.getAttribute('href'), 'https://github.com/Dopetaiga/ZakoJob');
        assert.match((await repo.getAttribute('rel'))!, /noreferrer/);
        assert.equal(await dialog.locator('details[open]').count(), 0);
        assert.equal(await dialog.locator('[data-action="copy-agent-connect-prompt"]').count(), 0);
        const text = await dialog.textContent() ?? '';
        assert.doesNotMatch(text, /连接 AI 助手|复制连接指令|L[1-5]|#prefill=|should_strip/);
        assert.match(text, /安装到主屏幕/);
        assert.match(text, /MiSans/);
        assertNoSecrets(text);
        const exportBtn = dialog.getByRole('button', { name: '导出备份' });
        const scope = await exportBtn.getAttribute('aria-describedby');
        const hint = dialog.locator(`#${scope}`);
        assert.equal(await hint.isVisible(), true);
        assert.match(await hint.innerText(), /邀请资料.*会议入口.*邮件原文.*授权.*不会随岗位迁移/);
        assert.equal(await hint.evaluate((el) => el.getBoundingClientRect().bottom <=
          document.querySelector('[data-action="export-backup"]')!.getBoundingClientRect().top), true);
        assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
        for (const target of [setup, repo, exportBtn]) {
          const box = await target.boundingBox();
          assert.ok(box && box.width >= 44 && box.height >= 44);
        }
        if (isStatic) assert.equal(await dialog.getByRole('region', { name: '隐私' }).count(), 0);
        await setup.focus();
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(await settings.evaluate(el => document.activeElement === el), true);
        await settings.click();
        await setup.click();
        await page.waitForURL(base + 'setup.html');
        await page.goto(base + 'setup.html' + decoy);
        const card = page.locator('[data-prompt-id="connect"]');
        await card.waitFor();
        assert.equal(await card.getAttribute('data-instance-mode'), mode);
        assert.equal(await card.locator('select').count(), 0);
        assert.match(await card.innerText(), isStatic ? /当前浏览器.*核对并保存/ : /设置 → 隐私.*两项默认关闭/);
        const copyBtn = card.getByRole('button', { name: '复制连接指令' });
        await copyBtn.focus();
        await page.keyboard.press('Enter');
        await card.getByRole('status').filter({ hasText: '已复制' }).waitFor();
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        assert.equal(copied, await card.locator('code').textContent());
        assert.equal(copied.includes(base), isStatic);
        assert.match(copied, isStatic ? /静态版上限 L2/ : /专属绑定/);
        assert.doesNotMatch(copied, /setup\.html|should_strip|#agent|优先检查|已接入|已授权/);
        assertNoSecrets(copied);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <=
          document.documentElement.clientWidth), true);
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }

  it('站主在私有构建逐项授权、撤销和换绑，D1 与专属助手读回的实际权限一致', async () => {
    const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
    page.setDefaultTimeout(8000);
    const settings = page.getByRole('button', { name: '设置', exact: true });
    const dialog = page.getByRole('dialog', { name: '设置' });
    const privacy = dialog.getByRole('region', { name: '隐私' });
    const bind = privacy.getByRole('button', { name: '绑定专属助手' });
    const key = privacy.getByLabel('专属连接密钥');
    const mode = privacy.getByRole('combobox', { name: '助手写入策略' });
    const fields = privacy.getByRole('checkbox', { name: '保存邀请资料' });
    const message = privacy.getByRole('checkbox', { name: '保存邮件原文' });
    const save = privacy.getByRole('button', { name: '保存隐私设置' });
    const status = async (credential: string) => {
      const response = await mf.dispatchFetch(sitesBaseUrl + 'api/agent/invitation-status', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + FICTIONAL_AGENT_TOKEN,
          'X-ZakoJob-Connection': credential,
          'content-type': 'application/json',
        },
        body: '{}',
      });
      assert.equal(response.status, 200);
      return await response.json() as {
        bound: boolean; mode?: string; allowFields: boolean; allowMessage: boolean; policyVersion: number | null;
      };
    };
    try {
      await page.goto(sitesBaseUrl);
      await settings.click();
      await bind.click();
      await key.waitFor();
      assert.equal(await key.getAttribute('type'), 'password');
      assert.equal(await mode.inputValue(), 'suggest');
      assert.equal(await fields.isChecked(), false);
      assert.equal(await message.isChecked(), false);
      assert.equal(await save.isDisabled(), true);
      await privacy.getByRole('button', { name: '显示密钥' }).click();
      const credential = await key.inputValue();
      assert.ok(/^[a-f0-9]{64}$/.test(credential));
      assert.equal(await key.getAttribute('type'), 'text');
      await privacy.getByRole('button', { name: '隐藏密钥' }).click();
      assert.equal(await key.getAttribute('type'), 'password');
      const initial = await status(credential);
      assert.equal(initial.bound, true);
      assert.equal(initial.mode, 'suggest');
      assert.equal(initial.allowFields || initial.allowMessage, false);
      for (const width of [320, 390, 430, 1024, 1199, 1200, 1440]) {
        await page.setViewportSize({ width, height: 740 });
        assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
          document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, String(width));
        if (width <= 430) {
          for (const target of await privacy.locator('label, button, select, input[readonly]').all()) {
            const box = await target.boundingBox();
            assert.ok(box && box.width >= 44 && box.height >= 44);
          }
        }
      }
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.zj-privacy-secret input').count(), 0);
      assert.equal(await settings.evaluate(el => el === document.activeElement), true);
      await settings.click();
      await mode.waitFor();
      assert.equal(await key.count(), 0);

      let version = initial.policyVersion!;
      for (const [strategy, allowFields, allowMessage] of [
        ['direct', true, false], ['direct', false, true], ['confirm', true, true],
        ['direct', false, false], ['suggest', true, true],
      ] as const) {
        await mode.selectOption(strategy);
        await fields.setChecked(allowFields);
        await message.setChecked(allowMessage);
        await save.click();
        await privacy.getByText('已保存本站权限。').waitFor();
        const actual = await status(credential);
        assert.equal(actual.mode, strategy);
        assert.equal(actual.allowFields, strategy !== 'suggest' && allowFields);
        assert.equal(actual.allowMessage, strategy !== 'suggest' && allowMessage);
        assert.equal(actual.policyVersion, ++version);
        await dialog.getByRole('button', { name: '完成', exact: true }).click();
        await settings.click();
        await mode.waitFor();
        assert.equal(await mode.inputValue(), strategy);
        assert.equal(await fields.isChecked(), allowFields);
        assert.equal(await message.isChecked(), allowMessage);
      }
      assert.match(await privacy.innerText(), /所有助手都不能写入/);
      const download = page.waitForEvent('download');
      await dialog.getByRole('button', { name: '导出备份' }).click();
      const backup = await fs.readFile(await (await download).path(), 'utf8');
      assert.doesNotMatch(backup, /credential|allowMessage|allowFields|invitation|policyVersion/i);
      assert.equal(backup.includes(credential), false);
      assert.equal(await page.evaluate(value =>
        [localStorage, sessionStorage].some(s => JSON.stringify(s).includes(value)), credential), false);

      await privacy.getByRole('button', { name: '解除绑定' }).click();
      await privacy.getByRole('button', { name: '取消解绑' }).click();
      assert.equal((await status(credential)).bound, true);
      await privacy.getByRole('button', { name: '解除绑定' }).click();
      await privacy.getByRole('button', { name: '确认解除绑定' }).click();
      await bind.waitFor();
      assert.equal((await status(credential)).bound, false);
      await bind.click();
      await key.waitFor();
      const next = await status(await key.inputValue());
      assert.equal(next.bound, true);
      assert.equal(next.policyVersion, version + 2);
      assert.equal(next.mode, 'suggest');
      assert.equal((await status(credential)).bound, false);
      assert.equal(await fields.isChecked(), false);
      assert.equal(await message.isChecked(), false);
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
      assert.equal(await page.locator('.zj-privacy-secret input').count(), 0);
    } finally {
      await page.close();
    }
  });

  it('未验证能力时隐藏授权，失败可重试，迟到的旧权限不能覆盖新会话', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const setting = page.getByRole('button', { name: '设置', exact: true });
    const privacy = page.getByRole('region', { name: '隐私' });
    let reads = 0;
    let release!: () => void;
    const delay = new Promise<void>(resolve => { release = resolve; });
    const policy: InvitationPolicy = {
      version: 1, mode: 'suggest', bound: false, available: false,
      allowFields: false, allowMessage: false,
    };
    await page.route('**/api/board/invitation-policy', async route => {
      const read = ++reads;
      if (read === 1) return route.fulfill({ status: 503, json: { message: FICTIONAL_AGENT_TOKEN } });
      if (read === 2) {
        await delay;
        return route.fulfill({ json: { policy: { ...policy, available: true, bound: true } } });
      }
      await route.fulfill({ json: { policy } });
    });
    try {
      await page.goto(sitesBaseUrl + '?bound=true&allowMessage=true');
      await page.getByRole('heading', { name: '还没有记录岗位' }).waitFor();
      assert.equal(reads, 0);
      await setting.click();
      await privacy.getByText(/无法读取本站权限/).waitFor();
      assertNoSecrets(await privacy.innerText());
      const waiting = page.waitForRequest('**/api/board/invitation-policy');
      await privacy.getByRole('button', { name: '重新读取权限' }).click();
      await waiting;
      await page.keyboard.press('Escape');
      await setting.click();
      await privacy.getByText('邀请写入不可用').waitFor();
      const late = page.waitForResponse('**/api/board/invitation-policy');
      release();
      await (await late).finished();
      await page.waitForLoadState('networkidle');
      assert.equal(reads, 3);
      assert.equal(await privacy.locator('input, select, button').count(), 0);
      assert.match(await privacy.innerText(), /邀请写入不可用/);
    } finally {
      release();
      await page.close();
    }
  });

  it('授权冲突和丢回包时重读真实范围，不重放、不回显请求或错误文本', async () => {
    const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
    page.setDefaultTimeout(5000);
    const privacy = page.getByRole('region', { name: '隐私' });
    const fields = privacy.getByRole('checkbox', { name: '保存邀请资料' });
    const message = privacy.getByRole('checkbox', { name: '保存邮件原文' });
    const save = privacy.getByRole('button', { name: '保存隐私设置' });
    const writes: InvitationPolicyCommand[] = [];
    const policy: InvitationPolicy = {
      version: 4, mode: 'direct', bound: true, available: true, allowFields: true, allowMessage: false,
    };
    await page.route('**/api/board/invitation-policy', async route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { policy } });
      writes.push(route.request().postDataJSON());
      policy.version++;
      if (writes.length === 1) {
        policy.allowFields = false;
        return route.fulfill({ status: 409, json: {
          status: 'rejected', failure: { reason: 'conflict', message: FICTIONAL_AGENT_TOKEN },
        } });
      }
      policy.allowMessage = true;
      await route.abort();
    });
    try {
      await page.goto(sitesBaseUrl);
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await fields.waitFor();
      assert.equal(await fields.isChecked(), true);
      assert.equal(await message.isChecked(), false);
      await message.check();
      await save.click();
      await privacy.getByText(/本次修改未保存/).waitFor();
      assert.equal(await fields.isChecked(), false);
      assert.equal(await message.isChecked(), false);
      assert.equal(await save.isDisabled(), true);
      assertNoSecrets(await privacy.innerText());
      await message.check();
      await save.click();
      await privacy.getByText(/未确认是否保存/).waitFor();
      assert.equal(await fields.isChecked(), false);
      assert.equal(await message.isChecked(), true);
      assert.deepEqual(writes, [
        { action: 'update', expectedVersion: 4, mode: 'direct', allowFields: true, allowMessage: true },
        { action: 'update', expectedVersion: 5, mode: 'direct', allowFields: false, allowMessage: true },
      ]);
    } finally {
      await page.close();
    }
  });

  it('关闭后迟到的绑定密钥不会在重开的设置里出现', async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    let release!: () => void;
    const delay = new Promise<void>(resolve => { release = resolve; });
    let attempts = 0;
    const policy: InvitationPolicy = {
      version: 0, mode: 'suggest', bound: false, available: true, allowFields: false, allowMessage: false,
    };
    await page.route('**/api/board/invitation-policy', async route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { policy } });
      attempts++;
      await delay;
      policy.version = 1;
      policy.bound = true;
      await route.fulfill({ json: { status: 'confirmed', policy, credential: 'b'.repeat(64) } });
    });
    try {
      await page.goto(sitesBaseUrl);
      const setting = page.getByRole('button', { name: '设置', exact: true });
      await setting.click();
      const privacy = page.getByRole('region', { name: '隐私' });
      const bind = privacy.getByRole('button', { name: '绑定专属助手' });
      const request = page.waitForRequest(r => r.method() === 'PUT');
      await bind.click();
      await request;
      assert.equal(await bind.isDisabled(), true);
      await page.keyboard.press('Escape');
      await setting.click();
      await privacy.getByText(/正在读取/).waitFor();
      release();
      await privacy.getByText(/已绑定 · 仅建议/).waitFor();
      assert.equal(await privacy.getByLabel('专属连接密钥').count(), 0);
      assert.equal(attempts, 1);
    } finally {
      release();
      await page.close();
    }
  });

  it('setup.html 与未知环境组件：展示四项组合与 L1–L5、320px 零溢出、剪贴板回退与直达看板', async () => {
    const context = await browser.newContext({
      viewport: { width: 320, height: 740 },
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    const devServer = await createServer({
      mode: 'unrecognized',
      root: ROOT_DIR,
      configFile: path.join(ROOT_DIR, 'vite.config.ts'),
      server: { host: '127.0.0.1', port: 0, strictPort: false },
      logLevel: 'silent',
    });

    try {
      // 1. 验证构建后的 setup.html
      await page.goto(new URL('setup.html', staticBaseUrl).toString(), {
        waitUntil: 'networkidle',
      });
      await page.locator('[data-section="agent-capability"]').waitFor();
      await page.locator('[data-capability-examples="true"]').waitFor();
      assert.equal(await page.locator('[data-example-id]').count(), 6, '应由同一评估函数生成 6 类示例');
      const bodyText = (await page.locator('body').textContent()) ?? '';
      assert.ok(bodyText.includes('复制连接指令'));
      assert.ok(bodyText.includes('示例口径 · 非当前实例状态'));
      assert.ok(bodyText.includes('docs/agent-mail-sync.md'));
      assert.ok(bodyText.includes('邮件来源'));
      assert.ok(bodyText.includes('触发方式'));
      assert.ok(bodyText.includes('看板连接'));
      assert.ok(bodyText.includes('用户授权策略'));
      assert.ok(bodyText.includes('L5，仅设备在线且 Agent 运行时'));
      assert.equal(bodyText.includes('不会丢失'), false);
      assertNoSecrets(bodyText);

      // 禁用剪贴板验证 setup.html 手工选中回退
      await page.evaluate(`(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText() { return Promise.reject(new Error('blocked')); },
          },
        });
        document.execCommand = function () { return false; };
      })()`);
      const connectCard = page.locator('[data-prompt-id="connect"]');
      await connectCard.locator('[data-copy-prompt="connect"]').click();
      const statusText = (await connectCard.locator('[role="status"]').textContent()) ?? '';
      assert.ok(statusText.includes('已帮你选中上方内容'));
      const sel = await page.evaluate(() => window.getSelection()?.toString() ?? '');
      assert.ok(sel.includes('https://github.com/Dopetaiga/ZakoJob'));

      const setupOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      assert.equal(setupOverflow, true, 'setup.html 320px 不得横向溢出');

      // 自定义构建模式和 URL 伪造的站主、原生接入状态均不能提升能力。
      await devServer.listen();
      const devUrl = devServer.resolvedUrls!.local[0]!;
      await page.goto(devUrl + 'setup.html?mode=sites&native=true&token=should_strip#auth');
      const unknownSection = page.locator('[data-instance-mode="unknown"]');
      await unknownSection.waitFor();
      const unknownText = await unknownSection.innerText();
      assert.match(unknownText, /待识别环境.*|未知平台/);
      assert.match(unknownText, /核实当前是静态版还是私有站点/);
      assert.doesNotMatch(unknownText, /should_strip|127\.0\.0\.1|优先检查/);
      assertNoSecrets(unknownText);
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { get() { throw new Error('blocked'); } });
        document.execCommand = () => false;
        window.getSelection = () => null;
      });
      await unknownSection.getByRole('button').click();
      await unknownSection.getByRole('status').filter({ hasText: '手动选中' }).waitFor();
      const unknownOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      assert.equal(unknownOverflow, true, '未知环境组件 320px 不得横向溢出');
      assert.equal(errors.length, 0, errors.join('; '));
    } finally {
      await devServer.close();
      await context.close();
    }
  });

  it('浏览器实测可信 Intl 设备时区线索：上海、纽约与缺失/不安全检测，直接核验复制内容并忽略 URL 伪造时区', async () => {
    const cases: ReadonlyArray<{
      name: string;
      timezoneId: string;
      overrideIntlZone?: string;
      decoyQuery: string;
      expectedZone?: string;
      forbiddenTokens: readonly string[];
    }> = [
      {
        name: '上海',
        timezoneId: 'Asia/Shanghai',
        decoyQuery: '?tz=Europe/London#tz=Pacific/Auckland',
        expectedZone: 'Asia/Shanghai',
        forbiddenTokens: ['Europe/London', 'Pacific/Auckland'],
      },
      {
        name: '纽约',
        timezoneId: 'America/New_York',
        decoyQuery: '?timeZone=Asia/Tokyo#America/Los_Angeles',
        expectedZone: 'America/New_York',
        forbiddenTokens: ['Asia/Tokyo', 'America/Los_Angeles'],
      },
      {
        name: '缺失检测',
        timezoneId: 'Asia/Shanghai',
        overrideIntlZone: '',
        decoyQuery: '?tz=Europe/Berlin#Asia/Shanghai',
        forbiddenTokens: ['Europe/Berlin', 'Asia/Shanghai'],
      },
      {
        name: '拒绝缩写 CST',
        timezoneId: 'Asia/Shanghai',
        overrideIntlZone: 'CST',
        decoyQuery: '?tz=CST',
        forbiddenTokens: ['CST', 'Asia/Shanghai'],
      },
      {
        name: '拒绝偏移 +08',
        timezoneId: 'Asia/Shanghai',
        overrideIntlZone: '+08',
        decoyQuery: '?tz=%2B08',
        forbiddenTokens: ['+08', 'Asia/Shanghai'],
      },
    ];

    for (const tc of cases) {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        timezoneId: tc.timezoneId,
      });
      await stubClipboard(context);
      if (tc.overrideIntlZone !== undefined) {
        const fakeZone = JSON.stringify(tc.overrideIntlZone);
        await context.addInitScript(`(() => {
          const orig = Intl.DateTimeFormat.prototype.resolvedOptions;
          Intl.DateTimeFormat.prototype.resolvedOptions = function () {
            const opts = orig.call(this);
            return Object.assign({}, opts, { timeZone: ${fakeZone} });
          };
        })()`);
      }
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));

      try {
        await page.goto(`${staticBaseUrl}setup.html${tc.decoyQuery}`);
        await page.getByRole('button', { name: '复制连接指令' }).click();
        await page.getByRole('status').filter({ hasText: '已复制' }).waitFor();
        const copied = await page.evaluate(() => navigator.clipboard.readText());

        if (tc.expectedZone) {
          assert.ok(copied.includes(tc.expectedZone), `${tc.name} 应带出设备时区: ${copied}`);
          assert.match(copied, /仅供显示和核对/);
        } else {
          assert.match(copied, /未检出/);
          assert.match(copied, /指定的默认值.*先问我/);
        }
        assert.match(copied, /保留.*来源时区/);
        assert.match(copied, /UTC/);
        for (const forbidden of tc.forbiddenTokens) {
          assert.equal(copied.includes(forbidden), false, `${tc.name} 不得包含 ${forbidden}`);
        }
        assertNoSecrets(copied);
        assert.equal(errors.length, 0, errors.join('; '));
      } finally {
        await context.close();
      }
    }
  });
});
