// npx tsx tests/browser/compare-board-layout.ts
// 只使用本地隔离演示。每次重建浏览器上下文，不读个人岗位或原信。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect, type Locator, type Page } from '@playwright/test';
import { expectNoHorizontalOverflow, getPlatformFonts } from './page-helpers.ts';
import { startDemoServer } from './vite-demo-server.ts';

const output = resolve('test-results/v04-layout');
const widths = [1024, 1200, 1440, 1199, 320, 390, 430];
const cloud = 'article[data-job-id="v04-cloud"]';
const current = 'v04-cloud-n6';
const history = 'v04-cloud-n3';
type Variant = 'A' | 'B';

// 只给 A 稿加一行短表头。宽度、内边距和字号从当前行取值，重绘后同样处理。
async function showShortHeader(page: Page) {
  await page.evaluate(() => {
    const board = document.querySelector('.zj-desktop-board')!;
    const observer = new MutationObserver(() => {
      if (board.querySelector('.comparison-head')) return;
      const row = board.querySelector('.zj-desktop-card');
      if (!row) return;
      const style = getComputedStyle(row);
      const head = document.createElement('div');
      head.className = 'comparison-head';
      head.setAttribute('aria-hidden', 'true');
      const [identity, latest, actions] = ['identity', 'latest', 'actions'].map(
        column => style.getPropertyValue('--' + column + '-width'),
      );
      Object.assign(head.style, {
        display: 'grid',
        gridTemplateColumns: [identity, 'minmax(0, 1fr)', latest, actions].join(' '),
        padding: '10px ' + style.paddingRight + ' 12px ' + style.paddingLeft,
        borderInline: '1px solid transparent',
        fontSize: 'var(--zj-secondary-size)', fontWeight: 'var(--zj-font-medium)', color: 'var(--zj-muted)',
      });
      for (const text of ['岗位', '历史', '当前', '操作']) {
        const cell = document.createElement('span');
        cell.textContent = text;
        if (text === '历史') cell.style.paddingLeft = '6px';
        if (text === '操作') cell.style.textAlign = 'right';
        head.append(cell);
      }
      board.prepend(head);
    });
    observer.observe(board, { childList: true });
  });
}

