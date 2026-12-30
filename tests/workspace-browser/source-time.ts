import assert from 'node:assert/strict';
import type { Page } from '@playwright/test';
import type { Job } from '../../src/domain/index.ts';

/** 在两端的正式构建里走同一条录入路径，分别直读 IndexedDB 和 D1。 */
export async function checkTokyoSourceTime(page: Page, baseUrl: string, readJob: () => Promise<Job>) {
  page.setDefaultTimeout(8000);
  const date = '2027-04-16';
  const when = { precision: 'datetime', date, time: '14:00', timeZone: 'Asia/Shanghai' } as const;
  const dialog = page.getByRole('dialog');
  const zone = dialog.getByLabel('时区');
  const clock = dialog.getByLabel('时间（可选）');
  const preview = dialog.locator('.zj-local-time-preview');
  const closeFormWith = async (name: '登记' | '保存修改' | '取消') => {
    await dialog.getByRole('button', { name, exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  };
  const prefill = async (timeZone?: string) => {
    const payload = {
      mode: 'log-step', company: '虚构晴海', position: '软件开发',
      step: { kind: 'interview', date, time: when.time, timeZone },
    };
    await page.goto('about:blank');
    await page.goto(baseUrl + '#prefill=' + Buffer.from(JSON.stringify(payload)).toString('base64url'));
    await dialog.waitFor();
  };
  const checkShanghai = async () => {
    assert.equal(await clock.inputValue(), when.time);
    assert.equal(await zone.inputValue(), when.timeZone);
    assert.equal(await preview.innerText(), '本地时间 2027-04-16 15:00（Asia/Tokyo）');
  };

  // 旧链接先确认建档。第二步的 14:00 没有来源时区，不能按设备时间保存。
  await prefill();
  assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'Asia/Tokyo');
  await dialog.getByRole('button', { name: '添加' }).click();
  await dialog.getByText(/链接未注明时区/).waitFor();
  const created = await readJob();
  assert.deepEqual(created.flow, []);
  assert.equal(await zone.inputValue(), '');
  assert.equal(await clock.inputValue(), when.time);
  await dialog.getByRole('button', { name: '登记', exact: true }).click();
  assert.match(await dialog.getByRole('alert').innerText(), /IANA 时区/);
  assert.equal(await zone.evaluate(el => document.activeElement === el), true);
  assert.deepEqual(await readJob(), created);
  await zone.fill(when.timeZone);
  await checkShanghai();
  await closeFormWith('登记');
  await page.reload();
  assert.match(await page.locator('.zj-step-time').innerText(), /15:00\s+原 2027-04-16 14:00 Asia\/Shanghai/);
  const saved = await readJob();
  assert.equal(saved.version, created.version + 1);
  const node = saved.flow[0]!;
  assert.deepEqual(saved.flow, [{ id: node.id, kind: 'interview', round: '一面', status: 'pending', scheduledAt: when }]);

  // 改期仍编辑来源值，保留节点 ID。清空时刻后去掉时区与预览。
  const first = page.getByRole('button', { name: /编辑一面/ });
  await first.click();
  await checkShanghai();
  await clock.fill('14:30');
  assert.equal(await preview.innerText(), '本地时间 2027-04-16 15:30（Asia/Tokyo）');
  await closeFormWith('保存修改');
  assert.deepEqual((await readJob()).flow, [{ ...node, scheduledAt: { ...when, time: '14:30' } }]);
  await first.click();
  assert.equal(await zone.inputValue(), when.timeZone);
  await clock.fill('');
  assert.equal(await zone.isVisible(), false);
  assert.equal(await preview.isVisible(), false);
  await closeFormWith('保存修改');
  assert.deepEqual((await readJob()).flow, [{ ...node, scheduledAt: { precision: 'date', date } }]);
  assert.doesNotMatch(await page.locator('.zj-step-time').innerText(), /\d{2}:\d{2}|Asia\//);

  // 手动新建可改掉显示的本地初值。带来源的预填直接沿用通知时区。
  await page.getByRole('button', { name: /更多操作/ }).click();
  await page.getByRole('button', { name: '登记其他进展' }).click();
  await dialog.getByLabel('日期（可选）').fill(date);
  await clock.fill(when.time);
  assert.ok(await zone.isVisible());
  assert.equal(await zone.inputValue(), 'Asia/Tokyo');
  await zone.fill(when.timeZone);
  await checkShanghai();
  await closeFormWith('登记');
  const manual = await readJob();
  assert.deepEqual(manual.flow[1], {
    id: manual.flow[1]!.id, kind: 'interview', round: '二面', status: 'pending', scheduledAt: when,
  });
  await page.reload();
  assert.match(await page.locator('.zj-step-time').last().innerText(), /15:00\s+原 2027-04-16 14:00 Asia\/Shanghai/);
  await page.getByRole('button', { name: /编辑二面/ }).click();
  await checkShanghai();
  await closeFormWith('取消');
  await prefill(when.timeZone);
  await checkShanghai();
  assert.deepEqual(await readJob(), manual);
  await closeFormWith('登记');
  const confirmed = await readJob();
  assert.deepEqual(confirmed.flow[2], {
    id: confirmed.flow[2]!.id, kind: 'interview', round: '三面', status: 'pending', scheduledAt: when,
  });
}
