// 边界样本（长公司名、长职位、6 轮节点）在手机与桌面宽度下的溢出与最新起点检查。
import { test, expect, type Locator, type Page } from '@playwright/test';
import { startDemoServer, type DemoServer } from './vite-demo-server';
import { expectNoHorizontalOverflow } from './page-helpers';

let server: DemoServer;

test.use({ timezoneId: 'Asia/Shanghai' });

test.beforeAll(async () => {
  server = await startDemoServer();
});

test.afterAll(async () => {
  await server.close();
});

function board(page: Page, mode: 'expand' | 'swipe'): Locator {
  return page.locator('#demo-app .zj-mobile-board').nth(mode === 'expand' ? 0 : 1);
}

async function expectSeparatedJobs(cards: Locator, desktop: boolean): Promise<void> {
  const rows = await cards.evaluateAll(items =>
    items.map(item => {
      const { top, bottom, height } = item.getBoundingClientRect();
      return { top, bottom, height };
    }),
  );
  expect(rows.length).toBeGreaterThan(1);
  for (const [i, row] of rows.entries()) {
    if (desktop) expect(row.height).toBeGreaterThanOrEqual(132);
    if (i) expect(row.top - rows[i - 1]!.bottom).toBeGreaterThanOrEqual(12);
  }
}

test('清单在宽桌面对齐最新进展，收窄后底栏不遮住末行操作', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await page.goto(new URL('schedule-demo.html?scene=dense-month', server.baseUrl).href);
  await page.locator('.zj-desktop-card').first().waitFor();
  const avatar = page.locator('.zj-app-brand-wrap img');
  await expect(avatar).toHaveAttribute('alt', '');
  await avatar.evaluate((image: HTMLImageElement) => image.decode());
  await expect(avatar).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1440, 1366, 1200, 1024, 768]) {
    await page.setViewportSize({ width, height: 920 });
    await expect(page.locator('.zj-workspace-calendar')).toHaveCount(width >= 1200 ? 1 : 0);
    await expectSeparatedJobs(page.locator('.zj-desktop-card'), true);
    await expect(page.locator('.zj-list-columns')).toHaveCount(0);
    const positions = await page.locator('.zj-desktop-card .zj-step[data-current]').evaluateAll(
      steps => steps.map(step => step.getBoundingClientRect().left),
    );
    expect(positions.length).toBeGreaterThan(2);
    expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(1);
    await expectNoHorizontalOverflow(page);
  }

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 760 });
    // 上一轮会验证滚动位置恢复，检查下一种宽度的顶栏前先回到页首。
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(avatar).toBeInViewport();
    const more = page.locator('.zj-mobile-card .zj-more-btn').last();
    await more.waitFor();
    await expectSeparatedJobs(page.locator('.zj-mobile-card'), false);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const nav = await page.locator('.zj-view-nav').boundingBox();
    const button = await more.boundingBox();
    expect(nav!.y + nav!.height).toBeCloseTo(760, 0);
    expect(button!.y + button!.height).toBeLessThanOrEqual(nav!.y);
    await more.click({ trial: true });
    await expectNoHorizontalOverflow(page);
    const previous = await page.evaluate(() => window.scrollY);
    expect(previous).toBeGreaterThan(0);
    await page.locator('[data-page="schedule"]').click();
    for (const view of ['agenda', 'timeline', 'calendar']) {
      await page.locator(`[data-schedule-view="${view}"]`).click();
      await expect(page.locator('.zj-schedule-switcher')).toBeInViewport();
    }
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.locator('.zj-view-tab[data-page="board"]').click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(previous);
  }
});

