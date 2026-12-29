import {
  buildUniversalAgentConnectPrompt,
  detectBrowserTimeZone,
  sanitizeBoardUrl,
  type InstanceRuntimeMode,
} from '../../setup/agent-capability.ts';
import { createIcon } from '../icons.ts';

export interface VerifiedNativeConnectionDescriptor {
  /** 仅在当前实例已完成真实身份与受限权限核验时为 true */
  verified: true;
  /** 界面展示名（仅作展示，不拼入复制指令） */
  label: string;
  /** 简短说明 */
  summary: string;
  /** 可选操作提示 */
  actionHint?: string;
}

export interface AgentConnectionPanelOptions {
  /** 当前看板运行模式；未识别时可传 'unknown' */
  mode: InstanceRuntimeMode;
  /** 可选页面网址（默认读取当前 location 并自动去掉 query/hash） */
  boardUrl?: string | null;
  /** 仅私有站点且已通过真实核验时可选提供；静态版与未知环境忽略 */
  verifiedNativeConnection?: VerifiedNativeConnectionDescriptor | null;
  /** 独立安装与分级说明页路径，默认 './setup.html' */
  setupGuideHref?: string;
  /** 可选自定义复制实现（测试可注入以模拟剪贴板不可用） */
  copyText?: (text: string) => Promise<boolean>;
  /** 是否默认展开，默认 false */
  openByDefault?: boolean;
}

export interface AgentConnectionPanelHandle {
  element: HTMLElement;
  getPromptText: () => string;
  resetFeedback: () => void;
}

/**
 * 复制文本至剪贴板；使用临时 textarea 回退时恢复原焦点位置。
 */
export async function copyInstructionText(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below.
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  const prevFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.append(textarea);

  let copied = false;
  try {
    if (typeof textarea.focus === 'function') textarea.focus();
    if (typeof textarea.select === 'function') textarea.select();
    copied =
      typeof document.execCommand === 'function' &&
      document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    textarea.remove();
    prevFocused?.focus?.({ preventScroll: true });
  }
  return copied;
}

function selectTextManually(element: HTMLElement): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  const selection =
    typeof window.getSelection === 'function' ? window.getSelection() : null;
  if (!selection || typeof document.createRange !== 'function') {
    return false;
  }
  try {
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  } catch {
    return false;
  }
}

interface ModeCopyConfig {
  badge: string;
  badgeTone: 'neutral' | 'accent';
  summary: string;
  notes: readonly string[];
}

function resolveModeConfig(
  mode: InstanceRuntimeMode,
  nativeEntry: VerifiedNativeConnectionDescriptor | null,
): ModeCopyConfig {
  if (mode === 'indexeddb') {
    return {
      badge: '静态版 · 人工预填',
      badgeTone: 'neutral',
      summary:
        '数据保存在当前浏览器，AI 解析后仅生成 #prefill= 预填链接，由你核对并点击保存（上限 L2）。',
      notes: [
        '无需配置接口或密钥，打开链接确认前不会写入岗位。',
        '你可随时在网页端独立手动管理岗位与日程。',
      ],
    };
  }

  if (mode === 'sites') {
    if (nativeEntry) {
      return {
        badge: '私有站点 · 原生连接',
        badgeTone: 'accent',
        summary:
          '可优先使用当前环境的原生连接，或复制下方指令让主 AI 助手按本人部署环境核对同步方式。',
        notes: [
          'AI 仅具受限岗位权限（查岗位/日程、建档、补空缺、登记与改期），不可撤回、改结果或访问备份。',
          '如需 HTTP API，请在部署环境单独配置 OWNER_USER_ID 与 AGENT_API_TOKEN，勿粘贴到聊天或链接。',
        ],
      };
    }

    return {
      badge: '私有站点 · 待连接',
      badgeTone: 'neutral',
      summary:
        '可按本人部署环境连接你的主 AI 助手；完成实测前暂不启用直写，网页端手动管理始终可用。',
      notes: [
        '支持按环境选用原生连接、通用 MCP、HTTP /api/agent/* 接口，或改用 #prefill= 预填链接。',
        '如用 HTTP API，请在部署环境单独配置 OWNER_USER_ID 与 AGENT_API_TOKEN，勿写入聊天或链接。',
      ],
    };
  }

  return {
    badge: '待识别环境',
    badgeTone: 'neutral',
    summary:
      '暂未确认当前实例类型，请先让 AI 助手核实环境与可用能力；完成实测前仅使用建议或人工确认。',
    notes: [
      '复制内容不含令牌、邮箱信息或站主标识。',
      '你可继续在网页端手动管理岗位与日程。',
    ],
  };
}

/**
 * 设置面板内的轻量「连接 AI 助手」引导块。
 */
