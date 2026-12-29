import type { InvitationDetail, InvitationMessage, InvitationTarget } from '../contract.ts';
import { INTERVIEW_INDEX, MESSAGES_STORE, promisifyRequest } from './database.ts';

interface StoredMessage extends InvitationTarget {
  version: number;
  message: InvitationMessage;
}

/** 仅打开详情时读整封原信。同一发送时刻用写入时的岗位版本还原录入顺序。 */
export async function readMessages(tx: IDBTransaction, detail: InvitationDetail): Promise<InvitationDetail> {
  if (!tx.objectStoreNames.contains(MESSAGES_STORE)) return detail;
  const index = tx.objectStore(MESSAGES_STORE).index(INTERVIEW_INDEX);
  const rows = await promisifyRequest(
    index.getAll([detail.jobId, detail.nodeId]) as IDBRequest<StoredMessage[]>,
  );
  const sent = (row: StoredMessage) => row.message.sentAt ? Date.parse(row.message.sentAt) : -Infinity;
  rows.sort((a, b) => sent(b) - sent(a) || a.version - b.version);
  return { ...detail, messages: rows.map(row => row.message) };
}

/** 与 D1 一致，写入时领域操作仅需核对已有消息键。本次新增的信件才携带正文。 */
export async function readMessageKeys(tx: IDBTransaction, detail: InvitationDetail): Promise<InvitationDetail> {
  if (!tx.objectStoreNames.contains(MESSAGES_STORE)) return detail;
  const index = tx.objectStore(MESSAGES_STORE).index(INTERVIEW_INDEX);
  const ids = await promisifyRequest(index.getAllKeys([detail.jobId, detail.nodeId]) as IDBRequest<string[]>);
  return { ...detail, messages: ids.map(eventId => ({ eventId })) as InvitationMessage[] };
}

/** 按消息键只追加或删除。历史信件不会因为更改入口、时间或其他信件而被重写。 */
export async function saveMessages(
  tx: IDBTransaction, previous: InvitationDetail | null, next: InvitationDetail | null, version: number,
): Promise<InvitationDetail | null> {
  if (!tx.objectStoreNames.contains(MESSAGES_STORE)) return next;
  const store = tx.objectStore(MESSAGES_STORE);
  const before = new Set(previous?.messages.map(m => m.eventId));
  const after = new Set(next?.messages.map(m => m.eventId));
  for (const id of before) {
    if (!after.has(id)) await promisifyRequest(store.delete(id));
  }
  if (!next) return null;
  for (const message of next.messages) {
    if (before.has(message.eventId)) continue;
    const row: StoredMessage = { jobId: next.jobId, nodeId: next.nodeId, version, message };
    await promisifyRequest(store.add(row));
  }
  return { ...next, messages: [] };
}
