export interface CardFocusSnapshot {
  jobId: string;
  action?: string;
  stepId?: string;
}

/**
 * Returns the currently focused element if it supports `.focus()`.
 */
export function getActiveFocusElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const active = document.activeElement as HTMLElement | null;
  if (!active || typeof active.focus !== 'function') return null;
  return active;
}

/**
 * Captures the focused card control identity before a board re-render.
 */
export function captureCardFocus(root: HTMLElement): CardFocusSnapshot | null {
  const active = getActiveFocusElement();
  if (!active || typeof root.contains !== 'function' || !root.contains(active)) {
    return null;
  }
  const card = active.closest<HTMLElement>('[data-job-id]');
  const jobId = card?.dataset.jobId;
  if (!jobId) return null;
  const action = active.dataset.action;
  const stepEl = active.closest<HTMLElement>('[data-step-id]');
  const stepId = active.dataset.stepId ?? stepEl?.dataset.stepId;
  return { jobId, action, stepId };
}

/**
 * Restores keyboard focus to the matching card control after re-render,
 * degrading gracefully when a contextual quick action changes or disappears.
 */
export function restoreCardFocus(
  root: HTMLElement,
  snapshot: CardFocusSnapshot | null,
): void {
  if (!snapshot) return;
  const card = root.querySelector<HTMLElement>(
    `[data-job-id="${CSS.escape(snapshot.jobId)}"]`,
  );
  if (!card) return;

  let target: HTMLElement | null = null;
  if (snapshot.stepId && snapshot.action) {
    target = card.querySelector<HTMLElement>(
      `[data-step-id="${CSS.escape(snapshot.stepId)}"] [data-action="${CSS.escape(snapshot.action)}"], [data-step-id="${CSS.escape(snapshot.stepId)}"][data-action="${CSS.escape(snapshot.action)}"]`,
    );
  }
  if (!target && snapshot.action) {
    target = card.querySelector<HTMLElement>(
      `[data-action="${CSS.escape(snapshot.action)}"]`,
    );
  }
  if (!target) {
    target =
      card.querySelector<HTMLElement>('.zj-card-action-btn') ??
      card.querySelector<HTMLElement>('[data-action="open-more-menu"]') ??
      card.querySelector<HTMLElement>('button');
  }
  target?.focus({ preventScroll: true });
}

/**
 * Captures `data-focus-key` if focus currently resides within `root`.
 */
export function captureFocusKey(root: HTMLElement): string | null {
  const active = getActiveFocusElement();
  if (!active || typeof root.contains !== 'function' || !root.contains(active)) {
    return null;
  }
  return active.dataset.focusKey ?? null;
}

/**
 * Restores focus to `[data-focus-key]` or an optional fallback selector within `root`.
 */
export function restoreFocusKey(
  root: HTMLElement,
  focusKey: string | null,
  fallbackSelector?: string,
): void {
  if (!focusKey) return;
  let target = root.querySelector<HTMLElement>(
    `[data-focus-key="${CSS.escape(focusKey)}"]`,
  );
  if (!target && fallbackSelector) {
    target = root.querySelector<HTMLElement>(fallbackSelector);
  }
  target?.focus({ preventScroll: true });
}

/**
 * Traps Tab / Shift+Tab navigation inside a modal container.
 */
export function handleFocusTrapTab(
  container: HTMLElement,
  event: KeyboardEvent,
): void {
  if (event.key !== 'Tab') return;
  const focusables = Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter(el => !el.closest('[hidden], [inert]') && el.getClientRects().length > 0);
  if (focusables.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusables[0]!;
  const last = focusables[focusables.length - 1]!;
  const active = getActiveFocusElement();
  if (event.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (!active || active === last || !container.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}
