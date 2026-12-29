import { expect, test, type Page } from '@playwright/test';
import { startDemoServer, type DemoServer } from '../../browser/vite-demo-server.ts';
import { legacyBackup } from '../../cross-store/v1-applications.ts';
import { BOARD_DATABASE_NAME } from '../../../src/data/indexeddb/store.ts';
import type { JobCommand } from '../../../src/data/contract.ts';

let server: DemoServer;
test.beforeAll(async () => { server = await startDemoServer(); });
test.afterAll(async () => { await server?.close(); });

const legacyBoard = {
  ...legacyBackup,
  preferences: {
    ...legacyBackup.preferences,
    shared: { modules: [{ id: 'schedule', visible: false }, { id: 'jobs', visible: false }] },
  },
};

// 使用原站点来源。此页仅加载模块，不在初始化时打开任何数据库。
async function openHarness(page: Page) {
  await page.goto(new URL('tests/cross-store/indexeddb-harness.html', server.baseUrl).href);
}

async function createV1(page: Page, keepOpen = false) {
  await openHarness(page);
  await page.evaluate(({ name, backup, keepOpen }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => {
      const jobs = open.result.createObjectStore('jobs', { keyPath: 'id' });
      for (const job of backup.applications) jobs.add(job);
      open.result.createObjectStore('preferences').put(backup.preferences, 'board');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      // 保留强引用，模拟不响应 versionchange 的旧前端。
      if (keepOpen) Object.assign(window, { oldConnection: open.result });
      else open.result.close();
      resolve();
    };
  }), { name: BOARD_DATABASE_NAME, backup: legacyBoard, keepOpen });
}

async function readDatabase(page: Page) {
  return page.evaluate(name => new Promise<{ version: number; rows: Record<string, unknown[]> }>((resolve, reject) => {
    const open = indexedDB.open(name);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const stores = Array.from(db.objectStoreNames);
      const tx = db.transaction(stores);
      const rows: Record<string, unknown[]> = {};
      for (const store of stores) {
        const read = tx.objectStore(store).getAll();
        read.onsuccess = () => { rows[store] = read.result; };
      }
      tx.oncomplete = () => resolve({ version: db.version, rows });
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  }), BOARD_DATABASE_NAME);
}

const originalRows = { jobs: legacyBoard.applications, preferences: [legacyBoard.preferences] };
const upgradedRows = {
  ...originalRows, invitations: [], invitationStates: [], invitationEvents: [], withdrawnInterviews: [],
};

test('v1 旧页阻塞时提示重试，关闭后不擅自升级，刷新保留岗位、版本、顺序、时间和隐藏偏好', async ({ page, context }) => {
  const oldPage = await context.newPage();
  await createV1(oldPage, true);
  await page.goto(server.baseUrl);
  await expect(page.getByText(/请关闭其他看板标签页和窗口.*刷新本页重试/)).toBeVisible();
  await expect(page.getByRole('button', { name: '添加岗位' })).toHaveCount(0);
  await oldPage.close();
  expect(await readDatabase(page)).toEqual({ version: 1, rows: originalRows });
  await page.reload();
  await expect(page.getByText('云杉', { exact: true }).first()).toBeVisible();
  expect(await readDatabase(page)).toEqual({ version: 2, rows: upgradedRows });
  await page.reload();
  await expect(page.getByText('白榆', { exact: true }).first()).toBeVisible();
  expect(await readDatabase(page)).toEqual({ version: 2, rows: upgradedRows });
});

async function openBoard(page: Page) {
  return page.evaluateHandle(async path => {
    const api: typeof import('../../../src/data/indexeddb/store.ts') = await import(path);
    return api.createIndexedDbJobBoard();
  }, '/src/data/indexeddb/store.ts');
}

const third = {
  kind: 'log-step', jobId: 'qa-v1-2', nodeId: 'third', expectedVersion: 7,
  step: { kind: 'interview', round: '三面', scheduledAt: { precision: 'date', date: '2027-01-18' } },
  invitation: {
    eventId: 'local-third-invite',
    fields: { entryUrl: 'https://meeting.example.test/join/fake-only' },
    message: { complete: true, text: '虚构三面邀请\n请准时参会。' },
  },
} as const satisfies JobCommand;

const removeThird = {
  kind: 'remove-latest-step', jobId: third.jobId, expectedLastNodeId: third.nodeId, expectedVersion: 8,
} as const satisfies JobCommand;

// 让真实 IDB 写请求先成功，再于事务完成之前中止。无生产代码故障开关。
async function abortAfterPut(page: Page, storeName: string) {
  await page.evaluate(name => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === name) {
        IDBObjectStore.prototype.put = put;
        request.addEventListener('success', () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  }, storeName);
}

