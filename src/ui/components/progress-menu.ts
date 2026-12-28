import {
  formatStepInlineText,
  formatStepTitle,
  getContextualJobActions,
  getJobDisplayName,
  getLatestStep,
  isEditableStepKind,
} from '../format.ts';
import { createIcon } from '../icons';
import type { JobBoardCallbacks, JobCardData } from '../types';

export interface CardActionsGroupOptions {
  job: JobCardData;
  callbacks?: JobBoardCallbacks;
  isMoreMenuOpen?: boolean;
  onOpenMoreMenu?: (job: JobCardData, trigger: HTMLButtonElement) => void;
  isOutcomeMenuOpen?: boolean;
  onOpenOutcomeMenu?: (job: JobCardData, trigger: HTMLButtonElement) => void;
  className?: string;
}

/**
 * Shared contextual card action buttons rendered identically on desktop and mobile cards:
 * - primary & predicted next-stage buttons from getContextualJobActions()
 * - single stable "更多" trigger organizing other progress, profile details, node edit/withdraw, and outcome
 */
export function createCardActionsGroup(options: CardActionsGroupOptions): HTMLElement {
  const {
    job,
    callbacks,
    isMoreMenuOpen = false,
    onOpenMoreMenu,
    isOutcomeMenuOpen = false,
    onOpenOutcomeMenu,
    className = 'zj-card-actions',
  } = options;

  const displayName = getJobDisplayName(job);

  const container = document.createElement('div');
  container.className = className;

  const primaryGroup = document.createElement('div');
  primaryGroup.className = 'zj-card-quick-actions';

  const actions = getContextualJobActions(job);

  for (const action of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `zj-card-action-btn${action.primary ? ' is-primary' : ''}${'danger' in action && action.danger ? ' is-danger' : ''}`;
    btn.dataset.jobId = job.id;

    if (action.kind === 'complete-current') {
      btn.dataset.action = action.actionId;
      btn.dataset.targetStepId = action.targetStep.id;
      btn.setAttribute(
        'aria-label',
        action.actionId === 'complete-assessment'
          ? `标记笔试已完成 · ${displayName}`
          : `标记${action.label} · ${displayName}`,
      );
      btn.append(createIcon('check'), document.createTextNode(action.label));
      btn.addEventListener('click', () => {
        callbacks?.onCompleteCurrentStep?.(job, action.targetStep);
      });
    } else if (action.kind === 'edit-step') {
      btn.dataset.action = action.actionId;
      btn.dataset.targetStepId = action.targetStep.id;
      btn.setAttribute('aria-label', `添加答复期限 · ${displayName}`);
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        callbacks?.onRequestEditStep?.(job, action.targetStep);
      });
    } else if (action.kind === 'append-step') {
      btn.dataset.action = `log-${action.actionId}`;
      const semanticPrefix =
        action.actionId === 'applied'
          ? '标记已投递'
          : action.actionId === 'oc'
            ? '收到 OC'
            : `收到${action.label}`;
      btn.setAttribute('aria-label', `${semanticPrefix} · ${displayName}`);
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        callbacks?.onSubmitNewStep?.(job, action.input);
      });
    } else if (action.kind === 'set-result') {
      btn.dataset.action = action.actionId;
      btn.setAttribute('aria-label', `已挂 · ${displayName}`);
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        callbacks?.onSetResult?.(job, action.result);
      });
    } else if (action.kind === 'clear-result') {
      btn.dataset.action = 'clear-result';
      btn.setAttribute('aria-label', `恢复跟进 · ${displayName}`);
      btn.append(createIcon('rotate-ccw'), document.createTextNode(action.label));
      btn.addEventListener('click', () => {
        callbacks?.onSetResult?.(job, null);
      });
    } else {
      btn.dataset.action = 'open-outcome-menu';
      btn.setAttribute('aria-expanded', String(isOutcomeMenuOpen));
      btn.setAttribute('aria-label', `更正结果 · ${displayName}`);
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        (onOpenOutcomeMenu ?? onOpenMoreMenu)?.(job, btn);
      });
    }

    primaryGroup.append(btn);
  }

  if (primaryGroup.children.length > 0) {
    container.append(primaryGroup);
  }

  if (onOpenMoreMenu) {
    const secondary = document.createElement('div');
    secondary.className = 'zj-card-secondary-actions';

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'zj-text-btn zj-more-btn';
    moreBtn.dataset.action = 'open-more-menu';
    moreBtn.dataset.jobId = job.id;
    moreBtn.setAttribute('aria-expanded', String(isMoreMenuOpen));
    moreBtn.setAttribute('aria-label', `更多操作 · ${displayName}`);
    moreBtn.append(document.createTextNode('更多'), createIcon('chevron-down'));
    moreBtn.addEventListener('click', () => {
      onOpenMoreMenu(job, moreBtn);
    });

    secondary.append(moreBtn);
    container.append(secondary);
  }

  return container;
}

