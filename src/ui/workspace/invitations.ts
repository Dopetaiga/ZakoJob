import type { InvitationState, JobBoardStore } from '../../data/contract.ts';

// A missing record only means "no invitation" after a successful index read.
export function createInvitationIndex(store: JobBoardStore) {
  const key = (jobId: string, nodeId: string) => JSON.stringify([jobId, nodeId]);
  let entries = new Map<string, InvitationState['entryStatus']>();
  let ready = !store.listInvitationStates;
  let request = 0;

  return {
    hasInvitation: (jobId: string, nodeId: string) => entries.has(key(jobId, nodeId)),
    getStatus: (jobId: string, nodeId: string) =>
      ready ? entries.get(key(jobId, nodeId)) ?? null : 'unknown' as const,
    forget(jobId: string, nodeId: string) {
      entries.delete(key(jobId, nodeId));
    },
    async read() {
      if (!store.listInvitationStates) return true;
      ready = false;
      const id = ++request;
      const result = await store.listInvitationStates().catch(() => null);
      if (id !== request || !result?.ok) return false;
      entries = new Map(result.value.map(({ jobId, nodeId, entryStatus }) => [key(jobId, nodeId), entryStatus]));
      ready = true;
      return true;
    },
  };
}

/** Navigation never changes while the invitation is open. A write may have
 * rebuilt the source view, so restore within that view before falling back. */
export function invitationFocusReturn(
  trigger: HTMLButtonElement, workspace: HTMLElement, fallback: () => HTMLElement | null,
) {
  const { jobId, stepId } = trigger.dataset;
  const details = trigger.closest('dialog');
  const source = trigger.closest('article') ? 'article' :
    trigger.closest('aside') ? 'aside' : '.zj-schedule-page';
  const target = `[data-job-id="${CSS.escape(jobId!)}"][data-step-id="${CSS.escape(stepId!)}"]`;
  return () => {
    const root = details ?? workspace;
    const prefix = details ? '' : source + ' ';
    const button = trigger.isConnected ? trigger :
      root.querySelector<HTMLElement>(`${prefix}[data-action="open-invitation"]${target}`) ??
      root.querySelector<HTMLElement>(`${prefix}[data-action="locate-schedule-event"]${target}`) ??
      fallback() ?? root.querySelector<HTMLElement>(`${prefix}button:not(:disabled)`);
    button?.focus({ preventScroll: true });
  };
}
