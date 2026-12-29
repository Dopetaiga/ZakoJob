/**
 * 仓库入口契约测试（README.md、AGENTS.md、docs/agent-setup.md）：
 * 聚焦入口引用、同分支读取、提问上限、非授权红线、连接入口与时区边界，避免过细的措辞耦合。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(
  fileURLToPath(new URL('../../', import.meta.url)),
);

describe('仓库入口与单链接引导契约（README / AGENTS / agent-setup）', () => {
  it('README 首屏向首次来访者和读仓库助手暴露关键入口与非授权边界', async () => {
    const readme = await fs.readFile(path.join(REPO_ROOT, 'README.md'), 'utf8');
    const picIndex = readme.indexOf('<picture>');
    assert.ok(picIndex > 0, 'README 应包含首屏截图');
    const firstScreen = readme.slice(0, picIndex);

    assert.ok(firstScreen.includes('AGENTS.md'));
    assert.ok(firstScreen.includes('docs/agent-setup.md'));
    assert.ok(firstScreen.includes('setup.html'));
    assert.ok(firstScreen.includes('设置 → 关于与安装引导'));
    assert.match(firstScreen, /\/tree\/[^)\s`]+/);
    assert.match(firstScreen, /main/);
    assert.match(firstScreen, /最多[^\n]*2/);
    assert.match(firstScreen, /发布.*邮箱.*写入.*自动/);
  });

  it('AGENTS.md 与 docs/agent-setup.md 保留分支读取、2 问上限、连接入口与显示/来源时区边界', async () => {
    const [agentsMd, setupMd] = await Promise.all([
      fs.readFile(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8'),
      fs.readFile(path.join(REPO_ROOT, 'docs/agent-setup.md'), 'utf8'),
    ]);

    for (const [name, content] of [
      ['AGENTS.md', agentsMd],
      ['docs/agent-setup.md', setupMd],
    ] as const) {
      assert.match(content, /\/tree\/[^)\s`]+/, `${name} 应涵盖含斜线分支链接`);
      assert.ok(content.includes('main'), `${name} 应明示不默默回退 main`);
      assert.match(content, /最多\s*2\s*问/, `${name} 应保持全程最多 2 问`);
      assert.match(content, /合并/, `${name} 应在先问意图后将剩余运行方式合并为 1 问`);
      assert.match(content, /发布.*邮箱.*写入.*自动/, `${name} 应明确链接非授权`);
      assert.ok(content.includes('设置 → 关于与安装引导'), `${name} 应主动指出连接入口`);
      assert.match(content, /显示时区.*来源时区|来源时区.*显示时区/, `${name} 应区分显示时区与来源时区`);
      assert.match(content, /源时区.*保留|保留.*源时区/, `${name} 应保留通知自带可验证源时区`);
      assert.match(content, /站点.*服务器.*Agent\s*主机/, `${name} 应禁止用站点/服务器/Agent 主机默认时间代替`);
    }

    const readme = await fs.readFile(path.join(REPO_ROOT, 'README.md'), 'utf8');
    for (const content of [readme, agentsMd, setupMd]) {
      assert.doesNotMatch(content, /设置 → 连接 AI 助手/);
      assert.match(content, /设置 → 隐私/);
      assert.match(content, /邀请资料.*邮件原文/);
      assert.match(content, /备份.*不.*邀请|邀请.*不.*迁移/);
      assert.match(content, /改期.*原节点/);
    }
    assert.match(setupMd, /git clone --branch v03\/agent-sync-preview/);
    assert.match(setupMd, /未知平台/);
    assert.ok(agentsMd.includes('docs/agent-setup.md'));
    assert.ok(setupMd.includes('AGENTS.md'));
  });
});