test('长轨道默认完整展示最近两轮，边缘不露残缺的日期、时区和圆点', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(new URL('schedule-demo.html?scene=invitations&view=board', server.baseUrl).href);
  for (const width of [390, 320, 430, 768, 1024, 1199, 1200, 1440]) {
    await page.setViewportSize({ width, height: 860 });
    const board = page.locator(width < 768 ? '.zj-mobile-board' : '.zj-desktop-board');
    const cloud = board.locator('article[data-job-id="v04-cloud"]');
    const rail = cloud.locator('.zj-timeline-wrap');
    await rail.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const thirdTime = rail.locator('li[data-step-id="v04-cloud-n5"] .zj-step-time');
    await expect(thirdTime).toContainText('11月25日');
    await expect(thirdTime.locator('.zj-time-note')).toContainText('Europe/London');
    const readEdges = () => board.locator('article:is([data-job-id="v04-cloud"], [data-job-id="v04-pair"]) .zj-timeline-wrap')
      .evaluateAll(rails => rails.map(track => {
        const { left, right } = track.getBoundingClientRect();
        const steps = [...track.querySelectorAll('.zj-step')];
        return steps.flatMap((step, i) => {
          const mustShow = i >= steps.length - 2;
          const errors: string[] = [];
          for (const label of step.querySelectorAll('.zj-step-dot, .zj-step-title, .zj-step-time, .zj-time-note')) {
            const rect = label.getBoundingClientRect();
            const painted = label.checkVisibility({ checkOpacity: true }) && rect.right > left && rect.left < right;
            if ((mustShow && !painted) || (painted && (rect.left < left - 0.5 || rect.right > right + 0.5))) {
              errors.push(`${step.getAttribute('data-step-id')} ${label.className} ${rect.left - left}`);
            }
          }
          return errors;
        });
      }));
    await expect.poll(readEdges, { message: `${width}px 初始轨道` }).toEqual([[], []]);
    const earlier = cloud.locator('[data-action="timeline-earlier"]');
    await earlier.click();
    await expect.poll(() => rail.evaluate(el => el.scrollLeft)).toBeLessThan(0);
    const offset = await rail.evaluate(el => el.scrollLeft);
    const second = rail.locator('li[data-step-id="v04-cloud-n4"]');
    await expect(second.locator('.zj-time-note')).toContainText('Asia/Tokyo');
    await expect(second).toBeInViewport({ ratio: 0.99 });
    await expect.poll(() => second.locator('.zj-time-note').evaluate(el =>
      el.checkVisibility({ checkOpacity: true }))).toBe(true);
    const previousRail = await rail.elementHandle();
    await page.locator('[data-action="refresh-board"]').click();
    await previousRail!.waitForElementState('hidden');
    await expect.poll(() => rail.evaluate(el => el.scrollLeft)).toBe(offset);
    await cloud.locator('[data-action="timeline-latest"]').click();
    await expect.poll(readEdges, { message: `${width}px 回到最新` }).toEqual([[], []]);
  }
});

test('正式手机时间线随宽度显示节点，从最新回看到最早，更新仍指向末节点', async ({ page }) => {
  await page.goto(server.demoUrl);
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 820 });
    await page.evaluate(async () => {
      const mobileModule = '/src/ui/components/mobile-job-card.ts';
      const samplesModule = '/src/ui/demo/sample-jobs.ts';
      const { createMobileJobBoard } = await import(mobileModule);
      const { createEdgeCaseJobs } = await import(samplesModule);
      document.body.replaceChildren(createMobileJobBoard({
        mode: 'timeline', menuContainer: 'sheet', jobs: createEdgeCaseJobs(),
      }).element);
    });
    const card = page.locator('[data-job-id="edge-long"]').first();
    const rail = card.locator('.zj-timeline-wrap');
    const visibility = () => rail.evaluate(el => {
      const box = el.getBoundingClientRect();
      return Array.from(el.querySelectorAll('.zj-step')).map(step => {
        const r = step.getBoundingClientRect();
        return r.left >= box.left - 1 && r.right <= box.right + 1;
      });
    });
    const initial = await visibility();
    expect(initial.at(-1)).toBe(true);
    expect(initial.filter(Boolean).length).toBeGreaterThan(1);
    await rail.evaluate(el => { el.scrollLeft = -el.scrollWidth; });
    expect((await visibility())[0]).toBe(true);
    const latest = await rail.locator('[data-current]').getAttribute('data-step-id');
    // 新卡面：状态推进动作常驻卡脚，目标节点由 data-target-step-id 表达
    await expect(
      card.locator(`button[data-action="complete-interview"][data-target-step-id="${latest}"]`),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
});

for (const width of [320, 390, 430]) {
  test(`边界长文本 @ ${width}px：手机双候选无溢出且多轮轨道停在最新`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 720 : 880 });
    await page.goto(server.demoUrl);
    await page.locator('[data-preset="edge"]').click();
    await page.locator(`[data-mobile-width="${width}"]`).click();
    await expect(page.locator('[data-preset="edge"]')).toHaveClass(/is-active/);

    await expectNoHorizontalOverflow(page);
    // 多轮节点（6 环节）初始停在最新：终面待面试
    const card = board(page, 'swipe').locator('[data-job-id="edge-long"]');
    await expect(card.locator('[data-swipe-position]')).toHaveText('6 / 6');
    await expect(card.locator('.zj-swipe-context span')).toHaveText(
      '当前：终面 · 待面试',
    );
    // 长公司名卡片存在且未把页面撑破
    await expect(
      board(page, 'expand').locator('[data-job-id="edge-long"] .zj-mobile-company'),
    ).toContainText('中科智云');
    await expectNoHorizontalOverflow(page);
  });
}