async function measureLayout(page: Page, width: number) {
  const mobile = width < 768;
  const card = page.locator(cloud);
  await expectNoHorizontalOverflow(page);
  await expect(card.getByRole('region', { name: /进展时间线/ })).toHaveAttribute('aria-description', /当前.*历史/);
  await expect(card.getByRole('list', { name: /已登记的进展/ }).getByRole('listitem')).toHaveCount(6);
  await expect(card.getByRole('group', { name: /云舟智算.*研发工程师的操作/ })).toHaveCount(1);
  await expect(page.locator('article[data-job-id="v04-link"]')).toContainText('尚未登记进展');
  await expect(page.locator('article[data-job-id="v04-single"] .zj-step')).toHaveCount(1);
  await expect(page.locator('article[data-job-id="v04-plain"] .zj-invitation-btn')).toHaveCount(0);
  await expect(page.locator('.zj-workspace-calendar')).toHaveCount(width >= 1200 ? 1 : 0);
  if (width >= 1200) {
    const grid = (await page.locator('.zj-workspace-calendar .zj-cal-grid').boundingBox())!;
    const agenda = (await page.locator('.zj-workspace-calendar .zj-cal-agenda').boundingBox())!;
    assert.ok(grid.y + grid.height <= agenda.y);
  }
  const font = await getPlatformFonts(page, cloud + (mobile ? ' .zj-mobile-company' : ' .zj-company-name'));
  assert.ok(font.families.some(family => /MiSans/i.test(family)));
  const layout = await page.locator('.zj-jobs-section').evaluate(root => {
    const targets = [...root.querySelectorAll('button, a')].filter(el => el.getClientRects().length);
    const minTarget = Math.min(...targets.map(el => {
      const { width, height } = el.getBoundingClientRect();
      return Math.min(width, height);
    }));
    // 非可见的历史也应能滚入视口，且文字、编辑和信封不能互相覆盖。
    const rows = [...root.querySelectorAll('article')].map(row => {
      const latest = row.querySelector('.zj-step[aria-current="step"], .zj-collection-empty, .zj-mobile-empty-steps')!;
      const { left, right } = latest.getBoundingClientRect();
      const wrap = row.querySelector('.zj-timeline-wrap')?.getBoundingClientRect();
      const actions = row.querySelector('.zj-desktop-actions')?.getBoundingClientRect();
      const errors: string[] = [];
      if (wrap && (left < wrap.left - 1 || right > wrap.right + 1)) {
        errors.push('当前节点被裁切');
      }
      if (actions && wrap && actions.left < wrap.right - 1) errors.push('操作区覆盖轨道');
      for (const item of row.querySelectorAll('.zj-step')) {
        const edit = item.querySelector('.zj-step-btn');
        const open = item.querySelector('.zj-invitation-btn');
        if (edit && open) {
          const a = edit.getBoundingClientRect(), b = open.getBoundingClientRect();
          if (a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top) {
            errors.push('编辑与信封重叠');
          }
        }
        const bounds = item.getBoundingClientRect();
        for (const label of item.querySelectorAll('.zj-step-title, .zj-step-time, .zj-invitation-btn')) {
          const box = label.getBoundingClientRect();
          if (box.left < bounds.left - 1 || box.right > bounds.right + 1 ||
              label.scrollWidth > label.clientWidth + 1 || label.scrollHeight > label.clientHeight + 1) {
            errors.push('节点内容越界');
          }
        }
      }
      return { jobId: row.dataset.jobId, grouped: !!row.closest('.zj-company-group'), x: left, errors };
    });
    const top = root.querySelector('article')!.getBoundingClientRect().top;
    return { rows, minTarget, top, pageWidth: document.documentElement.scrollWidth };
  });
  assert.equal(layout.rows.length, 7);
  assert.deepEqual(layout.rows.filter(row => row.errors.length), []);
  assert.equal(layout.rows.filter(row => row.grouped).length, 2);
  const positions = layout.rows.map(row => row.x);
  const spread = Math.max(...positions) - Math.min(...positions);
  if (mobile) assert.ok(layout.minTarget >= 44, JSON.stringify(layout));
  else assert.ok(spread < 1, JSON.stringify(layout.rows));
  return { ...layout, spread: mobile ? null : spread, fonts: font.families };
}

// 从轨道入口按 Tab 前进，取真实焦点，避免用目标.focus() 掩盖不可达的按钮。
async function tabTo(page: Page, rail: Locator, target: Locator) {
  await rail.focus();
  for (let count = 1; count <= 20; count++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate(el => el === document.activeElement)) return count;
  }
  throw new Error('Tab 无法到达 ' + target);
}

