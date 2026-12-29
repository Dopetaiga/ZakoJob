import { formatStepInlineText, getJobDisplayName, getStepTimeDisplay } from '../format.ts';
import { createIcon } from '../icons.ts';
import type { InvitationCallbacks, JobCardData, JobStep } from '../types.ts';

export function createInvitationButton(
  jobId: string,
  stepId: string,
  label: string,
  callbacks?: InvitationCallbacks,
): HTMLButtonElement | null {
  const open = callbacks?.onOpenInvitation;
  if (!open || !callbacks?.hasInvitation?.(jobId, stepId)) return null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'zj-invitation-btn';
  button.dataset.action = 'open-invitation';
  button.dataset.jobId = jobId;
  button.dataset.stepId = stepId;
  button.setAttribute('aria-label', `查看${label}邀请`);
  button.setAttribute('aria-haspopup', 'dialog');
  button.title = '查看面试邀请';
  button.append(createIcon('mail'));
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    open(jobId, stepId, button);
  });
  return button;
}

export function createStepInvitationButton(
  job: JobCardData,
  step: JobStep,
  callbacks?: InvitationCallbacks,
): HTMLButtonElement | null {
  if (step.kind !== 'interview') return null;
  const label = [
    getJobDisplayName(job), job.company && job.position,
    formatStepInlineText(step), getStepTimeDisplay(step)?.text,
  ].filter(Boolean).join(' · ');
  return createInvitationButton(job.id, step.id, label, callbacks);
}
