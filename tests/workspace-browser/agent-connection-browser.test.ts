/**
 * 3.3 / 3.4 真实浏览器（Playwright msedge）端到端验收：
 * - 静态版正式工作台（IndexedDB）：首页直达岗位、设置内「连接 AI 助手」、320px 零溢出与 44px 触控、
 *   键盘焦点闭环与归还、剪贴板不可用手工选中回退、URL 去 query/hash 且无凭据泄露；
 * - 私有站点正式工作台（Sites 构建 + Miniflare 隔离 D1）：首页直达岗位、不伪称已直写、
 *   复制内容不含站主标识/凭据/私有域名、320px 零溢出与键盘焦点闭环；
 * - setup.html 引导页与未知环境组件：四项组合 + L1–L5 + 六类口径、320px、键盘与剪贴板回退。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { chromium, type Browser } from '@playwright/test';
import { Miniflare } from 'miniflare';
import { build, createServer, preview, type PreviewServer } from 'vite';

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

function assertNoSecrets(text: string): void {
  assert.equal(text.includes(FICTIONAL_OWNER_ID), false, '不得包含站主标识');
  assert.equal(text.includes(FICTIONAL_AGENT_TOKEN), false, '不得包含 Agent Token');
  assert.equal(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/i.test(text), false, '不得包含 Bearer 凭据');
  assert.equal(/[?&](?:token|secret|auth)=/i.test(text), false, '不得包含查询令牌');
  assert.equal(/#prefill=[A-Za-z0-9_-]{8,}/.test(text), false, '不得包含预填载荷');
}

describe('3.3 / 3.4 真实浏览器验证：设置内连接 AI 助手与安装引导页', () => {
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

  it('静态版：首页直达岗位、设置内仅人工预填、无厂商菜单、URL 去 query/hash、320px 触控与键盘焦点及剪贴板回退', async () => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    try {
      // 携带敏感查询参数与片段进入首页：首页仍直达看板，且复制内容不得带入查询/片段
      const dirtyUrl = `${staticBaseUrl}?token=leak_query_value#some-fragment`;
      await page.goto(dirtyUrl, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: '还没有记录岗位' }).waitFor();

      // 键盘打开设置
      const settingsBtn = page.locator('[data-action="open-settings"]');
      await settingsBtn.focus();
      await page.keyboard.press('Enter');

      const dialog = page.locator('dialog[open]');
      await dialog.waitFor();

      const section = dialog.locator('.zj-agent-connect[data-instance-mode="indexeddb"]');
      await section.waitFor();
      assert.equal(await section.locator('select').count(), 0, '不得包含厂商下拉菜单');

      // 键盘展开「连接 AI 助手」
      const summary = section.locator('[data-action="toggle-agent-connect"]');
      await summary.focus();
      await page.keyboard.press('Enter');
      await section.locator('[data-agent-connect-prompt="indexeddb"]').waitFor({ state: 'visible' });

      const sectionText = (await section.textContent()) ?? '';
      assert.ok(sectionText.includes('静态版 · 人工预填'));
      assert.ok(sectionText.includes('#prefill='));
      assert.equal(sectionText.includes('leak_query_value'), false);
      assert.equal(sectionText.includes('some-fragment'), false);
      assert.equal(sectionText.includes('不伪造'), false);

      // 正常剪贴板复制
      const copyBtn = section.locator('[data-action="copy-agent-connect-prompt"]');
      await copyBtn.focus();
      await page.keyboard.press('Enter');
      const status = section.locator('[role="status"]');
      await status.waitFor({ state: 'visible' });
      assert.equal(await status.getAttribute('data-copy-status'), 'copied');

      const copiedText = await page.evaluate(() => navigator.clipboard.readText());
      assert.ok(copiedText.includes('https://github.com/Dopetaiga/ZakoJob'));
      assert.ok(copiedText.includes(staticBaseUrl));
      assert.equal(copiedText.includes('leak_query_value'), false);
      assert.equal(copiedText.includes('some-fragment'), false);
      assertNoSecrets(copiedText);

      // 模拟剪贴板完全不可用：应进入手工选中回退并保持焦点在弹窗内
      await page.evaluate(`(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText() { return Promise.reject(new Error('Clipboard blocked')); },
          },
        });
        document.execCommand = function () { return false; };
      })()`);
      await copyBtn.focus();
      await page.keyboard.press('Enter');
      assert.equal(await status.getAttribute('data-copy-status'), 'manual-select');
      const selectedText = await page.evaluate(() => window.getSelection()?.toString() ?? '');
      assert.ok(selectedText.includes('https://github.com/Dopetaiga/ZakoJob'));
      const activeInsideDialog = await page.evaluate(() =>
        Boolean(document.querySelector('dialog[open]')?.contains(document.activeElement)),
      );
      assert.equal(activeInsideDialog, true, '剪贴板回退后焦点仍应留在设置弹窗内');

      // 切换 320px 手机视口：零横向溢出、全部交互触控 >= 44px
      await page.setViewportSize({ width: 320, height: 740 });
      const layoutCheck = await page.evaluate(() => {
        const docOverflow =
          document.documentElement.scrollWidth > document.documentElement.clientWidth;
        const dlg = document.querySelector('dialog[open]') as HTMLElement;
        const dlgOverflow = dlg.scrollWidth > dlg.clientWidth + 1;
        const summaryH = dlg
          .querySelector('.zj-agent-connect-summary')!
          .getBoundingClientRect().height;
        const copyH = dlg
          .querySelector('.zj-agent-connect-copy-btn')!
          .getBoundingClientRect().height;
        const linkH = dlg
          .querySelector('.zj-agent-connect-link')!
          .getBoundingClientRect().height;
        return { docOverflow, dlgOverflow, summaryH, copyH, linkH };
      });
      assert.equal(layoutCheck.docOverflow, false, '320px 整页不得横向溢出');
      assert.equal(layoutCheck.dlgOverflow, false, '320px 设置弹窗不得横向溢出');
      assert.ok(layoutCheck.summaryH >= 44, `summary 高度应 >= 44px，实际 ${layoutCheck.summaryH}`);
      assert.ok(layoutCheck.copyH >= 44, `复制按钮高度应 >= 44px，实际 ${layoutCheck.copyH}`);
      assert.ok(layoutCheck.linkH >= 44, `说明链接高度应 >= 44px，实际 ${layoutCheck.linkH}`);

      // Escape 关闭设置并归还焦点到设置按钮
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      const returnedToSettings = await page.evaluate(
        () => document.activeElement?.getAttribute('data-action') === 'open-settings',
      );
      assert.equal(returnedToSettings, true, '关闭设置后焦点应回到设置按钮');
      assert.equal(errors.length, 0, errors.join('; '));
    } finally {
      await context.close();
    }
  });

  it('私有站点（Miniflare D1）：首页直达岗位、不提前声称直写、复制内容不含站主标识/凭据/私有域名且 320px 合规', async () => {
    const context = await browser.newContext({
      viewport: { width: 320, height: 740 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    try {
      await page.goto(`${sitesBaseUrl}?token=private_query#sec`, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: '还没有记录岗位' }).waitFor();

      await page.locator('[data-action="open-settings"]').click();
      const dialog = page.locator('dialog[open]');
      const section = dialog.locator('.zj-agent-connect[data-instance-mode="sites"]');
      await section.waitFor();
      assert.equal(await section.locator('select').count(), 0);

      await section.locator('[data-action="toggle-agent-connect"]').click();
      const sectionText = (await section.textContent()) ?? '';
      assert.ok(sectionText.includes('私有站点 · 待连接'));
      assert.ok(sectionText.includes('完成实测前暂不启用直写'));
      assert.equal(sectionText.includes('private_query'), false);
      assertNoSecrets(sectionText);

      await section.locator('[data-action="copy-agent-connect-prompt"]').click();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert.ok(copied.includes('https://github.com/Dopetaiga/ZakoJob'));
      assert.equal(copied.includes('127.0.0.1'), false, '私有站复制指令默认不附带私有站点地址');
      assertNoSecrets(copied);

      const noOverflow = await page.evaluate(() => {
        const dlg = document.querySelector('dialog[open]') as HTMLElement;
        return (
          document.documentElement.scrollWidth <= document.documentElement.clientWidth &&
          dlg.scrollWidth <= dlg.clientWidth + 1
        );
      });
      assert.equal(noOverflow, true, '私有站点 320px 设置弹窗不得横向溢出');

      await page.keyboard.press('Escape');
      const returned = await page.evaluate(
        () => document.activeElement?.getAttribute('data-action') === 'open-settings',
      );
      assert.equal(returned, true);
      assert.equal(errors.length, 0, errors.join('; '));
    } finally {
      await context.close();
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

      // 2. 在独立 Vite dev 页挂载未知平台组件，验证 320px、键盘展开与无直写宣称
      await devServer.listen();
      const devUrl = devServer.resolvedUrls!.local[0]!;
      await page.goto(new URL('demo.html', devUrl).toString(), { waitUntil: 'networkidle' });
      await page.evaluate(`(async () => {
        const mod = await import('/src/ui/components/agent-connection-guide.ts');
        const host = document.createElement('div');
        host.className = 'zj-ui-scope';
        host.style.padding = '12px';
        const panel = mod.createAgentConnectionPanel({
          mode: 'unknown',
          boardUrl: 'https://unknown-host.example/?token=should_strip#hash',
          copyText() { return Promise.resolve(false); },
        });
        host.append(panel.element);
        document.body.replaceChildren(host);
      })()`);

      const unknownSection = page.locator('.zj-agent-connect[data-instance-mode="unknown"]');
      await unknownSection.waitFor();
      await unknownSection.locator('[data-action="toggle-agent-connect"]').focus();
      await page.keyboard.press('Enter');
      const unknownText = (await unknownSection.textContent()) ?? '';
      assert.ok(unknownText.includes('待识别环境'));
      assert.equal(unknownText.includes('should_strip'), false);
      assertNoSecrets(unknownText);

      await unknownSection.locator('[data-action="copy-agent-connect-prompt"]').click();
      assert.equal(
        await unknownSection.locator('[role="status"]').getAttribute('data-copy-status'),
        'manual-select',
      );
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
        permissions: ['clipboard-read', 'clipboard-write'],
      });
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
        await page.goto(`${staticBaseUrl}${tc.decoyQuery}`, { waitUntil: 'networkidle' });
        await page.getByRole('heading', { name: '还没有记录岗位' }).waitFor();

        await page.locator('[data-action="open-settings"]').click();
        const section = page.locator('dialog[open] .zj-agent-connect');
        await section.waitFor();

        await section.locator('[data-action="toggle-agent-connect"]').click();
        await section.locator('[data-action="copy-agent-connect-prompt"]').click();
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
