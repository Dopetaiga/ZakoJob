/** 真实浏览器（Playwright msedge + Vite preview）正式页面与 IndexedDB 端到端联调测试。 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { chromium, type Browser, type Locator, type Page } from '@playwright/test';
import { build, preview, type PreviewServer } from 'vite';
import type { Job } from '../../src/domain/index.ts';
import { encodePrefill, type PrefillPayload } from '../../src/ui/prefill.ts';
import { checkTokyoSourceTime } from './source-time.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
let outDir: string;

let server: PreviewServer;
let browser: Browser;
let baseUrl = '';

async function createIsolatedPage(
  viewport = { width: 1280, height: 860 },
  timezoneId?: string,
): Promise<{ context: Awaited<ReturnType<Browser['newContext']>>; page: Page; errors: string[] }> {
  const context = await browser.newContext({ viewport, timezoneId, acceptDownloads: true });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return { context, page, errors };
}

async function visitPrefill(page: Page, payload: PrefillPayload): Promise<void> {
  await page.goto('about:blank');
  await page.goto(`${baseUrl}#prefill=${encodePrefill(payload)}`);
  await page.getByRole('dialog').waitFor();
  assert.equal(new URL(page.url()).hash, '');
}

async function assertInterviewTimeStyle(time: Locator): Promise<void> {
  const note = time.locator('.zj-time-note');
  assert.equal(await note.innerText(), '原 2027-03-12 10:00 America/Los_Angeles');
  const style = await note.evaluate(el => {
    const source = getComputedStyle(el);
    const local = getComputedStyle(el.parentElement!);
    const canvas = document.createElement('canvas').getContext('2d')!;
    canvas.fillStyle = source.color;
    const color = canvas.fillStyle;
    canvas.fillStyle = source.getPropertyValue('--zj-muted');
    return {
      size: source.fontSize, weight: source.fontWeight, muted: color === canvas.fillStyle,
      emphasized: local.fontWeight === '650' && parseFloat(local.fontSize) > parseFloat(source.fontSize)
        && local.color !== source.color,
    };
  });
  assert.deepEqual(style, { size: '12px', weight: '400', muted: true, emphasized: true });
}

async function readApplications(page: Page): Promise<Job[]> {
  return page.evaluate(() => new Promise<Job[]>((resolve, reject) => {
    const open = indexedDB.open('zakoujob-board');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction('jobs').objectStore('jobs').getAll();
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
      db.close();
    };
  }));
}

describe('正式页面 + IndexedDB 真实浏览器集成验收', () => {
  before(async () => {
    outDir = await fs.mkdtemp(path.join(tmpdir(), 'zako-workspace-test-'));
    await build({
      root: ROOT_DIR,
      logLevel: 'silent',
      build: { outDir },
    });
    server = await preview({
      root: ROOT_DIR,
      build: { outDir },
      preview: { port: 0, host: '127.0.0.1' },
    });
    baseUrl = server.resolvedUrls!.local[0]!;
    browser = await chromium.launch({ channel: 'msedge', headless: true });
  });

  after(async () => {
    await browser?.close();
    server?.httpServer?.close();
    if (outDir) await fs.rm(outDir, { recursive: true, force: true });
  });

  it('东京设备按来源保存北京时间，旧预填、手填和改期均核对 IndexedDB 原值', async t => {
    const { page, context, errors } = await createIsolatedPage({ width: 390, height: 844 }, 'Asia/Tokyo');
    t.after(() => context.close());
    await checkTokyoSourceTime(page, baseUrl, async () => (await readApplications(page))[0]!);
    assert.deepEqual(errors, []);
  });

  it('上海打开仅链接岗位的海外邀请，重开编辑保留当地时刻，下一场根据历史推算', async (t) => {
    const { page, context, errors } = await createIsolatedPage(undefined, 'Asia/Shanghai');
    t.after(() => context.close());
    await page.clock.setFixedTime(new Date('2027-03-12T04:00:00Z'));
    const url = 'https://jobs.example.com/roles?id=42';
    const dialog = page.getByRole('dialog');
    await visitPrefill(page, { mode: 'create-job', url });
    await dialog.getByRole('button', { name: '添加' }).click();
    await dialog.waitFor({ state: 'hidden' });
    const original = await readApplications(page);
    const when = { date: '2027-03-12', time: '10:00', timeZone: 'America/Los_Angeles' };
    await visitPrefill(page, { mode: 'log-step', url, step: { kind: 'interview', ...when } });
    assert.equal(await dialog.getByLabel('面试轮次').inputValue(), '一面');
    assert.equal(await dialog.getByLabel('时间（可选）').inputValue(), '10:00');
    assert.equal(await dialog.getByLabel('时区').inputValue(), when.timeZone);
    const preview = dialog.locator('.zj-local-time-preview');
    assert.equal(await preview.textContent(), '本地时间 2027-03-13 02:00（Asia/Shanghai）');
    await dialog.getByLabel('时间（可选）').fill('11:30');
    assert.equal(await preview.textContent(), '本地时间 2027-03-13 03:30（Asia/Shanghai）');
    await dialog.getByLabel('时区').fill('Asia/Tokyo');
    assert.equal(await preview.textContent(), '本地时间 2027-03-12 10:30（Asia/Shanghai）');
    await dialog.getByLabel('时区').fill(when.timeZone);
    await dialog.getByLabel('时间（可选）').fill(when.time);
    await dialog.getByLabel('面试轮次').selectOption('二面');
    assert.deepEqual(await readApplications(page), original);
    await dialog.getByRole('button', { name: '登记' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.reload();
    const card = page.locator('.zj-desktop-card');
    const projected = /3月13日 周六 02:00\s+原 2027-03-12 10:00 America\/Los_Angeles/;
    assert.match(await card.locator('.zj-step-time').innerText(), projected);
    await assertInterviewTimeStyle(card.locator('.zj-step-time'));
    await page.locator('[data-page="schedule"]').click();
    await assertInterviewTimeStyle(page.locator('.zj-agenda-time'));
    await page.locator('[data-page="board"]').click();
    await card.getByRole('button', { name: /岗位详情/ }).click();
    assert.match(await page.locator('.zj-detail-history').innerText(), projected);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /编辑二面/ }).click();
    const [saved] = await readApplications(page);
    assert.equal(saved!.id, original[0]!.id);
    assert.deepEqual(saved!.flow, [{
      id: saved!.flow[0]!.id, kind: 'interview', round: '二面', status: 'pending',
      scheduledAt: { precision: 'datetime', ...when },
    }]);
    assert.equal(await dialog.getByLabel('时间（可选）').inputValue(), '10:00');
    assert.equal(await dialog.getByLabel('时区').inputValue(), when.timeZone);
    assert.equal(await dialog.getByLabel('日期（可选）').inputValue(), when.date);
    assert.equal(await preview.textContent(), '本地时间 2027-03-13 02:00（Asia/Shanghai）');
    await dialog.getByLabel('日期（可选）').fill('2027-03-15');
    assert.equal(await preview.textContent(), '本地时间 2027-03-16 01:00（Asia/Shanghai）');
    await dialog.getByRole('button', { name: '保存修改' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await visitPrefill(page, { mode: 'log-step', url, step: { kind: 'interview', date: '2027-04-01' } });
    assert.equal(await dialog.getByLabel('面试轮次').inputValue(), '三面');
    assert.equal(await dialog.getByLabel('时区').isVisible(), false);
    assert.equal(await preview.isVisible(), false);
    await dialog.getByRole('button', { name: '登记' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.reload();
    const [updated] = await readApplications(page);
    assert.deepEqual(updated!.flow, [
      { ...saved!.flow[0], status: 'done', passedBy: { nodeId: updated!.flow[1]!.id, previousStatus: 'pending' },
        scheduledAt: { precision: 'datetime', ...when, date: '2027-03-15' } },
      { id: updated!.flow[1]!.id, kind: 'interview', round: '三面', status: 'pending',
        scheduledAt: { precision: 'date', date: '2027-04-01' } },
    ]);
    assert.equal(updated!.version, 4);
    assert.deepEqual(errors, []);
  });

  it('跨区安排在 320px 手机的三个日程视图按本地日期排序，切换浏览器时区不改原记录', async (t) => {
    const { page, context, errors } = await createIsolatedPage({ width: 320, height: 790 }, 'Asia/Shanghai');
    t.after(() => context.close());
    await page.clock.setFixedTime(new Date('2027-03-12T04:00:00Z'));
    const dialog = page.getByRole('dialog');
    const job = { company: '跨区测试', position: '工程师' };
    const source = '原 2027-03-12 10:00 America/Los_Angeles';
    const checkWidth = async (selector: string) => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), selector);
      assert.ok(await page.locator(selector).evaluateAll(elements =>
        elements.length > 0 && elements.every(el => el.scrollWidth <= el.clientWidth + 1)), selector);
    };
    for (const step of [
      { kind: 'interview', date: '2027-03-12', time: '10:00', timeZone: 'America/Los_Angeles' },
      { kind: 'assessment', date: '2027-03-13', time: '01:30', timeZone: 'Asia/Shanghai' },
      { kind: 'written_offer', date: '2027-03-13' },
    ] as const) {
      await visitPrefill(page, { mode: 'log-step', ...job, step });
      if (step.kind === 'interview') {
        await dialog.getByRole('button', { name: '添加' }).click();
        await dialog.getByText('本地时间 2027-03-13 02:00（Asia/Shanghai）').waitFor();
        await checkWidth('.zj-local-time-preview');
      }
      await dialog.getByRole('button', { name: '登记' }).click();
      await dialog.waitFor({ state: 'hidden' });
      await checkWidth('.zj-mobile-card .zj-step-time');
    }
    const saved = await readApplications(page);
    await assertInterviewTimeStyle(page.locator('.zj-mobile-card .zj-step-time').first());
    await page.locator('[data-page="schedule"]').click();
    assert.deepEqual(await page.locator('.zj-agenda-sub').allTextContents(), ['笔试截止', '待面试', '答复截至']);
    assert.equal(await page.locator('.zj-agenda-time').nth(1).textContent(), '3月13日 周六 02:00\n' + source);
    await assertInterviewTimeStyle(page.locator('.zj-agenda-time').nth(1));
    assert.equal(await page.locator('.zj-agenda-time .zj-time-note').count(), 1);
    await checkWidth('.zj-agenda-row');
    await page.locator('[data-schedule-view="calendar"]').click();
    await page.locator('.zj-cal-cell[data-date="2027-03-13"]').click();
    assert.deepEqual(await page.locator('.zj-schedule-event-time').allTextContents(), ['01:30', '02:00', '']);
    assert.equal(await page.locator('.zj-schedule-time-note').textContent(), source);
    await checkWidth('.zj-schedule-event-btn');
    await page.locator('[data-schedule-view="timeline"]').click();
    const day = page.locator('.zj-st-day-cell[data-date="2027-03-13"]');
    assert.deepEqual(await day.locator('.zj-st-node-title').allTextContents(), ['笔试 / 测评 01:30', '一面 02:00', '书面 Offer']);
    assert.equal(await day.locator('.zj-schedule-time-note').textContent(), source);
    await checkWidth('.zj-st-node');

    const west = await browser.newContext({
      timezoneId: 'America/Los_Angeles', storageState: await context.storageState({ indexedDB: true }),
    });
    t.after(() => west.close());
    const reopened = await west.newPage();
    await reopened.goto(baseUrl);
    assert.match(await reopened.locator('.zj-step-time').first().innerText(), /3月12日 周五 10:00$/);
    assert.deepEqual(await readApplications(reopened), saved);
    assert.deepEqual(errors, []);
  });

  it('夏令时跳过或重复的来源时刻在预填和编辑时都提示核对，禁止猜测保存', async (t) => {
    const { page, context, errors } = await createIsolatedPage(undefined, 'Asia/Shanghai');
    t.after(() => context.close());
    const url = 'https://jobs.example.com/role/dst';
    const dialog = page.getByRole('dialog');
    const step = { kind: 'interview', date: '2027-03-12', time: '10:00', timeZone: 'America/Los_Angeles' } as const;
    await visitPrefill(page, { mode: 'log-step', url, step });
    await dialog.getByRole('button', { name: '添加' }).click();
    await dialog.getByRole('button', { name: '登记' }).click();
    await dialog.waitFor({ state: 'hidden' });
    const saved = await readApplications(page);
    for (const when of [{ date: '2027-03-14', time: '02:30' }, { date: '2027-11-07', time: '01:30' }]) {
      await visitPrefill(page, { mode: 'log-step', url, step: { ...step, ...when } });
      for (const action of ['登记', '保存修改']) {
        if (action === '保存修改') {
          await page.getByRole('button', { name: /编辑一面/ }).click();
          await dialog.getByLabel('日期（可选）').fill(when.date);
          await dialog.getByLabel('时间（可选）').fill(when.time);
        }
        assert.match(await dialog.locator('.zj-local-time-preview').innerText(), /夏令时.*不存在或重复/);
        await dialog.getByRole('button', { name: action }).click();
        assert.match(await dialog.getByRole('alert').innerText(), /夏令时.*不存在或重复/);
        assert.deepEqual(await readApplications(page), saved);
        await dialog.getByRole('button', { name: '取消' }).click();
      }
    }
    assert.deepEqual(errors, []);
  });

  it('历史时刻无法唯一换算时原样可读，打开编辑不会补写设备时区', async (t) => {
    const { page, context, errors } = await createIsolatedPage(undefined, 'Asia/Shanghai');
    t.after(() => context.close());
    const entries = [
      { date: '2027-03-12', time: '10:00' },
      { date: '2027-03-12', time: '11:00', timeZone: 'Mars/Olympus' },
      { date: '2027-03-14', time: '02:30', timeZone: 'America/Los_Angeles' },
      { date: '2027-11-07', time: '01:30', timeZone: 'America/Los_Angeles' },
    ];
    const job: Job = {
      id: 'history', version: 5, profile: { company: '历史记录', position: '测试岗' },
      outcome: null, starred: false,
      flow: entries.map((when, index) => ({
        id: 'step-' + index, kind: 'interview', round: '历史面试' + index, status: 'pending',
        scheduledAt: { precision: 'datetime', ...when },
      })),
    };
    await page.goto(baseUrl);
    await page.getByRole('button', { name: '添加岗位' }).first().waitFor();
    // 直接预置旧版本数据，当前登记表单不会生成这些记录。
    await page.evaluate(record => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('zakoujob-board');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('jobs', 'readwrite');
        tx.objectStore('jobs').put(record);
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => resolve();
        db.close();
      };
    }), job);
    await page.reload();
    const dialog = page.getByRole('dialog');
    for (const [index, when] of entries.entries()) {
      const text = await page.locator('.zj-step-time').nth(index).innerText();
      assert.ok(text.includes(when.time) && text.includes(when.timeZone ?? '时区未注明'));
      assert.match(text, /请核对/);
      await page.getByRole('button', { name: new RegExp('编辑历史面试' + index) }).click();
      assert.equal(await dialog.getByLabel('日期（可选）').inputValue(), when.date);
      assert.equal(await dialog.getByLabel('时间（可选）').inputValue(), when.time);
      assert.equal(await dialog.getByLabel('时区').inputValue(), when.timeZone ?? '');
      assert.match(await dialog.locator('.zj-local-time-preview').innerText(), /IANA 时区|夏令时/);
      await dialog.getByRole('button', { name: '保存修改' }).click();
      assert.match(await dialog.getByRole('alert').innerText(), /IANA 时区|夏令时/);
      await dialog.getByRole('button', { name: '取消' }).click();
    }
    assert.deepEqual(await readApplications(page), [job]);
    assert.deepEqual(errors, []);
  });

  it('纽约设备核对无时区旧链接，非法时区与纯日期附时区不落库', async (t) => {
    const { page, context, errors } = await createIsolatedPage({ width: 320, height: 700 }, 'America/New_York');
    t.after(() => context.close());
    const url = 'https://jobs.example.com/role/7';
    const dialog = page.getByRole('dialog');
    const step = { kind: 'written_offer', date: '2027-01-11', time: '17:30' } as const;
    await visitPrefill(page, { mode: 'log-step', url, step });
    assert.equal(await dialog.getByLabel('招聘链接').inputValue(), url);
    assert.deepEqual(await readApplications(page), []);
    await dialog.getByRole('button', { name: '添加' }).click();
    await dialog.getByText(/链接未注明时区/).waitFor();
    assert.equal(await dialog.getByLabel('时区').inputValue(), '');
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    await dialog.getByRole('button', { name: '登记' }).click();
    assert.match(await dialog.getByRole('alert').innerText(), /IANA 时区/);
    assert.equal((await readApplications(page))[0]!.version, 1);
    await dialog.getByLabel('时区').fill('Mars/Olympus');
    await dialog.getByRole('button', { name: '登记' }).click();
    await dialog.getByRole('alert').waitFor();
    assert.equal((await readApplications(page))[0]!.version, 1);
    await dialog.getByLabel('时区').fill('Asia/Tokyo');
    assert.equal(await dialog.locator('.zj-local-time-preview').textContent(), '本地时间 2027-01-11 03:30（America/New_York）');
    await dialog.getByRole('button', { name: '登记' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.reload();
    await page.getByRole('button', { name: /编辑书面 Offer/ }).click();
    assert.equal(await dialog.getByLabel('时区').inputValue(), 'Asia/Tokyo');
    const persisted = await readApplications(page);
    assert.deepEqual(persisted[0]!.flow[0], {
      id: persisted[0]!.flow[0]!.id, kind: 'offer',
      replyDeadline: { precision: 'datetime', date: step.date, time: step.time, timeZone: 'Asia/Tokyo' },
    });
    for (const invalid of [{ ...step, timeZone: '+08:00' }, { ...step, time: undefined, timeZone: 'UTC' }]) {
      const json = JSON.stringify({ mode: 'log-step', url, step: invalid });
      await page.goto('about:blank');
      await page.goto(`${baseUrl}#prefill=${Buffer.from(json).toString('base64url')}`);
      await page.locator('.zj-mobile-card').waitFor();
      assert.equal(new URL(page.url()).hash, '');
      assert.equal(await dialog.count(), 0);
      assert.deepEqual(await readApplications(page), persisted);
    }
    assert.deepEqual(errors, []);
  });

  it('已结束申请可忽略或独立建档，取消第二步保留空流程，歧义选择不提前保存', async (t) => {
    const { page, context, errors } = await createIsolatedPage({ width: 320, height: 720 });
    t.after(() => context.close());
    const profile = { company: '虚构青禾', position: '开发' };
    const dialog = page.getByRole('dialog');
    const payload = { mode: 'log-step', ...profile, step: { kind: 'interview', roundLabel: '技术面' } } as const;
    await visitPrefill(page, { mode: 'create-job', ...profile });
    await dialog.getByRole('button', { name: '添加' }).click();
    await page.getByRole('button', { name: /^已挂 ·/ }).click();
    await page.locator('[data-action="undo-result"]').waitFor();
    const [ended] = await readApplications(page);
    await visitPrefill(page, payload);
    await dialog.getByRole('button', { name: /恢复跟进/ }).waitFor();
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    await dialog.getByRole('button', { name: '忽略' }).click();
    assert.deepEqual(await readApplications(page), [ended]);
    await visitPrefill(page, { ...payload, jobId: ended!.id });
    await dialog.getByRole('button', { name: '新建岗位并继续登记' }).click();
    assert.deepEqual(await readApplications(page), [ended]);
    await dialog.getByRole('button', { name: '添加' }).click();
    assert.equal(await dialog.getByLabel('自定义轮次', { exact: true }).inputValue(), '技术面');
    await dialog.getByRole('button', { name: '取消' }).click();
    const jobs = await readApplications(page);
    const active = jobs.find(job => job.id !== ended!.id)!;
    assert.equal(jobs.length, 2);
    assert.deepEqual(jobs.find(job => job.id === ended!.id), ended);
    assert.equal(active.version, 1);
    assert.deepEqual(active.flow, []);
    await visitPrefill(page, payload);
    await dialog.getByRole('button', { name: '登记' }).waitFor();
    await page.keyboard.press('Escape');
    await visitPrefill(page, { mode: 'create-job', ...profile });
    await dialog.getByRole('button', { name: '添加' }).click();
    await dialog.waitFor({ state: 'hidden' });
    const before = await readApplications(page);
    await visitPrefill(page, { ...payload, jobId: active.id, position: '产品经理' });
    await dialog.getByText('岗位信息不一致，请核对').waitFor();
    assert.equal(await dialog.locator('[data-target-job-id]').count(), 1);
    await page.keyboard.press('Escape');
    await visitPrefill(page, { ...payload, jobId: 'missing' });
    await dialog.getByText('未找到指定岗位，请选择').waitFor();
    await page.keyboard.press('Escape');
    await visitPrefill(page, payload);
    assert.equal(await dialog.locator('[data-target-job-id]').count(), 2);
    await dialog.locator(`[data-target-job-id="${active.id}"]`).click();
    assert.deepEqual(await readApplications(page), before);
    await dialog.getByRole('button', { name: '登记' }).click();
    await dialog.waitFor({ state: 'hidden' });
    const after = await readApplications(page);
    assert.deepEqual(after.filter(job => job.id !== active.id), before.filter(job => job.id !== active.id));
    assert.equal(after.find(job => job.id === active.id)!.version, 2);
    assert.deepEqual(errors, []);
  });

  it('完整用户流程：空板起步、建档加星补资料、二面时间与已面视觉、改旧/撤回、结果与恢复、固定布局、备份导入导出', async () => {
    const { context, page, errors } = await createIsolatedPage();
    try {
      // 1. 正式 / 初始无样例零记录 + MiSans 加载确认
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: '还没有记录岗位' }).waitFor();
      assert.equal(await page.locator('.zj-jobs-section .zj-section-count').count(), 0);
      assert.equal(await page.getByRole('button', { name: '添加岗位' }).count(), 1);
      assert.equal(await page.locator('.zj-section-heading h1').innerText(), '岗位进展');
      assert.equal(await page.locator('.zj-desktop-card').count(), 0);
      const fontReady = await page.evaluate(async () => {
        await document.fonts.ready;
        return document.fonts.check('600 16px "MiSans VF"');
      });
      assert.equal(fontReady, true, 'MiSans VF 应在正式页面成功加载');

      // 2. 只贴链接建档 → 加星 → 补充资料（保留原链接）
      const addJobButton = page.locator('.zj-section-heading [data-action="add-job"]');
      await addJobButton.press('Enter');
      const jobDialog = page.locator('dialog[open].zj-dialog-form');
      await jobDialog.getByLabel('招聘链接（http / https）').fill('https://jobs.example.com/p/42');
      await jobDialog.getByRole('button', { name: '添加' }).press('Enter');

      const card = page.locator('.zj-desktop-card').first();
      await card.waitFor();
      await jobDialog.waitFor({ state: 'hidden' });
      assert.ok(await addJobButton.evaluate(el => el === document.activeElement), '建档后焦点应回到筛选旁的添加岗位');
      assert.equal(await page.locator('.zj-board-controls h1.zj-sr-only').count(), 1);
      assert.equal(await page.locator('.zj-jobs-section .zj-section-count').count(), 0);
      assert.ok((await card.textContent())?.includes('jobs.example.com/p/42'));
      assert.ok((await card.textContent())?.includes('尚未登记进展'));

      // 默认跟进中筛选会移除已挂岗位，撤销入口仍须可通过键盘操作。
      await card.getByRole('button', { name: /^已挂 ·/ }).press('Enter');
      await card.waitFor({ state: 'detached' });
      const undoResult = page.locator('[data-action="undo-result"]');
      assert.ok(await undoResult.evaluate(el => el === document.activeElement));
      await undoResult.press('Enter');
      await card.waitFor();
      assert.equal(await card.locator('.zj-result-badge').count(), 0);

      await card.getByRole('button', { name: /星标/ }).press('Enter');
      assert.equal(
        await card.getByRole('button', { name: /取消星标/ }).getAttribute('aria-pressed'),
        'true',
      );
      assert.ok(await card.getByRole('button', { name: /取消星标/ }).evaluate(el => el === document.activeElement), '加星后焦点应留在该岗位的星标按钮');

      await card.getByRole('button', { name: /补资料/ }).click();
      await jobDialog.getByLabel('公司').fill('青禾科技');
      await jobDialog.getByLabel('职位').fill('后端开发实习生');
      await jobDialog.getByLabel('地点（可选）').fill('北京');
      await jobDialog.getByLabel('薪资（可选）').fill('300 元/天');
      await jobDialog.getByRole('button', { name: '保存' }).click();

      await page.getByRole('heading', { name: '青禾科技' }).waitFor();
      assert.ok((await card.textContent())?.includes('后端开发实习生'));
      const detail = page.locator('dialog[open].zj-dialog-detail');
      await card.getByRole('button', { name: /岗位详情/ }).click();
      await page.keyboard.press('Shift+Tab');
      assert.equal(await detail.locator('.zj-dialog-actions button:focus').textContent(), '关闭');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), '关闭详情');
      await detail.locator('[data-detail-action="rejected"]').click();
      await detail.locator('[data-detail-action="undo"]').click();
      await detail.getByText('已撤销结果变更').waitFor();
      assert.equal(await detail.locator('[data-detail-action="restore"]').count(), 0);
      assert.ok((await detail.textContent())?.includes('北京'));
      assert.ok((await detail.textContent())?.includes('300 元/天'));
      assert.equal(
        await detail.locator('a[href="https://jobs.example.com/p/42"]').count(),
        1,
        '补充资料后原链接仍须可打开',
      );

      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-action')), 'inspect-details');

      // 3. 经「其他进展」手选二面含时间 → 刷新验证持久化 → 直达「二面已面」与降字重视觉
      await card.getByRole('button', { name: /更多操作/ }).click();
      await page.getByRole('button', { name: '登记其他进展' }).click();
      const stepDialog = page.locator('dialog[open]');
      await stepDialog.getByLabel('环节类型').selectOption('interview');
      await stepDialog.getByLabel('面试轮次').selectOption('二面');
      await stepDialog.getByLabel('日期（可选）').fill('2026-11-27');
      await stepDialog.getByLabel('时间（可选）').fill('15:00');
      await stepDialog.getByRole('button', { name: '登记' }).click();

      const pendingTime = card.locator('strong.zj-step-time');
      await pendingTime.waitFor();
      assert.ok((await pendingTime.textContent())?.includes('11月27日 周五 15:00'));
      const pendingWeight = await pendingTime.evaluate((el) =>
        Number(getComputedStyle(el).fontWeight),
      );
      assert.ok(pendingWeight >= 600, `待面试时间应加粗，实际 fontWeight=${pendingWeight}`);

      // 近期安排出现
      const agenda = page.locator('.zj-agenda-section');
      await page.locator('[data-page="schedule"]').click();
      assert.ok((await agenda.textContent())?.includes('青禾科技 · 二面'));
      await page.locator('[data-page="board"]').click();

      // 刷新页面从 IndexedDB 读回
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: '青禾科技' }).waitFor();
      await page.locator('[data-page="schedule"]').click();
      assert.ok((await page.locator('.zj-agenda-section').textContent())?.includes('青禾科技 · 二面'));
      await page.locator('[data-page="board"]').click();

      // 标记二面已面：保留原时间并降低字重，移出近期安排（状态直达按钮）
      await card.getByRole('button', { name: '二面已面' }).click();
      const pastTime = card.locator('span.zj-step-time.is-past');
      await pastTime.waitFor();
      assert.ok((await pastTime.textContent())?.includes('11月27日 周五 15:00'));
      const pastWeight = await pastTime.evaluate((el) =>
        Number(getComputedStyle(el).fontWeight),
      );
      assert.ok(pastWeight < pendingWeight, `已面时间应降低字重，${pastWeight} < ${pendingWeight}`);
      await page.locator('[data-page="schedule"]').click();
      assert.ok((await agenda.textContent())?.includes('暂无安排'));
      await page.locator('[data-page="board"]').click();

      // 4. 经「其他进展」追加书面 Offer（仅填日期，不补 00:00）→ 改旧节点二面 → 撤回末步 Offer
      await card.getByRole('button', { name: /更多操作/ }).click();
      await page.getByRole('button', { name: '登记其他进展' }).click();
      await stepDialog.getByLabel('环节类型').selectOption('written_offer');
      await stepDialog.getByLabel('日期（可选）').fill('2026-12-05');
      await stepDialog.getByRole('button', { name: '登记' }).click();

      await card.locator('.zj-step.is-offer').waitFor();
      const offerText = await card.locator('.zj-step.is-offer').textContent();
      assert.ok(offerText?.includes('答复截至 12月5日 周六'));
      assert.ok(!offerText?.includes('00:00'), '仅日期不得补出 00:00');
      await page.locator('[data-page="schedule"]').click();
      assert.ok((await agenda.textContent())?.includes('答复截至'));
      await page.locator('[data-page="board"]').click();

      // 编辑早期节点「二面」：必须明示节点并保留后续 Offer
      await card.getByRole('button', { name: /编辑二面/ }).click();
      assert.ok(
        (await stepDialog.locator('.zj-step-context-banner').textContent())?.includes('二面 · 已面'),
      );
      await stepDialog.getByLabel('日期（可选）').fill('2026-11-28');
      await stepDialog.getByLabel('时间（可选）').fill('');
      await stepDialog.getByRole('button', { name: '保存修改' }).click();
      await card.getByText('11月28日 周六').waitFor();
      assert.ok((await card.textContent())?.includes('书面 Offer'));

      await page.locator('[data-category="all"]').click();
      // 5. 经「更多」菜单的申请结果组登记已拒（移出近期安排）→ 卡面「更正结果」改为已挂 → 直达恢复跟进（近期安排恢复）
      await card.getByRole('button', { name: /更多操作/ }).click();
      await page.getByRole('button', { name: '已拒，我主动拒绝' }).click();
      await card.locator('.zj-result-badge', { hasText: '已拒' }).waitFor();
      await page.locator('[data-page="schedule"]').click();
      await agenda.getByText('暂无安排').waitFor();
      await page.locator('[data-page="board"]').click();

      await card.getByRole('button', { name: '更正结果' }).click();
      await page.getByRole('button', { name: '已挂，招聘方结束' }).click();
      await card.locator('.zj-result-badge', { hasText: '已挂' }).waitFor();

      await card.getByRole('button', { name: '恢复跟进' }).click();
      await card.locator('.zj-result-badge').waitFor({ state: 'detached' });
      await page.locator('[data-page="schedule"]').click();
      await agenda.getByText('12月5日 周六').waitFor();
      await page.locator('[data-page="board"]').click();

      // 撤回末步书面 Offer，回到二面（末节点编辑面板内撤回）
      await card.getByRole('button', { name: /编辑书面 Offer/ }).click();
      await page.getByRole('button', { name: /撤回末步/ }).click();
      await card.locator('.zj-step.is-offer').waitFor({ state: 'detached' });

      await page.getByRole('button', { name: '设置' }).click();
      const settingsDialog = page.locator('dialog[open]');
      assert.equal(await settingsDialog.locator('[data-scope]').count(), 0);
      await settingsDialog.getByRole('button', { name: '完成' }).click();

      // 桌面端仍保持岗位进展在先且无横向溢出
      const desktopOrder = await page
        .locator('.zj-app-modules > section')
        .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
      assert.deepEqual(desktopOrder, ['岗位进展']);
      const desktopOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      assert.equal(desktopOverflow, false, '桌面视口不得出现横向溢出');

      // 切至手机视口：验证更新菜单可编辑已有进展岗位的资料
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('.zj-mobile-card').first().waitFor();
      const mobileOrder = await page
        .locator('.zj-app-modules > section')
        .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
      assert.deepEqual(mobileOrder, ['岗位进展']);

      // 回归验证：手机端已有进展的岗位仍可通过「更多」菜单进入编辑岗位资料
      const mobileCard = page.locator('.zj-mobile-card').first();
      await mobileCard.waitFor();
      await mobileCard.getByRole('button', { name: /更多操作/ }).click();
      // 手机正式页面用底部面板承载更多菜单，菜单项在背幕内
      await page.locator('.zj-menu-sheet-backdrop').getByRole('button', { name: '岗位详情' }).click();
      await detail.getByRole('button', { name: '编辑资料' }).click();
      await jobDialog.waitFor();
      assert.equal(
        await jobDialog.getByLabel('公司').inputValue(),
        '青禾科技',
        '手机菜单应能打开当前岗位的编辑岗位资料弹窗',
      );
      await jobDialog.getByRole('button', { name: '取消' }).click();

      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-action')), 'open-more-menu');
      await mobileCard.locator('.zj-timeline-wrap').waitFor();
      const mobileOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      assert.equal(mobileOverflow, false, '手机视口不得出现横向溢出');

      // 7. 导出 JSON → 非空看板拒绝导入 → 新空板恢复完整数据与固定布局
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.getByRole('button', { name: '设置' }).click();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        settingsDialog.getByRole('button', { name: '导出备份' }).click(),
      ]);
      const backupPath = await download.path();
      assert.ok(backupPath);
      const backupRaw = await fs.readFile(backupPath, 'utf8');
      const parsed = JSON.parse(backupRaw);
      assert.equal(parsed.applications.length, 1);

      // 非空板拒绝导入
      const fileChooserPromise = page.waitForEvent('filechooser');
      await settingsDialog.getByRole('button', { name: '从文件导入' }).click();
      const chooser1 = await fileChooserPromise;
      await chooser1.setFiles(backupPath);
      await settingsDialog.getByRole('alert').waitFor();
      assert.ok((await settingsDialog.getByRole('alert').textContent())?.includes('已有'));
      await settingsDialog.getByRole('button', { name: '完成' }).click();

      // 新空板上下文恢复备份
      const fresh = await createIsolatedPage({ width: 390, height: 844 });
      try {
        await fresh.page.goto(baseUrl, { waitUntil: 'networkidle' });
        await fresh.page.getByRole('heading', { name: '还没有记录岗位' }).waitFor();
        await fresh.page.getByRole('button', { name: '设置' }).click();
        const freshSettings = fresh.page.locator('dialog[open]');
        const fc2 = fresh.page.waitForEvent('filechooser');
        await freshSettings.getByRole('button', { name: '从文件导入' }).click();
        const hidden = { modules: [
          { id: 'jobs', visible: false }, { id: 'schedule', visible: false },
        ] };
        parsed.preferences = {
          shared: hidden,
          mobile: { overridden: true, layout: hidden },
          desktop: { overridden: true, layout: hidden },
        };
        await (await fc2).setFiles({
          name: 'hidden-layout.json', mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(parsed)),
        });
        await freshSettings.locator('.zj-settings-note').waitFor();
        await freshSettings.getByRole('button', { name: '完成' }).click();

        await fresh.page.getByRole('heading', { name: '青禾科技' }).waitFor();
        const restoredOrder = await fresh.page
          .locator('.zj-app-modules > section')
          .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
        assert.deepEqual(restoredOrder, ['岗位进展'], '恢复后应使用固定岗位页');
        await fresh.page.setViewportSize({ width: 1200, height: 860 });
        await fresh.page.locator('.zj-workspace-calendar').waitFor();
        await fresh.page.locator('.zj-desktop-card', { hasText: '青禾科技' }).waitFor();
        assert.equal(fresh.errors.length, 0);
      } finally {
        await fresh.context.close();
      }

      assert.equal(errors.length, 0);
    } finally {
      await context.close();
    }
  });

  it('双标签并发过时请求冲突检测，以及已打开页面断网后本地写入与重读', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const tabA = await context.newPage();
    const tabB = await context.newPage();
    const errors: string[] = [];
    tabA.on('pageerror', (e) => errors.push(e.message));
    tabB.on('pageerror', (e) => errors.push(e.message));

    try {
      // Tab A 建档并登记二面
      await tabA.goto(baseUrl, { waitUntil: 'networkidle' });
      await tabA.getByRole('button', { name: '添加岗位' }).first().click();
      const dA = tabA.locator('dialog[open]');
      await dA.getByLabel('公司').fill('栖原软件');
      await dA.getByLabel('职位').fill('平台工程师');
      await dA.getByRole('button', { name: '添加' }).click();

      const cardA = tabA.locator('.zj-desktop-card').first();
      await cardA.getByRole('button', { name: /更多操作/ }).click();
      await tabA.getByRole('button', { name: '登记其他进展' }).click();
      await tabA.locator('dialog[open]').getByLabel('面试轮次').selectOption('二面');
      await tabA.locator('dialog[open]').getByRole('button', { name: '登记' }).click();
      await cardA.locator('.zj-step-title', { hasText: '二面' }).waitFor();

      // Tab B 同步打开同一看板，此时看到版本 2（二面）
      await tabB.goto(baseUrl, { waitUntil: 'networkidle' });
      const cardB = tabB.locator('.zj-desktop-card').first();
      await cardB.locator('.zj-step-title', { hasText: '二面' }).waitFor();

      // Tab A 再新增三面（版本升为 3）
      await cardA.getByRole('button', { name: /更多操作/ }).click();
      await tabA.getByRole('button', { name: '登记其他进展' }).click();
      await tabA.locator('dialog[open]').getByLabel('面试轮次').selectOption('三面');
      await tabA.locator('dialog[open]').getByRole('button', { name: '登记' }).click();
      await cardA.locator('.zj-step-title', { hasText: '三面' }).waitFor();

      // Tab B 仍以旧版本经末节点编辑面板请求撤回二面 → 必须提示冲突且保留三面
      await cardB.getByRole('button', { name: /编辑二面/ }).click();
      await tabB.getByRole('button', { name: /撤回末步/ }).click();
      const bannerB = tabB.locator('.zj-feedback-banner[data-tone="conflict"]');
      await bannerB.waitFor();

      // 冲突时末节点编辑面板按设计保持打开（原生 dialog），先经 .zj-dialog 的「取消」关闭再操作横幅
      await tabB.locator('dialog[open].zj-dialog').getByRole('button', { name: '取消' }).click();
      // 点击「刷新查看」：重读到二面与三面，同时冲突提示保留直到关闭
      await bannerB.getByRole('button', { name: '刷新查看' }).click();
      await cardB.locator('.zj-step-title', { hasText: '三面' }).waitFor();
      assert.equal(await bannerB.isVisible(), true, '主动刷新后应保留未关闭的冲突提示');
      await bannerB.getByRole('button', { name: '关闭提示' }).click();
      assert.equal(await bannerB.isVisible(), false);

      // 已打开页面断网（离线）本地写入并重读
      await context.setOffline(true);
      await tabA.getByRole('button', { name: '添加岗位' }).first().click();
      const offlineDialog = tabA.locator('dialog[open]');
      await offlineDialog.getByLabel('招聘链接（http / https）').fill('https://offline.example.com/job/9');
      await offlineDialog.getByRole('button', { name: '添加' }).click();
      await tabA.getByText('offline.example.com/job/9').waitFor();

      await context.setOffline(false);
      await tabA.reload({ waitUntil: 'networkidle' });
      await tabA.getByText('offline.example.com/job/9').waitFor();
      assert.equal(errors.length, 0);
    } finally {
      await context.close();
    }
  });

  it('补齐实测：公司＋职位建档、双岗位加星还原排序、笔试派生/完成、一面直达OC撤回保留星标、改早期一面仍显二面、刷新返回岗位页', async () => {
    const { context, page, errors } = await createIsolatedPage();
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: '还没有记录岗位' }).waitFor();

      // 1. 用公司＋职位直接建档（不填链接）并录入第二份岗位
      await page.getByRole('button', { name: '添加岗位' }).first().click();
      const jobDialog = page.locator('dialog[open]');
      await jobDialog.getByLabel('公司').fill('星河数科');
      await jobDialog.getByLabel('职位').fill('全栈工程师');
      await jobDialog.getByRole('button', { name: '添加' }).click();

      const starRiverCard = page.locator('.zj-desktop-card[aria-label="星河数科"]');
      await starRiverCard.waitFor();
      assert.ok((await starRiverCard.textContent())?.includes('全栈工程师'));
      assert.equal(await starRiverCard.locator('a').count(), 0, '无链接建档不应生成外链');

      await page.getByRole('button', { name: '添加岗位' }).first().click();
      await jobDialog.getByLabel('公司').fill('极光云');
      await jobDialog.getByLabel('职位').fill('前端工程师');
      await jobDialog.getByRole('button', { name: '添加' }).click();

      const auroraCard = page.locator('.zj-desktop-card[aria-label="极光云"]');
      await auroraCard.waitFor();

      // 2. 两份岗位加星再取消，验证新投递置顶与普通组顺序
      const unstarredOrder = await page
        .locator('.zj-desktop-card')
        .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
      assert.deepEqual(unstarredOrder, ['极光云', '星河数科'], '新投递岗位应排在上方');
      const [firstName, secondName] = unstarredOrder as [string, string];
      const firstCard = page.locator(`.zj-desktop-card[aria-label="${firstName}"]`);
      const secondCard = page.locator(`.zj-desktop-card[aria-label="${secondName}"]`);

      await secondCard.locator('button[data-action="toggle-star"][aria-pressed="false"]').click();
      await secondCard.locator('button[data-action="toggle-star"][aria-pressed="true"]').waitFor();
      assert.deepEqual(
        await page
          .locator('.zj-desktop-card')
          .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))),
        [secondName, firstName],
        '第二份岗位加星后应置顶到第一位',
      );

      await firstCard.locator('button[data-action="toggle-star"][aria-pressed="false"]').click();
      await firstCard.locator('button[data-action="toggle-star"][aria-pressed="true"]').waitFor();
      assert.equal(
        await firstCard.locator('button[data-action="toggle-star"]').getAttribute('aria-pressed'),
        'true',
      );
      assert.equal(
        await secondCard.locator('button[data-action="toggle-star"]').getAttribute('aria-pressed'),
        'true',
      );

      await secondCard.locator('button[data-action="toggle-star"][aria-pressed="true"]').click();
      await secondCard.locator('button[data-action="toggle-star"][aria-pressed="false"]').waitFor();
      assert.deepEqual(
        await page
          .locator('.zj-desktop-card')
          .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))),
        [firstName, secondName],
        '取消其中一份星标后应回落到普通组',
      );

      await firstCard.locator('button[data-action="toggle-star"][aria-pressed="true"]').click();
      await firstCard.locator('button[data-action="toggle-star"][aria-pressed="false"]').waitFor();
      assert.deepEqual(
        await page
          .locator('.zj-desktop-card')
          .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))),
        unstarredOrder,
        '两份岗位均取消星标后应恢复普通组顺序',
      );

      // 3. 笔试截止派生到近期安排、标记完成后消失
      await starRiverCard.getByRole('button', { name: /更多操作/ }).click();
      await page.getByRole('button', { name: '登记其他进展' }).click();
      const stepDialog = page.locator('dialog[open]');
      await stepDialog.getByLabel('环节类型').selectOption('assessment');
      await stepDialog.getByLabel('日期（可选）').fill('2026-12-02');
      await stepDialog.getByLabel('时间（可选）').fill('19:30');
      await stepDialog.getByRole('button', { name: '登记' }).click();

      const agenda = page.locator('.zj-agenda-section');
      await page.locator('[data-page="schedule"]').click();
      await agenda.getByText('星河数科 · 笔试 / 测评').waitFor();
      const agendaText = (await agenda.textContent()) ?? '';
      assert.ok(agendaText.includes('笔试截止'));
      assert.ok(agendaText.includes('12月2日 周三 19:30'));

      await page.locator('[data-page="board"]').click();
      await starRiverCard.getByRole('button', { name: '笔试已完成' }).click();
      await starRiverCard.locator('.zj-step-title', { hasText: '已完成' }).waitFor();
      await page.locator('[data-page="schedule"]').click();
      await agenda.getByText('暂无安排').waitFor();
      await page.locator('[data-page="board"]').click();

      // 4. 极光云加星后：一面 → 直接登记 OC → 连续撤回到空仍保留岗位星标
      await auroraCard.locator('button[data-action="toggle-star"][aria-pressed="false"]').click();
      await auroraCard.locator('button[data-action="toggle-star"][aria-pressed="true"]').waitFor();
      assert.equal(
        await auroraCard.locator('button[data-action="toggle-star"]').getAttribute('aria-pressed'),
        'true',
      );

      await auroraCard.getByRole('button', { name: /更多操作/ }).click();
      await page.getByRole('button', { name: '登记其他进展' }).click();
      await stepDialog.getByLabel('环节类型').selectOption('interview');
      await stepDialog.getByLabel('面试轮次').selectOption('一面');
      await stepDialog.getByRole('button', { name: '登记' }).click();
      await auroraCard.locator('.zj-step-title', { hasText: '一面' }).waitFor();

      await auroraCard.getByRole('button', { name: /更多操作/ }).click();
      await page.getByRole('button', { name: '登记其他进展' }).click();
      await stepDialog.getByLabel('环节类型').selectOption('oc');
      await stepDialog.getByRole('button', { name: '登记' }).click();
      await auroraCard.locator('.zj-step.is-offer').waitFor();
      assert.ok((await auroraCard.textContent())?.includes('OC'));

      // 撤回 OC（经末节点操作面板）
      await auroraCard.getByRole('button', { name: /操作OC/ }).click();
      await page.getByRole('button', { name: /撤回末步/ }).click();
      await auroraCard.locator('.zj-step.is-offer').waitFor({ state: 'detached' });
      await auroraCard.locator('.zj-step-title', { hasText: '一面' }).waitFor();

      // 撤回唯一的一面回到空流程，岗位与星标必须保留
      await auroraCard.getByRole('button', { name: /编辑一面/ }).click();
      await page.getByRole('button', { name: /撤回末步/ }).click();
      await auroraCard.getByText('尚未登记进展').waitFor();
      assert.equal(
        await auroraCard.getByRole('button', { name: /取消星标/ }).getAttribute('aria-pressed'),
        'true',
        '撤回到空流程后仍应保留岗位星标',
      );

      // 5. 修改早期一面后仍显示最新的二面
      await auroraCard.getByRole('button', { name: /更多操作/ }).click();
      await page.getByRole('button', { name: '登记其他进展' }).click();
      await stepDialog.getByLabel('环节类型').selectOption('interview');
      await stepDialog.getByLabel('面试轮次').selectOption('一面');
      await stepDialog.getByLabel('日期（可选）').fill('2026-11-28');
      await stepDialog.getByRole('button', { name: '登记' }).click();

      await auroraCard.getByRole('button', { name: /更多操作/ }).click();
      await page.getByRole('button', { name: '登记其他进展' }).click();
      await stepDialog.getByLabel('环节类型').selectOption('interview');
      await stepDialog.getByLabel('面试轮次').selectOption('二面');
      await stepDialog.getByLabel('日期（可选）').fill('2026-11-30');
      await stepDialog.getByLabel('时间（可选）').fill('14:00');
      await stepDialog.getByRole('button', { name: '登记' }).click();
      await auroraCard.locator('.zj-step-title', { hasText: '二面' }).waitFor();

      await auroraCard.getByRole('button', { name: /编辑一面/ }).click();
      await stepDialog.getByLabel('面试状态').selectOption('completed');
      await stepDialog.getByLabel('日期（可选）').fill('2026-11-29');
      await stepDialog.getByRole('button', { name: '保存修改' }).click();

      await auroraCard.getByText('11月29日 周日').waitFor();
      const auroraSteps = await auroraCard
        .locator('.zj-step-title')
        .evaluateAll((els) => els.map((e) => e.textContent?.trim() ?? ''));
      assert.equal(auroraSteps[auroraSteps.length - 1]?.startsWith('二面'), true);

      await page.setViewportSize({ width: 390, height: 844 });
      const mobileAurora = page.locator('.zj-mobile-card', { hasText: '极光云' });
      await mobileAurora.waitFor();
      assert.ok(
        (await mobileAurora.locator('.zj-step[data-current]').first().textContent())?.includes('二面'),
        '手机默认视口在修改早期一面后仍应展示最新的二面',
      );
      await page.setViewportSize({ width: 1280, height: 860 });

      await page.reload({ waitUntil: 'networkidle' });
      assert.equal(await page.locator('.zj-agenda-section').count(), 0);
      await page.locator('section[aria-label="岗位进展"]').waitFor();

      await page.reload({ waitUntil: 'networkidle' });
      assert.equal(
        await page.locator('section[aria-label="近期安排"]').count(),
        0,
        '隐藏的近期安排模块在刷新后应保持隐藏',
      );
      await page.locator('section[aria-label="岗位进展"]').waitFor();
      assert.equal(errors.length, 0);
    } finally {
      await context.close();
    }
  });
});