async function exerciseBoard(page: Page, prefix: string, mobile: boolean) {
  const card = page.locator(cloud);
  const rail = card.locator('.zj-timeline-wrap');
  const latest = rail.locator('.zj-step[aria-current="step"]');
  const first = rail.locator(`li[data-step-id="${history}"]`);
  const mail = first.locator('.zj-invitation-btn');
  const edit = first.locator('.zj-step-btn');
  const mark = card.locator('[data-action="complete-interview"]');
  const dialog = page.locator('dialog[open]');
  const activations: string[] = [];
  await page.exposeFunction('recordCardHit', (hit: string) => activations.push(hit));
  await page.evaluate(() => {
    document.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLElement>('article button');
      if (!button) return;
      const { action, stepId, targetStepId } = button.dataset;
      const jobId = button.closest('article')!.dataset.jobId;
      const report = (window as Window & { recordCardHit?: (hit: string) => void }).recordCardHit;
      report?.([jobId, stepId || targetStepId, action].join('/'));
    }, true);
  });
  const targets = [
    'v04-cloud/' + history + '/open-invitation',
    'v04-cloud/' + history + '/edit-step',
    'v04-cloud/' + current + '/complete-interview',
  ];

  // 1. 查找当前场次与来源时间，不激活编辑。
  const time = latest.locator('.zj-step-time');
  await expect(latest).toHaveAttribute('data-step-id', current);
  await expect(latest).toContainText('四面 · 待面试');
  await expect(time).toContainText('11月27日 周五 10:00');
  await expect(time.locator('.zj-time-note')).toHaveText('原 2026-11-26 18:00 America/Los_Angeles');
  await expect(time).toHaveCSS('font-size', mobile ? '17px' : '15px');
  await expect(time).toHaveCSS('font-weight', '650');
  await expect(latest.locator('.zj-invitation-btn')).toHaveAccessibleName(/云舟智算.*四面.*10:00.*邀请/);
  const timeTabs = await tabTo(page, rail, latest.locator('.zj-step-btn'));
  const localTime = await time.innerText();
  assert.deepEqual(activations, []);

  // 2. 信封与编辑同属一面，只有信封能打开这封历史邀请。
  await expect(first).toContainText('一面 · 已通过');
  await expect(mail).toHaveAccessibleName(/云舟智算.*一面.*09:30.*邀请/);
  const mailTabs = await tabTo(page, rail, mail);
  const historyOffset = await rail.evaluate(el => el.scrollLeft);
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText('请准备一份项目介绍');
  await expect(dialog.getByText('进入面试', { exact: true })).toHaveCount(0);
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: resolve(output, prefix + '-history.png') });
  await page.keyboard.press('Escape');
  await expect(mail).toBeFocused();
  await expect(dialog).toHaveCount(0);
  assert.equal(await rail.evaluate(el => el.scrollLeft), historyOffset);
  await expect(mark).toHaveAttribute('data-target-step-id', current);
  assert.deepEqual(activations, targets.slice(0, 1));

  // 3. 编辑相同节点，核对原时间和已通过，改时后焦点和主动作仍指向各自对象。
  const editTabs = await tabTo(page, rail, edit);
  if (mobile) await edit.tap();
  else await edit.click();
  await expect(dialog).toHaveCount(1);
  await expect(dialog.locator('[name="date"]')).toHaveValue('2026-11-20');
  await expect(dialog.locator('[name="clock"]')).toHaveValue('09:30');
  await expect(dialog.locator('[name="interviewStatus"]')).toHaveValue('inferred');
  await dialog.locator('[name="clock"]').fill('09:45');
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(first).toContainText('09:45');
  await expect(first).toContainText('一面 · 已通过');
  await expect(edit).toBeFocused();
  await expect(mark).toHaveAttribute('data-target-step-id', current);
  assert.deepEqual(activations, targets.slice(0, 2));
  const feedback = page.locator('.zj-feedback-banner[data-tone="saved"]');
  await expect(feedback).toBeVisible();
  const position = () => card.evaluate(el => el.getBoundingClientRect().top + window.scrollY);
  const savedTop = await position();
  await feedback.locator('.zj-feedback-dismiss').click();
  await expect(feedback).toBeHidden();
  const feedbackShift = Math.abs(await position() - savedTop);
  assert.ok(feedbackShift < 1);

  // 4. 先验证主动作的键盘可达性，再把轨道滚回一面，直接在卡面标记四面。
  const priorSteps = await rail.locator('li:not(:last-child)').allTextContents();
  const markTabs = await tabTo(page, rail, mark);
  await expect(mark).toHaveAccessibleName(/标记四面已面/);
  await tabTo(page, rail, edit);
  const markOffset = await rail.evaluate(el => el.scrollLeft);
  assert.ok(markOffset < 0);
  if (mobile) await mark.tap();
  else await mark.click();
  await expect(latest).toContainText('四面 · 已面');
  await expect(card.locator('.zj-card-quick-actions :focus')).toHaveCount(1);
  const focusAfterMark = await card.locator(':focus').getAttribute('aria-label');
  assert.deepEqual(activations, targets);
  await expect(dialog).toHaveCount(0);

  const beforeRefresh = await card.elementHandle();
  assert.ok(beforeRefresh);
  await page.locator('[data-action="refresh-board"]').click();
  await beforeRefresh.waitForElementState('hidden');
  await expect(latest).toContainText('四面 · 已面');
  assert.deepEqual(await rail.locator('li:not(:last-child)').allTextContents(), priorSteps);
  await expectNoHorizontalOverflow(page);
  return {
    localTime, historyOffset, markOffset, feedbackShift, focusAfterMark, activations,
    unexpectedActivations: activations.filter((hit, i) => hit !== targets[i]),
    tabCounts: { timeTabs, mailTabs, editTabs, markTabs },
  };
}

