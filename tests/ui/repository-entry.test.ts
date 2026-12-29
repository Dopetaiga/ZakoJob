/**
 * 仓库入口契约测试（README.md、AGENTS.md、docs/agent-setup.md）：
 * - 首屏入口（支持仅给 GitHub URL 及含斜线分支如 /tree/v03/agent-sync-preview）；
 * - 按链接指定同一分支/提交核对来源与版本，不默默用 main；
 * - 无上下文最少 1 问定意图、有上下文直入剧本、全程最多 2 问；
 * - 链接绝不视为发布、开通邮箱、写入或自动任务授权；
 * - 安装完成主动指出「设置 → 连接 AI 助手」，涉及时区明确确认用户 IANA 时区。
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
  it('README 首屏向首次来访者和读仓库助手展示入口、同分支读取与零越权边界', async () => {
    const readme = await fs.readFile(path.join(REPO_ROOT, 'README.md'), 'utf8');
    const picIndex = readme.indexOf('<picture>');
    assert.ok(picIndex > 0, 'README 应包含首屏截图');
    const firstScreen = readme.slice(0, picIndex);

    assert.ok(firstScreen.includes('AGENTS.md'), '首屏应指向 AGENTS.md');
    assert.ok(firstScreen.includes('docs/agent-setup.md'), '首屏应指向部署剧本');
    assert.ok(firstScreen.includes('setup.html'), '首屏应保留安装引导页入口');
    assert.ok(firstScreen.includes('设置 → 连接 AI 助手'), '首屏应指出连接 AI 助手入口');
    assert.ok(
      firstScreen.includes('/tree/v03/agent-sync-preview'),
      '首屏应明示支持含斜线分支的链接',
    );
    assert.ok(firstScreen.includes('同一分支'), '首屏应要求按链接指定的同一分支或提交读取');
    assert.ok(firstScreen.includes('main'), '首屏应明示不默默改用 main');
    assert.ok(firstScreen.includes('最多 2 问'), '首屏应约束全程最多 2 问');
    assert.ok(
      firstScreen.includes('发布') &&
        firstScreen.includes('开通邮箱') &&
        firstScreen.includes('写入') &&
        firstScreen.includes('自动任务授权'),
      '首屏应明确链接不等于发布、开通邮箱、写入或自动任务授权',
    );
  });

  it('AGENTS.md 与 docs/agent-setup.md 覆盖同分支核对、意图 1 问/全程最多 2 问、连接入口与用户时区确认', async () => {
    const [agentsMd, setupMd] = await Promise.all([
      fs.readFile(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8'),
      fs.readFile(path.join(REPO_ROOT, 'docs/agent-setup.md'), 'utf8'),
    ]);

    for (const [name, content] of [
      ['AGENTS.md', agentsMd],
      ['docs/agent-setup.md', setupMd],
    ] as const) {
      assert.ok(
        content.includes('/tree/v03/agent-sync-preview'),
        `${name} 应举例含斜线分支 URL`,
      );
      assert.ok(content.includes('同一分支'), `${name} 应要求从同一分支/提交读取`);
      assert.ok(content.includes('main'), `${name} 应禁止默默改用 main`);
      assert.ok(
        content.includes('最少 1 问') && content.includes('最多 2 问'),
        `${name} 应要求无上下文最少 1 问、全程最多 2 问`,
      );
      assert.ok(
        content.includes('了解项目') && content.includes('接入已有看板'),
        `${name} 应列出常见意图选项`,
      );
      assert.ok(
        content.includes('发布') &&
          content.includes('开通邮箱') &&
          content.includes('写入') &&
          content.includes('自动任务'),
        `${name} 应声明链接不是发布/开通邮箱/写入/自动任务授权`,
      );
      assert.ok(
        content.includes('设置 → 连接 AI 助手'),
        `${name} 应在安装完成后主动指出「设置 → 连接 AI 助手」`,
      );
      assert.ok(
        content.includes('IANA 时区') &&
          content.includes('站点') &&
          content.includes('服务器') &&
          content.includes('Agent 主机'),
        `${name} 应要求明确确认用户 IANA 时区且不得用站点/服务器/Agent 主机默认时间代替`,
      );
    }
  });
});