export interface MoreMenuOptions {
  job: JobCardData;
  callbacks?: JobBoardCallbacks;
  variant: 'popover' | 'inline' | 'sheet';
  onClose: () => void;
}

/**
 * Unified secondary "更多" menu with distinct groups:
 * 1. Progress & step management (other progress, edit current node, withdraw latest step)
 * 2. Job profile details (edit/supplement profile, inspect JD)
 * 3. Independent application outcome (已挂 / 已拒 / 恢复跟进)
 */
export function createMoreMenu(options: MoreMenuOptions): HTMLElement {
  const { job, callbacks, variant, onClose } = options;
  const displayName = getJobDisplayName(job);
  const latestStep = getLatestStep(job);
  const ended = job.result !== null;

  const menu = document.createElement('div');
  menu.className = `zj-menu zj-menu-${variant}`;
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', `${displayName}更多操作`);
  menu.dataset.jobId = job.id;
  if (latestStep) {
    menu.dataset.targetStepId = latestStep.id;
  }

  const head = document.createElement('div');
  head.className = 'zj-menu-head';

  const headText = document.createElement('div');
  headText.className = 'zj-menu-head-text';
  const title = document.createElement('div');
  title.className = 'zj-menu-title';
  title.textContent = displayName;
  headText.append(title);

  const subtitle = document.createElement('div');
  subtitle.className = 'zj-menu-subtitle';
  if (ended) {
    subtitle.textContent = job.result === 'rejected' ? '已挂' : '已拒';
  } else if (latestStep) {
    subtitle.textContent = formatStepInlineText(latestStep);
  } else {
    subtitle.textContent = '未登记进展';
  }
  headText.append(subtitle);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'zj-menu-close';
  closeBtn.dataset.action = 'close-menu';
  closeBtn.setAttribute('aria-label', '关闭更多菜单');
  closeBtn.append(createIcon('x'));
  closeBtn.addEventListener('click', () => onClose());

  head.append(headText, closeBtn);
  menu.append(head);

  let hasAnyGroup = false;

  // Group 1: Progress & node actions
  const canAddOtherStep = !ended && Boolean(callbacks?.onRequestAddStep);
  const canEditLatestStep = Boolean(
    latestStep && callbacks?.onRequestEditStep && isEditableStepKind(latestStep.kind),
  );
  const canWithdrawLatest = Boolean(latestStep && callbacks?.onRemoveLatestStep);

  if (canAddOtherStep || canEditLatestStep || canWithdrawLatest) {
    hasAnyGroup = true;
    const progressLabel = document.createElement('div');
    progressLabel.className = 'zj-menu-group-label';
    progressLabel.textContent = '进展与节点';
    menu.append(progressLabel);

    if (canAddOtherStep) {
      const otherBtn = document.createElement('button');
      otherBtn.type = 'button';
      otherBtn.className = 'zj-menu-action';
      otherBtn.dataset.action = 'other-progress';
      otherBtn.setAttribute('aria-label', '登记其他进展');
      otherBtn.append(
        createIcon('circle-plus'),
        document.createTextNode('其他进展'),
        createIcon('chevron-right', 'zj-icon zj-icon-trailing'),
      );
      otherBtn.addEventListener('click', () => {
        onClose();
        callbacks?.onRequestAddStep?.(job);
      });
      menu.append(otherBtn);
    }

    if (latestStep && canEditLatestStep) {
      const stepParts = formatStepTitle(latestStep);
      const editCurrentBtn = document.createElement('button');
      editCurrentBtn.type = 'button';
      editCurrentBtn.className = 'zj-menu-action';
      editCurrentBtn.dataset.action = 'edit-current-step';
      editCurrentBtn.dataset.targetStepId = latestStep.id;
      const isOfferAddDeadline =
        latestStep.kind === 'written_offer' && !latestStep.deadline;
      const editLabel = isOfferAddDeadline
        ? '答复期限'
        : `编辑${stepParts.primary}`;
      if (isOfferAddDeadline) {
        editCurrentBtn.setAttribute('aria-label', '添加答复期限');
      }
      editCurrentBtn.append(createIcon('pencil'), document.createTextNode(editLabel));
      editCurrentBtn.addEventListener('click', () => {
        onClose();
        callbacks?.onRequestEditStep?.(job, latestStep);
      });
      menu.append(editCurrentBtn);
    }

    if (latestStep && canWithdrawLatest) {
      const stepParts = formatStepTitle(latestStep);
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'zj-menu-action';
      removeBtn.dataset.action = 'remove-latest-step';
      removeBtn.dataset.targetStepId = latestStep.id;
      removeBtn.setAttribute('aria-label', `撤回末步（${stepParts.primary}）`);
      removeBtn.append(
        createIcon('rotate-ccw'),
        document.createTextNode(`撤回${stepParts.primary}`),
      );
      removeBtn.addEventListener('click', () => {
        onClose();
        callbacks?.onRemoveLatestStep?.(job, latestStep);
      });
      menu.append(removeBtn);
    }
  }

  // Group 2: Job profile details
  const canEditDetails = Boolean(callbacks?.onRequestEditDetails);
  const canInspectDetails = Boolean(callbacks?.onInspectDetails);

  if (canEditDetails || canInspectDetails) {
    const infoLabel = document.createElement('div');
    infoLabel.className = `zj-menu-group-label${hasAnyGroup ? ' has-divider' : ''}`;
    infoLabel.textContent = '岗位资料';
    menu.append(infoLabel);
    hasAnyGroup = true;

    if (canEditDetails && !canInspectDetails) {
      const needsSupplement = !job.company.trim() || !job.position.trim();
      const editInfoBtn = document.createElement('button');
      editInfoBtn.type = 'button';
      editInfoBtn.className = 'zj-menu-action';
      editInfoBtn.dataset.action = 'menu-edit-details';
      editInfoBtn.setAttribute(
        'aria-label',
        needsSupplement ? '补充岗位资料' : '编辑岗位资料',
      );
      editInfoBtn.append(
        createIcon('file-text'),
        document.createTextNode(needsSupplement ? '补资料' : '编辑资料'),
      );
      editInfoBtn.addEventListener('click', () => {
        onClose();
        callbacks?.onRequestEditDetails?.(job);
      });
      menu.append(editInfoBtn);
    }

    if (canInspectDetails) {
      const detailBtn = document.createElement('button');
      detailBtn.type = 'button';
      detailBtn.className = 'zj-menu-action';
      detailBtn.dataset.action = 'menu-inspect-details';
      detailBtn.append(createIcon('file-text'), document.createTextNode('岗位详情'));
      detailBtn.addEventListener('click', () => {
        onClose();
        callbacks?.onInspectDetails?.(job);
      });
      menu.append(detailBtn);
    }
  }

  // Group 3: Independent application outcome
  if (callbacks?.onSetResult) {
    const resultLabel = document.createElement('div');
    resultLabel.className = `zj-menu-group-label${hasAnyGroup ? ' has-divider' : ''}`;
    resultLabel.textContent = '申请结果';
    menu.append(resultLabel);

    const declinedBtn = document.createElement('button');
    declinedBtn.type = 'button';
    declinedBtn.className = `zj-menu-action${job.result === 'declined' ? ' is-selected' : ''}`;
    declinedBtn.dataset.action = 'set-result-declined';
    declinedBtn.setAttribute('aria-label', '已拒，我主动拒绝');
    declinedBtn.append(
      createIcon('minus'),
      document.createTextNode('已拒'),
    );
    declinedBtn.addEventListener('click', () => {
      callbacks.onSetResult?.(job, 'declined');
      onClose();
    });

    if (ended) {
      const rejectedBtn = document.createElement('button');
      rejectedBtn.type = 'button';
      rejectedBtn.className = `zj-menu-action is-danger${job.result === 'rejected' ? ' is-selected' : ''}`;
      rejectedBtn.dataset.action = 'set-result-rejected';
      rejectedBtn.setAttribute('aria-label', '已挂，招聘方结束');
      rejectedBtn.append(
        createIcon('circle-x'),
        document.createTextNode('已挂'),
      );
      rejectedBtn.addEventListener('click', () => {
        callbacks.onSetResult?.(job, 'rejected');
        onClose();
      });

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'zj-menu-action';
      clearBtn.dataset.action = 'clear-result';
      clearBtn.append(
        createIcon('rotate-ccw'),
        document.createTextNode('恢复跟进'),
      );
      clearBtn.addEventListener('click', () => {
        callbacks.onSetResult?.(job, null);
        onClose();
      });
      menu.append(rejectedBtn, declinedBtn, clearBtn);
    } else {
      menu.append(declinedBtn);
    }
  }

  return menu;
}

