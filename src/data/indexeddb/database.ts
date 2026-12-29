/** 所有记录都在同一个库，岗位与对应邀请才能在一次事务内提交。 */
export const BOARD_DATABASE_NAME = 'zakoujob-board';
const DATABASE_VERSION = 2;
export const JOBS_STORE = 'jobs';
export const PREFERENCES_STORE = 'preferences';
export const STATES_STORE = 'invitationStates';
export const DETAILS_STORE = 'invitations';
export const MESSAGES_STORE = 'invitationMessages';
export const EVENTS_STORE = 'invitationEvents';
export const WITHDRAWN_STORE = 'withdrawnInterviews';
export const INTERVIEW_INDEX = 'byInterview';

function upgrade(database: IDBDatabase, oldVersion: number): void {
  if (oldVersion === 0) {
    database.createObjectStore(JOBS_STORE, { keyPath: 'id' });
    database.createObjectStore(PREFERENCES_STORE);
  } else if (!database.objectStoreNames.contains(JOBS_STORE) ||
             !database.objectStoreNames.contains(PREFERENCES_STORE)) {
    // 不把缺失的旧表当成空看板。
    throw new Error('原看板结构不完整。');
  }

  // 单独存放轻量状态，列表与日程无需读取地址和原文。
  const interviewKey = ['jobId', 'nodeId'];
  database.createObjectStore(STATES_STORE, { keyPath: interviewKey });
  database.createObjectStore(DETAILS_STORE, { keyPath: interviewKey });
  const messages = database.createObjectStore(MESSAGES_STORE, { keyPath: 'message.eventId' });
  messages.createIndex(INTERVIEW_INDEX, interviewKey);
  const events = database.createObjectStore(EVENTS_STORE, { keyPath: 'eventId' });
  events.createIndex(INTERVIEW_INDEX, interviewKey);
  database.createObjectStore(WITHDRAWN_STORE);
}

export function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  if (!factory) return Promise.reject(new Error('当前环境不支持 IndexedDB。'));
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DATABASE_VERSION);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('旧页面仍在使用本地看板。请关闭其他看板标签页和窗口，然后刷新本页重试。'));
    };
    request.onupgradeneeded = ({ oldVersion }) => {
      // open 请求无法取消。已经提示失败的请求在旧页关闭后不可自行提交升级。
      if (blocked) {
        request.transaction!.abort();
        return;
      }
      try {
        upgrade(request.result, oldVersion);
      } catch {
        request.transaction!.abort();
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => {
      const message = request.error?.name === 'VersionError'
        ? '本地看板已由更新的版本升级，请使用兼容版本打开，勿清除浏览器数据。'
        : '无法打开或升级本地看板，请关闭其他看板页面后刷新重试。';
      reject(new Error(message));
    };
  });
}

export function promisifyRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 请求失败。'));
  });
}
