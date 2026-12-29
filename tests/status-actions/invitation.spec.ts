import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Locator, Page } from '@playwright/test';
import type { Job } from '../../src/domain/index.ts';
import type { InvitationDetail, InvitationMessage } from '../../src/data/contract.ts';
import { encodePrefill } from '../../src/ui/prefill.ts';
import { openMoreMenu, openOtherProgress, stepTitles } from './flows.ts';
import { startIdbBoard, type IdbBoard } from './harness-idb.ts';

const company = '雾盒工坊';
const position = '星图开发';
const meeting = 'https://meet.example.test/room/blue?session=invitation-private';
const message = '第一段\n\n第二段\n> 原通知\n招聘团队\n' + meeting + '&token=' + 'a'.repeat(320);
const card = (page: Page) => page.locator('article[data-job-id]').first();
const invitation = (page: Page) => page.locator('.zj-invitation-dialog[open]');
const editor = (page: Page) => page.locator('.zj-dialog-step[open]');
const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true });

async function addJob(page: Page) {
  page.setDefaultTimeout(7000);
  await button(page, '添加岗位').click();
  const dialog = page.locator('.zj-dialog-form[open]');
  await dialog.getByLabel('公司').fill(company);
  await dialog.getByLabel('职位').fill(position);
  await button(dialog, '添加').click();
  await card(page).waitFor();
}

async function readBoard(page: Page) {
  type StoredMessage = { jobId: string; nodeId: string; version: number; message: InvitationMessage };
  return page.evaluate(() => new Promise<{
    job: Job; details: InvitationDetail[]; messages: StoredMessage[];
  }>((resolve, reject) => {
    const open = indexedDB.open('zakoujob-board');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const tx = database.transaction(['jobs', 'invitations', 'invitationMessages']);
      const jobs = tx.objectStore('jobs').getAll();
      const invitations = tx.objectStore('invitations').getAll();
      const messages = tx.objectStore('invitationMessages').getAll();
      tx.oncomplete = () => resolve({ job: jobs.result[0], details: invitations.result, messages: messages.result });
      tx.onabort = () => reject(tx.error);
      database.close();
    };
  }));
}

async function saveStep(page: Page, label = '保存修改') {
  await button(editor(page), label).click();
  await editor(page).waitFor({ state: 'hidden' });
}

async function supplement(page: Page) {
  await button(editor(page), '补充邀请').click();
  const form = editor(page).locator('.zj-invitation-editor');
  await form.getByLabel('形式').selectOption('online');
  await form.getByLabel('会议入口').fill(meeting);
  await form.getByLabel('准备事项').fill('带一份项目介绍');
  await form.locator('summary').click();
  await form.getByLabel('主题').fill('虚构通知');
  await form.getByLabel('完整正文', { exact: true }).fill(message);
  await button(form, '返回进展').click();
  await form.getByText('请核对完整正文并确认保存位置。').waitFor();
  await form.getByLabel(/同意将这封信保存在当前浏览器/).check();
  await button(form, '返回进展').click();
}

async function editFirst(page: Page) {
  await card(page).locator('.zj-step-btn').first().click();
  await editor(page).waitFor();
}

async function expectFocus(locator: Locator) {
  assert.equal(await locator.evaluate(el => el === document.activeElement), true);
}