test('边界长文本 @ 1024px：桌面卡无溢出、时间线从最新滑到最早', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(server.demoUrl);
  await page.locator('[data-preset="edge"]').click();
  await page.locator('[data-desktop-width="1024"]').click();

  await expectNoHorizontalOverflow(page);
  const stage = page.locator('.zj-demo-desktop-stage');
  const overflow = await stage.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  const rail = stage.locator('[data-job-id="edge-long"] .zj-timeline-wrap');
  await expect(rail.locator('.zj-step')).toHaveCount(6);
  const overlaps = (el: Element) => {
    const bounds = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll('.zj-step')).map(step => {
      const r = step.getBoundingClientRect();
      return r.left >= bounds.left - 1 && r.right <= bounds.right + 1;
    });
  };
  expect((await rail.evaluate(overlaps)).at(-1)).toBe(true);
  await rail.evaluate(el => { el.scrollLeft = -el.scrollWidth; });
  expect((await rail.evaluate(overlaps))[0]).toBe(true);
  await expectNoHorizontalOverflow(page);
});

test('一致性修正：手机共用时间线17px、底部面板贴底与44px触控、820px操作列不压住时间线', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(server.demoUrl);
  await page.evaluate(async () => {
    const mobileModule = '/src/ui/components/mobile-job-card.ts';
    const samplesModule = '/src/ui/demo/sample-jobs.ts';
    const { createMobileJobBoard } = await import(mobileModule);
    const { createDesignBaselineJobs, createEdgeCaseJobs } = await import(samplesModule);
    document.body.replaceChildren(
      createMobileJobBoard({
        mode: 'timeline',
        menuContainer: 'sheet',
        jobs: [...createDesignBaselineJobs(), ...createEdgeCaseJobs()],
        callbacks: {
          onRequestAddStep() {},
          onRequestEditDetails() {},
          onSetResult() {},
        },
      }).element,
    );
  });

  // 1. 手机共用时间线待面试时间为 17px，回到最新固定靠右，触控目标 >= 44px
  const qingheTime = page.locator('[data-job-id="qinghe"] [data-step-id="qinghe-s3"] .zj-step-time');
  await expect(qingheTime).toHaveCSS('font-size', '17px');

  const edgeCard = page.locator('[data-job-id="edge-long"]').first();
  const rail = edgeCard.locator('.zj-timeline-wrap');
  await rail.evaluate((el) => {
    el.scrollLeft = -el.scrollWidth;
  });
  const latestBtn = edgeCard.locator('[data-action="timeline-latest"]');
  await expect(latestBtn).toBeVisible();
  const shellBox = await edgeCard.locator('.zj-timeline-shell').boundingBox();
  const latestBox = await latestBtn.boundingBox();
  expect(shellBox && latestBox).toBeTruthy();
  expect(latestBox!.height).toBeGreaterThanOrEqual(44);
  expect(latestBox!.x).toBeGreaterThan(shellBox!.x + shellBox!.width / 2);

  // 2. 底部面板贴合视口底边、aria-modal="true"、内部按钮 >= 44px
  await edgeCard.locator('[data-action="open-more-menu"]').click();
  const sheet = page.locator('.zj-menu-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute('aria-modal', 'true');
  const sheetBox = await sheet.boundingBox();
  expect(sheetBox).toBeTruthy();
  expect(Math.abs(sheetBox!.y + sheetBox!.height - 844)).toBeLessThanOrEqual(1);
  const closeBox = await sheet.locator('.zj-menu-close').boundingBox();
  const actionBox = await sheet.locator('.zj-menu-action').first().boundingBox();
  expect(closeBox!.width).toBeGreaterThanOrEqual(44);
  expect(closeBox!.height).toBeGreaterThanOrEqual(44);
  expect(actionBox!.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press('Escape');

  // 3. 桌面 <=850px 容器断点下「标记笔试已完成」不向左覆盖时间线
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.evaluate(async () => {
    const desktopModule = '/src/ui/components/desktop-job-card.ts';
    const { createDesktopJobBoard } = await import(desktopModule);
    const wrap = document.createElement('div');
    wrap.style.width = '754px';
    wrap.append(
      createDesktopJobBoard({
        jobs: [
          {
            id: 'assess-narrow',
            version: 1,
            company: '云起实验室',
            position: 'AI Infra 研发工程师',
            starred: false,
            result: null,
            steps: [
              { id: 's1', kind: 'applied' },
              {
                id: 's2',
                kind: 'assessment',
                completed: false,
                deadline: { precision: 'datetime', date: '2026-12-01', time: '23:59' },
              },
            ],
          },
        ],
      }).element,
    );
    document.body.replaceChildren(wrap);
  });
  const card = page.locator('[data-job-id="assess-narrow"]');
  const timelineShellBox = await card.locator('.zj-timeline-shell').boundingBox();
  const completeBtnBox = await card.locator('[data-action="complete-assessment"]').boundingBox();
  expect(timelineShellBox && completeBtnBox).toBeTruthy();
  expect(completeBtnBox!.x).toBeGreaterThanOrEqual(
    timelineShellBox!.x + timelineShellBox!.width - 1,
  );
});

test('窄桌面容器（<= 680px）折行后单节点与空态左对齐', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto(server.demoUrl);
  await page.evaluate(async () => {
    const desktopModule = '/src/ui/components/desktop-job-card.ts';
    const { createDesktopJobBoard } = await import(desktopModule);
    const wrap = document.createElement('div');
    wrap.style.width = '640px';
    wrap.append(
      createDesktopJobBoard({
        jobs: [
          {
            id: 'narrow-single',
            version: 1,
            company: '青禾科技',
            position: '前端工程师',
            starred: false,
            result: null,
            steps: [{ id: 's1', kind: 'applied' }],
          },
          {
            id: 'narrow-empty',
            version: 1,
            company: '拾光数据',
            position: '数据工程师',
            starred: false,
            result: null,
            steps: [],
          },
        ],
      }).element,
    );
    document.body.replaceChildren(wrap);
  });

  const singleCard = page.locator('[data-job-id="narrow-single"]');
  const shellBox = await singleCard.locator('.zj-timeline-shell').boundingBox();
  const singleStepBox = await singleCard.locator('.zj-step').first().boundingBox();
  expect(shellBox && singleStepBox).toBeTruthy();
  expect(Math.abs(singleStepBox!.x - (shellBox!.x + 6))).toBeLessThan(2);

  const emptyCard = page.locator('[data-job-id="narrow-empty"]');
  const identityBox = await emptyCard.locator('.zj-desktop-identity').boundingBox();
  const emptyBox = await emptyCard.locator('.zj-collection-empty').boundingBox();
  expect(identityBox && emptyBox).toBeTruthy();
  expect(Math.abs(emptyBox!.x - identityBox!.x)).toBeLessThan(2);
  expect(emptyBox!.x + emptyBox!.width).toBeLessThan(identityBox!.x + 200);
});

