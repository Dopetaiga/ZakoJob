/** 正式工作台 + 隔离演示存储。测试使用虚构地址，不访问会议链接。 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it, type TestContext } from 'node:test';
import { expect, type Locator, type Page } from '@playwright/test';
import { startIdbBoard, type IdbBoard } from './harness-idb.ts';

const today = '2026-11-27';
const second = 'v04-pair-n2';
const fourth = 'v04-cloud-n6';
const envelope = (scope: Page | Locator, step: string) =>
  scope.locator(`[data-action="open-invitation"][data-step-id="${step}"]`);
const locate = (scope: Page | Locator, step: string) =>
  scope.locator(`[data-action="locate-schedule-event"][data-step-id="${step}"]`);
const panel = (page: Page) => page.locator('dialog.zj-invitation-dialog[open]');

async function screenshot(page: Page, name: string) {
  const dir = process.env.ZJ_DEMO_SCREENSHOT_DIR;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `invitations-${page.viewportSize()!.width}-${name}.png`) });
}

async function checkEntries(scope: Locator, width: number) {
  const buttons = scope.locator('[data-action="open-invitation"]');
  await expect(envelope(scope, second)).toHaveAccessibleName(/查看云舟智算(?=.*推理引擎工程师)(?=.*技术面).*16:30.*邀请/);
  const entries = await buttons.evaluateAll(els => els.map(button => {
    const target = button.parentElement!.querySelector<HTMLButtonElement>('[data-action="locate-schedule-event"]')!;
    const a = target.getBoundingClientRect();
    const b = button.getBoundingClientRect();
    return {
      node: target.dataset.stepId,
      paired: target.parentElement === button.parentElement &&
        target.dataset.jobId === button.getAttribute('data-job-id') &&
        target.dataset.stepId === button.getAttribute('data-step-id'),
      separate: a.bottom <= b.top || a.right <= b.left,
      size: Math.min(a.width, a.height, b.width, b.height),
      overflow: target.scrollWidth - target.clientWidth,
    };
  }));
  assert.ok(entries.length >= 3);
  for (const entry of entries) {
    assert.ok(entry.paired && entry.separate && entry.size >= 44 && entry.overflow <= 1,
      `${width}px 定位与信封的触控范围异常 ${JSON.stringify(entry)}`);
  }
  assert.equal(await scope.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await expect(envelope(scope, 'v04-plain-n2')).toHaveCount(0);
  await expect(envelope(scope, 'v04-offer-n2')).toHaveCount(0);
}

async function checkSelectedDate(calendar: Locator) {
  await expect(calendar.locator('.zj-cal-cell.is-selected')).toHaveAttribute('data-date', today);
  await expect(calendar.locator('.zj-schedule-event-time')).toHaveText(['10:00', '13:30', '16:30']);
  const lines = await calendar.locator('.zj-schedule-event-track').evaluateAll(els =>
    els.map(el => {
      const { x, top, bottom } = el.getBoundingClientRect();
      return { x, top, bottom };
    }));
  assert.equal(lines.length, 3);
  for (const [i, line] of lines.entries()) {
    assert.equal(line.x, lines[0].x);
    if (i) assert.equal(line.top, lines[i - 1].bottom);
  }
}

async function readSecondInterview(page: Page, scope: Locator) {
  const trigger = envelope(scope, second);
  await locate(scope, second).focus();
  await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();
  const position = () => page.evaluate(() => [
    window.scrollY, document.querySelector('.zj-st-scroller')?.scrollLeft,
    document.querySelector('.zj-workspace-calendar')?.scrollTop,
  ]);
  const before = await position();
  await page.keyboard.press('Enter');
  await expect(panel(page).locator('.zj-invitation-text')).toContainText('同轮加试');
  await expect(panel(page)).not.toContainText('榆树厅');
  await expect(panel(page).locator('[data-action="join-interview"]')).toBeVisible();
  await expect(page.locator('.is-located')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  assert.deepEqual(await position(), before);
}

describe('面试邀请与日程定位', () => {
  let board: IdbBoard;
  before(async () => { board = await startIdbBoard(); });
  after(async () => { await board?.close(); });

  async function openDemo(t: TestContext, width: number) {
    const { page, context, errors } = await board.newPage({ width, height: width < 768 ? 844 : 920 });
    t.after(async () => {
      await context.close();
      assert.deepEqual(errors, []);
    });
    page.setDefaultTimeout(6000);
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Shanghai' });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === new URL(board.baseUrl).origin && !url.pathname.startsWith('/api/')) return route.continue();
      errors.push('演示页发生站点 API 或外部请求');
      return route.abort();
    });
    await page.goto(new URL('schedule-demo.html?scene=invitations', board.baseUrl).href);
    await page.locator('.zj-board-controls').waitFor();
    await page.evaluate(() => document.fonts.ready);
    return page;
  }

  for (const width of [320, 390, 430, 1024, 1199, 1200, 1440]) {
    it(`${width}px 三视图及右栏的信封各自可达，键盘关闭保留窗口和选中日`, async t => {
      const page = await openDemo(t, width);
      const sidebar = page.locator('.zj-workspace-calendar');
      if (width >= 1200) {
        await page.locator('[data-action="toggle-group-by-company"]').click();
        const group = page.locator('.zj-company-group-header');
        await expect(group).toHaveAttribute('aria-expanded', 'false');
        await checkSelectedDate(sidebar);
        await checkEntries(sidebar, width);
        await readSecondInterview(page, sidebar);
        await expect(group).toHaveAttribute('aria-expanded', 'false');
        await screenshot(page, 'sidebar');
      } else {
        await expect(sidebar).toHaveCount(0);
      }

      await page.locator('[data-page="schedule"]').click();
      const agenda = page.locator('.zj-agenda-section');
      await expect(agenda.locator('h2')).toHaveCount(0);
      await expect(agenda.locator('.zj-agenda-row.is-interview')).toHaveCount(5);
      await expect(locate(agenda, 'v04-cloud-n3')).toHaveCount(0);
      await expect(locate(agenda, fourth).locator('.zj-agenda-time')).toHaveCSS('font-size', width < 768 ? '17px' : '15px');
      await checkEntries(agenda, width);
      await readSecondInterview(page, agenda);
      await screenshot(page, 'agenda');

      await page.locator('[data-schedule-view="calendar"]').click();
      const calendar = page.locator('.zj-calendar-view');
      await checkSelectedDate(calendar);
      await checkEntries(calendar, width);
      await readSecondInterview(page, calendar);
      await checkSelectedDate(calendar);
      await screenshot(page, 'calendar');
      await calendar.locator('[data-date="2026-11-28"]').click();
      await envelope(calendar, 'v04-single-n1').click();
      await expect(panel(page)).toContainText('墨石园区');
      await expect(panel(page)).not.toContainText('00:00');
      await page.keyboard.press('Escape');
      await expect(calendar.locator('.zj-cal-cell.is-selected')).toHaveAttribute('data-date', '2026-11-28');

      await page.locator('[data-schedule-view="timeline"]').click();
      const axis = page.locator('.zj-schedule-timeline-view');
      await checkEntries(axis, width);
      await expect(locate(axis, second).locator('.zj-st-node-clock')).toHaveCSS('white-space', 'nowrap');
      await expect(locate(axis, fourth).locator('.zj-schedule-time-note')).toHaveText(/America\/Los_Angeles/);
      await axis.evaluate(el => el.scrollIntoView({ block: 'start' }));
      await screenshot(page, 'timeline');
      await readSecondInterview(page, axis);
    });
  }

  it('同日同名两场分别打开，点击安排跨筛选展开公司、定位第二场并返回原筛选', async t => {
    const page = await openDemo(t, 1200);
    await page.locator('[data-action="toggle-group-by-company"]').click();
    const filter = page.locator('[data-category="offer"]');
    await filter.click();
    const group = page.locator('.zj-company-group-header');
    for (const view of ['sidebar', 'agenda', 'calendar', 'timeline']) {
      if (view !== 'sidebar') {
        await page.locator('[data-page="schedule"]').click();
        await page.locator(`[data-schedule-view="${view}"]`).click();
      }
      const scope = page.locator(view === 'sidebar' ? '.zj-workspace-calendar' : '.zj-schedule-page');
      await envelope(scope, 'v04-pair-n1').click();
      await expect(panel(page)).toContainText('榆树厅');
      await expect(panel(page).locator('[data-action="join-interview"]')).toHaveCount(0);
      await panel(page).locator('[data-action="close-invitation"]').click();
      await envelope(scope, second).click();
      await expect(panel(page)).toContainText('同轮加试');
      await page.keyboard.press('Escape');
      await expect(envelope(scope, second)).toBeFocused();
      if (view === 'sidebar') await expect(filter).toHaveAttribute('aria-pressed', 'true');
      const target = locate(scope, second);
      if (view === 'agenda' || view === 'timeline') await target.press('Enter');
      else await target.click();
      const step = page.locator(`.zj-step.is-located[data-step-id="${second}"]`);
      await expect(step.locator('[data-action="edit-step"]')).toBeFocused();
      await expect(panel(page)).toHaveCount(0);
      await expect(group).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('[data-category="all"]')).toHaveAttribute('aria-pressed', 'true');
      await page.locator('[data-action="restore-filter"]').click();
      await expect(filter).toHaveAttribute('aria-pressed', 'true');
    }
  });

  it('日期轴保留已通过、已面和已结束的邀请，横向回看不改变当前动作', async t => {
    const page = await openDemo(t, 320);
    const boardCard = page.locator('.zj-mobile-card[data-job-id="v04-cloud"]');
    await expect(boardCard.getByRole('button', { name: /四面已面/ })).toBeVisible();
    await page.locator('[data-page="schedule"]').click();
    await page.locator('[data-schedule-view="timeline"]').click();
    const axis = page.locator('.zj-st-scroller');
    await expect(envelope(axis, 'v04-ended-n1')).toHaveCount(0);
    await page.locator('[data-action="timeline-toggle-ended"]').click();
    for (const [id, status] of [['v04-cloud-n3', '已通过'], ['v04-completed-n1', '已面'], ['v04-ended-n1', '已结束']]) {
      const button = envelope(axis, id);
      await button.focus();
      await button.press('Space');
      await expect(panel(page).locator('.zj-invitation-summary')).toContainText(status);
      await expect(panel(page).locator('.zj-invitation-text')).toBeVisible();
      await expect(panel(page).locator('[data-action="join-interview"]')).toHaveCount(0);
      if (id === 'v04-cloud-n3') await screenshot(page, 'history');
      await page.keyboard.press('Escape');
      await expect(button).toBeFocused();
    }
    await page.locator('[data-action="timeline-prev-range"]').click();
    await envelope(axis, 'v04-cloud-n3').focus();
    const range = await page.locator('.zj-st-range').innerText();
    const offset = await axis.evaluate(el => el.scrollLeft);
    assert.ok(offset > 0);
    await envelope(axis, 'v04-cloud-n3').press('Enter');
    await expect(panel(page)).toContainText('一面邀请');
    await page.keyboard.press('Escape');
    await page.locator('[data-page="board"]').click();
    await expect(boardCard.getByRole('button', { name: /四面已面/ })).toBeVisible();
    await page.locator('[data-page="schedule"]').click();
    await expect(page.locator('.zj-st-range')).toHaveText(range);
    await expect.poll(() => axis.evaluate(el => el.scrollLeft)).toBe(offset);
  });

  it('跨日改期只移动原节点，清除邀请后焦点回到原安排，重置场景恢复样例', async t => {
    const page = await openDemo(t, 1440);
    const sidebar = page.locator('.zj-workspace-calendar');
    await envelope(sidebar, fourth).click();
    await expect(panel(page).locator('.zj-invitation-message')).toHaveCount(2);
    await expect(panel(page).locator('.zj-invitation-time')).toHaveText('2026-11-27 10:00');
    await screenshot(page, 'detail');
    await page.keyboard.press('Escape');
    await page.locator(`[data-action="edit-step"][data-step-id="${fourth}"]`).click();
    const edit = page.locator('dialog[open]');
    await edit.getByLabel('日期（可选）').fill(today);
    await expect(edit.getByLabel('保留当前会议入口')).toBeVisible();
    await expect(edit.getByLabel('保留当前会议入口')).not.toBeChecked();
    await edit.getByRole('button', { name: '保存修改' }).click();
    await expect(edit).toHaveCount(0);
    await expect(locate(sidebar, fourth)).toHaveCount(0);
    await sidebar.locator('[data-date="2026-11-28"]').click();
    await expect(locate(sidebar, fourth)).toContainText('10:00');
    await page.locator('[data-page="schedule"]').click();
    const scope = page.locator('.zj-schedule-page');
    await expect(locate(scope, fourth)).toContainText('11月28日');
    await page.locator('[data-schedule-view="calendar"]').click();
    await expect(locate(scope, fourth)).toHaveCount(1);
    await page.locator('[data-schedule-view="timeline"]').click();
    await expect(locate(scope, fourth)).toHaveCount(1);
    await expect(envelope(scope.locator('.zj-st-day-cell[data-date="2026-11-28"]'), fourth)).toHaveCount(1);
    await envelope(scope, fourth).click();
    await expect(panel(page)).toContainText('会议入口待核对');
    await expect(panel(page).locator('.zj-invitation-message')).toHaveCount(2);
    await expect(panel(page).locator('[data-action="join-interview"]')).toHaveCount(0);
    page.once('dialog', d => d.accept());
    await panel(page).locator('[data-action="clear-invitation"]').click();
    await expect(locate(scope, fourth)).toBeFocused();
    await expect(envelope(scope, 'v04-cloud-n3')).toHaveCount(1);
    for (const view of ['timeline', 'calendar', 'agenda']) {
      await page.locator(`[data-schedule-view="${view}"]`).click();
      await expect(envelope(scope, fourth)).toHaveCount(0);
      await expect(locate(scope, fourth)).toHaveCount(1);
    }
    await page.locator('[data-page="board"]').click();
    await expect(envelope(sidebar, fourth)).toHaveCount(0);
    await expect(locate(sidebar, fourth)).toHaveCount(1);
    await page.locator('[data-action="reset-scene"]').click();
    await expect(envelope(sidebar, fourth)).toBeVisible();
    await checkSelectedDate(sidebar);
  });
});