test('回执或撤回标记落库后中止时整次回滚，重开后原节点、晋级和邀请保持一致', async ({ page }) => {
  await createV1(page);
  const board = await openBoard(page);
  await abortAfterPut(page, 'invitationEvents');
  expect(await board.evaluate((store, cmd) => store.submitJobCommand(cmd), third)).toMatchObject({ status: 'failed' });
  expect(await readDatabase(page)).toEqual({ version: 2, rows: upgradedRows });

  // 丢弃原响应，由新连接核对已提交的版本，再验证完全相同的请求不会重复晋级。
  await board.evaluate(async (store, cmd) => { await store.submitJobCommand(cmd); }, third);
  await page.reload();
  const reopened = await openBoard(page);
  const saved = await readDatabase(page);
  expect(saved.rows.jobs[1]).toMatchObject({
    version: 8,
    flow: [legacyBoard.applications[1].flow[0], {
      id: 'second', status: 'done', passedBy: { nodeId: third.nodeId, previousStatus: 'pending' },
    }, { id: third.nodeId, status: 'pending' }],
  });
  expect(saved.rows.invitationStates).toEqual([{ jobId: third.jobId, nodeId: third.nodeId, entryStatus: 'active' }]);
  expect(saved.rows.invitationEvents).toHaveLength(1);
  expect(saved.rows.invitations).toMatchObject([{ messages: [{ text: third.invitation.message.text }] }]);
  expect(await reopened.evaluate((store, cmd) => store.submitJobCommand(cmd), third))
    .toMatchObject({ status: 'confirmed', job: { version: 8 } });
  expect(await reopened.evaluate((store, cmd) => store.submitJobCommand(cmd), removeThird))
    .toMatchObject({ status: 'rejected' });

  const confirmed = { ...removeThird, confirmInvitationDeletion: true };
  await abortAfterPut(page, 'withdrawnInterviews');
  expect(await reopened.evaluate((store, cmd) => store.submitJobCommand(cmd), confirmed))
    .toMatchObject({ status: 'failed' });
  expect(await readDatabase(page)).toEqual(saved);
  expect(await reopened.evaluate((store, cmd) => store.submitJobCommand(cmd), confirmed))
    .toMatchObject({ status: 'confirmed', job: { ...legacyBoard.applications[1], version: 9 } });

  for (const invitation of [undefined, third.invitation]) {
    expect(await reopened.evaluate((store, cmd) => store.submitJobCommand(cmd),
      { ...third, invitation, expectedVersion: 9 })).toMatchObject({ status: 'rejected' });
  }
  const after = await readDatabase(page);
  expect(after.rows.invitations).toEqual([]);
  expect(after.rows.invitationStates).toEqual([]);
  expect(after.rows.invitationEvents).toEqual([{
    jobId: third.jobId, nodeId: third.nodeId, eventId: third.invitation.eventId,
    fields: 'deleted', message: 'deleted',
  }]);
  expect(after.rows.jobs[1]).toEqual({ ...legacyBoard.applications[1], version: 9 });
});

test('升级后段失败时版本和新增表一并回滚，旧记录可重开并再次升级', async ({ page }) => {
  await createV1(page);
  await page.addInitScript(() => {
    const create = IDBDatabase.prototype.createObjectStore;
    IDBDatabase.prototype.createObjectStore = function (name, options) {
      if (name === 'withdrawnInterviews' && !sessionStorage.getItem('failedUpgrade')) {
        sessionStorage.setItem('failedUpgrade', '1');
        throw new DOMException('模拟升级中止', 'QuotaExceededError');
      }
      return create.call(this, name, options);
    };
  });
  await page.goto(server.baseUrl);
  await expect(page.getByText(/无法打开或升级本地看板/)).toBeVisible();
  expect(await readDatabase(page)).toEqual({ version: 1, rows: originalRows });
  await page.reload();
  await expect(page.getByText('云杉', { exact: true }).first()).toBeVisible();
  expect(await readDatabase(page)).toEqual({ version: 2, rows: upgradedRows });
});

test('旧版无法降库，新版连接响应 versionchange，过期页面不另建空板', async ({ page }) => {
  await createV1(page);
  await page.goto(server.baseUrl);
  await expect(page.getByText('云杉', { exact: true }).first()).toBeVisible();
  const versions = await page.evaluate(async name => {
    const openVersion = (version: number) => new Promise<string | number>((resolve, reject) => {
      const open = indexedDB.open(name, version);
      open.onblocked = () => reject(new Error('连接没有释放'));
      open.onerror = () => resolve(open.error!.name);
      open.onsuccess = () => {
        resolve(open.result.version);
        open.result.close();
      };
    });
    return [await openVersion(1), await openVersion(3)];
  }, BOARD_DATABASE_NAME);
  expect(versions).toEqual(['VersionError', 3]);
  await page.reload();
  await expect(page.getByText(/请使用兼容版本打开/)).toBeVisible();
  expect(await readDatabase(page)).toEqual({ version: 3, rows: upgradedRows });
});