for (const width of [320, 1024]) {
  test(`岗位资料共用一个详情焦点，空板与空分类各保留唯一添加入口 @ ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(new URL('schedule-demo.html?scene=empty', server.baseUrl).href);
    const jobs = page.locator('.zj-jobs-section');
    const add = page.getByRole('button', { name: '添加岗位' });
    await expect(add).toHaveCount(1);
    await expect(jobs.locator('.zj-section-heading h1.zj-section-main-title')).toBeVisible();
    await expect(jobs.locator('.zj-board-controls, .zj-section-count')).toHaveCount(0);

    const dialog = page.getByRole('dialog', { name: '岗位详情' });
    const profiles = [
      ['青禾科技', '后端开发'], ['春山软件', ''], ['', '平台研发'], ['', ''],
    ];
    for (const [index, [company, position]] of profiles.entries()) {
      const url = `https://jobs.example.com/p/${index}`;
      await add.click();
      const form = page.locator('dialog[open] form');
      await form.locator('[name="url"]').fill(url);
      await form.locator('[name="company"]').fill(company);
      await form.locator('[name="position"]').fill(position);
      await form.locator('button[type="submit"]').click();
      await expect(form).toHaveCount(0);
      await expect(add).toBeFocused();
      const name = [company, position].filter(Boolean).join(' · ') || `jobs.example.com/p/${index}`;
      const card = jobs.getByRole('article', { name: company || position || name, exact: true });
      const details = card.getByRole('button', { name: `岗位详情 · ${name}`, exact: true });
      await expect(card.locator('[data-action="inspect-details"]')).toHaveCount(1);
      await expect(card.locator('[data-action="edit-details"]')).toHaveCount(company && position ? 0 : 1);
      await expect(card.locator('button button, button a, a button')).toHaveCount(0);
      if (company || position) {
        await expect(card.locator('a')).toHaveCount(0);
        for (const value of [company, position].filter(Boolean)) {
          await details.getByText(value, { exact: true }).click();
          await expect(dialog).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(details).toBeFocused();
        }
      } else {
        await expect(card.getByRole('link')).toHaveAttribute('href', url);
        await expect(details).toHaveText('详情');
      }
      if (width === 320) {
        const sizes = await card.locator('.zj-mobile-header :is(button,a)').evaluateAll(items =>
          items.map(el => Math.min(el.clientWidth, el.clientHeight)),
        );
        expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
      }
      await details.press('Enter');
      await expect(dialog.getByRole('link')).toHaveAttribute('href', url);
      await page.keyboard.press('Escape');
      await expect(details).toBeFocused();
    }
    const controls = jobs.locator('.zj-board-controls');
    await expect(controls.getByRole('heading', { name: '岗位进展' })).toHaveClass('zj-sr-only');
    await expect(jobs.locator('.zj-section-count')).toHaveCount(0);
    await controls.locator('[data-category="offer"]').click();
    await expect(jobs.locator('.zj-category-empty')).toBeVisible();
    await expect(controls.locator('.zj-category-count')).toHaveCount(6);
    await expect(controls.locator('[data-category="all"] .zj-category-count')).toHaveText('4');
    await expect(controls.getByRole('button', { name: '按公司分组' })).toHaveText('分组');
    await expect(controls.locator('[data-action="add-job"]')).toHaveCount(1);
    await expect(add).toHaveCount(1);
    await expectNoHorizontalOverflow(page);
    await jobs.getByRole('button', { name: '查看全部' }).click();
    await expect(jobs.getByRole('article')).toHaveCount(4);
    await page.locator('[data-page="schedule"]').click();
    await expect(add).toHaveCount(0);
  });
}