async function run(page: Page, baseUrl: string, width: number, variant: Variant) {
  const prefix = width + '-' + variant;
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-11-27T01:00:00Z'));
  await page.goto(new URL('schedule-demo.html?scene=invitations&view=board', baseUrl).href);
  await page.locator(cloud).waitFor();
  // 两稿都隐藏演示场景工具条，工作台样式及交互原样保留。
  await page.addStyleTag({ content: '.zj-schedule-demo-bar { display:none }' });
  if (variant === 'A') await showShortHeader(page);
  await page.getByRole('button', { name: '按公司分组' }).click();
  const group = page.locator('[data-action="toggle-company-group"][data-company-key="云舟智算"]');
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator(cloud)).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  const capture = async (state: string) => {
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('.comparison-head')).toHaveCount(variant === 'A' ? 1 : 0);
    await page.screenshot({ path: resolve(output, prefix + '-' + state + '.png'), fullPage: width >= 768 });
  };
  await capture('collapsed');
  await group.press('Enter');
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await expect(group).toBeFocused();
  await page.mouse.move(0, 0);
  await capture('board');
  const layout = await measureLayout(page, width);
  // 单独核对当前邀请的长链接、改期原信与主机，禁止访问示例会议页。
  const mail = page.locator(cloud + ' .zj-step[aria-current="step"] .zj-invitation-btn');
  await mail.click();
  const invitation = page.getByRole('dialog', { name: '面试邀请' });
  await expect(invitation.locator('[data-action="join-interview"]')).toBeVisible();
  await expect(invitation).toContainText('meet.example.com');
  await expect(invitation.locator('.zj-invitation-message')).toHaveCount(2);
  assert.ok(await invitation.locator('.zj-invitation-body').evaluate(el => el.scrollWidth <= el.clientWidth));
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: resolve(output, prefix + '-current.png') });
  await page.keyboard.press('Escape');
  await expect(mail).toBeFocused();
  const tasks = await exerciseBoard(page, prefix, width < 768);
  assert.deepEqual(errors, []);
  console.log(prefix, layout.top, layout.spread, tasks.activations);
  return { width, variant, layout, tasks };
}

await mkdir(output, { recursive: true });
const server = await startDemoServer();
try {
  const browser = await chromium.launch({ channel: 'msedge' });
  try {
    const runs: Awaited<ReturnType<typeof run>>[] = [];
    for (const width of widths) {
      for (const variant of [1024, 1200, 1440].includes(width) ? ['A', 'B'] as const : ['B'] as const) {
        const page = await browser.newPage({
          viewport: { width, height: width < 768 ? 844 : 900 },
          hasTouch: width < 768, reducedMotion: 'reduce', timezoneId: 'Asia/Shanghai',
        });
        try {
          const result = await run(page, server.baseUrl, width, variant);
          const paired = runs.find(item => item.width === width);
          if (paired) {
            assert.deepEqual(paired.layout.rows, result.layout.rows);
            assert.deepEqual(paired.tasks, result.tasks);
          }
          runs.push(result);
        } finally {
          await page.context().close();
        }
      }
    }
    await writeFile(resolve(output, 'measurements.json'), JSON.stringify({
      method: 'Playwright / Edge, fictional in-memory demo, no human participants',
      revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      browser: browser.version(), runs,
    }, null, 2) + '\n');
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