export function createAgentConnectionPanel(
  options: AgentConnectionPanelOptions,
): AgentConnectionPanelHandle {
  const mode: InstanceRuntimeMode =
    options.mode === 'indexeddb' || options.mode === 'sites'
      ? options.mode
      : 'unknown';

  const activeNativeEntry =
    mode === 'sites' && options.verifiedNativeConnection?.verified === true
      ? options.verifiedNativeConnection
      : null;

  const rawHref =
    options.boardUrl !== undefined
      ? options.boardUrl
      : typeof window !== 'undefined'
        ? window.location?.href
        : undefined;
  const cleanBoardUrl = sanitizeBoardUrl(rawHref);
  // 仅取可信 Intl 设备时区，不从 URL 参数或邮件文本读取。
  const deviceTimeZone = detectBrowserTimeZone();

  const promptText = buildUniversalAgentConnectPrompt({
    mode,
    boardUrl: cleanBoardUrl,
    hasVerifiedNativeEntry: Boolean(activeNativeEntry),
    deviceTimeZone,
  });

  const config = resolveModeConfig(mode, activeNativeEntry);

  const root = document.createElement('section');
  root.className = 'zj-settings-section zj-agent-connect';
  root.dataset.instanceMode = mode;
  root.dataset.deviceTimezone = deviceTimeZone ?? 'unknown';
  root.setAttribute('aria-label', '连接 AI 助手');

  const details = document.createElement('details');
  details.className = 'zj-agent-connect-details';
  details.open = options.openByDefault ?? false;

  const summary = document.createElement('summary');
  summary.className = 'zj-agent-connect-summary';
  summary.dataset.action = 'toggle-agent-connect';
  summary.dataset.focusKey = 'agent-connect-toggle';

  const summaryMain = document.createElement('span');
  summaryMain.className = 'zj-agent-connect-summary-main';
  const titleSpan = document.createElement('span');
  titleSpan.className = 'zj-agent-connect-title';
  titleSpan.textContent = '连接 AI 助手';
  const badgeSpan = document.createElement('span');
  badgeSpan.className = `zj-agent-connect-badge${config.badgeTone === 'accent' ? ' is-accent' : ''}`;
  badgeSpan.dataset.connectionBadge = mode;
  badgeSpan.textContent = config.badge;
  summaryMain.append(titleSpan, badgeSpan);
  summary.append(summaryMain, createIcon('chevron-down'));

  const content = document.createElement('div');
  content.className = 'zj-agent-connect-body';

  const desc = document.createElement('p');
  desc.className = 'zj-settings-desc zj-agent-connect-desc';
  desc.textContent = config.summary;
  content.append(desc);

  if (cleanBoardUrl) {
    const addrLine = document.createElement('p');
    addrLine.className = 'zj-agent-connect-addr';
    addrLine.dataset.boardAddress = cleanBoardUrl;
    addrLine.textContent =
      mode === 'sites'
        ? `当前看板地址：${cleanBoardUrl}（不含参数，复制指令默认不附带私有地址）`
        : `当前看板地址：${cleanBoardUrl}`;
    content.append(addrLine);
  }

  if (activeNativeEntry) {
    const nativeBox = document.createElement('div');
    nativeBox.className = 'zj-agent-connect-native';
    nativeBox.dataset.nativeConnection = 'verified';

    const nativeTitle = document.createElement('strong');
    nativeTitle.textContent = `原生连接 · ${activeNativeEntry.label}`;
    const nativeDesc = document.createElement('p');
    nativeDesc.textContent = activeNativeEntry.summary;
    nativeBox.append(nativeTitle, nativeDesc);

    if (activeNativeEntry.actionHint) {
      const hint = document.createElement('p');
      hint.className = 'zj-agent-connect-native-hint';
      hint.textContent = activeNativeEntry.actionHint;
      nativeBox.append(hint);
    }
    content.append(nativeBox);
  }

  const notesList = document.createElement('ul');
  notesList.className = 'zj-agent-connect-notes';
  for (const item of config.notes) {
    const li = document.createElement('li');
    li.textContent = item;
    notesList.append(li);
  }
  content.append(notesList);

  const promptLabel = document.createElement('p');
  promptLabel.className = 'zj-agent-connect-label';
  promptLabel.textContent = '通用连接指令';

  const pre = document.createElement('pre');
  pre.className = 'zj-agent-connect-code';
  pre.dataset.agentConnectPrompt = mode;
  const code = document.createElement('code');
  code.textContent = promptText;
  pre.append(code);

  const actionsRow = document.createElement('div');
  actionsRow.className = 'zj-agent-connect-actions';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'zj-btn zj-agent-connect-copy-btn';
  copyBtn.dataset.action = 'copy-agent-connect-prompt';
  copyBtn.dataset.focusKey = 'agent-connect-copy';
  copyBtn.textContent = '复制连接指令';

  const guideLink = document.createElement('a');
  guideLink.className = 'zj-agent-connect-link';
  guideLink.href = options.setupGuideHref ?? './setup.html';
  guideLink.dataset.action = 'open-setup-guide';
  guideLink.textContent = '分级与安装说明';

  actionsRow.append(copyBtn, guideLink);

  const status = document.createElement('p');
  status.className = 'zj-agent-connect-status';
  status.dataset.copyStatus = 'idle';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.hidden = true;

  const doCopy = options.copyText ?? copyInstructionText;
  copyBtn.addEventListener('click', async () => {
    let copied = false;
    try {
      copied = await doCopy(promptText);
    } catch {
      copied = false;
    }

    status.hidden = false;
    if (copied) {
      status.dataset.copyStatus = 'copied';
      status.className = 'zj-agent-connect-status';
      status.textContent = '已复制，可直接发送给你的主 AI 助手。';
      copyBtn.focus?.({ preventScroll: true });
    } else {
      copyBtn.focus?.({ preventScroll: true });
      const selected = selectTextManually(code);
      status.dataset.copyStatus = 'manual-select';
      status.className = 'zj-agent-connect-status is-warn';
      status.textContent = selected
        ? '当前环境未开放剪贴板，已为你选中上方指令，请按 Ctrl+C / ⌘C 复制。'
        : '当前环境未开放剪贴板，请手动选中上方指令复制。';
    }
  });

  content.append(promptLabel, pre, actionsRow, status);
  details.append(summary, content);
  root.append(details);

  return {
    element: root,
    getPromptText: () => promptText,
    resetFeedback() {
      status.hidden = true;
      status.dataset.copyStatus = 'idle';
      status.textContent = '';
    },
  };
}