for (const width of [390, 320]) {
  test(`手机短职位有无 JD 均保留详情且触控达标 @ ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(server.demoUrl);
    await page.evaluate(async () => {
      const mobileModule = '/src/ui/components/mobile-job-card.ts';
      const { createMobileJobBoard } = await import(mobileModule);
      document.body.replaceChildren(
        createMobileJobBoard({
          mode: 'timeline',
          menuContainer: 'sheet',
          jobs: [
            {
              id: 'mobile-plain',
              version: 1,
              company: '青禾科技',
              position: '前端',
              location: '北京',
              starred: false,
              result: null,
              steps: [{ id: 's1', kind: 'applied' }],
            },
            {
              id: 'mobile-jd-link',
              version: 1,
              company: '青禾科技',
              position: '前端',
              location: '北京',
              url: 'https://jobs.example.com/positions/frontend-engineer',
              jd: '负责前端架构与交互体验优化。',
              starred: false,
              result: null,
              steps: [{ id: 's2', kind: 'applied' }],
            },
          ],
          callbacks: {
            onInspectDetails() {},
          },
        }).element,
      );
    });

    const plainCard = page.locator('[data-job-id="mobile-plain"]');
    const richCard = page.locator('[data-job-id="mobile-jd-link"]');

    const plainCompany = await plainCard.locator('.zj-mobile-company').boundingBox();
    const plainRole = await plainCard.locator('.zj-mobile-role').boundingBox();
    const richCompany = await richCard.locator('.zj-mobile-company').boundingBox();
    const richRole = await richCard.locator('.zj-mobile-role').boundingBox();
    expect(plainCompany && plainRole && richCompany && richRole).toBeTruthy();

    const plainGap = plainRole!.y - (plainCompany!.y + plainCompany!.height);
    const richGap = richRole!.y - (richCompany!.y + richCompany!.height);
    expect(plainGap).toBeCloseTo(2, 0);
    expect(Math.abs(richGap - plainGap)).toBeLessThanOrEqual(1);

    for (const card of [plainCard, richCard]) {
      const detail = card.locator('[data-action="inspect-details"]');
      const box = await detail.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
      await expect(card.locator('.zj-inline-link')).toHaveCount(0);
    }

    await expectNoHorizontalOverflow(page);
  });
}

test('宽桌面侧栏月历置顶于安排任务线之上，切换不同安排数量日期时月历顶边不偏移', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(new URL('schedule-demo.html?scene=dense-month', server.baseUrl).href);
  const sidebarCal = page.locator('.zj-workspace-calendar .zj-calendar-view.is-sidebar');
  await sidebarCal.waitFor();

  const head = sidebarCal.locator('.zj-cal-head');
  const grid = sidebarCal.locator('.zj-cal-grid');
  const agenda = sidebarCal.locator('.zj-cal-agenda');

  const emptyDay = sidebarCal.locator('.zj-cal-cell:not(.is-outside)[aria-label*="无安排"]').first();
  const busyDay = sidebarCal.locator('.zj-cal-cell:not(.is-outside)[aria-label*="项安排"]').first();
  await emptyDay.click();
  const headBox1 = await head.boundingBox();
  const gridBox1 = await grid.boundingBox();
  const agendaBox1 = await agenda.boundingBox();
  expect(headBox1 && gridBox1 && agendaBox1).toBeTruthy();
  expect(headBox1!.y + headBox1!.height).toBeLessThanOrEqual(gridBox1!.y + 1);
  expect(gridBox1!.y + gridBox1!.height).toBeLessThanOrEqual(agendaBox1!.y + 1);

  await busyDay.click();
  const gridBox2 = await grid.boundingBox();
  const agendaBox2 = await agenda.boundingBox();
  expect(gridBox2 && agendaBox2).toBeTruthy();
  expect(Math.abs(gridBox2!.y - gridBox1!.y)).toBeLessThan(1);
  expect(gridBox2!.y + gridBox2!.height).toBeLessThanOrEqual(agendaBox2!.y + 1);
  await expectNoHorizontalOverflow(page);
});

for (const width of [390, 320]) {
  test(`手机端卡面动作按钮具备清晰边线与 44px 触控，筛选条无整页溢出 @ ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(new URL('schedule-demo.html?scene=dense-month', server.baseUrl).href);
    const bar = page.locator('.zj-category-bar');
    await bar.waitFor();

    const chipHeights = await bar.locator('.zj-category-chip').evaluateAll((chips) =>
      chips.map((el) => el.getBoundingClientRect().height),
    );
    expect(chipHeights.length).toBe(6);
    for (const h of chipHeights) {
      expect(h).toBeGreaterThanOrEqual(44);
    }

    // 检查含「笔试 + 面试 + 已挂 + 更多」或「二面已面 + 已挂 + 更多」的手机卡片按钮边线与触控高度
    const firstCard = page.locator('.zj-mobile-card').first();
    const actionStyles = await firstCard.locator('.zj-card-action-btn').evaluateAll((btns) =>
      btns.map((btn) => {
        const cs = getComputedStyle(btn);
        const rect = btn.getBoundingClientRect();
        return {
          text: btn.textContent?.trim() ?? '',
          borderTopWidth: parseFloat(cs.borderTopWidth),
          borderStyle: cs.borderTopStyle,
          borderColor: cs.borderTopColor,
          height: rect.height,
        };
      }),
    );
    expect(actionStyles.length).toBeGreaterThanOrEqual(2);
    for (const st of actionStyles) {
      expect(st.borderTopWidth).toBeGreaterThanOrEqual(1);
      expect(st.borderStyle).not.toBe('none');
      expect(st.borderColor).not.toBe('rgba(0, 0, 0, 0)');
      expect(st.height).toBeGreaterThanOrEqual(44);
    }

    await expectNoHorizontalOverflow(page);
  });
}

