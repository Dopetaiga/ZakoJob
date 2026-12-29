/**
 * 1.3 验证：独立 setup.html 入口、专属资源、Vite 固定地址/双构建入口与浏览器渲染交互。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build, createServer, preview, resolveConfig } from 'vite';

const REPO_ROOT = path.resolve(
  fileURLToPath(new URL('../../', import.meta.url)),
);

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function occupyRandomPort(): Promise<{ port: number; close: () => Promise<void> }> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, 'localhost', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    port: addr.port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

after(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('1.3 setup.html、文档入口与 Vite 双构建契约', () => {
  it('Vite 配置固定 localhost:5173 strictPort 并包含 setup.html 与主入口', async () => {
    const resolved = await resolveConfig(
      { root: REPO_ROOT, configFile: path.join(REPO_ROOT, 'vite.config.ts') },
      'build',
    );
    assert.equal(resolved.server.host, 'localhost');
    assert.equal(resolved.server.port, 5173);
    assert.equal(resolved.server.strictPort, true);
    assert.equal(resolved.preview.host, 'localhost');
    assert.equal(resolved.preview.port, 5173);
    assert.equal(resolved.preview.strictPort, true);

    const input = resolved.build.rollupOptions.input;
    assert.ok(Array.isArray(input));
    assert.ok(input.includes('index.html'));
    assert.ok(input.includes('setup.html'));
    assert.ok(input.includes('demo.html'));
    assert.ok(input.includes('schedule-demo.html'));
  });

  it('dev 与 preview 在端口被占用时显式失败而不自动切换端口', async () => {
    const holder = await occupyRandomPort();
    try {
      await assert.rejects(
        async () => {
          const server = await createServer({
            root: REPO_ROOT,
            configFile: path.join(REPO_ROOT, 'vite.config.ts'),
            server: { host: 'localhost', port: holder.port, strictPort: true },
            logLevel: 'silent',
          });
          try {
            await server.listen();
          } finally {
            await server.close().catch(() => {});
          }
        },
        /already in use|EADDRINUSE/i,
      );

      const outDir = await makeTempDir('zako-preview-port-');
      await fs.writeFile(path.join(outDir, 'index.html'), '<html></html>');
      await assert.rejects(
        async () => {
          const server = await preview({
            root: REPO_ROOT,
            configFile: path.join(REPO_ROOT, 'vite.config.ts'),
            build: { outDir },
            preview: { host: 'localhost', port: holder.port, strictPort: true },
          });
          server.httpServer?.close();
        },
        /already in use|EADDRINUSE/i,
      );
    } finally {
      await holder.close();
    }
  });

  it('静态构建与 Sites 双构建均产出完整 setup.html 与主看板入口', async () => {
    const staticOut = await makeTempDir('zako-build-static-');
    await build({
      root: REPO_ROOT,
      configFile: path.join(REPO_ROOT, 'vite.config.ts'),
      logLevel: 'silent',
      build: { outDir: staticOut, emptyOutDir: true },
    });

    const staticIndexHtml = await fs.readFile(path.join(staticOut, 'index.html'), 'utf8');
    const staticSetupHtml = await fs.readFile(path.join(staticOut, 'setup.html'), 'utf8');
    assert.ok(staticIndexHtml.includes('扎口Job'));
    assert.ok(staticSetupHtml.includes('扎口Job'));
    assert.ok(staticSetupHtml.includes('安装与部署引导'));
    assert.ok(staticSetupHtml.includes('连接 AI 助手'));

    const assetRefs = [...staticSetupHtml.matchAll(/(?:href|src)="\.\/(assets\/[^"]+)"/g)].map(
      (match) => match[1]!,
    );
    assert.ok(assetRefs.length >= 2, 'setup.html 应引用独立的打包 CSS 与 JS 资源');
    for (const rel of assetRefs) {
      const info = await fs.stat(path.join(staticOut, rel));
      assert.ok(info.isFile() && info.size > 0, `缺少构建资源: ${rel}`);
    }

    const sitesClientOut = await makeTempDir('zako-build-sites-client-');
    const sitesServerOut = await makeTempDir('zako-build-sites-server-');
    await build({
      root: REPO_ROOT,
      configFile: path.join(REPO_ROOT, 'vite.config.ts'),
      mode: 'sites',
      logLevel: 'silent',
      build: { outDir: sitesClientOut, emptyOutDir: true },
    });
    await build({
      root: REPO_ROOT,
      configFile: path.join(REPO_ROOT, 'vite.config.ts'),
      mode: 'sites',
      publicDir: false,
      logLevel: 'silent',
      build: {
        outDir: sitesServerOut,
        emptyOutDir: true,
        ssr: path.join(REPO_ROOT, 'worker/index.ts'),
        rollupOptions: { output: { entryFileNames: 'index.js' } },
      },
    });

    const sitesClientSetup = await fs.stat(path.join(sitesClientOut, 'setup.html'));
    const sitesClientIndex = await fs.stat(path.join(sitesClientOut, 'index.html'));
    const sitesServerEntry = await fs.stat(path.join(sitesServerOut, 'index.js'));
    assert.ok(sitesClientSetup.isFile() && sitesClientSetup.size > 0);
    assert.ok(sitesClientIndex.isFile() && sitesClientIndex.size > 0);
    assert.ok(sitesServerEntry.isFile() && sitesServerEntry.size > 0);
  });

  it('真实浏览器访问 setup.html 具备复制指令、步骤、存储、验收说明且直达看板', async () => {
    const outDir = await makeTempDir('zako-setup-browser-');
    await build({
      root: REPO_ROOT,
      configFile: path.join(REPO_ROOT, 'vite.config.ts'),
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true },
    });

    const server = await preview({
      root: REPO_ROOT,
      configFile: path.join(REPO_ROOT, 'vite.config.ts'),
      build: { outDir },
      preview: { host: '127.0.0.1', port: 0, strictPort: false },
    });
    const baseUrl = server.resolvedUrls!.local[0]!;
    const browser = await chromium.launch({ channel: 'msedge', headless: true });

    try {
      for (const viewport of [
        { width: 1280, height: 860 },
        { width: 390, height: 844 },
        { width: 320, height: 740 },
      ]) {
        const context = await browser.newContext({
          viewport,
          permissions: ['clipboard-read', 'clipboard-write'],
        });
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));

        // 1. 根路径直接进入看板
        await page.goto(baseUrl, { waitUntil: 'networkidle' });
        await page.getByRole('heading', { name: '还没有记录岗位' }).waitFor();

        // 2. 独立 setup.html 完整渲染
        const setupUrl = new URL('setup.html', baseUrl).toString();
        await page.goto(setupUrl, { waitUntil: 'networkidle' });
        await page.getByRole('heading', { name: '安装、更新或连接 ZakoJob' }).waitFor();

        const fontLoaded = await page.evaluate(async () => {
          await document.fonts.ready;
          return document.fonts.check('600 16px "MiSans VF"');
        });
        assert.equal(fontLoaded, true, `MiSans VF 应在 ${viewport.width}px 加载`);

        const noOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        );
        assert.equal(noOverflow, true, `${viewport.width}px 视口不应横向溢出`);

        const bodyText = (await page.locator('body').textContent()) ?? '';
        assert.ok(bodyText.includes('复制安装指令'));
        assert.match(bodyText, /仅发链接.*意图不明.*合并成一问/);
        assert.match(bodyText, /\/tree\/v03\/agent-sync-preview.*不能退回 main/);
        assert.match(bodyText, /邀请资料.*邮件原文.*不随岗位迁移/);
        assert.doesNotMatch(bodyText, /设置 → 连接 AI 助手/);
        assert.equal(await page.locator('[data-prompt-id="connect"]').getAttribute('data-instance-mode'), 'indexeddb');
        assert.ok(bodyText.includes('复制更新指令'));
        assert.ok(bodyText.includes('最多问 2 个通俗问题'));
        assert.ok(bodyText.includes('IndexedDB'));
        assert.ok(bodyText.includes('验收核对清单'));
        assert.ok(bodyText.includes('只能浏览网页'));
        assert.ok(bodyText.includes('同一浏览器配置'));
        assert.ok(bodyText.includes('未清理站点数据'));
        assert.ok(bodyText.includes('复用原站点实例'));
        assert.equal(bodyText.includes('不会丢失'), false);

        if (viewport.width <= 767) {
          const touchTargetsOk = await page.evaluate(() => {
            const items = [...document.querySelectorAll('.zj-setup-btn')];
            return items.every((el) => el.getBoundingClientRect().height >= 44);
          });
          assert.equal(touchTargetsOk, true, `${viewport.width}px 按钮触控高度应 >= 44px`);
        }

        // 3. 复制指令交互与反馈
        const installCard = page.locator('[data-prompt-id="install"]');
        await installCard.locator('[data-copy-prompt="install"]').click();
        const statusText = await installCard.locator('[role="status"]').textContent();
        assert.ok(
          statusText?.includes('已复制') || statusText?.includes('已帮你选中'),
          `意外复制反馈: ${statusText}`,
        );

        // 4. 已部署直达看板链接跳转至 /
        await page.locator('[data-action="open-board-hero"]').click();
        await page.getByRole('heading', { name: '还没有记录岗位' }).waitFor();
        assert.equal(pageErrors.length, 0, pageErrors.join('; '));
        await context.close();
      }
    } finally {
      await browser.close();
      server.httpServer?.close();
    }
  });

  it('AGENTS.md、README.md 与 docs/agent-setup.md 包含统一部署入口与核心约束', async () => {
    const [agentsMd, readmeMd, playbookMd] = await Promise.all([
      fs.readFile(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8'),
      fs.readFile(path.join(REPO_ROOT, 'README.md'), 'utf8'),
      fs.readFile(path.join(REPO_ROOT, 'docs/agent-setup.md'), 'utf8'),
    ]);

    for (const content of [agentsMd, readmeMd, playbookMd]) {
      assert.ok(content.includes('setup.html'));
      assert.ok(content.includes('设置 → 关于与安装引导'));
      assert.ok(content.includes('localhost:5173'));
    }

    assert.ok(agentsMd.includes('docs/agent-setup.md'));
    assert.ok(readmeMd.includes('docs/agent-setup.md'));
    assert.ok(agentsMd.includes('docs/design/DESIGN.md'));
    assert.ok(playbookMd.includes('仅浏览'));
    assert.ok(playbookMd.includes('npm run build'));
    assert.ok(playbookMd.includes('npm run sites:sync'));
    assert.ok(readmeMd.includes('npm run sites:sync -- --dry-run --json'));
  });
});