export interface OutcomeMenuOptions {
  job: JobCardData;
  callbacks?: JobBoardCallbacks;
  variant: 'popover' | 'inline' | 'sheet';
  onClose: () => void;
}

export function createOutcomeMenu(options: OutcomeMenuOptions): HTMLElement {
  const { job, callbacks, variant, onClose } = options;
  const displayName = getJobDisplayName(job);
  const ended = job.result !== null;

  const menu = document.createElement('div');
  menu.className = `zj-menu zj-menu-${variant}`;
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', `${displayName}申请结果`);
  menu.dataset.jobId = job.id;

  const head = document.createElement('div');
  head.className = 'zj-menu-head';

  const headText = document.createElement('div');
  headText.className = 'zj-menu-head-text';
  const title = document.createElement('div');
  title.className = 'zj-menu-title';
  title.textContent = ended ? `更正 ${displayName} 的结果` : `结束 ${displayName} 的申请`;
  headText.append(title);

  const subtitle = document.createElement('div');
  subtitle.className = 'zj-menu-subtitle';
  subtitle.textContent = ended
    ? job.result === 'rejected'
      ? '已挂'
      : '已拒'
    : '结果不影响已登记进展';
  headText.append(subtitle);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'zj-menu-close';
  closeBtn.dataset.action = 'close-menu';
  closeBtn.setAttribute('aria-label', '关闭结果菜单');
  closeBtn.append(createIcon('x'));
  closeBtn.addEventListener('click', () => onClose());

  head.append(headText, closeBtn);
  menu.append(head);

  const rejectedBtn = document.createElement('button');
  rejectedBtn.type = 'button';
  rejectedBtn.className = `zj-menu-action is-danger${job.result === 'rejected' ? ' is-selected' : ''}`;
  rejectedBtn.dataset.action = 'set-result-rejected';
  rejectedBtn.setAttribute('aria-label', '已挂，招聘方结束');
  rejectedBtn.append(createIcon('circle-x'), document.createTextNode('已挂'));
  rejectedBtn.addEventListener('click', () => {
    callbacks?.onSetResult?.(job, 'rejected');
    onClose();
  });

  const declinedBtn = document.createElement('button');
  declinedBtn.type = 'button';
  declinedBtn.className = `zj-menu-action${job.result === 'declined' ? ' is-selected' : ''}`;
  declinedBtn.dataset.action = 'set-result-declined';
  declinedBtn.setAttribute('aria-label', '已拒，我主动拒绝');
  declinedBtn.append(createIcon('minus'), document.createTextNode('已拒'));
  declinedBtn.addEventListener('click', () => {
    callbacks?.onSetResult?.(job, 'declined');
    onClose();
  });

  menu.append(rejectedBtn, declinedBtn);

  if (ended) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'zj-menu-action';
    clearBtn.dataset.action = 'clear-result';
    clearBtn.append(createIcon('rotate-ccw'), document.createTextNode('恢复跟进'));
    clearBtn.addEventListener('click', () => {
      callbacks?.onSetResult?.(job, null);
      onClose();
    });
    menu.append(clearBtn);
  }

  return menu;
}