test('分类筛选条在桌面筛选面试中（含笔试），从月历定位 Offer 自动切回全部', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(new URL('schedule-demo.html?scene=dense-month', server.baseUrl).href);
  const bar = page.locator('.zj-category-bar');
  await bar.waitFor();

  await expect(bar.locator('[data-category="active"]')).toHaveAttribute('aria-pressed', 'true');
  await bar.locator('[data-category="all"]').click();
  const totalCount = await page.locator('.zj-desktop-card').count();
  expect(totalCount).toBe(13);

  await bar.locator('[data-category="interviewing"]').click();
  await expect(bar.locator('[data-category="interviewing"]')).toHaveAttribute('aria-pressed', 'true');
  const interviewingCount = await page.locator('.zj-desktop-card').count();
  expect(interviewingCount).toBeGreaterThan(2);
  expect(interviewingCount).toBeLessThan(totalCount);

  // 点击月历上的书面 Offer（2026-12-03 拾光数据）跨分类定位
  await page.locator('.zj-workspace-calendar [data-action="calendar-next-month"]').click();
  await page.locator('.zj-workspace-calendar .zj-cal-cell[data-date="2026-12-03"]').click();
  await page.locator('.zj-workspace-calendar .zj-schedule-event-btn', { hasText: '拾光数据' }).click();

  await expect(bar.locator('[data-category="all"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.zj-desktop-card')).toHaveCount(totalCount);
  await expect(page.locator('.zj-desktop-card[data-job-id="dm-5-shiguang"]')).toHaveAttribute(
    'data-located',
    'true',
  );
  await expectNoHorizontalOverflow(page);
});