describe('面试邀请 · 正式静态版与独立 IndexedDB', () => {
  let board: IdbBoard;
  before(async () => { board = await startIdbBoard(); });
  after(async () => { await board?.close(); });

  it('预填拒绝私有字段和改期指令，确认后才晋级，更正与撤回保留人工状态', async t => {
    const { page, context, errors } = await board.newPage({ width: 390, height: 844 });
    t.after(() => context.close());
    const logs: string[] = [];
    page.on('console', event => logs.push(event.text()));
    await addJob(page);
    await openOtherProgress(page);
    await editor(page).getByLabel('日期').fill('2030-04-11');
    await supplement(page);
    await saveStep(page, '登记');
    const first = await readBoard(page);
    const jobId = first.job.id;
    const step = { kind: 'interview', date: '2030-04-12' } as const;
    const payload = { mode: 'log-step', jobId, step } as const;
    let index = 0;
    async function open(encoded: string) {
      await page.goto(board.baseUrl + '?fixture=' + ++index + '#prefill=' + encoded);
      await card(page).waitFor();
      await page.waitForFunction(() => !window.location.hash);
    }
    for (const invalid of [
      { ...payload, invitation: { message: { text: message } } },
      { ...payload, step: { ...step, entryUrl: meeting } },
      { ...payload, mode: 'reschedule-step', nodeId: first.job.flow[0]!.id },
    ]) {
      await open(Buffer.from(JSON.stringify(invalid)).toString('base64url'));
      assert.equal(await page.locator('dialog[open]').count(), 0);
      assert.deepEqual(await readBoard(page), first);
    }
    await open(encodePrefill({ ...payload, step: { ...step, sameRound: true } }));
    assert.equal(await editor(page).getByLabel('同轮加试').isChecked(), true);
    await button(editor(page), '取消').click();
    assert.deepEqual(await readBoard(page), first);
    await open(encodePrefill(payload));
    assert.equal(await editor(page).getByLabel('面试轮次').inputValue(), '二面');
    assert.deepEqual(await readBoard(page), first);
    await saveStep(page, '登记');
    assert.deepEqual(await stepTitles(card(page)), ['一面 · 已通过', '二面 · 待面试']);
    const promoted = await readBoard(page);
    assert.equal(promoted.job.version, first.job.version + 1);
    const mail = card(page).locator('.zj-invitation-btn');
    await mail.click();
    await invitation(page).locator('.zj-invitation-text').waitFor();
    assert.equal(await invitation(page).getByText('进入面试').count(), 0);
    assert.equal(await button(invitation(page), '更正邀请').count(), 0);
    await page.keyboard.press('Escape');
    await expectFocus(mail);
    const complete = card(page).getByRole('button', { name: /标记二面已面/ });
    assert.equal(await complete.getAttribute('data-target-step-id'), promoted.job.flow[1]!.id);
    await editFirst(page);
    await editor(page).getByLabel('日期').fill('2030-04-10');
    await saveStep(page);
    assert.deepEqual(await stepTitles(card(page)), ['一面 · 已通过', '二面 · 待面试']);
    await card(page).locator('.zj-step-btn').last().click();
    await editor(page).getByLabel('同轮加试').check();
    await saveStep(page);
    assert.deepEqual(await stepTitles(card(page)), ['一面 · 待面试', '二面 · 待面试']);
    const withdraw = async () => {
      const menu = await openMoreMenu(page, card(page));
      await menu.locator('[data-action="remove-latest-step"]').click();
    };
    await withdraw();
    await card(page).locator('.zj-step').nth(1).waitFor({ state: 'detached' });
    await open(encodePrefill({ ...payload, step: { ...step, sameRound: true } }));
    await saveStep(page, '登记');
    assert.deepEqual(await stepTitles(card(page)), ['一面 · 待面试', '二面 · 待面试']);
    await withdraw();
    await card(page).locator('.zj-step').nth(1).waitFor({ state: 'detached' });
    await open(encodePrefill(payload));
    await saveStep(page, '登记');
    await editFirst(page);
    await editor(page).getByLabel('面试状态').selectOption('completed');
    await saveStep(page);
    await withdraw();
    await card(page).locator('.zj-step').nth(1).waitFor({ state: 'detached' });
    assert.deepEqual(await stepTitles(card(page)), ['一面 · 已面']);
    const beforeWithdraw = await readBoard(page);
    page.once('dialog', confirm => confirm.dismiss());
    await withdraw();
    assert.deepEqual(await readBoard(page), beforeWithdraw);
    page.once('dialog', confirm => confirm.accept());
    await editFirst(page);
    await editor(page).locator('[data-action="withdraw-step"]').click();
    await editor(page).waitFor({ state: 'hidden' });
    const withdrawn = await readBoard(page);
    assert.equal(withdrawn.job.version, beforeWithdraw.job.version + 1);
    assert.deepEqual(withdrawn.details, []);
    assert.deepEqual(withdrawn.messages, []);
    assert.doesNotMatch(logs.join(' '), /invitation-private|虚构通知|招聘团队/);
    assert.deepEqual(errors, []);
  });

  it('粘贴时只保留可核对的文字和链接，逐封确认、读取、复制与删除', async t => {
    const { page, context, errors } = await board.newPage({ width: 390, height: 844 });
    t.after(() => context.close());
    const requested: string[] = [];
    await page.route('https://*.example.test/**', route => {
      requested.push(route.request().url());
      return route.abort();
    });
    await addJob(page);
    await openOtherProgress(page);
    const step = editor(page);
    const supplementButton = button(step, '补充邀请');
    await step.getByLabel('日期').fill('2031-04-13');
    await supplementButton.click();
    const draft = step.locator('.zj-invitation-editor');
    await expectFocus(draft.getByLabel('形式'));
    await page.keyboard.press('Shift+Tab');
    await expectFocus(button(draft, '返回进展'));
    await page.keyboard.press('Tab');
    await expectFocus(draft.getByLabel('形式'));
    await page.keyboard.press('Escape');
    await expectFocus(supplementButton);
    assert.equal(await step.getByLabel('日期').inputValue(), '2031-04-13');
    await supplementButton.click();
    await draft.locator('summary').click();
    await draft.getByLabel('主题').fill('首次通知');
    await draft.getByLabel('发送时间').fill('2031-04-01T10:00+08:00');
    const consent = draft.getByLabel(/同意将这封信保存在当前浏览器/);
    await consent.check();
    const text = draft.getByLabel('完整正文', { exact: true });
    await text.evaluate(el => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/html',
        '<p>第一段</p><p>请阅读<a href="https://help.example.test/info">说明</a></p>' +
        '<img src="https://assets.example.test/pixel" alt="会议须知"><script>弹窗()</script>');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    assert.equal(await consent.isChecked(), false);
    const body = await text.inputValue();
    assert.ok(body.startsWith('第一段\n请阅读说明'));
    assert.ok(body.includes('会议须知') && body.includes('https://help.example.test/info'));
    assert.doesNotMatch(body, /弹窗|assets|<img|<a /);
    await consent.check();
    await button(draft, '返回进展').click();
    assert.deepEqual((await readBoard(page)).messages, []);
    await saveStep(page, '登记');
    const first = await readBoard(page);
    assert.equal(first.messages[0]?.message.text, body);

    const mail = card(page).locator('.zj-invitation-btn');
    await mail.click();
    const popup = invitation(page);
    await button(popup, '更正邀请').click();
    await popup.locator('summary').click();
    assert.equal(await popup.getByLabel('完整正文', { exact: true }).inputValue(), '');
    await popup.getByLabel('主题').fill('补充通知');
    await popup.getByLabel('发送时间').fill('2031-04-01T04:00Z');
    await popup.getByLabel('完整正文', { exact: true }).fill('请提前十分钟到场。');
    await popup.getByLabel(/同意将这封信保存在当前浏览器/).check();
    await button(popup, '保存邀请').click();
    await popup.waitFor({ state: 'hidden' });
    const second = await readBoard(page);
    assert.equal(second.messages.length, 2);
    assert.equal(second.job.version, first.job.version + 1);
    const latest = second.messages.find(row => row.message.subject === '补充通知');
    assert.equal(latest?.version, second.job.version);
    assert.notEqual(latest?.message.eventId, first.messages[0]!.message.eventId);
    await mail.click();
    const copies = popup.locator('details');
    await copies.first().waitFor();
    assert.deepEqual(await copies.locator('summary').allTextContents(), ['补充通知', '首次通知']);
    assert.deepEqual(await copies.evaluateAll(items => items.map(el => el.hasAttribute('open'))), [true, false]);
    assert.equal(await copies.last().locator('.zj-invitation-text').textContent(), body);
    assert.equal(await popup.locator('a, img, iframe, script').count(), 0);
    assert.equal(await button(popup, '进入面试').count(), 0);
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await button(copies.first(), '复制原文').click();
    await popup.getByText('复制失败，请选中文字手动复制。').waitFor();
    page.once('dialog', confirm => confirm.accept());
    await button(copies.first(), '删除这封').click();
    await popup.waitFor({ state: 'hidden' });
    await expectFocus(mail);
    const remaining = await readBoard(page);
    assert.deepEqual(remaining.messages, first.messages);
    assert.equal(remaining.job.version, second.job.version + 1);
    await mail.click();
    page.once('dialog', confirm => confirm.accept());
    await button(popup, '删除这封').click();
    await popup.waitFor({ state: 'hidden' });
    assert.equal(await mail.count(), 0);
    await expectFocus(card(page).locator('.zj-step-btn'));
    const empty = await readBoard(page);
    assert.deepEqual(empty.messages, []);
    assert.deepEqual(empty.details, []);
    assert.equal(empty.job.version, remaining.job.version + 1);
    assert.deepEqual(requested, []);
    assert.deepEqual(errors, []);
  });

  for (const width of [320, 1440]) {
    it(`${width}px 手动改期与邀请只提交一次，原文只读，删除分别确认并归焦`, async t => {
      const { page, context, errors } = await board.newPage({ width, height: 820 });
      t.after(() => context.close());
      await addJob(page);
      await openOtherProgress(page);
      await saveStep(page, '登记');
      const original = await readBoard(page);
      const envelope = card(page).locator('.zj-invitation-btn');
      assert.equal(await envelope.count(), 0);
      for (const save of [false, true]) {
        await editFirst(page);
        await editor(page).getByLabel('日期').fill('2031-04-17');
        await editor(page).getByLabel('时间').fill('15:30');
        await editor(page).getByLabel('时区').fill('America/Los_Angeles');
        await supplement(page);
        assert.deepEqual(await readBoard(page), original);
        assert.equal(await editor(page).getByLabel('时间').inputValue(), '15:30');
        if (save) await saveStep(page);
        else await button(editor(page), '取消').click();
      }
      const saved = await readBoard(page);
      assert.equal(saved.job.version, original.job.version + 1);
      assert.deepEqual(saved.details[0]?.messages, []);
      assert.equal(saved.messages.length, 1);
      const stored = saved.messages[0]!;
      assert.equal(stored.jobId, saved.job.id);
      assert.equal(stored.nodeId, original.job.flow[0]!.id);
      assert.equal(stored.version, saved.job.version);
      assert.equal(stored.message.text, message);
      assert.equal(stored.message.subject, '虚构通知');
      assert.equal(stored.message.source, 'manual');
      assert.ok(stored.message.eventId);
      assert.equal(saved.details[0]?.nodeId, original.job.flow[0]!.id);
      assert.doesNotMatch(JSON.stringify(saved.job), /invitation-private|虚构通知|项目介绍/);
      await page.reload();
      await envelope.waitFor();
      assert.match((await envelope.getAttribute('aria-label'))!, /雾盒工坊.*星图开发.*一面/);
      const [mailRect, editRect] = await Promise.all([envelope.boundingBox(), card(page).locator('.zj-step-btn').boundingBox()]);
      assert.ok(mailRect && editRect && mailRect.height >= 44 && mailRect.width >= 44);
      assert.ok(mailRect.x >= editRect.x + editRect.width || mailRect.y >= editRect.y + editRect.height);
      const popup = invitation(page);
      const requests: string[] = [];
      page.on('request', request => { if (request.url().includes('meet.example.test')) requests.push(request.url()); });
      await page.evaluate(`{
        Object.defineProperty(navigator, 'clipboard', { value: {
          writeText: async text => { window.copied = text; },
        } });
        window.open = (...args) => { window.opened = args; return null; };
      }`);
      await envelope.focus();
      await page.keyboard.press('Enter');
      await popup.getByText('meet.example.test', { exact: true }).waitFor();
      assert.equal(await popup.locator('.zj-invitation-text').textContent(), message);
      assert.equal(await popup.locator('a,iframe,img,textarea').count(), 0);
      assert.equal(await popup.locator('.zj-invitation-time').evaluate(el => getComputedStyle(el).fontSize), width === 320 ? '17px' : '15px');
      assert.ok(await popup.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await page.evaluate('window.opened'), undefined);
      assert.deepEqual(requests, []);
      await button(popup, '进入面试').click();
      assert.deepEqual(await page.evaluate('window.opened'), [meeting, '_blank', 'noopener,noreferrer']);
      await button(popup, '复制原文').click();
      assert.ok((await page.evaluate<string>('window.copied')).endsWith(message));
      await page.keyboard.press('Escape');
      await expectFocus(envelope);
      assert.equal(await popup.count(), 0);
      assert.equal(await page.locator('.zj-invitation-text').count(), 0);

      await editFirst(page);
      const keep = editor(page).getByLabel('保留当前会议入口');
      await editor(page).getByLabel('面试轮次').selectOption('二面');
      assert.equal(await keep.isVisible(), false);
      await editor(page).getByLabel('时区').fill('Asia/Tokyo');
      assert.equal(await keep.isChecked(), false);
      await keep.check();
      await saveStep(page);
      const retained = await readBoard(page);
      assert.equal(retained.job.version, saved.job.version + 1);
      assert.equal(retained.details[0]?.entryStatus, 'active');
      assert.deepEqual(retained.messages, saved.messages);
      await editFirst(page);
      await editor(page).getByLabel('时间').fill('');
      assert.ok(await keep.isVisible());
      assert.equal(await keep.isChecked(), false);
      await saveStep(page);
      const rescheduled = await readBoard(page);
      assert.equal(rescheduled.job.version, retained.job.version + 1);
      assert.equal(rescheduled.details[0]?.entryStatus, 'review');
      assert.deepEqual(rescheduled.messages, saved.messages);
      await envelope.click();
      await popup.getByText('会议入口待核对').waitFor();
      assert.equal(await button(popup, '进入面试').count(), 0);
      await button(popup, '更正邀请').click();
      await popup.getByLabel('已核对，启用这个入口').check();
      await popup.getByLabel('准备事项').fill('新版要求');
      await button(popup, '保存邀请').click();
      await popup.waitFor({ state: 'hidden' });
      await expectFocus(envelope);
      const updated = await readBoard(page);
      assert.equal(updated.details[0]?.entryStatus, 'active');
      assert.equal(updated.job.version, rescheduled.job.version + 1);
      assert.deepEqual(updated.messages, saved.messages);
      assert.equal(updated.details[0]?.fields.preparation, '新版要求');
      assert.equal(updated.job.flow.length, 1);

      await card(page).locator('[data-action="inspect-details"]').click();
      const details = page.locator('.zj-dialog-detail[open]');
      const historyMail = details.locator('.zj-invitation-btn');
      await historyMail.click();
      await button(popup, '删除这封').waitFor();
      await page.keyboard.press('Shift+Tab');
      await expectFocus(button(popup, '删除整场邀请'));
      await page.keyboard.press('Tab');
      await expectFocus(button(popup, '关闭邀请'));
      await page.keyboard.press('Escape');
      await expectFocus(historyMail);
      for (const accept of [false, true]) {
        if (!await popup.isVisible()) await historyMail.click();
        page.once('dialog', confirm => accept ? confirm.accept() : confirm.dismiss());
        await button(popup, '删除这封').click();
        if (!accept) assert.deepEqual(await readBoard(page), updated);
      }
      await popup.waitFor({ state: 'hidden' });
      const afterDelete = await readBoard(page);
      assert.equal(afterDelete.job.version, updated.job.version + 1);
      assert.deepEqual(afterDelete.messages, []);
      assert.equal(afterDelete.details[0]?.messages.length, 0);
      assert.deepEqual(afterDelete.details[0]?.fields, updated.details[0]?.fields);
      await expectFocus(historyMail);
      await historyMail.click();
      page.once('dialog', confirm => confirm.accept());
      await button(popup, '删除整场邀请').click();
      await popup.waitFor({ state: 'hidden' });
      await expectFocus(details.locator('[data-detail-action^="edit-"]'));
      await page.keyboard.press('Escape');
      assert.equal(await envelope.count(), 0);
      const cleared = await readBoard(page);
      assert.equal(cleared.job.version, afterDelete.job.version + 1);
      assert.deepEqual(cleared.messages, []);
      assert.deepEqual(cleared.details, []);
      assert.deepEqual(cleared.job.flow, updated.job.flow);
      assert.deepEqual(errors, []);
    });
  }
});