test('手机日程按岗位与节点定位，切页和重读保留日期轴窗口', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(new URL('schedule-demo.html?scene=same-job-same-day', server.baseUrl).href);
  const schedule = page.locator('[data-page="schedule"]');
  await expect(page.locator('.zj-view-tab')).toHaveText(['岗位', '日程']);
  await page.locator('[data-category="offer"]').click();
  for (const [view, selector] of [
    ['agenda', '.zj-agenda-row'],
    ['calendar', '.zj-schedule-event-btn'],
    ['timeline', '.zj-st-node'],
  ]) {
    await schedule.click();
    if (view === 'agenda') await expect(page.locator('.zj-agenda-section')).toBeVisible();
    else await page.locator(`[data-schedule-view="${view}"]`).click();
    await expectNoHorizontalOverflow(page);
    const events = page.locator(`${selector}[data-job-id="sjsd-tianshu"]`);
    await expect(events).toHaveCount(view === 'timeline' ? 2 : 1);
    const event = events.first();
    const step = await event.getAttribute('data-step-id');
    await (view === 'agenda' ? event.locator('button') : event).click();
    await expect(page.locator('.zj-mobile-card[data-job-id="sjsd-tianshu"] .zj-step.is-located'))
      .toHaveAttribute('data-step-id', step!);
    await page.locator('[data-action="restore-filter"]').click();
    await expect(page.locator('[data-category="offer"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-category="offer"]')).toBeInViewport({ ratio: 1 });
  }
  await schedule.click();
  await page.locator('[data-action="timeline-next-range"]').click();
  const range = await page.locator('.zj-st-range').innerText();
  const axis = page.locator('.zj-st-scroller');
  await axis.evaluate(el => { el.scrollLeft = 235; });
  await expect.poll(() => axis.evaluate(el => el.scrollLeft)).toBe(235);
  await page.locator('[data-schedule-view="calendar"]').click();
  await page.locator('[data-schedule-view="timeline"]').click();
  await expect.poll(() => axis.evaluate(el => el.scrollLeft)).toBe(235);
  await page.locator('[data-action="refresh-board"]').click();
  await expect(page.locator('.zj-st-range')).toHaveText(range);
  await expect.poll(() => axis.evaluate(el => el.scrollLeft)).toBe(235);
  await expectNoHorizontalOverflow(page);
});

test('按公司分组：默认关闭与持久化、多岗位折叠与展开末节点对齐、日程定位与新建自动展开', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(new URL('schedule-demo.html?scene=dense-month', server.baseUrl).href);
  await page.evaluate(() => localStorage.removeItem('zakojob.demo.groupByCompany'));
  await page.reload();

  const toggleBtn = page.locator('[data-action="toggle-group-by-company"]');
  await toggleBtn.waitFor();
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');

  // 为「青禾科技」新增 1 个岗位形成活跃多岗位公司，并将已有「长风大模型」标为已挂并改归「栖原软件」形成全组已结束公司
  await page.locator('.zj-jobs-section [data-action="add-job"]').click();
  let form = page.locator('dialog[open] form');
  await form.locator('[name="company"]').fill('青禾科技');
  await form.locator('[name="position"]').fill('数据平台研发');
  await form.locator('button[type="submit"]').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  await page.locator('[data-category="all"]').click();
  const changfengCard = page.locator('.zj-desktop-card[data-job-id="dm-10-changfeng"]');
  await changfengCard.locator('[data-action="set-result-rejected"]').click();
  await expect(changfengCard).toHaveClass(/is-ended/);
  await changfengCard.locator('[data-action="open-more-menu"]').click();
  await page.locator('.zj-menu-popover [data-action="menu-inspect-details"]').click();
  await page.locator('[data-detail-action="profile"]').click();
  form = page.locator('dialog[open] form');
  await form.locator('[name="company"]').fill('栖原软件');
  await form.locator('button[type="submit"]').click();
  await expect(page.locator('[data-detail-action="profile"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // 开启「按公司分组」
  await toggleBtn.click();
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');
  const persisted = await page.evaluate(() => localStorage.getItem('zakojob.demo.groupByCompany'));
  expect(persisted).toBe('1');
  expect(await page.evaluate(() => localStorage.getItem('zakojob.ui.groupByCompany'))).toBeNull();

  const qingheGroup = page.locator('.zj-company-group[data-company-key="青禾科技"]');
  const qiyuanGroup = page.locator('.zj-company-group[data-company-key="栖原软件"]');
  const qingheHeader = qingheGroup.locator('.zj-company-group-header');
  const qiyuanHeader = qiyuanGroup.locator('.zj-company-group-header');

  await expect(qingheHeader).toHaveAttribute('aria-expanded', 'false');
  await expect(qingheHeader).toContainText('2 个岗位');
  await expect(qingheHeader).toContainText('2 跟进中');
  await expect(qiyuanHeader).toHaveAttribute('aria-expanded', 'false');
  await expect(qiyuanHeader).toContainText('2 个岗位');
  await expect(qiyuanHeader).toContainText('2 已结束');

  // 单岗位公司（如拾光数据）直接平铺为普通卡片，不套折叠壳
  await expect(page.locator('.zj-desktop-list > .zj-desktop-card[data-job-id="dm-5-shiguang"]')).toHaveCount(1);

  // 全组已结束公司（栖原软件）沉底在活跃单岗位（拾光数据）之后
  const shiguangBox = await page.locator('.zj-desktop-card[data-job-id="dm-5-shiguang"]').boundingBox();
  const qiyuanBox = await qiyuanHeader.boundingBox();
  expect(shiguangBox && qiyuanBox).toBeTruthy();
  expect(qiyuanBox!.y).toBeGreaterThan(shiguangBox!.y);

  // 从月历点击青禾科技二面安排，自动展开青禾科技分组并定位高亮
  await page.locator('.zj-workspace-calendar .zj-cal-cell[data-date="2026-11-27"]').click();
  await page.locator('.zj-workspace-calendar .zj-schedule-event-btn', { hasText: '青禾科技' }).first().click();
  await expect(qingheHeader).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.zj-desktop-card[data-job-id="dm-1-qinghe"]')).toHaveAttribute(
    'data-located',
    'true',
  );

  // 直接用未分组岗位的末节点作基准，组内的空进展也从同一位置开始。
  const flatStep = page.locator('.zj-desktop-list > .zj-desktop-card .zj-step[data-current]').first();
  const colLeft = (await flatStep.boundingBox())!.x;
  await expect(qingheGroup.locator('.zj-step[data-current]')).toHaveCount(1);
  await expect(qingheGroup.locator('.zj-collection-empty')).toHaveCount(1);
  const currentSteps = await page.locator('.zj-desktop-card :is(.zj-step[data-current], .zj-collection-empty)').evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().left),
  );
  expect(currentSteps.length).toBeGreaterThan(3);
  for (const x of currentSteps) {
    expect(Math.abs(x - colLeft)).toBeLessThan(1);
  }

  // 点击分组头收起，再新建岗位归入该折叠公司时自动展开
  await qingheHeader.click();
  await expect(qingheHeader).toHaveAttribute('aria-expanded', 'false');
  await page.locator('.zj-jobs-section [data-action="add-job"]').click();
  form = page.locator('dialog[open] form');
  await form.locator('[name="company"]').fill('青禾科技');
  await form.locator('[name="position"]').fill('算法实习生');
  await form.locator('button[type="submit"]').click();
  await expect(qingheHeader).toHaveAttribute('aria-expanded', 'true');
  await expect(qingheHeader).toContainText('3 个岗位');
  await expectNoHorizontalOverflow(page);

  // 刷新后仍保持开启持久化状态
  await page.reload();
  await expect(page.locator('[data-action="toggle-group-by-company"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.evaluate(() => localStorage.removeItem('zakojob.demo.groupByCompany'));
});

for (const width of [390, 320]) {
  test(`手机端按公司分组开关与折叠头达到 44px 触控高度且零整页溢出 @ ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(new URL('schedule-demo.html?scene=dense-month', server.baseUrl).href);
    await page.evaluate(() => localStorage.removeItem('zakojob.demo.groupByCompany'));
    await page.reload();

    // 新增 1 个青禾科技岗位形成多岗位分组
    await page.locator('.zj-jobs-section [data-action="add-job"]').click();
    const form = page.locator('dialog[open] form');
    await form.locator('[name="company"]').fill('青禾科技');
    await form.locator('[name="position"]').fill('移动端研发');
    await form.locator('button[type="submit"]').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    const toggleBtn = page.locator('[data-action="toggle-group-by-company"]');
    const toggleBox = await toggleBtn.boundingBox();
    expect(toggleBox).toBeTruthy();
    expect(toggleBox!.height).toBeGreaterThanOrEqual(44);

    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');

    const groupHeader = page.locator('.zj-company-group[data-company-key="青禾科技"] .zj-company-group-header');
    await expect(groupHeader).toHaveAttribute('aria-expanded', 'false');
    const headerBox = await groupHeader.boundingBox();
    expect(headerBox).toBeTruthy();
    expect(headerBox!.height).toBeGreaterThanOrEqual(44);
    await expectNoHorizontalOverflow(page);

    await groupHeader.click();
    await expect(groupHeader).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.zj-company-group[data-company-key="青禾科技"] .zj-mobile-card')).toHaveCount(2);
    await expectNoHorizontalOverflow(page);
    await page.evaluate(() => localStorage.removeItem('zakojob.demo.groupByCompany'));
  });
}
